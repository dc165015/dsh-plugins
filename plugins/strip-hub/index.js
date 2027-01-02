import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeStripDoc } from './lib/doc.js'
import { FEED_POLL_MS, createStripFeed } from './lib/feed.js'
import { createNativeWindowController, normalizeBounds } from './lib/native-window.js'
import { createVisEnvBuiltin, VIS_DEFAULTS } from './lib/builtins/vis.js'
import { createRevPatrolBuiltin, REV_DEFAULTS } from './lib/builtins/rev.js'
import { createIndPatrolBuiltin, IND_DEFAULTS } from './lib/builtins/ind.js'

export const name = 'strip-hub'

/** Host services this bundle needs: the HTTP route table and the global tool table. */
export const inject = ['connection', 'tools']

export const ROUTE = '/api/strip-hub'
export const STATE_VERSION = 1

/** Strip ids accepted from the tool (and from provider plugins in the browser bundle). */
export const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/

const MAX_STATE_BYTES = 512 * 1024
const MAX_ORDER = 1000
const DEFAULT_ORDER = 100
const PREFERENCE_VERSION = 2
const PREFERENCES_FILE = 'preferences.json'
export const BUILTIN_POLL_MS = 15000

/** Built-in patrol strips merged into the hub: enabled/order/title/paths are read from plugin config.builtins. */
const BUILTIN_DEFS = Object.freeze([
  {
    id: 'vis-env-strip',
    stripId: 'vis-env-strip',
    order: 5,
    defaults: VIS_DEFAULTS,
    pathKeys: ['envPath', 'cmpPath'],
    create: createVisEnvBuiltin,
  },
  {
    id: 'ind-patrol-strip',
    stripId: 'ind-patrol-strip',
    order: 20,
    defaults: IND_DEFAULTS,
    pathKeys: ['dataDir'],
    create: createIndPatrolBuiltin,
  },
  {
    id: 'rev-patrol-strip',
    stripId: 'rev-patrol',
    order: 40,
    defaults: REV_DEFAULTS,
    pathKeys: ['patrolRoot'],
    create: createRevPatrolBuiltin,
  },
])

export const DEFAULT_BUILTINS = Object.freeze(Object.fromEntries(BUILTIN_DEFS.map((def) => [
  def.id,
  Object.freeze({ enabled: true, order: def.order, title: '', ...def.defaults }),
])))

/** The state file shared with every DSH session on this machine. */
export function defaultStateFile() {
  return join(homedir(), '.dsh', 'strip-hub', 'strips.json')
}

/** Default host-level display preferences for the floating strip hub. */
export function defaultPreferencesFile() {
  return join(homedir(), '.dsh', 'strip-hub', PREFERENCES_FILE)
}

/** Display preferences for the patrol window. v1 files migrate by filling defaults. */
export function emptyPreferences() {
  return { version: PREFERENCE_VERSION, floatingWindow: true, pinned: true, collapsed: false, bounds: null }
}

function normalizePreferences(raw, fallbackFloating = true) {
  const src = isObject(raw) ? raw : {}
  return {
    version: PREFERENCE_VERSION,
    floatingWindow: typeof src.floatingWindow === 'boolean' ? src.floatingWindow : fallbackFloating,
    pinned: typeof src.pinned === 'boolean' ? src.pinned : true,
    collapsed: src.collapsed === true,
    bounds: normalizeBounds(src.bounds),
  }
}

/** Read the floating-window preferences; missing or corrupt files fall back to defaults. */
export async function readPreferences(file) {
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch {
    return emptyPreferences()
  }
  if (text.length > MAX_STATE_BYTES) return emptyPreferences()
  try {
    return normalizePreferences(JSON.parse(text.replace(/^\uFEFF/, '')), true)
  } catch {
    return emptyPreferences()
  }
}

/** Persist display preferences and return the normalized stored document. */
export async function writePreferences(file, value) {
  if (!isObject(value) || typeof value.floatingWindow !== 'boolean') {
    throw new Error('floatingWindow must be a boolean.')
  }
  const preferences = normalizePreferences(value, true)
  await writeState(file, preferences)
  return preferences
}

function emptyState() {
  return { version: STATE_VERSION, strips: {} }
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Resolve config.builtins into a complete, validated per-strip configuration. */
export function resolveBuiltinConfig(raw) {
  const source = isObject(raw) ? raw : {}
  const result = {}
  for (const def of BUILTIN_DEFS) {
    const provided = isObject(source[def.id]) ? source[def.id] : {}
    let order = def.order
    try {
      order = normalizeOrder(provided.order, def.order)
    } catch {
      order = def.order
    }
    let title = typeof provided.title === 'string' ? provided.title.trim().slice(0, 40) : ''
    // Retire the legacy brand prefix on the stock patrol title while keeping
    // the configured strip id / data route unchanged.
    if (def.id === 'rev-patrol-strip') {
      title = title.replace(/^Rev(?:\s+|$)/i, '').trim()
    }
    const config = { enabled: provided.enabled !== false, order, title, ...def.defaults }
    for (const key of def.pathKeys) {
      if (typeof provided[key] === 'string' && provided[key].trim()) config[key] = provided[key].trim()
    }
    result[def.id] = config
  }
  return result
}

/** Instantiate the enabled built-in patrol strips and their data routes. */
export function createBuiltinRuntime(config = {}) {
  const resolved = resolveBuiltinConfig(config && config.builtins)
  const entries = []
  for (const def of BUILTIN_DEFS) {
    const opts = resolved[def.id]
    if (!opts.enabled) continue
    const builtin = def.create(opts)
    const handler = typeof builtin === 'function' ? builtin : builtin.handler
    if (typeof handler !== 'function') throw new Error('built-in strip factory did not return a handler: ' + def.id)
    entries.push({
      id: def.id,
      stripId: def.stripId,
      order: opts.order,
      title: opts.title,
      pollMs: BUILTIN_POLL_MS,
      route: `${ROUTE}/data/${def.id}`,
      handler,
    })
  }
  return entries
}

export function builtinDescriptors(entries) {
  return (Array.isArray(entries) ? entries : []).map((entry) => ({
    id: entry.id,
    stripId: entry.stripId,
    order: entry.order,
    title: entry.title,
    pollMs: entry.pollMs,
    url: entry.route,
  }))
}

function normalizeOrder(value, fallback) {
  if (value === undefined || value === null) return fallback
  const n = Number(value)
  if (!Number.isFinite(n)) throw new Error('order must be a finite number between 0 and 1000.')
  return Math.min(MAX_ORDER, Math.max(0, Math.trunc(n)))
}

/** Bring a persisted (possibly hand-edited) state into the expected shape. */
function normalizeState(raw) {
  const state = emptyState()
  if (!isObject(raw) || !isObject(raw.strips)) return state
  for (const [key, entry] of Object.entries(raw.strips)) {
    if (!ID_PATTERN.test(key) || !isObject(entry)) continue
    let doc
    try {
      doc = normalizeStripDoc(entry.doc)
    } catch {
      continue
    }
    const title = typeof entry.title === 'string' && entry.title.trim() ? entry.title.trim().slice(0, 40) : (doc.title || key)
    let order = DEFAULT_ORDER
    try {
      order = normalizeOrder(entry.order, DEFAULT_ORDER)
    } catch {
      order = DEFAULT_ORDER
    }
    const updatedAt = typeof entry.updatedAt === 'string' ? entry.updatedAt : ''
    state.strips[key] = { id: key, title, order, doc, updatedAt }
  }
  return state
}

export async function readState(file) {
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch {
    return emptyState()
  }
  if (text.length > MAX_STATE_BYTES) return emptyState()
  try {
    return normalizeState(JSON.parse(text.replace(/^\uFEFF/, '')))
  } catch {
    return emptyState()
  }
}

async function writeState(file, state) {
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  await writeFile(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8')
  try {
    await rename(tmp, file)
  } catch (error) {
    await unlink(tmp).catch(() => {})
    throw error
  }
}

/** Summary rows sent to the browser (full documents included; the client sanitizes again). */
export function summaries(state) {
  return Object.values(state.strips)
    .sort((a, b) => (a.order - b.order) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((entry) => ({ id: entry.id, title: entry.title, order: entry.order, doc: entry.doc, updatedAt: entry.updatedAt }))
}

/**
 * Apply one `strip_hub` tool action against a state file.
 * Exported so selftest can drive it without a running Host.
 *
 * @param {string} stateFile
 * @param {{ action?: string, id?: string, order?: number, doc?: unknown }} args
 */
export async function runStripHubAction(stateFile, args = {}) {
  const action = typeof args.action === 'string' ? args.action.trim() : args.action
  const state = await readState(stateFile)
  if (action === 'list') return { ok: true, strips: summaries(state) }
  if (action !== 'set' && action !== 'remove') throw new Error("action must be 'set', 'remove' or 'list'.")
  const id = typeof args.id === 'string' ? args.id.trim() : args.id
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
    throw new Error('id must match ^[a-z0-9][a-z0-9-]{0,31}$ (lowercase letters, digits and dashes).')
  }
  if (action === 'remove') {
    const removed = Boolean(state.strips[id])
    if (removed) {
      delete state.strips[id]
      await writeState(stateFile, state)
    }
    return { ok: true, removed, strips: summaries(state) }
  }
  const doc = normalizeStripDoc(args.doc)
  const previous = state.strips[id]
  const order = normalizeOrder(args.order, previous ? previous.order : DEFAULT_ORDER)
  const title = doc.title || (previous && previous.title) || id
  if (!doc.title) delete doc.title
  state.strips[id] = { id, title, order, doc, updatedAt: new Date().toISOString() }
  await writeState(stateFile, state)
  return { ok: true, strips: summaries(state) }
}

const OUTPUT = {
  schema: { type: 'object', additionalProperties: true, properties: {} },
  render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
}

function toolDefinition(stateFile) {
  return {
    name: 'strip_hub',
    description:
      'Insert, update, remove or list a strip in the DSH strip hub (the rows shown at the very top of every conversation view). ' +
      'A strip is a one-line status document: state (required) plus optional item chips, a time label and a muted flags suffix. ' +
      'action="set" writes id + order + doc; action="remove" deletes id; action="list" returns every strip currently stored. ' +
      'The hub layout and look are fixed (one row, state chip, chips/leads/groups, time, flags); no HTML or CSS is accepted. ' +
      'Provider plugins register through ctx.stripHub.register(id, order, title, load, transform) instead — see the plugin guide. ' +
      'Text limits: state.text <= 60, item text <= 160, tip <= 200, label <= 40, time <= 40, flags <= 120, at most 24 items and 6 items per group.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['set', 'remove', 'list'], description: 'set, remove or list.' },
        id: { type: 'string', description: 'Strip id for set/remove: ^[a-z0-9][a-z0-9-]{0,31}$.' },
        order: { type: 'number', description: 'Row order (0-1000, default 100; smaller is higher). Kept when omitted on set.' },
        doc: {
          type: 'object',
          additionalProperties: true,
          description: 'Strip document for set.',
          properties: {
            title: { type: 'string', description: 'Failure/row name (<= 40 chars).' },
            state: {
              type: 'object',
              properties: {
                text: { type: 'string', description: 'Required state chip text (<= 60 chars).' },
                tip: { type: 'string', description: 'Hover text (<= 200 chars).' },
                warn: { type: 'boolean', description: 'Paint the state chip (and flags) as a warning.' },
              },
              required: ['text'],
            },
            items: {
              type: 'array',
              description: 'Chips, leads and label groups (<= 24).',
              items: {
                type: 'object',
                additionalProperties: true,
                properties: {
                  kind: { type: 'string', enum: ['chip', 'lead', 'group'] },
                  text: { type: 'string' },
                  tone: { type: 'string', enum: ['plus', 'minus', 'warn'] },
                  tier: { type: 'integer', enum: [1, 2, 3] },
                  tip: { type: 'string' },
                  label: { type: 'string' },
                  items: { type: 'array' },
                },
              },
            },
            time: { type: 'string', description: 'Time label at the row end (<= 40 chars).' },
            flags: { type: 'string', description: 'Muted suffix text (<= 120 chars).' },
          },
        },
      },
    },
    output: OUTPUT,
    timeoutMs: 15000,
    async execute(args) {
      return runStripHubAction(stateFile, args || {})
    },
  }
}

async function readHandler(stateFile, builtinEntries = [], preferencesFile = defaultPreferencesFile(), nativeState = null) {
  try {
    const state = await readState(stateFile)
    const preferences = await readPreferences(preferencesFile)
    return Response.json(
      {
        ok: true,
        version: STATE_VERSION,
        strips: summaries(state),
        builtins: builtinDescriptors(builtinEntries),
        preferences,
        nativeWindow: nativeState || { available: false, active: false },
      },
      { headers: { 'cache-control': 'no-store' } },
    )
  } catch (error) {
    return Response.json(
      { ok: false, error: String((error && error.message) || error) },
      { status: 500, headers: { 'cache-control': 'no-store' } },
    )
  }
}

export function normalizePreferenceBody(raw) {
  if (!isObject(raw) || typeof raw.floatingWindow !== 'boolean') {
    throw new Error('POST /api/strip-hub/preferences expects JSON { floatingWindow: boolean }.')
  }
  return raw.floatingWindow
}

async function preferencesHandler(request, preferencesFile, pendingWrite, controller, feed) {
  try {
    const raw = await request.json()
    const floatingWindow = normalizePreferenceBody(raw)
    const run = pendingWrite.tail.then(async () => {
      const current = await readPreferences(preferencesFile)
      const next = await writePreferences(preferencesFile, { ...current, floatingWindow })
      if (next.floatingWindow) {
        if (feed) feed.start()
        if (controller) controller.start(next)
      } else {
        if (controller) controller.stop()
        if (feed) feed.stop()
      }
      return next
    })
    pendingWrite.tail = run.catch(() => {})
    const preferences = await run
    return Response.json({ ok: true, preferences, nativeWindow: controller ? controller.status() : { available: false, active: false } }, { headers: { 'cache-control': 'no-store' } })
  } catch (error) {
    const status = error instanceof SyntaxError || /floatingWindow must be|expects JSON/.test(String(error && error.message)) ? 400 : 500
    return Response.json(
      { ok: false, error: String((error && error.message) || error) },
      { status, headers: { 'cache-control': 'no-store' } },
    )
  }
}

export function apply(ctx, config) {
  const stateFile = (config && typeof config.stateFile === 'string' && config.stateFile.trim()) || defaultStateFile()
  const preferencesFile = (config && typeof config.preferencesFile === 'string' && config.preferencesFile.trim())
    || (config && typeof config.stateFile === 'string' && config.stateFile.trim() ? join(dirname(stateFile), PREFERENCES_FILE) : defaultPreferencesFile())
  const pendingWrite = { tail: Promise.resolve() }
  const builtinEntries = createBuiltinRuntime(config)
  const nativeEnabled = !(config && config.nativeWindow === false)
  const pluginRoot = dirname(fileURLToPath(import.meta.url))

  const queuePreferences = (mutator) => {
    const run = pendingWrite.tail.then(async () => {
      const current = await readPreferences(preferencesFile)
      const patch = await mutator(current)
      if (!patch) return current
      return writePreferences(preferencesFile, { ...current, ...patch })
    })
    pendingWrite.tail = run.catch(() => {})
    return run
  }

  let controller = null
  const feed = createStripFeed({
    stateFile,
    builtinEntries,
    readState,
    summaries,
    pollMs: BUILTIN_POLL_MS || FEED_POLL_MS,
    onUpdate: (nextFeed) => {
      if (controller) controller.updateFeed(nextFeed)
    },
  })

  if (nativeEnabled) {
    controller = createNativeWindowController({
      pluginRoot,
      enabled: process.platform === 'win32',
      onPreferences: (patch) => {
        queuePreferences(() => patch).catch(() => {})
        if (patch && patch.floatingWindow === true) feed.start()
        else if (patch && patch.floatingWindow === false) feed.stop()
      },
    })
  }

  const nativeInfo = () => (controller ? controller.status() : { available: false, active: false })

  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: ROUTE,
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: () => readHandler(stateFile, builtinEntries, preferencesFile, nativeInfo()),
      }),
    'strip-hub: /api/strip-hub',
  )

  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: ROUTE + '/preferences',
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: (request) => preferencesHandler(request, preferencesFile, pendingWrite, controller, feed),
      }),
    'strip-hub: /api/strip-hub/preferences',
  )

  for (const entry of builtinEntries) {
    ctx.effect(
      () =>
        ctx.connection.fetch.register({
          path: entry.route,
          methods: ['GET'],
          requestBody: 'buffered',
          fetch: entry.handler,
        }),
      'strip-hub: ' + entry.route,
    )
  }

  ctx.effect(
    () => {
      let cancelled = false
      if (controller && controller.enabled) {
        void (async () => {
          try {
            const prefs = await readPreferences(preferencesFile)
            if (!cancelled && prefs.floatingWindow) {
              feed.start()
              controller.start(prefs)
            }
          } catch {
            /* GET exposes native window state and errors */
          }
        })()
      }
      return () => {
        cancelled = true
        if (controller) {
          feed.stop()
          controller.stop()
        }
      }
    },
    'strip-hub: patrol feed and native window',
  )

  ctx.effect(() => ctx.tools.register(toolDefinition(stateFile)), 'strip-hub: strip_hub tool')
}
