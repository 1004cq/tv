import { createHash, timingSafeEqual } from 'node:crypto'
import { getPrivateM3uUrl } from '../server/load-env.js'
import { HttpError, parseTarget, allowedOrigins, openUpstream, deadline, send, checkMethod, fail, readBounded } from '../server/vercel-upstream.js'

export function authorized(header,secret) {
  if(typeof secret!=='string'||secret.length<32||typeof header!=='string'||!header.startsWith('Bearer '))return false
  const hash=value=>createHash('sha256').update(value).digest()
  return timingSafeEqual(hash(header.slice(7)),hash(secret))
}
export function createPlaylist({open=openUpstream,env=process.env,getTarget=getPrivateM3uUrl}={}) {
  return async function handler(req,res){
    if(!checkMethod(req,res))return
    const life=deadline(res)
    let upstream
    try {
      const target=getTarget()
      if(!target || !env.PLAYLIST_ACCESS_TOKEN || env.PLAYLIST_ACCESS_TOKEN.length<32)throw new HttpError(404,'Private playlist not available')
      if(!authorized(req.headers.authorization,env.PLAYLIST_ACCESS_TOKEN))return send(res,401,'Unauthorized',{'WWW-Authenticate':'Bearer'})
      const origins=allowedOrigins(env.PLAYLIST_ALLOWED_ORIGINS)
      origins.add(parseTarget(target).origin)
      const result=await open(target,origins,{method:req.method,signal:life.signal,accept:'application/vnd.apple.mpegurl, text/plain, */*'})
      upstream=result.response
      if(upstream.statusCode!==200)throw new HttpError(502,'Private playlist request failed')
      if(req.method==='HEAD'){upstream.destroy();return send(res,200,'',{'Content-Type':'application/vnd.apple.mpegurl; charset=utf-8'})}
      const body=await readBounded(upstream,1024*1024)
      if(!/^\s*#EXTM3U(?:\r?\n|$)/.test(body)||!body.includes('#EXTINF'))throw new HttpError(502,'Invalid private playlist')
      return send(res,200,body,{'Content-Type':'application/vnd.apple.mpegurl; charset=utf-8'})
    }catch(error){upstream?.destroy();fail(res,error,life.signal)}
    finally{life.cleanup()}
  }
}
export default createPlaylist()
