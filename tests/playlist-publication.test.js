import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { getOriginPolicy } from '../server/origin-policy.js'
import { inspectPublication } from '../server/playlist-publication.js'

const media = 'https://media.example.com'
const second = 'https://second.example.com'
const policy = { origins: new Set([media, second]), rejected: new Set([second]) }
const fixture = (name, url, backup) =>
  `#EXTM3U\n#EXTINF:-1,${name}\n${url}\n${backup ? `#EXTBURL:${backup}\n` : ''}`

test('missing CCTV-1 is reported without failing a safe partial playlist', () => {
  const result = inspectPublication(fixture('CCTV5+', media + '/cctv5p.m3u8'), policy)
  assert.deepEqual(result.errors, [])
  assert.equal(result.missing.length, 17)
  assert.ok(result.missing.includes('CCTV-1'))
  assert.ok(!inspectPublication(fixture('CCTV1', media + '/cctv1.m3u8'), policy).missing.includes('CCTV-1'))
})
test('mismatched primary and mismatched backup both block publication', () => {
  const result = inspectPublication(fixture('CCTV1', media + '/cctv12.m3u8', media + '/cctv2.m3u8'), policy)
  assert.deepEqual(result.errors, [
    'channel #1 primary: identity mismatch for CCTV-1',
    'channel #1 backup #1: identity mismatch for CCTV-1',
  ])
})
test('all channels must have approved primary and backup origins', () => {
  const result = inspectPublication(fixture('Other', 'https://unknown.example.com/live', second + '/live'), policy)
  assert.equal(result.errors.length, 2)
  assert.ok(result.errors.every(error => error.includes('origin not allowed')))
  assert.ok(!JSON.stringify(result).includes('example.com'))
})
test('empty playlist and missing primary block publication', () => {
  assert.equal(inspectPublication('#EXTM3U', policy).errors.length, 1)
  assert.equal(inspectPublication(fixture('Other', ''), policy).errors.length, 1)
})
test('committed playlist satisfies the same gate used before publishing', () => {
  const text = readFileSync(new URL('../best.m3u', import.meta.url), 'utf8')
  const result = inspectPublication(text, getOriginPolicy({ PROXY_ORIGIN_MODE: 'manifest' }))
  assert.deepEqual(result.errors, [])
})
