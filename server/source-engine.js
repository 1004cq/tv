import { createHash } from 'node:crypto'
import { isIP } from 'node:net'
import { cctvIdentity, pathIdentity, readChannelRecords, eligibleChannelUrls } from '../src/utils/channelIdentity.js'
import { candidateRows, inspectSource, applyHealthFallback } from './stream-engine.js'
import { isPublicIp, parseTarget, openUpstream, readBounded } from './vercel-upstream.js'
import { SOURCES } from './source-catalog.js'

const hash = value => createHash('sha256').update(value).digest('hex')
const MAX_LIST_BYTES = 16 * 1024 * 1024
const MAX_RECORDS = 50000
const collator = new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'})
export function canonicalName(name) {
  const clean=String(name||'').normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g,'').trim()
  const alias=clean.replace(/^(?:中央电视台|央视|中央)(?=[\s_-]*\d)/,'CCTV')
  const id=cctvIdentity(alias)
  if(id)return 'CCTV'+id.toUpperCase()
  return clean.replace(/\s*[(]\s*(?:FHD|UHD|HD|SD|4K|8K|1080p|720p|超清|高清|标清|蓝光)\s*[)]/gi,'').replace(/\s+(?:FHD|UHD|HD|SD|4K|8K|1080p|720p|超清|高清|标清|蓝光)$/i,'').replace(/\s+/g,' ').trim()
}
export const channelKey=name=>canonicalName(name).toLowerCase().replace(/[\s\-_.]/g,'')
function safeMetadata(s){return String(s||'').replace(/[\x00-\x1f\x7f",]/g,' ').trim().slice(0,160)}
function isMeta(name,group){return /更新时间|update\s*time|必看说明|已过期|IP数超限|有疑问|添加微信|微信leo/i.test(group+' '+name)||/^\d{8}([_\s-]?\d{2}:\d{2})?$/.test(name)}
export function publicCandidate(value) {
  try {
    const u=parseTarget(value)
    const host=u.hostname.replace(/^\[|\]$/g,'')
    if(isIP(host)&&!isPublicIp(host))return null
    if(!/\.m3u8$/i.test(u.pathname))return null
    return {url:u.href,origin:u.origin,id:hash(u.href)}
  } catch{return null}
}
// Fetch fixed, public catalog documents separately from the stream allowlist.
// The fixed catalog origin is the only allowed redirect target for this fetch.
export async function fetchCatalog(source,{open=openUpstream}={}) {
  if(!SOURCES.some(s=>s.name===source.name&&s.url===source.url))throw new Error('unknown catalog')
  const target=parseTarget(source.url)
  const {response}=await open(target.href,new Set([target.origin]),{method:'GET',signal:AbortSignal.timeout(20000),accept:'text/plain, application/vnd.apple.mpegurl, */*'})
  if(response.statusCode!==200){response.destroy();throw new Error('catalog-status')}
  const body=await readBounded(response,MAX_LIST_BYTES)
  if(!/^\s*#EXTM3U(?:[^\r\n]*)(?:\r?\n|$)/.test(body)||!body.includes('#EXTINF:'))throw new Error('invalid-catalog')
  return body
}
// Candidate inventory does not make any stream requests. Unknown origins are
// reported but never scheduled. Conflicting exact URLs across names are omitted.
export function collectCandidates(catalogs,policy) {
  const groups=new Map(), claims=new Map(), inventory=new Map()
  let identityRejected=0,invalid=0
  for(const catalog of catalogs){
    for(const row of readChannelRecords(catalog.text).slice(0,MAX_RECORDS)){
      const name=safeMetadata(canonicalName(row.name)),group=safeMetadata(row.group)
      if(!name||isMeta(name,group))continue
      const key=channelKey(name)
      const allowed=new Set(eligibleChannelUrls({...row,name}))
      for(const value of new Set([row.url,...row.backups])){
        const item=publicCandidate(value)
        if(!item){if(value)invalid++;continue}
        inventory.set(item.id,{id:item.id,origin:item.origin})
        if(!allowed.has(value)){identityRejected++;continue}
        if(!claims.has(item.id))claims.set(item.id,new Set())
        claims.get(item.id).add(key)
        if(!groups.has(key))groups.set(key,{key,name,group,items:new Map()})
        const g=groups.get(key)
        if(!g.group&&group)g.group=group
        if(!g.items.has(item.id))g.items.set(item.id,{...item,providers:new Set()})
        g.items.get(item.id).providers.add(catalog.name)
      }
    }
  }
  const conflicts=new Set([...claims].filter(([,keys])=>keys.size>1).map(([id])=>id))
  const entries=[...groups.values()].map(g=>({key:g.key,name:g.name,group:g.group,candidates:[...g.items.values()].filter(c=>!conflicts.has(c.id)&&policy.origins.has(c.origin)&&!policy.rejected.has(c.origin)).map(c=>({...c,providers:[...c.providers].sort()}))})).filter(g=>g.candidates.length)
  return {entries,origins:candidateRows([...inventory.values()],policy),identityRejected,invalid,conflicts:conflicts.size}
}
// Prefer unused origins and independent catalog labels before taking duplicates.
export function diversify(candidates,limit,compare=(a,b)=>a.origin.localeCompare(b.origin)||a.id.localeCompare(b.id)) {
  const rest=[...candidates].sort(compare),result=[],origins=new Set(),providers=new Set()
  while(rest.length&&result.length<limit){
    let best=0,bestScore=-1
    for(let i=0;i<rest.length;i++){
      const c=rest[i],score=(origins.has(c.origin)?0:2)+(c.providers.some(p=>!providers.has(p))?1:0)
      if(score>bestScore){best=i;bestScore=score}
    }
    const [item]=rest.splice(best,1);result.push(item);origins.add(item.origin)
    for(const provider of item.providers)providers.add(provider)
  }
  return result
}
function priority(name){return /^CCTV|CGTN/i.test(name)?0:/卫视/.test(name)?1:2}
export function planProbes(entries,{previousKeys=new Set(),maxChannels=500,perChannel=12,maxProbes=600}={}) {
  const selected=[...entries].sort((a,b)=>priority(a.name)-priority(b.name)||Number(previousKeys.has(b.key))-Number(previousKeys.has(a.key))||collator.compare(a.name,b.name)).slice(0,maxChannels).map(g=>({...g,candidates:diversify(g.candidates,perChannel)}))
  const jobs=[]
  for(let round=0;round<perChannel&&jobs.length<maxProbes;round++){
    for(const group of selected){
      if(group.candidates[round])jobs.push({...group.candidates[round],key:group.key,name:group.name,group:group.group})
      if(jobs.length>=maxProbes)break
    }
  }
  return jobs
}
export async function probeCandidate(job,policy,{inspect=inspectSource,previous,timeout=15000}={}){
  // Defense in depth: no unknown, rejected or nonpublic target reaches the inspector.
  const target=publicCandidate(job.url)
  if(!target||target.origin!==job.origin||!policy.origins.has(job.origin)||policy.rejected.has(job.origin))return {job,health:{id:job.id,origin:job.origin,status:'pending',missing:[job.origin],origins:[job.origin]},elapsed:0}
  const start=Date.now()
  const expected=cctvIdentity(job.name)
  const validatePlaylist=final=>{
    const actual=pathIdentity(final.href)
    if(expected&&actual&&actual!==expected)throw new Error('identity-mismatch')
  }
  const health=await inspect(job,policy,{timeout,validatePlaylist})
  const advisory=applyHealthFallback(health,previous,policy)
  return {job,health:{...advisory,policy:policy.fingerprint},elapsed:Date.now()-start}
}
export function selectHealthy(results,{maxBackups=5}={}){
  const groups=new Map()
  for(const row of results){
    // Historical cache is advisory, never sufficient for new publication.
    if(row.health.status!=='sampled'||row.health.missing.length)continue
    const j=row.job
    if(!groups.has(j.key))groups.set(j.key,{key:j.key,name:j.name,group:j.group,items:[]})
    groups.get(j.key).items.push({...j,elapsed:row.elapsed})
  }
  return [...groups.values()].map(g=>{
    const ordered=diversify(g.items,1+maxBackups,(a,b)=>a.elapsed-b.elapsed||a.id.localeCompare(b.id))
    return {key:g.key,name:g.name,group:g.group,url:ordered[0].url,backups:ordered.slice(1).map(x=>x.url)}
  }).sort((a,b)=>priority(a.name)-priority(b.name)||collator.compare(a.name,b.name))
}
export function publicationGate(previousText,next,minRetention=.65){
  const oldKeys=new Set(readChannelRecords(previousText).map(r=>channelKey(r.name)).filter(Boolean))
  const retained=next.filter(row=>oldKeys.has(row.key)).length
  return {publish:next.length>0&&retained>=Math.ceil(oldKeys.size*minRetention),previous:oldKeys.size,next:next.length,retained,minimumRetained:Math.ceil(oldKeys.size*minRetention)}
}
export function previousKeys(text){return new Set(readChannelRecords(text).map(row=>channelKey(row.name)))}
export function renderPlaylist(channels){
  return '#EXTM3U\n#EXT-X-TV-CHANNELS: '+channels.length+'\n'+channels.map(row=>{
    const name=safeMetadata(row.name),group=safeMetadata(row.group)
    return '#EXTINF:-1 tvg-name="'+name+'"'+(group?' group-title="'+group+'"':'')+','+name+'\n'+row.url+'\n'+row.backups.map(url=>'#EXTBURL:'+url+'\n').join('')
  }).join('')
}
export function buildReport(inventory,results,policy,catalogStatus,gate){
  const observed=new Map(inventory.origins.map(row=>[row.origin,row]))
  for(const {health} of results){
    for(const row of candidateRows((health.origins||[]).map(origin=>({origin})),policy)){
      if(!observed.has(row.origin))observed.set(row.origin,row)
    }
  }
  const origins=[...observed.values()].sort((a,b)=>a.origin.localeCompare(b.origin))
  return {version:2,generatedAt:new Date().toISOString(),mode:policy.mode,policy:policy.fingerprint,catalogs:catalogStatus,eligibleChannels:inventory.entries.length,identityRejected:inventory.identityRejected,conflictingUrls:inventory.conflicts,invalid:inventory.invalid,probed:results.length,origins,pendingOrigins:origins.filter(r=>r.status==='pending').map(r=>r.origin),health:results.map(({health,elapsed})=>({...health,elapsed})),publication:gate}
}
