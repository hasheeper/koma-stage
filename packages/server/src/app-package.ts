import {packageSaveLines, supportsHost} from './versions'
import {validatePolicies} from './scene-facts'
import {readLoreBooks} from '@koma/protocol/lore-files'
import { sampleOutputs } from './mock-models'
import { inspectorConfig, inspectorStyle } from './inspector'
import { readFile, realpath } from 'node:fs/promises'
import { resolve, relative, isAbsolute, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { manifest, type KomaApp, type Manifest } from '@koma/protocol'
import { hash } from './database'
import {packageRevisions} from './recovery'
export async function inside(root: string, path: string) {
  const actual = await realpath(resolve(root, path))
  const rel = relative(await realpath(root), actual)
  if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel))
    throw new Error('Path outside package')
  return actual
}
export async function verifyCode(info:Manifest, read:(name:string)=>Promise<Buffer>) {
  const problem = supportsHost(info)
  if (problem) throw Error('作品' + problem)
  if (hash(await read(info.entries.server.path)) !== info.entries.server.sha256)
    throw new Error('作品入口完整性校验失败')
  for (const [path, digest] of Object.entries(info.entries.shared ?? {})) {
    if (hash(await read(path)) !== digest) throw new Error('共享模块完整性校验失败 · ' + path)
  }
}
export async function verifyApp(root:string) {
  const read = async (path:string) => readFile(await inside(root,path))
  const info = manifest.parse(JSON.parse((await read('manifest.json')).toString('utf8')))
  await verifyCode(info,read)
  return {entry:await inside(root,info.entries.server.path),info}
}
export async function loadApp(root: string, options:{loreRoot?:string;dataDir?:string}={}) {
  const {entry,info}=await verifyApp(root)
  const { extension, inspector, modelSamples } = await import(
    pathToFileURL(entry).href + '?release=' + info.entries.server.sha256
  )
  if (
    extension?.appId !== info.appId ||
    'narrative' in extension ||
    !extension.state?.safeParse ||
    ['initial', 'projectView', 'apply'].some((k) => typeof extension[k] !== 'function')
  )
    throw new Error('作品 SDK 不匹配')
  if (extension.agent?.joinedActions?.length && (!extension.settlement || !extension.stateOnlyActions))
    throw Error('场景作品需要声明 settlement 和 stateOnlyActions，请升级作品包')
  validatePolicies(extension)
  const loreRoot=options.loreRoot ?? (info.entries.lorebooks && await inside(root,info.entries.lorebooks))
  const auxiliaryRoot=options.dataDir && resolve(options.dataDir,'lorebooks',info.appId)
  const vocabulary=inspectorStyle.parse(inspector ?? {})
  const loaded:KomaApp<unknown>={
    ...extension,
    readLoreCatalog:()=>readLoreBooks(loreRoot,auxiliaryRoot),
  }
  if (info.saveLine) packageSaveLines.set(loaded, info.saveLine)
  packageRevisions.set(loaded,hash(JSON.stringify([info.entries.server,info.entries.shared])))
  // Pre-0.5.15 packages explicitly reserved this internal mutation.
  if (loaded.agent?.sceneLens && !loaded.agent.prepareLens && loaded.internalActions?.includes('curateSceneContext'))
    loaded.agent = {...loaded.agent,prepareLens:prepared=>({action:'curateSceneContext',payload:null,prepared})}
  return { info, samples:sampleOutputs.parse(modelSamples ?? {}), inspector:inspectorConfig(vocabulary,loaded), extension:loaded }
}
