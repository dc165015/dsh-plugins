import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'

const READY_TIMEOUT_MS = 20000
const STOP_GRACE_MS = 800
const DEFAULT_WIDTH = 760
const DEFAULT_HEIGHT = 380

export function helperScriptPath(pluginRoot) {
  return join(pluginRoot, 'native', 'patrol-window.ps1')
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function normalizeBounds(raw) {
  if (!isObject(raw)) return null
  const x = Number(raw.x)
  const y = Number(raw.y)
  const width = Number(raw.width)
  const height = Number(raw.height)
  if (![x, y, width, height].every(Number.isFinite)) return null
  if (width < 320 || height < 140 || width > 10000 || height > 10000) return null
  if (Math.abs(x) > 100000 || Math.abs(y) > 100000) return null
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) }
}

export function helperPreferences(preferences) {
  const source = isObject(preferences) ? preferences : {}
  return {
    version: 2,
    floatingWindow: source.floatingWindow !== false,
    pinned: source.pinned !== false,
    collapsed: source.collapsed === true,
    bounds: normalizeBounds(source.bounds),
  }
}

function helperFeed(feed) {
  if (!isObject(feed) || !Array.isArray(feed.entries)) return { version: 1, entries: [] }
  return feed
}

/**
 * Owns the detached Windows patrol-window helper process and speaks its
 * newline-delimited JSON protocol. It never touches the browser overlay; the
 * browser overlay is only hidden while this controller reports active=true.
 */
export function createNativeWindowController(options = {}) {
  const pluginRoot = options.pluginRoot || dirname(fileURLToPath(import.meta.url))
  const enabled = options.enabled !== false && (options.platform || process.platform) === 'win32'
  const scriptPath = options.scriptPath || helperScriptPath(pluginRoot)
  const spawnImpl = options.spawn || spawn
  const onPreferences = typeof options.onPreferences === 'function' ? options.onPreferences : () => {}
  const timeoutMs = Number.isFinite(options.readyTimeoutMs) && options.readyTimeoutMs > 0 ? options.readyTimeoutMs : READY_TIMEOUT_MS
  const graceMs = Number.isFinite(options.stopGraceMs) && options.stopGraceMs >= 0 ? options.stopGraceMs : STOP_GRACE_MS
  let child = null
  let token = ''
  let ready = false
  let error = ''
  let stderrText = ''
  let stdoutBuffer = ''
  let readyTimer = null
  let killTimer = null
  let intentionalStop = false
  let prefs = helperPreferences({ floatingWindow: true })
  let latestFeed = { version: 1, entries: [] }
  const powershell = options.powershellPath || 'powershell.exe'

  function clearTimers() {
    if (readyTimer) clearTimeout(readyTimer)
    readyTimer = null
    if (killTimer) clearTimeout(killTimer)
    killTimer = null
  }

  function writeLine(message) {
    if (!child || !child.stdin || child.stdin.destroyed || !child.stdin.writable) return false
    try {
      child.stdin.write(JSON.stringify(message) + '\n')
      return true
    } catch {
      return false
    }
  }

  function sendPreferencesPatch(patch) {
    if (!isObject(patch)) return
    const next = {}
    if (typeof patch.bounds !== 'undefined') {
      const bounds = normalizeBounds(patch.bounds)
      if (bounds) next.bounds = bounds
    }
    if (typeof patch.pinned === 'boolean') next.pinned = patch.pinned
    if (typeof patch.collapsed === 'boolean') next.collapsed = patch.collapsed
    if (typeof patch.floatingWindow === 'boolean') next.floatingWindow = patch.floatingWindow
    if (Object.keys(next).length) {
      prefs = helperPreferences({ ...prefs, ...next })
      try { onPreferences(next) } catch { /* persistence callback errors must not break the window */ }
    }
  }

  function handleEvent(event) {
    if (!isObject(event) || event.token !== token) return
    const type = String(event.type || '')
    if (type === 'ready') {
      ready = true
      if (readyTimer) clearTimeout(readyTimer)
      readyTimer = null
      error = ''
      sendPreferencesPatch({ bounds: event.bounds, pinned: event.pinned, collapsed: event.collapsed })
    } else if (type === 'moved' || type === 'resized') {
      const patch = { bounds: event.bounds }
      if (typeof event.pinned === 'boolean') patch.pinned = event.pinned
      sendPreferencesPatch(patch)
    } else if (type === 'pinned') {
      sendPreferencesPatch({ pinned: event.pinned })
    } else if (type === 'collapsed' || type === 'expanded') {
      const patch = { collapsed: type === 'collapsed', bounds: event.bounds }
      if (typeof event.pinned === 'boolean') patch.pinned = event.pinned
      sendPreferencesPatch(patch)
    } else if (type === 'closed') {
      sendPreferencesPatch({ floatingWindow: false })
      stop()
    } else if (type === 'error') {
      error = String(event.message || 'native patrol window helper error').slice(0, 500)
    }
  }

  function handleStdout(chunk) {
    stdoutBuffer += String(chunk || '')
    let index
    while ((index = stdoutBuffer.indexOf('\n')) >= 0) {
      const line = stdoutBuffer.slice(0, index).trim()
      stdoutBuffer = stdoutBuffer.slice(index + 1)
      if (!line) continue
      try { handleEvent(JSON.parse(line)) } catch { /* ignore non-JSON helper output */ }
    }
    if (stdoutBuffer.length > 1024 * 1024) stdoutBuffer = ''
  }

  function start(preferences) {
    if (!enabled) return false
    prefs = helperPreferences(preferences)
    if (prefs.floatingWindow === false) return false
    if (!existsSync(scriptPath)) {
      error = 'native patrol window helper script is missing'
      return false
    }
    stop()
    intentionalStop = false
    error = ''
    stderrText = ''
    stdoutBuffer = ''
    ready = false
    token = randomUUID()
    let proc
    try {
      proc = spawnImpl(powershell, ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', scriptPath], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      })
    } catch (spawnError) {
      error = String((spawnError && spawnError.message) || spawnError)
      return false
    }
    child = proc
    const localToken = token
    const isCurrent = () => child === proc && token === localToken
    if (proc.stdout && typeof proc.stdout.on === 'function') proc.stdout.on('data', (chunk) => { if (isCurrent()) handleStdout(chunk) })
    if (proc.stderr && typeof proc.stderr.on === 'function') {
      proc.stderr.on('data', (chunk) => { if (isCurrent() && stderrText.length < 8192) stderrText += String(chunk || '') })
    }
    proc.on('error', (procError) => {
      if (!isCurrent()) return
      error = String((procError && procError.message) || procError).slice(0, 500)
    })
    proc.on('exit', (code, signal) => {
      if (!isCurrent()) return
      clearTimers()
      const wasIntentional = intentionalStop
      child = null
      ready = false
      if (!wasIntentional) {
        const detail = stderrText.trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' | ')
        if (!error) error = detail || ('native patrol window helper exited (code ' + String(code) + ', signal ' + String(signal) + ')')
        else if (detail) error = (error + ' | ' + detail).slice(0, 500)
      }
    })
    if (proc.stdin && typeof proc.stdin.on === 'function') proc.stdin.on('error', () => {})
    readyTimer = setTimeout(() => {
      if (!isCurrent() || ready) return
      error = 'native patrol window helper did not become ready in time'
      try { proc.kill() } catch { /* ignore kill errors */ }
    }, timeoutMs)
    if (typeof readyTimer.unref === 'function') readyTimer.unref()
    latestFeed = helperFeed(latestFeed)
    writeLine({ type: 'init', token, preferences: prefs, feed: latestFeed })
    return true
  }

  function stop() {
    const proc = child
    if (!proc) {
      clearTimers()
      ready = false
      return
    }
    intentionalStop = true
    clearTimers()
    try { writeLine({ type: 'stop' }) } catch { /* ignore */ }
    try {
      if (proc.stdin && !proc.stdin.destroyed) proc.stdin.end()
    } catch { /* ignore */ }
    killTimer = setTimeout(() => {
      try { proc.kill() } catch { /* ignore */ }
    }, graceMs)
    if (typeof killTimer.unref === 'function') killTimer.unref()
    child = null
    ready = false
  }

  function updateFeed(feed) {
    latestFeed = helperFeed(feed)
    if (child && ready) writeLine({ type: 'feed', token, feed: latestFeed })
  }

  function status() {
    const result = { available: enabled, active: Boolean(child), pinned: prefs.pinned, collapsed: prefs.collapsed }
    if (error) result.error = error
    return result
  }

  function dispose() {
    stop()
  }

  return { start, stop, updateFeed, status, dispose, enabled, _prefs: () => prefs }
}
