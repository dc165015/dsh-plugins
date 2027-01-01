/**
 * Host half of dsh-human-history.
 *
 * Serves read-only JSON routes used by the «人话历史» dialog:
 * - GET /api/human-history/groups     sessions as groups (title, createdAt, human count when cached)
 * - GET /api/human-history/messages   one session's human messages, paged newest-first
 * - GET /api/human-history/search     full-text search restricted to human prompts
 * - GET /api/human-history/locate     seq -> message id -> chat node key for click-to-locate
 * - GET /api/human-history/health     diagnostics for the plugin page / troubleshooting
 *
 * The plugin never writes session data: it reads through ctx.sessionQuery (session
 * logs) and ctx.sessionSearch (the full-text index) only.
 */
export const name = 'human-history'
export const inject = ['connection']

import { appendFileSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const DIAG_PATH = join(homedir(), '.dsh', 'human-history-diag.log')

/** Host-side breadcrumbs written straight to disk: the client's POST cannot prove that
 * the host half mounted at all, so import/apply phases are recorded here instead. */
function hostMark(phase, detail) {
  try {
    mkdirSync(dirname(DIAG_PATH), { recursive: true })
    appendFileSync(DIAG_PATH, `${new Date().toISOString()} HOST ${phase}${detail === undefined ? '' : ' ' + String(detail).slice(0, 400)}\n`, 'utf8')
  } catch {}
}

hostMark('import', `pid=${typeof process === 'object' && process && process.pid ? process.pid : '?'}`)
const DIAG_MAX_BYTES = 256 * 1024

const DEFAULT_PAGE = 100
const MAX_PAGE = 300
const MAX_TEXT = 4000
const MAX_GROUPS = 200
const SESSION_CACHE_MAX = 12
const SESSION_CACHE_TTL = 30 * 60 * 1000
const TITLE_CACHE_TTL = 2 * 60 * 1000
const SEARCH_SESSION_CAP = 8
const SEARCH_MATCH_CAP = 60

/** Build a JSON response with no-store caching. */
export function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

/** Parse the request query string defensively. */
export function queryOf(request) {
  try {
    return new URL(request.url, 'http://local').searchParams
  } catch {
    return new URLSearchParams()
  }
}

/** Clamp an integer query parameter. */
export function intParam(value, fallback, min, max) {
  if (value === null || value === undefined || value === '') return fallback
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  const i = Math.floor(n)
  if (i < min) return min
  if (i > max) return max
  return i
}

/**
 * The chat node key of a human message row.
 *
 * Conversation node keys encode `kind` with its length prefix, so an input
 * message row carries `13:input-message<messageId>` in `data-chat-node-key`.
 */
export function nodeKeyForMessage(messageId) {
  return `${'input-message'.length}:input-message${String(messageId)}`
}

/** Flatten a message content array into plain text. */
export function humanContentText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    if (block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text)
      continue
    }
    if (block.type === 'image' || block.type === 'image_url') {
      parts.push('[图片]')
      continue
    }
    if (typeof block.type === 'string') parts.push(`[${block.type}]`)
  }
  return parts.join('\n')
}

/** Whether an event is a message the human actually typed. */
export function isHumanMessageEvent(event) {
  if (!event || typeof event !== 'object') return false
  if (event.type !== 'user/message') return false
  const data = event.data
  if (!data || typeof data !== 'object') return false
  const source = data.source
  if (!source || typeof source !== 'object') return false
  if (source.kind !== 'user') return false
  if (data.role !== undefined && data.role !== 'user') return false
  if (Array.isArray(data.content) && data.content.length === 0) return false
  return true
}

/** Latest session title carried by `session/title` events. */
export function foldTitle(events) {
  let title = ''
  let source = ''
  for (const event of events) {
    if (!event || event.type !== 'session/title') continue
    const data = event.data
    if (!data || typeof data.title !== 'string') continue
    const next = data.title.trim()
    if (!next) continue
    title = next
    source = data.source && typeof data.source.kind === 'string' ? data.source.kind : ''
  }
  return { title, titleSource: source }
}

/** Extract the session's human messages in log order. */
export function extractHumanMessages(events, options = {}) {
  const maxText = Number.isFinite(options.maxText) ? options.maxText : MAX_TEXT
  const items = []
  let dropped = 0
  for (const event of events) {
    if (!isHumanMessageEvent(event)) continue
    const seq = Number(event.seq)
    if (!Number.isFinite(seq)) continue
    const text = humanContentText(event.data.content).trim()
    if (!text) {
      dropped += 1
      continue
    }
    const id = event.data.id === undefined ? '' : String(event.data.id)
    const chars = text.length
    const clipped = chars > maxText
    items.push({
      seq,
      time: Number(event.time) || 0,
      id,
      text: clipped ? text.slice(0, maxText) : text,
      chars,
      clipped,
      preview: chars > 120 ? text.slice(0, 120) : text,
      key: id ? nodeKeyForMessage(id) : '',
    })
  }
  return { items, dropped }
}

/** Pick the page of messages older than `beforeSeq` (newest-first source order). */
export function sliceMessages(items, { beforeSeq, limit }) {
  const asc = items
  let end = asc.length
  if (Number.isFinite(beforeSeq) && beforeSeq > 0) {
    end = asc.findIndex((item) => item.seq >= beforeSeq)
    if (end < 0) end = asc.length
  }
  const start = Math.max(0, end - limit)
  const page = asc.slice(start, end)
  const ordered = page.slice().reverse()
  return {
    items: ordered,
    hasMore: start > 0,
    total: asc.length,
    nextBeforeSeq: page.length ? page[0].seq : null,
  }
}

/** Keep only the messages whose seq appears in `seqs`. */
export function pickBySeq(items, seqs) {
  const wanted = new Set(seqs)
  const out = []
  for (const item of items) if (wanted.has(item.seq)) out.push(item)
  return out
}

/** Normalize a session log snapshot into an event array. */
export function eventsOf(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return []
  const candidates = [snapshot.events, snapshot.records, snapshot.log, snapshot.items]
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate
  }
  return []
}

/* Host boot marker: proves from disk whether the Host half of this plugin was mounted at all,
 * and (best effort) whether the loader graph carries an entry whose module name is ours.
 * Writes one line to %TEMP%/hh-host-boot.log and never throws. */
function hostBootMark(ctx) {
  try {
    const names = []
    try {
      const loader = typeof ctx.get === 'function' ? ctx.get('loader', false) : undefined
      const rows = loader && Array.isArray(loader.entries) ? loader.entries : loader && loader.entries && typeof loader.entries === 'object' ? Object.values(loader.entries) : []
      for (const row of rows) {
        const name = row && (row.name || (row.options && row.options.name) || row.id)
        if (typeof name === 'string' && name) names.push(name)
      }
    } catch (ignored) {}
    const line = [new Date().toISOString(), 'pid=' + process.pid, 'entries=' + names.length, 'ours=' + names.filter((n) => n.indexOf('human') !== -1).join('|')].join(' ')
    fs.appendFileSync(path.join(os.tmpdir(), 'hh-host-boot.log'), line + '\n')
  } catch (ignored) {}
}

export function apply(ctx, config = {}) {
  hostBootMark(ctx)
  hostMark('apply-start', `keys=${JSON.stringify(Object.keys(config || {}))}`)
  const pageDefault = intParam(config && config.pageSize, DEFAULT_PAGE, 10, MAX_PAGE)
  /** sessionId -> { at, items, total, title } */
  const cache = new Map()
  /** sessionId -> { at, title } */
  const titleCache = new Map()

  function service(serviceName) {
    try {
      return typeof ctx.get === 'function' ? (ctx.get(serviceName) || null) : null
    } catch {
      return null
    }
  }

  const query = () => service('sessionQuery')
  const search = () => service('sessionSearch')

  function cachePut(sessionId, value) {
    if (cache.has(sessionId)) cache.delete(sessionId)
    cache.set(sessionId, value)
    while (cache.size > SESSION_CACHE_MAX) {
      const oldest = cache.keys().next().value
      cache.delete(oldest)
    }
  }

  function cacheGet(sessionId) {
    const hit = cache.get(sessionId)
    if (!hit) return null
    if (Date.now() - hit.at > SESSION_CACHE_TTL) {
      cache.delete(sessionId)
      return null
    }
    cache.delete(sessionId)
    cache.set(sessionId, hit)
    return hit
  }

  /** Load (and cache) one session's human messages. */
  async function loadSession(sessionId) {
    const cached = cacheGet(sessionId)
    if (cached) return cached
    const sessionQuery = query()
    if (!sessionQuery) throw new Error('session-query-unavailable')
    const snapshot = await sessionQuery.readSession(sessionId)
    const events = eventsOf(snapshot)
    const extracted = extractHumanMessages(events, { maxText: MAX_TEXT })
    const { title, titleSource } = foldTitle(events)
    const header = (snapshot && snapshot.header) || {}
    const value = {
      at: Date.now(),
      sessionId,
      items: extracted.items,
      total: extracted.items.length,
      dropped: extracted.dropped,
      title,
      titleSource,
      cwd: typeof header.cwd === 'string' ? header.cwd : '',
      createdAt: Number(header.createdAt) || 0,
      parentSession: typeof header.parentSession === 'string' ? header.parentSession : '',
    }
    if (title) titleCache.set(sessionId, { at: Date.now(), title })
    cachePut(sessionId, value)
    return value
  }

  /** Bulk titles with a short-lived cache; never throws. */
  async function titlesFor(sessionIds) {
    const out = new Map()
    const missing = []
    for (const sessionId of sessionIds) {
      const cached = titleCache.get(sessionId)
      if (cached && Date.now() - cached.at < TITLE_CACHE_TTL) out.set(sessionId, cached.title)
      else missing.push(sessionId)
    }
    if (missing.length) {
      const sessionQuery = query()
      if (sessionQuery && typeof sessionQuery.readTitleSnapshots === 'function') {
        try {
          const results = await sessionQuery.readTitleSnapshots(missing)
          const list = Array.isArray(results) ? results : []
          list.forEach((entry, index) => {
            // The host may answer with the request order or with one id per entry; accept
            // both, otherwise every session falls back to "（未命名会话）".
            const sessionId = String(
              (entry && entry.sessionId) || (entry && entry.id) || missing[index] || '',
            )
            let title = ''
            if (entry && entry.status === 'fulfilled') {
              const value = entry.value
              if (typeof value === 'string') title = value
              else if (value && typeof value.title === 'string') title = value.title
              else if (Array.isArray(value) && value.length && value[value.length - 1] && typeof value[value.length - 1].title === 'string') {
                title = value[value.length - 1].title
              }
            }
            if (!title && entry && typeof entry.value === 'string') title = entry.value
            if (!title && entry && entry.value && typeof entry.value.title === 'string') title = entry.value.title
            if (!title && entry && typeof entry.title === 'string') title = entry.title
            if (!title) title = ''
            if (title) titleCache.set(sessionId, { at: Date.now(), title })
            if (sessionId) out.set(sessionId, title)
          })
        } catch {
          for (const sessionId of missing) out.set(sessionId, '')
        }
      }
    }
    return out
  }

  async function groupsHandler(request) {
    const params = queryOf(request)
    const limit = intParam(params.get('limit'), 40, 1, MAX_GROUPS)
    const offset = intParam(params.get('offset'), 0, 0, 100000)
    const sessionQuery = query()
    if (!sessionQuery) return json({ ok: false, error: 'session-query-unavailable' }, 503)
    let sessions
    try {
      sessions = await sessionQuery.listSessions()
    } catch (error) {
      return json({ ok: false, error: 'list-sessions-failed', detail: String((error && error.message) || error) }, 500)
    }
    const all = Array.isArray(sessions) ? sessions.slice() : []
    all.sort((a, b) => (Number(b && b.createdAt) || 0) - (Number(a && a.createdAt) || 0))
    const slice = all.slice(offset, offset + limit)
    const ids = slice.map((entry) => String((entry && entry.id) || '')).filter(Boolean)
    const titles = await titlesFor(ids)
    const entries = slice.map((entry) => {
      const sessionId = String((entry && entry.id) || '')
      const hit = cache.get(sessionId)
      return {
        sessionId,
        title: (titles.get(sessionId) || '') || (hit && hit.title) || (typeof (entry && entry.title) === 'string' ? entry.title : '') || '',
        cwd: typeof (entry && entry.cwd) === 'string' ? entry.cwd : '',
        createdAt: Number(entry && entry.createdAt) || 0,
        parentSession: typeof (entry && entry.parentSession) === 'string' ? entry.parentSession : '',
        humanCount: hit ? hit.total : null,
        cached: Boolean(hit),
      }
    })
    const searchService = search()
    let capabilities = null
    try {
      capabilities = searchService && typeof searchService.capabilities === 'function' ? searchService.capabilities() : null
    } catch {
      capabilities = null
    }
    return json({
      ok: true,
      total: all.length,
      offset,
      limit,
      entries,
      search: capabilities
        ? { enabled: Boolean(capabilities.enabled), fields: capabilities.indexedFields || [], maxLimit: capabilities.maxLimit || 0 }
        : { enabled: false },
    })
  }

  async function messagesHandler(request) {
    const params = queryOf(request)
    const sessionId = (params.get('session') || '').trim()
    if (!sessionId) return json({ ok: false, error: 'session-required' }, 400)
    const limit = intParam(params.get('limit'), pageDefault, 10, MAX_PAGE)
    const before = Number(params.get('before'))
    const text = (params.get('q') || '').trim()
    let entry
    try {
      entry = await loadSession(sessionId)
    } catch (error) {
      const message = String((error && error.message) || error)
      if (message === 'session-query-unavailable') return json({ ok: false, error: message }, 503)
      return json({ ok: false, error: 'read-session-failed', detail: message }, 500)
    }
    let items = entry.items
    let filtered = false
    let searchError = ''
    if (text) {
      const seqs = await matchSeqsWithin(sessionId, text)
      if (seqs === null) {
        searchError = 'search-unavailable'
        const needle = text.toLowerCase()
        items = items.filter((item) => item.text.toLowerCase().includes(needle))
      } else {
        items = pickBySeq(items, seqs)
      }
      filtered = true
    }
    const page = sliceMessages(items, { beforeSeq: Number.isFinite(before) ? before : undefined, limit })
    return json({
      ok: true,
      sessionId,
      title: entry.title,
      cwd: entry.cwd,
      createdAt: entry.createdAt,
      total: page.total,
      sessionTotal: entry.total,
      filtered,
      searchError,
      hasMore: page.hasMore,
      nextBeforeSeq: page.nextBeforeSeq,
      items: page.items,
    })
  }

  /** Matched seqs of human prompts inside one session, or null when search is unavailable. */
  async function matchSeqsWithin(sessionId, text) {
    const searchService = search()
    if (!searchService || typeof searchService.searchSession !== 'function') return null
    try {
      const result = await searchService.searchSession({
        sessionId,
        query: text,
        fields: ['prompt'],
        limit: SEARCH_MATCH_CAP * 4,
      })
      const items = Array.isArray(result && result.items) ? result.items : []
      const seqs = []
      for (const item of items) {
        const seq = Number(item && item.seq)
        if (Number.isFinite(seq)) seqs.push(seq)
      }
      return seqs
    } catch {
      return null
    }
  }

  async function searchHandler(request) {
    const params = queryOf(request)
    const text = (params.get('q') || '').trim()
    if (!text) return json({ ok: false, error: 'query-required' }, 400)
    const limit = intParam(params.get('limit'), 40, 1, 200)
    const scope = (params.get('scope') || 'all') === 'session' ? 'session' : 'all'
    const sessionId = (params.get('session') || '').trim()
    const searchService = search()
    if (scope === 'session') {
      if (!sessionId) return json({ ok: false, error: 'session-required' }, 400)
      let entry = null
      try {
        entry = await loadSession(sessionId)
      } catch {
        entry = null
      }
      const seqs = await matchSeqsWithin(sessionId, text)
      if (seqs === null || !entry) {
        if (!entry) return json({ ok: false, error: 'read-session-failed' }, 500)
        const needle = text.toLowerCase()
        const items = entry.items.filter((item) => item.text.toLowerCase().includes(needle)).slice(0, limit)
        return json({
          ok: true,
          degraded: true,
          scope,
          sessionId,
          title: entry.title,
          total: items.length,
          items: items.map((item) => ({ sessionId, seq: item.seq, time: item.time, messageId: item.id, key: item.key, snippet: item.preview, text: item.text, highlights: [] })),
        })
      }
      const matched = pickBySeq(entry.items, seqs).slice(0, limit)
      return json({
        ok: true,
        degraded: false,
        scope,
        sessionId,
        title: entry.title,
        total: matched.length,
        items: matched.map((item) => ({ sessionId, seq: item.seq, time: item.time, messageId: item.id, key: item.key, snippet: item.preview, text: item.text, highlights: [] })),
      })
    }
    if (!searchService || typeof searchService.search !== 'function') return json({ ok: false, error: 'search-unavailable' }, 503)
    let hits
    try {
      const result = await searchService.search(
        { query: text, fields: ['prompt'], scope: { kind: 'global' }, limit: SEARCH_SESSION_CAP * 3 },
        { preferContentExcerpt: true },
      )
      hits = Array.isArray(result && result.items) ? result.items : []
    } catch (error) {
      return json({ ok: false, error: 'search-failed', detail: String((error && error.message) || error) }, 500)
    }
    const ordered = hits.slice(0, SEARCH_SESSION_CAP)
    const groups = []
    let total = 0
    for (const hit of ordered) {
      const sid = String((hit && hit.sessionId) || '')
      if (!sid) continue
      const seqs = await matchSeqsWithin(sid, text)
      let items = []
      if (seqs && seqs.length) {
        let entry = null
        try {
          entry = await loadSession(sid)
        } catch {
          entry = null
        }
        if (entry) {
          items = pickBySeq(entry.items, seqs).map((item) => ({
            sessionId: sid,
            seq: item.seq,
            time: item.time,
            messageId: item.id,
            key: item.key,
            snippet: item.preview,
            text: item.text,
            highlights: [],
          }))
        }
      }
      if (!items.length && hit.match) {
        items = [{
          sessionId: sid,
          seq: Number(hit.match.seq) || 0,
          time: Number(hit.match.time) || 0,
          messageId: '',
          key: '',
          snippet: String(hit.match.snippet || ''),
          text: String(hit.match.snippet || ''),
          highlights: Array.isArray(hit.match.highlights) ? hit.match.highlights : [],
        }]
      }
      items = items.slice(0, limit)
      total += items.length
      groups.push({
        sessionId: sid,
        title: String((hit && hit.title) || '') || '',
        cwd: String((hit && hit.cwd) || ''),
        createdAt: Number(hit && hit.createdAt) || 0,
        items,
      })
      if (total >= limit) break
    }
    return json({ ok: true, degraded: false, scope, query: text, total, groups })
  }

  async function locateHandler(request) {
    const params = queryOf(request)
    const sessionId = (params.get('session') || '').trim()
    const seq = Number(params.get('seq'))
    if (!sessionId) return json({ ok: false, error: 'session-required' }, 400)
    let entry
    try {
      entry = await loadSession(sessionId)
    } catch (error) {
      const message = String((error && error.message) || error)
      if (message === 'session-query-unavailable') return json({ ok: false, error: message }, 503)
      return json({ ok: false, error: 'read-session-failed', detail: message }, 500)
    }
    if (!entry.items.length) return json({ ok: true, sessionId, found: false, reason: 'no-human-messages' })
    let target = null
    if (Number.isFinite(seq)) target = entry.items.find((item) => item.seq === seq) || null
    if (!target && Number.isFinite(seq)) {
      const earlier = entry.items.filter((item) => item.seq <= seq)
      target = earlier.length ? earlier[earlier.length - 1] : null
    }
    if (!target) target = entry.items[entry.items.length - 1]
    return json({
      ok: true,
      sessionId,
      found: true,
      exact: Number.isFinite(seq) && target.seq === seq,
      seq: target.seq,
      time: target.time,
      messageId: target.id,
      key: target.key,
      preview: target.preview,
      title: entry.title,
    })
  }

  function healthHandler() {
    const sessionQuery = query()
    const searchService = search()
    let capabilities = null
    let capabilitiesError = ''
    try {
      capabilities = searchService && typeof searchService.capabilities === 'function' ? searchService.capabilities() : null
    } catch (error) {
      capabilitiesError = String((error && error.message) || error)
    }
    return json({
      ok: true,
      plugin: 'human-history',
      services: {
        sessionQuery: Boolean(sessionQuery),
        sessionSearch: Boolean(searchService),
      },
      capabilities,
      capabilitiesError,
      cache: {
        sessions: cache.size,
        titles: titleCache.size,
        keys: [...cache.keys()],
      },
      pageSize: pageDefault,
      maxText: MAX_TEXT,
    })
  }

  function guarded(handler) {
    return async (request, context) => {
      try {
        return await handler(request, context)
      } catch (error) {
        return json({ ok: false, error: 'internal-error', detail: String((error && error.message) || error) }, 500)
      }
    }
  }

  /** Client-side breadcrumbs: append one line per reported phase to ~/.dsh/human-history-diag.log. */
  async function diagHandler(request) {
    let text = ''
    try { text = await request.text() } catch { text = '' }
    try {
      mkdirSync(dirname(DIAG_PATH), { recursive: true })
      try { if (statSync(DIAG_PATH).size > DIAG_MAX_BYTES) writeFileSync(DIAG_PATH, '') } catch {}
      appendFileSync(DIAG_PATH, `${new Date().toISOString()} ${String(text).slice(0, 2000)}\n`, 'utf8')
    } catch {}
    return json({ ok: true })
  }


/** Inline watchdog: runs before any plugin bundle, so it still reports when our own
 * client bundle never executes. It records which module ids the loader accepted,
 * whether __DSH_BOOT__ carries a human-history row, and any window-level error. */
const WATCHDOG = `(()=>{const R='/api/human-history/loaded';const T='@dc165015/dsh-human-history';
const send=(phase,detail)=>{try{const b=JSON.stringify({phase,detail:String(detail).slice(0,700)});navigator.sendBeacon(R,new Blob([b],{type:'application/json'}))}catch(e){}};
const seen=[];
try{const q=window.__ModuleLoader__;if(q&&typeof q.load==='function'){const o=q.load.bind(q);q.load=(reg)=>{try{seen.push(reg&&String(reg.id))}catch(e){};return o(reg)}}else{send('WD-no-loader',typeof q)}}catch(e){send('WD-wrap-error',e&&e.message)}
window.addEventListener('error',(ev)=>send('WD-error',(ev&&ev.message)||'error'));
window.addEventListener('unhandledrejection',(ev)=>send('WD-rejection',(ev&&ev.reason&&(ev.reason.message||ev.reason))||'rejection'));
const report=()=>{let keys=[],urls=[],has=false;try{const g=window.__DSH_BOOT__;keys=g?Object.keys(g):[];const raw=JSON.stringify(g||{});has=raw.indexOf('dsh-human-history')!==-1;const bs=(g&&Array.isArray(g.batches)?g.batches:[]);urls=bs.map(b=>String(b&&b.url)).filter(u=>u.indexOf('human-history')!==-1)}catch(e){keys=['read-error:'+(e&&e.message)]}
send('WD-state',JSON.stringify({registered:seen,hasTarget:seen.indexOf(T)!==-1,bootKeys:keys,bootHasTarget:has,urls}))};
if(document.readyState==='complete')setTimeout(report,800);else window.addEventListener('load',()=>setTimeout(report,800))})()`

  ctx.effect(() => {
    const disposers = [
      ctx.connection.fetch.register({ path: '/api/human-history/diag', methods: ['POST'], requestBody: 'buffered', fetch: diagHandler }),
      ctx.connection.fetch.register({ path: '/api/human-history/loaded', methods: ['POST'], requestBody: 'buffered', fetch: diagHandler }),
      ctx.connection.fetch.register({ path: '/api/human-history/groups', methods: ['GET'], requestBody: 'buffered', fetch: guarded(groupsHandler) }),
      ctx.connection.fetch.register({ path: '/api/human-history/messages', methods: ['GET'], requestBody: 'buffered', fetch: guarded(messagesHandler) }),
      ctx.connection.fetch.register({ path: '/api/human-history/search', methods: ['GET'], requestBody: 'buffered', fetch: guarded(searchHandler) }),
      ctx.connection.fetch.register({ path: '/api/human-history/locate', methods: ['GET'], requestBody: 'buffered', fetch: guarded(locateHandler) }),
      ctx.connection.fetch.register({ path: '/api/human-history/health', methods: ['GET'], requestBody: 'buffered', fetch: guarded(healthHandler) }),
    ]
    const onIndexInject = (table) => {
      try {
        table.push({ kind: 'script', placement: 'head', text: WATCHDOG })
        hostMark('watchdog-injected', 'ok')
      } catch (error) {
        hostMark('watchdog-error', error && error.message)
      }
    }
    if (typeof ctx.on === 'function') {
      ctx.on('webserver/index-inject', onIndexInject)
      disposers.push(() => {
        try {
          if (typeof ctx.off === 'function') ctx.off('webserver/index-inject', onIndexInject)
        } catch {}
      })
    }
    return () => {
      for (const dispose of disposers) if (typeof dispose === 'function') dispose()
    }
  }, 'human-history: routes')

  ctx.effect(() => () => {
    cache.clear()
    titleCache.clear()
  }, 'human-history: cache cleanup')
  try {
    const cm = typeof ctx.get === 'function' ? ctx.get('clientModules', false) : undefined
    if (cm && typeof cm.graph === 'function') {
      const g = cm.graph()
      const rows = (g && Array.isArray(g.entries) ? g.entries : [])
        .filter((row) => row && /human-history|topic-card/.test(String(row.id)))
        .map((row) => ({ id: row.id, rev: row.rev, inject: row.inject, external: row.external, immediate: row.immediately }))
      hostMark('graph', JSON.stringify({ rev: g && g.rev, rows }).slice(0, 1500))
    } else {
      hostMark('graph', 'clientModules unavailable')
    }
  } catch (error) {
    hostMark('graph-error', error && error.message)
  }
  hostMark('apply-done', 'routes=7')
}
