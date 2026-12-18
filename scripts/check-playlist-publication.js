import { appendFileSync, readFileSync } from 'node:fs'
import { getOriginPolicy } from '../server/origin-policy.js'
import { inspectPublication } from '../server/playlist-publication.js'

const policy = getOriginPolicy({ PROXY_ORIGIN_MODE: 'manifest' })
const result = inspectPublication(readFileSync(new URL('../best.m3u', import.meta.url), 'utf8'), policy)
const missing = result.missing.join(', ') || 'none'
const summary = `## Playlist publication check\n\n- Entries: ${result.channels}\n- Missing CCTV-1–17: ${missing}\n- Identity/origin gate: ${result.errors.length ? 'FAILED' : 'passed'}\n`
console.log(summary)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary)
if (result.missing.length) console.warn(`::warning::Missing numbered CCTV channels: ${missing}`)
for (const error of result.errors) console.error(`::error::${error}`)
if (result.errors.length) process.exitCode = 1
