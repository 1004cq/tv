import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Readable} from 'node:stream'
import {SOURCES} from '../server/source-catalog.js'
import {canonicalName,collectCandidates,planProbes,probeCandidate,selectHealthy,publicationGate,previousKeys,renderPlaylist,buildReport,fetchCatalog,diversify} from '../server/source-engine.js'
import {inspectSource} from '../server/stream-engine.js'
const a='https://a.example.com',b='https://b.example.com',c='https://unknown.example.com'
const policy={origins:new Set([a,b]),rejected:new Set(),mode:'manifest',fingerprint:'test'}
const m3u=(name,url,backup='')=>'#EXTINF:-1,'+name+'\n'+url+'\n'+(backup?'#EXTBURL:'+backup+'\n':'')
const catalog=(name,text)=>({name,text:'#EXTM3U\n'+text})
const body=(text,headers={},statusCode=200)=>Object.assign(Readable.from([Buffer.from(text)]),{headers,statusCode})
test('all 14 fixed catalog entries distinct; unknown document is not fetched',async()=>{
 assert.equal(SOURCES.length,14);assert.equal(new Set(SOURCES.map(s=>s.url)).size,14)
 await assert.rejects(fetchCatalog({name:'unknown',url:'https://example.com'},{open:()=>assert.fail('network')}),/unknown catalog/)
 const result=await fetchCatalog(SOURCES[0],{open:async(url,origins)=>{assert.deepEqual([...origins],['https://raw.githubusercontent.com']);return {response:body('#EXTM3U\n'+m3u('CCTV1',a+'/cctv1.m3u8'))}}})
 assert.match(result,/#EXTINF/)
})
test('discovery deduplicates, excludes unapproved and rejects conflicting channel URL claims',()=>{
 const first=catalog('first',m3u('CCTV1',a+'/cctv12.m3u8',a+'/cctv1.m3u8')+m3u('CCTV-1 综合',c+'/cctv1.m3u8?secret=hidden')+m3u('地方甲',b+'/shared.m3u8'))
 const second=catalog('second',m3u('CCTV1',a+'/cctv1.m3u8',b+'/cctv1.m3u8')+m3u('地方乙',b+'/shared.m3u8'))
 const inv=collectCandidates([first,second],policy)
 assert.equal(inv.entries.length,1);assert.equal(inv.entries[0].candidates.length,2)
 assert.equal(inv.conflicts,1);assert.equal(inv.identityRejected,1)
 assert.equal(inv.origins.find(o=>o.origin===c).status,'pending')
 assert.doesNotMatch(JSON.stringify(inv.origins),/secret|hidden/)
 assert.equal(inv.entries[0].candidates.find(x=>x.origin===a).providers.length,2)
})
test('CCTV aliases and 5+/4K remain distinct',()=>{
 assert.equal(canonicalName('央视１ 综合'),'CCTV1')
 assert.equal(canonicalName('CCTV 4K'),'CCTV4K')
 assert.equal(canonicalName('CCTV-5+ 体育'),'CCTV5+')
 const inv=collectCandidates([catalog('a',m3u('央视1',a+'/cctv12.m3u8'))],policy)
 assert.equal(inv.entries.length,0)
})
test('origin and provider diversity precede repeats; probe budget round robin',()=>{
 const candidates=[{id:'1',origin:a,providers:['p1']},{id:'2',origin:a,providers:['p1']},{id:'3',origin:b,providers:['p2']}]
 assert.deepEqual(diversify(candidates,3).map(x=>x.id),['1','3','2'])
 const entries=[{key:'a',name:'CCTV1',candidates},{key:'b',name:'CCTV2',candidates}]
 const jobs=planProbes(entries,{maxChannels:2,perChannel:3,maxProbes:3})
 assert.deepEqual(jobs.map(x=>x.key),['a','b','a'])
})
test('only approved candidates reach HLS inspector; explicit redirected mismatch rejected',async()=>{
 const inv=collectCandidates([catalog('a',m3u('CCTV1',a+'/cctv1.m3u8'))],policy)
 const job=planProbes(inv.entries)[0]
 const pending=await probeCandidate({...job,origin:c,url:c+'/cctv1.m3u8'},policy,{inspect:()=>assert.fail('unknown network')})
 assert.equal(pending.health.status,'pending')
 const result=await probeCandidate(job,policy,{inspect:(source,p,options)=>inspectSource(source,p,{...options,open:async()=>({url:new URL(a+'/cctv12.m3u8'),response:body('#EXTM3U\n#EXTINF:4,\ns.ts')})})})
 assert.equal(result.health.failure,'identity-mismatch');assert.equal(result.health.status,'unhealthy')
})
test('HLS sample with missing dependency remains pending and report has no URL',async()=>{
 const inv=collectCandidates([catalog('a',m3u('CCTV1',a+'/cctv1.m3u8?token=hidden'))],policy)
 const job=planProbes(inv.entries)[0]
 const row=await probeCandidate(job,policy,{inspect:(source,p,options)=>inspectSource(source,p,{...options,open:async()=>({url:new URL(job.url),response:body('#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXTINF:5,\n'+c+'/segment.ts?secret=hidden')})})})
 assert.equal(row.health.status,'pending')
 assert.deepEqual(selectHealthy([row]),[])
 const report=buildReport(inv,[row],policy,[],{publish:false})
 assert.ok(report.pendingOrigins.includes(c));assert.doesNotMatch(JSON.stringify(report),/hidden|segment\.ts|cctv1\.m3u8/)
})
test('sampled live HLS can publish, backups capped and stale not promoted',async()=>{
 const inv=collectCandidates([catalog('a',m3u('CCTV1',a+'/cctv1.m3u8'))],policy)
 const job=planProbes(inv.entries)[0]
 const row=await probeCandidate(job,policy,{inspect:(source,p,options)=>inspectSource(source,p,{...options,open:async(url)=>({url:new URL(url),response:url.endsWith('.ts')?body('binary',{'content-type':'video/mp2t'}):body('#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXTINF:5,\nsegment.ts')})})})
 assert.equal(row.health.status,'sampled')
 const next=selectHealthy([row]);assert.equal(next.length,1)
 assert.match(renderPlaylist(next),/CCTV1/)
 assert.deepEqual(selectHealthy([{...row,health:{...row.health,status:'stale-sample'}}]),[])
 const many=Array.from({length:8},(_,i)=>({...row,job:{...row.job,id:String(i),url:a+'/cctv1.m3u8?i='+i},elapsed:i}))
 assert.equal(selectHealthy(many)[0].backups.length,5)
})
test('coverage guard retains previous playlist when too many channels disappear',()=>{
 const previous='#EXTM3U\n'+m3u('CCTV1',a+'/cctv1.m3u8')+m3u('CCTV2',a+'/cctv2.m3u8')+m3u('CCTV3',a+'/cctv3.m3u8')
 assert.equal(previousKeys(previous).size,3)
 assert.equal(publicationGate(previous,[{key:'cctv1'}]).publish,false)
 assert.equal(publicationGate(previous,[{key:'cctv1'},{key:'cctv2'}]).publish,true)
 assert.equal(publicationGate('',[]).publish,false)
})
