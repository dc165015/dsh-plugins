(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory()
  else root.CustomPluginsCore = factory()
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  const CUSTOM_SCOPE = '@dc165015/'
  const MAX_ERROR_CHARS = 300

  function isCustomPackageName(name) {
    return typeof name === 'string' && name.length > CUSTOM_SCOPE.length && name.startsWith(CUSTOM_SCOPE)
  }

  function localizeText(value, resolveText, fallback) {
    if (typeof value === 'string') {
      const text = value.trim()
      return text || fallback
    }
    if (value && typeof value === 'object') {
      if (typeof resolveText === 'function') {
        try {
          const resolved = resolveText(value)
          if (typeof resolved === 'string' && resolved.trim()) return resolved.trim()
        } catch {}
      }
      for (const key of ['zh', 'zh-CN', 'en']) {
        const candidate = value[key]
        if (typeof candidate === 'string' && candidate.trim()) return candidate.trim()
      }
      for (const candidate of Object.values(value)) {
        if (typeof candidate === 'string' && candidate.trim()) return candidate.trim()
      }
    }
    return fallback
  }

  function toCustomPlugin(row, resolveText) {
    if (!row || typeof row !== 'object') return null
    if (!isCustomPackageName(row.name) || row.installed !== true) return null
    const meta = row.meta && typeof row.meta === 'object' ? row.meta : {}
    const title = localizeText(meta.title, resolveText, row.name)
    let description = localizeText(meta.description, resolveText, '')
    if (!description && typeof row.description === 'string') description = row.description.trim()
    const availability = typeof row.availability === 'string' ? row.availability : 'unknown'
    return {
      name: row.name,
      version: typeof row.version === 'string' ? row.version.trim() : '',
      title,
      description,
      enabled: row.enabled === true,
      installed: true,
      availability,
      missing: availability === 'missing',
      error: Boolean(row.error),
      update: typeof row.update === 'string' ? row.update : '',
    }
  }

  function compareNames(a, b) {
    if (a.name < b.name) return -1
    if (a.name > b.name) return 1
    return 0
  }

  function toCustomPlugins(rows, resolveText) {
    if (!Array.isArray(rows)) throw new TypeError('Invalid plugin bundle response: expected an array')
    const seen = new Set()
    const items = []
    for (const row of rows) {
      const item = toCustomPlugin(row, resolveText)
      if (!item || seen.has(item.name)) continue
      seen.add(item.name)
      items.push(item)
    }
    items.sort(compareNames)
    return items
  }

  function matchesSearch(item, query) {
    const needle = typeof query === 'string' ? query.trim().toLowerCase() : ''
    if (!needle) return true
    if (!item) return false
    return [item.name, item.title, item.description]
      .some(value => typeof value === 'string' && value.toLowerCase().includes(needle))
  }

  function filterPlugins(items, query) {
    if (!Array.isArray(items)) return []
    return items.filter(item => matchesSearch(item, query))
  }

  function formatError(error) {
    let raw = error
    if (error && typeof error === 'object') raw = error.message || error.error || error.code || ''
    const text = String(raw === undefined || raw === null ? '' : raw).replace(/\s+/g, ' ').trim()
    return (text || 'Unknown error').slice(0, MAX_ERROR_CHARS)
  }

  function unwrapBundleResult(response) {
    if (Array.isArray(response)) return response
    if (response && typeof response === 'object' && typeof response.ok === 'boolean') {
      if (response.ok === true) {
        if (Array.isArray(response.value)) return response.value
        throw new TypeError('Invalid plugin bundle response: expected an array')
      }
      const error = response.error
      const code = error && typeof error === 'object' && typeof error.code === 'string' ? error.code.trim() : ''
      const message = formatError(error && typeof error === 'object' ? error : response)
      throw new Error('pluginManager.listBundles failed: ' + (code ? code + ': ' : '') + message)
    }
    throw new TypeError('Invalid plugin bundle response: expected an array')
  }

  function createController(deps) {
    const options = deps || {}
    if (typeof options.listBundles !== 'function') throw new TypeError('createController requires listBundles')
    const resolveText = typeof options.resolveText === 'function' ? options.resolveText : undefined
    const logger = options.logger
    const listeners = new Set()
    let state = Object.freeze({ status: 'idle', items: [], message: '' })
    let sequence = 0
    let disposed = false

    function emit() {
      for (const listener of Array.from(listeners)) {
        try { listener(state) } catch {}
      }
    }

    function setState(next) {
      state = Object.freeze(next)
      emit()
    }

    async function load() {
      if (disposed) return state
      const mine = ++sequence
      setState({ status: 'loading', items: state.items, message: '' })
      try {
        const response = await options.listBundles()
        const rows = unwrapBundleResult(response)
        if (disposed || mine !== sequence) return state
        const items = toCustomPlugins(rows, resolveText)
        setState({ status: 'ready', items, message: '' })
      } catch (error) {
        if (disposed || mine !== sequence) return state
        const message = formatError(error)
        setState({ status: 'error', items: [], message })
        if (logger && typeof logger.warn === 'function') {
          try { logger.warn('[custom-plugins-tab] bundle list failed: ' + message) } catch {}
        }
      }
      return state
    }

    return {
      snapshot() { return state },
      subscribe(listener) {
        if (typeof listener !== 'function') return () => {}
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
      ensure() {
        if (!disposed && state.status === 'idle') return load()
        return Promise.resolve(state)
      },
      refresh() { return load() },
      invalidate() {
        if (disposed) return state
        sequence += 1
        setState({ status: 'idle', items: [], message: '' })
        if (listeners.size > 0) return load()
        return Promise.resolve(state)
      },
      dispose() { disposed = true; sequence += 1; listeners.clear() },
    }
  }

  return {
    CUSTOM_SCOPE,
    MAX_ERROR_CHARS,
    isCustomPackageName,
    localizeText,
    toCustomPlugin,
    toCustomPlugins,
    matchesSearch,
    filterPlugins,
    formatError,
    unwrapBundleResult,
    createController,
  }
})
