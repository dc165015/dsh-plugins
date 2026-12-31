/**
 * Client half of dsh-human-history.
 *
 * Adds a «人话历史» entry to the sidebar footer and a full-screen dialog that lists
 * the human's own messages grouped by session title, searches them through the Host
 * full-text index, and locates one back into the chat view.
 */
window.__ModuleLoader__.load({
  id: '@dc165015/dsh-human-history',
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
        menuTitle: '人话历史',
        menuHint: '按会话标题分组查看你发过的全部人类发言，可搜索并可定位到原对话',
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
        menuHint: 'Every message you typed, grouped by session title; searchable and locatable in the chat',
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
/* Match the sidebar's own rows (font size, padding, hover) so the entry does not read
   as a stray button next to 人批历史. */
.hh-entry{display:flex;align-items:center;gap:6px;width:100%;min-width:0;box-sizing:border-box;padding:6px 8px;border:1px solid transparent;border-radius:var(--dsw-radius-md,8px);background:transparent;color:var(--dsw-alias-label-secondary,inherit);font-family:inherit;font-size:13px;line-height:1.2;cursor:pointer;text-align:left}
.hh-entry:hover{color:var(--dsw-alias-label-primary,inherit);background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.14))}
.hh-entry:focus-visible{outline:2px solid rgba(76,141,255,.75);outline-offset:1px}
.hh-entry-icon{flex:0 0 auto;width:16px;height:16px;display:flex;align-items:center;justify-content:center;opacity:.85;font-size:13px;line-height:1}
.hh-entry-label{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.hh-entry.hh-narrow{justify-content:center;padding:6px}
.hh-floating{position:fixed;left:16px;bottom:88px;z-index:900;width:auto;padding:6px 10px;border-radius:999px;background:var(--dsw-alias-bg-layer-2,rgba(28,31,38,.92));border:1px solid var(--dsw-alias-line,rgba(255,255,255,.12));box-shadow:0 6px 18px rgba(0,0,0,.3);pointer-events:auto;font-size:12px}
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

    function HistoryDialog(props) {
      const { t, onClose, locateAndReveal } = props
      const [mode, setMode] = React.useState('groups')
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

      const body = mode === 'search'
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

      return h('div', { className: 'hh-backdrop', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('title'), onMouseDown: onBackdrop },
        h('div', { className: 'hh-panel', onMouseDown: (event) => event.stopPropagation() },
          h('div', { className: 'hh-head' },
            h('div', { className: 'hh-head-title' },
              h('strong', null, t('title')),
              h('span', { className: 'hh-head-sub' }, mode === 'search' ? t('searchHint') : t('subtitle')),
            ),
            h('div', { className: 'hh-search' },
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
            ),
            h('button', { type: 'button', className: 'hh-close', onClick: onClose }, t('close')),
          ),
          h('div', { className: 'hh-body' }, body),
          h('div', { className: 'hh-foot' },
            h('span', null, t('footerHint')),
            h('span', { className: 'hh-spacer' }),
            mode === 'groups' && groups.status === 'ready'
              ? h('span', null, t('groupsProgress', { n: groups.items.length, total: groups.total }))
              : null,
            mode === 'groups' && groups.hasMore
              ? h('button', {
                  type: 'button',
                  className: 'hh-mini',
                  onClick: () => { setGroups((prev) => ({ ...prev, status: 'loading' })); loadGroups(groups.offset) },
                }, t('loadMoreGroups'))
              : null,
          ),
        ),
        toast ? h('div', { className: 'hh-toast' }, toast) : null,
      )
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

    /** Report one client-side phase to the host so a failed mount can be read from disk. */
    // Fallback entry point state: the floating button only shows when the sidebar row
    // never made it into the DOM.
    let floatingOn = false
    const floatingSubs = new Set()
    function setFloating(value) {
      floatingOn = value === true
      for (const fn of floatingSubs) {
        try { fn(floatingOn) } catch {}
      }
    }

    function createFloatingEntry(ctx) {
      return function FloatingEntry() {
        const [on, setOn] = React.useState(floatingOn)
        const [open, setOpen] = React.useState(false)
        React.useEffect(() => {
          floatingSubs.add(setOn)
          setOn(floatingOn)
          return () => { floatingSubs.delete(setOn) }
        }, [])
        const t = React.useMemo(() => makeTranslator(ctx), [])
        const locator = React.useMemo(() => createLocator(ctx, t), [t])
        if (!on) return null
        return h(React.Fragment, null,
          h('button', {
            type: 'button',
            className: 'hh-entry hh-floating',
            style: { position: 'fixed', left: '16px', bottom: '88px', zIndex: 900, pointerEvents: 'auto' },
            title: t('menuHint'),
            'aria-label': t('menuTitle'),
            onClick: () => setOpen(true),
          },
            h('span', { className: 'hh-entry-icon' }, '\u{1F4AC}'),
            h('span', { className: 'hh-entry-label' }, t('menuTitle')),
          ),
          open && typeof document !== 'undefined'
            ? ReactDOM.createPortal(
                h(HistoryDialog, { t, onClose: () => setOpen(false), locateAndReveal: locator }),
                document.body,
              )
            : null,
        )
      }
    }

    function report(phase, detail) {
      const entry = {
        phase,
        detail: detail === undefined ? null : String(detail).slice(0, 600),
        at: new Date().toISOString(),
      }
      // Keep an in-renderer copy: when the host route is missing the HTTP post is
      // silently dropped, which is exactly the case this diagnostic exists for.
      try { (window.__hhDiag = window.__hhDiag || []).push(entry) } catch {}
      try {
        Promise.resolve(fetch('/api/human-history/diag', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(entry) }))
          .then((res) => {
            if (res && res.ok === false) {
              try { (window.__hhDiagFailed = window.__hhDiagFailed || []).push(phase + ':' + res.status) } catch {}
            }
          })
          .catch(() => { try { (window.__hhDiagFailed = window.__hhDiagFailed || []).push(phase + ':network') } catch {} })
      } catch {}
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        report('apply-start')
        try {
          ctx.effect(() => ctx.locale.register(NS, DICT), 'human-history: locale')
          ctx.effect(() => installStyles(), 'human-history: styles')
          const spec = { name: 'sidebar.footer.action', id: 'human-history-entry', order: 30, locale: NS }
          // Sidebar entry: use slots.inject like topic-card does. Registering after the
          // sidebar has already mounted produces an item nothing renders, so the
          // inject callback (declaration time) is the only reliable window.
          let sidebarRegistered = false
          const registerSidebar = () => {
            if (sidebarRegistered) return
            try {
              const dispose = ctx.slots.register(spec, createSidebarEntry(ctx))
              sidebarRegistered = typeof dispose === 'function'
              report(sidebarRegistered ? 'slot-registered' : 'slot-register-deferred', typeof dispose)
            } catch (error) {
              report('slot-register-failed', (error && error.message) || error)
            }
          }
          ctx.slots.inject('sidebar.footer.action', () => {
            report('slot-inject-fire', null)
            registerSidebar()
          })
          // Never rely on one boot ordering: if inject never fired, try directly later.
          if (typeof setTimeout === 'function') setTimeout(() => {
            if (!sidebarRegistered) {
              report('slot-inject-never-fired', null)
              registerSidebar()
            }
          }, 3000)
          // Fallback entry point: a floating button that only appears when the sidebar
          // row is not in the DOM, so the feature stays reachable either way.
          ctx.slots.inject('shell.overlay', () => ctx.slots.register({
            name: 'shell.overlay',
            id: 'human-history-floating',
            order: 79,
            locale: NS,
          }, createFloatingEntry(ctx)))
          report('apply-done')
          if (typeof setTimeout === 'function' && typeof document !== 'undefined') {
            const check = (ms) => setTimeout(() => {
              try {
                // Exclude the floating fallback itself, otherwise it hides the sidebar
                // result from the check that is supposed to detect it.
                const found = document.querySelector('.hh-entry:not(.hh-floating)')
                report(found ? 'entry-present' : 'entry-missing', 'after=' + ms + 'ms')
                setFloating(!found)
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
