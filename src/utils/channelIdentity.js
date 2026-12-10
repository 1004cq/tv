// Conservative identity check for CCTV numeric channels. A matching path is
// metadata evidence only, not a guarantee of the actual video or authorization.
export function cctvIdentity(name) {
  const value=String(name||'').trim().normalize('NFKC').toLowerCase().replace(/^(?:中央电视台|央视|中央)(?=[\s_-]*\d)/,'cctv')
  if (/^cctv[\s_-]*[48]k(?:$|[\s（(])/.test(value)) return value.match(/[48]k/)[0]
  const match=value.match(/^cctv[\s_-]*0*(1[0-7]|[1-9])(?:(\+|plus|p)(?=$|[\s_-]|hd|fhd|uhd|sd|\.|4k))?(?=$|[\s_-]|hd|fhd|uhd|sd|4k|[^\x00-\x7f])/)
  return match?String(Number(match[1]))+(match[2]?'+':''):null
}
export function pathIdentity(url) {
  const match=String(url||'').match(/^https?:\/\/[^/?#]+(\/[^?#]*)?/i)
  if(!match)return null
  let path=match[1]||''
  try{path=decodeURIComponent(path)}catch{return null}
  const ids=new Set()
  for(const segment of path.toLowerCase().split('/')){
    const hit=segment.match(/^cctv[-_]?0*([48]k|1[0-7]|[1-9])(\+|plus|p)?(?:[-_]?(?:hd|fhd|uhd|sd|4k|1080p|720p))?(?:\.m3u8)?$/)
    if(hit)ids.add(hit[1].endsWith('k')?hit[1]:String(Number(hit[1]))+(hit[2]?'+':''))
    else if(/^cctvxw(?:hd)?(?:\.m3u8)?$/.test(segment))ids.add('13')
  }
  return ids.size===1?[...ids][0]:null
}
export function matchesChannelIdentity(name,url) {
  const expected=cctvIdentity(name)
  return !expected||pathIdentity(url)===expected
}
// #EXTBURL can legally occur before or after the primary in our generated file.
export function readChannelRecords(text){
  const rows=[];let current=null
  for(const raw of String(text).split(/\r?\n/)){
    const line=raw.trim()
    if(line.startsWith('#EXTINF:')){
      if(current)rows.push(current)
      current={header:line,name:line.slice(line.lastIndexOf(',')+1).trim(),group:line.match(/group-title="([^"]*)"/i)?.[1]?.trim()||'',url:'',backups:[]}
    }else if(current&&line.startsWith('#EXTBURL:'))current.backups.push(line.slice(9).trim())
    else if(current&&/^https?:\/\//i.test(line)&&!current.url)current.url=line
  }
  if(current)rows.push(current)
  return rows
}
export function eligibleChannelUrls(row) {
  return [...new Set([row.url,...row.backups])].filter(url=>/^https?:\/\/[^/?#]+(?:\/[^?#]*)?\.m3u8(?:[?#]|$)/i.test(url)&&matchesChannelIdentity(row.name,url))
}
