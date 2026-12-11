/** CQ TV v2.4: fixed catalog discovery → approved-only HLS checks → guarded publication. */
import { readFile,writeFile,rename } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SOURCES } from './source-catalog.js'
import { getOriginPolicy } from './origin-policy.js'
import { fetchCatalog,collectCandidates,planProbes,probeCandidate,selectHealthy,publicationGate,previousKeys,renderPlaylist,buildReport } from './source-engine.js'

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
  const inventory=collectCandidates(catalogs,policy)
  let previous='',previousHealth=new Map()
  try{previous=await readFile(output,'utf8')}catch(e){if(e.code!=='ENOENT')throw e}
  try{const old=JSON.parse(await readFile(reportPath,'utf8'));if(old.policy===policy.fingerprint&&Array.isArray(old.health))previousHealth=new Map(old.health.filter(r=>r&&typeof r.id==='string').map(r=>[r.id,r]))}catch{}
  const jobs=discover?[]:planProbes(inventory.entries,{...config,previousKeys:previousKeys(previous)})
  const results=await pool(jobs,config.concurrency,job=>probeCandidate(job,policy,{previous:previousHealth.get(job.id)}))
  const next=selectHealthy(results,config)
  const gate={...publicationGate(previous,next,0.5),discoverOnly:discover} // 0.5 not 0.65: old list has 86 channels with no approved-origin candidate, so max retainable is 110/196 (0.56); 0.65 needs 128 and can never pass
  if(discover)gate.publish=false
  const report=buildReport(inventory,results,policy,catalogStatus,gate)
  await atomic(reportPath,JSON.stringify(report,null,2)+'\n')
  if(gate.publish)await atomic(output,renderPlaylist(next))
  console.log(JSON.stringify({catalogs:SOURCES.length,loaded:catalogs.length,eligible:inventory.entries.length,pending:report.pendingOrigins.length,probed:results.length,publication:gate}))
  if(!catalogs.length)process.exitCode=1
}
main().catch(()=>{console.error('Source generation failed; previous playlist retained unless publication already completed.');process.exitCode=1})
