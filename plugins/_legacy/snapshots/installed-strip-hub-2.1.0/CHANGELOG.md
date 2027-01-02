# Changelog

## 2.1.0 — 2026-12-29

- Move patrol strips out of the conversation hero (`conversation.hero.frame`) into a global floating window mounted on `shell.overlay`: drag by the header, collapse into a top pill, expand again, or close via the × button. The window is clamped into the viewport; position and collapsed state persist in browser localStorage.
- Add Host-persisted display preference `floatingWindow` in `%USERPROFILE%\.dsh\strip-hub\preferences.json`, exposed via `GET /api/strip-hub` (`preferences`) and `POST /api/strip-hub/preferences` (`{floatingWindow:boolean}`, 400 on invalid values). Missing/corrupt files default to visible.
- Add DSH setting row「显示巡查条小窗」in `settings.general.group.display.item`; it shares the same Host preference as the window × button and stays in sync. Window hidden means no polling.
- Remove legacy `Rev` prefix from stock patrol: default zh/en titles are「个股巡查」/「Stock patrol」, default tip state no longer starts with Rev, and configured titles beginning with `Rev` are normalized by the Host.
- Tests: 8 selftest cases (new floating preference test; updated titles/config/routes; client source assertions for window, settings, and Rev-prefix removal).

## 2.0.0 — 2026-12-29

- Merge the three standalone patrol strips into the hub: `vis-env-strip` (environment), `ind-patrol-strip` (sector) and `rev-patrol-strip` (stock patrol, browser provider id `rev-patrol`).
- New plugin config `config.builtins.<id>`: `enabled`, `order`, `title` (<= 40 chars) and per-strip data paths (`envPath`/`cmpPath`, `dataDir`, `patrolRoot`). All three default to enabled with the existing orders 5/20/40 and original data paths.
- Host serves `/api/strip-hub/data/vis-env-strip`, `/api/strip-hub/data/ind-patrol-strip` and `/api/strip-hub/data/rev-patrol-strip`; `/api/strip-hub` returns a `builtins` descriptor list so the client syncs providers from configuration instead of hardcoding them.
- Client bundles the three strip transforms/locales and polls configured built-ins; removes them automatically when disabled in config. Rendering stays in the shared hub layer.
- Existing `ctx.stripHub.register` extension API and the `strip_hub` tool (set/remove/list) remain unchanged.
- Selftest expanded to 7 cases including config validation, route registration and merged client provider sync/transform/unregister.
- The standalone `dsh-vis-env-strip`, `dsh-ind-patrol-strip` and `dsh-rev-patrol-strip` packages are superseded; install only `dsh-strip-hub@2.0.0`.
