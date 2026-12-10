import policy from '../config/origin-policy.json' with { type: 'json' }
import { createHash } from 'node:crypto'
import { allowedOrigins, HttpError } from './vercel-upstream.js'

function entries(rows) {
  if (!Array.isArray(rows)) throw new HttpError(503, 'Invalid origin policy')
  const result = new Set()
  for (const row of rows) {
    if (!row || typeof row.origin !== 'string' || typeof row.reviewedBy !== 'string' || !row.reviewedBy.trim() || typeof row.reason !== 'string' || !row.reason.trim()) throw new HttpError(503, 'Invalid origin review')
    const parsed = allowedOrigins(row.origin)
    if (parsed.size !== 1 || row.origin.includes(',')) throw new HttpError(503, 'Invalid origin review')
    const origin = [...parsed][0]
    if (result.has(origin)) throw new HttpError(503, 'Duplicate origin review')
    result.add(origin)
  }
  return result
}
export function createOriginProvider(config = policy) {
  let cachedKey, cached
  return (env = process.env) => {
    const mode = env.PROXY_ORIGIN_MODE || 'environment'
    const raw = env.PROXY_ALLOWED_ORIGINS || ''
    if (!['environment', 'manifest'].includes(mode)) throw new HttpError(503, 'Invalid origin mode')
    const key = JSON.stringify([config, mode, raw])
    if (key !== cachedKey) {
      if (config?.version !== 1) throw new HttpError(503, 'Invalid origin policy')
      const approved = entries(config.approved), rejected = entries(config.rejected)
      if ([...approved].some(origin => rejected.has(origin))) throw new HttpError(503, 'Conflicting origin reviews')
      const allowed = mode === 'manifest' ? approved : allowedOrigins(raw)
      for (const origin of rejected) allowed.delete(origin)
      cached = { allowed: [...allowed].sort(), rejected: [...rejected].sort(), mode }
      cachedKey = key
    }
    const fingerprint = createHash('sha256').update(JSON.stringify(cached)).digest('hex')
    return { origins: new Set(cached.allowed), rejected: new Set(cached.rejected), fingerprint, mode: cached.mode }
  }
}
export const getOriginPolicy = createOriginProvider()
