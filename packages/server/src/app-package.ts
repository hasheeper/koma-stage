import {readLoreBooks} from '@koma/protocol/lore-files'
import { sampleOutputs } from './mock-models'
import { inspectorStyle } from './inspector'
import { readFile, realpath } from 'node:fs/promises'
import { resolve, relative, isAbsolute, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { manifest, type KomaApp } from '@koma/protocol'
import { hash } from './database'
export async function inside(root: string, path: string) {
  const actual = await realpath(resolve(root, path))
  const rel = relative(await realpath(root), actual)
  if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel))
    throw new Error('Path outside package')
  return actual
}
export async function verifyApp(root:string) {
  const info = manifest.parse(JSON.parse(await readFile(await inside(root, 'manifest.json'), 'utf8')))
  const entry = await inside(root, info.entries.server.path)
  if (hash(await readFile(entry)) !== info.entries.server.sha256)
    throw new Error('作品入口完整性校验失败')
  for (const [path, digest] of Object.entries(info.entries.shared ?? {})) {
    if (hash(await readFile(await inside(root, path))) !== digest)
      throw new Error('共享模块完整性校验失败 · ' + path)
  }
  return {entry,info}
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
  const loreRoot=options.loreRoot ?? (info.entries.lorebooks && await inside(root,info.entries.lorebooks))
  const auxiliaryRoot=options.dataDir && resolve(options.dataDir,'lorebooks',info.appId)
  const vocabulary=inspectorStyle.parse(inspector ?? {})
  const loaded:KomaApp<unknown> & Pick<typeof vocabulary,'stream'|'actions'>={
    ...extension, stream:vocabulary.stream, actions:vocabulary.actions,
    readLoreCatalog:()=>readLoreBooks(loreRoot,auxiliaryRoot),
  }
  return { info, samples:sampleOutputs.parse(modelSamples ?? {}), inspector:vocabulary, extension:loaded }
}
