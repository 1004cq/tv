/** CQ TV v2.4.1: fixed catalog discovery → approved-only HLS checks → channel-level updates. */
import { readFile,writeFile,rename } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SOURCES } from './source-catalog.js'
import { getOriginPolicy } from './origin-policy.js'
import { fetchCatalog,collectCandidates,probeCandidate,renderPlaylist,buildReport } from './source-engine.js'
import { planIncrementalProbes,mergeIncremental } from './incremental-source.js'

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
const output=path.join(root,'best.m3u'), reportPath=path.join(root,'source-audit.json')
const discover=process.argv.includes('--discover-only')
const bounded=(name,fallback,min,max)=>{
  const raw=process.env[name]
  if(raw===undefined)return fallback
  const n=Number(raw)
  if(!Number.isInteger(n)||n<min||n>max)throw new Error('Invalid '+name)
  return n
}
const config={maxChannels:bounded('MAX_CHANNELS',500,1,500),perChannel:bounded('MAX_URLS_PER_CHANNEL',12,1,12),maxProbes:bounded('MAX_PROBES',600,1,600),concurrency:bounded('CONCURRENCY',8,8,12),maxBackups:bounded('MAX_BACKUPS',5,0,5)}
async function atomic(file,body){await writeFile(file+'.tmp',body,{mode:0o600});await rename(file+'.tmp',file)}
async function pool(items,n,worker){
  const out=new Array(items.length);let cursor=0
  await Promise.all(Array.from({length:Math.min(n,items.length)},async()=>{while(cursor<items.length){const i=cursor++;out[i]=await worker(items[i])}}))
  return out
}
async function main(){
  // Always use the checked-in manifest, never environment allowlist overrides.
  const policy=getOriginPolicy({...process.env,PROXY_ORIGIN_MODE:'manifest'})
  const catalogs=[],catalogStatus=[]
  for(const source of SOURCES){
    try{const text=await fetchCatalog(source);catalogs.push({name:source.name,text});catalogStatus.push({name:source.name,status:'loaded'})}
    catch{catalogStatus.push({name:source.name,status:'unavailable'})}
  }
  let previous='',previousHealth=new Map()
  try{previous=await readFile(output,'utf8')}catch(e){if(e.code!=='ENOENT')throw e}
  try{const old=JSON.parse(await readFile(reportPath,'utf8'));if(old.policy===policy.fingerprint&&Array.isArray(old.health))previousHealth=new Map(old.health.filter(r=>r&&typeof r.id==='string').map(r=>[r.id,r]))}catch{}
  const inventory=collectCandidates([...catalogs,{name:'previous-playlist',text:previous}],policy)
  const jobs=discover||!catalogs.length?[]:planIncrementalProbes(inventory.entries,previous,{...config,rotation:Math.floor(Date.now()/86400000)})
  const results=await pool(jobs,config.concurrency,job=>probeCandidate(job,policy,{previous:previousHealth.get(job.id)}))
  const {channels:next,publication}=mergeIncremental(previous,inventory,results,policy,config)
  const gate={...publication,discoverOnly:discover}
  if(discover||!catalogs.length){gate.publish=false;gate.reason=discover?'discover-only':'no-catalogs'}
  const report=buildReport(inventory,results,policy,catalogStatus,gate)
  await atomic(reportPath,JSON.stringify(report,null,2)+'\n')
  if(gate.publish)await atomic(output,renderPlaylist(next))
  console.log(JSON.stringify({catalogs:SOURCES.length,loaded:catalogs.length,eligible:inventory.entries.length,pending:report.pendingOrigins.length,probed:results.length,publication:gate}))
  if(!catalogs.length)process.exitCode=1
}
main().catch(()=>{console.error('Source generation failed; previous playlist retained unless publication already completed.');process.exitCode=1})
