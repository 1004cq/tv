import { cctvIdentity, readChannelRecords, eligibleChannelUrls } from '../src/utils/channelIdentity.js'
import { canonicalName, channelKey, publicCandidate, diversify, renderPlaylist } from './source-engine.js'

const collator=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'})
const numericCctv=name=>/^(?:[1-9]|1[0-7])$/.test(cctvIdentity(name)||'')
const approved=(candidate,policy)=>candidate&&policy.origins.has(candidate.origin)&&!policy.rejected.has(candidate.origin)
function oldRecords(text){
  const map=new Map()
  for(const row of readChannelRecords(text)){
    const name=canonicalName(row.name),key=channelKey(name)
    if(!key)continue
    if(!map.has(key))map.set(key,{key,name,group:row.group,items:new Map()})
    const group=map.get(key)
    for(const url of eligibleChannelUrls({...row,name})){
      const item=publicCandidate(url)
      if(item&&!group.items.has(item.id))group.items.set(item.id,item)
    }
  }
  return map
}
const rank=name=>numericCctv(name)?0:/^CCTV|CGTN/i.test(name)?1:/卫视/.test(name)?2:3
const order=(a,b)=>rank(a.name)-rank(b.name)||collator.compare(a.name,b.name)||a.key.localeCompare(b.key)
// All existing approved candidates are reconsidered, even if a catalog drops them.
// Caller includes the previous playlist in collectCandidates, so URL conflicts
// across both old and new channel claims are excluded by the existing guard.
export function planIncrementalProbes(entries,previousText,{maxChannels=500,perChannel=12,maxProbes=600,rotation=0}={}){
  const old=oldRecords(previousText)
  const sorted=[...entries].sort(order)
  const cctv=sorted.filter(g=>numericCctv(g.name))
  const existing=sorted.filter(g=>!numericCctv(g.name)&&old.has(g.key))
  const newcomers=sorted.filter(g=>!numericCctv(g.name)&&!old.has(g.key))
  // Rotate newcomers in each priority class, not across the CCTV priority boundary.
  const rotated=[]
  for(const level of [1,2,3]){
    const group=newcomers.filter(g=>rank(g.name)===level)
    const offset=group.length?Math.max(0,Math.floor(rotation))%group.length:0
    rotated.push(...group.slice(offset),...group.slice(0,offset))
  }
  const slots=[...cctv,...existing,...rotated].slice(0,maxChannels)
  const prepare=g=>{
    const prior=old.get(g.key)?.items||new Map()
    return {...g,candidates:diversify(g.candidates,perChannel,(a,b)=>Number(prior.has(b.id))-Number(prior.has(a.id))||a.origin.localeCompare(b.origin)||a.id.localeCompare(b.id))}
  }
  const groups=slots.map(prepare),priority=groups.filter(g=>numericCctv(g.name)),legacy=groups.filter(g=>!numericCctv(g.name)&&old.has(g.key)),fresh=groups.filter(g=>!numericCctv(g.name)&&!old.has(g.key))
  const jobs=[],seen=new Set()
  const push=(g,c)=>{
    if(!c||jobs.length>=maxProbes)return
    const id=g.key+':'+c.id
    if(seen.has(id))return
    seen.add(id);jobs.push({...c,key:g.key,name:g.name,group:g.group})
  }
  const rounds=(groups,start,end,limit=maxProbes)=>{
    for(let n=start;n<end&&jobs.length<limit;n++)for(const g of groups){
      if(jobs.length>=limit)break
      push(g,g.candidates[n])
    }
  }
  // Exhaust the bounded numeric CCTV candidates first. Then give each old
  // channel one probe before spending remaining budget on backups/new channels.
  rounds(priority,0,perChannel)
  rounds(legacy,0,1)
  const reserve=Math.min(fresh.length,Math.floor((maxProbes-jobs.length)*.2))
  rounds(fresh,0,1,jobs.length+reserve)
  rounds(legacy,1,perChannel)
  rounds(fresh,0,perChannel)
  return jobs
}
function freshSample(row,policy){
  const h=row?.health
  return h?.status==='sampled'&&h.id===row.job.id&&h.origin===row.job.origin&&h.policy===policy.fingerprint&&h.sampled>0&&Array.isArray(h.missing)&&h.missing.length===0&&Array.isArray(h.origins)&&h.origins.includes(row.job.origin)&&h.origins.every(o=>policy.origins.has(o)&&!policy.rejected.has(o))
}
function retainOld(row,policy){
  if(!row)return true // Already published but not sampled this run; not a new source.
  const h=row.health
  if(!h||h.id!==row.job.id||h.origin!==row.job.origin||h.policy!==policy.fingerprint)return false
  if(freshSample(row,policy))return true
  return ['unhealthy','stale-sample'].includes(h.status)&&['timeout','upstream-transient'].includes(h.failure)&&!h.diagnostic&&Array.isArray(h.missing)&&h.missing.length===0&&Array.isArray(h.origins)&&h.origins.every(o=>policy.origins.has(o)&&!policy.rejected.has(o))
}
// Only freshly sampled candidates may be added. Existing exact URLs may be
// retained on a skipped probe or a transient error, never on a policy/identity
// failure, missing dependency, VOD, malformed manifest or explicit HTTP denial.
// The runtime proxy revalidates DNS, redirects and manifest dependencies.
export function mergeIncremental(previousText,inventory,results,policy,{maxChannels=500,maxBackups=5}={}){
  const old=oldRecords(previousText),entries=new Map(inventory.entries.map(g=>[g.key,g])),observed=new Map()
  for(const row of results)observed.set(row.job.key+':'+row.job.id,row)
  const output=[],details=[]
  for(const [key,group] of entries){
    const prior=old.get(key),existing=prior?.items||new Map()
    const fresh=[],carry=[]
    for(const candidate of group.candidates){
      if(!approved(candidate,policy))continue
      const row=observed.get(key+':'+candidate.id)
      if(freshSample(row,policy))fresh.push({...candidate,elapsed:row.elapsed})
      else if(existing.has(candidate.id)&&retainOld(row,policy))carry.push({...candidate,elapsed:Number.MAX_SAFE_INTEGER})
    }
    const compare=(a,b)=>Number(existing.has(b.id))-Number(existing.has(a.id))||a.elapsed-b.elapsed||a.id.localeCompare(b.id)
    const verified=diversify(fresh,maxBackups+1,compare)
    const remaining=maxBackups+1-verified.length
    const used=new Set(verified.map(c=>c.id))
    const retained=diversify(carry.filter(c=>!used.has(c.id)),remaining,(a,b)=>[...existing.keys()].indexOf(a.id)-[...existing.keys()].indexOf(b.id))
    const chosen=[...verified,...retained]
    if(!chosen.length)continue
    const channel={key,name:prior?.name||group.name,group:prior?.group||group.group,url:chosen[0].url,backups:chosen.slice(1).map(c=>c.url)}
    output.push({channel,fresh:verified.length,carried:retained.length,isOld:old.has(key)})
  }
  // Preserve old eligible channels ahead of optional new non-CCTV channels.
  // Numeric CCTV repairs/new entries are always first.
  output.sort((a,b)=>Number(numericCctv(b.channel.name))-Number(numericCctv(a.channel.name))||Number(b.isOld)-Number(a.isOld)||order(a.channel,b.channel))
  const selected=output.slice(0,maxChannels)
  const channels=selected.map(r=>r.channel)
  const selectedKeys=new Set(channels.map(r=>r.key))
  const chosenByKey=new Map(selected.map(r=>[r.channel.key,r]))
  const sampled=selected.reduce((sum,r)=>sum+r.fresh,0)
  const carried=selected.reduce((sum,r)=>sum+r.carried,0)
  const previousSet=new Set(old.keys())
  const retained=channels.filter(c=>previousSet.has(c.key)).length
  for(let i=1;i<=17;i++){
    const name='CCTV'+i,key=channelKey(name),entry=entries.get(key),r=chosenByKey.get(key)
    details.push({name,eligible:entry?.candidates.length||0,probed:results.filter(x=>x.job.key===key).length,sampled:r?.fresh||0,carried:r?.carried||0,backups:r?.channel.backups.length||0,state:r?.fresh?'sampled':r?'retained-unverified':entry?'no-healthy-candidate':'no-approved-candidate'})
  }
  // No global retention ratio. Require at least one current positive sample
  // before replacing a nonempty or empty playlist; a total outage is a no-op.
  // Exact old URL carry-over is not treated as a successful health check.
  const nextText=renderPlaylist(channels)
  const oldText=renderPlaylist([...old.values()].map(g=>({name:g.name,group:g.group,url:[...g.items.values()][0]?.url||'',backups:[...g.items.values()].slice(1).map(x=>x.url)})))
  const publish=sampled>0&&channels.length>0&&nextText!==oldText
  return {channels,publication:{mode:'incremental',publish,reason:!sampled?'no-fresh-sample':nextText===oldText?'unchanged':'incremental-update',previous:old.size,next:channels.length,retained,removed:[...old.keys()].filter(k=>!selectedKeys.has(k)).length,added:channels.length-retained,freshSources:sampled,carriedUnverifiedSources:carried,cctv:details}}
}
