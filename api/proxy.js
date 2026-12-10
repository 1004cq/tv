import { pipeline } from 'node:stream/promises'
import { HttpError, authorizeTarget, openUpstream, deadline, baseHeaders, send, checkMethod, fail, limitBytes, readBounded } from '../server/vercel-upstream.js'

import { getOriginPolicy } from '../server/origin-policy.js'

const MAX_TEXT=1024*1024
const MAX_SEGMENT=16*1024*1024
const PREFIX='/api/proxy?url='
export function rewritePlaylist(text,base,origins) {
  function link(uri) {
    const url=authorizeTarget(new URL(uri,base).href,origins)
    return PREFIX+encodeURIComponent(url.href)
  }
  return text.split(/\r?\n/).map(line=>{
    const value=line.trim()
    if(!value)return line
    if(value.startsWith('#'))return line.replace(/URI="([^"]+)"/gi,(_,uri)=>'URI="'+link(uri)+'"')
    return link(value)
  }).join('\n')
}
export function createProxy({open=openUpstream,env=process.env}={}) {
  return async function handler(req,res) {
    if(!checkMethod(req,res))return
    const life=deadline(res)
    let upstream
    try {
      const target=new URL(req.url || '', 'http://localhost').searchParams.get('url')
      if(!target)throw new HttpError(400,'Missing URL')
      const {origins}=getOriginPolicy(env)
      if(!origins.size)throw new HttpError(503,'Proxy not configured')
      const range=req.headers.range
      if(range && (typeof range!=='string' || !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)))throw new HttpError(400,'Invalid Range')
      const result=await open(target,origins,{method:req.method,range,signal:life.signal})
      upstream=result.response
      const status=upstream.statusCode
      if(status!==200 && status!==206){upstream.destroy();return send(res,status>=400&&status<=599?status:502,'Upstream request failed')}
      const type=String(upstream.headers['content-type']||'').split(';')[0].trim().toLowerCase()
      const playlist=/mpegurl|m3u8/.test(type)||/\.m3u8$/i.test(result.url.pathname)
      const textType=playlist||type.startsWith('text/')
      const safeType=/^(video|audio)\/[a-z0-9.+-]+$/.test(type)?type:'application/octet-stream'
      const headers={...baseHeaders,'Content-Type':textType?'text/plain; charset=utf-8':safeType}
      if(req.method==='HEAD'){
        if(!textType)for(const name of ['content-range','accept-ranges','content-length'])if(upstream.headers[name])headers[name]=upstream.headers[name]
        upstream.destroy();return send(res,status,'',{...headers,'Content-Type':playlist?'application/vnd.apple.mpegurl':headers['Content-Type']})
      }
      if(textType){
        const body=await readBounded(upstream,MAX_TEXT)
        if(/^\s*#EXTM3U(?:\r?\n|$)/.test(body)){
          if(status===206)throw new HttpError(502,'Partial playlist not supported')
          const rewritten=rewritePlaylist(body,result.url,origins)
          if(Buffer.byteLength(rewritten)>MAX_TEXT*2)throw new HttpError(502,'Playlist too large')
          return send(res,200,rewritten,{'Content-Type':'application/vnd.apple.mpegurl; charset=utf-8'})
        }
        if(playlist)throw new HttpError(502,'Invalid upstream playlist')
        return send(res,status,body)
      }
      const length=Number(upstream.headers['content-length'])
      if(length>MAX_SEGMENT)throw new HttpError(502,'Upstream response too large')
      for(const name of ['content-range','accept-ranges'])if(upstream.headers[name])headers[name]=upstream.headers[name]
      res.writeHead(status,headers)
      await pipeline(upstream,limitBytes(MAX_SEGMENT),res,{signal:life.signal})
    } catch(error){upstream?.destroy();fail(res,error,life.signal)}
    finally{life.cleanup()}
  }
}
export default createProxy()
