import { cctvIdentity, matchesChannelIdentity, readChannelRecords } from '../src/utils/channelIdentity.js'
import { authorizeTarget } from './vercel-upstream.js'

// This is a local, deterministic gate. Network/DNS and media checks stay in
// the existing generator and audit. A matching URL path is not proof of video content.
export function inspectPublication(text, policy) {
  const rows = readChannelRecords(text)
  const present = new Set()
  const errors = []
  if (!rows.length) errors.push('No channel records')
  for (const [index, row] of rows.entries()) {
    const identity = cctvIdentity(row.name)
    if (identity) present.add(identity)
    for (const [sourceIndex, url] of [row.url, ...row.backups].entries()) {
      const label = `channel #${index + 1} ${sourceIndex ? `backup #${sourceIndex}` : 'primary'}`
      try {
        const target = authorizeTarget(url, policy.origins)
        if (policy.rejected.has(target.origin)) throw new Error('Rejected origin')
      } catch {
        errors.push(`${label}: invalid URL or origin not allowed`)
      }
      if (identity && !matchesChannelIdentity(row.name, url)) {
        errors.push(`${label}: identity mismatch for CCTV-${identity}`)
      }
    }
  }
  const missing = Array.from({ length: 17 }, (_, i) => String(i + 1))
    .filter(id => !present.has(id)).map(id => `CCTV-${id}`)
  return { channels: rows.length, missing, errors }
}
