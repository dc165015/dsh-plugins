/**
 * Standalone self test for dsh-human-history.
 *
 * Runs without a Host: it exercises the pure extraction helpers with real-shaped
 * session events taken from a DeepSeek Harness session log.
 *
 * Usage: node selftest.mjs
 */
import assert from 'node:assert/strict'
import {
  extractHumanMessages,
  foldTitle,
  humanContentText,
  isHumanMessageEvent,
  nodeKeyForMessage,
  sliceMessages,
} from './index.js'

const checks = []
function check(name, fn) {
  try {
    fn()
    checks.push({ name, ok: true })
  } catch (error) {
    checks.push({ name, ok: false, detail: String((error && error.message) || error) })
  }
}

check('nodeKeyForMessage prefixes the kind length', () => {
  assert.equal(nodeKeyForMessage('976541be-3aae'), '13:input-message976541be-3aae')
})

check('humanContentText keeps text and marks images', () => {
  assert.equal(humanContentText([{ type: 'text', text: 'a' }, { type: 'image', url: 'u' }]), 'a\n[图片]')
})

check('isHumanMessageEvent rejects runtime context and schedules', () => {
  const human = { type: 'user/message', seq: 1, data: { role: 'user', content: [{ type: 'text', text: 'x' }], source: { kind: 'user' } } }
  assert.equal(isHumanMessageEvent(human), true)
  assert.equal(isHumanMessageEvent({ ...human, data: { ...human.data, source: { kind: 'runtime-context' } } }), false)
  assert.equal(isHumanMessageEvent({ ...human, data: { ...human.data, source: { kind: 'schedule' } } }), false)
})

check('extractHumanMessages keeps only human rows', () => {
  const events = [
    { type: 'session', seq: 0, data: {} },
    { type: 'user/message', seq: 9, time: 1700000009000, data: { role: 'user', id: 'm9', content: [{ type: 'text', text: '先说分工' }], source: { kind: 'user' } } },
    { type: 'user/message', seq: 10, time: 1700000010000, data: { role: 'user', id: 'm10', content: [{ type: 'text', text: '<system-reminder>x</system-reminder>' }], source: { kind: 'runtime-context' } } },
    { type: 'session/title', seq: 12, data: { title: '分工', source: { kind: 'provider' } } },
  ]
  const out = extractHumanMessages(events)
  assert.equal(out.items.length, 1)
  assert.equal(out.items[0].seq, 9)
  assert.equal(out.items[0].key, '13:input-message' + 'm9')
  assert.equal(foldTitle(events).title, '分工')
})

check('sliceMessages pages newest-first', () => {
  const items = [{ seq: 1 }, { seq: 2 }, { seq: 3 }]
  const first = sliceMessages(items, { limit: 2 })
  assert.deepEqual(first.items.map((item) => item.seq), [3, 2])
  assert.equal(first.hasMore, true)
  const next = sliceMessages(items, { beforeSeq: first.nextBeforeSeq, limit: 2 })
  assert.deepEqual(next.items.map((item) => item.seq), [1])
  assert.equal(next.hasMore, false)
})

const failed = checks.filter((item) => !item.ok)
for (const item of checks) {
  process.stdout.write((item.ok ? 'ok   ' : 'FAIL ') + item.name + (item.ok ? '\n' : ' -> ' + item.detail + '\n'))
}
process.stdout.write(`\n${checks.length - failed.length}/${checks.length} checks passed\n`)
if (failed.length) process.exitCode = 1
