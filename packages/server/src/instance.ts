import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { writeJSON } from './installation'

export const portOptions = {
  port: { type: 'string', default: '28637' },
  'surface-port': { type: 'string', default: '28638' },
} as const

type Owner = {
  pid:number; childPid?:number; port:number; surfacePort:number; token:string; startedAt:number
}
function alive(pid?:number) {
  if (!pid) return false
  try { process.kill(pid,0); return true }
  catch (error) { return (error as NodeJS.ErrnoException).code!=='ESRCH' }
}

export const origin=(port:number)=>'http://127.0.0.1:'+port

export async function checkPort(port:number, option:string) {
  if (!Number.isInteger(port) || port<1 || port>65535) throw Error(option+' 需要有效端口号')
  const probe=createServer()
  try {
    probe.listen(port,'127.0.0.1')
    await once(probe,'listening')
  } catch {
    throw Error('端口 '+port+' 已被占用，请用 '+option+' 指定其他端口')
  } finally {
    if (probe.listening) await new Promise<void>(done=>probe.close(()=>done()))
  }
}

export async function health(port:number) {
  const response=await fetch(origin(port)+'/api/updates/status',{signal:AbortSignal.timeout(800)})
  if (response.ok) return await response.json()
}

async function owner(path:string):Promise<Owner|undefined> {
  try {return JSON.parse(await readFile(path,'utf8'))}
  catch {return undefined}
}

export class Instance {
  private held:string[]=[]
  private record:Owner
  constructor(port:number,surfacePort:number) {
    this.record={port,surfacePort,token:randomUUID(),startedAt:Date.now(),pid:process.pid}
  }
  get token() {return this.record.token}

  async lock(path:string):Promise<number|undefined> {
    for (let attempt=0;attempt<50;attempt++) {
      try {
        await writeFile(path,JSON.stringify(this.record),{flag:'wx',flush:true})
        this.held.push(path)
        return
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code!=='EEXIST') throw error
      }
      const other=await owner(path)
      if (!other && attempt<3) {await delay(100);continue}
      if (other) {
        const status=await health(other.port).catch(()=>null)
        if (status?.token===other.token && status?.ready) return other.port
        if (alive(other.pid) || alive(other.childPid)) {await delay(200);continue}
      }
      // Serialize stale-owner reclamation, then check that nobody replaced it meanwhile.
      const claim=path+'.reclaim'
      try {
        await mkdir(claim)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code!=='EEXIST') throw error
        const marker=await stat(claim).catch(()=>undefined)
        if (marker && Date.now()-marker.mtimeMs>30000) await rm(claim,{recursive:true,force:true})
        await delay(100)
        continue
      }
      try {
        if ((await owner(path))?.token===other?.token) await rm(path,{force:true})
      } finally {
        await rm(claim,{recursive:true,force:true})
      }
    }
    throw Error('另一实例正在启动或更新，请稍候')
  }

  async child(pid:number|undefined) {
    this.record.childPid=pid
    for (const path of this.held) await writeJSON(path,this.record)
  }

  async release() {
    for (const path of this.held.reverse()) {
      if ((await owner(path))?.token===this.record.token) await rm(path,{force:true})
    }
  }
}
