import type { ModelSettings } from './model-settings'
import { type ModelAccess, errorDetail, wire } from './models'
import {ModelFailure} from './model-failure'
import {TextToolError} from './text-tools'
import { Journal, requestFingerprint, type Ticket } from './journal'
import { runAgent, reduceMutation, type Staged } from './agent'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync, StatementSync } from 'node:sqlite'
import {
  identity, sameMount, sceneFacts, zoneRef, writerPage, executionEvent, type WriterPage, type ExecutionEvent,
  playerOrigin, playerMessage, publicReply, wireJson,
  recap as recapSchema, recapEpisode, type Recap,
  type PublicReply, type TaskEvent,
  receipt as receiptSchema,
  snapshot,
  z,
  type Command,
  type Identity,
  type Json,
  type KomaApp,
  type Receipt,
  type Snapshot, saveSummary, type FolioRequest, type Folio, type SaveSummary,
  type errorCode,
} from '@koma/protocol'
import { branchName, canonical, hash, transaction } from './database'
import {compatible, packageSaveLines, saveLineFor} from './versions'
import { Compactor } from './compaction'
import { workingMemory } from './working-memory'
import {checkProgress, packageRevisions, progressHash, RecoveryMismatch, startProgress} from './recovery'
import { blame, inspectMemories, publishChanges, readEpisode, recentEpisodes, recapChanges, runPath, sceneChanges } from './causality'
import {commitFacts, historicalFacts, settlementKey, validatePolicies} from './scene-facts'
import { floorQuery, looseExecutions, progressLog, readingRows, type Selection } from './reading'
import { stateReferences } from './state-references'
const floorDisplay = z.object({
  zone: zoneRef.optional(),
  label: z.string(),
  text: z.string().optional(),
  playerOrigin: playerOrigin.optional(),
  eventOrigin: z.string().optional(),
  response: z.string().optional(),
  summary: z.array(z.string()).optional(),
  featured: z.boolean().optional(),
  sidecars: z
    .array(
      z.object({ label: z.string(), status: z.enum(['emitted', 'dropped_stale']), floorId: z.string() }),
    )
    .optional(),
})
type Code = z.infer<typeof errorCode>
export class Rejected extends Error {
  constructor(readonly code: Code, readonly executionId?: string, cause?: unknown) {
    super(cause instanceof Error ? cause.message : code, {cause})
  }
}
const reject = (code: Code): never => {
  throw new Rejected(code)
}
function historicalSource(events:ExecutionEvent[], call:string) {
  // Retry reuses the execution ID. Only examine the attempt that actually committed.
  const latest = events.findLastIndex(e=>e.kind==='running')
  const matching = events.slice(Math.max(latest,0)).filter(e=>e.data && typeof e.data==='object' &&
    !Array.isArray(e.data) && e.data.toolCallId===call)
  const responses = matching.filter(e=>e.kind==='model_response')
  function textOf(event:ExecutionEvent|undefined) {
    const data = event?.data
    if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.content)) return
    const parts = data.content.flatMap(p=>p && typeof p==='object' && !Array.isArray(p) &&
      p.type==='text' && typeof p.text==='string' ? [p.text] : [])
    if (parts.length) return parts.join('')
  }
  return {rawText:textOf(responses.at(-1)),
    draft:matching.some(e=>e.kind==='format_error') ? textOf(responses[0]) : undefined}
}
const oldSceneRecap = z.object({quote:z.string(),note:z.string().optional(),changes:z.array(z.string())})
const oldAnchors = recapEpisode.pick({title:true,startTurn:true,endTurn:true}).array()
function archivedRecap(value: unknown, title: string, tracks: unknown, lines: string[]): Recap | undefined {
  const old = oldSceneRecap.safeParse(value)
  const anchors = oldAnchors.safeParse(tracks)
  const xml = z.object({rawText:z.string()}).safeParse(value)
  const overview = old.success
    ? [old.data.quote && '> '+old.data.quote, old.data.note, ...old.data.changes].filter(Boolean).join('\n\n')
    : xml.success ? xml.data.rawText.split(/\r?\n/u).flatMap(line=>{
      const content = /^<(quote|summary|delta)(?: label="([^"]*)")?>(.*)<\/\1>$/u.exec(line)
      if (!content) return []
      const [,tag,label,value] = content
      const text = tag === 'quote' ? '> '+value : label ? `[${label}] ${value}` : value
      return [text]
    }).join('\n\n') : lines.join('\n\n')
  const episodes = anchors.success ? anchors.data.map((item,i)=>({...item,id:'archived-'+i,summary:'',deltas:[]})) : []
  if (overview || episodes.length) return {title,overview,episodes}
}
function recapEvidence(evidence: Json, toolName: string) {
  const parsed = executionEvent.array().safeParse(evidence)
  if (!parsed.success) return
  const events = parsed.data.slice(Math.max(0,parsed.data.findLastIndex(event=>event.kind==='running')))
  const result = events.findLast(event=>event.kind==='tool_result' && record(event.data)?.name===toolName)
  const returned = record(result?.data)
  if (!returned || typeof returned.toolCallId !== 'string') return
  const started = events.find(event=>event.kind==='tool_call' && record(event.data)?.toolCallId===returned.toolCallId)
  const used = record(started?.data)
  if (!used || !Object.hasOwn(used,'input')) return
  let args = used.input
  for (const event of events) {
    const content = event.kind==='model_response' ? record(event.data)?.content : undefined
    if (!Array.isArray(content)) continue
    const output = content.map(record).find(part=>part?.type==='tool-call' && part.toolCallId===returned.toolCallId)
    if (!output) continue
    if (typeof output.input==='string') {
      try { args = wireJson.parse(JSON.parse(output.input)) } catch { /* Use the recorded tool input. */ }
    } else if (output.input !== undefined) args = output.input
    break
  }
  return {tool:toolName, arguments:args, guard:returned.value}
}
function record(value: Json | undefined) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined
}
export const saveTarget=z.object({
  branchId:z.string().min(1),expectedHead:z.string().min(1),checkpointId:z.string().optional(),
  slot:z.string().optional(),version:z.string().optional(),fork:z.boolean().optional(),
})
type SaveTarget=z.infer<typeof saveTarget>
type Session = Identity & { revision: number; checkpointId: string; release: string; saveLine: string | null; app: string }
type StartOptions<S> = {
  background?:boolean
  join?:(state:S)=>boolean
  followup?:Command['recovery']
  rerollFrom?:string
}
export class BranchQueue {
  private tails = new Map<string, Promise<void>>()
  run<T>(scope: string, job: () => T | Promise<T>): Promise<T> {
    const result = (this.tails.get(scope) ?? Promise.resolve()).then(job)
    const tail = result.then(
      () => {},
      () => {},
    )
    this.tails.set(scope, tail)
    void tail.then(() => {
      if (this.tails.get(scope) === tail) this.tails.delete(scope)
    })
    return result
  }
}
export class Ledger<S> {
  readonly queue = new BranchQueue()
  private readonly observers = new Set<(view: Snapshot, receipt: Receipt) => void>()
  onCommit(notify: (view: Snapshot, receipt: Receipt) => void) {
    this.observers.add(notify)
    return () => this.observers.delete(notify)
  }
  readonly saveLine: string | null
  get busy() {
    return this.active.size > 0 || this.inFlight.size > 0 || this.jobs.size > 0 || this.compactor.busy
  }
  readonly journal:Journal
  private readonly compactor:Compactor<S>
  private readonly scheduled=new Map<string,{branchId:string;checkpointId:string;zoneId?:string}>()
  readonly contextObservers=new Set<(sessionId:string)=>void>()
  private contextChanged(sessionId:string) {
    for (const notify of this.contextObservers) notify(sessionId)
  }
  constructor(
    readonly db: DatabaseSync,
    readonly extension: KomaApp<S>,
    readonly release: string,
    readonly models?: ModelAccess,
    readonly demo=false,
    readonly settings?: ModelSettings,
    journal?: Journal,
  ) {
    this.saveLine = saveLineFor(extension.appId, { release, saveLine: packageSaveLines.get(extension) })
    validatePolicies(extension)
    this.journal=journal ?? new Journal(db)
    this.compactor=new Compactor(db,extension,id=>this.readCheckpoint(id),(id,data)=>{
      const first=this.statement(`SELECT e.sessionId,e.branchId,e.clientRequestId,v.mountId,v.mountEpoch
        FROM executions e JOIN execution_events v ON v.executionId=e.id WHERE e.id=? AND v.seq=1`).get(id)
      if (!first) return
      const scope={sessionId:String(first.sessionId),branchId:String(first.branchId),clientRequestId:String(first.clientRequestId),
        mountId:String(first.mountId),mountEpoch:Number(first.mountEpoch)}
      this.journal.publish(this.journal.append(scope,id,'compaction',data))
    },sessionId=>this.contextChanged(sessionId))
  }
  private readonly statements = new Map<string, StatementSync>()
  private statement(sql: string) {
    let stmt = this.statements.get(sql)
    if (!stmt) {
      stmt = this.db.prepare(sql)
      this.statements.set(sql, stmt)
    }
    return stmt
  }
  private session(id: string): Session {
    const row = this.statement(
      'SELECT s.id sessionId,s.mountId,s.branchId,s.mountEpoch,s.revision,s.release,s.saveLine,s.app,b.head checkpointId FROM sessions s JOIN branches b ON b.id=s.branchId WHERE s.id=? AND s.archivedAt IS NULL AND b.archivedAt IS NULL',
    ).get(id)
    if (!row || row.app !== this.extension.appId || !compatible(this.extension.appId, this, row as Session))
      return reject('MOUNT_STALE')
    return row as unknown as Session
  }
  private saveCheckpoint(
    sessionId: string,
    parent: string | null,
    runStart: string | null,
    state: S,
    label: string,
  ) {
    const id = randomUUID()
    const value = this.extension.state.parse(state)
    const bytes = canonical(value)
    this.statement(
      'INSERT INTO checkpoints(id,sessionId,parent,runStart,stateJson,stateHash,label) VALUES(?,?,?,?,?,?,?)',
    ).run(id, sessionId, parent, runStart ?? id, bytes, hash(bytes), label)
    if (!runStart) this.compactor.seed(id,this.readCheckpoint(id))
    return id
  }
  readCheckpoint(id: string): S {
    const row = this.statement(
      'SELECT stateJson,stateHash,stateVersion FROM checkpoints WHERE id=?',
    ).get(id)
    if (
      !row ||
      row.stateVersion !== 1 ||
      typeof row.stateJson !== 'string' ||
      hash(row.stateJson) !== row.stateHash
    )
      return reject('SNAPSHOT_INVALID')
    let value: unknown
    try { value = JSON.parse(row.stateJson) } catch { return reject('SNAPSHOT_INVALID') }
    const state = this.extension.state.safeParse(value)
    if (!state.success) return reject('SNAPSHOT_INVALID')
    return state.data
  }
  private createBranch(sessionId: string, head: string, source?: string) {
    const id = randomUUID()
    const opening = source
      ? Number(this.statement('SELECT openingNumber FROM branches WHERE id=? AND sessionId=?').get(source,sessionId)!.openingNumber)
      : Number(this.statement('SELECT coalesce(max(openingNumber),0)+1 AS n FROM branches WHERE sessionId=?').get(sessionId)!.n)
    const branch = source
      ? Number(this.statement('SELECT max(branchNumber)+1 AS n FROM branches WHERE sessionId=? AND openingNumber=?').get(sessionId,opening)!.n)
      : 0
    this.statement(`INSERT INTO branches(id,sessionId,name,head,openingNumber,branchNumber,sourceBranchId,sourceCheckpointId,updatedAt)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(id,sessionId,branchName(opening,branch),head,opening,branch,source ?? null,source ? head : null,Date.now())
    if (source) this.statement(`
      INSERT INTO branch_public_reads(branchId,executionId)
      WITH RECURSIVE path(id) AS (SELECT ? UNION ALL SELECT parent FROM checkpoints JOIN path ON checkpoints.id=path.id WHERE parent IS NOT NULL)
      SELECT ?,e.id FROM executions e WHERE e.sessionId=? AND e.status='done'
        AND json_array_length(e.receipt,'$.publicReplies')>0 AND json_type(e.receipt,'$.floorId')='null'
        AND json_extract(e.receipt,'$.checkpointId') IN path
        AND (e.branchId=? OR e.id IN (SELECT executionId FROM branch_public_reads WHERE branchId=?))
    `).run(head,id,sessionId,source,source)
    return id
  }
  private initialize(sessionId:string,name:string,initial?:S) {
    this.statement("INSERT INTO sessions(id,app,release,saveLine,mountId,name,lastPlayed) VALUES(?,?,?,?,'',?,?)")
      .run(sessionId,this.extension.appId,this.release,this.saveLine,name,Date.now())
    const head=this.saveCheckpoint(sessionId,null,null,initial ?? this.extension.initial(),'起始观测')
    const branch=this.createBranch(sessionId,head)
    this.statement('UPDATE sessions SET branchId=? WHERE id=?').run(branch,sessionId)
  }
  createSession(id:string,name:string) {
    return transaction(this.db,()=>{
      if (!this.statement('SELECT 1 FROM sessions WHERE id=?').get(id)) this.initialize(id,name)
      const session=this.session(id)
      return {id,branchId:session.branchId,head:session.checkpointId}
    })
  }
  private selectPoint(sessionId:string,target:SaveTarget) {
    const row=this.statement('SELECT head,archivedAt FROM branches WHERE id=? AND sessionId=?')
      .get(target.branchId,sessionId)
    if (!row || (row.archivedAt && !target.slot)) return reject('INVALID_ACTION')
    if (row.head!==target.expectedHead && !(target.slot && row.archivedAt)) return reject('HEAD_STALE')
    const point=target.checkpointId ?? target.expectedHead
    if (target.slot) {
      const saved=this.statement('SELECT version FROM save_slots WHERE sessionId=? AND id=? AND branchId=? AND checkpointId=?')
        .get(sessionId,target.slot,target.branchId,point)
      if (!saved || saved.version!==target.version) return reject('HEAD_STALE')
    }
    // A versioned manual save remains valid after its branch has moved off that path.
    if (!target.slot && point!==row.head && !this.lineage(String(row.head)).some(p=>p.id===point))
      return reject('INVALID_ACTION')
    if (target.fork) return this.createBranch(sessionId,point,target.branchId)
    if (point!==row.head || row.archivedAt)
      this.statement('UPDATE branches SET head=?,archivedAt=NULL,updatedAt=? WHERE id=?').run(point,Date.now(),target.branchId)
    return target.branchId
  }
  mount(sessionId:string,mountId:string,initial?:S,target?:SaveTarget) {
    const view=transaction(this.db,()=>{
      if (!this.statement('SELECT 1 FROM sessions WHERE id=?').get(sessionId)) {
        if (target) return reject('INVALID_ACTION')
        this.initialize(sessionId,'本地观测',initial)
      }
      const current=this.session(sessionId)
      if (current.mountId!==mountId) {
        const branchId=target ? this.selectPoint(sessionId,target) : current.branchId
        this.statement(`UPDATE sessions SET branchId=?,mountId=?,mountEpoch=mountEpoch+1,revision=revision+1,lastPlayed=?
          WHERE id=?`).run(branchId,mountId,Date.now(),sessionId)
      }
      return this.view(sessionId)
    })
    this.refresh(view)
    return view
  }
  unmount(scope:Identity, confirmed:boolean) {
    const session=this.current(scope)
    const pending=this.extension.agent?.pending?.(this.readCheckpoint(session.checkpointId))
    if (!confirmed && (pending || [...this.active.values()].some(t=>sameMount(t.scope,scope)))) return false
    this.statement("UPDATE sessions SET mountId='',mountEpoch=mountEpoch+1,revision=revision+1 WHERE id=?").run(scope.sessionId)
    for (const task of this.active.values()) if (sameMount(task.scope,scope)) task.controller.abort()
    this.errors.delete(scope.sessionId)
    return true
  }
  summary(checkpointId:string):SaveSummary {
    const state=this.readCheckpoint(checkpointId)
    return saveSummary.parse(this.extension.projectSaveSummary?.(state) ?? {
      label:this.statement('SELECT label FROM checkpoints WHERE id=?').get(checkpointId)?.label,
    })
  }
  private safeSummary(checkpointId:string) {
    try {
      return { summary: this.summary(checkpointId), unavailable: false }
    } catch (error) {
      if (!(error instanceof Rejected && error.code === 'SNAPSHOT_INVALID') && !(error instanceof z.ZodError)) throw error
      return { summary: { label: '快照无法读取，请用原版恢复', excerpt: undefined }, unavailable: true }
    }
  }
  readFolio(sessionId:string):Folio {
    const current=this.session(sessionId)
    const branch=this.statement('SELECT updatedAt FROM branches WHERE id=?').get(current.branchId)!
    const slots=this.statement(`SELECT s.*, b.name branchName,b.head,b.archivedAt FROM save_slots s
      JOIN branches b ON b.id=s.branchId WHERE s.sessionId=? ORDER BY s.id`).all(sessionId)
    return {
      auto:this.safeSummary(current.checkpointId).summary,savedAt:branch.updatedAt===null ? null : Number(branch.updatedAt),
      slots:slots.map(row=>({
        id:String(row.id),branchId:String(row.branchId),branchName:String(row.branchName),
        checkpointId:String(row.checkpointId),note:String(row.note),version:String(row.version),savedAt:Number(row.savedAt),
        atHead:!row.archivedAt && row.head===row.checkpointId,summary:this.safeSummary(String(row.checkpointId)).summary,
      })),
    }
  }
  folio(request:FolioRequest) {
    const {operation,sessionId,slot,version}=request
    const result=transaction(this.db,():{folio:Folio;snapshot?:Snapshot}=>{
      const current=this.checkHead(request,request.expectedCheckpointId)
      if (!this.extension.saveSlots) return reject('INVALID_ACTION')
      if (operation==='list') return {folio:this.readFolio(sessionId)}
      if (!slot || !this.extension.saveSlots.includes(slot)) return reject('INVALID_ACTION')
      const saved=this.statement(`SELECT s.*,b.head FROM save_slots s JOIN branches b ON b.id=s.branchId
        WHERE s.sessionId=? AND s.id=?`).get(sessionId,slot)
      if ((saved?.version ?? null)!==version) return reject('HEAD_STALE')
      if (operation==='save') {
        this.statement(`INSERT INTO save_slots(sessionId,id,branchId,checkpointId,savedAt,version) VALUES(?,?,?,?,?,?)
          ON CONFLICT(sessionId,id) DO UPDATE SET branchId=excluded.branchId,checkpointId=excluded.checkpointId,
          savedAt=excluded.savedAt,version=excluded.version,note=''`)
          .run(sessionId,slot,current.branchId,current.checkpointId,Date.now(),randomUUID())
      } else if (!saved) return reject('INVALID_ACTION')
      else if (operation==='note') {
        const note=Array.from((request.note ?? '').trim().replace(/\s+/gu,' ')).slice(0,28).join('')
        this.statement('UPDATE save_slots SET note=?,version=? WHERE sessionId=? AND id=?').run(note,randomUUID(),sessionId,slot)
      } else if (operation==='delete') {
        this.statement('DELETE FROM save_slots WHERE sessionId=? AND id=?').run(sessionId,slot)
      } else {
        const branch=this.selectPoint(sessionId,{branchId:String(saved.branchId),expectedHead:String(saved.head),
          checkpointId:String(saved.checkpointId),slot,version:String(saved.version),fork:request.fork})
        this.statement('UPDATE sessions SET branchId=?,mountEpoch=mountEpoch+1,revision=revision+1,lastPlayed=? WHERE id=?')
          .run(branch,Date.now(),sessionId)
        return {snapshot:this.view(sessionId),folio:this.readFolio(sessionId)}
      }
      return {folio:this.readFolio(sessionId)}
    })
    if (result.snapshot) this.refresh(result.snapshot)
    return result
  }
  updateSlot(sessionId:string, input:Pick<FolioRequest,'slot'|'version'|'note'|'expectedCheckpointId'> & {operation:'save'|'note'|'delete'}) {
    return this.folio({...this.session(sessionId),...input,type:'ui.folio',requestId:randomUUID()}).folio
  }
  catalog() {
    const rows=this.statement(`SELECT id,name,lastPlayed,branchId,release,saveLine FROM sessions
      WHERE app=? AND archivedAt IS NULL ORDER BY lastPlayed DESC,rowid DESC`)
      .all(this.extension.appId)
    const otherVersions: {name:string;release:string}[] = []
    const sessions=rows.filter(row=>{
      if (compatible(this.extension.appId, this, row as Session)) return true
      otherVersions.push({name:String(row.name || '本地观测'),release:String(row.release)})
      return false
    })
    return {sessions,otherVersions}
  }
  directory(sessions=this.catalog().sessions) {
    return sessions.map(session=>{
      const branches=this.statement(`SELECT id,name,head,sourceBranchId,sourceCheckpointId,openingNumber,updatedAt
        FROM branches WHERE sessionId=? AND archivedAt IS NULL ORDER BY openingNumber DESC,branchNumber`).all(session.id)
      const hidden=this.statement('SELECT id,name FROM branches WHERE sessionId=? AND archivedAt IS NOT NULL ORDER BY archivedAt DESC').all(session.id)
      return {
        id:String(session.id),name:String(session.name || '本地观测'),lastPlayed:Number(session.lastPlayed),
        branchId:String(session.branchId),
        hiddenBranches:hidden.map(row=>({id:String(row.id),name:String(row.name)})),
        branches:branches.map(b=>{
          const {summary:{label,excerpt},unavailable}=this.safeSummary(String(b.head))
          const count=this.statement(`WITH RECURSIVE path(id) AS (
            SELECT ? UNION ALL SELECT parent FROM checkpoints JOIN path ON checkpoints.id=path.id WHERE parent IS NOT NULL)
            SELECT count(*) AS n FROM floors WHERE checkpointId IN path`).get(b.head)
          return {id:String(b.id),name:String(b.name),head:String(b.head),label,excerpt,unavailable,
            source:b.sourceBranchId ? String(b.sourceBranchId) : null,point:b.sourceCheckpointId ? String(b.sourceCheckpointId) : null,
            opening:Number(b.openingNumber),updatedAt:Number(b.updatedAt),floors:Number(count?.n)}
        }),
      }
    })
  }
  branchPoints(sessionId:string,id:string) {
    this.session(sessionId)
    const branch=this.statement('SELECT head FROM branches WHERE sessionId=? AND id=? AND archivedAt IS NULL').get(sessionId,id)
    if (!branch) return reject('INVALID_ACTION')
    return this.lineage(String(branch.head)).map(row=>({id:String(row.id),label:String(row.label)}))
  }
  showBranch(sessionId:string,branchId:string) {
    this.session(sessionId)
    const result=this.statement('UPDATE branches SET archivedAt=NULL WHERE sessionId=? AND id=?')
      .run(sessionId,branchId)
    if (result.changes!==1) return reject('INVALID_ACTION')
  }
  editDirectory(sessionId:string,branchId:string|undefined,name?:string) {
    return transaction(this.db,()=>{
      const current=this.session(sessionId)
      if (branchId) this.branchPoints(sessionId,branchId)
      if (name) {
        if (branchId) this.statement('UPDATE branches SET name=? WHERE id=?').run(name,branchId)
        else this.statement('UPDATE sessions SET name=? WHERE id=?').run(name,sessionId)
        return
      }
      if ([...this.active.values()].some(t=>t.scope.sessionId===sessionId)) return reject('INVALID_ACTION')
      if (!branchId) {
        this.statement("UPDATE sessions SET archivedAt=?,mountId='',mountEpoch=mountEpoch+1 WHERE id=?").run(Date.now(),sessionId)
        return
      }
      if (current.branchId===branchId) {
        const next=this.statement(`SELECT id FROM branches WHERE sessionId=? AND id<>? AND archivedAt IS NULL
          ORDER BY updatedAt DESC LIMIT 1`).get(sessionId,branchId)
        if (!next) return reject('INVALID_ACTION')
        this.statement("UPDATE sessions SET branchId=?,mountId='',mountEpoch=mountEpoch+1,revision=revision+1 WHERE id=?")
          .run(next.id,sessionId)
      }
      this.statement('UPDATE branches SET archivedAt=? WHERE id=?').run(Date.now(),branchId)
    })
  }
  private lineage(head: string) {
    return this.statement(
      `WITH RECURSIVE lineage(id,label,parent,runStart,depth) AS
      (SELECT id,label,parent,runStart,0 FROM checkpoints WHERE id=? UNION ALL SELECT c.id,c.label,c.parent,c.runStart,l.depth+1 FROM checkpoints c JOIN lineage l ON c.id=l.parent)
      SELECT id,label,parent,runStart FROM lineage ORDER BY depth`,
    ).all(head)
  }
  private inCurrentRun(head: string, checkpointId: string) {
    return !!this.statement(`${runPath} SELECT 1 FROM lineage WHERE id=?`).get(head,checkpointId)
  }
  readReplay(scope: Identity, checkpointId:string, id:string) {
    const current=this.current(scope)
    if (checkpointId!==current.checkpointId) return reject('HEAD_STALE')
    const replay=this.extension.projectReplay?.(this.readCheckpoint(checkpointId),id)
    if (replay==null) return reject('INVALID_ACTION')
    return wire(replay)
  }
  cancel(scope: Identity, executionId:string) {
    this.current(scope)
    const task=this.active.get(executionId)
    if (!task || !sameMount(scope,task.scope)) return false
    task.controller.abort(new DOMException('用户已停止本轮执行','AbortError'))
    return true
  }
  private readonly active=new Map<string,{scope:Identity;controller:AbortController}>()
  recentEpisodes(sessionId:string) {
    return recentEpisodes(this.db,this.session(sessionId).checkpointId)
  }
  readEpisode(sessionId:string, episodeId:string) {
    return readEpisode(this.db,this.session(sessionId).checkpointId,episodeId)
  }
  private inspectionPoint(scope: Identity, checkpointId: string) {
    const path = this.lineage(this.current(scope).checkpointId)
    const point = path.find(row => row.id === checkpointId)
    if (!point) return reject('INVALID_ACTION')
    return {path, point}
  }
  private modelAccess(binding=this.settings?.capture()) {
    return binding?.mode==='mock' && this.models ? this.models : binding?.models ?? this.models
  }
  private scheduledHere(scope:Identity,head:string) {
    const entry=this.scheduled.get(scope.sessionId)
    return !!entry && entry.branchId===scope.branchId && this.inCurrentRun(head,entry.checkpointId)
  }
  inspectContext(scope:Identity,head:string) {
    this.checkHead(scope,head)
    const agent=this.extension.agent
    if (!agent?.stateVfs) return null
    const models=this.modelAccess()
    const info=this.compactor.inspect(head,models)
    const state=this.readCheckpoint(head)
    const queued=this.scheduledHere(scope,head)
    const busy=[...this.active.values()].some(t=>sameMount(t.scope,scope))
    const decision=agent.decision?.(state)
    // A submitted scene can have no active zone while its other half is still outstanding.
    const open=!!this.extension.activeZone?.(state) || !!agent.pending?.(state) ||
      !!this.statement(`${runPath}
        SELECT 1 FROM lineage l JOIN floors f ON l.id=f.checkpointId
        WHERE json_extract(f.presentation,'$.facts.closes') IS NOT NULL
          AND l.depth<COALESCE((SELECT min(p.depth) FROM lineage p JOIN gm_joins j ON p.id=j.checkpointId),
            (SELECT count(*) FROM lineage))
        LIMIT 1`).get(head) || (!!decision && !this.hasConfirmation(scope.sessionId,head,decision))
    const disabled=!models ? 'GM 模型未绑定' : !open && busy ? '本轮执行中' :
      !open && !info.hasRecords ? '暂无新增记录' : ''
    return {...info,open,queued,disabled,mock:!!models?.mock}
  }
  inspectArchive(scope:Identity,head:string,cut:string,number?:number) {
    this.checkHead(scope,head)
    if (!this.extension.agent?.stateVfs) return reject('INVALID_ACTION')
    return this.compactor.archive(head,cut,number) ?? reject('INVALID_ACTION')
  }
  manageContext(scope:Identity,head:string,action:'start'|'schedule'|'cancel'|'stop',jobId?:string) {
    const info=this.inspectContext(scope,head)
    if (!info) return reject('INVALID_ACTION')
    if (action==='stop') {
      if (!jobId || !this.compactor.stop(head,jobId)) return reject('INVALID_ACTION')
    } else if (action==='cancel') {
      if (info.queued) this.scheduled.delete(scope.sessionId)
    } else if (!info.job && !info.queued) {
      if (info.disabled || info.open!==(action==='schedule')) return reject('INVALID_ACTION')
      if (action==='schedule') {
        const zoneId=this.extension.activeZone?.(this.readCheckpoint(head))?.zoneId
        this.scheduled.set(scope.sessionId,{branchId:scope.branchId,checkpointId:head,zoneId})
      } else {
        void this.compactor.manual(head,this.modelAccess()!).catch(error=>console.error('调度压缩失败',error))
      }
    }
    this.contextChanged(scope.sessionId)
    return {accepted:true}
  }
  inspectRun(scope: Identity, checkpointId: string) {
    const {path, point} = this.inspectionPoint(scope, checkpointId)
    const checkpoints = path.filter(row => row.runStart === point.runStart)
      .map(row => ({id:String(row.id), label:String(row.label)}))
    return {checkpoints, ...inspectMemories(this.db, checkpoints[0].id)}
  }
  inspectState(scope: Identity, checkpointId: string) {
    const {point} = this.inspectionPoint(scope, checkpointId)
    const read = (id: string) => {
      const state = this.readCheckpoint(id)
      const refs = stateReferences(state, this.extension.agent?.stateVfs?.(state))
      return {state:wire(state), refs}
    }
    const previous = point.id === point.runStart ? null : read(String(point.parent))
    return {checkpointId, ...read(checkpointId), previous, scene:sceneChanges(this.db,checkpointId)}
  }
  inspectTurns(scope: Identity, checkpointId: string, episodeId: string) {
    this.inspectionPoint(scope, checkpointId)
    const episode = readEpisode(this.db, checkpointId, episodeId)
    if (!episode || episode.checkpointId !== checkpointId) return reject('INVALID_ACTION')
    return episode.turns
  }
  blame(sessionId:string, path:string) {
    return blame(this.db,this.session(sessionId).checkpointId,path)
  }
  // If the GM submitted first, item recognitions must still name its real narrative floor.
  private joinedFloor(head:string,action:string,payload:Json) {
    const join=this.extension.settlement
    if(action!==join?.confirm) return
    const key=settlementKey(this.extension,action,payload)
    if (!key) return
    const row=this.statement(`${runPath}
      SELECT f.id FROM floors f JOIN lineage l ON l.id=f.checkpointId WHERE f.action=? AND CASE WHEN json_type(f.presentation,'$.facts') IS NULL THEN json_extract(f.input,'$.decisionId')
        ELSE json_extract(f.presentation,'$.facts.settlement.decisionId') END=? ORDER BY l.depth LIMIT 1`).get(head,join.submit,key)
    return row && String(row.id)
  }
  // A player-first confirmation has no floor. Look for its committed receipt on this run's path.
  private hasConfirmation(sessionId:string, head:string, decisionId:string) {
    const join=this.extension.settlement
    if (!join) return false
    return !!this.statement(`${runPath}
      SELECT 1 FROM executions e JOIN execution_events v ON v.executionId=e.id AND v.seq=1
      JOIN lineage l ON l.id=json_extract(e.receipt,'$.checkpointId')
      WHERE e.sessionId=? AND e.status='done' AND json_extract(v.data,'$.action')=? AND
        CASE WHEN json_type(e.receipt,'$.facts') IS NULL THEN json_extract(v.data,'$.payload.decisionId')
          ELSE json_extract(e.receipt,'$.facts.settlement.decisionId') END=?
      LIMIT 1`).get(head,sessionId,join.confirm,decisionId)
  }
  private readingHead(scope:Identity, previous?:string) {
    const current=this.current(scope)
    let head=current.checkpointId
    // Only earlier run ends on this branch can be selected as an archive.
    while (previous && head!==previous) {
      const older=this.statement(`SELECT start.parent FROM checkpoints point JOIN checkpoints start
        ON start.id=point.runStart WHERE point.id=?`).get(head)?.parent
      if (!older) return reject('INVALID_ACTION')
      head=String(older)
    }
    return head
  }

  reading(scope:Identity, selection:{previous?:string;zoneId?:string;floorIds?:string[]}) {
    const head=this.readingHead(scope,selection.previous)
    const {zoneId,floorIds}=selection
    const floors=this.history(scope.sessionId,{head,zoneId,floorIds,light:true,archived:!!selection.previous})
    const path=this.statement(`${runPath} SELECT id,parent FROM lineage ORDER BY depth`).all(head)
    const previous=path.at(-1)?.parent
    const loose=floorIds ? [] : looseExecutions(this.db,scope.sessionId,scope.branchId,head)
    return {
      head, previous:previous ? String(previous) : undefined,
      checkpoints:floorIds || zoneId ? undefined : path.map(p=>String(p.id)),
      records:progressLog(this.db,loose.map(r=>String(r.id))),
      rows:readingRows(this.db,scope.branchId,floors,!!zoneId),
    }
  }

  // Only user command data is needed to join a simultaneous retry from the game.
  retryInput(scope:Identity,executionId:string) {
    const head=this.current(scope).checkpointId
    const row=this.statement(`${runPath} SELECT json_extract(v.data,'$.action') action,v.data->'$.payload' payload,
      json_extract(v.data,'$.rerollFrom') rerollFrom FROM executions e JOIN execution_events v ON e.id=v.executionId
      WHERE e.id=? AND e.sessionId=? AND e.branchId=? AND e.status IN ('failed','cancelled') AND v.seq=1
        AND json_extract(v.data,'$.expectedCheckpointId') IN (SELECT id FROM lineage)`)
      .get(head,executionId,scope.sessionId,scope.branchId)
    if (!row) return reject('INVALID_ACTION')
    return {action:String(row.action),payload:JSON.parse(String(row.payload)) as Json,
      rerollFrom:row.rerollFrom ? String(row.rerollFrom) : undefined}
  }

  executionDetail(scope:Identity, executionId:string, previous?:string) {
    const head=this.readingHead(scope,previous)
    const floor=this.history(scope.sessionId,{head,executionId,archived:!!previous})[0]
    if (!floor && !looseExecutions(this.db,scope.sessionId,scope.branchId,head,executionId).length)
      return reject('INVALID_ACTION')
    const events=floor ? executionEvent.array().parse(floor.evidence) : this.journal.events(executionId)
    // Never send the same execution log twice.
    return {events,floor:floor && {...floor,evidence:[] as Json}}
  }

  history(sessionId: string, selection?:Selection) {
    const head=selection?.head ?? this.session(sessionId).checkpointId
    const light=selection?.light
    const get=this.statement(floorQuery(selection))
    const params=[
      ...(selection?.executionId ? [selection.executionId] : selection?.zoneId ? [selection.zoneId] : []),
      ...(selection?.floorIds ? [JSON.stringify(selection.floorIds)] : []),
    ]
    const join=this.extension.settlement
    const updates=new Map<string,unknown>()
    const changes=selection?.zoneId ? undefined : recapChanges(this.db,head,selection?.floorIds)
    const legacyJoins=new Map<string,{quote:string;changes:string[]}>()
    // Only receipts on this head's immutable path may complete an inherited GM floor.
    if(join) {
      const rows=this.statement(`${runPath}
        SELECT CASE WHEN json_type(e.receipt,'$.facts') IS NULL
          THEN coalesce(json_extract(e.receipt,'$.result.recap'),json_extract(e.receipt,'$.result.sceneRecap'))
          ELSE json_extract(e.receipt,'$.facts.recap') END recap,
          CASE WHEN json_type(e.receipt,'$.facts') IS NULL THEN json_extract(e.receipt,'$.result.settlementFloorId')
          ELSE json_extract(e.receipt,'$.facts.settlement.sourceFloorId') END target
        FROM executions e JOIN execution_events v ON v.executionId=e.id AND v.seq=1
        JOIN lineage ON lineage.id=json_extract(e.receipt,'$.checkpointId')
        WHERE e.sessionId=? AND e.status='done' AND json_extract(v.data,'$.action')=?
          AND target IS NOT NULL`).all(head,sessionId,join.confirm)
      for (const row of rows) updates.set(String(row.target),JSON.parse(String(row.recap ?? 'null')))
    }
    const visible=light ? undefined : new Set(this.statement(`${runPath} SELECT id FROM lineage`).all(head).map(c=>c.id))
    return get.all(head,...params).flatMap(row => {
      const action = String(row.action)
      const input: Json = JSON.parse(String(row.input))
      const stored = z.object({ facts:sceneFacts.optional(), display: floorDisplay, result: wireJson, turns: wireJson.array().optional() })
        .parse({...JSON.parse(String(row.presentation)),...(row.facts && {facts:JSON.parse(String(row.facts))})})
      const result=stored.result && typeof stored.result==='object' && !Array.isArray(stored.result) ? stored.result : {}
      const receipt = receiptSchema.parse(JSON.parse(String(row.receipt)))
      const legacy = stored.facts ? undefined : historicalFacts(input,result,
        row.lastMode==='close' ? [{mode:'close'}] : stored.turns,receipt.clientRequestId)
      const decision = stored.facts?.settlement?.decisionId ?? legacy?.decision
      const closes = stored.facts?.closes ?? legacy?.closes
      if (stored.facts) {
        stored.display.zone = stored.facts.zone && zoneRef.parse(stored.facts.zone)
        stored.display.eventOrigin = stored.facts.eventOrigin
      }
      // Older releases recorded the two halves as separate floors. Read their committed delta in place.
      const oldLines=stored.display.summary ?? []
      const prefix=join?.legacyQuotePrefix
      const shot=prefix && oldLines.find(line=>line.startsWith(prefix))
      const historical = shot && prefix ? {quote:shot.slice(prefix.length),changes:oldLines.filter(line=>line!==shot)} : undefined
      if(action===join?.confirm && decision && historical) legacyJoins.set(decision,historical)
      const published = recapSchema.safeParse(stored.facts ? stored.facts.recap ?? updates.get(String(row.id)) : result.recap)
      const isSettlement = (action===join?.submit || action===join?.localSubmit) && !!decision
      const recapTool = this.extension.actionPolicies?.[action]?.recapTool ?? (isSettlement ? action : undefined)
      const isPending = isSettlement && (stored.facts?.settlement?.pending ?? legacy?.pending) && !updates.has(String(row.id))
      const archived = stored.facts ? undefined : isSettlement
        ? updates.get(String(row.id)) ?? legacyJoins.get(decision!) ?? result.recap ?? result.sceneRecap ?? historical
        : result.recap
      const recap = isPending ? undefined : published.success ? published.data
        : recapTool && (archived || (!isSettlement && oldLines.length)) ? archivedRecap(
          archived, isSettlement ? '场后复盘' : stored.display.label, result.episodes ?? result.tracks, isSettlement ? [] : oldLines,
        ) : undefined
      if (isSettlement) legacyJoins.delete(decision!)
      // An old option index addresses choices in the input checkpoint, never today's scene.
      if (!light && legacy && !stored.display.playerOrigin && row.parent) {
        const player = this.describe(String(row.parent), {action, payload: input, clientRequestId: receipt.clientRequestId})
        if (player) Object.assign(stored.display, {playerOrigin: player.playerOrigin, text: player.text})
      }
      const outputs: PublicReply[] = []
      const pages: WriterPage[] = []
      const evidence: Json = light ? [] : row.evidence ? JSON.parse(String(row.evidence)) : wire(this.journal.events(receipt.executionId)
        .filter(event=>event.kind!=='compaction' || visible?.has(String(record(event.data)?.coveredThroughCheckpointId))))
      const recapSource = !light && recap && recapTool ? recapEvidence(evidence,recapTool) : undefined
      const hasRecapSource=light && recap && recapTool && this.statement(`SELECT 1 FROM execution_events done
        WHERE done.executionId=? AND done.kind='tool_result' AND done.data->>'name'=?
          AND done.seq>(SELECT max(seq) FROM execution_events WHERE executionId=done.executionId AND kind='running')
          AND EXISTS (SELECT 1 FROM execution_events call WHERE call.executionId=done.executionId
            AND call.kind='tool_call' AND call.data->>'toolCallId'=done.data->>'toolCallId'
            AND json_type(call.data,'$.input') IS NOT NULL) LIMIT 1`).get(receipt.executionId,recapTool)
      const appliedChanges = recap && changes?.get(String(row.id))
      for (const item of stored.turns ?? []) {
        if (!item || typeof item !== 'object' || Array.isArray(item) || !Object.hasOwn(item, 'value')) continue
        // v0.4 Writer floors predate the publication tag; their committed value was the scene.
        const publication = item.publication === undefined ? {scope: 'scene', format: 'json'} : item.publication
        if (!publication || typeof publication !== 'object' || Array.isArray(publication) || typeof publication.format !== 'string') continue
        if (item.page) pages.push(writerPage.parse(item.page))
        else if (publication.scope === 'scene' && this.extension.agent?.displayReading && typeof item.presetId === 'string') {
          const blocks = this.extension.agent.displayReading(item.presetId, item.value)
          if (blocks.length) {
            const toolCallId=String(item.toolCallId ?? '')
            const events=executionEvent.array().safeParse(evidence)
            pages.push({blocks,toolCallId,...(events.success && toolCallId ? historicalSource(events.data,toolCallId) : {})})
          }
        }
        if (!light || !item.page) outputs.push(publicReply.parse({scope: publication.scope, [publication.format]: item.value}))
      }
      if (!stored.turns?.length && stored.display.response !== undefined)
        outputs.push({scope: 'scene', text: stored.display.response})
      return [{
        id: String(row.id), checkpointId: String(row.checkpointId), canFork: !selection?.archived,
        action, input, presentation: {...stored, closes, settlementFor:isSettlement ? decision : undefined, outputs, pages, ...(recap && {recap}),
          ...(hasRecapSource && {hasRecapSource:true}), ...(recapSource && {recapSource}), ...(appliedChanges && {appliedChanges})}, receipt,
        evidence,
      }]

    })
  }
  executions(sessionId: string, branchId: string) {
    this.session(sessionId)
    if (!this.statement('SELECT 1 FROM branches WHERE sessionId=? AND id=? AND archivedAt IS NULL').get(sessionId,branchId)) return []
    const rows = this.journal.list(sessionId, branchId)
    if (!this.extension.describePlayer) return rows
    let lineage: Set<string> | undefined
    for (const row of rows) {
      const first = row.events[0]
      if (first?.kind !== 'running' || !first.data || typeof first.data !== 'object' || Array.isArray(first.data) ||
          Object.hasOwn(first.data, 'player') || row.status === 'done') continue
      const {action, expectedCheckpointId, payload} = first.data
      if (typeof action !== 'string' || typeof expectedCheckpointId !== 'string' || payload === undefined) continue
      if (!lineage) {
        const branch = this.statement('SELECT head FROM branches WHERE sessionId=? AND id=?').get(sessionId, branchId)
        lineage = new Set(branch ? this.lineage(String(branch.head)).map(p => String(p.id)) : [])
      }
      if (!lineage.has(expectedCheckpointId)) continue
      const player = this.describe(expectedCheckpointId, {action, payload, clientRequestId: first.clientRequestId})
      if (player) first.data = {...first.data, player}
    }
    return rows
  }
  connection(sessionId:string) {
    const session=this.session(sessionId)
    const running=this.statement("SELECT id FROM executions WHERE sessionId=? AND branchId=? AND status='running'")
      .all(sessionId,session.branchId)
    return {scope:identity.parse(session),revision:session.revision,progress:progressLog(this.db,running.map(r=>String(r.id)))}
  }
  view(sessionId: string): Snapshot {
    const session = this.session(sessionId)
    const state = this.readCheckpoint(session.checkpointId)
    const head=this.statement('SELECT id,label,runStart FROM checkpoints WHERE id=?').get(session.checkpointId)!
    const count=this.statement(`WITH RECURSIVE path(id) AS (
      SELECT ? UNION ALL SELECT parent FROM checkpoints JOIN path ON checkpoints.id=path.id WHERE parent IS NOT NULL
    ) SELECT count(*) n FROM path`).get(session.checkpointId)!
    return snapshot.parse({
      ...session,
      viewSchemaVersion: 1,
      view: this.extension.projectView(state),
      activeZone: zoneRef.nullable().parse(this.extension.activeZone?.(state) ?? null),
      branches: this.statement('SELECT id,name FROM branches WHERE sessionId=? AND archivedAt IS NULL ORDER BY openingNumber,branchNumber').all(
        sessionId,
      ),
      checkpoints: [head],
      checkpointCount: Number(count.n),
      runStart: head.runStart,
    })
  }
  lookup(identity: Identity, source: string, request: string) {
    const current=this.current(identity)
    const row = this.statement(
      "SELECT receipt FROM executions WHERE sessionId=? AND branchId=? AND clientRequestId=? AND status='done'",
    ).get(identity.sessionId, source, request)
    if (!row) return null
    const receipt=receiptSchema.parse(JSON.parse(String(row.receipt)))
    return this.lineage(current.checkpointId).some(p=>p.id===receipt.checkpointId)
      ? {...receipt,replayed:true} : null
  }
  private current(scope: Identity) {
    const current = this.session(scope.sessionId)
    if (!sameMount(current, scope)) return reject('MOUNT_STALE')
    return current
  }
  private checkHead(scope:Identity, head:string) {
    const current=this.current(scope)
    if (current.checkpointId!==head) return reject('HEAD_STALE')
    return current
  }
  async replayExecution(scope:Identity & {expectedCheckpointId:string; clientRequestId:string;attempt?:number}, executionId:string, operation:'resume'|'retry'|'reroll') {
    const initial=this.current(scope)
    const row=this.statement(`SELECT e.branchId,e.clientRequestId,e.status,v.data,f.checkpointId,c.parent
      FROM executions e JOIN execution_events v ON v.executionId=e.id AND v.seq=1
      LEFT JOIN floors f ON f.executionId=e.id LEFT JOIN checkpoints c ON c.id=f.checkpointId
      WHERE e.id=? AND e.sessionId=?`).get(executionId,scope.sessionId)
    if (!row) return reject('INVALID_ACTION')
    const original=z.object({action:z.string(),payload:wireJson,expectedCheckpointId:z.string(),rerollFrom:z.string().optional()}).parse(JSON.parse(String(row.data)))
    const {action,payload}=original
    if (operation!=='reroll') {
      if (row.branchId!==initial.branchId || this.extension.stateOnlyActions?.includes(action)) return reject('INVALID_ACTION')
      const clientRequestId=operation==='resume' ? String(row.clientRequestId) : scope.clientRequestId
      const saved=this.lookup(scope,scope.branchId,clientRequestId)
      if (saved) {
        const prior=this.statement('SELECT fingerprint FROM executions WHERE id=?').get(saved.executionId)
        if (prior?.fingerprint!==requestFingerprint(original,original.rerollFrom)) return reject('REQUEST_CONFLICT')
        return {receipt:saved,snapshot:this.view(scope.sessionId)}
      }
      if (!['failed','cancelled'].includes(String(row.status)) && !(operation==='resume' && row.status==='running'))
        return reject('INVALID_ACTION')
      const point=this.journal.recovery(executionId)
      if (scope.attempt!==undefined && scope.attempt!==point?.attempt && row.status!=='running') return reject('REQUEST_CONFLICT')
      if (operation==='resume' && !point) return reject('INVALID_ACTION')
      const recovery=point && {executionId,mode:operation,attempt:scope.attempt ?? point.attempt}
      const pending=this.extension.agent?.pending?.(this.readCheckpoint(initial.checkpointId))
      const background = action===this.extension.settlement?.submit && pending && pending.decisionId === settlementKey(this.extension,action,payload)
      this.checkHead(scope,scope.expectedCheckpointId)
      if (background) {
        const snapshot=this.view(scope.sessionId)
        this.refresh(snapshot,recovery,operation==='retry')
        return {snapshot}
      }
      if (original.expectedCheckpointId!==initial.checkpointId || this.extension.internalActions?.includes(action)) return reject('HEAD_STALE')
      return this.submit({...scope,clientRequestId,action,payload,recovery},original.rerollFrom)
    }
    this.checkHead(scope,scope.expectedCheckpointId)
    if (row.status!=='done' || row.checkpointId!==initial.checkpointId || typeof row.parent!=='string' || !this.extension.actionPolicies?.[action]?.reroll)
      return reject('INVALID_ACTION')
    return this.submit({...scope,action,payload},row.parent)
  }
  returnBeforeEntry(c:Command) {
    return this.execute({...c,action:'returnBeforeEntry'})
  }
  private beforeEntry(c:Command) {
    const {openingAction}=z.strictObject({openingAction:z.string()}).parse(c.payload)
    const entryAction=this.extension.actionPolicies?.[openingAction]?.entryAction
    const head=this.checkHead(c,c.expectedCheckpointId)
    const entry=this.statement('SELECT f.action,c.parent FROM floors f JOIN checkpoints c ON c.id=f.checkpointId WHERE f.checkpointId=?').get(head.checkpointId)
    if (!entryAction || entry?.action!==entryAction || typeof entry.parent!=='string') return reject('INVALID_ACTION')
    return entry.parent
  }
  private readonly inFlight = new Map<string, {
    fingerprint: string
    result: Promise<{receipt: Receipt; snapshot: Snapshot}>
  }>()
  private readonly activeCommands = new Set<string>()
  private recoveryTarget(c:Command,head:string,rerollFrom?:string) {
    const choice=c.recovery
    if (!choice) return
    const row=this.statement(`SELECT e.clientRequestId,e.fingerprint,e.status,r.attempt FROM executions e
      JOIN execution_recovery r ON r.executionId=e.id WHERE e.id=? AND e.sessionId=? AND e.branchId=?`)
      .get(choice.executionId,c.sessionId,c.branchId)
    if (!row || row.attempt!==choice.attempt || !['failed','cancelled'].includes(String(row.status)))
      return reject('REQUEST_CONFLICT')
    if (head!==c.expectedCheckpointId) return reject('HEAD_STALE')
    const pending=this.extension.agent?.pending?.(this.readCheckpoint(head))
    if (pending && this.backgroundRequest(c,head,pending.decisionId).clientRequestId===row.clientRequestId) return choice
    if (row.fingerprint!==requestFingerprint(c,rerollFrom) ||
        (choice.mode==='resume')!==(c.clientRequestId===row.clientRequestId)) return reject('REQUEST_CONFLICT')
  }
  execute(c:Command) {
    return this.submit(c)
  }
  private async submit(c:Command,rerollFrom?:string) {
    const head = this.current(c).checkpointId
    const key = canonical([c.sessionId, c.branchId, c.mountId, c.mountEpoch, c.clientRequestId])
    const fingerprint = canonical([c.action, c.payload, c.expectedCheckpointId,c.recovery ?? null,rerollFrom ?? null])
    const pending = this.inFlight.get(key)
    if (pending) {
      if (pending.fingerprint !== fingerprint) return reject('REQUEST_CONFLICT')
      const completed = await pending.result
      return {...completed, receipt: {...completed.receipt, replayed: true}}
    }
    if (c.recovery) {
      const saved=this.lookup(c,c.branchId,c.clientRequestId)
      if (saved) {
        const original=this.statement('SELECT fingerprint FROM executions WHERE id=?').get(saved.executionId)
        if (original?.fingerprint!==requestFingerprint(c,rerollFrom)) return reject('REQUEST_CONFLICT')
        return {receipt:saved,snapshot:this.view(c.sessionId)}
      }
    }
    const followup=this.recoveryTarget(c,head,rerollFrom)
    if (head!==c.expectedCheckpointId && !this.extension.agent?.joinedActions?.includes(c.action) &&
      !this.statement('SELECT 1 FROM executions WHERE sessionId=? AND branchId=? AND clientRequestId=?').get(c.sessionId,c.branchId,c.clientRequestId))
      return reject('HEAD_STALE')
    const sameCommand = canonical([c.sessionId,c.branchId,c.mountId,c.mountEpoch,c.action,c.payload,c.expectedCheckpointId])
    if (this.activeCommands.has(sameCommand)) return reject('UNAVAILABLE')
    this.activeCommands.add(sameCommand)
    const result = followup ? this.start({...c,recovery:undefined},{followup}) : this.start(c,{rerollFrom})
    this.inFlight.set(key, {fingerprint,result})
    try {
      return await result
    } finally {
      this.inFlight.delete(key)
      this.activeCommands.delete(sameCommand)
    }
  }
  private describe(checkpoint: string, event: TaskEvent) {
    if (!this.extension.describePlayer) return
    // Origin is optional metadata. A malformed command still gets its durable failure.
    try {
      const player = this.extension.describePlayer(this.readCheckpoint(checkpoint), event)
      if (player) return playerMessage.parse(player)
    } catch {
      // The authoritative reducer or CAS still validates the command and reports its own error.
      return undefined
    }
  }
  private async start(c:Command,options:StartOptions<S>={}) {
    const {background,join,followup,rerollFrom}=options
    const binding=this.settings?.capture()
    const models=this.modelAccess(binding)
    const describePlayer=()=>{
      if (background || !this.extension.describePlayer) return
      const head = this.current(c).checkpointId
      if (head === c.expectedCheckpointId || this.lineage(head).some(p => p.id === c.expectedCheckpointId))
        return this.describe(rerollFrom ?? c.expectedCheckpointId, c)
    }
    const ticket=this.journal.begin(c,reject,{
      describePlayer,rerollFrom,
      modelSettings:binding && {mode:binding.mode,revision:binding.revision},
      settlementFor:c.action===this.extension.settlement?.submit || c.action===this.extension.settlement?.localSubmit
        ? settlementKey(this.extension,c.action,c.payload) : undefined,
    })
    if ('replayed' in ticket) {
      const snapshot=this.view(c.sessionId)
      if (!this.lineage(snapshot.checkpointId).some(point=>point.id===ticket.checkpointId)) return reject('HEAD_STALE')
      return {receipt:ticket,snapshot}
    }
    const key=c.sessionId+'/'+c.branchId
    const controller=new AbortController()
    this.active.set(ticket.executionId,{scope:c,controller})
    try {
      if (followup) ticket.followup=followup
      if (['switch','fork','resetRun','returnBeforeEntry'].includes(c.action)) return this.commit(ticket)
      if (join) return await this.queue.run(key,()=>this.commit(ticket,join))
      if (background) return await this.perform(ticket,models,true)
      return await this.queue.run(key,()=>this.perform(ticket,models))
    } catch (error) {
      const code:Code=error instanceof Rejected ? error.code : controller.signal.aborted ? 'CANCELLED' :
        error instanceof Error && error.name==='AbortError' ? 'CANCELLED' :
        error instanceof Error && error.name==='ZodError' ? 'INVALID_ACTION' : 'UNAVAILABLE'
      const status=code==='CANCELLED'||code==='MOUNT_STALE'?'cancelled':'failed'
      const event=transaction(this.db,()=>{
        if (error instanceof RecoveryMismatch)
          this.statement('DELETE FROM execution_recovery WHERE executionId=?').run(ticket.executionId)
        const kind=error instanceof ModelFailure ? error.kind
          : error instanceof TextToolError ? 'tool_format' : undefined
        return this.journal.finish(ticket,status,wire({code,kind,recoveryMismatch:error instanceof RecoveryMismatch || undefined,error:errorDetail(error)}))
      })
      this.journal.publish(event)
      throw new Rejected(code,ticket.executionId,error)
    } finally {this.active.delete(ticket.executionId)}
  }
  private readonly jobs = new Set<string>()
  private readonly errors = new Map<string, {scope:Identity; decisionId:string; executionId?:string}>()
  private readonly pendingObservers = new Set<(scope:Identity, decisionId:string, executionId?:string)=>void>()
  onPendingFailure(notify:(scope:Identity, decisionId:string, executionId?:string)=>void) {
    this.pendingObservers.add(notify)
    return () => this.pendingObservers.delete(notify)
  }
  pendingFailure(s:Identity) {
    const error=this.errors.get(s.sessionId)
    return error && sameMount(s,error.scope) ? error : undefined
  }
  pendingError(sessionId: string) { return this.pendingFailure(this.session(sessionId))?.decisionId }
  private backgroundRequest(scope:Identity,head:string,decisionId:string) {
    const key='background/'+decisionId
    const last=this.statement(`SELECT e.id,e.status,e.clientRequestId,json_extract(v.data,'$.expectedCheckpointId') base,
        (SELECT json_extract(data,'$.recoveryMismatch') FROM execution_events
          WHERE executionId=e.id AND kind='failed' ORDER BY seq DESC LIMIT 1) mismatch
      FROM executions e JOIN execution_events v ON v.executionId=e.id AND v.seq=1
      WHERE e.sessionId=? AND e.branchId=? AND (e.clientRequestId=? OR
        (e.clientRequestId LIKE 'background/revisit/%' AND json_extract(v.data,'$.settlementFor')=?))
      ORDER BY e.rowid DESC LIMIT 1`).get(scope.sessionId,scope.branchId,key,decisionId)
    if (!last) return {clientRequestId:key,expectedCheckpointId:head}
    // Loading a pre-settlement save can make a previously completed decision pending again.
    if (last.status==='done' || !this.inCurrentRun(head,String(last.base)))
      return {clientRequestId:'background/revisit/'+last.id,expectedCheckpointId:head}
    return {clientRequestId:String(last.clientRequestId),expectedCheckpointId:String(last.base),
      point:this.journal.recovery(String(last.id)),
      mismatched:last.status==='failed' && last.mismatch ? String(last.id) : undefined}
  }
  private refresh(s: Snapshot,choice?:Command['recovery'],retry=false) {
    const queued=this.scheduled.get(s.sessionId)
    if (queued && (!this.scheduledHere(s,s.checkpointId) || (s.activeZone && s.activeZone.zoneId!==queued.zoneId)))
      this.scheduled.delete(s.sessionId)
    for (const {controller,scope} of this.active.values())
      if (scope.sessionId===s.sessionId && !sameMount(scope,s)) controller.abort()
    if ((!this.settings && !this.models) || !this.extension.agent?.pending) return
    const state=this.readCheckpoint(s.checkpointId)
    const next=this.extension.agent.pending(state)
    if (!next) { this.errors.delete(s.sessionId); return }
    // A remount must wait for the old attempt to release the same journal request.
    const key=JSON.stringify([s.sessionId,s.branchId,next.decisionId])
    if (this.jobs.has(key)) return
    this.errors.delete(s.sessionId)
    const {clientRequestId,expectedCheckpointId,point,mismatched}=this.backgroundRequest(s,s.checkpointId,next.decisionId)
    // Mounting the same pending decision again must not implicitly start a fresh model call.
    if (mismatched && !retry) {
      this.errors.set(s.sessionId,{scope:identity.parse(s),decisionId:next.decisionId,executionId:mismatched})
      return
    }
    this.jobs.add(key)
    const recovery=choice ?? (point && {executionId:point.executionId,attempt:point.attempt,mode:'resume' as const})
    const c: Command={...s,action:next.action,clientRequestId,expectedCheckpointId,payload:next.payload ?? {decisionId:next.decisionId},recovery}
    void this.start(c,{background:true}).then(() => this.jobs.delete(key), error => {
      this.jobs.delete(key)
      if (!this.db.isOpen || !this.statement("SELECT 1 FROM sessions WHERE id=? AND archivedAt IS NULL").get(s.sessionId)) return
      const current=this.session(s.sessionId)
      if (!current.mountId || current.branchId!==s.branchId || this.extension.agent?.pending?.(this.readCheckpoint(current.checkpointId))?.decisionId!==next.decisionId) return
      if (!sameMount(current,s)) {
        this.refresh(this.view(s.sessionId))
        return
      }
      const executionId=error instanceof Rejected ? error.executionId : undefined
      const scope={sessionId:s.sessionId,branchId:s.branchId,mountId:s.mountId,mountEpoch:s.mountEpoch}
      this.errors.set(s.sessionId,{scope,decisionId:next.decisionId,executionId})
      for(const notify of this.pendingObservers) notify(scope,next.decisionId,executionId)
    })
  }
  private async perform(ticket:Ticket, models:ModelAccess|undefined, background=false) {
    const c=ticket.command
    const controller=this.active.get(ticket.executionId)!.controller
    const head=this.current(c).checkpointId
    controller.signal.throwIfAborted()
    if (!models && this.extension.requiresModels?.includes(c.action)) return reject('UNAVAILABLE')
    const n=this.extension.agent
    const id = n?.joinedActions?.includes(c.action) ? settlementKey(this.extension,c.action,c.payload) : undefined
    if (n?.joinedActions?.includes(c.action) && !id) return reject('INVALID_ACTION')
    const join = id ? (s:S)=> n?.decision?.(s)===id : undefined
    if (head!==c.expectedCheckpointId && (!join || !this.inCurrentRun(head,c.expectedCheckpointId) ||
      !join(this.readCheckpoint(head)) || !join(this.readCheckpoint(c.expectedCheckpointId)))) return reject('HEAD_STALE')
    const progress=c.recovery?.mode==='resume' ? this.journal.progress(ticket) : undefined
    // Generate against the parent, while the delivered version remains the CAS head.
    const base=ticket.rerollFrom ?? head
    const source=progress?.head ?? base
    if (source!==base && (!join || !this.inCurrentRun(head,source) || !join(this.readCheckpoint(source)))) return reject('HEAD_STALE')
    const state=this.readCheckpoint(source)
    const event={action:c.action,payload:c.payload,clientRequestId:c.clientRequestId}
    const policy=n?.dispatch(state,event) ?? {lane:'reducer' as const}
    this.journal.event(ticket,'dispatch',wire(policy))
    checkProgress(!progress || policy.lane!=='reducer')
    if (ticket.followup && policy.lane!=='reducer') return reject('INVALID_ACTION')
    if (policy.lane==='reducer') return this.commit(ticket,join,undefined,undefined,models)
    if (!models && !(this.demo && policy.lane==='direct_writer')) return reject('UNAVAILABLE')
    {
      const catalog=this.extension.readLoreCatalog?.() ?? []
      const signature=progressHash([this.extension.appId,this.release,packageRevisions.get(this.extension),state,policy,n?.skill,catalog])
      checkProgress(!progress || (progress.version===1 && signature===progress.signature))
      const recorder=this.journal.recorder(ticket,progress ?? startProgress(source,signature))
      const line=policy.lane==='agent' && n?.stateVfs && models
        ? await this.compactor.prepare(source,models,controller.signal) : undefined
      const staged=await runAgent(this.extension,state,event,policy,models,controller.signal,
        (kind,data)=>this.journal.event(ticket,kind,data),n?.stateVfs ? workingMemory(this.db,source,n,event) : undefined,line,
        line && models ? ()=>this.compactor.emergency(source,ticket.executionId,models,controller.signal) : undefined,recorder,catalog)
      const persist=()=>{
        controller.signal.throwIfAborted()
        return this.commit(ticket,join,staged,source,models)
      }
      return background ? await this.queue.run(c.sessionId+'/'+c.branchId,persist) : persist()
    }
  }
  // Server-owned continuations may follow a sibling action for this exact decision.
  // The original envelope and fingerprint remain immutable across retries.
  continueDecision(c: Command, decisionId: string, readDecision: (state: S) => string | null) {
    this.current(c)
    return this.start(c,{join:s=>!!decisionId && readDecision(s)===decisionId})
  }
  private commit(ticket:Ticket, mayFollow?: (state:S)=>boolean, staged?:Staged<S>, sourceHead?:string, models?:ModelAccess) {
    const c=ticket.command
    const result = transaction(this.db, () => {
      const current = this.current(c)
      const head = ticket.rerollFrom ?? current.checkpointId
      if (ticket.rerollFrom && current.checkpointId!==c.expectedCheckpointId) return reject('HEAD_STALE')
      const state = this.readCheckpoint(head)
      if (mayFollow) {
        if (!mayFollow(state)) return reject('HEAD_STALE')
        if (
          head !== c.expectedCheckpointId &&
          (!this.inCurrentRun(head,c.expectedCheckpointId) ||
            !mayFollow(this.readCheckpoint(c.expectedCheckpointId)))
        )
          return reject('HEAD_STALE')
      } else if (current.checkpointId !== c.expectedCheckpointId) return reject('HEAD_STALE')
      const control = ['fork', 'switch', 'resetRun','returnBeforeEntry'].includes(c.action)
      const reservedFloor = !control && this.extension.floorActions?.includes(c.action)
        ? staged?.floorId ?? randomUUID() : undefined
      const sourceFloor=reservedFloor ?? this.joinedFloor(head,c.action,c.payload)
      let outcome = control ? null : staged?.outcome ?? this.extension.apply(state,c.action,c.payload,sourceFloor,undefined,c.clientRequestId)
      if (ticket.followup && outcome?.kind!=='read') return reject('INVALID_ACTION')
      if (staged && (staged.deferred || sourceHead!==head)) {
        let rebased=state
        for(const mutation of staged.mutations) {
          outcome=reduceMutation(this.extension,rebased,mutation,c,staged.floorId)
          rebased=outcome.state
        }
      }
      if ((reservedFloor || ticket.rerollFrom) && outcome?.kind && outcome.kind !== 'commit') return reject('INVALID_ACTION')
      const executionId = ticket.executionId
      let checkpointId = head,
        floorId: string | null = null
      let facts:ReturnType<typeof commitFacts<S>>
      if (control || outcome?.kind === 'reset') {
        const p = z
          .object({ sourceCheckpointId: z.string().optional(), branchId: z.string().optional() })
          .parse(c.payload)
        let branchId = p.branchId
        if (c.action==='returnBeforeEntry') {
          checkpointId=this.beforeEntry(c)
          branchId=c.branchId
          this.moveHead(current,checkpointId)
        } else if (c.action === 'switch') {
          const target = this.statement('SELECT head FROM branches WHERE id=? AND sessionId=? AND archivedAt IS NULL').get(
            branchId ?? '',
            c.sessionId,
          )
          if (!target) return reject('INVALID_ACTION')
          checkpointId = String(target.head)
        } else if (outcome?.kind === 'reset') {
          checkpointId = this.saveCheckpoint(c.sessionId,null,null,outcome.state,'起始观测')
          const read = this.extension.agent?.stateVfs
          if (read) publishChanges(this.db,read,state,{...outcome,runStart:true},checkpointId,executionId)
          branchId = this.createBranch(c.sessionId,checkpointId)
        } else {
          const start = this.statement('SELECT runStart FROM checkpoints WHERE id=?').get(head)!
          checkpointId = c.action === 'fork' ? (p.sourceCheckpointId ?? head) : String(start.runStart)
          if (!this.lineage(head).some((p) => p.id === checkpointId)) return reject('INVALID_ACTION')
          this.readCheckpoint(checkpointId)
          branchId = this.createBranch(c.sessionId,checkpointId,c.branchId)
        }
        this.statement(
          'UPDATE sessions SET branchId=?,mountEpoch=mountEpoch+1,revision=revision+1 WHERE id=?',
        ).run(branchId!, c.sessionId)
      } else if (outcome && outcome.kind !== 'read') {
        const start = String(
          this.statement('SELECT runStart FROM checkpoints WHERE id=?').get(head)!.runStart,
        )
        checkpointId = this.saveCheckpoint(
          c.sessionId,
          head,
          outcome.runStart ? null : start,
          outcome.state,
          outcome.display?.label ?? c.action,
        )
        if (!this.extension.stateOnlyActions?.includes(c.action)) floorId = staged?.floorId ?? reservedFloor ?? randomUUID()
        facts=commitFacts(this.extension,state,outcome,c.action,c.payload,floorId,sourceFloor)
        const half=facts?.settlement
        if (half?.side==='submit') {
          const confirmed=this.hasConfirmation(c.sessionId,head,half.decisionId)
          if (confirmed!==!!outcome.sceneJoined) throw Error('汇合状态与当前分支的确认回执不符')
        }
        if (floorId) {
          this.statement('INSERT INTO floors(id,branchId,checkpointId,action,input,presentation,executionId) VALUES(?,?,?,?,?,?,?)')
            .run(floorId,c.branchId,checkpointId,c.action,canonical(c.payload),
              JSON.stringify({facts,display:{label:c.action,...outcome.display,...ticket.player},result:outcome.result,
                ...(staged?.presentations.length && {turns:staged.presentations})}),executionId)
        }
        const read = this.extension.agent?.stateVfs
        if (read) publishChanges(this.db,read,state,outcome,checkpointId,executionId,floorId ?? sourceFloor)
        if (staged?.gmTurn && !outcome.runStart)
          this.statement('INSERT INTO gm_turns VALUES(?,?)').run(checkpointId,JSON.stringify(staged.gmTurn))
        if (read && outcome.sceneJoined) {
          const target=sourceFloor && this.statement('SELECT executionId FROM floors WHERE id=?').get(sourceFloor)
          this.statement('INSERT INTO gm_joins VALUES(?,?)').run(checkpointId,target ? target.executionId : executionId)
        }
        this.moveHead(current,checkpointId)
        this.statement('UPDATE sessions SET revision=revision+1,mountEpoch=mountEpoch+? WHERE id=?')
          .run(ticket.rerollFrom ? 1 : 0,c.sessionId)
      }
      this.statement('UPDATE sessions SET lastPlayed=? WHERE id=?').run(Date.now(),c.sessionId)
      const receipt: Receipt = {
        clientRequestId: c.clientRequestId,
        executionId,
        checkpointId,
        floorId,
        replayed: false,
        ...(ticket.rerollFrom && {replacesCheckpointId:current.checkpointId}),
        result: outcome?.result ?? null,
        ...(facts && {facts}),
        ...(staged?.publicReplies.length && {publicReplies: staged.publicReplies}),
      }
      const event=this.journal.finish(ticket,'done',wire(receipt),receipt)
      return {receipt,snapshot:this.view(c.sessionId),event,joined:outcome?.sceneJoined}
    })
    this.journal.publish(result.event)
    if (result.joined && this.extension.agent?.stateVfs) {
      const head=result.receipt.checkpointId
      const queued=this.scheduledHere(result.snapshot,head)
      if (queued) this.scheduled.delete(c.sessionId)
      const access=queued ? this.modelAccess() : models
      if (access) {
        const run=queued ? this.compactor.manual(head,access) : this.compactor.afterJoin(head,access)
        void run.catch(error=>console.error('调度压缩失败',error))
      }
    }
    for (const notify of this.observers) {
      try { notify(result.snapshot,result.receipt) } catch (error) { console.error('视图订阅推送失败',error) }
    }
    // A failure scheduling subsequent work cannot invalidate a committed receipt.
    try { this.refresh(result.snapshot,ticket.followup) } catch (error) { console.error('检查后续任务失败',error) }
    return {receipt:result.receipt,snapshot:result.snapshot}
  }
  private moveHead(current:Session,checkpointId:string) {
    const moved=this.statement('UPDATE branches SET head=?,updatedAt=? WHERE id=? AND sessionId=? AND head=?')
      .run(checkpointId,Date.now(),current.branchId,current.sessionId,current.checkpointId)
    if (moved.changes!==1) return reject('HEAD_STALE')
  }
}
