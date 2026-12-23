import { createHash, createPublicKey, verify } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { buffer } from 'node:stream/consumers'
import { openPromise, type Entry } from 'yauzl'
import { gt, lt, parse } from 'semver'
import { manifest, z, type Manifest } from '@koma/protocol'
import { verifyApp, verifyCode } from './app-package'
import { stageVersion, supportsHost } from './versions'

const version = z.string().refine(value => {
  const parsed=parse(value)
  return parsed && parsed.version+(parsed.build.length ? '+'+parsed.build.join('.') : '')===value
})
const line = z.string().trim().min(1)
const digest = z.string().regex(/^[0-9a-f]{64}$/)
const notes = z.array(z.string())
const common = z.object({
  protocolVersion: z.int().positive(),
  viewSchemaVersion: z.int().positive(),
  releasePageUrl: z.url({ protocol: /^https$/ }),
  notes,
})
export const appRelease = common.extend({
  release: version, saveLine: line, minStageVersion: version,
  patchUrl: z.url(), sha256: digest, sizeBytes: z.int().positive().max(512 * 1024 * 1024),
  migrationNotes: notes,
})
const feed = z.object({
  schemaVersion: z.literal(1), publishedAt: z.iso.datetime({offset:true}),
  stage: common.extend({version}),
  apps: z.record(line, appRelease),
})
const envelope = z.object({format:z.literal(1), payload:z.string(), signature:z.base64()})
export const installation = z.object({
  appId: z.string().regex(/^[a-z0-9_-]+$/), release: version, saveLine: line,
  source: z.string(), publicKey: z.string().min(1), stageVersion: version,
})
export type Installation = z.infer<typeof installation>
export type Release = z.infer<typeof appRelease>
export type Feed = z.infer<typeof feed>

export function validateURL(value:string, allowLocal:boolean) {
  const url = new URL(value)
  const local = url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)
  if (url.username || url.password || (url.protocol !== 'https:' && !(allowLocal && local)))
    throw Error('请使用 HTTPS 更新源或本机演练地址')
  return local
}

export function readEnvelope(raw:string, config:Installation) {
  const {payload,signature} = envelope.parse(JSON.parse(raw))
  const key = createPublicKey(config.publicKey)
  if (key.asymmetricKeyType !== 'ed25519' ||
      !verify(null,Buffer.from(payload),key,Buffer.from(signature,'base64')))
    throw Error('更新清单签名无效')
  const data = feed.parse(JSON.parse(payload))
  const app = data.apps[config.appId]
  if (!Object.hasOwn(data.apps,config.appId)) throw Error('清单中没有本作品')
  validateURL(app.patchUrl, config.source !== 'off' && validateURL(config.source,true))
  return data
}

export function decision(local:Installation, target:Release, broken:boolean) {
  if (lt(target.release, local.release) || (!broken && !gt(target.release, local.release)))
    return {kind:'up_to_date'} as const
  const reason = supportsHost(target,local.stageVersion) ?? (target.saveLine !== local.saveLine ? '存档版本不同' : undefined)
  if (reason) return {kind:'full_required',reason} as const
  return {kind:broken && target.release === local.release ? 'repair' : 'app_patch'} as const
}

export function matchTarget(info:Manifest, config:Installation, target:Release) {
  if (info.appId !== config.appId || info.release !== target.release || info.saveLine !== target.saveLine ||
      info.minStageVersion !== target.minStageVersion || info.protocolVersion !== target.protocolVersion ||
      info.viewSchemaVersion !== target.viewSchemaVersion || info.saveLine !== config.saveLine ||
      config.stageVersion !== stageVersion) throw Error('补丁与签名清单或安装版本不一致')
}

export async function fileDigest(file:string) {
  const sha = createHash('sha256')
  let sizeBytes = 0
  for await (const chunk of createReadStream(file)) {
    sizeBytes += chunk.length
    sha.update(chunk)
  }
  return {sha256:sha.digest('hex'),sizeBytes}
}

export function entryName(entry:Entry, prefix:string) {
  const name = entry.fileName
  const mode = (entry.externalFileAttributes >>> 16) & 0o170000
  const directory = name.endsWith('/')
  if (!name.startsWith(prefix) || entry.isEncrypted() || (mode && mode !== (directory ? 0o040000 : 0o100000)))
    throw Error('补丁目录或文件类型无效')
  const relative = name.slice(prefix.length).replace(/\/$/, '')
  if (!relative && name === prefix) return ''
  if (relative.split('/').some(part => !part || /[\\:\0]|[. ]$/.test(part) ||
      /^(con|nul|prn|aux|com\d|lpt\d)(\.|$)/i.test(part))) throw Error('补丁包含无效路径')
  return relative
}

// The server only inflates the manifest and executable modules. The launcher is the sole writer.
export async function verifyPatch(file:string, config:Installation, target:Release, destination?:string) {
  const digest = await fileDigest(file)
  if (digest.sizeBytes !== target.sizeBytes || digest.sha256 !== target.sha256) throw Error('补丁大小或摘要不匹配')
  const zip = await openPromise(file,{autoClose:false,strictFileNames:true})
  try {
    const files = new Map<string,Entry>()
    const names = new Set<string>()
    let total = 0
    for await (const entry of zip.eachEntry()) {
      const path = entryName(entry, 'app/' + config.appId + '.koma-app/')
      const key = path.normalize('NFC').toLowerCase()
      total += entry.uncompressedSize
      if (total > 1024 ** 3 || names.size >= 20000 || names.has(key)) throw Error('补丁过大或路径重复')
      names.add(key)
      if (!entry.fileName.endsWith('/')) files.set(path,entry)
    }
    async function read(path:string) {
      const entry = files.get(path)
      if (!entry || entry.uncompressedSize > 32 * 1024 * 1024) throw Error('补丁缺少有效的 ' + path)
      return buffer(await zip.openReadStreamPromise(entry))
    }
    const info = manifest.parse(JSON.parse((await read('manifest.json')).toString('utf8')))
    matchTarget(info,config,target)
    const {surface,lorebooks} = info.entries
    if (!files.has(surface) || (info.catalog?.cover && !files.has(info.catalog.cover)) ||
        (lorebooks && !Array.from(files.keys()).some(path=>path.startsWith(lorebooks+'/'))))
      throw Error('作品入口、封面或世界书缺失')
    if (!destination) return await verifyCode(info,read)
    await mkdir(destination)
    for (const [path,entry] of files) {
      const output = join(destination,path)
      await mkdir(dirname(output),{recursive:true})
      await pipeline(await zip.openReadStreamPromise(entry),createWriteStream(output,{flags:'wx'}))
    }
    matchTarget((await verifyApp(destination)).info,config,target)
  } finally {
    zip.close()
  }
}
