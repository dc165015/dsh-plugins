#!/usr/bin/env node
/**
 * Selftest for dsh-strip-hub: the strict strip document validator (lib/doc.js) and the
 * strip_hub tool implementation (runStripHubAction against a temporary state file).
 * Run: node selftest.mjs
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { normalizeStripDoc, LIMITS } from './lib/doc.js'
import { runStripHubAction, readState, defaultStateFile, ID_PATTERN } from './index.js'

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
