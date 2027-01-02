# dsh-session-prewarm

DSH host plugin: after the host starts, warms the session-query "prepared" observation cache with the most recently used cold sessions (newest first), sequentially and at low priority, so clicking those sessions does not pay the cold log decode + validate + projection cost.

Config (cordis.patch.yml row `session-prewarm`):

- `startupDelayMs` (default 5000)
- `maxSessions` (default 10) — how many of the newest non-live sessions to warm
- `pauseBetweenMs` (default 300) — gap between sessions

Requires `ctx.sessionQuery` (bundled with DSH). Lease is disposed immediately after each observation so the entry stays in the LRU with refs=0.
