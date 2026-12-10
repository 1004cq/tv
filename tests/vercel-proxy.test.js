import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import http from 'node:http'
import { once } from 'node:events'
import { isPublicIp, parseTarget, allowedOrigins, resolvePublic, openUpstream, readBounded } from '../server/vercel-upstream.js'
import { createProxy, rewritePlaylist } from '../api/proxy.js'
import { createPlaylist, authorized } from '../api/playlist.js'
const origin='https://media.example.com'
const origins=allowedOrigins(origin)
const env={PROXY_ALLOWED_ORIGINS:origin,PLAYLIST_ACCESS_TOKEN:'a'.repeat(32)}
function upstream(body,headers={},statusCode=200){return Object.assign(Readable.from([Buffer.from(body)]),{headers,statusCode})}
async function withServer(handler,fn){
  const server=http.createServer(handler);server.listen(0,'127.0.0.1');await once(server,'listening')
  try {await fn('http://127.0.0.1:'+server.address().port)} finally {server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
}
const target=(base,url=origin+'/live.m3u8')=>base+'/api/proxy?url='+encodeURIComponent(url)

test('deny private, reserved, mapped and metadata IPs',()=>{
  for(const ip of ['127.0.0.1','10.1.1.1','172.16.0.1','192.168.1.1','169.254.169.254','100.64.1.1','0.0.0.0','224.1.1.1','::1','::ffff:8.8.8.8','fc00::1','fe80::1','2001:db8::1','2002::1'])assert.equal(isPublicIp(ip),false,ip)
  for(const ip of ['8.8.8.8','1.1.1.1','2606:4700:4700::1111'])assert.equal(isPublicIp(ip),true,ip)
})
test('URL restrictions and exact origin matching',()=>{
  for(const value of ['file:///etc/passwd','http://user:pass@media.example.com/','https://media.example.com./','https://media.example.com/#x'])assert.throws(()=>parseTarget(value))
  assert.throws(()=>allowedOrigins(origin+'/path'))
  assert.throws(()=>rewritePlaylist('#EXTM3U\nhttps://media.example.com.evil.test/seg.ts',origin,origins))
})
test('DNS rejects mixed public/private answers',async()=>{
  await assert.rejects(resolvePublic('media.example.com',async()=>[{address:'8.8.8.8',family:4},{address:'127.0.0.1',family:4}]),{status:403})
  assert.deepEqual(await resolvePublic('media.example.com',async()=>[{address:'8.8.8.8',family:4}]),{address:'8.8.8.8',family:4})
})
test('redirect validation and DNS pin argument',async()=>{
  let requests=0
  await assert.rejects(openUpstream(origin,origins,{signal:new AbortController().signal},{resolver:async()=>[{address:'8.8.8.8',family:4}],request:async(_url,ip)=>{requests++;assert.equal(ip.address,'8.8.8.8');return upstream('',{location:'http://127.0.0.1/'},302)}}),{status:403})
  assert.equal(requests,1)
})
test('redirect on permitted origin is re-resolved',async()=>{
  let count=0
  await assert.rejects(openUpstream(origin,origins,{signal:new AbortController().signal},{resolver:async()=>[{address:++count===1?'8.8.8.8':'127.0.0.1',family:4}],request:async()=>upstream('',{location:'/next'},302)}),{status:403})
  assert.equal(count,2)
})
test('HLS keys and relative segments rewritten',()=>{
  const result=rewritePlaylist('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key"\nseg.ts',origin+'/a/live.m3u8',origins)
  assert.match(result,/URI="\/api\/proxy\?url=https%3A%2F%2Fmedia.example.com%2Fa%2Fkey"/)
  assert.match(result,/media.example.com%2Fa%2Fseg.ts/)
})
test('bounded reading rejects oversized body',async()=>{await assert.rejects(readBounded(upstream('12345'),4),{status:502})})
test('proxy playlist, text and range responses',async()=>{
  const open=async(url,_origins,options)=>({url:new URL(url),response:url.endsWith('.m3u8')?upstream('#EXTM3U\nseg.ts',{'content-type':'application/vnd.apple.mpegurl'}):url.endsWith('.txt')?upstream('plain text',{'content-type':'text/plain'}):upstream('abc',{'content-type':'video/mp2t','content-range':'bytes 0-2/9','accept-ranges':'bytes'},options.range?206:200)})
  await withServer(createProxy({env,open}),async base=>{
    const hls=await fetch(target(base));assert.equal(hls.status,200);assert.match(await hls.text(),/api\/proxy/)
    const text=await fetch(target(base,origin+'/a.txt'));assert.equal(await text.text(),'plain text')
    const binary=await fetch(target(base,origin+'/a.ts'),{headers:{Range:'bytes=0-2'}});assert.equal(binary.status,206);assert.equal(binary.headers.get('content-range'),'bytes 0-2/9');assert.equal(await binary.text(),'abc')
    assert.equal((await fetch(target(base),{method:'POST'})).status,405)
    assert.equal((await fetch(target(base),{headers:{Range:'bytes=0-2,4-5'}})).status,400)
  })
})
test('proxy disabled without allowlist and invalid playlist blocked',async()=>{
  await withServer(createProxy({env:{},open:()=>assert.fail('unexpected upstream')}),async base=>assert.equal((await fetch(target(base))).status,503))
  await withServer(createProxy({env,open:async()=>({url:new URL(origin+'/live.m3u8'),response:upstream('<html>bad</html>',{'content-type':'text/html'})})}),async base=>assert.equal((await fetch(target(base))).status,502))
})
test('private playlist requires configured strong bearer token',async()=>{
  assert.equal(authorized('Bearer short','short'),false)
  const handler=createPlaylist({env,getTarget:()=>origin+'/private',open:async()=>({response:upstream('#EXTM3U\n#EXTINF:-1,Test\nhttps://media.example.com/live.m3u8')})})
  await withServer(handler,async base=>{
    assert.equal((await fetch(base+'/api/playlist')).status,401)
    const valid=await fetch(base+'/api/playlist',{headers:{Authorization:'Bearer '+env.PLAYLIST_ACCESS_TOKEN}});assert.equal(valid.status,200);assert.match(await valid.text(),/#EXTINF/);assert.equal(valid.headers.get('cache-control'),'no-store')
  })
})
