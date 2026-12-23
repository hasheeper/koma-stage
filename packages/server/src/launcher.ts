import { fork, spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, realpath, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { Instance, checkPort, health, origin, portOptions } from './instance'
import { type Boot, paths, readInstalled, readPending } from './installation'
import { SwitchRelease } from './switch-release'
import { installation, validateURL } from './update-package'
import { stageVersion } from './versions'

async function get(url:string) {
  const response=await fetch(url,{signal:AbortSignal.timeout(3000)})
  if (!response.ok) throw Error('启动检查失败 · '+new URL(url).pathname)
  return response
}

async function inspect(port:number, surfacePort:number, boot:Boot, child:ChildProcess) {
  const base=origin(port)
  const deadline=Date.now()+20000
  while (Date.now()<deadline) {
    if (child.exitCode!==null || child.signalCode) throw Error('服务启动时退出')
    const status=await health(port).catch(()=>null)
    if (status?.bootId!==boot.bootId || status.token!==boot.token) {
      await delay(120)
      continue
    }
    await (await get(base+'/')).text()
    try {
      const {apps}=await (await get(base+'/api/apps')).json()
      const work=apps[0]
      if (work?.problem) throw Error(work.problem)
      const {appId,release,saveLine}=boot.config
      if (work?.appId!==appId || work.release!==release || work.saveLine!==saveLine)
        throw Error('本地作品版本与安装记录不一致')
      const data=await (await get(base+'/api/bootstrap')).json()
      if (data.appId!==appId || data.release!==release || new URL(data.surface).origin!==origin(surfacePort))
        throw Error('作品初始化失败')
      await (await get(data.surface)).text()
      if (work.cover) await (await get(base+work.cover)).arrayBuffer()
      return
    } catch (error) {
      return error instanceof Error ? error.message : '作品加载失败'
    }
  }
  throw Error('本地服务启动超时')
}

export async function launch(directory:string) {
  const {values}=parseArgs({options:{
    ...portOptions,
    data:{type:'string'}, models:{type:'string'}, lorebooks:{type:'string'},
    'update-url':{type:'string'}, 'update-public-key':{type:'string'}, 'no-browser':{type:'boolean'},
  }})
  const root=await realpath(directory)
  const config=installation.parse(JSON.parse(await readFile(join(root,'stage','release.json'),'utf8')))
  if (config.stageVersion!==stageVersion) throw Error('宿主版本与安装包不一致')
  const source=values['update-url'] ?? process.env.KOMA_UPDATE_URL
  if (source!==undefined) config.source=source
  if (config.source!=='off') validateURL(config.source,source!==undefined)
  const key=values['update-public-key'] ?? process.env.KOMA_UPDATE_PUBLIC_KEY
  if (key) config.publicKey=key.includes('BEGIN PUBLIC KEY') ? key : await readFile(key,'utf8')
  const port=Number(values.port)
  const surfacePort=Number(values['surface-port'])
  if (port===surfacePort) throw Error('大厅与作品端口必须不同')
  const files=paths(root,config.appId)
  const dataDir=resolve(values.data ?? join(root,'data'))
  await mkdir(dataDir,{recursive:true})
  await mkdir(files.work,{recursive:true})
  const data=await realpath(dataDir)
  const args=['--app',files.app,'--data',data,'--port',String(port),'--surface-port',String(surfacePort)]
  for (const name of ['models','lorebooks'] as const) if (values[name]) args.push('--'+name,resolve(values[name]))
  const instance=new Instance(port,surfacePort)
  function browse(port:number) {
    if (values['no-browser']) return
    const command=process.platform==='win32' ? 'explorer.exe' : process.platform==='darwin' ? 'open' : 'xdg-open'
    spawn(command,[origin(port)],{stdio:'ignore'}).on('error',()=>console.log('请打开 '+origin(port))).unref()
  }

  let child:ChildProcess|undefined
  let exited:Promise<number|null>|undefined
  let stopping=false
  function quit(signal:NodeJS.Signals) {
    stopping=true
    child?.kill(signal)
  }
  async function stopChild() {
    if (child && child.exitCode===null && !child.signalCode) child.kill('SIGTERM')
    await exited
    child=undefined
  }
  process.on('SIGINT',quit)
  process.on('SIGTERM',quit)
  try {
    for (const lock of [join(data,'.stage.lock'),join(files.work,'.install.lock')]) {
      const other=await instance.lock(lock)
      if (other) return browse(other)
    }
    await checkPort(port,'--port')
    await checkPort(surfacePort,'--surface-port')
    let first=true
    while (!stopping) {
      let installed=await readInstalled(files.installed,config)
      const pending=await readPending(files.pending)
      let trial:SwitchRelease|undefined
      if (pending) {
        const change=new SwitchRelease(root,config,installed,pending)
        if (pending.phase==='confirmed') installed=await change.confirm()
        else if (pending.phase!=='ready') installed=await change.restore('上次切换意外中断')
        else {
          try {
            await change.apply(join(data,'stage.sqlite'))
            trial=change
          } catch (error) {
            installed=await change.restore((error as Error).message)
          }
        }
      }
      if (stopping) break
      const release=trial?.job.to ?? installed.release
      const boot:Boot={
        root,bootId:randomUUID(),token:instance.token,config:{...config,release},
        installed:trial?.target ?? installed,
      }
      child=fork(join(root,'stage/packages/server/dist/main.js'),args,{
        env:{...process.env,KOMA_BOOT:JSON.stringify(boot)},execArgv:[],detached:false,
      })
      exited=new Promise((resolve,reject)=>{
        child!.once('exit',code=>resolve(code))
        child!.once('error',reject)
      })
      await instance.child(child.pid)
      let problem:string|undefined
      try {
        problem=await inspect(port,surfacePort,boot,child)
        if (trial && problem) throw Error(problem)
      } catch (error) {
        await stopChild()
        if (!trial) {
          if (stopping) break
          throw error
        }
        await trial.restore((error as Error).message)
        continue
      }
      if (trial) installed=await trial.confirm()
      child.send({ready:boot.bootId,broken:!!problem,result:problem ?? installed.result ?? ''})
      if (first) browse(port)
      first=false
      const code=await exited
      child=undefined
      if (code!==75) {
        if (code && !stopping) throw Error('本地服务意外退出 · '+code)
        break
      }
    }
  } finally {
    try { await stopChild() } finally { await instance.release() }
    process.off('SIGINT',quit)
    process.off('SIGTERM',quit)
  }
}
