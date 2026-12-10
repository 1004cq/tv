import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { createOriginProvider } from '../server/origin-policy.js'
import { extractSources, candidateRows, inspectManifest, inspectSource, applyHealthFallback } from '../server/stream-engine.js'
import { openUpstream } from '../server/vercel-upstream.js'
const a='https://media.example.com', b='https://cdn.example.com'
const review=origin=>({origin,reviewedBy:'reviewer',reason:'test fixture'})
const config=(approved=[],rejected=[])=>({version:1,approved:approved.map(review),rejected:rejected.map(review)})
const policy=(approved=[],rejected=[])=>createOriginProvider(config(approved,rejected))({PROXY_ORIGIN_MODE:'manifest'})
const source=extractSources('#EXTM3U\n#EXTINF:-1,Test\n'+a+'/live.m3u8?token=secret')[0]
const response=(body,type='application/vnd.apple.mpegurl',statusCode=200)=>Object.assign(Readable.from([Buffer.from(body)]),{headers:{'content-type':type},statusCode})
const media='#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXTINF:5,\nsegment.ts\n'
const mock=map=>async (url,_origins,options)=>{ const hit=map[new URL(url).pathname]; if(!hit)throw Error('unexpected path'); return {url:new URL(url),response:response(...hit)} }
test('extract main and backup, normalize port, do not report URLs or tokens',()=>{
 const s=extractSources('#EXTM3U\n#EXTINF:-1,A\n#EXTBURL:http://example.com:80/backup?token=secret\nhttp://example.com/main\n#EXTINF:-1,B\nhttp://127.0.0.1/a\n')
 assert.equal(s.length,3); const rows=candidateRows(s,policy()); assert.equal(rows.length,2); assert.equal(rows.find(r=>r.origin==='http://example.com').count,2); assert.equal(rows.find(r=>r.origin==='http://127.0.0.1').status,'rejected'); assert.doesNotMatch(JSON.stringify(rows),/secret|\/backup/)
})
test('manifest policy is explicit and never unions environment; rejection overrides environment',()=>{
 const provider=createOriginProvider(config([a],[b])); const env={PROXY_ALLOWED_ORIGINS:b}; assert.equal(provider(env).origins.size,0)
 assert.deepEqual([...provider({...env,PROXY_ORIGIN_MODE:'manifest'}).origins],[a]); assert.equal(provider({...env,PROXY_ORIGIN_MODE:'manifest'}).origins.has(b),false)
})
test('cache returns isolated sets and invalid/conflicting policies fail closed',()=>{
 const c=config([a]);const p=createOriginProvider(c);const env={PROXY_ORIGIN_MODE:'manifest'};p(env).origins.add(b);assert.equal(p(env).origins.has(b),false)
 c.rejected.push(review(a));assert.throws(()=>p(env),{status:503});assert.throws(()=>createOriginProvider(config())({PROXY_ORIGIN_MODE:'bad'}),{status:503})
})
test('inspect key/map/variant and segment origins; distinguish VOD',()=>{
 const h=inspectManifest('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100\nchild.m3u8\n',a+'/master');assert.equal(h.links[0].kind,'playlist')
 const m=inspectManifest(media+'#EXT-X-KEY:METHOD=AES-128,URI="'+b+'/key"\n#EXT-X-MAP:URI="init.mp4"\n#EXT-X-ENDLIST',a);assert.equal(m.vod,true);assert.ok(m.links.some(x=>x.kind==='key'&&x.url.startsWith(b)));assert.ok(m.links.some(x=>x.kind==='resource'))
 assert.throws(()=>inspectManifest('sign error',a));assert.throws(()=>inspectManifest('#EXTM3U\n',a))
})
test('unknown origins are candidates only; no outbound probe',async()=>{
 const result=await inspectSource(source,policy(),{open:()=>assert.fail('network called')});assert.equal(result.status,'pending');assert.deepEqual(result.missing,[a])
})
test('approved master and media sampled; unapproved dependency blocks eligibility',async()=>{
 const p=policy([a]);const result=await inspectSource(source,p,{open:mock({'/live.m3u8':['#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100\nchild.m3u8'],'/child.m3u8':[media],'/segment.ts':['bytes','video/mp2t',206]})});assert.equal(result.status,'sampled');assert.equal(result.sampled,1);assert.doesNotMatch(JSON.stringify(result),/token=secret/)
 const pending=await inspectSource(source,p,{open:mock({'/live.m3u8':[media.replace('segment.ts',b+'/seg.ts')]})});assert.equal(pending.status,'pending');assert.deepEqual(pending.missing,[b])
})
test('redirect observation never connects to unapproved destination',async()=>{
 let calls=0; const result=await inspectSource(source,policy([a]),{open:(url,origins,options)=>openUpstream(url,origins,options,{resolver:async()=>[{address:'8.8.8.8',family:4}],request:async()=>{calls++;return Object.assign(response('', 'text/plain',302),{headers:{location:b+'/target'}})}})});assert.equal(calls,1);assert.equal(result.status,'pending');assert.deepEqual(result.missing,[b])
})
test('bounded recursion, VOD, invalid manifests, HTTP 404 vs 503',async()=>{
 const p=policy([a]);assert.equal((await inspectSource(source,p,{open:mock({'/live.m3u8':['#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100\nchild.m3u8']}),maxDepth:0})).status,'incomplete')
 assert.equal((await inspectSource(source,p,{open:mock({'/live.m3u8':[media+'#EXT-X-ENDLIST'], '/segment.ts':['x','video/mp2t']})})).status,'vod')
 assert.equal((await inspectSource(source,p,{open:mock({'/live.m3u8':['sign error']})})).failure,'invalid-manifest')
 assert.equal((await inspectSource(source,p,{open:mock({'/live.m3u8':['','text/plain',404]})})).failure,'upstream-status')
 assert.equal((await inspectSource(source,p,{open:mock({'/live.m3u8':['','text/plain',503]})})).failure,'upstream-transient')
})
test('fallback only on transient failures, same policy and <=24h; deny/revoke wins',()=>{
 const p=policy([a]);const now=Date.now();const previous={id:source.id,status:'sampled',policy:p.fingerprint,origins:[a],checkedAt:new Date(now-1000).toISOString()};const cur={id:source.id,origin:a,status:'unhealthy',failure:'timeout',origins:[a],missing:[]}
 assert.equal(applyHealthFallback(cur,previous,p,now).status,'stale-sample');assert.equal(applyHealthFallback({...cur,failure:'invalid-manifest'},previous,p,now).status,'unhealthy');assert.equal(applyHealthFallback({...cur,status:'pending',missing:[b]},previous,p,now).status,'pending');assert.equal(applyHealthFallback(cur,previous,policy([], [a]),now).status,'unhealthy');assert.equal(applyHealthFallback(cur,previous,p,now+86400001).status,'unhealthy')
})
