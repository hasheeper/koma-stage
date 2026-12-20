import {failureMessages, type FailureKind} from '@koma/protocol'

export class ModelFailure extends Error {
  constructor(readonly kind:FailureKind, message=failureMessages[kind], readonly status?:number) {
    super(message)
  }
}

const limited=/\b(?:no_keys|(?:request_)?rate_limit(?:_exceeded)?|(?:insufficient|exceeded)_quota|quota_exceeded|resource_exhausted)\b|rate limit exceeded/i

export function providerFailure(value:unknown, status?:number) {
  const detail=value && typeof value==='object' ? value as Record<string,unknown> : {}
  const code=Number(detail.statusCode ?? detail.status ?? detail.code)
  if (!status && Number.isInteger(code) && code>=400 && code<=599) status=code
  const reason=[detail.type,detail.code,detail.status,detail.message,typeof value==='string' ? value : ''].join(' ')
  return new ModelFailure(status===429 || limited.test(reason) ? 'rate_limit' : 'provider', undefined, status)
}

// Some relays put an HTTP error in a successful assistant message, even in SSE
// text deltas followed by finish_reason=stop. Check the whole reply, never a
// quoted example or a number inside dialogue.
export function checkProviderText(raw:string) {
  const text=raw.trim().replace(/^(?:<(think|planning)\b[^>]*>[\s\S]*?<\/\1>\s*)+/i,'')
  const prefix=text.match(/^(?:HTTP(?:\/[\d.]+)?(?:\s+error)?|Error)\s*:?\s*([45]\d\d)\b/i)
  if (prefix) throw providerFailure(text,Number(prefix[1]))
  if (!text.startsWith('{') || !text.endsWith('}')) return
  let envelope
  try { envelope=JSON.parse(text) } catch { return }
  const error=envelope?.error
  if (typeof error==='string' || typeof error?.message==='string') throw providerFailure(error)
}
