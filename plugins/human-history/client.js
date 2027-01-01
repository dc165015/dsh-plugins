/**
 * Client half of dsh-human-history.
 *
 * Adds a «人类历史» row to the sidebar nav list (slot `sidebar.panellist`, order 1, so
 * it sits under 新会话 and above the plugin menu) plus a `main` panel that lists
 * the human's own messages grouped by session title, searches them through the Host
 * full-text index, and locates one back into the chat view.
 */
/* Boot probes write to localStorage as well as the host route: `localStorage`
 * lands in the Electron profile's LevelDB, so a missing sidebar row can be
 * diagnosed from disk without opening DevTools. */
function lsProbe(phase, detail) {
  try {
    const key = 'hh:boot'
    const prev = localStorage.getItem(key)
    const next = (prev ? prev + ' | ' : '') + Date.now() + ' ' + phase + (detail === undefined || detail === null ? '' : ' ' + String(detail))
    localStorage.setItem(key, next.length > 1500 ? next.slice(-1500) : next)
    localStorage.setItem('hh:boot:' + phase, String(detail === undefined ? '' : detail))
  } catch (error) {
    /* localStorage may be unavailable; probes must never break the plugin. */
  }
}

/* Phase reporter used by both halves of the client: localStorage survives into the
 * Electron profile's LevelDB, while `sendBeacon('/api/·')` from `dsh-app://app` cannot
 * reach the Host gateway. Storage-only keeps a single, readable trail. */
function report(phase, detail) {
  lsProbe(phase, detail)
}

/* Boot probe: proves whether this bundle file was fetched and executed at all,
 * and reports the first window error if the factory never reaches apply. */
try {
  lsProbe('sink', typeof window === 'undefined' ? 'no-window' : 'window-ok')
  const probe = (phase, detail) => {
    try {
      const body = JSON.stringify({ phase, detail: String(detail).slice(0, 400) })
      if (navigator && typeof navigator.sendBeacon === 'function') navigator.sendBeacon('/api/human-history/loaded', new Blob([body], { type: 'application/json' }))
    } catch (ignored) {}
  }
  probe('CLIENT-boot', location.href)
  window.addEventListener('error', (event) => probe('CLIENT-error', (event && event.message) || 'unknown'))
  window.addEventListener('unhandledrejection', (event) => probe('CLIENT-rejection', (event && event.reason && (event.reason.message || event.reason)) || 'unknown'))
} catch (ignored) {}

window.__ModuleLoader__.load({
  id: 'dsh-human-history',
  factory(require) {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const h = React.createElement
    const NS = 'human-history'
    const PAGE_SIZE = 100
    const SEARCH_DEBOUNCE_MS = 320
    const REQUEST_TIMEOUT_MS = 20000
    const ACTIVE_CLASS = 'hh-target-ring'

    const DICT = {
      zh: {
        menuTitle: '人类历史',
        menuHint: '你的发言 + 选题卡记录：按会话标题分组浏览、可搜索、可定位回原对话',
        tabTalk: '人话历史',
        tabCards: '人批历史',
        cardsLoading: '正在读取选题卡记录…',
        cardsEmpty: '还没有选题卡记录',
        cardsUnavailable: '选题卡插件未启用或不可用',
        cardsFailed: '读取选题卡记录失败：{code}',
        cardsRefresh: '刷新',
        cardsTotal: '共 {n} 张',
        cardsPending: '待答 {n}',
        cardsAnswered: '已答 {n}',
        cardsDismissed: '已关闭 {n}',
        cardsTimeout: '超时 {n}',
        cardsRemaining: '剩 {m} 分钟',
        cardsNoMatter: '（无题）',
        cardsSelected: '已选',
        cardsCustom: '补充',
        cardsAttachments: '附件 {n}',
        statusPending: '待答',
        statusAnswered: '已答',
        statusDismissed: '已关闭',
        statusTimeout: '超时',
        statusAborted: '已中止',
        title: '人话历史',
        subtitle: '按会话标题分组的你的发言',
        close: '关闭',
        searchPlaceholder: '搜索我说过的话…',
        searchHint: '回车搜索；索引覆盖全部会话的人类发言',
        clearSearch: '清空搜索',
        searching: '搜索中…',
        searchFailed: '搜索失败（{code}）',
        searchEmpty: '没有找到匹配的人类发言',
        searchResults: '搜索结果',
        searchTotals: '{n} 条匹配',
        degraded: '全文索引暂不可用，已改用会话内直接匹配',
        groupsEmpty: '还没读到会话',
        loadMoreGroups: '加载更多会话',
        groupsProgress: '已载入 {n} / {total} 个会话',
        expandHint: '点击展开该会话的人类发言',
        loading: '读取中…',
        loadFailed: '读取失败（{code}）',
        retry: '重试',
        collapse: '收起',
        sessionMessages: '{n} 条人类发言',
        sessionMessagesMore: '（还有更早的）',
        loadOlder: '加载更早的发言',
        locate: '定位',
        locating: '定位中…',
        copy: '复制',
        copied: '已复制',
        unnamed: '（未命名会话）',
        seqLabel: 'seq {n}',
        charsLabel: '{n} 字',
        clippedLabel: '（过长截断，完整内容请在对话中查看）',
        expandText: '展开全文',
        collapseText: '收起',
        locatePartial: '已打开会话，但没能自动滚动到该条发言；请在内搜索定位',
        locateFailed: '定位失败（{code}）',
        locateNoChat: '未能找到对话视图，已打开会话',
        footerHint: '只读取你的发言；不写入、不修改任何会话数据',
        emptySession: '这个会话里没有人类发言',
        scopeSession: '仅本会话',
        scopeAll: '全部会话',
        refresh: '刷新',
      },
      en: {
        menuTitle: 'Human history',
        menuHint: 'Your messages plus topic-card records: grouped, searchable, locatable in the chat',
        tabTalk: 'Human messages',
        tabCards: 'Topic cards',
        cardsLoading: 'Loading topic-card records…',
        cardsEmpty: 'No topic-card records yet',
        cardsUnavailable: 'Topic-card plugin is not enabled or unavailable',
        cardsFailed: 'Failed to load topic-card records: {code}',
        cardsRefresh: 'Refresh',
        cardsTotal: '{n} cards',
        cardsPending: 'pending {n}',
        cardsAnswered: 'answered {n}',
        cardsDismissed: 'dismissed {n}',
        cardsTimeout: 'timed out {n}',
        cardsRemaining: '{m} min left',
        cardsNoMatter: '(no matter)',
        cardsSelected: 'selected',
        cardsCustom: 'note',
        cardsAttachments: '{n} attachment(s)',
        statusPending: 'pending',
        statusAnswered: 'answered',
        statusDismissed: 'dismissed',
        statusTimeout: 'timed out',
        statusAborted: 'aborted',
        title: 'Human history',
        subtitle: 'Your own messages, grouped by session title',
        close: 'Close',
        searchPlaceholder: 'Search what I said…',
        searchHint: 'Enter to search; the index covers human prompts of every session',
        clearSearch: 'Clear search',
        searching: 'Searching…',
        searchFailed: 'Search failed ({code})',
        searchEmpty: 'No matching human messages',
        searchResults: 'Search results',
        searchTotals: '{n} matches',
        degraded: 'Full-text index unavailable; fell back to direct in-session matching',
        groupsEmpty: 'No sessions loaded yet',
        loadMoreGroups: 'Load more sessions',
        groupsProgress: '{n} / {total} sessions loaded',
        expandHint: 'Click to expand this session’s human messages',
        loading: 'Loading…',
        loadFailed: 'Failed to load ({code})',
        retry: 'Retry',
        collapse: 'Collapse',
        sessionMessages: '{n} human messages',
        sessionMessagesMore: '(older ones remain)',
        loadOlder: 'Load older messages',
        locate: 'Locate',
        locating: 'Locating…',
        copy: 'Copy',
        copied: 'Copied',
        unnamed: '(untitled session)',
        seqLabel: 'seq {n}',
        charsLabel: '{n} chars',
        clippedLabel: '(clipped; open the chat for the full text)',
        expandText: 'Show all',
        collapseText: 'Show less',
        locatePartial: 'Session opened, but the row could not be centered automatically; search inside to find it',
        locateFailed: 'Locate failed ({code})',
        locateNoChat: 'Chat view not found; the session was opened',
        footerHint: 'Reads your own messages only; writes and modifies nothing',
        emptySession: 'No human messages in this session',
        scopeSession: 'This session',
        scopeAll: 'All sessions',
        refresh: 'Refresh',
      },
    }

    const CSS = `
/* Same metrics as the sidebar's own rows (see topic-card's .tc-hist-entry): flat at
   rest, full-length, hover tint only. Anything else reads as a stray chip. */
.hh-entry{display:flex;align-items:center;gap:6px;width:100%;min-width:0;box-sizing:border-box;padding:6px 8px;border:1px solid transparent;border-radius:var(--dsw-radius-md,8px);background:transparent;color:var(--dsw-alias-label-secondary,inherit);font-family:inherit;font-size:13px;line-height:1.2;text-align:left;cursor:pointer}
.hh-entry:hover{color:var(--dsw-alias-label-primary,inherit);background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.14))}
.hh-entry:focus-visible{outline:2px solid rgba(76,141,255,.75);outline-offset:1px}
.hh-entry-icon{flex:0 0 auto;font-size:14px;line-height:1}
.hh-entry-label{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.hh-entry.hh-narrow{justify-content:center;padding:6px}
/* Sidebar rail glyph: the host draws the row/label, this is only the icon inside it. */
.hh-rail-icon{display:flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:0;background:transparent;color:inherit;font-size:15px;line-height:1;cursor:pointer}
/* Inline variant of the dialog frame: fills the main panel instead of overlaying. */
.hh-panel-inline{width:100%;height:100%;max-width:none;max-height:none;border-radius:0;border:0;box-shadow:none}
.hh-backdrop{position:fixed;inset:0;z-index:2147482600;background:rgba(6,8,12,.52);backdrop-filter:blur(2px);display:flex;align-items:center;justify-content:center;padding:24px}
.hh-panel{display:flex;flex-direction:column;width:min(1060px,94vw);height:min(88vh,880px);border-radius:16px;overflow:hidden;background:#1c1f26;color:#e7eaf0;box-shadow:0 26px 70px rgba(0,0,0,.55);border:1px solid rgba(255,255,255,.08);font-size:13px}
.hh-head{display:flex;align-items:center;gap:12px;padding:14px 16px;border-bottom:1px solid rgba(255,255,255,.08);flex:0 0 auto;flex-wrap:wrap}
.hh-head-title{display:flex;flex-direction:column;gap:2px;min-width:0}
.hh-head-title strong{font-size:15px;letter-spacing:.2px}
.hh-head-sub{color:#98a0ae;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:340px}
.hh-search{flex:1 1 320px;display:flex;align-items:center;gap:8px;min-width:200px;padding:0 10px;height:34px;border-radius:10px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.10)}
.hh-search:focus-within{border-color:rgba(76,141,255,.6);background:rgba(255,255,255,.09)}
.hh-search input{flex:1 1 auto;min-width:0;height:100%;border:0;background:transparent;color:inherit;font:inherit;font-size:13px;outline:none}
.hh-search input::placeholder{color:#8890a0}
.hh-iconbtn{display:flex;align-items:center;justify-content:center;width:26px;height:26px;border:0;border-radius:8px;background:transparent;color:#aab1bf;cursor:pointer;font-size:13px;line-height:1}
.hh-iconbtn:hover{background:rgba(127,127,127,.18);color:#e7eaf0}
.hh-close{padding:0 12px;height:32px;border-radius:9px;border:1px solid rgba(255,255,255,.12);background:rgba(255,255,255,.04);color:#cfd5df;cursor:pointer;font-size:12.5px}
.hh-close:hover{background:rgba(255,255,255,.10);color:#fff}
.hh-body{flex:1 1 auto;overflow:auto;padding:8px 10px 16px;scrollbar-width:thin}
.hh-body::-webkit-scrollbar{width:9px}
.hh-body::-webkit-scrollbar-thumb{background:rgba(255,255,255,.16);border-radius:9px}
.hh-status{padding:14px 12px;color:#98a0ae;font-size:12.5px}
.hh-status-err{color:#ff9b9b}
.hh-group{border:1px solid rgba(255,255,255,.07);border-radius:11px;margin:8px 2px;overflow:hidden;background:rgba(255,255,255,.025)}
.hh-group-head{display:flex;align-items:center;gap:9px;padding:9px 11px;cursor:pointer;user-select:none}
.hh-group-head:hover{background:rgba(255,255,255,.05)}
.hh-caret{width:14px;flex:0 0 14px;color:#98a0ae;transition:transform .12s ease}
.hh-group-title{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;font-size:13.5px}
.hh-group-meta{flex:0 0 auto;color:#8890a0;font-size:11.5px;display:flex;align-items:center;gap:8px;white-space:nowrap}
.hh-badge{padding:1px 7px;border-radius:999px;background:rgba(76,141,255,.16);color:#9dc0ff;font-size:11px}
.hh-cwd{color:#71798a;max-width:150px;overflow:hidden;text-overflow:ellipsis}
.hh-msg{border-top:1px dashed rgba(255,255,255,.07);padding:9px 12px 10px 32px}
.hh-msg:hover{background:rgba(255,255,255,.03)}
.hh-msg-top{display:flex;align-items:center;gap:9px;margin-bottom:5px}
.hh-time{color:#8890a0;font-size:11.5px;font-variant-numeric:tabular-nums}
.hh-meta{color:#6f7787;font-size:11px}
.hh-msg-actions{margin-left:auto;display:flex;gap:6px;opacity:0;transition:opacity .1s}
.hh-msg:hover .hh-msg-actions,.hh-msg:focus-within .hh-msg-actions{opacity:1}
.hh-mini{padding:2px 8px;border-radius:7px;border:1px solid rgba(255,255,255,.12);background:rgba(255,255,255,.05);color:#b9c0cd;font-size:11.5px;cursor:pointer;white-space:nowrap}
.hh-mini:hover{background:rgba(76,141,255,.22);border-color:rgba(76,141,255,.5);color:#e8f0ff}
.hh-tabs{flex:0 0 auto;display:flex;align-items:center;gap:6px;padding:8px 12px 0;flex-wrap:wrap}
.hh-tab{appearance:none;border:1px solid transparent;background:transparent;color:#8890a0;font-family:inherit;font-size:12.5px;padding:7px 12px;border-radius:8px;cursor:pointer}
.hh-tab:hover{color:#e6e9ef;background:rgba(255,255,255,.04)}
.hh-tab.is-active{color:#fff;background:rgba(76,141,255,.16);border-color:rgba(76,141,255,.55)}
.hh-cards{display:flex;flex-direction:column;gap:8px}
.hh-card-counts{display:flex;gap:10px;flex-wrap:wrap;font-size:11.5px;color:#8890a0;padding:2px 0 6px}
.hh-card{display:flex;flex-direction:column;gap:4px;padding:8px 10px;border:1px solid rgba(255,255,255,.08);border-radius:10px;background:rgba(255,255,255,.02)}
.hh-card-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:11.5px;color:#8890a0}
.hh-card-dot{width:7px;height:7px;border-radius:50%;background:#8890a0}
.hh-card-dot.is-answered{background:#3ddc84}
.hh-card-dot.is-dismissed{background:#e0b252}
.hh-card-dot.is-timeout{background:#ff6b6b}
.hh-card-dot.is-aborted{background:#9aa0ae}
.hh-card-matter{font-size:13px;color:#e6e9ef;font-weight:600;line-height:1.5}
.hh-card-bg{font-size:11.5px;color:#9aa0ae;line-height:1.55;white-space:pre-wrap;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.hh-card-meta{font-size:11.5px;color:#c7ccd6}
.hh-card-attach{font-size:11px;color:#8890a0}
.hh-mini[disabled]{opacity:.5;cursor:default}
.hh-text{white-space:pre-wrap;word-break:break-word;line-height:1.55;color:#dbe0e9;font-size:13px}
.hh-text-clamped{max-height:132px;overflow:hidden;mask-image:linear-gradient(180deg,#000 62%,transparent 100%)}
.hh-textbtn{margin-top:3px;padding:0;border:0;background:transparent;color:#89a7d4;font-size:11.5px;cursor:pointer}
.hh-textbtn:hover{color:#b6cdff;text-decoration:underline}
.hh-hl{background:rgba(255,214,102,.34);color:#fff3d0;border-radius:3px;padding:0 1px}
.hh-more{display:flex;justify-content:center;padding:10px}
.hh-more button{padding:6px 14px;border-radius:9px;border:1px solid rgba(255,255,255,.12);background:rgba(255,255,255,.05);color:#c6ccd8;font-size:12px;cursor:pointer}
.hh-more button:hover{background:rgba(255,255,255,.11)}
.hh-foot{flex:0 0 auto;display:flex;align-items:center;gap:10px;padding:9px 14px;border-top:1px solid rgba(255,255,255,.08);color:#8890a0;font-size:11.5px;flex-wrap:wrap}
.hh-foot .hh-spacer{flex:1 1 auto}
.hh-toast{position:fixed;left:50%;bottom:7vh;transform:translateX(-50%);z-index:2147482700;padding:9px 16px;border-radius:10px;background:rgba(28,31,38,.96);border:1px solid rgba(255,255,255,.12);color:#e7eaf0;font-size:12.5px;box-shadow:0 12px 30px rgba(0,0,0,.4);pointer-events:none;max-width:70vw}
.hh-target-ring{outline:2px solid rgba(76,141,255,.95) !important;outline-offset:3px;border-radius:10px;transition:outline-color .3s ease}
.hh-tag{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:7px;background:rgba(255,255,255,.06);color:#a9b1bf;font-size:11px}
`

    function installStyles() {
      if (document.getElementById('human-history-styles')) return () => {}
      const style = document.createElement('style')
      style.id = 'human-history-styles'
      style.textContent = CSS
      document.head.appendChild(style)
      return () => {
        if (typeof style.remove === 'function') style.remove()
        else if (style.parentNode) style.parentNode.removeChild(style)
      }
    }

    function formatArgs(params) {
      const parts = []
      for (const key of Object.keys(params || {})) {
        const value = params[key]
        if (value === undefined || value === null || value === '') continue
        parts.push(encodeURIComponent(key) + '=' + encodeURIComponent(String(value)))
      }
      return parts.join('&')
    }

    async function getJSON(pathname, params, timeoutMs) {
      const query = formatArgs(params)
      const url = pathname + (query ? '?' + query : '')
      try {
        const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs || REQUEST_TIMEOUT_MS) })
        let payload = null
        try {
          payload = await res.json()
        } catch {
          payload = null
        }
        if (!payload) return { ok: false, error: 'HTTP ' + res.status, payload: null }
        if (!res.ok || payload.ok === false) return { ok: false, error: String(payload.error || 'HTTP ' + res.status), payload }
        return { ok: true, error: '', payload }
      } catch (error) {
        const name = error && error.name
        return { ok: false, error: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network', payload: null }
      }
    }

    function sleep(ms) {
      return new Promise((resolve) => setTimeout(resolve, ms))
    }

    function pad2(n) {
      return String(n).padStart(2, '0')
    }

    function formatTime(ms) {
      const value = Number(ms)
      if (!Number.isFinite(value) || value <= 0) return ''
      const d = new Date(value)
      return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
    }

    function formatDay(ms) {
      const value = Number(ms)
      if (!Number.isFinite(value) || value <= 0) return ''
      const d = new Date(value)
      return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
    }

    function baseName(path) {
      const text = String(path || '')
      if (!text) return ''
      const parts = text.split(/[\\/]+/).filter(Boolean)
      return parts.length ? parts[parts.length - 1] : text
    }

    function tokenize(query) {
      return String(query || '')
        .split(/\s+/)
        .map((token) => token.trim())
        .filter(Boolean)
    }

    function highlightNodes(text, query, keyPrefix) {
      const value = String(text || '')
      const tokens = tokenize(query).filter((token) => token.length > 1)
      if (!tokens.length) return [value]
      const lowerTokens = tokens.map((token) => token.toLowerCase())
      const lower = value.toLowerCase()
      const spans = []
      for (const token of lowerTokens) {
        let from = 0
        while (from <= lower.length) {
          const at = lower.indexOf(token, from)
          if (at < 0) break
          spans.push([at, at + token.length])
          from = at + token.length
          if (spans.length > 400) break
        }
      }
      if (!spans.length) return [value]
      spans.sort((a, b) => a[0] - b[0])
      const merged = []
      for (const span of spans) {
        const last = merged[merged.length - 1]
        if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1])
        else merged.push([span[0], span[1]])
      }
      const out = []
      let cursor = 0
      for (const [start, end] of merged) {
        if (start > cursor) out.push(value.slice(cursor, start))
        out.push(h('span', { className: 'hh-hl', key: `${keyPrefix}-hl-${start}` }, value.slice(start, end)))
        cursor = end
      }
      if (cursor < value.length) out.push(value.slice(cursor))
      return out
    }

    function unescapeSelector(text) {
      if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(text)
      return String(text).replace(/["\\]/g, '\\$&')
    }

    function findChatRow(key, messageId, preview) {
      const scope = document.querySelector('[data-conversation-scroll]') || document
      if (key) {
        const exact = scope.querySelector('[data-chat-node-key="' + unescapeSelector(key) + '"]')
        if (exact) return exact
      }
      const rows = Array.from(scope.querySelectorAll('[data-chat-node-key]'))
      const suffix = messageId ? 'input-message' + messageId : ''
      if (suffix) {
        for (const row of rows) {
          const value = row.getAttribute('data-chat-node-key') || ''
          if (value.endsWith(suffix)) return row
        }
      }
      const needle = String(preview || '').slice(0, 40).trim()
      if (needle) {
        for (const row of rows) {
          if ((row.textContent || '').includes(needle)) return row
        }
      }
      return null
    }

    function centerRow(row) {
      try {
        row.scrollIntoView({ block: 'center', behavior: 'auto' })
      } catch {
        try { row.scrollIntoView() } catch {}
      }
      const box = row.closest('[data-conversation-scroll]')
      if (box) {
        try {
          const rowRect = row.getBoundingClientRect()
          const boxRect = box.getBoundingClientRect()
          if (rowRect.top < boxRect.top || rowRect.bottom > boxRect.bottom) {
            const delta = rowRect.top - boxRect.top - Math.max(0, (boxRect.height - rowRect.height) / 2)
            box.scrollTop += delta
          }
        } catch {}
      }
    }

    function flashRow(row) {
      try {
        row.classList.add(ACTIVE_CLASS)
        setTimeout(() => row.classList.remove(ACTIVE_CLASS), 4200)
      } catch {}
    }

    function Icon() {
      return h('svg', { width: 17, height: 17, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('path', { d: 'M4 6h16' }),
        h('path', { d: 'M4 12h10' }),
        h('path', { d: 'M4 18h13' }),
        h('circle', { cx: 19.2, cy: 11.4, r: 2.6 }),
      )
    }

    const zhDict = DICT.zh
    const enDict = DICT.en

    function makeTranslator(ctx) {
      let lang = ''
      try {
        if (ctx && ctx.locale && typeof ctx.locale.get === 'function') lang = String(ctx.locale.get() || '')
      } catch {
        lang = ''
      }
      const dict = lang.toLowerCase().startsWith('en') ? enDict : zhDict
      return (key, params) => {
        let text = dict[key] !== undefined ? dict[key] : (zhDict[key] !== undefined ? zhDict[key] : key)
        if (params) {
          for (const name of Object.keys(params)) text = text.split('{' + name + '}').join(String(params[name]))
        }
        return text
      }
    }

    function Badge(props) {
      return h('span', { className: 'hh-badge' }, props.children)
    }

    function Status(props) {
      return h('div', { className: 'hh-status' + (props.error ? ' hh-status-err' : '') }, props.children)
    }

    function MessageRow(props) {
      const { item, query, t, onLocate, onCopy } = props
      const [expanded, setExpanded] = React.useState(false)
      const [locating, setLocating] = React.useState(false)
      const long = (item.text || '').length > 320 || (item.text || '').split('\n').length > 6
      const body = highlightNodes(item.text, query, 'm' + item.seq)
      return h('div', { className: 'hh-msg' },
        h('div', { className: 'hh-msg-top' },
          h('span', { className: 'hh-time' }, formatTime(item.time)),
          h('span', { className: 'hh-meta' }, t('seqLabel', { n: item.seq })),
          item.chars ? h('span', { className: 'hh-meta' }, t('charsLabel', { n: item.chars })) : null,
          item.clipped ? h('span', { className: 'hh-tag' }, t('clippedLabel')) : null,
          h('div', { className: 'hh-msg-actions' },
            h('button', { type: 'button', className: 'hh-mini', onClick: () => onCopy(item.text) }, t('copy')),
            h('button', {
              type: 'button',
              className: 'hh-mini',
              disabled: locating,
              onClick: async () => {
                setLocating(true)
                try { await onLocate(item.sessionId, item.seq, item.id) } finally { setLocating(false) }
              },
            }, locating ? t('locating') : t('locate')),
          ),
        ),
        long && !expanded
          ? h('div', { className: 'hh-text hh-text-clamped' }, body)
          : h('div', { className: 'hh-text' }, body),
        long
          ? h('button', { type: 'button', className: 'hh-textbtn', onClick: () => setExpanded(!expanded) }, expanded ? t('collapseText') : t('expandText'))
          : null,
      )
    }

    function GroupBlock(props) {
      const { group, t, onLocate, onCopy, loadMessages, forceOpenSeq } = props
      const key = group.sessionId
      const [open, setOpen] = React.useState(false)
      const [state, setState] = React.useState({ status: 'idle', items: [], total: 0, hasMore: false, next: null, error: '' })
      const mounted = React.useRef(true)

      React.useEffect(() => () => { mounted.current = false }, [])

      const load = React.useCallback(async (before) => {
        const out = await getJSON('/api/human-history/messages', {
          session: key,
          limit: PAGE_SIZE,
          before: before === undefined ? undefined : before,
          q: group.query || undefined,
        })
        if (!mounted.current) return
        if (!out.ok) {
          setState((prev) => ({ ...prev, status: 'error', error: out.error }))
          return
        }
        const payload = out.payload
        setState((prev) => {
          const items = before === undefined || before === null
            ? payload.items
            : prev.items.concat(payload.items)
          return {
            status: 'ready',
            items,
            total: payload.total,
            hasMore: Boolean(payload.hasMore),
            next: payload.nextBeforeSeq,
            error: '',
            degraded: Boolean(payload.searchError),
          }
        })
      }, [key, group.query])

      React.useEffect(() => {
        if (!open) return
        if (state.status === 'ready' || state.status === 'loading') return
        setState((prev) => ({ ...prev, status: 'loading' }))
        load(undefined)
      }, [open, state.status, load])

      React.useEffect(() => {
        if (forceOpenSeq === undefined || forceOpenSeq === null) return
        setOpen(true)
      }, [forceOpenSeq])

      return h('div', { className: 'hh-group' },
        h('div', {
          className: 'hh-group-head',
          role: 'button',
          tabIndex: 0,
          title: t('expandHint'),
          onClick: () => setOpen(!open),
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setOpen(!open) }
          },
        },
          h('span', { className: 'hh-caret', style: { transform: open ? 'rotate(90deg)' : 'none' } }, '▸'),
          h('span', { className: 'hh-group-title' }, group.title || t('unnamed')),
          h('span', { className: 'hh-group-meta' },
            group.cwd ? h('span', { className: 'hh-cwd', title: group.cwd }, baseName(group.cwd)) : null,
            h('span', null, formatDay(group.createdAt)),
            group.humanCount !== null && group.humanCount !== undefined
              ? h(Badge, null, t('sessionMessages', { n: group.humanCount }))
              : (open && state.status === 'ready' ? h(Badge, null, t('sessionMessages', { n: state.total })) : null),
            h('span', { style: { opacity: .7 } }, open ? t('collapse') : ''),
          ),
        ),
        open
          ? h('div', null,
              state.status === 'loading' || state.status === 'idle'
                ? h(Status, null, t('loading'))
                : null,
              state.status === 'error'
                ? h(Status, { error: true }, t('loadFailed', { code: state.error }), ' ',
                    h('button', { type: 'button', className: 'hh-textbtn', onClick: () => { setState({ status: 'idle', items: [], total: 0, hasMore: false, next: null, error: '' }) } }, t('retry'))
                  )
                : null,
              state.status === 'ready' && !state.items.length
                ? h(Status, null, t('emptySession'))
                : null,
              state.items.map((item) => h(MessageRow, {
                key: key + ':' + item.seq,
                item: { ...item, sessionId: key },
                query: group.query || '',
                t,
                onLocate,
                onCopy,
              })),
              state.status === 'ready' && state.hasMore
                ? h('div', { className: 'hh-more' },
                    h('button', {
                      type: 'button',
                      onClick: () => {
                        setState((prev) => ({ ...prev, status: 'loading' }))
                        load(state.next)
                      },
                    }, t('loadOlder'))
                  )
                : null,
            )
          : null,
      )
    }

    function statusLabel(t, status) {
      if (status === 'answered') return t('statusAnswered')
      if (status === 'dismissed') return t('statusDismissed')
      if (status === 'timeout') return t('statusTimeout')
      if (status === 'aborted') return t('statusAborted')
      return t('statusPending')
    }

    function CardRow(props) {
      const { entry, t } = props
      const status = entry.status || 'pending'
      const attachments = Array.isArray(entry.attachments) ? entry.attachments : []
      const selectedText = typeof entry.selected === 'number' ? t('cardsSelected') + ' ' + String(entry.selected + 1) : ''
      const customText = typeof entry.custom === 'string' && entry.custom ? t('cardsCustom') + ': ' + entry.custom : ''
      const remain = status === 'pending' && typeof entry.remainingMs === 'number' && entry.remainingMs > 0
        ? t('cardsRemaining', { m: Math.max(1, Math.round(entry.remainingMs / 60000)) })
        : ''
      return h('div', { className: 'hh-card' },
        h('div', { className: 'hh-card-head' },
          h('span', { className: 'hh-card-dot is-' + status }),
          h('span', null, statusLabel(t, status)),
          h('span', null, formatTime(entry.createdAt)),
          entry.proposer ? h('span', null, String(entry.proposer)) : null,
          remain ? h('span', null, remain) : null,
        ),
        h('div', { className: 'hh-card-matter' }, entry.matter || t('cardsNoMatter')),
        entry.background ? h('div', { className: 'hh-card-bg' }, String(entry.background)) : null,
        (selectedText || customText)
          ? h('div', { className: 'hh-card-meta' }, [selectedText, customText].filter(Boolean).join(' · '))
          : null,
        attachments.length
          ? h('div', { className: 'hh-card-attach' },
              t('cardsAttachments', { n: attachments.length }) + ': ' +
              attachments.map((item) => String(item.name || '') + (item.size ? ' (' + Math.round(Number(item.size) / 1024) + ' KB)' : '')).join('、'))
          : null,
      )
    }

    function CardsPanel(props) {
      const { t } = props
      const [state, setState] = React.useState({ status: 'loading', counts: null, entries: [], error: '' })
      const pending = state.counts ? Number(state.counts.pending) || 0 : 0
      const load = React.useCallback(async () => {
        const out = await getJSON('/api/topic-card/history', { limit: 200 })
        if (!out.ok) {
          const unavailable = /404|not%20found|not found/i.test(String(out.error))
          setState({ status: unavailable ? 'unavailable' : 'error', counts: null, entries: [], error: out.error })
          return
        }
        const payload = out.payload || {}
        setState({
          status: 'ready',
          counts: payload.counts || null,
          entries: Array.isArray(payload.entries) ? payload.entries : [],
          error: '',
        })
      }, [])
      React.useEffect(() => { load() }, [load])
      React.useEffect(() => {
        if (state.status !== 'ready' || pending <= 0) return undefined
        const handle = setInterval(load, 5000)
        return () => clearInterval(handle)
      }, [state.status, pending, load])
      if (state.status === 'loading') return h(Status, null, t('cardsLoading'))
      if (state.status === 'unavailable') return h(Status, { error: true }, t('cardsUnavailable'))
      if (state.status === 'error') return h(Status, { error: true }, t('cardsFailed', { code: state.error }))
      const counts = state.counts || {}
      const parts = []
      if (counts.total) parts.push(t('cardsTotal', { n: counts.total }))
      if (counts.pending) parts.push(t('cardsPending', { n: counts.pending }))
      if (counts.answered) parts.push(t('cardsAnswered', { n: counts.answered }))
      if (counts.dismissed) parts.push(t('cardsDismissed', { n: counts.dismissed }))
      if (counts.timeout) parts.push(t('cardsTimeout', { n: counts.timeout }))
      return h('div', { className: 'hh-cards' },
        h('div', { className: 'hh-card-counts' },
          h('span', null, parts.length ? parts.join(' · ') : t('cardsTotal', { n: 0 })),
          h('span', { className: 'hh-spacer' }),
          h('button', { type: 'button', className: 'hh-mini', onClick: load }, t('cardsRefresh')),
        ),
        state.entries.length
          ? state.entries.map((entry) => h(CardRow, { key: entry.id, entry, t }))
          : h(Status, null, t('cardsEmpty')),
      )
    }

    function HistoryDialog(props) {
      const { t, onClose, locateAndReveal } = props
      const [mode, setMode] = React.useState('groups')
      const [tab, setTab] = React.useState('talk')
      const [groups, setGroups] = React.useState({ status: 'loading', items: [], total: 0, offset: 0, hasMore: false, error: '' })
      const [query, setQuery] = React.useState('')
      const [search, setSearch] = React.useState({ status: 'idle', groups: [], total: 0, degraded: false, error: '', query: '' })
      const [toast, setToast] = React.useState('')
      const [copied, setCopied] = React.useState('')
      const inputRef = React.useRef(null)
      const searchSeq = React.useRef(0)

      const showToast = React.useCallback((text) => {
        setToast(text)
        setTimeout(() => setToast((current) => (current === text ? '' : current)), 2600)
      }, [])

      const copyText = React.useCallback(async (text) => {
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(text)
          else {
            const box = document.createElement('textarea')
            box.value = text
            document.body.appendChild(box)
            box.select()
            document.execCommand('copy')
            box.remove()
          }
          showToast(t('copied'))
          setCopied('1')
          setTimeout(() => setCopied(''), 1200)
        } catch {
          showToast(t('copy'))
        }
      }, [showToast, t])

      const loadGroups = React.useCallback(async (offset) => {
        const out = await getJSON('/api/human-history/groups', { limit: 40, offset })
        if (!out.ok) {
          setGroups((prev) => ({ ...prev, status: 'error', error: out.error }))
          return
        }
        const payload = out.payload
        setGroups((prev) => ({
          status: 'ready',
          items: offset ? prev.items.concat(payload.entries) : payload.entries,
          total: payload.total,
          offset: payload.offset + payload.entries.length,
          hasMore: payload.offset + payload.entries.length < payload.total,
          error: '',
          search: payload.search,
        }))
      }, [])

      React.useEffect(() => {
        loadGroups(0)
      }, [loadGroups])

      React.useEffect(() => {
        const onKey = (event) => {
          if (event.key === 'Escape') {
            event.stopPropagation()
            onClose()
          }
        }
        window.addEventListener('keydown', onKey, true)
        return () => window.removeEventListener('keydown', onKey, true)
      }, [onClose])

      React.useEffect(() => {
        const timer = setTimeout(() => { if (inputRef.current) inputRef.current.focus() }, 60)
        return () => clearTimeout(timer)
      }, [])

      const runSearch = React.useCallback(async (text) => {
        const trimmed = String(text || '').trim()
        if (!trimmed) {
          setMode('groups')
          setSearch({ status: 'idle', groups: [], total: 0, degraded: false, error: '', query: '' })
          return
        }
        const token = ++searchSeq.current
        setMode('search')
        setSearch({ status: 'loading', groups: [], total: 0, degraded: false, error: '', query: trimmed })
        const out = await getJSON('/api/human-history/search', { q: trimmed, scope: 'all', limit: 40 })
        if (token !== searchSeq.current) return
        if (!out.ok) {
          setSearch({ status: 'error', groups: [], total: 0, degraded: false, error: out.error, query: trimmed })
          return
        }
        const payload = out.payload
        setSearch({
          status: 'ready',
          groups: payload.groups || [],
          total: payload.total || 0,
          degraded: Boolean(payload.degraded),
          error: '',
          query: trimmed,
        })
      }, [])

      React.useEffect(() => {
        const trimmed = query.trim()
        if (!trimmed) {
          searchSeq.current += 1
          setMode('groups')
          setSearch({ status: 'idle', groups: [], total: 0, degraded: false, error: '', query: '' })
          return
        }
        const timer = setTimeout(() => { runSearch(trimmed) }, SEARCH_DEBOUNCE_MS)
        return () => clearTimeout(timer)
      }, [query, runSearch])

      const onLocate = React.useCallback(async (sessionId, seq, messageId) => {
        const result = await locateAndReveal(sessionId, seq, messageId)
        if (result.ok) {
          if (!result.centered) showToast(t('locatePartial'))
          if (result.centered) onClose()
        } else {
          showToast(result.error === 'no-chat' ? t('locateNoChat') : t('locateFailed', { code: result.error }))
        }
      }, [locateAndReveal, onClose, showToast, t])

      const onBackdrop = (event) => {
        if (event.target === event.currentTarget) onClose()
      }

      const searchValue = query
      const searchItems = search.status === 'ready'
        ? search.groups.map((group) => h('div', { className: 'hh-group', key: group.sessionId + ':g' },
            h('div', { className: 'hh-group-head', style: { cursor: 'default' } },
              h('span', { className: 'hh-group-title' }, group.title || t('unnamed')),
              h('span', { className: 'hh-group-meta' },
                group.cwd ? h('span', { className: 'hh-cwd', title: group.cwd }, baseName(group.cwd)) : null,
                h('span', null, formatDay(group.createdAt)),
                h(Badge, null, String(group.items.length)),
              ),
            ),
            group.items.map((item) => h(MessageRow, {
              key: group.sessionId + ':' + item.seq + ':s',
              item: { ...item, sessionId: group.sessionId },
              query: search.query,
              t,
              onLocate,
              onCopy: copyText,
            })),
          ))
        : null

      const groupsBody = groups.status === 'error'
        ? h(Status, { error: true }, t('loadFailed', { code: groups.error }))
        : groups.status === 'loading'
          ? h(Status, null, t('loading'))
          : groups.items.length
            ? groups.items.map((group) => h(GroupBlock, {
                key: group.sessionId,
                group,
                t,
                onLocate,
                onCopy: copyText,
                forceOpenSeq: undefined,
              }))
            : h(Status, null, t('groupsEmpty'))

      const talkBody = mode === 'search'
        ? (search.status === 'loading'
            ? h(Status, null, t('searching'))
            : search.status === 'error'
              ? h(Status, { error: true }, t('searchFailed', { code: search.error }))
              : search.status === 'ready' && !search.total
                ? h(Status, null, t('searchEmpty'))
                : h('div', null,
                    search.degraded ? h('div', { className: 'hh-status' }, t('degraded')) : null,
                    h('div', { className: 'hh-status' }, t('searchTotals', { n: search.total }) + ' · ' + search.query),
                    searchItems,
                  ))
        : groupsBody

      const body = tab === 'cards' ? h(CardsPanel, { t }) : talkBody

      const inline = Boolean(props && props.inline)
      const frame = h('div', { className: 'hh-panel' + (inline ? ' hh-panel-inline' : ''), 'aria-label': t('title'), onMouseDown: inline ? undefined : (event) => event.stopPropagation() },
          h('div', { className: 'hh-head' },
            h('div', { className: 'hh-head-title' },
              h('strong', null, t('title')),
              h('span', { className: 'hh-head-sub' }, mode === 'search' ? t('searchHint') : t('subtitle')),
            ),
            tab === 'talk' ? h('div', { className: 'hh-search' },
              h('span', { style: { opacity: .6 } }, '🔍'),
              h('input', {
                ref: inputRef,
                type: 'text',
                value: searchValue,
                placeholder: t('searchPlaceholder'),
                onChange: (event) => setQuery(event.target.value),
                onKeyDown: (event) => {
                  if (event.key === 'Enter') { event.preventDefault(); runSearch(event.currentTarget.value) }
                },
              }),
              searchValue ? h('button', { type: 'button', className: 'hh-iconbtn', title: t('clearSearch'), onClick: () => { setQuery(''); if (inputRef.current) inputRef.current.focus() } }, '✕') : null,
            ) : null,
            h('button', { type: 'button', className: 'hh-close', onClick: onClose }, t('close')),
          ),
          h('div', { className: 'hh-tabs', role: 'tablist' },
            h('button', {
              type: 'button',
              className: 'hh-tab' + (tab === 'talk' ? ' is-active' : ''),
              role: 'tab',
              'aria-selected': tab === 'talk',
              onClick: () => setTab('talk'),
            }, t('tabTalk')),
            h('button', {
              type: 'button',
              className: 'hh-tab' + (tab === 'cards' ? ' is-active' : ''),
              role: 'tab',
              'aria-selected': tab === 'cards',
              onClick: () => setTab('cards'),
            }, t('tabCards')),
          ),
          h('div', { className: 'hh-body' }, body),
          h('div', { className: 'hh-foot' },
            h('span', null, t('footerHint')),
            h('span', { className: 'hh-spacer' }),
            tab === 'talk' && mode === 'groups' && groups.status === 'ready'
              ? h('span', null, t('groupsProgress', { n: groups.items.length, total: groups.total }))
              : null,
            tab === 'talk' && mode === 'groups' && groups.hasMore
              ? h('button', {
                  type: 'button',
                  className: 'hh-mini',
                  onClick: () => { setGroups((prev) => ({ ...prev, status: 'loading' })); loadGroups(groups.offset) },
                }, t('loadMoreGroups'))
              : null,
          ),
        toast ? h('div', { className: 'hh-toast' }, toast) : null,
      )
      return inline
        ? frame
        : h('div', { className: 'hh-backdrop', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('title'), onMouseDown: onBackdrop }, frame)
    }

    function createLocator(ctx, t) {
      return async function locateAndReveal(sessionId, seq, messageId) {
        const out = await getJSON('/api/human-history/locate', { session: sessionId, seq })
        if (!out.ok) return { ok: false, error: out.error, centered: false }
        const payload = out.payload
        if (!payload || payload.found === false) return { ok: false, error: 'no-human-messages', centered: false }
        try {
          if (ctx.uiWorkspace && typeof ctx.uiWorkspace.openSession === 'function') ctx.uiWorkspace.openSession(sessionId)
        } catch {}
        await sleep(180)
        try {
          const binding = ctx.sessions && typeof ctx.sessions.binding === 'function' ? ctx.sessions.binding(sessionId) : null
          const target = binding && binding.session
          if (target && typeof target.loadThrough === 'function') await target.loadThrough(payload.seq)
        } catch {}
        await sleep(240)
        let row = findChatRow(payload.key, payload.messageId || messageId, payload.preview)
        if (!row) {
          await sleep(600)
          row = findChatRow(payload.key, payload.messageId || messageId, payload.preview)
        }
        if (!row) return { ok: true, centered: false, error: '' }
        centerRow(row)
        flashRow(row)
        return { ok: true, centered: true, error: '' }
      }
    }

    /** Build the sidebar entry component bound to this plugin's client context. */
    function createSidebarEntry(ctx) {
      function renderEntry(props) {
        const [open, setOpen] = React.useState(false)
        const wide = !props || props.wide !== false
        const t = React.useMemo(() => makeTranslator(ctx), [])
        const locator = React.useMemo(() => createLocator(ctx, t), [t])
        const close = React.useCallback(() => setOpen(false), [])
        const narrow = Boolean(props) && props.wide === false
        return h(React.Fragment, null,
        h('button', {
          type: 'button',
          className: 'hh-entry' + (narrow ? ' hh-narrow' : ''),
          title: t('menuHint'),
          'aria-label': t('menuTitle'),
          onClick: () => setOpen(true),
        },
          h('span', { className: 'hh-entry-icon' }, '\u{1F4AC}'),
          wide ? h('span', { className: 'hh-entry-label' }, t('menuTitle')) : null,
        ),
        open && typeof document !== 'undefined'
          ? ReactDOM.createPortal(
              h(HistoryDialog, { t, onClose: close, locateAndReveal: locator }),
              document.body,
            )
          : null,
        )
      }

      /** A render failure inside the sidebar slot is swallowed upstream, so report it explicitly. */
      return function SidebarEntry(props) {
        try {
          return renderEntry(props)
        } catch (error) {
          report('entry-throw', (error && error.stack) || error)
          return h('button', {
            type: 'button',
            className: 'hh-entry',
            title: '人话历史（渲染失败，详见 ~/.dsh/human-history-diag.log）',
          }, h('span', { className: 'hh-entry-icon' }, '📄'))
        }
      }
    }


    /** The panel's mount id: doubles as the `main` slot key and the sidebar row id. */
    const PANEL_ID = 'human-history'

    /** `main` slot component: the dialog body rendered inline instead of as a modal. */
    function createPanelComponent(ctx) {
      return function HumanHistoryPanel(props) {
        const t = props && props.t ? props.t : makeTranslator(ctx)
        const close = props && typeof props.closePanel === 'function' ? props.closePanel : () => {}
        const locator = React.useMemo(() => createLocator(ctx, t), [t])
        return h(HistoryDialog, { t, onClose: close, locateAndReveal: locator, inline: true })
      }
    }

    /** Sidebar rail glyph: the host draws the row and label, this is the icon it wraps. */
    function createIconComponent() {
      return function HumanHistoryIcon(props) {
        const open = () => {
          if (props && typeof props.openPanel === 'function') props.openPanel()
        }
        return h('button', {
          type: 'button',
          className: 'hh-rail-icon',
          title: '人类历史',
          'aria-label': '人类历史',
          onClick: open,
        }, h('span', { 'aria-hidden': 'true' }, '\u{1F4AC}'))
      }
    }

    /** Report one client-side phase to the host so a failed mount can be read from disk. */
    return {
      inject: ['slots'],
      apply(ctx) {
        report('apply-start')
        lsProbe('apply-start', null)
        try {
          if (ctx.locale && typeof ctx.locale.register === 'function') ctx.effect(() => ctx.locale.register(NS, DICT), 'human-history: locale');
          ctx.effect(() => installStyles(), 'human-history: styles')
          // `sidebar.panellist` is the list slot every visible nav row uses (插件/插件市场/
          // 群聊/…). A row here with a small order lands right under 新会话 — i.e. above
          // the plugin menu — and it is a plain list scope, not a HOC children table, so
          // registration actually sticks. Footer stays as the fallback (modal dialog).
          const FOOTER_SPEC = { name: 'sidebar.footer.action', id: 'human-history-entry', order: 30, locale: NS }
          let registeredIn = ''
          const registerFooterFallback = () => {
            try {
              const dispose = ctx.slots.register(FOOTER_SPEC, createSidebarEntry(ctx))
              if (typeof dispose === 'function') {
                registeredIn = 'sidebar.footer.action'
                report('slot-registered', registeredIn)
                return true
              }
              report('slot-register-deferred', 'sidebar.footer.action: ' + typeof dispose)
            } catch (error) {
              report('slot-register-failed', 'sidebar.footer.action: ' + ((error && error.message) || error))
            }
            return false
          }
          const registerPanelEntry = () => {
            if (typeof ctx.inject !== 'function') {
              report('no-ctx-inject', null)
              return false
            }
            ctx.inject(['layout'], (pageCtx) => {
              try {
                pageCtx.slots.inject('main', () => pageCtx.slots.register({
                  name: 'main',
                  key: PANEL_ID,
                  locale: NS,
                  inject: () => ({ t: pageCtx.locale.bind(NS) }),
                }, createPanelComponent(ctx)))
                pageCtx.slots.inject('sidebar.panellist', () => pageCtx.slots.register({
                  name: 'sidebar.panellist',
                  id: PANEL_ID,
                  order: 1,
                  label: () => pageCtx.locale.bind(NS)('menuTitle'),
                  locale: NS,
                  inject: () => ({ openPanel: () => { if (pageCtx.layout) pageCtx.layout.selectPanel(PANEL_ID) } }),
                }, createIconComponent()))
                registeredIn = 'sidebar.panellist'
                report('slot-registered', registeredIn)
              } catch (error) {
                report('panel-register-failed', (error && error.message) || error)
              }
            })
            return true
          }
          if (!registerPanelEntry()) registerFooterFallback()
          // Never rely on one boot ordering: if the panellist row never landed, fall back.
          if (typeof setTimeout === 'function') setTimeout(() => {
            if (!registeredIn) {
              report('panellist-never-registered', null)
              registerFooterFallback()
            }
          }, 3000)
          report('apply-done')
          lsProbe('apply-done', registeredIn || 'none')
          if (typeof setTimeout === 'function' && typeof document !== 'undefined') {
            const check = (ms) => setTimeout(() => {
              try {
                const found = document.querySelector('.hh-rail-icon') || document.querySelector('.hh-entry')
                report(found ? 'entry-present' : 'entry-missing', 'after=' + ms + 'ms')
              } catch (error) {
                report('entry-check-failed', (error && error.message) || error)
              }
            }, ms)
            check(2000)
            check(6000)
            check(12000)
            check(30000)
          }
        } catch (error) {
          report('apply-throw', (error && error.stack) || error)
          throw error
        }
      },
    }
  },
})
