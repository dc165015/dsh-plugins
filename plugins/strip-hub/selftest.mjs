#!/usr/bin/env node
/**
 * Selftest for dsh-strip-hub: the strict strip document validator (lib/doc.js) and the
 * strip_hub tool implementation (runStripHubAction against a temporary state file).
 * Run: node selftest.mjs
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { normalizeStripDoc, LIMITS } from './lib/doc.js'
import { runStripHubAction, readState, defaultStateFile, defaultPreferencesFile, readPreferences, writePreferences, ID_PATTERN, resolveBuiltinConfig, createBuiltinRuntime, builtinDescriptors, apply, DEFAULT_BUILTINS } from './index.js'
import { createStripFeed, buildFeed, transformVis, transformInd, transformRev, FEED_VERSION, FEED_POLL_MS } from './lib/feed.js'
import { createNativeWindowController, helperPreferences, normalizeBounds, helperScriptPath } from './lib/native-window.js'
import { EventEmitter } from 'node:events'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

let passed = 0
const tests = []
function test(name, fn) { tests.push([name, fn]) }

function throws(fn, pattern) {
  assert.throws(fn, (error) => {
    assert.match(String(error && error.message), pattern)
    return true
  })
}

test('normalizeStripDoc keeps a full document and drops unknown fields', () => {
  const doc = normalizeStripDoc({
    title: '  中观巡检条  ',
    state: { text: ' 板块 运行中 ', tip: '最近扫描 14:32', warn: true },
    items: [
      { kind: 'lead', text: '最强 银行 +2.3%', tone: 'plus', tier: 1, tip: '最强' },
      { text: '宽 12.3%', tone: 'minus', tier: 2, unknown: true },
      { kind: 'group', label: '一拍', items: [{ text: '银行 +2.3%', tone: 'plus' }, { text: '地产 -0.5%', tone: 'minus', tier: 3 }] },
    ],
    time: '最近 14:32',
    flags: '·停更 30 秒',
    extra: 'dropped',
  })
  assert.deepEqual(doc.state, { text: '板块 运行中', tip: '最近扫描 14:32', warn: true })
  assert.equal(doc.title, '中观巡检条')
  assert.equal(doc.time, '最近 14:32')
  assert.equal(doc.flags, '·停更 30 秒')
  assert.equal(doc.extra, undefined)
  assert.equal(doc.items.length, 3)
  assert.deepEqual(doc.items[0], { kind: 'lead', text: '最强 银行 +2.3%', tone: 'plus', tier: 1, tip: '最强' })
  assert.deepEqual(doc.items[1], { kind: 'chip', text: '宽 12.3%', tone: 'minus', tier: 2 })
  assert.deepEqual(doc.items[2], { kind: 'group', label: '一拍', items: [
    { kind: 'chip', text: '银行 +2.3%', tone: 'plus' },
    { kind: 'chip', text: '地产 -0.5%', tone: 'minus', tier: 3 },
  ] })
})

test('normalizeStripDoc: state is required and limited', () => {
  throws(() => normalizeStripDoc({}), /doc.state is required/)
  throws(() => normalizeStripDoc({ state: {} }), /doc\.state\.text/)
  throws(() => normalizeStripDoc({ state: { text: '   ' } }), /doc\.state\.text/)
  throws(() => normalizeStripDoc({ state: { text: 'x'.repeat(LIMITS.stateText + 1) } }), /doc\.state\.text is longer/)
  const doc = normalizeStripDoc({ state: { text: 'ok' } })
  assert.deepEqual(doc.state, { text: 'ok' })
  assert.deepEqual(doc.items, [])
})

test('normalizeStripDoc: item limits and shapes', () => {
  const base = { state: { text: 'ok' } }
  throws(() => normalizeStripDoc({ ...base, items: 'nope' }), /doc\.items must be an array/)
  throws(() => normalizeStripDoc({ ...base, items: new Array(LIMITS.items + 1).fill({ text: 'x' }) }), /more than 24/)
  throws(() => normalizeStripDoc({ ...base, items: [{ text: '' }] }), /doc\.items\[0\]\.text/)
  throws(() => normalizeStripDoc({ ...base, items: [{ text: 'x'.repeat(LIMITS.itemText + 1) }] }), /is longer/)
  throws(() => normalizeStripDoc({ ...base, items: [{ kind: 'bogus', text: 'x' }] }), /kind must be chip/)
  throws(() => normalizeStripDoc({ ...base, items: [{ text: 'x', tone: 'loud' }] }), /tone must be plus/)
  throws(() => normalizeStripDoc({ ...base, items: [{ text: 'x', tier: 4 }] }), /tier must be 1, 2 or 3/)
  throws(() => normalizeStripDoc({ ...base, items: [{ kind: 'group', label: '' }] }), /label is required/)
  throws(() => normalizeStripDoc({ ...base, items: [{ kind: 'group', label: 'g', items: new Array(LIMITS.groupItems + 1).fill({ text: 'x' }) }] }), /more than 6/)
  throws(() => normalizeStripDoc({ ...base, items: [{ kind: 'group', label: 'g', items: [{ kind: 'group', label: 'h', items: [] }] }] }), /cannot contain another group/)
  throws(() => normalizeStripDoc({ ...base, time: 't'.repeat(LIMITS.time + 1) }), /doc\.time is longer/)
  throws(() => normalizeStripDoc({ ...base, flags: 'f'.repeat(LIMITS.flags + 1) }), /doc\.flags is longer/)
  throws(() => normalizeStripDoc({ ...base, title: 'n'.repeat(LIMITS.title + 1) }), /doc\.title is longer/)
})

test('strip_hub tool: set / list / update / remove against a temporary state file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'strip-hub-'))
  const file = join(dir, 'strips.json')
  try {
    const empty = await runStripHubAction(file, { action: 'list' })
    assert.deepEqual(empty, { ok: true, strips: [] })

    const first = await runStripHubAction(file, {
      action: 'set', id: 'my-patrol', order: 30,
      doc: { state: { text: '巡检 运行中' }, items: [{ text: '最新一拍 14:32' }], time: '最近 14:32' },
    })
    assert.equal(first.ok, true)
    assert.equal(first.strips.length, 1)
    assert.equal(first.strips[0].id, 'my-patrol')
    assert.equal(first.strips[0].order, 30)
    assert.equal(first.strips[0].title, 'my-patrol')

    await runStripHubAction(file, { action: 'set', id: 'zz-second', doc: { state: { text: '第二行' } } })
    const listed = await runStripHubAction(file, { action: 'list' })
    assert.deepEqual(listed.strips.map((s) => s.id), ['my-patrol', 'zz-second'])
    assert.equal(listed.strips[1].order, 100)

    // omitting order keeps the previously stored order; omitting title keeps the old one
    await runStripHubAction(file, { action: 'set', id: 'my-patrol', doc: { title: '我的巡检条', state: { text: '巡检 休市', warn: true } } })
    const updated = await runStripHubAction(file, { action: 'list' })
    assert.equal(updated.strips[0].order, 30)
    assert.equal(updated.strips[0].title, '我的巡检条')
    assert.equal(updated.strips[0].doc.state.warn, true)

    const persisted = JSON.parse(await readFile(file, 'utf8'))
    assert.equal(persisted.version, 1)
    assert.equal(persisted.strips['my-patrol'].order, 30)

    const reloaded = await readState(file)
    assert.equal(Object.keys(reloaded.strips).length, 2)

    const removed = await runStripHubAction(file, { action: 'remove', id: 'my-patrol' })
    assert.equal(removed.removed, true)
    assert.deepEqual(removed.strips.map((s) => s.id), ['zz-second'])
    const removedAgain = await runStripHubAction(file, { action: 'remove', id: 'my-patrol' })
    assert.equal(removedAgain.removed, false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('strip_hub tool: input validation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'strip-hub-'))
  const file = join(dir, 'strips.json')
  try {
    await assert.rejects(() => runStripHubAction(file, { action: 'edit', id: 'a' }), /action must be 'set', 'remove' or 'list'/)
    await assert.rejects(() => runStripHubAction(file, { action: 'set', id: 'Bad_Id', doc: { state: { text: 'x' } } }), /id must match/)
    await assert.rejects(() => runStripHubAction(file, { action: 'set', id: 'a'.repeat(33), doc: { state: { text: 'x' } } }), /id must match/)
    await assert.rejects(() => runStripHubAction(file, { action: 'set', id: 'ok', doc: { state: {} } }), /doc\.state\.text/)
    await assert.rejects(() => runStripHubAction(file, { action: 'set', id: 'ok', order: 'big', doc: { state: { text: 'x' } } }), /order must be a finite number/)
    assert.equal(ID_PATTERN.test('a-b'), true)
    assert.equal(ID_PATTERN.test('A'), false)
    assert.match(defaultStateFile(), /strip-hub[\\/]strips\.json$/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('floating-window preference: defaults, migration, validation, persistence and HTTP route', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'strip-hub-prefs-'))
  const stateFile = join(dir, 'strips.json')
  const preferencesFile = join(dir, 'preferences.json')
  const defaultPrefs = { version: 2, floatingWindow: true, pinned: true, collapsed: false, bounds: null }
  try {
    assert.match(defaultPreferencesFile(), /strip-hub[\\/]preferences\.json$/)
    assert.deepEqual(await readPreferences(preferencesFile), defaultPrefs)
    assert.deepEqual(await writePreferences(preferencesFile, { floatingWindow: false }), { ...defaultPrefs, floatingWindow: false })
    assert.deepEqual(await readPreferences(preferencesFile), { ...defaultPrefs, floatingWindow: false })
    await assert.rejects(() => writePreferences(preferencesFile, { floatingWindow: 'no' }), /floatingWindow must be a boolean/)
    assert.equal((await readPreferences(preferencesFile)).floatingWindow, false)

    await writeFile(preferencesFile, '{broken', 'utf8')
    assert.deepEqual(await readPreferences(preferencesFile), defaultPrefs)
    await writeFile(preferencesFile, JSON.stringify({ version: 1, floatingWindow: 'no' }), 'utf8')
    assert.deepEqual(await readPreferences(preferencesFile), defaultPrefs)
    // v1 preferences migrate in place, preserving floatingWindow
    await writeFile(preferencesFile, JSON.stringify({ version: 1, floatingWindow: false }), 'utf8')
    assert.deepEqual(await readPreferences(preferencesFile), { ...defaultPrefs, floatingWindow: false })

    const stored = { version: 2, floatingWindow: true, pinned: false, collapsed: true, bounds: { x: 10, y: 20, width: 500, height: 300 } }
    await writeFile(preferencesFile, JSON.stringify(stored), 'utf8')
    assert.deepEqual(await readPreferences(preferencesFile), stored)

    const routes = []
    const fakeCtx = {
      effect(fn) { return fn() },
      connection: { fetch: { register(route) { routes.push(route); return () => {} } } },
      tools: { register() { return () => {} } },
    }
    apply(fakeCtx, { stateFile, nativeWindow: false, builtins: { 'vis-env-strip': { enabled: false }, 'ind-patrol-strip': { enabled: false }, 'rev-patrol-strip': { enabled: false } } })
    assert.deepEqual(routes.map((r) => r.path), ['/api/strip-hub', '/api/strip-hub/preferences'])
    assert.deepEqual(routes[1].methods, ['POST'])
    assert.equal(routes[1].requestBody, 'buffered')

    const initial = await routes[0].fetch().then((r) => r.json())
    assert.equal(initial.ok, true)
    assert.deepEqual(initial.preferences, stored)
    assert.deepEqual(initial.nativeWindow, { available: false, active: false })

    const post = (body) => routes[1].fetch(new Request('http://localhost/api/strip-hub/preferences', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body),
    }))
    const saved = await post({ floatingWindow: false })
    assert.equal(saved.status, 200)
    const savedPayload = await saved.json()
    assert.deepEqual(savedPayload.preferences, { ...stored, floatingWindow: false })
    assert.deepEqual(savedPayload.nativeWindow, { available: false, active: false })
    // toggling visibility never resets pin state, collapsed state or bounds
    assert.deepEqual(await readPreferences(preferencesFile), { ...stored, floatingWindow: false })
    assert.equal((await routes[0].fetch().then((r) => r.json())).preferences.floatingWindow, false)

    const reopened = await post({ floatingWindow: true })
    assert.equal(reopened.status, 200)
    assert.deepEqual((await reopened.json()).preferences, stored)

    const invalid = await post({ floatingWindow: 'off' })
    assert.equal(invalid.status, 400)
    assert.equal((await invalid.json()).ok, false)
    assert.equal((await post('{bad')).status, 400)
    assert.equal((await post({ floatingWindow: false, pinned: false })).status, 200)
    // only floatingWindow is accepted from POST; other fields in the body are ignored
    assert.deepEqual(await readPreferences(preferencesFile), { ...stored, floatingWindow: false })

    // preference writes stay separate from the strip document state
    assert.equal((await readState(stateFile)).strips && Object.keys((await readState(stateFile)).strips).length, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})


test('built-in config: defaults, overrides, validation and routes', async () => {
  assert.deepEqual(Object.keys(DEFAULT_BUILTINS), ['vis-env-strip', 'ind-patrol-strip', 'rev-patrol-strip'])
  assert.equal(DEFAULT_BUILTINS['vis-env-strip'].enabled, true)
  assert.equal(DEFAULT_BUILTINS['ind-patrol-strip'].order, 20)
  assert.equal(DEFAULT_BUILTINS['rev-patrol-strip'].order, 40)

  const resolved = resolveBuiltinConfig({
    'vis-env-strip': { enabled: false, title: '  自定义环境  ', order: 8, envPath: ' D:/tmp/env.json ' },
    'ind-patrol-strip': { order: 33, title: '中观自定义', dataDir: 'D:/tmp/ind' },
    'rev-patrol-strip': { order: 'bad', title: 'x'.repeat(45) },
  })
  assert.equal(resolved['vis-env-strip'].enabled, false)
  assert.equal(resolved['vis-env-strip'].title, '自定义环境')
  assert.equal(resolved['vis-env-strip'].order, 8)
  assert.equal(resolved['vis-env-strip'].envPath, 'D:/tmp/env.json')
  assert.equal(resolved['ind-patrol-strip'].enabled, true)
  assert.equal(resolved['ind-patrol-strip'].order, 33)
  assert.equal(resolved['ind-patrol-strip'].dataDir, 'D:/tmp/ind')
  assert.equal(resolved['rev-patrol-strip'].order, 40)
  assert.equal(resolved['rev-patrol-strip'].title.length, 40)
  // blank path overrides fall back to defaults
  assert.equal(resolveBuiltinConfig({'ind-patrol-strip': { dataDir: '   ' }})['ind-patrol-strip'].dataDir, DEFAULT_BUILTINS['ind-patrol-strip'].dataDir)

  const entries = createBuiltinRuntime({ builtins: {
    'vis-env-strip': { enabled: false },
    'ind-patrol-strip': { order: 33, title: '中观自定义' },
    'rev-patrol-strip': { title: 'Rev 自定义' },
  }})
  assert.deepEqual(entries.map((e) => e.id), ['ind-patrol-strip', 'rev-patrol-strip'])
  assert.deepEqual(entries.map((e) => e.route), ['/api/strip-hub/data/ind-patrol-strip', '/api/strip-hub/data/rev-patrol-strip'])
  assert.equal(entries[0].order, 33)
  assert.equal(entries[0].title, '中观自定义')
  assert.equal(entries[0].pollMs, 15000)
  assert.equal(typeof entries[0].handler, 'function')
  assert.deepEqual(builtinDescriptors(entries).map((d) => [d.id, d.stripId, d.order, d.title, d.url]), [
    ['ind-patrol-strip', 'ind-patrol-strip', 33, '中观自定义', '/api/strip-hub/data/ind-patrol-strip'],
    ['rev-patrol-strip', 'rev-patrol', 40, '自定义', '/api/strip-hub/data/rev-patrol-strip'],
  ])
  assert.equal(resolveBuiltinConfig({ 'rev-patrol-strip': { title: 'Rev 个股巡查' } })['rev-patrol-strip'].title, '个股巡查')
  assert.equal(resolveBuiltinConfig({ 'rev-patrol-strip': { title: '我的个股' } })['rev-patrol-strip'].title, '我的个股')

  const dir = await mkdtemp(join(tmpdir(), 'strip-hub-host-'))
  const stateFile = join(dir, 'strips.json')
  try {
    const routes = []
    const tools = []
    const fakeCtx = {
      effect(fn) { return fn() },
      connection: { fetch: { register(route) { routes.push(route); return () => {} } } },
      tools: { register(tool) { tools.push(tool); return () => {} } },
    }
    apply(fakeCtx, { stateFile, nativeWindow: false, builtins: {
      'vis-env-strip': { enabled: false },
      'ind-patrol-strip': { order: 33, title: '中观自定义' },
      'rev-patrol-strip': { title: 'Rev 自定义', patrolRoot: 'D:/tmp/rev' },
    }})
    assert.deepEqual(routes.map((r) => r.path), ['/api/strip-hub', '/api/strip-hub/preferences', '/api/strip-hub/data/ind-patrol-strip', '/api/strip-hub/data/rev-patrol-strip'])
    assert.equal(tools.length, 1)
    const response = await routes[0].fetch()
    const payload = await response.json()
    assert.equal(payload.ok, true)
    assert.deepEqual(payload.builtins, [
      { id: 'ind-patrol-strip', stripId: 'ind-patrol-strip', order: 33, title: '中观自定义', pollMs: 15000, url: '/api/strip-hub/data/ind-patrol-strip' },
      { id: 'rev-patrol-strip', stripId: 'rev-patrol', order: 40, title: '自定义', pollMs: 15000, url: '/api/strip-hub/data/rev-patrol-strip' },
    ])

    const routes2 = []
    const fakeCtx2 = {
      effect(fn) { return fn() },
      connection: { fetch: { register(route) { routes2.push(route); return () => {} } } },
      tools: { register() { return () => {} } },
    }
    apply(fakeCtx2, { stateFile, nativeWindow: false, builtins: { 'vis-env-strip': { enabled: false }, 'ind-patrol-strip': { enabled: false }, 'rev-patrol-strip': { enabled: false } } })
    assert.deepEqual(routes2.map((r) => r.path), ['/api/strip-hub', '/api/strip-hub/preferences'])
    const payload2 = await routes2[0].fetch().then((r) => r.json())
    assert.deepEqual(payload2.builtins, [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('merged client: built-in providers sync, transform and removal', async () => {
  const source = await readFile(new URL('./client.js', import.meta.url), 'utf8')
  let captured = null
  let provided = null
  const dictionaries = {}
  const fakeReact = { createElement: () => null, Fragment: null, useState: () => [null, () => {}], useEffect: () => {} }
  const fakeCtx = {
    provide(name, value) { if (name === 'stripHub') provided = value },
    locale: {
      register(ns, dict) { dictionaries[ns] = dict; return () => {} },
      bind(ns) {
        return (key, vars) => {
          const dict = dictionaries[ns] || {}
          const row = (dict.zh && dict.zh[key]) !== undefined ? dict.zh[key] : (dict.en && dict.en[key]) !== undefined ? dict.en[key] : key
          if (!vars) return row
          return String(row).replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined || vars[k] === null ? m : String(vars[k])))
        }
      },
    },
    slots: { inject() {}, register() { return () => {} } },
    effect(fn) { return fn() },
  }
  const windowObj = { __ModuleLoader__: { load(def) { captured = def } } }
  const snapshots = {
    '/api/strip-hub/data/vis-env-strip': {
      ok: true, generated: '2026-12-29 15:00:00', is_today: true, stale: false, age_s: 10,
      state: '混沌', state_base: '混沌', state_note: '测试说明',
      metrics: { zt: 10, dt: 2, up_ratio: 0.58, amount_ratio: 0.656, amount: 123456, prev_zt: 12, cont: 0.25, height: 4, ma20_ratio: 0.42 },
      index: { sh: 0.12, sz: 0.34, cyb: -0.56 },
      auto: [{ name: '涨停强度', score: 1 }, { name: '赚钱效应', score: -1 }],
      cmp: { base_ts: '2026-12-26 15:00:00', values: { zt: 8, dt: 4, up_ratio: 0.5, amount_ratio: 0.7, amount: 100000, prev_zt: 13, cont: 0.3, height: 3, ma20_ratio: 0.4, index: { sh: 0.1, sz: 0.2, cyb: -0.4 } } },
    },
    '/api/strip-hub/data/ind-patrol-strip': {
      ok: true, last_eval: '2026-12-29 14:58:52', is_today: true, hb: { fresh: true, in_window: true, ts: '2026-12-29 14:59:00', age_s: 10, pid: 1 }, stale: false, stale_s: 100, age_s: 100,
      today: { n: 3, boards: 2 },
      latest: { ts: '2026-12-29 14:58:52', top: { name: '银行', short: '银行', pct: 0.0213, heat: 88, up: 77.7, zt: 2, n: 30, seal: 2, amt_share: 12.34, speed: 0.12 }, bottom: { name: '煤炭', short: '煤炭', pct: -0.02, delta: -0.001, speed: -0.05, mins: 7 } },
      day: { theme: { name: '金融', short: '金融', pct: 0.01 }, segment: { name: '银行', short: '银行', pct: 0.02 }, top: { name: '银行', short: '银行', pct: 0.02 }, bottom: { name: '煤炭', short: '煤炭', pct: -0.01 } },
    },
    '/api/strip-hub/data/rev-patrol-strip': {
      ok: true, is_today: true, stale: false, age_s: 30, ts: '2026-12-29 15:00:24', alerts: 2,
      loop: { alive: true, in_window: true, hb_ts: '2026-12-29 15:01:00', pid: 42, rounds: 5, last_eval: '2026-12-29 15:00:24' },
      tags: { zt: 5, dt: 1, big_up: 3, big_down: 2 }, leads_n: 1,
      leads: [{ name: '测试股', code: '000001', pct: 1.2, judge: 'line', note: '依据', quote: '引文' }],
      errors_n: 0, errors: [], candidates_n: 4, fetched_n: 2, unmapped_n: 0, pending_n: 1,
    },
  }
  const fetches = []
  vm.runInNewContext(source, {
    window: windowObj,
    navigator: { language: 'zh-CN' },
    React: fakeReact,
    fetch: async (url) => {
      fetches.push(url)
      const data = snapshots[url]
      if (!data) return { ok: false, status: 404, json: async () => ({ ok: false, error: 'not found' }) }
      return { ok: true, status: 200, json: async () => data }
    },
    AbortController,
    Promise,
    Date,
  })
  assert.equal(captured && captured.id, 'dsh-strip-hub')
  const plugin = captured.factory((name) => {
    if (name === 'react') return fakeReact
    throw new Error('unexpected require ' + name)
  })
  assert.equal(plugin.__test__.builtinTemplates.size, 0)
  plugin.apply(fakeCtx)
  assert.equal(typeof provided.register, 'function')
  assert.deepEqual([...plugin.__test__.builtinTemplates.keys()], ['vis-env-strip', 'ind-patrol-strip', 'rev-patrol'])
  assert.deepEqual(Object.keys(dictionaries).sort(), ['ind-patrol-strip', 'rev-patrol-strip', 'strip-hub', 'vis-env-strip'])

  const { syncBuiltins, providers } = plugin.__test__
  const descriptors = [
    { id: 'ind-patrol-strip', stripId: 'ind-patrol-strip', order: 33, title: '中观自定义', pollMs: 15000, url: '/api/strip-hub/data/ind-patrol-strip' },
    { id: 'rev-patrol-strip', stripId: 'rev-patrol', order: 40, title: '', pollMs: 15000, url: '/api/strip-hub/data/rev-patrol-strip' },
    { id: 'vis-env-strip', stripId: 'vis-env-strip', order: 8, title: '环境自定义', pollMs: 15000, url: '/api/strip-hub/data/vis-env-strip' },
  ]
  syncBuiltins(descriptors)
  const listed = Array.from(provided.list()).sort((a, b) => a.order - b.order)
  assert.deepEqual(JSON.parse(JSON.stringify(listed.map((p) => [p.id, p.order, p.title]))), [
    ['vis-env-strip', 8, '环境自定义'],
    ['ind-patrol-strip', 33, '中观自定义'],
    ['rev-patrol', 40, '个股巡查'],
  ])
  const identity = new Map(providers.entries())
  syncBuiltins(descriptors)
  for (const [id, def] of identity) assert.strictEqual(providers.get(id), def)

  for (const [id, expected] of [
    ['vis-env-strip', ['环境 混沌', '15:00']],
    ['ind-patrol-strip', ['板块 运行中', '最近 14:58:52']],
    ['rev-patrol', ['个股 命中 1 只', '最近 15:00:24']],
  ]) {
    const def = providers.get(id)
    assert.equal(typeof def.load, 'function')
    const data = await def.load({})
    const doc = normalizeStripDoc(def.transform(data))
    assert.equal(doc.state.text, expected[0])
    assert.equal(doc.time, expected[1])
    assert.ok(doc.items.length > 0)
  }
  assert.deepEqual(fetches, ['/api/strip-hub/data/vis-env-strip', '/api/strip-hub/data/ind-patrol-strip', '/api/strip-hub/data/rev-patrol-strip'])

  // a descriptor with a missing template is ignored, while a removed descriptor unregisters the provider
  syncBuiltins([descriptors[0], descriptors[2], { id: 'ghost', stripId: 'ghost', url: '/x' }])
  assert.deepEqual(Array.from(provided.list()).map((p) => p.id).sort(), ['ind-patrol-strip', 'vis-env-strip'])
  syncBuiltins([])
  assert.equal(provided.list().length, 0)

  // floating window is mounted globally; the old conversation hero slot is gone
  assert.equal(source.includes('shell.overlay'), true)
  assert.equal(source.includes('settings.general.group.display.item'), true)
  assert.equal(source.includes('conversation.hero.frame'), false)
  assert.match(source, /\.strip-hub__float\{position:fixed/)
  assert.match(source, /\.strip-hub__float-bar\{[^}]*cursor:grab/)
  assert.match(source, /role: 'switch'/)
  assert.match(source, /aria-checked/)
  assert.match(source, /PREFERENCES_URL = HUB_URL \+ '\/preferences'/)
  assert.match(source, /method: 'POST'[\s\S]*floatingWindow/)
  assert.equal(source.includes('Rev 个股巡查'), false)
  assert.equal(source.includes('Rev stock patrol'), false)
  assert.equal(source.includes('Rev intraday patrol'), false)
  assert.equal(dictionaries['rev-patrol-strip'].zh.title, '个股巡查')
  assert.equal(dictionaries['rev-patrol-strip'].en.title, 'Stock patrol')
  assert.equal(dictionaries['rev-patrol-strip'].zh.tip_state.startsWith('Rev'), false)
})

test('floating window resize geometry, persistence and card-style CSS', async () => {
  const source = await readFile(new URL('./client.js', import.meta.url), 'utf8')
  const storage = new Map()
  let captured = null
  const windowObj = { __ModuleLoader__: { load(def) { captured = def } } }
  const fakeReact = { createElement: () => null, Fragment: null, useState: () => [null, () => {}], useEffect: () => {} }
  vm.runInNewContext(source, {
    window: windowObj,
    localStorage: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => { storage.set(key, String(value)) },
    },
    navigator: { language: 'zh-CN' },
    React: fakeReact,
  })
  const plugin = captured.factory((name) => {
    if (name === 'react') return fakeReact
    throw new Error('unexpected require ' + name)
  })
  const t = plugin.__test__
  const bounds = (...args) => JSON.parse(JSON.stringify(t.computeResizeBounds(...args)))
  const sizeOf = () => JSON.parse(JSON.stringify(t.readUiSize()))
  assert.equal(t.MIN_FLOAT_WIDTH, 320)
  assert.equal(t.MIN_FLOAT_HEIGHT, 140)
  assert.deepEqual([...t.RESIZE_DIRS].sort(), ['e', 'n', 'ne', 'nw', 's', 'se', 'sw', 'w'])
  const viewport = { width: 1280, height: 800 }
  const rect = { left: 600, top: 100, width: 400, height: 200 }
  assert.deepEqual(bounds(rect, 100, 50, 'se', viewport), { left: 600, top: 100, width: 500, height: 250 })
  assert.deepEqual(bounds(rect, -100, -50, 'nw', viewport), { left: 500, top: 50, width: 500, height: 250 })
  assert.deepEqual(bounds(rect, -500, -500, 'se', viewport), { left: 600, top: 100, width: 320, height: 140 })
  assert.deepEqual(bounds(rect, 500, 500, 'nw', viewport), { left: 680, top: 160, width: 320, height: 140 })
  assert.deepEqual(bounds(rect, 2000, 2000, 'se', viewport), { left: 600, top: 100, width: 672, height: 692 })
  assert.deepEqual(bounds(rect, -2000, -2000, 'nw', viewport), { left: 8, top: 8, width: 992, height: 292 })
  assert.equal(t.readUiSize(), null)
  t.writeUiSize({ w: 480.4, h: 210.6 })
  assert.deepEqual(JSON.parse(storage.get(t.SIZE_KEY)), { w: 480, h: 211 })
  assert.deepEqual(sizeOf(), { w: 480, h: 211 })
  storage.set(t.SIZE_KEY, JSON.stringify({ w: 10, h: 10 }))
  assert.deepEqual(sizeOf(), { w: 320, h: 140 })
  storage.set(t.SIZE_KEY, 'bad')
  assert.equal(t.readUiSize(), null)
  assert.match(source, /dsh-strip-hub\.float-size\.v1/)
  assert.match(source, /onPointerDown: \(event\) => startResize\(event, dir\)/)
  assert.match(source, /onPointerMove: moveResize/)
  assert.match(source, /onPointerCancel: cancelResize/)
  assert.match(source, /\.strip-hub__float--sized \.strip-hub__float-body\{flex:1 1 auto;max-height:none\}/)
  assert.match(source, /\.strip-hub__float \.strip-hub\{gap:8px;padding:8px;width:100%\}/)
  assert.match(source, /\.strip-hub__float \.strip-hub__row\{[^}]*border-radius:12px[^}]*background:var\(--dsw-alias-bg-layer-2\)/)
  assert.match(source, /\.strip-hub__float-resize--se\{[^}]*cursor:nwse-resize/)
  assert.match(source, /\.strip-hub__float-resize--ne\{[^}]*cursor:nesw-resize/)
  assert.equal(source.includes('resizeHint:'), true)
  assert.equal(source.includes('conversation.hero.frame'), false)
})

test('strip feed: transforms, merge, ordering, failure docs and change polling', async () => {
  const timing = { day: 2, minuteOfDay: 898 }
  const vis = {
    ok: true, generated: '2026-12-29 15:00:00', is_today: true, stale: false, age_s: 10,
    state: '混沌', state_base: '混沌', state_note: '测试说明',
    metrics: { zt: 10, dt: 2, up_ratio: 0.58, amount_ratio: 0.656, amount: 123456, prev_zt: 12, cont: 0.25, height: 4, ma20_ratio: 0.42 },
    index: { sh: 0.12, sz: 0.34, cyb: -0.56 },
    auto: [{ name: '涨停强度', score: 1 }, { name: '赚钱效应', score: -1 }],
    cmp: { base_ts: '2026-12-26 15:00:00', values: { zt: 8, dt: 4, up_ratio: 0.5, amount_ratio: 0.7, amount: 100000, prev_zt: 13, cont: 0.3, height: 3, ma20_ratio: 0.4, index: { sh: 0.1, sz: 0.2, cyb: -0.4 } } },
  }
  const ind = {
    ok: true, last_eval: '2026-12-29 14:58:52', is_today: true, hb: { fresh: true, in_window: true, ts: '2026-12-29 14:59:00', age_s: 10, pid: 1 }, stale: false, stale_s: 100, age_s: 100,
    today: { n: 3, boards: 2 },
    latest: { ts: '2026-12-29 14:58:52', top: { name: '银行', short: '银行', pct: 0.0213, heat: 88, up: 77.7, zt: 2, n: 30, seal: 2, amt_share: 12.34, speed: 0.12 }, bottom: { name: '煤炭', short: '煤炭', pct: -0.02, delta: -0.001, speed: -0.05, mins: 7 } },
    day: { theme: { name: '金融', short: '金融', pct: 0.01 }, segment: { name: '银行', short: '银行', pct: 0.02 }, top: { name: '银行', short: '银行', pct: 0.02 }, bottom: { name: '煤炭', short: '煤炭', pct: -0.01 } },
  }
  const rev = {
    ok: true, is_today: true, stale: false, age_s: 30, ts: '2026-12-29 15:00:24', alerts: 2,
    loop: { alive: true, in_window: true, hb_ts: '2026-12-29 15:01:00', pid: 42, rounds: 5, last_eval: '2026-12-29 15:00:24' },
    tags: { zt: 5, dt: 1, big_up: 3, big_down: 2 }, leads_n: 1,
    leads: [{ name: '测试股', code: '000001', pct: 1.2, judge: 'line', note: '依据', quote: '引文' }],
    errors_n: 0, errors: [], candidates_n: 4, fetched_n: 2, unmapped_n: 0, pending_n: 1,
  }
  const visDoc = normalizeStripDoc(transformVis(vis))
  const indDoc = normalizeStripDoc(transformInd(ind, timing))
  const revDoc = normalizeStripDoc(transformRev(rev, timing))
  assert.equal(visDoc.state.text, '环境 混沌')
  assert.equal(visDoc.time, '15:00')
  assert.equal(indDoc.state.text, '板块 运行中')
  assert.equal(indDoc.time, '最近 14:58:52')
  assert.equal(revDoc.state.text, '个股 命中 1 只')
  assert.equal(revDoc.time, '最近 15:00:24')
  assert.equal(JSON.stringify([visDoc, indDoc, revDoc]).includes('Rev'), false)
  assert.ok(visDoc.items.length > 0 && indDoc.items.length > 0 && revDoc.items.length > 0)

  const builtinEntries = [
    { id: 'vis-env-strip', title: '环境巡查', order: 5 },
    { id: 'ind-patrol-strip', title: '中观巡检条', order: 20 },
    { id: 'rev-patrol-strip', title: '个股巡查', order: 40 },
  ]
  const feed = buildFeed({
    builtinEntries,
    rawByBuiltin: new Map([['vis-env-strip', vis], ['ind-patrol-strip', ind], ['rev-patrol-strip', rev]]),
    stateSummaries: [
      { id: 'custom', title: '自定义', order: 15, doc: { state: { text: '工具条' }, items: [{ text: '项' }] } },
      { id: 'vis-env-strip', title: '重复项', order: 1, doc: { state: { text: '不应出现' } } },
      { id: 'broken', title: '坏条', order: 30, doc: { state: {} } },
    ],
  })
  assert.equal(feed.version, FEED_VERSION)
  assert.equal(FEED_VERSION, 1)
  assert.equal(FEED_POLL_MS, 15000)
  assert.deepEqual(feed.entries.map((entry) => entry.id), ['vis-env-strip', 'custom', 'ind-patrol-strip', 'broken', 'rev-patrol'])
  assert.deepEqual(feed.entries.map((entry) => entry.order), [5, 15, 20, 30, 40])
  assert.equal(feed.entries[0].doc.state.text, '环境 混沌')
  assert.equal(feed.entries[1].doc.state.text, '工具条')
  assert.equal(feed.entries[3].doc.state.text, '坏条 暂不可用')
  assert.equal(feed.entries[3].doc.state.warn, true)
  const badSnap = buildFeed({ builtinEntries: [builtinEntries[0]], rawByBuiltin: new Map([['vis-env-strip', { ok: false, error: 'boom' }]]), stateSummaries: [] })
  assert.equal(badSnap.entries[0].doc.state.text, '环境巡查 暂不可用')
  assert.equal(badSnap.entries[0].doc.state.tip, 'boom')
  assert.equal(badSnap.entries[0].doc.state.warn, true)

  let variant = 0
  let visCalls = 0
  const updates = []
  const poller = createStripFeed({
    stateFile: 'unused',
    builtinEntries: [
      { id: 'vis-env-strip', title: '环境巡查', order: 5, handler: async () => { visCalls += 1; return vis } },
      { id: 'ind-patrol-strip', title: '中观巡检条', order: 20, handler: async () => { if (variant === 1) throw new Error('ind down'); return ind } },
      { id: 'rev-patrol-strip', title: '个股巡查', order: 40, handler: async () => rev },
    ],
    readState: async () => ({ strips: {} }),
    summaries: () => [{ id: 'custom', title: '自定义', order: 15, doc: { state: { text: '工具条' } } }],
    pollMs: 1000,
    timeoutMs: 1000,
    onUpdate: (value) => updates.push(value),
  })
  const first = await poller.poll()
  assert.deepEqual(first.entries.map((entry) => entry.id), ['vis-env-strip', 'custom', 'ind-patrol-strip', 'rev-patrol'])
  assert.equal(updates.length, 1)
  assert.equal(poller.current().entries.length, 4)
  await poller.poll()
  assert.equal(updates.length, 1)
  variant = 1
  const failed = await poller.poll()
  assert.equal(failed.entries.find((entry) => entry.id === 'ind-patrol-strip').doc.state.text, '中观巡检条 暂不可用')
  assert.equal(updates.length, 2)
  poller.start()
  assert.equal(poller.isRunning(), true)
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.ok(visCalls >= 2)
  poller.stop()
  assert.equal(poller.isRunning(), false)

  const timedOut = createStripFeed({
    stateFile: 'unused',
    builtinEntries: [{ id: 'ind-patrol-strip', title: '中观巡检条', order: 20, handler: () => new Promise(() => {}) }],
    readState: async () => ({ strips: {} }),
    summaries: () => [],
    timeoutMs: 100,
  })
  const hang = await timedOut.poll()
  assert.equal(hang.entries[0].doc.state.text, '中观巡检条 暂不可用')
  assert.match(hang.entries[0].doc.state.tip, /timeout/)
})

test('native window controller: protocol, events, prefs patches, stop grace and errors', async () => {
  const pluginRoot = fileURLToPath(new URL('.', import.meta.url))
  assert.match(helperScriptPath(pluginRoot), /native[\\/]patrol-window\.ps1$/)
  assert.deepEqual(helperPreferences({}), { version: 2, floatingWindow: true, pinned: true, collapsed: false, bounds: null })
  assert.deepEqual(normalizeBounds({ x: 1.6, y: -2.4, width: 500.2, height: 300.7 }), { x: 2, y: -2, width: 500, height: 301 })
  assert.equal(normalizeBounds({ x: 0, y: 0, width: 319, height: 300 }), null)
  assert.equal(normalizeBounds({ x: 0, y: 0, width: 300, height: 139 }), null)
  assert.equal(normalizeBounds({ x: NaN, y: 0, width: 400, height: 200 }), null)
  assert.equal(normalizeBounds('bad'), null)

  class FakeStdin extends EventEmitter {
    constructor() { super(); this.destroyed = false; this.writable = true; this.writes = []; this.ended = false }
    write(chunk) { this.writes.push(String(chunk)); return true }
    end() { this.ended = true }
  }
  class FakeChild extends EventEmitter {
    constructor() { super(); this.stdin = new FakeStdin(); this.stdout = new EventEmitter(); this.stderr = new EventEmitter(); this.killed = 0 }
    kill() { this.killed += 1 }
  }
  const spawns = []
  const children = []
  const spawnMock = (cmd, args, opts) => {
    const child = new FakeChild()
    children.push(child)
    spawns.push({ cmd, args, opts })
    return child
  }
  const patches = []
  const controller = createNativeWindowController({
    pluginRoot, platform: 'win32', spawn: spawnMock, readyTimeoutMs: 1000, stopGraceMs: 5,
    onPreferences: (patch) => patches.push(patch),
  })
  assert.deepEqual(controller.status(), { available: true, active: false, pinned: true, collapsed: false })
  assert.equal(controller.start({ floatingWindow: false, pinned: true, collapsed: false, bounds: null }), false)
  assert.equal(spawns.length, 0)
  assert.equal(controller.start({ floatingWindow: true, pinned: true, collapsed: false, bounds: { x: 10, y: 20, width: 500, height: 300 } }), true)
  assert.equal(spawns.length, 1)
  assert.equal(spawns[0].cmd, 'powershell.exe')
  assert.ok(spawns[0].args.includes('-STA'))
  assert.equal(spawns[0].args[spawns[0].args.length - 1], helperScriptPath(pluginRoot))
  assert.equal(spawns[0].opts.windowsHide, true)
  assert.deepEqual(spawns[0].opts.stdio, ['pipe', 'pipe', 'pipe'])
  const child = children[0]
  const init = JSON.parse(child.stdin.writes[0].trim())
  assert.equal(init.type, 'init')
  assert.equal(init.preferences.bounds.width, 500)
  assert.deepEqual(init.feed, { version: 1, entries: [] })
  assert.equal(typeof init.token, 'string')
  assert.ok(init.token.length > 10)
  assert.equal(controller.status().active, true)
  assert.equal(controller.status().available, true)

  // foreign or wrong tokens are ignored
  child.stdout.emit('data', JSON.stringify({ type: 'ready', token: 'wrong', bounds: { x: 0, y: 0, width: 400, height: 200 } }) + '\n')
  assert.equal(patches.length, 0)

  const ready = { type: 'ready', token: init.token, pinned: false, collapsed: false, bounds: { x: 15, y: 25, width: 600, height: 320 } }
  const readyLine = JSON.stringify(ready) + '\n'
  child.stdout.emit('data', readyLine.slice(0, 12))
  child.stdout.emit('data', readyLine.slice(12))
  assert.deepEqual(patches[0], { bounds: { x: 15, y: 25, width: 600, height: 320 }, pinned: false, collapsed: false })
  assert.equal(controller.status().pinned, false)
  assert.equal(controller.status().collapsed, false)
  assert.equal(controller.status().error, undefined)

  controller.updateFeed({ version: 1, entries: [{ id: 'x', title: 't', order: 1, doc: { state: { text: 'ok' } } }] })
  const feedLine = JSON.parse(child.stdin.writes[child.stdin.writes.length - 1].trim())
  assert.equal(feedLine.type, 'feed')
  assert.equal(feedLine.feed.entries[0].doc.state.text, 'ok')

  const movedBounds = { x: 20, y: 30, width: 620, height: 330 }
  child.stdout.emit('data', JSON.stringify({ type: 'moved', token: init.token, bounds: movedBounds, pinned: false }) + '\n')
  assert.deepEqual(patches[patches.length - 1], { bounds: movedBounds, pinned: false })
  child.stdout.emit('data', JSON.stringify({ type: 'resized', token: init.token, bounds: { x: 20, y: 30, width: 640, height: 360 } }) + '\n')
  assert.deepEqual(patches[patches.length - 1], { bounds: { x: 20, y: 30, width: 640, height: 360 } })
  child.stdout.emit('data', JSON.stringify({ type: 'pinned', token: init.token, pinned: true }) + '\n')
  assert.deepEqual(patches[patches.length - 1], { pinned: true })
  assert.equal(controller.status().pinned, true)
  child.stdout.emit('data', JSON.stringify({ type: 'collapsed', token: init.token, bounds: { x: 20, y: 30, width: 640, height: 360 }, pinned: true }) + '\n')
  assert.deepEqual(patches[patches.length - 1], { collapsed: true, bounds: { x: 20, y: 30, width: 640, height: 360 }, pinned: true })
  assert.equal(controller.status().collapsed, true)
  child.stdout.emit('data', JSON.stringify({ type: 'expanded', token: init.token, bounds: { x: 22, y: 32, width: 640, height: 360 } }) + '\n')
  assert.deepEqual(patches[patches.length - 1], { collapsed: false, bounds: { x: 22, y: 32, width: 640, height: 360 } })
  assert.equal(controller.status().collapsed, false)

  child.stdout.emit('data', JSON.stringify({ type: 'closed', token: init.token }) + '\n')
  assert.deepEqual(patches[patches.length - 1], { floatingWindow: false })
  assert.equal(controller.status().active, false)
  assert.equal(child.stdin.ended, true)
  const stopLine = JSON.parse(child.stdin.writes.find((line) => JSON.parse(line).type === 'stop'))
  assert.equal(stopLine.type, 'stop')
  await new Promise((resolve) => setTimeout(resolve, 20))
  // even a helper that never exits on stdin EOF is force-killed after the grace delay
  assert.equal(child.killed, 1)

  controller.dispose()
  const before = spawns.length
  const disabled = createNativeWindowController({ pluginRoot, enabled: false, platform: 'win32', spawn: spawnMock })
  assert.equal(disabled.enabled, false)
  assert.equal(disabled.start({ floatingWindow: true }), false)
  assert.equal(spawns.length, before)
  disabled.stop()

  const missing = createNativeWindowController({ pluginRoot: 'Z:/missing-plugin-root', platform: 'win32', spawn: spawnMock })
  assert.equal(missing.start({ floatingWindow: true }), false)
  assert.equal(spawns.length, before)
  assert.match(missing.status().error, /missing/)
  missing.stop()

  const timeoutController = createNativeWindowController({ pluginRoot, platform: 'win32', spawn: spawnMock, readyTimeoutMs: 15, stopGraceMs: 5 })
  assert.equal(timeoutController.start({ floatingWindow: true }), true)
  const timeoutChild = children[children.length - 1]
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(timeoutChild.killed, 1)
  assert.match(timeoutController.status().error, /did not become ready/)
  timeoutController.stop()
  await new Promise((resolve) => setTimeout(resolve, 10))

  const throwController = createNativeWindowController({ pluginRoot, platform: 'win32', spawn: () => { throw new Error('spawn denied') } })
  assert.equal(throwController.start({ floatingWindow: true }), false)
  assert.match(throwController.status().error, /spawn denied/)

  const errorPatches = []
  const errorController = createNativeWindowController({ pluginRoot, platform: 'win32', spawn: spawnMock, readyTimeoutMs: 1000, onPreferences: (patch) => errorPatches.push(patch) })
  errorController.start({ floatingWindow: true })
  const errorChild = children[children.length - 1]
  const errorInit = JSON.parse(errorChild.stdin.writes[0].trim())
  errorChild.stdout.emit('data', JSON.stringify({ type: 'error', token: errorInit.token, message: 'bad native thing' }) + '\n')
  assert.match(errorController.status().error, /bad native thing/)
  errorChild.stderr.emit('data', 'boom detail\n')
  errorChild.emit('exit', 1, null)
  assert.equal(errorController.status().active, false)
  assert.match(errorController.status().error, /boom detail/)
  errorController.stop()

  // a helper dying on its own reports the error and clears active without marking prefs false
  const exitController = createNativeWindowController({ pluginRoot, platform: 'win32', spawn: spawnMock, readyTimeoutMs: 1000, onPreferences: (patch) => errorPatches.push(patch) })
  exitController.start({ floatingWindow: true })
  const exitChild = children[children.length - 1]
  exitChild.emit('exit', 0, null)
  assert.equal(exitController.status().active, false)
  assert.match(exitController.status().error, /exited/)
  assert.equal(errorPatches.some((patch) => patch.floatingWindow === false), false)
  exitController.stop()
})

for (const [name, fn] of tests) {
  try {
    await fn()
    passed += 1
    console.log(`ok - ${name}`)
  } catch (error) {
    console.error(`not ok - ${name}`)
    console.error(error)
    process.exitCode = 1
  }
}
console.log(`# pass ${passed} / ${tests.length}`)
if (process.exitCode) process.exit(process.exitCode)
