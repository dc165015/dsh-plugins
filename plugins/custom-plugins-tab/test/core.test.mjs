import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const Core = require('../lib/core.cjs')

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

test('strict @dc165015/ scope and installed filter; never guesses by official/title', () => {
  const rows = [
    { name: '@dc165015/alpha', installed: true, official: false, version: '1.0.0' },
    { name: '@dc165015/beta', installed: true, official: true, version: '2.0.0' },
    { name: '@dc165015x/not-ours', installed: true, official: false },
    { name: '@dc165015/', installed: true, official: false },
    { name: 'prefix-@dc165015/not-ours', installed: true, official: false },
    { name: '@other/custom-title-we-develop', installed: true, official: false, meta: { title: { zh: '我们开发' } } },
    { name: '@dc165015/not-installed', installed: false, official: false },
    { name: '@dc165015/undefined-installed' },
    null,
    {},
  ]
  assert.deepEqual(Core.toCustomPlugins(rows).map(item => item.name), ['@dc165015/alpha', '@dc165015/beta'])
  assert.equal(Core.isCustomPackageName('@dc165015/a'), true)
  assert.equal(Core.isCustomPackageName('@dc165015x/a'), false)
  assert.equal(Core.isCustomPackageName('@dc165015/'), false)
})

test('projection tolerates missing fields, localizes metadata and sorts/dedupes by package name', () => {
  const items = Core.toCustomPlugins([
    { name: '@dc165015/zed', installed: true, enabled: false, version: ' 3.0.0 ', availability: 'missing', error: { message: 'broken' }, update: 'registry', description: 'fallback desc', meta: { title: { en: 'Zed title', zh: '泽德' }, description: { en: 'En desc' } } },
    { name: '@dc165015/min', installed: true },
    { name: '@dc165015/alpha', installed: true, enabled: true, meta: { title: 'Alpha' } },
    { name: '@dc165015/alpha', installed: true, version: 'dup' },
  ], () => { throw new Error('resolver unavailable') })
  assert.deepEqual(items.map(item => item.name), ['@dc165015/alpha', '@dc165015/min', '@dc165015/zed'])
  const alpha = items[0]
  assert.equal(alpha.title, 'Alpha')
  assert.equal(alpha.enabled, true)
  const min = items[1]
  assert.equal(min.title, '@dc165015/min')
  assert.equal(min.description, '')
  assert.equal(min.version, '')
  assert.equal(min.enabled, false)
  assert.equal(min.availability, 'unknown')
  assert.equal(min.missing, false)
  const zed = items[2]
  assert.equal(zed.title, '泽德')
  assert.equal(zed.version, '3.0.0')
  assert.equal(zed.missing, true)
  assert.equal(zed.error, true)
  assert.equal(zed.update, 'registry')
  assert.equal(zed.description, 'En desc')

  const useResolver = Core.toCustomPlugin({ name: '@dc165015/x', installed: true, meta: { title: { en: 'X' }, description: { en: 'D' } } }, text => 'resolved:' + text.en)
  assert.equal(useResolver.title, 'resolved:X')
  assert.equal(useResolver.description, 'resolved:D')

  const fallbackDescription = Core.toCustomPlugin({ name: '@dc165015/y', installed: true, description: '  package desc  ', meta: { description: '' } })
  assert.equal(fallbackDescription.description, 'package desc')
})

test('non-array bundle response is a real error, not an empty list', () => {
  for (const bad of [null, undefined, {}, 'nope', 42]) {
    assert.throws(() => Core.toCustomPlugins(bad), /expected an array/)
  }
})

test('search filters package, title and description case-insensitively with trimmed query', () => {
  const items = [
    { name: '@dc165015/alpha', title: '阿尔法工具', description: 'First package', version: '9.9.9' },
    { name: '@dc165015/beta', title: 'Beta Studio', description: '中文说明', version: '2.0.0' },
  ]
  assert.deepEqual(Core.filterPlugins(items, '').map(i => i.name), ['@dc165015/alpha', '@dc165015/beta'])
  assert.deepEqual(Core.filterPlugins(items, '   ').map(i => i.name), ['@dc165015/alpha', '@dc165015/beta'])
  assert.deepEqual(Core.filterPlugins(items, '  ALPHA ').map(i => i.name), ['@dc165015/alpha'])
  assert.deepEqual(Core.filterPlugins(items, '工具').map(i => i.name), ['@dc165015/alpha'])
  assert.deepEqual(Core.filterPlugins(items, 'studio').map(i => i.name), ['@dc165015/beta'])
  assert.deepEqual(Core.filterPlugins(items, '中文说明').map(i => i.name), ['@dc165015/beta'])
  assert.deepEqual(Core.filterPlugins(items, '9.9.9'), [])
  assert.deepEqual(Core.filterPlugins(items, 'missing'), [])
  assert.deepEqual(Core.filterPlugins(null, 'x'), [])
})

test('unwrapBundleResult accepts bare arrays and the official Remote {ok,value} envelope', () => {
  const rows = [{ name: '@dc165015/a', installed: true }]
  assert.equal(Core.unwrapBundleResult(rows), rows)
  assert.equal(Core.unwrapBundleResult({ ok: true, value: rows }), rows)
  assert.throws(
    () => Core.unwrapBundleResult({ ok: false, error: { code: 'EPERM', message: 'plugin manager unavailable' } }),
    /pluginManager\.listBundles failed: EPERM: plugin manager unavailable/,
  )
  assert.throws(() => Core.unwrapBundleResult({ ok: false, error: { code: 'ENOENT' } }), /pluginManager\.listBundles failed: ENOENT/)
  assert.throws(() => Core.unwrapBundleResult({ ok: false }), /pluginManager\.listBundles failed:/)
  assert.throws(() => Core.unwrapBundleResult({ ok: true, value: {} }), /expected an array/)
  assert.throws(() => Core.unwrapBundleResult({ ok: true }), /expected an array/)
  assert.throws(() => Core.unwrapBundleResult({ ok: 'yes', value: rows }), /expected an array/)
})

test('formatError normalizes thrown values and clamps to 300 chars', () => {
  assert.equal(Core.formatError(new Error('boom\nline')), 'boom line')
  assert.equal(Core.formatError({ error: 'denied', message: 'details' }), 'details')
  assert.equal(Core.formatError({ error: 'denied' }), 'denied')
  assert.equal(Core.formatError(null), 'Unknown error')
  assert.equal(Core.formatError(undefined), 'Unknown error')
  assert.equal(Core.formatError('x'.repeat(500)).length, 300)
})

test('controller ensure subscribes idempotently, latest request wins, stale failure ignored', async () => {
  const pending = []
  const calls = []
  const controller = Core.createController({
    listBundles() {
      calls.push(1)
      const d = deferred()
      pending.push(d)
      return d.promise
    },
  })
  const seen = []
  const unsubscribe = controller.subscribe(state => seen.push(state.status))
  const first = controller.ensure()
  const ensureAgain = controller.ensure()
  assert.equal(calls.length, 1)
  const second = controller.refresh()
  assert.equal(calls.length, 2)
  pending[1].resolve([{ name: '@dc165015/second', installed: true }])
  await second
  assert.equal(controller.snapshot().status, 'ready')
  assert.deepEqual(controller.snapshot().items.map(i => i.name), ['@dc165015/second'])
  pending[0].resolve([{ name: '@dc165015/first', installed: true }])
  await Promise.all([first, ensureAgain])
  assert.deepEqual(controller.snapshot().items.map(i => i.name), ['@dc165015/second'])
  assert.ok(seen.includes('loading'))
  assert.ok(seen.includes('ready'))
  unsubscribe()
  controller.dispose()
})

test('controller error clears stale rows, exposes retry, and formats invalid responses', async () => {
  let fail = true
  const controller = Core.createController({
    async listBundles() {
      if (fail) throw new Error('network down')
      return [{ name: '@dc165015/retry', installed: true }]
    },
  })
  await controller.ensure()
  assert.equal(controller.snapshot().status, 'error')
  assert.equal(controller.snapshot().message, 'network down')
  assert.deepEqual([...controller.snapshot().items], [])
  fail = false
  await controller.refresh()
  assert.equal(controller.snapshot().status, 'ready')
  assert.deepEqual(controller.snapshot().items.map(i => i.name), ['@dc165015/retry'])
  fail = true
  await controller.refresh()
  assert.equal(controller.snapshot().status, 'error')
  assert.deepEqual([...controller.snapshot().items], [])
  controller.dispose()

  const malformed = Core.createController({ listBundles: async () => ({ not: 'array' }) })
  await malformed.ensure()
  assert.equal(malformed.snapshot().status, 'error')
  assert.match(malformed.snapshot().message, /expected an array/)

  const envelope = Core.createController({
    listBundles: async () => ({ ok: true, value: [{ name: '@dc165015/env', installed: true }] }),
  })
  await envelope.ensure()
  assert.equal(envelope.snapshot().status, 'ready')
  assert.deepEqual(envelope.snapshot().items.map(i => i.name), ['@dc165015/env'])
  envelope.dispose()

  const rpcFailure = Core.createController({
    listBundles: async () => ({ ok: false, error: { code: 'DOWN', message: 'host unreachable' } }),
  })
  await rpcFailure.ensure()
  assert.equal(rpcFailure.snapshot().status, 'error')
  assert.match(rpcFailure.snapshot().message, /pluginManager\.listBundles failed: DOWN: host unreachable/)
  rpcFailure.dispose()
})

test('controller dispose ignores late settlement and invalidate reloads only when observed', async () => {
  const late = deferred()
  const observed = Core.createController({ listBundles: () => late.promise })
  const notices = []
  observed.subscribe(s => notices.push(s.status))
  const request = observed.ensure()
  observed.dispose()
  late.resolve([{ name: '@dc165015/late', installed: true }])
  await request
  assert.notEqual(observed.snapshot().status, 'ready')
  assert.equal(notices.includes('ready'), false)

  let calls = 0
  const idle = Core.createController({ async listBundles() { calls += 1; return [{ name: '@dc165015/x', installed: true }] } })
  await idle.invalidate()
  assert.equal(calls, 0)
  assert.equal(idle.snapshot().status, 'idle')
  idle.subscribe(() => {})
  await idle.invalidate()
  assert.equal(calls, 1)
  assert.equal(idle.snapshot().status, 'ready')
  idle.dispose()
})
