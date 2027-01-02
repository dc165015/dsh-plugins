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
      zh: {
        fail: '{title} 暂不可用',
        floatTitle: '巡查',
        dragHint: '拖动移动小窗',
        resizeHint: '拖动边缘调节小窗大小',
        collapse: '收起到顶部',
        expand: '展开巡查小窗',
        close: '关闭巡查小窗',
        saveFailed: '保存失败，请重试',
        settingTitle: '显示巡查条小窗',
        settingHint: '显示可拖动、可收起的巡查条窗口；关闭小窗后可在此重新开启。',
        settingHintNative: '巡查条已在独立桌面小窗中显示（不在页面内）。关闭该小窗后可在此重新开启。',
        settingFallbackError: '独立小窗未启动：{error}（已回退到页面内小窗）',
      },
      en: {
        fail: '{title} temporarily unavailable',
        floatTitle: 'Patrol',
        dragHint: 'Drag to move this window',
        resizeHint: 'Drag edges to resize this window',
        collapse: 'Collapse to top',
        expand: 'Expand patrol window',
        close: 'Close patrol window',
        saveFailed: 'Save failed, please retry',
        settingTitle: 'Show floating patrol window',
        settingHint: 'Show the draggable, collapsible patrol window; reopen it here after closing it.',
        settingHintNative: 'The patrol strips are shown in a separate desktop window (not over the page). Reopen it here after closing it.',
        settingFallbackError: 'Desktop window did not start: {error} (fell back to the in-page window)',
      },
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
.strip-hub__float{position:fixed;z-index:60;display:flex;flex-direction:column;box-sizing:border-box;width:min(620px,calc(100vw - 24px));border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-layer-2));box-shadow:0 6px 20px color-mix(in srgb,var(--dsw-alias-label-primary) 14%,transparent);overflow:hidden;color:var(--dsw-alias-label-secondary)}
.strip-hub__float-bar{display:flex;align-items:center;gap:4px;height:30px;padding:0 5px 0 10px;box-sizing:border-box;flex:0 0 auto;background:var(--dsw-alias-bg-layer-2);border-bottom:1px solid var(--dsw-alias-border-l2);cursor:grab;touch-action:none;user-select:none}
.strip-hub__float-bar:active{cursor:grabbing}
.strip-hub__float-title{font-size:12px;line-height:18px;font-weight:600;color:var(--dsw-alias-label-primary)}
.strip-hub__float-error{font-size:11px;line-height:16px;color:var(--dsw-alias-state-error-primary);margin-left:8px;overflow:hidden;text-overflow:ellipsis}
.strip-hub__float-spacer{flex:1 1 auto;min-width:8px}
.strip-hub__float-btn{display:inline-flex;align-items:center;justify-content:center;width:24px;height:22px;padding:0;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:16px;line-height:18px;cursor:pointer}
.strip-hub__float-btn:hover{background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary)}
.strip-hub__float-btn:focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:1px}
.strip-hub__float-btn:disabled{opacity:.5;cursor:default}
.strip-hub__float-btn--close:hover{color:var(--dsw-alias-state-error-primary)}
.strip-hub__float-body{box-sizing:border-box;flex:0 1 auto;min-height:0;max-height:min(60vh,420px);overflow:auto}
.strip-hub__float--sized .strip-hub__float-body{flex:1 1 auto;max-height:none}
.strip-hub__float .strip-hub{gap:8px;padding:8px;width:100%}
.strip-hub__float .strip-hub__row{padding:8px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-2);box-shadow:0 1px 2px color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent)}
.strip-hub__float-resize{position:absolute;z-index:2;background:transparent;touch-action:none}
.strip-hub__float-resize--n{top:0;left:12px;right:12px;height:6px;cursor:ns-resize}
.strip-hub__float-resize--s{bottom:0;left:12px;right:12px;height:6px;cursor:ns-resize}
.strip-hub__float-resize--e{top:12px;bottom:12px;right:0;width:6px;cursor:ew-resize}
.strip-hub__float-resize--w{top:12px;bottom:12px;left:0;width:6px;cursor:ew-resize}
.strip-hub__float-resize--ne{top:0;right:0;width:12px;height:12px;z-index:3;cursor:nesw-resize}
.strip-hub__float-resize--nw{top:0;left:0;width:12px;height:12px;z-index:3;cursor:nwse-resize}
.strip-hub__float-resize--se{bottom:0;right:0;width:12px;height:12px;z-index:3;cursor:nwse-resize}
.strip-hub__float-resize--sw{bottom:0;left:0;width:12px;height:12px;z-index:3;cursor:nesw-resize}
.strip-hub__float-tab{position:fixed;z-index:60;top:6px;left:50%;transform:translateX(-50%);display:inline-flex;align-items:center;gap:4px;padding:4px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:0 0 10px 10px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:18px;cursor:pointer}
.strip-hub__float-tab:hover{color:var(--dsw-alias-label-primary)}
.strip-hub__float-tab:focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:1px}
.strip-hub__settings-row{display:flex;align-items:center;justify-content:space-between;gap:24px;padding:16px 0;border-bottom:.5px solid var(--dsw-alias-border-l2)}
.strip-hub__settings-copy{min-width:0}
.strip-hub__settings-title{font-size:14px;line-height:20px;color:var(--dsw-alias-label-primary)}
.strip-hub__settings-desc{margin-top:4px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.strip-hub__settings-error{margin-top:4px;color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:18px}
.strip-hub__switch{position:relative;flex:0 0 auto;width:38px;height:22px;padding:0;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;background:var(--dsw-alias-bg-layer-2);cursor:pointer}
.strip-hub__switch-thumb{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-label-secondary);transition:transform .15s ease,background .15s ease}
.strip-hub__switch--on{background:var(--dsw-alias-label-primary)}
.strip-hub__switch--on .strip-hub__switch-thumb{transform:translateX(16px);background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-layer-2))}
.strip-hub__switch:focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:2px}
.strip-hub__switch:disabled{opacity:.5;cursor:default}
`

    // ---- host-owned floating-window preference (shared by the window and Settings row) ----
    const PREFERENCES_URL = HUB_URL + '/preferences'
    const POSITION_KEY = 'dsh-strip-hub.float-position.v1'
    const COLLAPSED_KEY = 'dsh-strip-hub.float-collapsed.v1'
    const SIZE_KEY = 'dsh-strip-hub.float-size.v1'
    const MIN_FLOAT_WIDTH = 320
    const MIN_FLOAT_HEIGHT = 140
    const RESIZE_MARGIN = 8
    const RESIZE_DIRS = ['n', 'e', 's', 'w', 'ne', 'nw', 'se', 'sw']
    let hostPreferences = { floatingWindow: true, loaded: false, nativeActive: false, nativeAvailable: false, nativeError: '' }
    const preferenceListeners = new Set()
    let preferenceWriteActive = 0
    let preferenceWriteSerial = 0
    let preferenceStableEpoch = 0

    function notifyPreferences() {
      for (const fn of preferenceListeners) {
        try { fn() } catch { /* ignore */ }
      }
    }

    function applyHostPreferences(value, nativeWindow) {
      if (!value || typeof value !== 'object' || typeof value.floatingWindow !== 'boolean') return false
      const native = nativeWindow && typeof nativeWindow === 'object' ? nativeWindow : null
      hostPreferences = {
        floatingWindow: value.floatingWindow,
        loaded: true,
        nativeActive: !!(native && native.active === true),
        nativeAvailable: !!(native && native.available === true),
        nativeError: native && typeof native.error === 'string' ? native.error : '',
      }
      notifyPreferences()
      return true
    }

    function markPreferencesLoaded() {
      if (hostPreferences.loaded) return
      hostPreferences = { ...hostPreferences, loaded: true }
      notifyPreferences()
    }

    function preferencesStable(epoch, wasWriting) {
      return !wasWriting && preferenceWriteActive === 0 && preferenceStableEpoch === epoch
    }

    async function refreshHostPreferences() {
      const epoch = preferenceStableEpoch
      const wasWriting = preferenceWriteActive > 0
      try {
        const res = await fetch(HUB_URL, { cache: 'no-store', credentials: 'same-origin' })
        if (!res.ok) throw new Error('HTTP ' + res.status)
        const data = await res.json()
        if (!preferencesStable(epoch, wasWriting)) return hostPreferences
        if (!applyHostPreferences(data && data.preferences, data && data.nativeWindow)) markPreferencesLoaded()
      } catch {
        if (preferencesStable(epoch, wasWriting)) markPreferencesLoaded()
      }
      return hostPreferences
    }

    async function updateFloatingWindow(value) {
      const serial = ++preferenceWriteSerial
      preferenceWriteActive += 1
      try {
        const res = await fetch(PREFERENCES_URL, {
          method: 'POST',
          cache: 'no-store',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ floatingWindow: value === true }),
        })
        let data = null
        try { data = await res.json() } catch { /* handled below */ }
        // a newer toggle/close superseded this response; the Host already received this write
        if (serial !== preferenceWriteSerial) return hostPreferences
        if (!res.ok || !data || data.ok === false) {
          throw new Error((data && data.error) || ('HTTP ' + res.status))
        }
        if (!applyHostPreferences(data.preferences, data.nativeWindow)) throw new Error('invalid preferences response')
        preferenceStableEpoch += 1
        return hostPreferences
      } finally {
        preferenceWriteActive -= 1
      }
    }

    function useHostPreferences() {
      const [snapshot, setSnapshot] = React.useState(hostPreferences)
      React.useEffect(() => {
        const fn = () => setSnapshot(hostPreferences)
        preferenceListeners.add(fn)
        fn()
        return () => { preferenceListeners.delete(fn) }
      }, [])
      return snapshot
    }

    function resolveText(t, key, vars) {
      let row = null
      if (typeof t === 'function') {
        const value = t(key, vars)
        if (value && value !== key) row = value
      }
      if (row === null) row = DICT.zh[key] !== undefined ? DICT.zh[key] : key
      if (!vars) return row
      return String(row).replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined || vars[k] === null ? m : String(vars[k])))
    }

    function readUiPosition() {
      try {
        if (typeof localStorage === 'undefined') return null
        const raw = localStorage.getItem(POSITION_KEY)
        if (!raw) return null
        const value = JSON.parse(raw)
        return value && Number.isFinite(value.x) && Number.isFinite(value.y) ? { x: value.x, y: value.y } : null
      } catch { return null }
    }

    function writeUiPosition(pos) {
      try {
        if (typeof localStorage === 'undefined') return
        localStorage.setItem(POSITION_KEY, JSON.stringify({ x: Math.round(pos.x), y: Math.round(pos.y) }))
      } catch { /* ignore */ }
    }

    function readUiSize() {
      try {
        if (typeof localStorage === 'undefined') return null
        const raw = localStorage.getItem(SIZE_KEY)
        if (!raw) return null
        const value = JSON.parse(raw)
        if (!value || !Number.isFinite(value.w) || !Number.isFinite(value.h)) return null
        return {
          w: Math.max(MIN_FLOAT_WIDTH, Math.round(value.w)),
          h: Math.max(MIN_FLOAT_HEIGHT, Math.round(value.h)),
        }
      } catch { return null }
    }

    function writeUiSize(size) {
      try {
        if (typeof localStorage === 'undefined') return
        localStorage.setItem(SIZE_KEY, JSON.stringify({ w: Math.round(size.w), h: Math.round(size.h) }))
      } catch { /* ignore */ }
    }

    function clampNumber(value, lower, upper) {
      return Math.min(Math.max(lower, upper), Math.max(lower, value))
    }

    function computeResizeBounds(start, dx, dy, dir, viewport, minSize) {
      const margin = RESIZE_MARGIN
      const viewportWidth = viewport && Number.isFinite(viewport.width) && viewport.width > 0 ? viewport.width : 1280
      const viewportHeight = viewport && Number.isFinite(viewport.height) && viewport.height > 0 ? viewport.height : 800
      const maxWidth = Math.max(1, viewportWidth - margin * 2)
      const maxHeight = Math.max(1, viewportHeight - margin * 2)
      const minWidth = Math.max(1, Math.min(minSize && Number.isFinite(minSize.width) ? minSize.width : MIN_FLOAT_WIDTH, maxWidth))
      const minHeight = Math.max(1, Math.min(minSize && Number.isFinite(minSize.height) ? minSize.height : MIN_FLOAT_HEIGHT, maxHeight))
      const source = start && typeof start === 'object' ? start : {}
      const left = Number.isFinite(source.left) ? source.left : margin
      const top = Number.isFinite(source.top) ? source.top : margin
      const width = Number.isFinite(source.width) ? Math.max(1, source.width) : Math.min(620, maxWidth)
      const height = Number.isFinite(source.height) ? Math.max(1, source.height) : Math.min(200, maxHeight)
      const direction = typeof dir === 'string' ? dir.toLowerCase() : ''
      const moveX = Number.isFinite(dx) ? dx : 0
      const moveY = Number.isFinite(dy) ? dy : 0
      const east = direction.includes('e')
      const west = direction.includes('w')
      const north = direction.includes('n')
      const south = direction.includes('s')
      const resizeAxis = (pos, size, delta, startSide, endSide, extent, min, max) => {
        if (endSide && !startSide) {
          const basePos = clampNumber(pos, margin, Math.max(margin, extent - margin - min))
          const limit = Math.max(min, extent - margin - basePos)
          return { pos: basePos, size: clampNumber(size + delta, min, limit) }
        }
        if (startSide && !endSide) {
          const far = pos + size
          const limit = Math.min(max, Math.max(min, far - margin))
          const nextSize = clampNumber(size - delta, min, limit)
          const nextPos = far - nextSize
          return { pos: clampNumber(nextPos, margin, Math.max(margin, extent - margin - nextSize)), size: nextSize }
        }
        const clampedSize = clampNumber(size, min, max)
        return { pos: clampNumber(pos, margin, Math.max(margin, extent - margin - clampedSize)), size: clampedSize }
      }
      const x = resizeAxis(left, width, moveX, west, east, viewportWidth, minWidth, maxWidth)
      const y = resizeAxis(top, height, moveY, north, south, viewportHeight, minHeight, maxHeight)
      return { left: Math.round(x.pos), top: Math.round(y.pos), width: Math.round(x.size), height: Math.round(y.size) }
    }

    function readUiCollapsed() {
      try { return typeof localStorage !== 'undefined' && localStorage.getItem(COLLAPSED_KEY) === '1' } catch { return false }
    }

    function writeUiCollapsed(value) {
      try { if (typeof localStorage !== 'undefined') localStorage.setItem(COLLAPSED_KEY, value ? '1' : '0') } catch { /* ignore */ }
    }

    function clampCoord(value, size, extent, fallback) {
      const margin = 8
      const max = Math.max(margin, (Number.isFinite(extent) && extent > 0 ? extent : fallback) - size - margin)
      return Math.min(max, Math.max(margin, value))
    }

    function defaultWindowPosition(width) {
      const viewport = typeof window !== 'undefined' && Number.isFinite(window.innerWidth) && window.innerWidth > 0 ? window.innerWidth : 1280
      const w = width || Math.min(620, viewport - 24)
      return { x: Math.max(8, viewport - w - 16), y: 56 }
    }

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

    // ---- built-in patrol strips: templates are registered locally, activated from /api/strip-hub builtins ----
    const builtinTemplates = new Map()
    const builtinCleanups = new Map()
    const builtinSignatures = new Map()

    function installBuiltinTemplate(def) {
      if (!def || typeof def.id !== 'string') return () => {}
      builtinTemplates.set(def.id, def)
      return () => {}
    }

    function syncBuiltins(descriptors) {
      if (!Array.isArray(descriptors)) return
      const desired = new Map()
      for (const desc of descriptors) {
        if (!desc || typeof desc !== 'object') continue
        const template = builtinTemplates.get(desc.stripId || desc.id) || builtinTemplates.get(desc.id)
        if (!template) continue
        const id = typeof desc.stripId === 'string' && ID_RE.test(desc.stripId) ? desc.stripId : template.id
        if (!ID_RE.test(id)) continue
        desired.set(id, { desc, template })
      }
      for (const id of [...builtinCleanups.keys()]) {
        if (desired.has(id)) continue
        const off = builtinCleanups.get(id)
        builtinCleanups.delete(id)
        builtinSignatures.delete(id)
        try {
          off()
        } catch {
          /* ignore */
        }
      }
      for (const [id, item] of desired) {
        const desc = item.desc
        const template = item.template
        const url = typeof desc.url === 'string' && desc.url.startsWith('/') ? desc.url : null
        if (!url) continue
        const signature = [url, desc.title || '', desc.order, desc.pollMs].join('|')
        if (builtinSignatures.get(id) === signature && providers.has(id)) continue
        const previous = builtinCleanups.get(id)
        if (previous) {
          try {
            previous()
          } catch {
            /* ignore */
          }
        }
        const order = Number.isFinite(desc.order) ? desc.order : template.order
        const title = typeof desc.title === 'string' && desc.title.trim() ? desc.title.trim().slice(0, 40) : template.title
        const pollMs = Number.isFinite(desc.pollMs) && desc.pollMs >= 1000 ? desc.pollMs : template.pollMs
        const load = async (opts) => {
          const res = await fetch(url, {
            cache: 'no-store',
            credentials: 'same-origin',
            signal: opts && opts.signal,
          })
          if (!res.ok) throw new Error('HTTP ' + res.status)
          const data = await res.json()
          if (!data) throw new Error('invalid payload')
          if (data.ok === false) throw new Error(typeof data.error === 'string' && data.error ? data.error : 'invalid payload')
          return data
        }
        const off = register({ id, order, title, pollMs, load, transform: template.transform })
        builtinCleanups.set(id, off)
        builtinSignatures.set(id, signature)
      }
    }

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

    // ---- the strip hub layer, mounted in the global shell overlay ----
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
          const epoch = preferenceStableEpoch
          const wasWriting = preferenceWriteActive > 0
          fetch(HUB_URL, { cache: 'no-store', credentials: 'same-origin' })
            .then((res) => (res.ok ? res.json() : Promise.reject(new Error('HTTP ' + res.status))))
            .then((data) => {
              if (!alive || !data) return
              if (Array.isArray(data.strips)) setPushed(data.strips)
              if (Array.isArray(data.builtins)) syncBuiltins(data.builtins)
              if (!preferencesStable(epoch, wasWriting)) return
              if (!applyHostPreferences(data.preferences)) markPreferencesLoaded()
            })
            .catch(() => { if (preferencesStable(epoch, wasWriting)) markPreferencesLoaded() })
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

      return body.length > 0 ? h('div', { key: 'hub', className: 'strip-hub', 'data-testid': 'strip-hub' }, body) : null
    }

    function StripHubOverlay(props) {
      const t = (key, vars) => resolveText(props && props.t, key, vars)
      const preferences = useHostPreferences()
      const [position, setPosition] = React.useState(() => readUiPosition())
      const [size, setSize] = React.useState(() => readUiSize())
      const [collapsed, setCollapsed] = React.useState(() => readUiCollapsed())
      const [busy, setBusy] = React.useState(false)
      const [failed, setFailed] = React.useState(false)
      const windowRef = React.useRef(null)
      const dragRef = React.useRef(null)
      const resizeRef = React.useRef(null)

      React.useEffect(() => {
        refreshHostPreferences()
        const timer = setInterval(() => refreshHostPreferences(), POLL_MS)
        const onVis = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'visible') refreshHostPreferences()
        }
        document.addEventListener('visibilitychange', onVis)
        return () => {
          clearInterval(timer)
          document.removeEventListener('visibilitychange', onVis)
        }
      }, [])

      React.useEffect(() => {
        if (collapsed || !preferences.loaded || !preferences.floatingWindow) return undefined
        const clamp = () => {
          const el = windowRef.current
          if (!el || typeof window === 'undefined') return
          const rect = el.getBoundingClientRect()
          const maxW = Math.max(120, window.innerWidth - RESIZE_MARGIN * 2)
          const maxH = Math.max(120, window.innerHeight - RESIZE_MARGIN * 2)
          const minW = Math.min(MIN_FLOAT_WIDTH, maxW)
          const minH = Math.min(MIN_FLOAT_HEIGHT, maxH)
          let width = size ? size.w : rect.width
          let height = size ? size.h : rect.height
          if (size) {
            const w = Math.min(Math.max(size.w, minW), maxW)
            const h = Math.min(Math.max(size.h, minH), maxH)
            if (w !== size.w || h !== size.h) {
              const nextSize = { w: Math.round(w), h: Math.round(h) }
              width = nextSize.w
              height = nextSize.h
              setSize(nextSize)
              writeUiSize(nextSize)
            }
          }
          const base = position || defaultWindowPosition(width)
          const next = {
            x: clampCoord(base.x, width, window.innerWidth, 1280),
            y: clampCoord(base.y, height, window.innerHeight, 800),
          }
          if (!position || next.x !== base.x || next.y !== base.y) setPosition(next)
        }
        clamp()
        window.addEventListener('resize', clamp)
        return () => { window.removeEventListener('resize', clamp) }
      }, [collapsed, preferences.loaded, preferences.floatingWindow, position, size])

      const startDrag = (event) => {
        if (event.button !== 0) return
        if (event.target && typeof event.target.closest === 'function' && event.target.closest('button')) return
        const el = windowRef.current
        if (!el) return
        const rect = el.getBoundingClientRect()
        dragRef.current = { startX: event.clientX, startY: event.clientY, left: rect.left, top: rect.top }
        if (typeof event.currentTarget.setPointerCapture === 'function') {
          try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* ignore */ }
        }
      }

      const moveDrag = (event) => {
        const drag = dragRef.current
        const el = windowRef.current
        if (!drag || !el || typeof window === 'undefined') return
        const rect = el.getBoundingClientRect()
        setPosition({
          x: clampCoord(drag.left + event.clientX - drag.startX, rect.width, window.innerWidth, 1280),
          y: clampCoord(drag.top + event.clientY - drag.startY, rect.height, window.innerHeight, 800),
        })
      }

      const endDrag = () => {
        if (!dragRef.current) return
        dragRef.current = null
        const el = windowRef.current
        if (!el || typeof window === 'undefined') return
        const rect = el.getBoundingClientRect()
        const next = {
          x: clampCoord(rect.left, rect.width, window.innerWidth, 1280),
          y: clampCoord(rect.top, rect.height, window.innerHeight, 800),
        }
        setPosition(next)
        writeUiPosition(next)
      }

      const startResize = (event, dir) => {
        if (event.button !== 0 || event.isPrimary === false || !dir) return
        const el = windowRef.current
        if (!el) return
        event.preventDefault()
        event.stopPropagation()
        const rect = el.getBoundingClientRect()
        resizeRef.current = {
          dir,
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          startRect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
          last: null,
        }
        if (typeof event.currentTarget.setPointerCapture === 'function') {
          try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* ignore */ }
        }
      }

      const moveResize = (event) => {
        const resize = resizeRef.current
        if (!resize || typeof window === 'undefined') return
        if (event.pointerId !== resize.pointerId) return
        const next = computeResizeBounds(
          resize.startRect,
          event.clientX - resize.startX,
          event.clientY - resize.startY,
          resize.dir,
          { width: window.innerWidth, height: window.innerHeight },
        )
        resize.last = next
        setSize({ w: next.width, h: next.height })
        setPosition({ x: next.left, y: next.top })
      }

      const finishResize = (event) => {
        const resize = resizeRef.current
        if (!resize) return
        if (event && event.pointerId !== undefined && event.pointerId !== resize.pointerId) return
        resizeRef.current = null
        const next = resize.last
        if (next) {
          const finalSize = { w: Math.round(next.width), h: Math.round(next.height) }
          const finalPosition = { x: Math.round(next.left), y: Math.round(next.top) }
          setSize(finalSize)
          setPosition(finalPosition)
          writeUiSize(finalSize)
          writeUiPosition(finalPosition)
        }
        if (event && event.currentTarget && typeof event.currentTarget.releasePointerCapture === 'function') {
          try { event.currentTarget.releasePointerCapture(event.pointerId) } catch { /* ignore */ }
        }
      }

      const endResize = finishResize
      const cancelResize = finishResize

      const setCollapsedState = (value) => {
        setCollapsed(value)
        writeUiCollapsed(value)
      }

      const closeWindow = () => {
        setFailed(false)
        setBusy(true)
        updateFloatingWindow(false)
          .catch(() => { setFailed(true) })
          .finally(() => { setBusy(false) })
      }

      const style = h('style', { key: 'css' }, CSS)
      if (!preferences.loaded || !preferences.floatingWindow || preferences.nativeActive) return style
      if (collapsed) {
        return h(
          React.Fragment,
          null,
          style,
          h('button', {
            key: 'tab',
            type: 'button',
            className: 'strip-hub__float-tab',
            onClick: () => setCollapsedState(false),
            'aria-label': t('expand'),
            title: t('expand'),
          }, [
            h('span', { key: 'label', className: 'strip-hub__float-tab-label' }, t('floatTitle')),
            h('span', { key: 'chev', className: 'strip-hub__float-chev', 'aria-hidden': 'true' }, '▾'),
          ]),
        )
      }
      const pos = position || defaultWindowPosition(size ? size.w : undefined)
      const floatStyle = { left: pos.x + 'px', top: pos.y + 'px' }
      if (size) {
        floatStyle.width = size.w + 'px'
        floatStyle.height = size.h + 'px'
      }
      return h(
        React.Fragment,
        null,
        style,
        h('div', {
          key: 'float',
          ref: windowRef,
          className: 'strip-hub__float' + (size ? ' strip-hub__float--sized' : ''),
          role: 'region',
          'aria-label': t('floatTitle'),
          'data-testid': 'strip-hub-float',
          style: floatStyle,
        }, [
          h('div', {
            key: 'bar',
            className: 'strip-hub__float-bar',
            title: t('dragHint'),
            onPointerDown: startDrag,
            onPointerMove: moveDrag,
            onPointerUp: endDrag,
            onPointerCancel: endDrag,
          }, [
            h('span', { key: 'title', className: 'strip-hub__float-title' }, t('floatTitle')),
            failed ? h('span', { key: 'err', className: 'strip-hub__float-error', role: 'alert' }, t('saveFailed')) : null,
            h('span', { key: 'spacer', className: 'strip-hub__float-spacer' }),
            h('button', {
              key: 'collapse',
              type: 'button',
              className: 'strip-hub__float-btn',
              onClick: () => setCollapsedState(true),
              'aria-label': t('collapse'),
              title: t('collapse'),
              disabled: busy,
            }, '—'),
            h('button', {
              key: 'close',
              type: 'button',
              className: 'strip-hub__float-btn strip-hub__float-btn--close',
              onClick: closeWindow,
              'aria-label': t('close'),
              title: t('close'),
              disabled: busy,
            }, '×'),
          ]),
          h('div', { key: 'body', className: 'strip-hub__float-body' }, h(StripHub, { t: props && props.t })),
          ...RESIZE_DIRS.map((dir) => h('span', {
            key: 'resize-' + dir,
            className: 'strip-hub__float-resize strip-hub__float-resize--' + dir,
            'data-resize': dir,
            'aria-hidden': 'true',
            title: t('resizeHint'),
            onPointerDown: (event) => startResize(event, dir),
            onPointerMove: moveResize,
            onPointerUp: endResize,
            onPointerCancel: cancelResize,
          })),
        ]),
      )
    }

    function StripHubSettingsRow(props) {
      const t = (key, vars) => resolveText(props && props.t, key, vars)
      const preferences = useHostPreferences()
      const [busy, setBusy] = React.useState(false)
      const [failed, setFailed] = React.useState(false)

      React.useEffect(() => { refreshHostPreferences() }, [])

      const toggle = () => {
        setFailed(false)
        setBusy(true)
        updateFloatingWindow(!preferences.floatingWindow)
          .catch(() => { setFailed(true) })
          .finally(() => { setBusy(false) })
      }

      const on = preferences.floatingWindow === true
      return h('div', { className: 'strip-hub__settings-row', 'data-testid': 'strip-hub-settings-row' }, [
        h('div', { key: 'copy', className: 'strip-hub__settings-copy' }, [
          h('div', { key: 'title', className: 'strip-hub__settings-title' }, t('settingTitle')),
          h('div', { key: 'hint', className: 'strip-hub__settings-desc' }, preferences.nativeActive ? t('settingHintNative') : t('settingHint')),
          preferences.floatingWindow && preferences.nativeAvailable && preferences.nativeError && !preferences.nativeActive
            ? h('div', { key: 'native-err', className: 'strip-hub__settings-desc', role: 'status' }, t('settingFallbackError', { error: preferences.nativeError }))
            : null,
          failed ? h('div', { key: 'err', className: 'strip-hub__settings-error', role: 'alert' }, t('saveFailed')) : null,
        ]),
        h('button', {
          key: 'switch',
          type: 'button',
          role: 'switch',
          'aria-checked': on,
          'aria-label': t('settingTitle'),
          className: 'strip-hub__switch' + (on ? ' strip-hub__switch--on' : ''),
          disabled: busy,
          onClick: toggle,
        }, h('span', { className: 'strip-hub__switch-thumb' })),
      ])
    }

    function makeVisEnvPlugin(require) {
    const React = require('react');
    const h = React.createElement;
    const NS = 'vis-env-strip';
    const POLL_MS = 15000;
    const URL = '/api/vis-env';

    const DICT = {
      zh: {
        env: '环境',
        zt: '涨停 {v}',
        dt: '跌停 {v}',
        up_ratio: '涨比 {v}%',
        amount_ratio: '量比 {v}',
        amount: '额 {v}亿',
        prev_zt: '昨停 {v}',
        cont: '晋级 {v}%',
        height: '高 {v}',
        ma20_ratio: 'MA20 {v}%',
        idx_sh: '沪 {v}',
        idx_sz: '深 {v}',
        idx_cyb: '创 {v}',
        stale_min: '·过期 {v} 分',
        stale_sec: '·过期 {v} 秒',
        not_today: '·非当日',
        arrow_tip: '较昨日 {t}：昨 {b} → 今 {c}',
        tip_cmp: '箭头对比基准：昨日 {t} 同刻（↑高于昨日 ↓低于昨日；红↑绿↓）',
        tip_env: '环境：当前市场状态档位（冰点 → 退潮 → 混沌 → 修复 → 分歧 → 发酵 → 主升）',
        tip_zt: '涨停：全市场今日涨停家数',
        tip_dt: '跌停：全市场今日跌停家数',
        tip_up_ratio: '涨比：今日上涨家数占全市场比例',
        tip_amount_ratio: '量比：今日累计成交额 ÷ 近 20 个交易日同时段平均成交额（r20）',
        tip_amount: '额：今日累计成交额（亿元）',
        tip_prev_zt: '昨停：昨日收盘涨停家数',
        tip_cont: '晋级：昨日涨停股今日仍涨停的比例',
        tip_height: '高度：今日最高连板数（连续涨停天数）',
        tip_ma20_ratio: 'MA20：站上 20 日均线的个股占比',
        tip_idx_sh: '沪：上证指数今日涨跌幅',
        tip_idx_sz: '深：深证成指今日涨跌幅',
        tip_idx_cyb: '创：创业板指今日涨跌幅',
        tip_src: '数据源：D:\\股票\\学习\\盘中环境.json · 15 秒自动刷新',
        title: '环境巡查',
      },
      en: {
        env: 'Env',
        zt: 'Up-limit {v}',
        dt: 'Down-limit {v}',
        up_ratio: 'Up {v}%',
        amount_ratio: 'Vol x{v}',
        amount: 'T/O {b}B CNY',
        prev_zt: 'Prev-limit {v}',
        cont: 'Promo {v}%',
        height: 'High {v}',
        ma20_ratio: 'MA20 {v}%',
        idx_sh: 'SH {v}',
        idx_sz: 'SZ {v}',
        idx_cyb: 'CYB {v}',
        stale_min: '· stale {v}m',
        stale_sec: '· stale {v}s',
        not_today: '· not today',
        arrow_tip: 'vs yday {t}: {b} → {c}',
        tip_cmp: 'Arrows compare with the same time yesterday ({t}); red ↑ up, green ↓ down',
        tip_env: 'Env: market state tier (Freezing > Ebb > Chaos > Repair > Split > Ferment > Main rise)',
        tip_zt: 'Up-limit: limit-up stocks today (whole market)',
        tip_dt: 'Down-limit: limit-down stocks today',
        tip_up_ratio: 'Up ratio: advancers as % of all stocks today',
        tip_amount_ratio: 'Volume ratio: cumulative turnover / 20-day same-time average (r20)',
        tip_amount: 'T/O: cumulative turnover today (100M CNY)',
        tip_prev_zt: 'Prev-limit: limit-up count at yesterday close',
        tip_cont: 'Promo: % of yesterday limit-ups still limit-up today',
        tip_height: 'High: highest consecutive limit-up streak today',
        tip_ma20_ratio: 'MA20: % of stocks above their 20-day MA',
        tip_idx_sh: 'SH: Shanghai Composite change today (%)',
        tip_idx_sz: 'SZ: Shenzhen Component change today (%)',
        tip_idx_cyb: 'CYB: ChiNext change today (%)',
        tip_src: 'Source: D:\\股票\\学习\\盘中环境.json · polls every 15s',
        title: 'Env patrol',
      },
    };

    function isNum(v) {
      return typeof v === 'number' && Number.isFinite(v);
    }
    function dec(v, d) {
      return isNum(v) ? v.toFixed(d) : '—';
    }
    function roundPct(v) {
      return isNum(v) ? String(Math.round(v * 100)) : '—';
    }
    function roundInt(v) {
      return isNum(v) ? String(Math.round(v)) : '—';
    }
    function tradingNow() {
      const d = new Date();
      const day = d.getDay();
      if (day === 0 || day === 6) return false;
      const m = d.getHours() * 60 + d.getMinutes();
      return (m >= 570 && m < 690) || (m >= 780 && m < 900);
    }
    function clip(s, max) {
      if (typeof s !== 'string') return '';
      const v = s.trim();
      return v.length > max ? v.slice(0, max) : v;
    }

    return {
      inject: ['locale', 'stripHub'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICT), 'vis-env-strip: dictionaries');
        const t = typeof ctx.locale.bind === 'function'
          ? ctx.locale.bind(NS)
          : (key, vars) => {
              const row = DICT.zh[key] || key;
              if (!vars) return row;
              return row.replace(/\{(\w+)\}/g, (_, k) => (vars[k] === undefined ? '' : String(vars[k])));
            };

        const load = async ({ signal } = {}) => {
          const res = await fetch(URL, { cache: 'no-store', credentials: 'same-origin', signal });
          if (!res.ok) throw new Error('HTTP ' + res.status);
          const data = await res.json();
          if (!data || data.ok === false) throw new Error((data && data.error) || 'invalid payload');
          return data;
        };

        const transform = (snap) => {
          if (!snap || snap.ok !== true) throw new Error('invalid payload');
          const m = snap.metrics || {};
          const ix = snap.index || {};
          const auto = Array.isArray(snap.auto) ? snap.auto : [];
          const scoreOf = (prefix) => {
            const it = auto.find((x) => x && typeof x.name === 'string' && x.name.indexOf(prefix) === 0);
            return it && isNum(it.score) ? it.score : 0;
          };
          const toneOf = (prefix) => {
            const sc = scoreOf(prefix);
            return sc > 0 ? 'plus' : (sc < 0 ? 'minus' : '');
          };
          const cv = (snap.cmp && snap.cmp.values) || {};
          const cmpIdx = (cv.index && typeof cv.index === 'object') ? cv.index : {};
          const baseHm = snap.cmp && typeof snap.cmp.base_ts === 'string' && snap.cmp.base_ts.length >= 16 ? snap.cmp.base_ts.slice(11, 16) : '';
          const arrowOf = (cur, base, shown) => {
            if (!isNum(cur) || !isNum(base) || cur === base) return null;
            const up = cur > base;
            return {
              d: up ? 'up' : 'down',
              s: up ? '↑' : '↓',
              tip: t('arrow_tip', { t: baseHm || '—', b: shown(base), c: shown(cur) }),
            };
          };
          const pctStr = (v) => roundPct(v) + '%';
          const num2 = (v) => dec(v, 2);
          const items = [];
          const add = (text, cur, base, shown, tip, tier, prefix) => {
            const arrow = arrowOf(cur, base, shown);
            const scoreTone = prefix ? toneOf(prefix) : '';
            const tone = arrow ? (arrow.d === 'up' ? 'plus' : 'minus') : scoreTone;
            const item = {
              kind: 'chip',
              text: text + (arrow ? ' ' + arrow.s : ''),
              tier,
              tip: clip([tip, arrow && arrow.tip].filter(Boolean).join('\n'), 200),
            };
            if (tone) item.tone = tone;
            items.push(item);
          };
          add(t('zt', { v: roundInt(m.zt) }), m.zt, cv.zt, roundInt, t('tip_zt'), 1, '涨停强度');
          add(t('dt', { v: roundInt(m.dt) }), m.dt, cv.dt, roundInt, t('tip_dt'), 1, '亏钱效应');
          add(t('up_ratio', { v: roundPct(m.up_ratio) }), m.up_ratio, cv.up_ratio, pctStr, t('tip_up_ratio'), 2, '赚钱效应');
          add(t('amount_ratio', { v: dec(m.amount_ratio, 2) }), m.amount_ratio, cv.amount_ratio, num2, t('tip_amount_ratio'), 1, '量价');
          add(t('amount', { v: roundInt(m.amount), b: dec(isNum(m.amount) ? m.amount / 10 : null, 1) }), m.amount, cv.amount, roundInt, t('tip_amount'), 1);
          add(t('prev_zt', { v: roundInt(m.prev_zt) }), m.prev_zt, cv.prev_zt, roundInt, t('tip_prev_zt'), 2);
          add(t('cont', { v: roundPct(m.cont) }), m.cont, cv.cont, pctStr, t('tip_cont'), 2);
          add(t('height', { v: roundInt(m.height) }), m.height, cv.height, roundInt, t('tip_height'), 2);
          add(t('ma20_ratio', { v: roundPct(m.ma20_ratio) }), m.ma20_ratio, cv.ma20_ratio, pctStr, t('tip_ma20_ratio'), 2, '趋势');
          add(t('idx_sh', { v: dec(ix.sh, 2) }), ix.sh, cmpIdx.sh, num2, t('tip_idx_sh'), 3);
          add(t('idx_sz', { v: dec(ix.sz, 2) }), ix.sz, cmpIdx.sz, num2, t('tip_idx_sz'), 3);
          add(t('idx_cyb', { v: dec(ix.cyb, 2) }), ix.cyb, cmpIdx.cyb, num2, t('tip_idx_cyb'), 3);

          const gen = typeof snap.generated === 'string' ? snap.generated : '';
          const hhmm = gen.length >= 16 ? gen.slice(11, 16) : '—';
          const shownTime = snap.is_today ? hhmm : (gen.length >= 16 ? gen.slice(5, 10) + ' ' + hhmm : '—');
          const age = typeof snap.age_s === 'number' ? snap.age_s : null;
          let flag = '';
          if (!snap.is_today) flag = t('not_today');
          else if (snap.stale && age !== null) flag = age < 60 ? t('stale_sec', { v: age }) : t('stale_min', { v: Math.floor(age / 60) });
          const warn = !snap.is_today || (snap.stale && tradingNow());
          const stateTip = clip([
            t('tip_env'),
            gen + ' · ' + (snap.state || '—') + (snap.state_base ? '（基准 ' + snap.state_base + '）' : ''),
            snap.state_note || '',
            snap.cmp && snap.cmp.base_ts ? t('tip_cmp', { t: baseHm || '—' }) : '',
            t('tip_src'),
          ].filter(Boolean).join('\n'), 200);
          const doc = {
            state: { text: clip(t('env') + ' ' + (snap.state || '—'), 60), tip: stateTip },
            items,
            time: shownTime,
          };
          if (warn) doc.state.warn = true;
          if (flag) doc.flags = clip(flag, 120);
          return doc;
        };

        ctx.effect(() => ctx.stripHub.register({
          id: 'vis-env-strip',
          order: 5,
          title: t('title') || '环境巡查',
          pollMs: POLL_MS,
          load,
          transform,
        }), 'vis-env-strip: strip');
      },
    };

    }

    function makeIndPatrolPlugin(require) {
    const NS = 'ind-patrol-strip';
    const POLL_MS = 15000;
    const URL = '/api/ind-patrol';

    const DICT = {
      zh: {
        title: '中观巡检条',
        st_run: '板块 运行中',
        st_closed: '板块 休市',
        st_offline: '板块 离线',
        st_stale: '板块 过期',
        st_none: '板块 —',
        latest: '最近 {v}',
        top: '最强 {name} {pct}',
        chip_strong: '最强 {name} {pct}',
        chip_weak: '最弱 {name} {pct}',
        weak_none: '最弱 —',
        rank_one: '一拍',
        rank_day: '全天',
        heat: '热 {v}',
        up: '宽 {v}%',
        zt: '停 {v}',
        amt: '额比 {v}%',
        speed: '速 {v}',
        concept: '概念 {name} {pct}',
        segment: '环节 {name} {pct}',
        alerts: '异动 {v}',
        flag_not_today: '·非当日',
        flag_stale_sec: '·停更 {v} 秒',
        flag_stale_min: '·停更 {v} 分',
        flag_loop: '·loop 离线',
        flag_offline: '·离线 上次 {v}',
        none_tip: '读不到盘中巡检数据（文件缺失或 JSON 无效）',
        tip_src: '数据源：D:\\股票\\学习\\ind\\数据\\盘中巡检.jsonl / 心跳 / 状态 · 15 秒自动刷新',
        tip_top: '最新一拍触发记录里热度最高的板块（不是全市场最强排名）',
        tip_top_day: '当日全部触发记录里热度最高的板块',
        tip_low_latest: '全候选板块里相对上一拍每分钟跌幅最大的板块（chip 显示该拍跌幅）',
        tip_low_day: '当日全候选板块里累计涨幅最低的板块（跌幅最深）',
        tip_delta: '该拍跌幅 {delta}（相对上一拍 {prev}，{mins} 分钟，{speed}%/分）',
        tip_theme: '今日最强题材/概念（按热度）',
        tip_seg: '今日最强环节（按热度）',
        tip_alerts: '今日触发 {n} 次、涉及 {boards} 个板块',
        tip_st_run: '板块状态：巡查 loop 心跳正常且处于盘中窗口',
        tip_st_closed: '板块状态：休市（非盘中时段或无当日数据）',
        tip_st_offline: '板块状态：loop 心跳超时',
        tip_st_stale: '板块状态：数据停更',
        tip_st_none: '板块状态：无数据',
        tip_heat: '热度：涨幅分位、涨停强度分位、成交额占比分位三者均值 ×100（0–100）',
        tip_up: '宽：该板块成分股上涨占比（%）',
        tip_zt: '停：该板块涨停家数 / 成分股数',
        tip_amt: '额比：该板块成交额占全市场成交额比例（%）',
        tip_speed: '速：7 分钟涨速（%/分，相对上一拍中位涨幅）',
      },
      en: {
        title: 'Ind patrol strip',
        st_run: 'Sector run',
        st_closed: 'Sector closed',
        st_offline: 'Sector offline',
        st_stale: 'Sector stale',
        st_none: 'Sector —',
        latest: 'Latest {v}',
        top: 'Top {name} {pct}',
        chip_strong: 'Top {name} {pct}',
        chip_weak: 'Weak {name} {pct}',
        weak_none: 'Weak —',
        rank_one: '1-tick',
        rank_day: 'Day',
        heat: 'Heat {v}',
        up: 'Width {v}%',
        zt: 'Limit {v}',
        amt: 'T/O {v}%',
        speed: 'Speed {v}',
        concept: 'Concept {name} {pct}',
        segment: 'Segment {name} {pct}',
        alerts: 'Hits {v}',
        flag_not_today: '· not today',
        flag_stale_sec: '· stale {v}s',
        flag_stale_min: '· stale {v}m',
        flag_loop: '· loop offline',
        flag_offline: '· offline, last {v}',
        none_tip: 'Cannot read the ind patrol snapshot (missing file or invalid JSON)',
        tip_src: 'Source: D:\\股票\\学习\\ind\\数据\\盘中巡检.jsonl / heartbeat / state · polls every 15s',
        tip_top: 'Highest-heat board among the latest scan triggers (not a market-wide ranking)',
        tip_top_day: 'Highest-heat board among all of today\'s trigger records',
        tip_low_latest: 'Biggest per-minute drop this tick across all candidate boards vs the previous scan (chip shows the tick delta)',
        tip_low_day: 'Lowest cumulative change today across all candidate boards (deepest loser)',
        tip_delta: 'Tick drop {delta} (vs previous scan {prev}, {mins} min, {speed}%/min)',
        tip_theme: 'Hottest theme/concept today (by heat)',
        tip_seg: 'Hottest segment today (by heat)',
        tip_alerts: '{n} triggers today across {boards} boards',
        tip_st_run: 'Sector patrol state: loop heartbeat fresh and inside the trading window',
        tip_st_closed: 'Sector patrol state: market closed / no data today',
        tip_st_offline: 'Sector patrol state: loop heartbeat timed out',
        tip_st_stale: 'Sector patrol state: snapshot stale',
        tip_st_none: 'Sector patrol state: no data',
        tip_heat: 'Heat: mean of percentile ranks of pct / limit-up strength / turnover share, ×100',
        tip_up: 'Width: % of constituents advancing',
        tip_zt: 'Limit: limit-up count / constituent count of this board',
        tip_amt: 'T/O share: board turnover as % of whole market',
        tip_speed: 'Speed: 7-min rise rate (%/min vs previous scan median)',
      },
    };


    function clip(value, max) {
      if (typeof value !== 'string') return '';
      const s = value.trim();
      return s.length > max ? s.slice(0, max) : s;
    }
    function fallbackT(key, vars) {
      const row = DICT.zh[key] || key;
      if (!vars) return row;
      return row.replace(/\{(\w+)\}/g, (_, k) => (vars[k] === undefined ? '' : String(vars[k])));
    }
    function isNum(v) {
      return typeof v === 'number' && Number.isFinite(v);
    }
    function dec1(v) {
      return isNum(v) ? v.toFixed(1) : '—';
    }
    function dec2(v) {
      return isNum(v) ? v.toFixed(2) : '—';
    }
    function roundInt(v) {
      return isNum(v) ? String(Math.round(v)) : '—';
    }
    function fmtPct(v) {
      return isNum(v) ? (v >= 0 ? '+' : '') + v.toFixed(2) + '%' : '—';
    }
    function signCls(v) {
      return isNum(v) ? (v > 0 ? ' ind-patrol-strip__plus' : v < 0 ? ' ind-patrol-strip__minus' : '') : '';
    }
    function tradingNow() {
      const d = new Date();
      const day = d.getDay();
      if (day === 0 || day === 6) return false;
      const m = d.getHours() * 60 + d.getMinutes();
      return (m >= 565 && m < 695) || (m >= 780 && m < 905);
    }
    function dash(v) {
      return v === null || v === undefined || v === '' ? '—' : String(v);
    }
    function boardTip(t, header, b) {
      const tm = typeof b.ts === 'string' && b.ts.length >= 16 ? b.ts.slice(11, 16) : '';
      const lines = [header];
      lines.push((b.name || '—') + (b.kind ? '（' + b.kind + '）' : '') + (tm ? ' ' + tm : ''));
      lines.push(
        '涨幅 ' + fmtPct(b.pct) +
        '｜宽度 ' + (isNum(b.up) ? dec1(b.up) + '%' : '—') +
        '｜涨停 ' + roundInt(b.zt) + '/' + roundInt(b.n) +
        ' 封 ' + roundInt(b.seal) +
        '｜成交额占比 ' + (isNum(b.amt_share) ? dec2(b.amt_share) + '%' : '—') +
        '｜热度 ' + (isNum(b.heat) ? b.heat.toFixed(1) : '—') +
        '｜涨速 ' + dec2(b.speed)
      );
      if (isNum(b.delta)) {
        const prevTm = typeof b.prev_ts === 'string' && b.prev_ts.length >= 16 ? b.prev_ts.slice(11, 16) : '—';
        lines.push(t('tip_delta', { delta: fmtPct(b.delta), prev: prevTm, mins: dec1(b.mins), speed: dec2(b.speed) }));
      }
      if (b.reason) lines.push('原因：' + b.reason);
      return lines.join('\n');
    }


    function toneOf(v) {
      return isNum(v) ? (v > 0 ? 'plus' : v < 0 ? 'minus' : undefined) : undefined;
    }

    function buildDoc(t, snap) {
      if (!snap || typeof snap !== 'object' || snap.ok !== true) {
        throw new Error((snap && snap.error) || 'invalid payload');
      }
      const hb = snap.hb && typeof snap.hb === 'object' ? snap.hb : null;
      const lastEval = typeof snap.last_eval === 'string' ? snap.last_eval : '';
      const hhmmss = lastEval.length >= 19 ? lastEval.slice(11, 19) : (lastEval.length >= 16 ? lastEval.slice(11, 16) : '—');
      const shownTime = snap.is_today ? hhmmss
        : (lastEval.length >= 16 ? lastEval.slice(5, 10) + ' ' + lastEval.slice(11, 16) : '—');

      let stateKey;
      if (!lastEval) stateKey = 'none';
      else if (!snap.is_today) stateKey = 'closed';
      else if (!hb || !hb.fresh) stateKey = tradingNow() ? 'offline' : 'closed';
      else if (hb.in_window === false) stateKey = 'closed';
      else if (snap.stale) stateKey = 'stale';
      else stateKey = 'run';

      const today = snap.today || {};
      const latest = snap.latest || {};
      const top = latest.top && typeof latest.top === 'object' ? latest.top : null;
      const day = snap.day || {};
      const theme = day.theme && typeof day.theme === 'object' ? day.theme : null;
      const segment = day.segment && typeof day.segment === 'object' ? day.segment : null;
      const latestBottom = latest.bottom && typeof latest.bottom === 'object' ? latest.bottom : null;
      const dayTop = day.top && typeof day.top === 'object' ? day.top : null;
      const dayBottom = day.bottom && typeof day.bottom === 'object' ? day.bottom : null;

      const items = [];
      const pushChip = (text, tip, tier, tone) => {
        const it = { kind: 'chip', text: clip(text, 160) };
        if (tone === 'plus' || tone === 'minus' || tone === 'warn') it.tone = tone;
        if (tier === 1 || tier === 2 || tier === 3) it.tier = tier;
        if (tip) { const c = clip(tip, 200); if (c) it.tip = c; }
        items.push(it);
      };

      // 强=触发集内热度最高（红 plus）；弱=全候选跌幅最深（绿 minus）
      // 一拍弱=相对上一拍每分钟跌幅最大（chip 显示该拍 delta）；全天弱=当日累计涨幅最低
      const rankPairs = [
        ['rank_one', top, latestBottom, 'tip_top', 'tip_low_latest'],
        ['rank_day', dayTop, dayBottom, 'tip_top_day', 'tip_low_day'],
      ];
      for (const [scopeKey, strong, weak, sTip, wTip] of rankPairs) {
        if (!strong && !weak) continue;
        const kids = [];
        if (strong) {
          kids.push({ kind: 'chip', text: clip(t('chip_strong', { name: strong.short || strong.name, pct: fmtPct(strong.pct) }), 160), tone: 'plus', tip: clip(boardTip(t, t(sTip), strong), 200) });
        }
        if (weak) {
          const weakPct = isNum(weak.delta) ? weak.delta : weak.pct;
          kids.push({ kind: 'chip', text: clip(t('chip_weak', { name: weak.short || weak.name, pct: fmtPct(weakPct) }), 160), tone: 'minus', tip: clip(boardTip(t, t(wTip), weak), 200) });
        } else {
          kids.push({ kind: 'chip', text: clip(t('weak_none'), 160) });
        }
        items.push({ kind: 'group', label: clip(t(scopeKey), 40), items: kids });
      }

      if (top) {
        if (isNum(top.heat)) pushChip(t('heat', { v: roundInt(top.heat) }), t('tip_heat') + '\n' + top.name + '｜最新一拍 ' + (latest.ts ? latest.ts.slice(11, 16) : '—'), 2);
        if (isNum(top.up)) pushChip(t('up', { v: dec1(top.up) }), t('tip_up'), 2);
        if (isNum(top.zt) || isNum(top.n)) pushChip(t('zt', { v: roundInt(top.zt) + '/' + roundInt(top.n) }), t('tip_zt'), 1);
        if (isNum(top.amt_share)) pushChip(t('amt', { v: dec2(top.amt_share) }), t('tip_amt'), 3);
        if (isNum(top.speed)) pushChip(t('speed', { v: dec2(top.speed) }), t('tip_speed'), 2);
      }
      if (theme) pushChip(t('concept', { name: theme.short || theme.name, pct: fmtPct(theme.pct) }), boardTip(t, t('tip_theme'), theme), 2, toneOf(theme.pct));
      if (segment) pushChip(t('segment', { name: segment.short || segment.name, pct: fmtPct(segment.pct) }), boardTip(t, t('tip_seg'), segment), 3, toneOf(segment.pct));
      if (isNum(today.boards)) pushChip(t('alerts', { v: roundInt(today.boards) }), t('tip_alerts', { boards: roundInt(today.boards), n: roundInt(today.n) }), 2);

      const flags = [];
      if (!snap.is_today) flags.push(t('flag_not_today'));
      else {
        const staleAge = isNum(snap.stale_s) ? snap.stale_s : snap.age_s;
        if (snap.stale && isNum(staleAge)) {
          flags.push(staleAge < 60 ? t('flag_stale_sec', { v: staleAge }) : t('flag_stale_min', { v: Math.floor(staleAge / 60) }));
        }
        if (!hb || !hb.fresh) flags.push(t('flag_loop'));
      }
      const warn = !snap.is_today || (tradingNow() && (snap.stale || !hb || !hb.fresh));
      const stateTip = [
        t('st_' + stateKey),
        '最近扫描 ' + dash(lastEval) + (isNum(snap.age_s) ? '（' + Math.floor(snap.age_s / 60) + ' 分前）' : ''),
        '心跳 ' + (hb ? dash(hb.ts) + (isNum(hb.age_s) ? '（' + hb.age_s + ' 秒前）' : '') : '—') + '｜pid ' + (hb ? dash(hb.pid) : '—'),
        '今日触发 ' + roundInt(today.n) + ' 次 / ' + roundInt(today.boards) + ' 板块',
      ].filter(Boolean).join(' · ');

      const doc = {
        state: { text: clip(t('st_' + stateKey), 60), tip: clip(stateTip, 200) },
        items: items.slice(0, 24),
        time: clip(t('latest', { v: shownTime }), 40),
      };
      if (warn) doc.state.warn = true;
      const flagText = clip(flags.join(' '), 120);
      if (flagText) doc.flags = flagText;
      return doc;
    }

    const def = (t) => ({
      id: 'ind-patrol-strip',
      order: 20,
      title: clip(t('title') || '中观巡检条', 40),
      pollMs: POLL_MS,
      load: async ({ signal } = {}) => {
        const res = await fetch(URL, { cache: 'no-store', credentials: 'same-origin', signal });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        if (!data || data.ok !== true) throw new Error((data && data.error) || 'invalid payload');
        return data;
      },
      transform: (data) => buildDoc(t, data),
    });

    return {
      inject: ['locale', 'stripHub'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICT), 'ind-patrol-strip: dictionaries');
        const t = typeof ctx.locale.bind === 'function' ? ctx.locale.bind(NS) : fallbackT;
        ctx.effect(() => ctx.stripHub.register(def(t)), 'ind-patrol-strip: strip');
      },
    };

    }

    function makeRevPatrolPlugin(require) {
    const NS = 'rev-patrol-strip';
    const POLL_MS = 15000;
    const URL = '/api/rev-patrol';
    const STRIP_ID = 'rev-patrol';
    const STRIP_ORDER = 40;

    const DICT = {
      zh: {
        title: '个股巡查',
        patrol: '个股',
        none: '无新线索',
        hit: '命中 {v} 只',
        closed: '休市',
        off: '离线',
        err: '有报错 {v}',
        last: '最近 {v}',
        zt: '涨停 {v}',
        dt: '炸板 {v}',
        big_up: '大涨 {v}',
        big_down: '急拉 {v}',
        cand: '候选 {v}',
        fetched: '抓取 {v}',
        unmapped: '漏归 {v}',
        pending: '待查 {v}',
        err_chip: '错误 {v}',
        line: '线',
        div: '分叉',
        lead: '{name} {code} {pct} {kind}',
        more: '+{v} 只',
        basis: '依据',
        quote: '引文',
        no_detail: '命中 {v} 只（明细缺失）',
        stale_min: '·停更 {v} 分',
        stale_sec: '·停更 {v} 秒',
        not_today: '·非当日',
        dead: '·loop 离线',
        none_tip: '读不到 rev 巡查产物（盘中巡查目录缺失或 JSON 无效）',
        tip_src: '数据源：D:\\股票\\股评\\盘中巡查\\<日期>\\台账_*.jsonl、线索_*.json、_loop_心跳.json · 15 秒自动刷新',
        tip_state: '个股盘中巡查：rev_intraday_loop.py 每 4 分钟一轮，源=tdx 实时四池 pools_latest（09:30–11:30/13:00–15:00）',
        tip_loop: 'loop 心跳 {hb}（pid {pid}，第 {rounds} 拍）· last_eval {last_eval} · 今日报警 {alerts} 次',
        tip_errors: '本轮 errors：{v}',
        tip_zt: '涨停：tdx 实时池（pools_latest）涨停池只数',
        tip_dt: '炸板：tdx 实时池 炸板池只数（触及涨停后打开）',
        tip_big_up: '大涨：tdx 实时池 5%+ 池只数（含涨停）',
        tip_big_down: '急拉：tdx 实时池 急拉池只数',
        tip_cand: '候选：本轮新进入候选的个股数',
        tip_fetched: '抓取：本轮实际抓取股吧页的候选数（默认每轮最多 3 只）',
        tip_unmapped: '漏归：本轮判定 local_unmapped 的候选数',
        tip_pending: '待查：本轮判定 unknown 的候选数',
      },
      en: {
        title: 'Stock patrol',
        patrol: 'Stock',
        none: 'no new lead',
        hit: 'hit {v}',
        closed: 'closed',
        off: 'offline',
        err: 'errors {v}',
        last: 'Last {v}',
        zt: 'Up-limit {v}',
        dt: 'Broken-board {v}',
        big_up: 'Big up {v}',
        big_down: 'Surge {v}',
        cand: 'Cand {v}',
        fetched: 'Fetched {v}',
        unmapped: 'Unmapped {v}',
        pending: 'Pending {v}',
        err_chip: 'Errors {v}',
        line: 'line',
        div: 'divergent',
        lead: '{name} {code} {pct} {kind}',
        more: '+{v}',
        basis: 'Basis',
        quote: 'Quote',
        no_detail: 'hit {v} (no detail)',
        stale_min: '· stale {v}m',
        stale_sec: '· stale {v}s',
        not_today: '· not today',
        dead: '· loop down',
        none_tip: 'Cannot read rev patrol outputs (missing dir or invalid JSON)',
        tip_src: 'Source: D:\\股票\\股评\\盘中巡查\\<date>\\ ledger, leads and loop heartbeat · polls every 15s',
        tip_state: 'Intraday stock patrol: rev_intraday_loop.py runs every 4 minutes on the tdx live pool file pools_latest',
        tip_loop: 'loop heartbeat {hb} (pid {pid}, round {rounds}) · last_eval {last_eval} · alerts today {alerts}',
        tip_errors: 'errors this round: {v}',
        tip_zt: 'Up-limit: stocks in the tdx live limit-up pool',
        tip_dt: 'Broken-board: stocks in the tdx live broken-board pool (touched limit-up then opened)',
        tip_big_up: 'Big up: stocks in the tdx live 5%+ pool (includes limit-up)',
        tip_big_down: 'Surge: stocks in the tdx live surge pool',
        tip_cand: 'Candidates: new stocks entering the candidate pool this round',
        tip_fetched: 'Fetched: candidates whose guba page was fetched this round (default max 3 per round)',
        tip_unmapped: 'Unmapped: candidates judged local_unmapped this round',
        tip_pending: 'Pending: candidates judged unknown this round',
      },
    };

    function isNum(v) {
      return typeof v === 'number' && Number.isFinite(v);
    }
    function roundInt(v) {
      return isNum(v) ? String(Math.round(v)) : '—';
    }
    function tradingNow() {
      const d = new Date();
      const day = d.getDay();
      if (day === 0 || day === 6) return false;
      const m = d.getHours() * 60 + d.getMinutes();
      return (m >= 570 && m < 690) || (m >= 780 && m < 900);
    }
    function clip(s, n) {
      const v = String(s == null ? '' : s);
      return v.length > n ? v.slice(0, n - 1) + '…' : v;
    }
    function mkT() {
      const zh = typeof navigator !== 'undefined' && String(navigator.language || '').toLowerCase().indexOf('zh') === 0;
      const dict = zh ? DICT.zh : DICT.en;
      return function t(key, vars) {
        const row = dict[key] !== undefined ? dict[key] : DICT.zh[key] !== undefined ? DICT.zh[key] : key;
        if (!vars) return row;
        return String(row).replace(/\{(\w+)\}/g, function (m, k) {
          return vars[k] === undefined || vars[k] === null ? m : String(vars[k]);
        });
      };
    }

    // 把 /api/rev-patrol 的快照折叠成底座规定的 StripDoc（外观全部由 dsh-strip-hub 管理）
    function buildDoc(t, snap) {
      const s = snap && typeof snap === 'object' ? snap : {};
      const loop = s.loop && typeof s.loop === 'object' ? s.loop : {};
      const tags = s.tags && typeof s.tags === 'object' ? s.tags : {};
      const leads = Array.isArray(s.leads) ? s.leads : [];
      const leadsN = isNum(s.leads_n) ? s.leads_n : 0;
      const errorsN = isNum(s.errors_n) ? s.errors_n : 0;

      let word;
      if (!s.is_today) word = t('closed');
      else if (!loop.alive) word = t('off');
      else if (!loop.in_window) word = t('closed');
      else if (errorsN > 0) word = t('err', { v: errorsN });
      else if (leadsN > 0) word = t('hit', { v: leadsN });
      else word = t('none');

      const ts = typeof s.ts === 'string' ? s.ts : '';
      const hhmmss = ts.length >= 19 ? ts.slice(11, 19) : ts.length >= 16 ? ts.slice(11, 16) : '—';
      const shownTime = s.is_today ? hhmmss : ts.length >= 16 ? ts.slice(5, 10) + ' ' + ts.slice(11, 16) : '—';

      const items = [];
      if (leadsN > 0) {
        if (!leads.length) {
          items.push({ kind: 'lead', text: clip(t('no_detail', { v: leadsN }), 160), tier: 1 });
        } else {
          leads.slice(0, 2).forEach(function (l) {
            const pct = isNum(l.pct) ? (l.pct >= 0 ? '+' : '') + l.pct.toFixed(1) + '%' : '';
            const kind = l.judge === 'line' ? t('line') : l.judge === 'divergent' ? t('div') : String(l.judge || '');
            const tipParts = [l.name + ' ' + l.code + ' ' + pct + ' ' + kind];
            if (l.note) tipParts.push(t('basis') + '：' + l.note);
            if (l.quote) tipParts.push(t('quote') + '：「' + l.quote + '」');
            items.push({
              kind: 'lead',
              text: clip(t('lead', { name: l.name, code: l.code, pct: pct, kind: kind }), 160),
              tone: isNum(l.pct) ? (l.pct >= 0 ? 'plus' : 'minus') : undefined,
              tier: 1,
              tip: clip(tipParts.join(' · '), 200),
            });
          });
          if (leadsN > 2) items.push({ kind: 'lead', text: clip(t('more', { v: leadsN - 2 }), 160), tier: 2 });
        }
      }

      items.push({ text: clip(t('zt', { v: roundInt(tags.zt) }), 160), tone: 'plus', tier: 1, tip: t('tip_zt') });
      items.push({ text: clip(t('dt', { v: roundInt(tags.dt) }), 160), tone: 'minus', tier: 1, tip: t('tip_dt') });
      items.push({ text: clip(t('big_up', { v: roundInt(tags.big_up) }), 160), tone: 'plus', tier: 2, tip: t('tip_big_up') });
      items.push({ text: clip(t('big_down', { v: roundInt(tags.big_down) }), 160), tone: 'minus', tier: 2, tip: t('tip_big_down') });
      items.push({ text: clip(t('cand', { v: roundInt(s.candidates_n) }), 160), tier: 3, tip: t('tip_cand') });
      items.push({ text: clip(t('fetched', { v: roundInt(s.fetched_n) }), 160), tier: 3, tip: t('tip_fetched') });
      items.push({ text: clip(t('unmapped', { v: roundInt(s.unmapped_n) }), 160), tier: 2, tip: t('tip_unmapped') });
      items.push({ text: clip(t('pending', { v: roundInt(s.pending_n) }), 160), tier: 2, tip: t('tip_pending') });
      if (errorsN > 0) {
        items.push({
          kind: 'lead',
          text: clip(t('err_chip', { v: errorsN }), 160),
          tone: 'warn',
          tier: 1,
          tip: clip(t('tip_errors', { v: (Array.isArray(s.errors) ? s.errors : []).join(' | ') }), 200),
        });
      }

      const age = isNum(s.age_s) ? s.age_s : null;
      const flags = [];
      if (!s.is_today) flags.push(t('not_today'));
      else {
        if (s.stale && age !== null) flags.push(age < 60 ? t('stale_sec', { v: age }) : t('stale_min', { v: Math.floor(age / 60) }));
        if (!loop.alive) flags.push(t('dead'));
      }
      const warn = !s.is_today || (tradingNow() && (s.stale || !loop.alive));

      const loopTip = t('tip_loop', {
        hb: loop.hb_ts || '—',
        pid: loop.pid === null || loop.pid === undefined ? '—' : loop.pid,
        rounds: loop.rounds === null || loop.rounds === undefined ? '—' : loop.rounds,
        last_eval: loop.last_eval || '—',
        alerts: s.alerts === null || s.alerts === undefined ? '—' : s.alerts,
      });
      const stateTip = [
        t('tip_state'),
        loopTip,
        t('tip_src'),
      ].filter(Boolean).join(' · ');

      const doc = {
        state: {
          text: clip(t('patrol') + ' ' + word, 60),
          tip: clip(stateTip, 200),
          warn: warn,
        },
        items: items,
        time: clip(t('last', { v: shownTime }), 40),
      };
      const flagText = flags.join(' ');
      if (flagText) doc.flags = clip(flagText, 120);
      return doc;
    }

    return {
      inject: ['stripHub', 'locale'],
      apply(ctx) {
        const t = mkT();
        ctx.effect(function () {
          return ctx.locale.register(NS, DICT);
        }, 'rev-patrol-strip: dictionaries');

        ctx.effect(function () {
          return ctx.stripHub.register({
            id: STRIP_ID,
            order: STRIP_ORDER,
            title: clip(t('title'), 40),
            pollMs: POLL_MS,
            load: async function (o) {
              const opts = o && typeof o === 'object' ? o : {};
              const res = await fetch(URL, {
                cache: 'no-store',
                credentials: 'same-origin',
                signal: opts.signal,
              });
              if (!res.ok) throw new Error('HTTP ' + res.status);
              const data = await res.json();
              if (!data || data.ok === false) throw new Error((data && data.error) || t('none_tip'));
              return data;
            },
            transform: function (data) {
              return buildDoc(t, data);
            },
          });
        }, 'rev-patrol-strip: strip');
      },
    };

    }

    return {
      __test__: {
        syncBuiltins, providers, builtinTemplates,
        computeResizeBounds, readUiSize, writeUiSize, RESIZE_DIRS,
        MIN_FLOAT_WIDTH, MIN_FLOAT_HEIGHT, SIZE_KEY,
      },
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.provide('stripHub', service)
        ctx.effect(() => ctx.locale.register(NS, DICT), 'strip-hub: dictionaries')
        const builtinCtx = {
          effect: (fn, label) => ctx.effect(fn, label),
          locale: ctx.locale,
          stripHub: { register: installBuiltinTemplate },
        }
        for (const make of [makeVisEnvPlugin, makeIndPatrolPlugin, makeRevPatrolPlugin]) {
          const plugin = make(require)
          if (plugin && typeof plugin.apply === 'function') plugin.apply(builtinCtx)
        }
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'strip-hub-floating-window',
          order: 60,
          locale: NS,
        }, StripHubOverlay))
        ctx.slots.inject('settings.general.group.display.item', () => ctx.slots.register({
          name: 'settings.general.group.display.item',
          id: 'strip-hub-show-window',
          order: 25,
          locale: NS,
        }, StripHubSettingsRow))
      },
    }
  },
})
