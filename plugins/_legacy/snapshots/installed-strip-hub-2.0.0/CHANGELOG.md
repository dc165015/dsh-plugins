# Changelog

## 2.0.0 — 2026-12-29

- Merge the three standalone patrol strips into the hub: `vis-env-strip` (environment), `ind-patrol-strip` (sector) and `rev-patrol-strip` (stock patrol, browser provider id `rev-patrol`).
- New plugin config `config.builtins.<id>`: `enabled`, `order`, `title` (<= 40 chars) and per-strip data paths (`envPath`/`cmpPath`, `dataDir`, `patrolRoot`). All three default to enabled with the existing orders 5/20/40 and original data paths.
- Host serves `/api/strip-hub/data/vis-env-strip`, `/api/strip-hub/data/ind-patrol-strip` and `/api/strip-hub/data/rev-patrol-strip`; `/api/strip-hub` returns a `builtins` descriptor list so the client syncs providers from configuration instead of hardcoding them.
- Client bundles the three strip transforms/locales and polls configured built-ins; removes them automatically when disabled in config. Rendering stays in the shared hub layer.
- Existing `ctx.stripHub.register` extension API and the `strip_hub` tool (set/remove/list) remain unchanged.
- Selftest expanded to 7 cases including config validation, route registration and merged client provider sync/transform/unregister.
- The standalone `dsh-vis-env-strip`, `dsh-ind-patrol-strip` and `dsh-rev-patrol-strip` packages are superseded; install only `dsh-strip-hub@2.0.0`.
