import { existsSync } from 'node:fs'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { verifyApp } from './app-package'
import { type Installation, readEnvelope, verifyPatch, decision } from './update-package'
import { type Installed, type Pending, paths, move, writeJSON, clearFolder } from './installation'

export async function backupDatabase(file:string, folder:string) {
  if (!existsSync(file)) return
  const db = new DatabaseSync(file,{readOnly:true})
  const tmp = join(folder,'snapshot.tmp')
  try {
    await backup(db,tmp)
    await move(tmp,join(folder,'pre-update-stage.sqlite'))
  } finally {
    db.close()
    await rm(tmp,{force:true})
  }
}

// No child can write to the database or the work during either rename.
export class SwitchRelease {
  private readonly files:ReturnType<typeof paths>
  private readonly source:string
  private readonly backup:string
  private readonly old:string
  private readonly config:Installation
  constructor(root:string, config:Installation, private installed:Installed, readonly job:Pending) {
    this.config={...config,release:installed.release}
    this.files=paths(root,config.appId)
    this.backup=this.files.backup(job.from)
    this.old=join(this.backup,'app')
    this.source=job.operation==='rollback' ? join(this.files.backup(job.to),'app') : this.files.next
    if (job.appId!==config.appId || (job.phase!=='confirmed' && job.from!==installed.release))
      throw Error('安装版本与待更新记录不匹配')
  }

  private async mark(phase:Pending['phase']) {
    await writeJSON(this.files.pending,{...this.job,phase})
    this.job.phase=phase
  }

  async apply(database:string) {
    const {job,config,files}=this
    if (job.operation==='rollback') {
      if (job.to!==this.installed.previous || job.to===job.from) throw Error('本地备份已变更')
      const {info}=await verifyApp(this.source)
      if (info.appId!==job.appId || info.release!==job.to || info.saveLine!==config.saveLine)
        throw Error('备份版本无法使用')
    } else {
      const raw=await readFile(join(files.ready,'version.json'),'utf8')
      const data=readEnvelope(raw,config)
      const target=data.apps[job.appId]
      const plan=decision(config,target,job.broken)
      if (target.sha256!==job.sha256 || target.release!==job.to || !['app_patch','repair'].includes(plan.kind))
        throw Error('待更新版本已失效')
      await clearFolder(this.source)
      await verifyPatch(join(files.ready,'patch.zip'),config,target,this.source)
    }
    await mkdir(this.backup,{recursive:true})
    await backupDatabase(database,this.backup)
    if (existsSync(this.old)) await clearFolder(this.old)
    await this.mark('switching')
    if (existsSync(files.app)) await move(files.app,this.old)
    await move(this.source,files.app)
    await this.mark('testing')
  }

  async restore(reason:string):Promise<Installed> {
    if (this.job.phase!=='ready') {
      await this.mark('restoring')
      // A power loss may leave either rename completed but its phase unwritten.
      if (!existsSync(this.source) && existsSync(this.files.app)) await move(this.files.app,this.source)
      if (existsSync(this.old)) await move(this.old,this.files.app)
    }
    const state={...this.installed,result:'切换失败，已恢复至 v'+this.job.from+'。'+reason}
    await this.finish(state)
    return state
  }

  get target():Installed {
    const {job,installed}=this
    const previous=job.broken ? installed.previous : job.from
    return {
      release:job.to, previous:previous===job.to ? undefined : previous,
      result:(job.operation==='rollback' ? '已回退至' : job.to===job.from ? '已修复' : '已更新至')+' v'+job.to,
    }
  }

  async confirm():Promise<Installed> {
    const {job,installed}=this
    const state=this.target
    if (job.phase!=='confirmed') await this.mark('confirmed')
    if (installed.previous && installed.previous!==state.previous)
      await clearFolder(this.files.backup(installed.previous))
    if (job.broken) await clearFolder(this.old)
    await this.finish(state)
    return state
  }

  private async finish(state:Installed) {
    await writeJSON(this.files.installed,state)
    await rm(this.files.pending,{force:true})
    for (const path of [this.files.next,this.files.ready]) await clearFolder(path).catch(()=>{})
  }
}
