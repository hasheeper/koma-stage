import { runPath } from './causality'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  failureKind,
  receipt,
  type Command,
  type Json,
  type EventKind,
  type ExecutionEvent,
  type Receipt,
  type PlayerMessage,
  type RecoveryPoint,
} from '@koma/protocol'
import { canonical, hash, transaction } from './database'
import {AgentRecovery, checkProgress, type Progress} from './recovery'

export type Ticket = { command: Command; executionId: string; attempt:number; followup?:Command['recovery']; player?: PlayerMessage; rerollFrom?:string }
export function requestFingerprint(c:Pick<Command,'action'|'payload'|'expectedCheckpointId'>,rerollFrom?:string) {
  const parts=[c.action,c.payload,c.expectedCheckpointId]
  if (rerollFrom) parts.push(rerollFrom)
  return hash(canonical(parts))
}
type Scope = Pick<Command, 'sessionId' | 'branchId' | 'mountId' | 'mountEpoch' | 'clientRequestId'>
export class Journal {
  readonly observers = new Set<(event: ExecutionEvent) => void>()
  constructor(private db: DatabaseSync) {
    // This server is the sole owner of its ledger. An unfinished execution has no committed receipt.
    for (const row of db
      .prepare("SELECT id,sessionId,branchId,clientRequestId FROM executions WHERE status='running'")
      .all()) {
      const last = db
        .prepare(
          'SELECT mountId,mountEpoch FROM execution_events WHERE executionId=? ORDER BY seq DESC LIMIT 1',
        )
        .get(row.id)
      if (!last) continue
      const scope = { ...last, ...row } as unknown as Scope
      const event = transaction(db, () => {
        db.prepare("UPDATE executions SET status='cancelled' WHERE id=?").run(row.id)
        const recovery=this.recovery(String(row.id))
        return this.append(scope, String(row.id), 'cancelled', { reason: 'server_restart', ...(recovery && {recovery}) })
      })
      this.publish(event)
    }
  }
  recovery(executionId:string):RecoveryPoint | undefined {
    const row=this.db.prepare(`SELECT r.attempt,e.clientRequestId,json_extract(r.progress,'$.phase') phase
      FROM execution_recovery r JOIN executions e ON r.executionId=e.id WHERE r.executionId=?`).get(executionId)
    if (row) return {executionId,clientRequestId:String(row.clientRequestId),attempt:Number(row.attempt),phase:row.phase as RecoveryPoint['phase']}
  }
  failureInfo(executionId:string) {
    const last=this.db.prepare(`SELECT json_extract(data,'$.kind') kind FROM execution_events
      WHERE executionId=? AND kind IN ('failed','cancelled') ORDER BY seq DESC LIMIT 1`).get(executionId)
    return {executionId,kind:failureKind.safeParse(last?.kind).data,recovery:this.recovery(executionId)}
  }
  progress(ticket:Ticket):Progress | undefined {
    const row=this.db.prepare('SELECT progress FROM execution_recovery WHERE executionId=? AND attempt=?')
      .get(ticket.executionId,ticket.attempt)
    return row && JSON.parse(String(row.progress))
  }
  recorder(ticket:Ticket,point:Progress) {
    const {executionId,attempt}=ticket
    return new AgentRecovery(point,(kind,data,update)=>{
      const event=transaction(this.db,()=>{
        const event=this.append(ticket.command,executionId,kind,data)
        update(event.seq)
        this.db.prepare('INSERT OR REPLACE INTO execution_recovery VALUES(?,?,?)')
          .run(executionId,attempt,JSON.stringify(point))
        return event
      })
      this.publish(event)
      return event.seq
    },(seq,kind)=>{
      const row=this.db.prepare('SELECT data FROM execution_events WHERE executionId=? AND seq=? AND kind=?')
        .get(executionId,seq,kind)
      checkProgress(row)
      return JSON.parse(String(row.data))
    })
  }
  append(scope: Scope, executionId: string, kind: EventKind, data: Json): ExecutionEvent {
    const at = Date.now()
    const row = this.db
      .prepare(
        `INSERT INTO execution_events
      SELECT ?,coalesce(max(seq),0)+1,?,?,?,?,? FROM execution_events WHERE executionId=? RETURNING seq`,
      )
      .get(executionId, at, scope.mountId, scope.mountEpoch, kind, JSON.stringify(data), executionId)!
    const { sessionId, branchId, clientRequestId, mountId, mountEpoch } = scope
    return {
      sessionId,
      branchId,
      clientRequestId,
      mountId,
      mountEpoch,
      executionId,
      seq: Number(row.seq),
      at,
      kind,
      data,
    }
  }
  publish(event: ExecutionEvent) {
    for (const notify of this.observers) {
      try {
        notify(event)
      } catch (error) {
        console.error('执行订阅推送失败', error)
      }
    }
  }
  begin(c: Command, reject: (reason: 'REQUEST_CONFLICT' | 'UNAVAILABLE') => never, options:{
    modelSettings?:Json
    describePlayer?: () => PlayerMessage | undefined
    settlementFor?:string
    rerollFrom?:string
  }): Ticket | Receipt {
    const {modelSettings,describePlayer,settlementFor,rerollFrom}=options
    const result = transaction(this.db, () => {
      const fp = requestFingerprint(c,rerollFrom)
      const prev = this.db
        .prepare('SELECT * FROM executions WHERE sessionId=? AND branchId=? AND clientRequestId=?')
        .get(c.sessionId, c.branchId, c.clientRequestId)
      if (prev && prev.fingerprint !== fp) return reject('REQUEST_CONFLICT')
      if (prev?.status === 'done')
        return { ...receipt.parse(JSON.parse(String(prev.receipt))), replayed: true }
      if (prev?.status === 'running') return reject('UNAVAILABLE')
      const id = prev ? String(prev.id) : randomUUID()
      if (prev) this.db.prepare("UPDATE executions SET status='running' WHERE id=?").run(id)
      else
        this.db
          .prepare(
            `INSERT INTO executions(id,sessionId,branchId,clientRequestId,fingerprint,receipt,status)
        VALUES(?,?,?,?,?,'null','running')`,
          )
          .run(id, c.sessionId, c.branchId, c.clientRequestId, fp)
      const first = prev && this.db.prepare('SELECT data FROM execution_events WHERE executionId=? AND seq=1').get(id)
      const player = first ? JSON.parse(String(first.data)).player : describePlayer?.()
      const event=this.append(c, id, 'running', {
        player: player ?? null,
        ...(c.recovery && {recovery:c.recovery}),
        ...(settlementFor && {settlementFor}),
        ...(rerollFrom && {rerollFrom}),
        action: c.action,
        payload: c.payload,
        expectedCheckpointId: c.expectedCheckpointId,
        ...(modelSettings && {modelSettings}),
      })
      if (c.recovery?.mode==='resume') {
        const updated=this.db.prepare('UPDATE execution_recovery SET attempt=? WHERE executionId=? AND attempt=?')
          .run(event.seq,id,c.recovery.attempt)
        if (updated.changes!==1) return reject('REQUEST_CONFLICT')
      } else {
        if (prev) this.db.prepare('DELETE FROM execution_recovery WHERE executionId=?').run(id)
        if (c.recovery) this.db.prepare('DELETE FROM execution_recovery WHERE executionId=? AND attempt=?')
          .run(c.recovery.executionId,c.recovery.attempt)
      }
      return event
    })
    if ('replayed' in result) return result
    this.publish(result)
    return { command: c, executionId: result.executionId, attempt:result.seq, rerollFrom, player: (result.data as {player?: PlayerMessage}).player }
  }
  event(t: Ticket, kind: EventKind, data: Json) {
    const event = this.append(t.command, t.executionId, kind, data)
    this.publish(event)
    return event.seq
  }
  finish(t: Ticket, kind: 'done' | 'failed' | 'cancelled', data: Json, receipt?: Receipt) {
    if (kind==='done') this.db.prepare('DELETE FROM execution_recovery WHERE executionId=?').run(t.executionId)
    else {
      const recovery=this.recovery(t.executionId)
      if (recovery && data && typeof data==='object' && !Array.isArray(data)) data={...data,recovery}
    }
    this.db
      .prepare("UPDATE executions SET status=?,receipt=? WHERE id=? AND status='running'")
      .run(kind, JSON.stringify(receipt ?? null), t.executionId)
    if (kind === 'failed' && data && typeof data === 'object' && !Array.isArray(data)) {
      const response = this.db.prepare(`SELECT seq FROM execution_events
        WHERE executionId=? AND kind='model_response' AND seq > (
          SELECT max(seq) FROM execution_events WHERE executionId=? AND kind='running'
        ) ORDER BY seq DESC LIMIT 1`).get(t.executionId,t.executionId)
      if (response) data = {...data, modelResponseSeq:Number(response.seq)}
    }
    return this.append(t.command, t.executionId, kind, data)
  }
  events(id: string): ExecutionEvent[] {
    return this.db
      .prepare(
        `SELECT e.sessionId,e.branchId,e.clientRequestId,v.* FROM execution_events v
      JOIN executions e ON e.id=v.executionId WHERE v.executionId=? ORDER BY v.seq`,
      )
      .all(id)
      .map((row) => ({ ...row, data: JSON.parse(String(row.data)) }) as ExecutionEvent)
  }
  list(sessionId: string, branchId: string) {
    const branch=this.db.prepare('SELECT head FROM branches WHERE id=? AND sessionId=?').get(branchId,sessionId)
    if (!branch) return []
    return this.db
      .prepare(
        `${runPath}
        SELECT e.id,e.status,e.clientRequestId FROM executions e
        JOIN execution_events first ON first.executionId=e.id AND first.seq=1
        WHERE e.sessionId=? AND (e.branchId=? OR e.id IN (SELECT executionId FROM branch_public_reads WHERE branchId=?))
          AND CASE WHEN e.status='done' THEN json_extract(e.receipt,'$.checkpointId')
                   ELSE json_extract(first.data,'$.expectedCheckpointId') END IN (SELECT id FROM lineage)
        ORDER BY e.rowid`,
      )
      .all(branch.head, sessionId, branchId, branchId)
      .map((r) => ({
        id: String(r.id),
        status: String(r.status),
        clientRequestId: String(r.clientRequestId),
        events: this.events(String(r.id)),
      }))
  }
}
