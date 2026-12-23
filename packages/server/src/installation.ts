import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from '@koma/protocol'
import { installation, type Installation } from './update-package'

const version = installation.shape.release
const pending = z.object({
  id:z.uuid(), appId:z.string(), from:version, to:version,
  operation:z.enum(['update','rollback']), sha256:z.string().optional(),
  phase:z.enum(['ready','switching','testing','restoring','confirmed']),
  broken:z.boolean(),
})
const installed = z.object({
  release:version, previous:version.optional(), result:z.string().optional(),
})
export type Pending = z.infer<typeof pending>
export type Installed = z.infer<typeof installed>
export type Boot = {
  root:string; token:string; bootId:string; config:Installation; installed:Installed
}

export function paths(root:string, appId:string) {
  const work = join(root,'.updates')
  return {
    work, app:join(root,'app',appId+'.koma-app'),
    pending:join(work,'pending.json'), installed:join(work,'installed.json'),
    staging:join(work,'staging'), ready:join(work,'ready'), next:join(work,'next'),
    backup:(release:string)=>join(work,'backup-'+version.parse(release)),
  }
}

export async function readPending(file:string) {
  if (existsSync(file)) return pending.parse(JSON.parse(await readFile(file,'utf8')))
}

export async function readInstalled(file:string, config:Installation):Promise<Installed> {
  if (!existsSync(file)) return {release:config.release}
  return installed.parse(JSON.parse(await readFile(file,'utf8')))
}

export async function move(from:string, to:string) {
  const deadline = Date.now()+2600
  for (;;) {
    try {
      await rename(from,to)
      return
    } catch (error) {
      if (!['EBUSY','EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
      if (Date.now() >= deadline) throw Error('文件仍被占用，请关闭占用程序后重新启动')
      await delay(150)
    }
  }
}

export async function writeJSON(path:string, data:unknown) {
  const tmp = path+'.'+randomUUID()+'.tmp'
  try {
    await writeFile(tmp,JSON.stringify(data),{flush:true,flag:'wx'})
    await move(tmp,path)
  } finally {
    await rm(tmp,{force:true})
  }
}

export async function clearFolder(path:string) {
  await rm(path,{recursive:true,force:true,maxRetries:5,retryDelay:120})
}
