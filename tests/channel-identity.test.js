import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {cctvIdentity,pathIdentity,matchesChannelIdentity,readChannelRecords,eligibleChannelUrls} from '../src/utils/channelIdentity.js'
import {extractSources} from '../server/stream-engine.js'
const host='https://media.example.com/'
test('CCTV-1 never accepts CCTV-12 or an opaque unrelated path',()=>{
 assert.equal(matchesChannelIdentity('CCTV1',host+'cctv12hd.m3u8'),false)
 assert.equal(matchesChannelIdentity('CCTV1',host+'sxy.m3u8'),false)
 assert.equal(matchesChannelIdentity('CCTV-1 综合',host+'cctv01hd.m3u8'),true)
 assert.equal(matchesChannelIdentity('CCTV1',host+'unknown.m3u8?channel=cctv1'),false)
})
test('CCTV news, sports plus and ultra HD remain distinct',()=>{
 assert.equal(pathIdentity(host+'cctvxw.m3u8'),'13')
 assert.equal(pathIdentity(host+'cctv5p.m3u8'),'5+')
 assert.equal(matchesChannelIdentity('CCTV5',host+'cctv5p.m3u8'),false)
 assert.equal(cctvIdentity('CCTV4K'),'4k')
 assert.equal(matchesChannelIdentity('CCTV4',host+'cctv4k.m3u8'),false)
 assert.equal(matchesChannelIdentity('CCTV8K',host+'cctv8k.m3u8'),true)
})
test('backup before and after primary, mismatch excluded, correct backup promoted',()=>{
 const rows=readChannelRecords('#EXTM3U\n#EXTINF:-1,CCTV1\n#EXTBURL:'+host+'cctv12.m3u8\n'+host+'cctv12hd.m3u8\n#EXTBURL:'+host+'cctv1hd.m3u8\n#EXTINF:-1,Other\n'+host+'opaque.m3u8\n#EXTBURL:'+host+'backup.m3u8')
 assert.equal(rows[0].backups.length,2)
 assert.deepEqual(eligibleChannelUrls(rows[0]),[host+'cctv1hd.m3u8'])
 assert.deepEqual(eligibleChannelUrls(rows[1]),[host+'opaque.m3u8',host+'backup.m3u8'])
})
test('audit extracts post-primary backups without treating them as next channel',()=>{
 assert.equal(extractSources('#EXTM3U\n#EXTINF:-1,A\n'+host+'a.m3u8\n#EXTBURL:'+host+'b.m3u8\n#EXTINF:-1,B\n'+host+'c.m3u8').length,3)
})
test('committed playlist has no unverified CCTV numeric primary or backup',()=>{
 const rows=readChannelRecords(readFileSync(new URL('../best.m3u',import.meta.url),'utf8'))
 for(const row of rows.filter(x=>cctvIdentity(x.name))){
   assert.equal(matchesChannelIdentity(row.name,row.url),true,row.name)
   for(const backup of row.backups)assert.equal(matchesChannelIdentity(row.name,backup),true,row.name)
 }
 const first=rows.find(x=>x.name==='CCTV1')
 assert.ok(first);assert.equal(pathIdentity(first.url),'1')
})
