import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { mkdir } from 'node:fs/promises'
import { loadApp } from './app-package'
import { database } from './database'
import { ModelSettings } from './model-settings'
import { Ledger } from './ledger'
import { Journal } from './journal'
import { sampleModels } from './mock-models'
import { serveLibrary } from './site'

const { values } = parseArgs({
  options: {
    app: { type: 'string', multiple:true },
    surface: { type: 'string', multiple:true },
    'surface-url': { type: 'string', multiple:true },
    port: { type: 'string', default: '4310' },
    'surface-port': { type: 'string', default: '4311' },
    data: { type: 'string', default: '.stage' },
    play: { type: 'boolean' },
    models: { type:'string' },
    lorebooks:{type:'string'},
    demo: { type:'boolean' },
  },
})
await mkdir(values.data!,{recursive:true})
const db=database(resolve(values.data!,'stage.sqlite'))
const journal=new Journal(db)
const config=values.models ?? process.env.KOMA_MODELS
const settings=values.demo ? undefined : new ModelSettings(resolve(values.data!),{gm:{},writer:{}},config)
const port=Number(values.port)
const works=(values.app ?? []).map((path,index)=>{
  const root=resolve(path)
  return {
    root,port,surfaceRoot:resolve(values.surface?.[index] ?? root),
    surfacePort:Number(values['surface-port'])+index,devUrl:values['surface-url']?.[index],
    inspector:!values.play,modelLabels:values.demo ? ['确定性演示'] : [],
    async load() {
      const {extension,info,inspector:vocabulary,samples}=await loadApp(root,{loreRoot:values.lorebooks,dataDir:values.data})
      const ledger=new Ledger(db,extension,info.release,values.demo ? undefined : sampleModels(samples),!!values.demo,settings,journal)
      return {ledger,vocabulary}
    },
  }
})
const {hostServer,surfaceServers}=await serveLibrary(works,port,!values.play,db,settings)
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, () => {
    for (const server of surfaceServers) server.close()
    hostServer.close()
    db.close()
    process.exit(0)
  })
