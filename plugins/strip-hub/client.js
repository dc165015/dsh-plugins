window.__ModuleLoader__.load({
  id: 'dsh-strip-hub',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'strip-hub'
    const HUB_URL = '/api/strip-hub'
    const POLL_MS = 15000

    const ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/
    const KINDS = { chip: 1, lead: 1, group: 1 }
    const TONES = { plus: 1, minus: 1, warn: 1 }

    const DICT = {
      zh: { fail: '{title} 暂不可用' },
      en: { fail: '{title} temporarily unavailable' },
    }

    const CSS = `
.strip-hub{display:flex;flex-direction:column;gap:2px;flex:none;box-sizing:border-box;width:100%;min-width:0;padding:6px 28px 4px 20px;overflow:hidden;font-size:15px;line-height:22px;white-space:nowrap;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary)}
.strip-hub__row{display:flex;flex-wrap:wrap;align-items:center;row-gap:3px;column-gap:4px;min-width:0}
.strip-hub__state{display:inline-flex;align-items:center;flex:0 0 auto;font-size:16px;font-weight:600;color:var(--dsw-alias-label-primary)}
.strip-hub__state--warn{color:var(--dsw-alias-state-error-primary)}
.strip-hub__item{display:inline-flex;align-items:center;flex:0 0 auto;padding:2px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);text-align:left}
.strip-hub__group{display:inline-flex;align-items:center;gap:4px;padding:1px 6px 1px 0;border-right:1px solid var(--dsw-alias-border-l2);flex:0 0 auto}
.strip-hub__group-label{font-size:12px;line-height:16px;color:var(--dsw-alias-label-caption)}
.strip-hub__group-item{padding:1px 8px}
.strip-hub__group-item.strip-hub__tone-plus{font-weight:600;padding:3px 12px;font-size:16px}
.strip-hub__lead{padding:0 4px;flex:0 0 auto;max-width:280px;overflow:hidden;text-overflow:ellipsis;color:var(--dsw-alias-label-secondary)}
.strip-hub__time{padding:0 0 0 10px;flex:0 0 auto;font-size:12px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
.strip-hub__flags{padding:0 4px;flex:0 0 auto;font-size:12px;line-height:16px;color:var(--dsw-alias-label-caption)}
.strip-hub__row--warn .strip-hub__flags{color:var(--dsw-alias-state-error-primary)}
.strip-hub .strip-hub__tone-plus{color:var(--dsw-alias-state-error-primary)}
.strip-hub .strip-hub__tone-minus{color:var(--dsw-alias-state-success-primary)}
.strip-hub .strip-hub__tone-warn{color:var(--dsw-alias-state-warning-primary,var(--dsw-alias-state-error-primary))}
@media (max-width:1700px){.strip-hub .strip-hub__t3{display:none}}
@media (max-width:1280px){.strip-hub .strip-hub__t2{display:none}}
`

    // ---- provider registry (plugin services call ctx.stripHub.register) ----
    const providers = new Map()
    const listeners = new Set()

    function changed() {
      for (const fn of listeners) {
        try {
          fn()
        } catch {
          /* a broken listener must not break the registry */
        }
      }
    }

    function register(def) {
      if (!def || typeof def !== 'object') throw new Error('stripHub.register requires a definition object.')
      const id = typeof def.id === 'string' ? def.id : ''
      if (!ID_RE.test(id)) throw new Error('stripHub.register: id must match ^[a-z0-9][a-z0-9-]{0,31}$.')
      if (typeof def.load !== 'function') throw new Error('stripHub.register: load must be a function.')
      if (typeof def.transform !== 'function') throw new Error('stripHub.register: transform must be a function.')
      const entry = {
        id,
        order: Number.isFinite(def.order) ? def.order : 100,
        title: typeof def.title === 'string' && def.title.trim() ? def.title.trim() : id,
        pollMs: Number.isFinite(def.pollMs) && def.pollMs >= 1000 ? def.pollMs : POLL_MS,
        load: def.load,
        transform: def.transform,
      }
      providers.set(id, entry)
      changed()
      return () => {
        if (providers.get(id) === entry) {
          providers.delete(id)
          changed()
        }
      }
    }

    function list() {
      return [...providers.values()].map((entry) => ({ id: entry.id, order: entry.order, title: entry.title }))
    }

    const service = { register, list }

    // ---- lenient render-time document sanitizer (the Host validates strictly with lib/doc.js) ----
    function clipped(value, max) {
      if (typeof value !== 'string') return ''
      const s = value.trim()
      return s.length > max ? s.slice(0, max) : s
    }

    function sanitizeItem(raw, inGroup) {
      if (!raw || typeof raw !== 'object') return null
      const kind = KINDS[raw.kind] ? raw.kind : 'chip'
      if (kind === 'group') {
        if (inGroup) return null
        const label = clipped(raw.label, 40)
        if (!label) return null
        const kids = []
        if (Array.isArray(raw.items)) {
          for (const child of raw.items.slice(0, 6)) {
            const item = sanitizeItem(child, true)
            if (item) kids.push(item)
          }
        }
        const out = { kind: 'group', label, items: kids }
        if (raw.tier === 1 || raw.tier === 2 || raw.tier === 3) out.tier = raw.tier
        return out
      }
      const text = clipped(raw.text, 160)
      if (!text) return null
      const out = { kind, text }
      if (TONES[raw.tone]) out.tone = raw.tone
      if (raw.tier === 1 || raw.tier === 2 || raw.tier === 3) out.tier = raw.tier
      const tip = clipped(raw.tip, 200)
      if (tip) out.tip = tip
      return out
    }

    function sanitizeDoc(raw) {
      if (!raw || typeof raw !== 'object') return null
      const state = raw.state && typeof raw.state === 'object' ? raw.state : null
      const stateText = clipped(state && state.text, 60)
      if (!stateText) return null
      const doc = { state: { text: stateText }, items: [] }
      const stateTip = clipped(state.tip, 200)
      if (stateTip) doc.state.tip = stateTip
      if (state.warn === true) doc.state.warn = true
      if (Array.isArray(raw.items)) {
        for (const item of raw.items.slice(0, 24)) {
          const clean = sanitizeItem(item, false)
          if (clean) doc.items.push(clean)
        }
      }
      const time = clipped(raw.time, 40)
      if (time) doc.time = time
      const flags = clipped(raw.flags, 120)
      if (flags) doc.flags = flags
      return doc
    }

    // ---- the strip hub layer, mounted once on conversation.hero.frame ----
    function StripHub(props) {
      const t = props && typeof props.t === 'function'
        ? props.t
        : (key, vars) => {
            const row = DICT.zh[key] || key
            return vars ? row.replace(/\{(\w+)\}/g, (_, k) => (vars[k] === undefined ? '' : String(vars[k]))) : row
          }
      const [pushed, setPushed] = React.useState([])
      const [pulled, setPulled] = React.useState({})
      const [version, setVersion] = React.useState(0)

      React.useEffect(() => {
        const fn = () => setVersion((value) => value + 1)
        listeners.add(fn)
        return () => {
          listeners.delete(fn)
        }
      }, [])

      // tool-written strips live on the Host state file, served by /api/strip-hub
      React.useEffect(() => {
        let alive = true
        const load = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
          fetch(HUB_URL, { cache: 'no-store', credentials: 'same-origin' })
            .then((res) => (res.ok ? res.json() : Promise.reject(new Error('HTTP ' + res.status))))
            .then((data) => {
              if (alive && data && Array.isArray(data.strips)) setPushed(data.strips)
            })
            .catch(() => {})
        }
        load()
        const timer = setInterval(load, POLL_MS)
        const onVis = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'visible') load()
        }
        document.addEventListener('visibilitychange', onVis)
        return () => {
          alive = false
          clearInterval(timer)
          document.removeEventListener('visibilitychange', onVis)
        }
      }, [])

      // provider plugins: hub owns the polling so every strip refreshes the same way
      React.useEffect(() => {
        let alive = true
        const timers = []
        const inFlight = new Map()
        const poll = (def) => {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
          const previous = inFlight.get(def.id)
          if (previous) {
            try {
              previous.abort()
            } catch {
              /* ignore */
            }
          }
          const controller = typeof AbortController === 'function' ? new AbortController() : null
          if (controller) inFlight.set(def.id, controller)
          Promise.resolve()
            .then(() => def.load({ signal: controller ? controller.signal : undefined }))
            .then((data) => {
              const doc = sanitizeDoc(def.transform(data))
              if (!alive || providers.get(def.id) !== def) return
              setPulled((prev) => {
                if (doc) return { ...prev, [def.id]: { ok: true, doc, error: '' } }
                const old = prev[def.id] || {}
                return { ...prev, [def.id]: { ok: false, doc: old.doc || null, error: 'invalid strip document' } }
              })
            })
            .catch((error) => {
              if (!alive || providers.get(def.id) !== def) return
              setPulled((prev) => {
                const old = prev[def.id] || {}
                return {
                  ...prev,
                  [def.id]: { ok: false, doc: old.doc || null, error: String((error && error.message) || error) },
                }
              })
            })
        }
        for (const def of providers.values()) {
          poll(def)
          timers.push(setInterval(() => poll(def), def.pollMs))
        }
        const onVis = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
            for (const def of providers.values()) poll(def)
          }
        }
        document.addEventListener('visibilitychange', onVis)
        return () => {
          alive = false
          for (const timer of timers) clearInterval(timer)
          for (const controller of inFlight.values()) {
            try {
              controller.abort()
            } catch {
              /* ignore */
            }
          }
          document.removeEventListener('visibilitychange', onVis)
        }
      }, [version])

      const rows = []
      const seen = new Set()
      const providerList = [...providers.values()].sort((a, b) => (a.order - b.order) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      for (const def of providerList) {
        seen.add(def.id)
        const state = pulled[def.id]
        const doc = state && state.doc ? state.doc : null
        let stateText = '…'
        let stateTip = ''
        let warn = false
        if (state) {
          if (state.ok && doc) {
            stateText = doc.state.text
            stateTip = doc.state.tip || ''
            warn = doc.state.warn === true
          } else {
            stateText = t('fail', { title: def.title || def.id })
            stateTip = state.error || ''
            warn = true
          }
        }
        rows.push({
          id: def.id,
          order: def.order,
          stateText,
          stateTip,
          warn,
          items: doc ? doc.items : [],
          time: doc ? doc.time : '',
          flags: doc ? doc.flags : '',
        })
      }
      for (const entry of pushed) {
        if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string' || seen.has(entry.id)) continue
        const doc = sanitizeDoc(entry.doc)
        const title = typeof entry.title === 'string' && entry.title ? entry.title : entry.id
        rows.push({
          id: entry.id,
          order: Number.isFinite(entry.order) ? entry.order : 100,
          stateText: doc ? doc.state.text : t('fail', { title }),
          stateTip: doc ? (doc.state.tip || '') : 'invalid strip document',
          warn: doc ? doc.state.warn === true : true,
          items: doc ? doc.items : [],
          time: doc ? doc.time : '',
          flags: doc ? doc.flags : '',
        })
      }
      rows.sort((a, b) => (a.order - b.order) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

      const tierClass = (item) => (item.tier ? ' strip-hub__t' + item.tier : '')
      const toneClass = (item) => (item.tone ? ' strip-hub__tone-' + item.tone : '')
      const renderItem = (item, key) => {
        if (item.kind === 'group') {
          const kids = item.items.map((child, index) =>
            h(
              'span',
              {
                key: 'g' + index,
                className: 'strip-hub__item strip-hub__group-item' + toneClass(child) + tierClass(child),
                title: child.tip || undefined,
              },
              child.text,
            ),
          )
          return h(
            'span',
            { key, className: 'strip-hub__group' + tierClass(item) },
            [h('span', { key: 'l', className: 'strip-hub__group-label' }, item.label), ...kids],
          )
        }
        if (item.kind === 'lead') {
          return h(
            'span',
            { key, className: 'strip-hub__lead' + toneClass(item) + tierClass(item), title: item.tip || undefined },
            item.text,
          )
        }
        return h(
          'span',
          { key, className: 'strip-hub__item' + toneClass(item) + tierClass(item), title: item.tip || undefined },
          item.text,
        )
      }

      const body = rows.map((row, index) =>
        h(
          'div',
          {
            key: 'r-' + row.id + '-' + index,
            className: 'strip-hub__row' + (row.warn ? ' strip-hub__row--warn' : ''),
            'data-strip': row.id,
            title: row.stateTip || undefined,
          },
          [
            h('span', { key: 's', className: 'strip-hub__state' + (row.warn ? ' strip-hub__state--warn' : '') }, row.stateText),
            ...row.items.map((item, i) => renderItem(item, 'i' + i)),
            row.time ? h('span', { key: 't', className: 'strip-hub__time' }, row.time) : null,
            row.flags ? h('span', { key: 'f', className: 'strip-hub__flags' }, row.flags) : null,
          ],
        ),
      )

      return h(
        React.Fragment,
        null,
        h('style', { key: 'css' }, CSS),
        body.length > 0 ? h('div', { key: 'hub', className: 'strip-hub', 'data-testid': 'strip-hub' }, body) : null,
      )
    }

    function StripHubLayer(props) {
      const children = props && props.children
      return h(React.Fragment, null, h(StripHub, { t: props && props.t }), children)
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.provide('stripHub', service)
        ctx.effect(() => ctx.locale.register(NS, DICT), 'strip-hub: dictionaries')
        ctx.slots.inject('conversation.hero.frame', () => ctx.slots.register({
          name: 'conversation.hero.frame',
          id: 'strip-hub',
          order: 60,
          locale: NS,
        }, StripHubLayer))
      },
    }
  },
})
