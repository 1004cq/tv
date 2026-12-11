# CQ TV v2.4.1 — incremental source updates

## Why
Actual CI runs #52 and #53 sampled 600 URLs, produced 151/156 channels but retained only 44/47 of the old 196 identities. The old 65% and newer 50% global coverage gates prevent all repairs even when a specific channel has a healthy approved source.

## Behavior
- Include the previous playlist as a candidate catalog to recheck existing exact URLs. Apply the same public-literal, CCTV identity, normalized URL conflict and approved-origin filters. No new origins are approved. Initial URL, redirects, DNS and HLS dependency enforcement remain unchanged.
- Probe CCTV-1 through CCTV-17 first, up to 12 candidates per channel with origin/provider diversity. Next give old non-CCTV channels one probe each, reserve up to 20% of remaining capacity for new channels, then use remaining capacity for backups. Newcomers rotate by day within priority classes. The 600 probe/500 channel limits and 8 default workers remain.
- Publish fresh sampled candidates per channel, prefer healthy previously published sources within the diversity ordering, and cap backups at five. An exact previously published, approved, identity-matching URL may carry over if unprobed or if the only failure is timeout/5xx, with no known missing or denied dependency. Carried URLs are explicitly counted as unverified, not new healthy samples. Never carry a known terminal failure, VOD, malformed manifest, identity conflict, explicit denial or missing dependency. Runtime proxy still checks all requests.
- No global old-channel retention percentage: one fresh sample can allow a repair. A run with no fresh sample or no changed result preserves the old file, and discover-only or complete catalog-fetch failure never publishes. Removed old channels are those with no surviving approved eligible URL, a terminal failure, or the channel cap; this may reduce channel count. Existing approved legacy entries are prioritized over optional new non-CCTV entries.
- Source report includes publication reason, old/new/retained/removed counts, fresh and carried-unverified counts, and per-CCTV 1–17 candidate/probe/sample/backup status; no raw stream paths or signatures in report summary.
- Serialize main generation workflows (no overlapping writes). Manual mode defaults to generate, discover is still available. Existing policy, transport, Vercel config, UI and committed playlist unchanged by this PR.

## Verification limits
Mocked regression tests demonstrate safety and the old gate deadlock fix. Actual CCTV availability, rights and picture identity require production-like sampling and manual playback verification. CI reachability is not identical to Hong Kong playback. No live full generation is performed on PR CI.
