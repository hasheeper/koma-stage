import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z, publicReply, writerCall, defineKomaApp, type Snapshot, type Command } from '@koma/protocol'
import { database, canonical, hash } from './database'
import { Ledger } from './ledger'
import { mockModels,response } from './model-fixture.test-support'
const schema = z.object({ log: z.array(z.string()) })
const app = defineKomaApp({
  appId: 'fixture',
  state: schema,
  initial: () => ({ log: [] as string[] }),
  projectView: (s) => s,
  apply: (s, a, p) => ({ state: { log: [...s.log, String(p)] }, result: p }),
})
const clean: (() => void)[] = []
afterEach(() => {
  while (clean.length) clean.pop()!()
})
function open(path = ':memory:') {
  const db = database(path)
  clean.push(() => {
    if (db.isOpen) db.close()
  })
  return new Ledger(db, app, '1')
}
const cmd = (
  s: Snapshot,
  action: string,
  payload: Command['payload'] = {},
  key = crypto.randomUUID(),
): Command => ({ ...s, action, payload, clientRequestId: key, expectedCheckpointId: s.checkpointId })
describe('authoritative ledger', () => {
  it('only forks a saved checkpoint on an explicit request to preserve progress',async()=>{
    const db=database(':memory:')
    clean.push(()=>db.close())
    const ledger=new Ledger(db,{...app,saveSlots:['slot-1'],projectSaveSummary:s=>({label:s.log.at(-1) ?? 'start'})},'1')
    const original=ledger.createSession('a','第一份')
    expect(ledger.createSession('a','第一份')).toEqual(original)
    ledger.createSession('b','第二份')
    const root=ledger.mount('a','first')
    const at=(await ledger.execute(cmd(root,'word','one'))).snapshot
    const count=()=>db.prepare('SELECT count(*) AS n FROM checkpoints').get()?.n
    const before=count()
    const request={...at,type:'ui.folio' as const,requestId:'save',expectedCheckpointId:at.checkpointId,slot:'slot-1'}
    const saved=ledger.folio({...request,operation:'save',version:null}).folio.slots[0]
    expect(count()).toBe(before)
    expect(ledger.history('a')).toHaveLength(1)
    expect(ledger.readFolio('b').slots).toEqual([])
    const note=ledger.updateSlot('a',{...request,version:saved.version,note:'记号',operation:'note'}).slots[0]
    expect(ledger.readFolio('a').slots[0]).toMatchObject({note:'记号',checkpointId:at.checkpointId,atHead:true})
    expect(()=>ledger.folio({...request,version:saved.version,operation:'delete'})).toThrow('HEAD_STALE')
    const next=(await ledger.execute(cmd(at,'word','two'))).snapshot
    const input={...request,operation:'load' as const,expectedCheckpointId:next.checkpointId,version:note.version}
    const fork=ledger.folio({...input,fork:true}).snapshot!
    expect(fork.branchId).not.toBe(at.branchId)
    expect(fork.view).toEqual({log:['one']})
    expect(ledger.branchPoints('a',at.branchId)[0].id).toBe(next.checkpointId)
    expect(ledger.directory().find(s=>s.id==='a')!.branches[1]).toMatchObject({source:at.branchId,point:at.checkpointId,floors:1})
    expect(()=>ledger.folio(input)).toThrow('MOUNT_STALE')
    expect(()=>ledger.unmount(next,true)).toThrow('MOUNT_STALE')
    expect(ledger.unmount(fork,false)).toBe(true)
    const direct=ledger.mount('a','second',undefined,{branchId:next.branchId,expectedHead:next.checkpointId})
    expect(direct.branchId).toBe(next.branchId)
    expect(direct.branches).toHaveLength(2)
    expect(()=>ledger.mount('b','wrong',undefined,{branchId:next.branchId,expectedHead:next.checkpointId})).toThrow()
    expect(()=>ledger.mount('a','wrong',undefined,{branchId:next.branchId,expectedHead:at.checkpointId})).toThrow('HEAD_STALE')
    ledger.editDirectory('a',fork.branchId,'平行观测')
    ledger.editDirectory('a',direct.branchId)
    expect(ledger.branchPoints('a',fork.branchId)[0].id).toBe(at.checkpointId)
    expect(ledger.readFolio('a').slots[0].atHead).toBe(false)
    expect(()=>ledger.editDirectory('a',fork.branchId)).toThrow()
    const hidden=ledger.directory().find(s=>s.id==='a')!.hiddenBranches
    expect(hidden.map(b=>b.id)).toEqual([direct.branchId])
    expect(()=>ledger.showBranch('b',direct.branchId)).toThrow('INVALID_ACTION')
    ledger.showBranch('a',direct.branchId)
    expect(ledger.branchPoints('a',direct.branchId)[0].id).toBe(next.checkpointId)
    expect(ledger.directory().find(s=>s.id==='a')?.branchId).toBe(fork.branchId)
    ledger.editDirectory('a',direct.branchId)
    const restored=ledger.mount('a','restore',undefined,{branchId:at.branchId,expectedHead:at.checkpointId,
      slot:note.id,checkpointId:at.checkpointId,version:note.version})
    expect(restored.branchId).toBe(at.branchId)
    expect(restored.branches).toHaveLength(2)
    ledger.editDirectory('b',undefined,'独立观测')
    expect(ledger.directory().find(s=>s.id==='b')?.name).toBe('独立观测')
    ledger.editDirectory('b',undefined)
    expect(ledger.directory().map(s=>s.id)).toEqual(['a'])
    expect(()=>ledger.mount('b','after-delete')).toThrow('MOUNT_STALE')
  })
  it('moves a single head between saved paths without reviving discarded receipts or leaking history',async()=>{
    const db=database(':memory:')
    clean.push(()=>db.close())
    const ledger=new Ledger(db,{...app,saveSlots:['early','late']},'1')
    const start=ledger.mount('s','first')
    const early=(await ledger.execute(cmd(start,'word','one'))).snapshot
    const saved=ledger.updateSlot('s',{operation:'save',slot:'early',expectedCheckpointId:early.checkpointId,version:null}).slots[0]
    const second=cmd(early,'word','two')
    const late=(await ledger.execute(second)).snapshot
    const future=ledger.updateSlot('s',{operation:'save',slot:'late',expectedCheckpointId:late.checkpointId,version:null}).slots[1]
    const back=ledger.folio({...late,type:'ui.folio',requestId:'load',operation:'load',slot:saved.id,
      version:saved.version,expectedCheckpointId:late.checkpointId}).snapshot!
    expect(back).toMatchObject({branchId:start.branchId,checkpointId:early.checkpointId,branches:[{id:start.branchId}]})
    expect(ledger.history('s')).toHaveLength(1)
    expect(ledger.executions('s',back.branchId)).toHaveLength(1)
    expect(ledger.lookup(back,back.branchId,second.clientRequestId)).toBeNull()
    await expect(ledger.execute({...second,mountEpoch:back.mountEpoch})).rejects.toMatchObject({code:'HEAD_STALE'})
    const other=(await ledger.execute(cmd(back,'word','other'))).snapshot
    const target={branchId:back.branchId,expectedHead:other.checkpointId,checkpointId:late.checkpointId}
    expect(()=>ledger.mount('s','invalid',undefined,target)).toThrow('INVALID_ACTION')
    const restored=ledger.mount('s','second',undefined,{...target,slot:future.id,version:future.version})
    expect(restored).toMatchObject({branchId:start.branchId,branches:[{id:start.branchId}],view:{log:['one','two']}})
    expect(ledger.executions('s',restored.branchId)).toHaveLength(2)
  })
  it('creates a fresh opening and numbers its forks independently',async()=>{
    const db=database(':memory:')
    clean.push(()=>db.close())
    const ledger=new Ledger(db,{...app,apply:(...args)=>args[1]==='newObservation'
      ? {kind:'reset',state:{log:[]},result:null} : app.apply(...args)},'1')
    const root=ledger.mount('s','mount')
    const old=(await ledger.execute(cmd(root,'word','saved'))).snapshot
    const firstFork=(await ledger.execute(cmd(old,'fork'))).snapshot
    const opening=(await ledger.execute(cmd(firstFork,'newObservation'))).snapshot
    expect(opening.view).toEqual({log:[]})
    expect(opening.checkpoints).toHaveLength(1)
    expect(opening.checkpointId).not.toBe(root.checkpointId)
    const fork=(await ledger.execute(cmd(opening,'fork'))).snapshot
    expect(fork.checkpointId).toBe(opening.checkpointId)
    expect(fork.branches.map(branch=>branch.name)).toEqual(['开局 1','开局 1 - 分支 1','开局 2','开局 2 - 分支 1'])
    const restored=(await ledger.execute(cmd(fork,'switch',{branchId:old.branchId}))).snapshot
    expect(restored.checkpointId).toBe(old.checkpointId)
    expect(restored.view).toEqual({log:['saved']})
  })

  it('recovers old opening numbers and inherited forks from their creation receipts',async()=>{
    const dir=mkdtempSync(join(tmpdir(),'stage-openings-'))
    clean.push(()=>rmSync(dir,{recursive:true,force:true}))
    const path=join(dir,'state.sqlite'),ledger=open(path)
    const first=ledger.mount('s','mount')
    const firstFork=(await ledger.execute(cmd(first,'fork'))).snapshot
    const oldOpening=await ledger.execute(cmd(firstFork,'resetRun'))
    const secondFork=(await ledger.execute(cmd(oldOpening.snapshot,'fork'))).snapshot
    const firstAgain=(await ledger.execute(cmd(secondFork,'switch',{branchId:first.branchId}))).snapshot
    const laterFork=(await ledger.execute(cmd(firstAgain,'fork'))).snapshot
    ledger.db.prepare("UPDATE execution_events SET data=json_set(data,'$.action','newObservation') WHERE executionId=? AND seq=1")
      .run(oldOpening.receipt.executionId)
    ledger.db.exec('DROP INDEX branch_position; ALTER TABLE branches DROP COLUMN branchNumber; ALTER TABLE branches DROP COLUMN openingNumber;')
    const before=ledger.db.prepare('SELECT id,head FROM branches ORDER BY rowid').all()
    ledger.db.close()
    const restored=open(path)
    expect(restored.view('s').branches).toEqual([
      {id:first.branchId,name:'开局 1'}, {id:firstFork.branchId,name:'开局 1 - 分支 1'},
      {id:laterFork.branchId,name:'开局 1 - 分支 2'},
      {id:oldOpening.snapshot.branchId,name:'开局 2'}, {id:secondFork.branchId,name:'开局 2 - 分支 1'},
    ])
    expect(restored.db.prepare('SELECT id,head FROM branches ORDER BY rowid').all()).toEqual(before)
  })
  it('persists canonical bytes, WAL, foreign keys, inherited heads and original receipts across restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stage-'))
    clean.push(() => rmSync(dir, { recursive: true, force: true }))
    const path = join(dir, 'state.sqlite'),
      l = open(path),
      a = l.mount('s', 'first')
    expect(l.db.prepare('PRAGMA journal_mode').get()?.journal_mode).toBe('wal')
    expect(l.db.prepare('PRAGMA foreign_keys').get()?.foreign_keys).toBe(1)
    const fork = cmd(a, 'fork', { sourceCheckpointId: a.checkpointId })
    const { snapshot: b } = await l.execute(fork)
    expect(b.checkpointId).toBe(a.checkpointId)
    expect(l.db.prepare('SELECT COUNT(*) n FROM floors').get()?.n).toBe(0)
    expect(l.db.prepare('SELECT COUNT(*) n FROM checkpoints').get()?.n).toBe(1)
    const write = cmd(b, 'word', 'B')
    const original = await l.execute(write)
    expect((await l.execute(write)).receipt).toEqual({ ...original.receipt, replayed: true })
    for (const changed of [{ payload: 'C' }, { expectedCheckpointId: original.snapshot.checkpointId }])
      await expect(l.execute({ ...write, ...changed })).rejects.toMatchObject({
        code: 'REQUEST_CONFLICT',
      })
    expect(l.readCheckpoint(a.checkpointId)).toEqual({ log: [] })
    const row = l.db
      .prepare('SELECT stateJson,stateHash FROM checkpoints WHERE id=?')
      .get(original.snapshot.checkpointId)!
    expect(hash(String(row.stateJson))).toBe(row.stateHash)
    expect(l.db.prepare('SELECT COUNT(*) n FROM floors').get()?.n).toBe(1)
    l.db.close()
    const restarted = open(path),
      r = restarted.mount('s', 'second')
    expect(r.view).toEqual({ log: ['B'] })
    expect(restarted.lookup(r, b.branchId, write.clientRequestId)?.executionId).toBe(
      original.receipt.executionId,
    )
    expect(restarted.lookup(r, a.branchId, fork.clientRequestId)?.checkpointId).toBe(a.checkpointId)
  })
  it('serializes contention; rejected work releases the queue and obsolete mounts cannot write after A → B → A', async () => {
    const l = open(),
      a = l.mount('s', 'm')
    const [ok, stale] = await Promise.allSettled([
      l.execute(cmd(a, 'word', 'one')),
      l.execute(cmd(a, 'word', 'two')),
    ])
    expect(ok.status).toBe('fulfilled')
    expect(stale).toMatchObject({ reason: { code: 'HEAD_STALE' } })
    const fresh = l.view('s'),
      b = (await l.execute(cmd(fresh, 'fork'))).snapshot
    const back = (await l.execute(cmd(b, 'switch', { branchId: a.branchId }))).snapshot
    expect(back.mountEpoch).toBe(a.mountEpoch + 2)
    await expect(l.execute(cmd(fresh, 'word', 'late'))).rejects.toMatchObject({ code: 'MOUNT_STALE' })
    expect((await l.execute(cmd(back, 'word', 'now'))).snapshot.view).toEqual({ log: ['one', 'now'] })
    await expect(l.execute(cmd(back, 'fork', { sourceCheckpointId: 'unknown' }))).rejects.toMatchObject({
      code: 'HEAD_STALE',
    })
  })
  it('invalidates queued work even when the same head is active again', async () => {
    const l = open(),
      a = l.mount('s', 'a')
    let release!: () => void
    const hold = l.queue.run(
      's/' + a.branchId,
      () =>
        new Promise<void>((r) => {
          release = r
        }),
    )
    const late = l.execute(cmd(a, 'word', 'queued'))
    const b = (await l.execute(cmd(a, 'fork'))).snapshot
    const back = (await l.execute(cmd(b, 'switch', { branchId: a.branchId }))).snapshot
    release()
    await hold
    await expect(late).rejects.toMatchObject({ code: 'MOUNT_STALE' })
    expect(back.view).toEqual({ log: [] })
  })
  it.each([
    ['settlement', 'lastPage'],
    ['lastPage', 'settlement'],
  ])('joins the same closing decision in order %s then %s', async (first, second) => {
    const l = open(),
      a = l.mount('s', 'm'),
      read = () => 'closing-1'
    const c1 = cmd(a, 'word', first),
      c2 = cmd(a, 'word', second)
    const writes = await Promise.all([
      l.continueDecision(c1, 'closing-1', read),
      l.continueDecision(c2, 'closing-1', read),
    ])
    expect(writes[1].snapshot.view).toEqual({ log: [first, second] })
    expect((await l.continueDecision(c2, 'closing-1', read)).receipt.replayed).toBe(true)
    await expect(l.continueDecision(cmd(a, 'word', 'wrong'), 'closing-2', read)).rejects.toMatchObject({
      code: 'HEAD_STALE',
    })
  })
  it('reserves a floor only for declared floor actions and checks the original hash before normalizing old state', async () => {
    const db=database(':memory:')
    clean.push(()=>db.close())
    const ids: (string|undefined)[]=[]
    const l=new Ledger(db,{...app,floorActions:['proof','mistake'],
      state:schema.extend({log:z.array(z.string()).default([])}),
      apply(s,a,_p,id) {
        ids.push(id)
        return a==='proof' ? {state:{log:[id!]},result:null} : {state:s,result:null,kind:'read'}
      }},'1')
    const a=l.mount('s','m')
    const panel=await l.execute(cmd(a,'panel'))
    expect(panel.receipt.floorId).toBe(null)
    expect(ids).toEqual([undefined])
    await expect(l.execute(cmd(a,'mistake'))).rejects.toMatchObject({code:'INVALID_ACTION'})
    expect(db.prepare('SELECT count(*) n FROM floors').get()?.n).toBe(0)
    const command=cmd(a,'proof')
    const b=await l.execute(command)
    expect(b.receipt.floorId).toBe(ids.at(-1))
    expect(l.readCheckpoint(b.snapshot.checkpointId).log).toEqual([b.receipt.floorId])
    expect((await l.execute(command)).receipt.replayed).toBe(true)
    expect(ids).toHaveLength(3)
    const legacy=' { } '
    const insert=db.prepare('INSERT INTO checkpoints(id,sessionId,parent,runStart,stateJson,stateHash,label) VALUES(?,?,?,?,?,?,?)')
    insert.run('old','s',null,a.checkpointId,legacy,hash(legacy),'legacy')
    insert.run('bad','s',null,a.checkpointId,legacy,hash('{}'),'bad')
    expect(l.readCheckpoint('old')).toEqual({log:[]})
    expect(db.prepare('SELECT stateJson FROM checkpoints WHERE id=?').get('old')?.stateJson).toBe(legacy)
    expect(()=>l.readCheckpoint('bad')).toThrow('SNAPSHOT_INVALID')
  })
  it('preserves reserved and numeric keys in the exact UTF-8 hash input', () => {
    const text = '{"10":"海","2":"水","__proto__":1}'
    expect(canonical(JSON.parse(text))).toBe(text)
    expect(() => canonical([Number.NaN])).toThrow()
  })
  it('rolls back checkpoint, floor, CAS, revision and receipt together on a late failure', async () => {
    const l = open(),
      a = l.mount('s', 'm')
    l.db.exec("CREATE TRIGGER fail BEFORE UPDATE OF status ON executions WHEN NEW.status='done' BEGIN SELECT RAISE(ABORT,'fixture'); END")
    const c = cmd(a, 'word', 'hello')
    await expect(l.execute(c)).rejects.toThrow('fixture')
    expect(l.view('s')).toEqual(a)
    expect(l.db.prepare('SELECT COUNT(*) n FROM floors').get()?.n).toBe(0)
    expect(l.db.prepare('SELECT status,receipt FROM executions').get()).toMatchObject({status:'failed',receipt:'null'})
    expect(l.db.prepare('SELECT COUNT(*) n FROM checkpoints').get()?.n).toBe(1)
    l.db.exec('DROP TRIGGER fail')
    expect((await l.execute(c)).receipt.replayed).toBe(false)
  })
  it('only forks reachable checkpoints; summary writes leave the head and immutable snapshot alone', async () => {
    const l = open(),
      a = l.mount('s', 'm'),
      fork = (await l.execute(cmd(a, 'fork'))).snapshot
    const b = (await l.execute(cmd(fork, 'word', 'b'))).snapshot
    const back = (await l.execute(cmd(b, 'switch', { branchId: a.branchId }))).snapshot
    await expect(
      l.execute(cmd(back, 'fork', { sourceCheckpointId: b.checkpointId })),
    ).rejects.toMatchObject({ code: 'INVALID_ACTION' })
    l.db.prepare('INSERT INTO summaries VALUES(?,?,?,?)').run(a.checkpointId, 'writer', 1, 'summary')
    expect(l.view('s')).toEqual(back)
    expect(() =>
      l.db.prepare("UPDATE checkpoints SET label='x' WHERE id=?").run(a.checkpointId),
    ).toThrow('immutable')
    expect(canonical({ b: { z: 1, a: 2 }, a: [2, 1] })).toBe(canonical({ a: [2, 1], b: { a: 2, z: 1 } }))
    expect(hash(canonical([2, 1]))).not.toBe(hash(canonical([1, 2])))
  })
})

it('aborts an in-flight generation on fork, discards a late reply after A → B → A and replays without regeneration', async () => {
  const db = database(':memory:')
  clean.push(() => db.close())
  let notify!: () => void
  let release!: (value: string) => void
  const started = new Promise<void>(resolve => { notify = resolve })
  const held = new Promise<string>(resolve => { release = resolve })
  let calls = 0
  let active: AbortSignal | undefined
  const ledger = new Ledger(db, {
    ...app,
    agent: {
      skill:'fixture', tools:{}, projectContext:()=>null,
      dispatch:()=>({lane:'direct_writer',writer:{presetId:'example',mode:'example',brief:null,decision:'example'}}),
      projectWriter:(_state,event)=>({preset:{schemaVersion:1,presetId:'example',codecRef:'plain',sequence:[]},input:'example',slots:{},history:[], format:'plain',
        decode:value=>({value,mutation:{action:event.action,payload:event.payload,prepared:value}})}),
    },
    apply(s, _a, _p, _floor, prepared) {
      return {state: {log: [...s.log, String(prepared)]}, result: prepared ?? null}
    },
  }, '1', mockModels(()=>{throw Error('unexpected GM')}, async args=>{
    active=args.abortSignal
    calls++
    notify()
    return response([{type:'text',text:calls===1?await held:'fresh'}])
  }))
  const a = ledger.mount('s','m')
  const late = ledger.execute(cmd(a,'generate'))
  await started
  const b = (await ledger.execute(cmd(a,'fork'))).snapshot
  expect(active?.aborted).toBe(true)
  const back = (await ledger.execute(cmd(b,'switch',{branchId:a.branchId}))).snapshot
  release('obsolete')
  await expect(late).rejects.toThrow()
  expect(ledger.history('s')).toHaveLength(0)
  const fresh = cmd(back,'generate')
  const [first, again] = await Promise.all([ledger.execute(fresh), ledger.execute(fresh)])
  expect(first.snapshot.view).toEqual({log:['fresh']})
  expect(again.receipt).toEqual({...first.receipt,replayed:true})
  expect(calls).toBe(2)
})

it('publishes only opted-in final answers, preserving the read head, fork boundary and source format', async () => {
  const db = database(':memory:')
  clean.push(() => db.close())
  const literal = '**原样**\n\n  `code`'
  const l = new Ledger(db, defineKomaApp({
    ...app,
    agent: {
      skill:'fixture', tools:{}, projectContext:()=>null, projectWriter:()=>{throw Error('unexpected Writer')},
      dispatch: (_, {action}) => ({
        lane:'agent', task:'answer', tools:[], maxSteps:1,
        publishFinal:action === 'private' ? undefined : action === 'md' ? 'markdown' : true,
      }),
    },
  }), '1', mockModels(async()=>response([{type:'reasoning',text:'private'},{type:'text',text:literal}]),()=>{throw Error()}))
  const a = l.mount('s','m')
  const {receipt:plain} = await l.execute(cmd(a,'plain'))
  const {receipt:hidden} = await l.execute(cmd(a,'private'))
  expect(plain).toMatchObject({checkpointId:a.checkpointId, floorId:null, publicReplies:[{scope:'agent',text:literal}]})
  expect(hidden.publicReplies).toBeUndefined()
  const {snapshot:b} = await l.execute(cmd(a,'fork'))
  const {receipt:md} = await l.execute(cmd(b,'md'))
  expect(md.publicReplies).toEqual([{scope:'agent',markdown:literal}])
  expect(l.journal.list('s',b.branchId).map(e=>e.id)).toEqual([plain.executionId,md.executionId])
  expect(l.journal.list('s',a.branchId).map(e=>e.id)).not.toContain(md.executionId)
  expect(l.history('s')).toEqual([])
  const {snapshot:bb} = await l.execute(cmd(b,'fork'))
  expect(l.journal.list('s',bb.branchId).map(e=>e.id)).toEqual([plain.executionId,md.executionId])
  const back = (await l.execute(cmd(bb,'switch',{branchId:a.branchId}))).snapshot
  const {receipt:later} = await l.execute(cmd(back,'plain'))
  expect(l.journal.list('s',b.branchId).map(e=>e.id)).not.toContain(later.executionId)
})

it('a committed Writer payload and an explicit public GM final coexist once; failed commit publishes neither', async () => {
  const db = database(':memory:')
  clean.push(() => db.close())
  const value = {z:0, extra:[{hidden:false, nil:null, actor:'水'}], a:['a','b']}
  const writer = {presetId:'opaque',mode:'opaque',decision:'play',brief:null,speakerId:'judge'}
  const l = new Ledger(db, defineKomaApp({
    ...app, agent:{
      skill:'fixture',tools:{},dispatch:()=>({lane:'agent',task:'produce',tools:['run_writer'],maxSteps:2,publishFinal:true}),
      writerSchema:writerCall.extend({speakerId:z.string()}),
      projectContext:()=>null,projectWriter:(_s,event,call)=>{
        expect(call).toEqual(writer)
        return {
          publication:{scope:'scene',format:'json'},format:'fixture',preset:{schemaVersion:1,presetId:'opaque',codecRef:'fixture',sequence:[]},input:'write',slots:{},history:[],
          decode:()=>({value,mutation:{action:event.action,payload:event.payload,prepared:value}}),
        }
      },
    },
  }), '1', mockModels(async args=>response(args.prompt.some(m=>m.role==='tool')
    ? [{type:'text',text:'公开答复'}]
    : [{type:'tool-call',toolName:'run_writer',toolCallId:'w',input:JSON.stringify(writer)}]),
  async()=>response([{type:'text',text:'raw draft'}])))
  const a = l.mount('s','m')
  const committed = await l.execute(cmd(a,'both'))
  const floor=l.history('s')[0]
  expect(floor.presentation.outputs).toEqual([{scope:'scene',json:value}])
  expect(JSON.stringify(floor.presentation.outputs[0])).toBe(JSON.stringify({scope:'scene',json:value}))
  expect(floor.receipt.publicReplies).toEqual([{scope:'agent',text:'公开答复'}])
  db.exec("CREATE TRIGGER deny_floor BEFORE INSERT ON floors BEGIN SELECT RAISE(ABORT,'commit failed'); END")
  const failed = cmd(committed.snapshot,'both')
  await expect(l.execute(failed)).rejects.toThrow('commit failed')
  expect(l.history('s')).toHaveLength(1)
  const trace=l.journal.list('s',a.branchId).find(e=>e.clientRequestId===failed.clientRequestId)!
  expect(trace.events.some(e=>e.kind==='writer_result')).toBe(true)
  expect(trace.events.at(-1)?.kind).toBe('failed')
})

it('validates one declared output field per scope, including scalar and null JSON', () => {
  for (const scope of ['scene','agent']) {
    for (const value of [null, false, 0, ['星', null], {unknown:{x:false}}])
      expect(publicReply.parse({scope,json:value})).toEqual({scope,json:value})
    for (const body of [{}, {foo:'text'}, {json:null,text:'dual'}, {markdown:'md',text:'dual'}, {json:undefined}])
      expect(publicReply.safeParse({scope,...body}).success).toBe(false)
    expect(publicReply.parse({scope,text:'  **原样**\n'})).toEqual({scope,text:'  **原样**\n'})
  }
})

it('projects legacy committed Writer values and explicit replies without publishing raw-only evidence', async () => {
  const l=open(), start=l.mount('s','m')
  const {receipt}=await l.execute(cmd(start,'legacy'))
  const replace=l.db.prepare('UPDATE floors SET presentation=? WHERE id=?')
  for(const [stored,outputs] of [
    [{turns:[{value:null},{value:{nested:[0,false]}}]},[{scope:'scene',json:null},{scope:'scene',json:{nested:[0,false]}}]],
    [{display:{label:'旧回复',response:'原句'}},[{scope:'scene',text:'原句'}]],
    [{turns:[{publication:null,value:'audit only'}]},[]],
  ] as const){
    replace.run(JSON.stringify({display:{label:'旧档'},result:null,...stored}),receipt.floorId)
    expect(l.history('s')[0].presentation.outputs).toEqual(outputs)
  }
})
