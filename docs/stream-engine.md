# CQ TV v2.2 Smart Stream Engine

## Scope and trust boundary

Based on the user-provided 2026-12-10 whitelist audit: 64 normalized initial origins, 6 suggested rejects, 9 historical redirect/segment dependencies, and 50 pending origin reviews. None of the audit's eight recommended approvals constitutes confirmed redistribution permission. The historical seed is advisory only. No origin is approved or rejected automatically in the runtime policy. Existing UI, player, M3U generator, `best.m3u`, private playlist API and traditional Node/Vite proxy remain unchanged. The six-source generator is not upgraded to twelve sources.

## Policy and deployment

`config/origin-policy.json` is the versioned human-reviewed policy. Both arrays start empty. A reviewer must establish ownership, redistribution permission, origin scope and CDN/redirect dependencies, then submit a reviewed Git change. Example entry (placeholder only):

```json
{"origin":"https://media.example.com","reviewedBy":"reviewer-id","reason":"Authorization and scope verified in internal record"}
```

- Default `PROXY_ORIGIN_MODE=environment`: existing `PROXY_ALLOWED_ORIGINS` remains the explicit operator allowlist; reviewed rejections in the policy remove matching origins even in environment mode.
- Optional `PROXY_ORIGIN_MODE=manifest`: only the reviewed `approved` array is effective; environment entries are not merged. An empty set returns 503. Review the required origin coverage before switching modes.
- Entries must be exact origins. Duplicate/conflicting or invalid reviews fail closed; an invalid manifest never falls back to environment values. Removing an approval takes effect with the new manifest deployment in manifest mode; in environment mode also remove the environment entry or add a reviewed rejection. Do not copy unknown candidates into either allowlist.
- Runtime caches only the validated policy per process, keyed by policy and environment. Requests still perform exact-origin checks, public IP/DNS validation, IP pinning, redirect validation and existing response limits. The redirect observer used by the audit is internal only; it cannot grant permission. The existing public proxy still requires platform rate limiting and cost controls.
- Node.js 22.x is recommended; the static JSON import uses import attributes. No additional npm dependencies.

## Audit operations

Offline candidate scan (no outbound requests):

```sh
node scripts/audit-origins.js --input best.m3u --output origin-audit.json
```

Approved-only health sampling (select explicit policy mode):

```sh
PROXY_ORIGIN_MODE=manifest node scripts/audit-origins.js --probe --limit 20
node --test tests/*.test.js
```

The input must be an operator-selected local M3U. Main and `#EXTBURL` entries are normalized and deduplicated by URL hash. Report records only origins, counts, hashes, timestamps and status, not raw signed URLs, media, or key bytes. Historical dependencies remain visible with an audit hint; they are not current proof of availability. The report lists additions/removals relative to the previous report. Counts are references to unique source URLs plus observed/historical dependencies, not channel counts. To audit fallback lists, save authorized copies locally and pass `--input`; never bulk-approve their contents.

The inspector visits approved playlists recursively (max depth 3, max 8 manifests, 25s per source), detects invalid playlists and VOD, records every discovered URI origin and redirect target, and samples one segment per media playlist. A new origin is recorded but not contacted. All requests use the production pinned transport. Keys and other resource origins are recorded, not downloaded; a sampled status is evidence of partial reachability, not verified playback, key validity, all segments or content authorization. Unknown/dynamic URI formats, excessive nesting and unsupported content may be incomplete/unhealthy. Report status: pending, sampled, unhealthy, vod, incomplete, stale-sample. No audit output is fed into playback authorization.

The previous report is an advisory cache: a transient timeout/5xx may reuse a sampled observation for the identical URL hash and effective policy for up to 24h, labeled `stale-sample`. New missing origins, revoked approvals, policy changes, invalid manifests, 4xx or VOD cannot be restored by fallback. The cache is never a runtime allowlist. Reports are written atomically, and corrupt caches start fresh. This version does not publish a filtered playlist or change the player's existing fallback selection.

The read-only GitHub Actions workflow runs tests on PRs and, after successful main playlist regeneration or manual main dispatch, audits using manifest approvals only (at most 20 approved unique URLs, serially). It restores the prior advisory report cache, uploads a seven-day artifact, and never commits policy or playlist changes or deploys. The initial empty policy means no network health probes until review. Schedule coverage is sampled, not exhaustive; manual scans can use a larger limit (max 200).

Before enabling manifest mode or production deployment, verify real authorized HLS on Vercel, Vite build, all needed origins, browser playback and WAF limits. Existing source authorization, 12-source update and any Vercel deployment remain separate tasks.
