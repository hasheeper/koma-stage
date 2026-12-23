import { gte, valid } from 'semver'
import pkg from '../../../package.json' with { type: 'json' }

export const stageVersion = pkg.version
export const protocolVersion = 1
export const viewSchemaVersion = 1

export const packageSaveLines = new WeakMap<object, string>()

type Compatibility = { release: string; saveLine?: string | null }

export function saveLineFor(appId: string, item: Compatibility) {
  return item.saveLine ?? (appId === 'lutie' && item.release === '0.5.0' ? '0.5' : null)
}

// The caller scopes both items to the same work. Undeclared works keep exact matching.
export function compatible(appId: string, current: Compatibility, saved: Compatibility) {
  const line = saveLineFor(appId, current)
  const stored = saveLineFor(appId, saved)
  return line === stored && (line !== null || current.release === saved.release)
}

export function supportsHost(app: {minStageVersion?: string; protocolVersion: number; viewSchemaVersion: number}, host = stageVersion) {
  if (app.protocolVersion !== protocolVersion) return '需要新版通信协议'
  if (app.viewSchemaVersion !== viewSchemaVersion) return '需要新版视图协议'
  if (app.minStageVersion && (!valid(app.minStageVersion) || !gte(host, app.minStageVersion)))
    return '需要 Koma Stage ' + app.minStageVersion + ' 或更高版本'
}
