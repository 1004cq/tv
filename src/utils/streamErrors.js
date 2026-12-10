export function streamHttpFailure(code, status) {
  if (code==='redirect-origin-denied' || code==='manifest-origin-denied') return '直播源的跳转或分片地址尚未审核'
  if (code==='initial-origin-denied' || code==='dns-address-denied') return '直播源未通过安全审核'
  if (code==='invalid-manifest') return '直播源返回无效播放列表'
  if (status===401 || status===403) return '直播源拒绝访问'
  if (status===404 || status===410) return '直播源已失效或暂不可用'
  return ''
}
// Only a terminal HTTP rejection or a known invalid manifest should skip retry.
// Transient 5xx, timeouts and network interruptions retain the existing retry budget.
export function shouldSkipRetry(code,status) {
  return Boolean(streamHttpFailure(code,status))
}
