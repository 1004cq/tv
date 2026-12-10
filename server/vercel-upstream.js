import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import http from 'node:http'
import https from 'node:https'
import { Transform } from 'node:stream'

export class HttpError extends Error {
  constructor(status, message, diagnostic = null) { super(message); this.status = status; this.diagnostic = diagnostic }
}
const blocked = new BlockList()
for (const [ip, bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]]) blocked.addSubnet(ip, bits, 'ipv4')
for (const [ip,bits] of [['2001::',23],['2001:db8::',32],['2002::',16],['3fff::',20]]) blocked.addSubnet(ip,bits,'ipv6')
const global6 = new BlockList()
global6.addSubnet('2000::',3,'ipv6')
export function isPublicIp(ip) {
  const family = isIP(ip)
  return family === 4 ? !blocked.check(ip,'ipv4') : family === 6 && global6.check(ip,'ipv6') && !blocked.check(ip,'ipv6')
}
export function parseTarget(value) {
  let u
  try { u = new URL(value) } catch { throw new HttpError(400,'Invalid URL') }
  if (!['http:','https:'].includes(u.protocol) || u.username || u.password || u.hash || u.hostname.endsWith('.')) throw new HttpError(400,'Unsupported URL')
  if (u.href.length > 8192) throw new HttpError(400,'URL too long')
  return u
}
export function allowedOrigins(raw = '') {
  const origins = new Set()
  for (const value of raw.split(',').map(s=>s.trim()).filter(Boolean)) {
    const u = parseTarget(value)
    if (u.pathname !== '/' || u.search) throw new HttpError(503,'Invalid upstream configuration')
    origins.add(u.origin)
  }
  return origins
}
export function authorizeTarget(value, origins, stage = 'initial') {
  const u = parseTarget(value)
  if (!origins.has(u.origin)) throw new HttpError(403,'Upstream origin not allowed',{code:stage==='redirect'?'redirect-origin-denied':stage==='manifest'?'manifest-origin-denied':'initial-origin-denied',stage,origin:u.origin})
  return u
}
export async function resolvePublic(host, resolver = lookup) {
  const clean = host.replace(/^\[|\]$/g,'')
  const family = isIP(clean)
  const answers = family ? [{address:clean,family}] : await resolver(clean,{all:true,verbatim:true})
  if (!answers.length || answers.some(a=>!isPublicIp(a.address) || isIP(a.address)!==a.family)) throw new HttpError(403,'Non-public upstream address')
  return answers.find(a=>a.family===4) || answers[0]
}
function abortable(promise, signal) {
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(signal.reason)
    signal.addEventListener('abort',abort,{once:true})
    promise.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort))
  })
}
function requestPinned(url, address, {method, range, signal, accept}) {
  return new Promise((resolve,reject)=>{
    const transport=url.protocol==='https:'?https:http
    const host=url.hostname.replace(/^\[|\]$/g,'')
    const headers={Host:url.host,'User-Agent':'Mozilla/5.0 (compatible; CQ-TV/2.1)',Accept:accept || '*/*','Accept-Encoding':'identity',Referer:url.origin+'/'}
    if (range) headers.Range=range
    const req=transport.request(url,{method,headers,signal,agent:false,autoSelectFamily:false,family:address.family,lookup:(_host,options,cb)=>options.all?cb(null,[address]):cb(null,address.address,address.family),...(url.protocol==='https:'&&!isIP(host)?{servername:host}:{})},resolve)
    req.once('error',reject)
    req.end()
  })
}
export async function openUpstream(value, origins, options, {resolver=lookup,request=requestPinned}={}) {
  let url=authorizeTarget(value,origins)
  for (let hop=0;hop<=4;hop++) {
    let address
    try { address=await abortable(resolvePublic(url.hostname,resolver),options.signal) }
    catch (error) {
      if (error instanceof HttpError && error.status===403) throw new HttpError(403,'Non-public upstream address',{code:'dns-address-denied',stage:hop?'redirect':'initial',origin:url.origin})
      throw error
    }
    options.signal.throwIfAborted()
    const response=await request(url,address,options)
    if ([301,302,303,307,308].includes(response.statusCode)) {
      const location=response.headers.location
      response.destroy()
      if (!location || hop===4) throw new HttpError(502,'Invalid upstream redirect')
      const next=parseTarget(new URL(location,url).href)
      options.onRedirect?.(next.origin)
      url=authorizeTarget(next.href,origins,'redirect')
      continue
    }
    if (response.headers['content-encoding'] && response.headers['content-encoding']!=='identity') {
      response.destroy(); throw new HttpError(502,'Unsupported upstream encoding')
    }
    return {response,url}
  }
  throw new HttpError(502,'Too many redirects')
}
export function deadline(res, ms=25000) {
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(new HttpError(504,'Upstream timeout')),ms)
  const close=()=>controller.abort(new Error('Client disconnected'))
  res.once('close',close)
  return {signal:controller.signal,cleanup(){clearTimeout(timer);res.removeListener('close',close)}}
}
export const baseHeaders={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'}
export function send(res,status,message,extra={}) {
  if(res.destroyed || res.writableEnded) return
  if(res.headersSent) {res.destroy();return}
  res.writeHead(status,{...baseHeaders,'Content-Type':'text/plain; charset=utf-8',...extra});res.end(message)
}
export function checkMethod(req,res) {
  if(req.method==='OPTIONS'){send(res,204,'',{Allow:'GET, HEAD, OPTIONS'});return false}
  if(!['GET','HEAD'].includes(req.method)){send(res,405,'Method not allowed',{Allow:'GET, HEAD, OPTIONS'});return false}
  return true
}
export function fail(res,error,signal) {
  const e=signal?.aborted?signal.reason:error
  send(res,e instanceof HttpError?e.status:502,e instanceof HttpError?e.message:'Upstream request failed')
}
export function limitBytes(max) {
  let size=0
  return new Transform({transform(chunk,_encoding,callback){size+=chunk.length;callback(size>max?new HttpError(502,'Upstream response too large'):null,chunk)}})
}
export async function readBounded(stream,max) {
  const chunks=[];let size=0
  try {for await(const chunk of stream){size+=chunk.length;if(size>max)throw new HttpError(502,'Upstream response too large');chunks.push(chunk)}}
  catch(error){stream.destroy();throw error}
  return Buffer.concat(chunks).toString('utf8')
}
