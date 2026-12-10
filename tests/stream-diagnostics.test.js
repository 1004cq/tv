import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import http from 'node:http'
import { once } from 'node:events'
import { createProxy } from '../api/proxy.js'
import { openUpstream } from '../server/vercel-upstream.js'
import { chooseProbeSources, inspectSource } from '../server/stream-engine.js'
import { streamHttpFailure, shouldSkipRetry } from '../src/utils/streamErrors.js'
const a='https://media.example.com', b='https://cdn.example.com'
const env={PROXY_ALLOWED_ORIGINS:a}
const policy={origins:new Set([a]),rejected:new Set()}
const upstream=(body,headers={},statusCode=200)=>Object.assign(Readable.from([Buffer.from(body)]),{headers,statusCode})
const url=a+'/live.m3u8?secret=hidden'
async function withProxy(open,fn){
 const logs=[];const server=http.createServer(createProxy({env,open,logger:entry=>logs.push(entry)}))
 server.listen(0,'127.0.0.1');await once(server,'listening')
 try {await fn((target=url)=>fetch('http://127.0.0.1:'+server.address().port+'/api/proxy?url='+encodeURIComponent(target)),logs)}
 finally {server.closeAllConnections();await new Promise(r=>server.close(r))}
}
test('initial denial is distinct and never calls or logs upstream',async()=>{
 await withProxy(()=>assert.fail('network'),async (fetchProxy,logs)=>{
  const r=await fetchProxy(b+'/private?secret=hidden');assert.equal(r.status,403);assert.equal(r.headers.get('x-cq-error-code'),'initial-origin-denied');assert.equal(logs.length,0)
 })
})
test('redirect denial records only normalized origins; never contacts unknown host',async()=>{
 let count=0
 const open=(value,origins,options)=>openUpstream(value,origins,options,{resolver:async()=>[{address:'8.8.8.8',family:4}],request:async()=>{count++;return upstream('',{location:b+'/secret?key=hidden'},302)}})
 await withProxy(open,async (fetchProxy,logs)=>{
  const r=await fetchProxy();assert.equal(r.status,403);assert.equal(r.headers.get('x-cq-error-code'),'redirect-origin-denied');assert.equal(count,1)
  assert.deepEqual(logs,[{event:'cq-stream-diagnostic',code:'redirect-origin-denied',stage:'redirect',sourceOrigin:a,dependencyOrigin:b}]);assert.doesNotMatch(JSON.stringify(logs),/secret|hidden/)
 })
})
test('manifest dependency denial remains fail closed and logs no path',async()=>{
 await withProxy(async()=>({url:new URL(url),response:upstream('#EXTM3U\n#EXTINF:4,\n'+b+'/segment.ts?key=hidden',{'content-type':'application/vnd.apple.mpegurl'})}),async(fetchProxy,logs)=>{
  const r=await fetchProxy();assert.equal(r.status,403);assert.equal(r.headers.get('x-cq-error-code'),'manifest-origin-denied');assert.equal(logs[0].dependencyOrigin,b);assert.doesNotMatch(JSON.stringify(logs),/segment|hidden/);assert.doesNotMatch(await r.text(),/hidden/)
 })
})
test('upstream HTTP 403 differs from local policy rejection',async()=>{
 await withProxy(async()=>({url:new URL(url),response:upstream('secret body',{},403)}),async(fetchProxy,logs)=>{
  const r=await fetchProxy();assert.equal(r.status,403);assert.equal(r.headers.get('x-cq-error-code'),'upstream-http');assert.equal(logs[0].upstreamStatus,403);assert.doesNotMatch(await r.text(),/secret/)
 })
})
test('mixed DNS denial classified without leaking resolved address',async()=>{
 const open=(value,origins,options)=>openUpstream(value,origins,options,{resolver:async()=>[{address:'127.0.0.1',family:4}],request:()=>assert.fail('network')})
 await withProxy(open,async(fetchProxy,logs)=>{
  const r=await fetchProxy();assert.equal(r.status,403);assert.equal(r.headers.get('x-cq-error-code'),'dns-address-denied');assert.doesNotMatch(JSON.stringify(logs),/127\.0\.0\.1/)
 })
})
test('probe selection covers distinct approved origins before repeats, rotates, and filters',()=>{
 const rows=[a,a,a,b,'https://third.example.com'].map((origin,i)=>({origin,id:String(i)}))
 const p={origins:new Set([a,b])}
 assert.equal(new Set(chooseProbeSources(rows,p,2,0).map(x=>x.origin)).size,2)
 assert.notEqual(chooseProbeSources(rows,p,1,1)[0].origin,chooseProbeSources(rows,p,1,0)[0].origin)
 assert.deepEqual(chooseProbeSources(rows,p,10,0,[b]).map(x=>x.origin),[b])
 assert.equal(chooseProbeSources(rows,p,10).length,4)
})
test('audit records missing key and segment kinds without probing them',async()=>{
 const source={id:'one',url,origin:a}
 const result=await inspectSource(source,policy,{open:async()=>({url:new URL(url),response:upstream('#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXT-X-KEY:METHOD=AES-128,URI="'+b+'/key?secret=hidden"\n#EXTINF:5,\n'+b+'/seg.ts')})})
 assert.equal(result.status,'pending');assert.deepEqual(result.dependencies.find(x=>x.origin===b).kinds,['key','segment']);assert.doesNotMatch(JSON.stringify(result),/hidden|secret/)
})
test('terminal HTTP errors skip retries; transient errors keep retry budget',()=>{
 assert.equal(shouldSkipRetry('redirect-origin-denied',403),true)
 assert.match(streamHttpFailure('manifest-origin-denied',403),/尚未审核/)
 assert.equal(shouldSkipRetry('upstream-http',404),true)
 assert.equal(shouldSkipRetry('invalid-manifest',502),true)
 assert.equal(shouldSkipRetry('upstream-http',503),false)
 assert.equal(shouldSkipRetry('',0),false)
})
