import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { Entry } from 'yauzl'
import { describe, expect, it, vi, onTestFinished } from 'vitest'
import { defineKomaApp, manifest, z } from '@koma/protocol'
import { database } from './database'
import { Ledger } from './ledger'
import { compatible, packageSaveLines, stageVersion } from './versions'
import { appRelease, decision, entryName, matchTarget, validateURL } from './update-package'
import { move, paths, type Pending } from './installation'
import { SwitchRelease, backupDatabase } from './switch-release'
import { Updates } from './updates'

vi.mock(import('node:fs/promises'),async original=>{
  const actual=await original()
  return {...actual,rename:vi.fn(actual.rename)}
})

const config={
  appId:'lutie',release:'0.5.0',stageVersion,saveLine:'0.5',publicKey:'test',source:'off',
}
const target=appRelease.parse({
  release:'0.5.10',saveLine:'0.5',minStageVersion:'0.5.0',protocolVersion:1,viewSchemaVersion:1,
  sha256:'0'.repeat(64),sizeBytes:10,releasePageUrl:'https://example.org/releases',notes:[],
  patchUrl:'https://example.org/patch.zip',migrationNotes:[],
})

describe('release compatibility',()=>{
  it('keeps legacy versions exact except the known legacy save line',()=>{
    expect(compatible('hearing',{release:'1'},{release:'2'})).toBe(false)
    expect(compatible('hearing',{release:'1'},{release:'1'})).toBe(true)
    expect(compatible('lutie',target,{release:'0.5.0'})).toBe(true)
    expect(compatible('lutie',target,{release:'0.5.0',saveLine:'0.4'})).toBe(false)
    expect(compatible('lutie',target,{release:'0.5.3'})).toBe(false)
  })

  it('mounts old sessions, isolates invalid branches and preserves creation versions',()=>{
    const db=database(':memory:')
    try {
      const app=defineKomaApp({
        appId:'lutie', state:z.object({n:z.number()}),initial:()=>({n:1}),
        projectView:s=>s,apply:s=>({state:s,result:null}),
      })
      const old=new Ledger(db,app,'0.5.0')
      const head=old.mount('old','a').checkpointId
      old.mount('invalid','b',{n:-1})
      old.mount('other','c')
      db.exec("UPDATE sessions SET saveLine=NULL; UPDATE sessions SET saveLine='0.6' WHERE id='other'")
      const newer={...app,state:z.object({n:z.number().positive()})}
      packageSaveLines.set(newer,'0.5')
      const patched=new Ledger(db,newer,'0.5.1')
      expect(patched.catalog().otherVersions).toHaveLength(1)
      expect(patched.directory().find(s=>s.id==='invalid')?.branches[0].unavailable).toBe(true)
      expect(patched.mount('old','d').checkpointId).toBe(head)
      expect(()=>patched.mount('other','wrong')).toThrow('MOUNT_STALE')
      const created=patched.mount('new','e')
      expect(old.mount('new','f').checkpointId).toBe(created.checkpointId)
      expect(db.prepare("SELECT release FROM sessions WHERE id='old'").get()?.release).toBe('0.5.0')
    } finally {db.close()}
  })

  it('uses SemVer, local host capability and a separate same-version repair choice',()=>{
    const choose=(release:string,broken=false)=>decision({...config,release},target,broken).kind
    expect(choose('0.5.9')).toBe('app_patch')
    expect(choose('0.5.10-rc.2')).toBe('app_patch')
    expect(choose('0.5.10')).toBe('up_to_date')
    expect(choose('0.5.10',true)).toBe('repair')
    expect(choose('0.5.11',true)).toBe('up_to_date')
    for (const change of [{minStageVersion:'9.0.0'},{protocolVersion:2},{viewSchemaVersion:2},{saveLine:'0.6'}])
      expect(decision(config,{...target,...change},false).kind).toBe('full_required')
  })

  it('rejects a manifest whose declared identity differs from the signed target',()=>{
    const info=manifest.parse({...target,appId:'lutie',entries:{surface:'web/index.html',server:{path:'server/index.mjs',sha256:'1'.repeat(64)}}})
    matchTarget(info,config,target)
    for (const change of [{appId:'other'},{release:'0.5.9'},{saveLine:'0.6'},{minStageVersion:'0.4.0'}])
      expect(()=>matchTarget({...info,...change},config,target)).toThrow()
  })

  it('accepts HTTP only for explicit local rehearsals and limits the ZIP root',()=>{
    expect(validateURL('http://127.0.0.1:4310/patch',true)).toBe(true)
    expect(()=>validateURL('http://example.org/patch',true)).toThrow()
    expect(()=>validateURL('http://localhost/patch',false)).toThrow()
    const prefix='app/lutie.koma-app/'
    function entry(name:string,mode=0o100644) {
      return entryName(Object.assign(new Entry(),{fileName:name,externalFileAttributes:mode<<16}),prefix)
    }
    expect(entry(prefix+'manifest.json')).toBe('manifest.json')
    for (const name of ['../data','/abc','x\\y','a:b','aux.txt','x./abc'])
      expect(()=>entry(prefix+name)).toThrow()
    expect(()=>entry('stage/scripts/launch.mjs')).toThrow()
    expect(()=>entry(prefix+'link',0o120777)).toThrow()
  })
})

describe('switch lifecycle',()=>{
  it('keeps HTTP requests and ledger work live on BUSY',async()=>{
    const root=await mkdtemp(join(tmpdir(),'koma-busy-'))
    onTestFinished(()=>rm(root,{recursive:true,force:true}))
    const app=new Hono()
    const updates=new Updates({root,token:'local',bootId:'first',config,installed:{release:config.release,previous:'0.4.9'}})
    const ledger={busy:true}
    updates.track(ledger)
    updates.onReady({ready:'first'})
    const stop=vi.fn()
    await updates.register(app,stop)
    const retry=()=>app.request('/api/updates/rollback',{method:'POST'})
    app.post('/write',async c=>{
      expect((await retry()).status).toBe(409)
      return c.text('ok')
    })
    expect(await (await retry()).json()).toEqual({code:'BUSY'})
    ledger.busy=false
    expect(await (await app.request('/write',{method:'POST'})).text()).toBe('ok')
    expect(stop).not.toHaveBeenCalled()
  })

  it('backs up committed WAL rows without overwriting ongoing progress',async()=>{
    const root=await mkdtemp(join(tmpdir(),'koma-backup-'))
    onTestFinished(()=>rm(root,{recursive:true,force:true}))
    const file=join(root,'stage.sqlite')
    const db=new DatabaseSync(file)
    db.exec('PRAGMA journal_mode=WAL; CREATE TABLE items(id); INSERT INTO items VALUES(1)')
    await backupDatabase(file,root)
    db.exec('INSERT INTO items VALUES(2)')
    const snapshot=new DatabaseSync(join(root,'pre-update-stage.sqlite'),{readOnly:true})
    const count='SELECT COUNT(*) AS n FROM items'
    expect(snapshot.prepare(count).get()?.n).toBe(1)
    expect(db.prepare(count).get()?.n).toBe(2)
    snapshot.close()
    db.close()
  })

  it.each([0,1,2])('restores after %i completed directory renames',async(count)=>{
    const root=await mkdtemp(join(tmpdir(),'koma-swap-'))
    onTestFinished(()=>rm(root,{recursive:true,force:true}))
    const files=paths(root,config.appId)
    const job:Pending={id:randomUUID(),appId:'lutie',operation:'update',from:config.release,to:'0.5.1',phase:'switching',broken:false}
    const old=join(files.backup(job.from),'app')
    for (const dir of [files.app,files.next,files.backup(job.from)]) await mkdir(dir,{recursive:true})
    await writeFile(join(files.app,'version'),job.from)
    await writeFile(join(files.next,'version'),job.to)
    if (count>=1) await move(files.app,old)
    if (count===2) await move(files.next,files.app)
    await new SwitchRelease(root,config,{release:job.from},job).restore('interrupted')
    expect(await readFile(join(files.app,'version'),'utf8')).toBe(job.from)
  })

  it('retries transient Windows rename failures',async()=>{
    const rename=vi.mocked(fs.rename).mockClear()
    try {
      rename.mockRejectedValueOnce(Object.assign(Error(),{code:'EBUSY'}))
        .mockRejectedValueOnce(Object.assign(Error(),{code:'EPERM'})).mockResolvedValueOnce(undefined)
      await move('source','destination')
      expect(rename).toHaveBeenCalledTimes(3)
    } finally {rename.mockRestore()}
  })
})
