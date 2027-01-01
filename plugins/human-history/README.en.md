# dsh-human-history

A DeepSeek Harness sidebar plugin with **one** entry, «Human history», that opens a dialog with **two tabs**:

- **Human messages** — only the messages you yourself typed, grouped by session title, with full-text search and one-click locate back into the chat view.
- **Topic cards** — the `dsh-topic-card` approval records (proposer, matter, background, status pending/answered/dismissed/timed-out/aborted, selected option and note, attachment names and sizes). Read-only; refreshes every 5 s while a card is pending.

> Read-only: it reads session logs and the full-text index; it writes nothing, modifies nothing, and sends nothing out of the machine.

## What you get

- **One nav row** named «Human history» in the sidebar list (slot `sidebar.panellist`, `order: 1`), landing **under New Session and above the plugin menu**. It opens a `main` panel (not a modal), keyed `human-history`. Icon only when the sidebar is collapsed. `dsh-topic-card`'s own sidebar row is off by default (`sidebarEntry: true` restores it).
- **Dialog**: a centered panel on a full-screen backdrop.
  - Header: title, search box (debounced 320 ms, Enter searches immediately, ✕ clears), Close.
  - Body: one block per session — title, working-directory name, creation date, message count; click the block header to expand its human messages.
  - Each message: time, `seq`, character count, `Copy`, `Locate`; body clamped to six lines with a "Show all" toggle.
  - Search state: results grouped by session with yellow term highlighting.
  - Footer: read-only note, loaded-session progress, "Load more sessions".
- **Keyboard and pointer**: `Esc` or a backdrop click closes; a successful `Locate` closes the dialog and centers the row in the chat, ringed in blue for about four seconds.

## How it selects messages

Only `user/message` events whose `data.source.kind` is `user` are kept. Runtime context, time context, plan mode, skill catalogs, scheduled prompts, agent relays, and subagent receipts are excluded.

## Read-only routes

| Route | Purpose |
| --- | --- |
| `GET /api/human-history/groups?limit&offset` | Session groups (title, cwd, createdAt, known count) plus full-text capabilities |
| `GET /api/human-history/messages?session&before&limit&q` | Paged human messages of one session (`before` cursor, `q` in-session filter) |
| `GET /api/human-history/search?q&scope&session&limit` | Full-text search over human prompts (`scope=all` groups by session, `scope=session` stays inside one) |
| `GET /api/human-history/locate?session&seq` | Resolves `seq` to a message id and chat row key, with a preview for fallback matching |
| `GET /api/human-history/health` | Service availability, index capabilities, cache stats |

Every route is `GET` and answers `{ ok: true, ... }` or `{ ok: false, error: '<code>' }` with codes such as `session-required`, `read-session-failed`, `session-query-unavailable`, `search-unavailable`, `query-required`, `internal-error`.

## Limits

- The index covers the `prompt` field only; a brand-new session whose messages are not indexed yet may be missing from search results (opening the session still shows them).
- Cross-session search aggregates at most 8 sessions and 40 hits per request.
- One session's messages are parsed and cached in Host memory (12 sessions, 30 minutes); the first expansion of a very large session may take 1–3 seconds while the log is decompressed.
- Locate needs the chat row rendered; when it is not, the plugin opens the session and tells you to search inside it.

## Install

```bash
dsh plugin --profile desktop add dsh-human-history@0.2.1
```

Restart DeepSeek Harness afterwards. Remove with `dsh plugin --profile desktop remove dsh-human-history`.

## Development

```bash
node --test test/*.test.mjs   # 18 checks: pure helpers plus five routes on a fake context
node selftest.mjs             # 5 checks, no Host required
```

Host half registers read-only routes through `ctx.connection.fetch.register` and resolves services lazily via `ctx.get('sessionQuery')` / `ctx.get('sessionSearch')`, returning explicit error codes instead of failing when a service is absent. Client half registers inside `ctx.inject(['layout'])`: a `sidebar.panellist` row (`order: 1`) plus the `main` panel (`key: 'human-history'`); it falls back to a modal entry in `sidebar.footer.action` when `ctx.inject` is unavailable or registration throws and mounts the dialog with `ReactDOM.createPortal`; no build step is involved.

## Privacy

All traffic is same-origin `fetch('/api/human-history/...')`. Nothing is written to disk, no index is created, and caches live in memory only — they are cleared when the plugin unloads.
