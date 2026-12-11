import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { mkdir } from 'node:fs/promises'
import { loadApp } from './app-package'
import { database } from './database'
import { ModelSettings } from './model-settings'
import { Ledger } from './ledger'
import { serveStage } from './site'

const { values } = parseArgs({
  options: {
    app: { type: 'string' },
    surface: { type: 'string' },
    'surface-url': { type: 'string' },
    port: { type: 'string', default: '4310' },
    'surface-port': { type: 'string', default: '4311' },
    data: { type: 'string', default: '.stage' },
    play: { type: 'boolean' },
    models: { type:'string' },
    lorebooks:{type:'string'},
    demo: { type:'boolean' },
  },
})
if (!values.app) throw new Error('请用 --app 指定作品包目录，开发资源可用 --surface 指定')
const root = resolve(values.app),
  surfaceRoot = resolve(values.surface ?? root)
const { extension, info, inspector:vocabulary, samples } = await loadApp(root,{loreRoot:values.lorebooks,dataDir:values.data})
await mkdir(values.data!, { recursive: true })
const config = values.models ?? process.env.KOMA_MODELS
const settings = values.demo ? undefined : new ModelSettings(resolve(values.data!),samples,config)
const ledger = new Ledger(database(resolve(values.data!, 'stage.sqlite')), extension, info.release, undefined, !!values.demo, settings)
const port = Number(values.port),
  surfacePort = Number(values['surface-port'])
const {hostServer,surfaceServer} = await serveStage(ledger,info,{root,surfaceRoot,port,surfacePort,devUrl:values['surface-url'],inspector:!values.play,vocabulary,modelLabels:values.demo ? ['确定性演示'] : []})
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, () => {
    surfaceServer?.close()
    hostServer.close()
    ledger.db.close()
    process.exit(0)
  })
