import { spawnSync } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { baseFor, SettingsError, type Connection } from './settings-contract'

function macKey(create: boolean) {
  const identity = ['-s', 'org.koma-stage.models', '-a', 'local-v1']
  const security = (args: string[], input?: string) =>
    spawnSync('/usr/bin/security', args, { input, encoding: 'utf8', timeout: 5000 })
  const read = () => security(['find-generic-password', ...identity, '-w'])
  let result = read()
  if (create && result.status === 44) {
    // Pipe only generated hex to security. Never overwrite a concurrent creator's item.
    security(['-i'], 'add-generic-password ' + identity.join(' ') + ' -w ' + randomBytes(32).toString('hex') + '\n')
    result = read()
  }
  if (result.status !== 0 || !/^[a-f0-9]{64}$/.test(result.stdout.trim())) throw Error('钥匙串不可用')
  return Buffer.from(result.stdout.trim(), 'hex')
}

function dpapi(bytes: Buffer, action: 'Protect' | 'Unprotect') {
  const shell = join(process.env.SystemRoot!, 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const script = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Security',
    '$inputBytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())',
    '$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser',
    '$outputBytes = [System.Security.Cryptography.ProtectedData]::' + action + '($inputBytes, $null, $scope)',
    '[Console]::Out.Write([Convert]::ToBase64String($outputBytes))',
  ].join('\n')
  const result = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true, input: bytes.toString('base64'), encoding: 'utf8', timeout: 5000,
  })
  if (result.status !== 0 || !result.stdout.trim()) throw Error('Windows 账户密钥不可用')
  return Buffer.from(result.stdout.trim(), 'base64')
}

export function accountKey(create: boolean): Buffer {
  if (process.platform === 'darwin') return macKey(create)
  const windows = process.platform === 'win32'
  const folder = windows ? join(process.env.LOCALAPPDATA!, 'Koma Stage') : join(homedir(), '.local/share/koma-stage')
  const file = join(folder, 'model-key.v1')
  try {
    const data = readFileSync(file)
    return windows ? dpapi(data, 'Unprotect') : data
  } catch (error) {
    if (!create || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const key = randomBytes(32)
  const data = windows ? dpapi(key, 'Protect') : key
  const tmp = join(folder, randomUUID())
  try {
    writeFileSync(tmp, data, { flag: 'wx', mode: 0o600, flush: true })
    // Publish the complete key once, even when two data directories start together.
    linkSync(tmp, file)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  } finally {
    rmSync(tmp, { force: true })
  }
  return accountKey(false)
}

function context(provider: Connection) {
  return Buffer.from(JSON.stringify(['koma-model-key-v1', provider.id, provider.protocol, baseFor(provider)]))
}

export class ModelKeys {
  private key?: Buffer
  constructor(private readonly load: typeof accountKey = accountKey) {}

  seal(provider: Connection, value: string) {
    try {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', this.key ??= this.load(true), iv)
      cipher.setAAD(context(provider))
      const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
      return 'v1.' + Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64')
    } catch {
      throw new SettingsError('无法使用本机账户加密 API Key，请解锁系统密钥存储后重试')
    }
  }

  open(provider: Connection, sealed: string) {
    try {
      if (!sealed.startsWith('v1.')) return
      const data = Buffer.from(sealed.slice(3), 'base64')
      if (data.length <= 28 || data.toString('base64') !== sealed.slice(3)) return
      const decipher = createDecipheriv('aes-256-gcm', this.key ??= this.load(false), data.subarray(0, 12))
      decipher.setAAD(context(provider))
      decipher.setAuthTag(data.subarray(12, 28))
      return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8')
    } catch {
      // Keep the original ciphertext available when the account or the machine changes.
      return undefined
    }
  }
}
