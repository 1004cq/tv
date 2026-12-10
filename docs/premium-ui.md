# CQ TV Premium UI

Visual refresh of the existing Vue frontend. No API, stream proxy, source generator, player component, dependency, Vercel configuration or security-policy changes.

- Mobile: immersive 16:9 player, visual channel tiles, bottom navigation, safe-area padding; desktop: navigation rail and player/catalog split. Keyboard focus, reduced motion and empty/loading/error views.
- Navigation: Watch, Channels, Favorites, History are functional views; the Player component stays mounted during navigation. Channel selection preserves the original URL/backups/key contract. Native video controls remain unchanged.
- Local library: device-only localStorage, favorites up to 200, history up to 50. History records the native video playing event (not manifest readiness), and never stores stream URLs or signatures. Missing channels stay saved but are not shown until present in the current playlist. Clearing history does not remove favorites. If storage is inaccessible, use in-memory state.
- Optional sticky player on tall mobile portrait screens; off by default. Existing 120-channel cap and source order unchanged.
- Test: node --test tests/*.test.js. Existing GitHub Actions executes these tests. Vercel Git preview builds automatically if configured. Preview playback requires previously approved upstream origins; the current empty manifest policy intentionally rejects proxy calls. Browser/device validation is still required.
