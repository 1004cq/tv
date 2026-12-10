import { createHash } from 'node:crypto'
import { isIP } from 'node:net'
import { isPublicIp, parseTarget, openUpstream, readBounded } from './vercel-upstream.js'

const digest = value => createHash('sha256').update(value).digest('hex')
const MAX_TEXT = 1024 * 1024
// Round-robin across origins instead of exhausting the first provider.
// Within each origin rotate through distinct URLs using a stable daily offset.
export function chooseProbeSources(sources, policy, limit, rotation = 0, selectedOrigins = []) {
  const groups = new Map(), selected = new Set(selectedOrigins)
  for (const source of sources) {
    if (!policy.origins.has(source.origin) || (selected.size && !selected.has(source.origin))) continue
    if (!groups.has(source.origin)) groups.set(source.origin, [])
    groups.get(source.origin).push(source)
  }
  const keys = [...groups.keys()].sort()
  if (!keys.length) return []
  const offset = Math.max(0,Math.floor(rotation)) % keys.length
  const ordered = [...keys.slice(offset),...keys.slice(0,offset)]
  const result = []
  for (let round=0; result.length<limit; round++) {
    let found=false
    for (const key of ordered) {
      const group=groups.get(key)
      if (round>=group.length) continue
      result.push(group[(round+Math.max(0,Math.floor(rotation)))%group.length])
      found=true
      if (result.length>=limit) break
    }
    if (!found) break
  }
  return result
}
export function extractSources(text) {
  const result = new Map()
  let inChannel = false
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim()
    if (line.startsWith('#EXTINF:')) { inChannel = true; continue }
    if (!inChannel) continue
    if (line.startsWith('#EXTBURL:')) line = line.slice(9).trim()
    else if (!line || line.startsWith('#')) continue
    try { const u = parseTarget(line); result.set(digest(u.href), { id: digest(u.href), url: u.href, origin: u.origin }) } catch { /* malformed input */ }
  }
  return [...result.values()]
}
export function candidateRows(sources, policy, extra = []) {
  const counts = new Map()
  for (const {origin} of [...sources, ...extra]) counts.set(origin, (counts.get(origin) || 0) + 1)
  return [...counts].sort(([a],[b]) => a.localeCompare(b)).map(([origin, count]) => {
    const host = parseTarget(origin).hostname.replace(/^\[|\]$/g, '')
    const blocked = isIP(host) && !isPublicIp(host)
    return {origin, count, status: blocked || policy.rejected.has(origin) ? 'rejected' : policy.origins.has(origin) ? 'approved' : 'pending'}
  })
}
export function inspectManifest(body, base) {
  if (!/^\s*#EXTM3U(?:\r?\n|$)/.test(body)) throw new Error('invalid-manifest')
  const links = []
  let variant = false, media = false, master = false
  const add = (uri, kind) => links.push({url: parseTarget(new URL(uri,base).href).href, kind})
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (line.startsWith('#EXT-X-STREAM-INF:')) { variant = true; master = true; continue }
    if (line.startsWith('#EXTINF:') || line.startsWith('#EXT-X-TARGETDURATION:')) media = true
    if (line.startsWith('#')) {
      for (const match of line.matchAll(/\bURI="([^"]+)"/gi)) {
        const kind = /^#EXT-X-(MEDIA|I-FRAME-STREAM-INF|RENDITION-REPORT|IMAGE-STREAM-INF):/.test(line) ? 'playlist' : /^#EXT-X-(KEY|SESSION-KEY):/.test(line) ? 'key' : 'resource'
        add(match[1],kind)
      }
      continue
    }
    add(line,variant ? 'playlist' : 'segment'); variant = false
  }
  if ((!master && !media) || !links.length) throw new Error('invalid-manifest')
  return {links, vod: /^#EXT-X-ENDLIST\s*$/m.test(body) || /^#EXT-X-PLAYLIST-TYPE:VOD\s*$/m.test(body), master}
}
// All outbound requests use the production DNS-pinned transport and the same approved origins.
// Discover unknown targets without connecting to them. Never persist URLs, signatures or keys.
export async function inspectSource(source, policy, {open = openUpstream, timeout = 25000, maxPlaylists = 8, maxDepth = 3, validatePlaylist = () => {}} = {}) {
  const seen = new Set(), discovered = new Set([source.origin]), missing = new Set(), dependencies = new Map()
  const signal = AbortSignal.timeout(timeout)
  let vod = false, media = 0, sampled = 0, limited = false, failure = null, upstreamStatus = null, diagnostic = null
  function record(origin, kind='playlist') {
    discovered.add(origin)
    if (!dependencies.has(origin)) dependencies.set(origin,new Set())
    dependencies.get(origin).add(kind)
    if (!policy.origins.has(origin)) missing.add(origin)
  }
  async function visit(url, depth) {
    const u = parseTarget(url); record(u.origin)
    if (!policy.origins.has(u.origin) || seen.has(u.href)) return
    if (depth > maxDepth || seen.size >= maxPlaylists) { limited = true; return }
    seen.add(u.href)
    const {response, url: final} = await open(u.href, policy.origins, {method:'GET', signal, onRedirect:origin=>record(origin,'redirect')})
    record(final.origin)
    if (response.statusCode !== 200) { const status=response.statusCode; upstreamStatus=status; response.destroy(); throw new Error(status >= 500 ? 'upstream-transient' : 'upstream-status') }
    try { validatePlaylist(final) } catch (e) { response.destroy(); throw e }
    const manifest = inspectManifest(await readBounded(response,MAX_TEXT),final)
    vod ||= manifest.vod
    for (const link of manifest.links) record(parseTarget(link.url).origin,link.kind)
    if (!manifest.master) {
      const segment = manifest.links.find(x=>x.kind==='segment')
      if (!segment) { limited = true } else {
        media++
        if (policy.origins.has(parseTarget(segment.url).origin)) {
          const {response: sample, url: end} = await open(segment.url,policy.origins,{method:'GET',range:'bytes=0-1023',signal,onRedirect:origin=>record(origin,'redirect')})
          record(end.origin)
          const status=sample.statusCode
          const type=String(sample.headers['content-type']||'')
          if (![200,206].includes(status) || /text\/|json|html|mpegurl/i.test(type)) { upstreamStatus=status; sample.destroy(); throw new Error(status >= 500 ? 'upstream-transient' : 'segment-status') }
          // Read one bounded sample, then close; no media is written to disk.
          try { for await (const chunk of sample) { if (chunk.length) { sampled++; break } } } finally { sample.destroy() }
        }
      }
    }
    for (const link of manifest.links.filter(x=>x.kind==='playlist')) await visit(link.url,depth+1)
  }
  if (policy.origins.has(source.origin)) {
    try { await visit(source.url,0) } catch (e) { diagnostic=e.diagnostic?.code || null; failure = signal.aborted ? 'timeout' : ['invalid-manifest','identity-mismatch','upstream-status','segment-status','upstream-transient'].includes(e.message) ? e.message : 'upstream-error' }
  } else record(source.origin)
  const status = missing.size ? 'pending' : vod ? 'vod' : failure ? 'unhealthy' : limited || !media || sampled !== media ? 'incomplete' : 'sampled'
  return {id:source.id, origin:source.origin, status, origins:[...discovered].sort(), missing:[...missing].sort(), checkedAt:new Date().toISOString(), sampled, dependencies:[...dependencies].map(([origin,kinds])=>({origin,kinds:[...kinds].sort()})).sort((a,b)=>a.origin.localeCompare(b.origin)), ...(failure?{failure}:{}), ...(upstreamStatus?{upstreamStatus}:{}), ...(diagnostic?{diagnostic}:{})}
}
// Previous health is advisory only. Reuse solely for an identical URL and policy, for <=24h,
// when the current check has a transient upstream error; never override a denial or VOD.
export function applyHealthFallback(current, previous, policy, now = Date.now()) {
  if (current.status !== 'unhealthy' || !['timeout','upstream-transient'].includes(current.failure) || previous?.status !== 'sampled' || previous.id !== current.id || previous.policy !== policy.fingerprint || current.missing.length) return current
  const age = now - Date.parse(previous.checkedAt)
  if (!Number.isFinite(age) || age < 0 || age > 86400000 || !Array.isArray(previous.origins) || !previous.origins.includes(current.origin) || ![...previous.origins,...current.origins].every(o=>policy.origins.has(o))) return current
  return {...current, status:'stale-sample', lastSampledAt:previous.checkedAt}
}
