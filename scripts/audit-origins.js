import { readFile, writeFile, rename } from 'node:fs/promises'
import seed from '../config/origin-audit-seed.json' with { type: 'json' }
import { getOriginPolicy } from '../server/origin-policy.js'
import { extractSources, candidateRows, inspectSource, applyHealthFallback, chooseProbeSources } from '../server/stream-engine.js'

const args = process.argv.slice(2)
const opt = (flag, fallback) => {const index=args.indexOf(flag);return index<0?fallback:args[index+1]}
const input=opt('--input','best.m3u'), output=opt('--output','origin-audit.json')
const probe=args.includes('--probe'), limit=Number(opt('--limit','20'))
if (!Number.isInteger(limit)||limit<1||limit>200) throw new Error('limit must be 1..200')
const policy=getOriginPolicy()
const sources=extractSources(await readFile(input,'utf8'))
let previous=[]
try {const old=JSON.parse(await readFile(output,'utf8')); if(Array.isArray(old.health)) previous=old.health} catch(e) {if(e.code!=='ENOENT')console.warn('Previous report not usable; starting fresh')}
const prev=new Map(previous.map(row=>[row.id,row]))
const health=[]
const selectedOrigins=args.flatMap((arg,i)=>arg==='--origin'?[args[i+1]]:[])
if(selectedOrigins.some(origin=>!policy.origins.has(origin)))throw new Error('Target origin must already be approved')
if(probe){
  for(const source of chooseProbeSources(sources,policy,limit,Math.floor(Date.now()/86400000),selectedOrigins)){
    const row=await inspectSource(source,policy)
    health.push({...applyHealthFallback(row,prev.get(row.id),policy),policy:policy.fingerprint})
  }
}
const origins=candidateRows(sources,policy,[...health.flatMap(h=>h.origins.map(origin=>({origin}))),...seed.previouslyObservedDependencies.map(origin=>({origin}))]).map(row=>({...row, ...(seed.suggestedReject.includes(row.origin)?{auditHint:'suggested-reject'}:seed.previouslyObservedDependencies.includes(row.origin)?{auditHint:'historical-dependency'}:{})}))
const previousOrigins=new Set(previous.flatMap(h=>Array.isArray(h.origins)?h.origins:[]))
let oldOrigins=[]
try {const old=JSON.parse(await readFile(output,'utf8')); if(Array.isArray(old.origins)) oldOrigins=old.origins.map(x=>x.origin)} catch {}
const prior=new Set(oldOrigins.length?oldOrigins:previousOrigins), current=new Set(origins.map(x=>x.origin))
const report={version:1,generatedAt:new Date().toISOString(),mode:policy.mode,policy:policy.fingerprint,sourceCount:sources.length,probed:health.length,origins,added:[...current].filter(x=>!prior.has(x)),removed:[...prior].filter(x=>!current.has(x)),pendingDependencies:origins.filter(row=>row.status==='pending'&&health.some(h=>h.missing.includes(row.origin))).map(row=>({origin:row.origin,status:'pending',kinds:[...new Set(health.flatMap(h=>(h.dependencies||[]).filter(d=>d.origin===row.origin).flatMap(d=>d.kinds)))].sort()})),health}
await writeFile(output+'.tmp',JSON.stringify(report,null,2)+'\n',{mode:0o600});await rename(output+'.tmp',output)
console.log(JSON.stringify({sources:sources.length,origins:origins.length,probed:health.length,added:report.added.length,removed:report.removed.length}))
