# Changelog

## 2.3.0 — 2026-12-30

- Detached native Windows patrol window launched and owned by the Host via PowerShell 5.1 + WPF/C# (`native/patrol-window.ps1`, `native/PatrolWindow.cs`): top-level unowned window, works independently of DSH (still visible/controllable when DSH is minimized), draggable, resize handles on all edges/corners with 320×140 minimum and multi-monitor work-area clamp, taskbar button when expanded, card-style strips, system dark/light theme.
- Native title bar order: pin button (always-on-top, default pinned, persisted) → title 巡查 → drag area → collapse — → close ×. Collapse saves expanded bounds and shows a top-center「巡查 ▾」tab on the current monitor (no taskbar); click restores. Close exits the helper and persists `floatingWindow=false`; the settings toggle reopens the window. Helper exits on stdin EOF/parent death; new starts stop the previous helper first.
- Host feed (`lib/feed.js`) polls enabled built-ins every 15s, merges `strips.json`, transforms to card documents and pushes snapshots to the native helper. Feed polling stops while the window is hidden.
- Preferences v2 (`{version:2, floatingWindow, pinned, collapsed, bounds}`), migrating v1 files; `GET /api/strip-hub` and `POST /api/strip-hub/preferences` now return `nativeWindow: {available, active, pinned?, collapsed?, error?}`.
- Client suppresses the in-page overlay when `nativeWindow.active` is true; non-Windows, `config.nativeWindow:false`, or helper failure falls back to the in-page draggable/resizable/collapsible overlay and shows the native error hint in settings.
- Selftest expanded to 11 cases (feed merge/transform/change polling, native controller protocol/events/persistence/stop grace, preference migration, fallback assertions).

## 2.2.0 — 2026-12-29

- Floating window resizing: all four edges and four corners are drag handles (pointer capture, min 320×140, clamped inside the viewport with an 8px margin); explicit size persists in browser localStorage (`dsh-strip-hub.float-size.v1`). Existing position and collapsed persistence unchanged.
- Card-style strips inside the floating window: each patrol strip row is rendered as a card with border, rounded corners, surface background and subtle shadow using DSH theme variables; the body scrolls when content exceeds the resized height.
- Selftest expanded to 9 cases with resize geometry (min size, edge/origin/fixed-edge anchoring, viewport bounds, rounding), size persistence validation, pointer handlers, and card-style/resize CSS assertions.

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
