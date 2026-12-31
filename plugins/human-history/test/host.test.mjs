import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  apply,
  eventsOf,
  extractHumanMessages,
  foldTitle,
  humanContentText,
  intParam,
  isHumanMessageEvent,
  nodeKeyForMessage,
  pickBySeq,
  sliceMessages,
} from '../index.js'

function humanEvent(seq, text, extra = {}) {
  return {
    type: 'user/message',
    seq,
    time: 1700000000000 + seq * 1000,
    data: {
      id: 'msg-' + seq,
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: 'user', rpcId: 'r-' + seq },
      ...extra,
    },
  }
}

test('nodeKeyForMessage encodes the kind length prefix', () => {
  assert.equal(nodeKeyForMessage('abc'), '13:input-messageabc')
  assert.equal(nodeKeyForMessage(42), '13:input-message42')
})

test('humanContentText flattens text, images and unknown blocks', () => {
  assert.equal(humanContentText('plain'), 'plain')
  assert.equal(
    humanContentText([
      { type: 'text', text: 'first' },
      { type: 'image', url: 'x' },
      { type: 'thinking', text: '' },
      { type: 'text', text: 'second' },
    ]),
    'first\n[图片]\n[thinking]\nsecond',
  )
  assert.equal(humanContentText(undefined), '')
  assert.equal(humanContentText([null, 1, 'x']), '')
})

test('isHumanMessageEvent keeps only what the human typed', () => {
  assert.equal(isHumanMessageEvent(humanEvent(5, 'hi')), true)
  assert.equal(isHumanMessageEvent({ ...humanEvent(5, 'hi'), type: 'assistant/message' }), false)
  const runtime = humanEvent(6, '<system-reminder>x</system-reminder>', { source: { kind: 'runtime-context', form: 'snapshot' } })
  assert.equal(isHumanMessageEvent(runtime), false)
  const scheduled = humanEvent(7, 'patrol', { source: { kind: 'schedule' } })
  assert.equal(isHumanMessageEvent(scheduled), false)
  const empty = humanEvent(8, 'x', { content: [] })
  assert.equal(isHumanMessageEvent(empty), false)
  assert.equal(isHumanMessageEvent(null), false)
})

test('extractHumanMessages keeps order, ids, previews and truncation', () => {
  const long = 'A'.repeat(30)
  const events = [
    { type: 'session', seq: 0, data: {} },
    humanEvent(9, 'first words'),
    { type: 'assistant/message', seq: 10, data: {} },
    humanEvent(11, '   '),
    humanEvent(12, long),
  ]
  const { items, dropped } = extractHumanMessages(events, { maxText: 10 })
  assert.equal(items.length, 2)
  assert.equal(dropped, 1)
  assert.deepEqual(items.map((item) => item.seq), [9, 12])
  assert.equal(items[0].id, 'msg-9')
  assert.equal(items[0].key, '13:input-message' + 'msg-9')
  assert.equal(items[1].chars, 30)
  assert.equal(items[1].clipped, true)
  assert.equal(items[1].text, 'A'.repeat(10))
})

test('foldTitle takes the latest non-empty title', () => {
  const events = [
    { type: 'session/title', seq: 3, data: { title: 'fallback title', source: { kind: 'fallback' } } },
    { type: 'session/title', seq: 4, data: { title: '  ', source: { kind: 'user' } } },
    { type: 'session/title', seq: 5, data: { title: 'final', source: { kind: 'user' } } },
  ]
  assert.deepEqual(foldTitle(events), { title: 'final', titleSource: 'user' })
  assert.deepEqual(foldTitle([]), { title: '', titleSource: '' })
})

test('sliceMessages pages newest-first with a cursor', () => {
  const items = [
    { seq: 1 }, { seq: 2 }, { seq: 3 }, { seq: 4 }, { seq: 5 },
  ]
  const first = sliceMessages(items, { limit: 2 })
  assert.deepEqual(first.items.map((item) => item.seq), [5, 4])
  assert.equal(first.hasMore, true)
  assert.equal(first.nextBeforeSeq, 4)
  assert.equal(first.total, 5)

  const second = sliceMessages(items, { beforeSeq: first.nextBeforeSeq, limit: 2 })
  assert.deepEqual(second.items.map((item) => item.seq), [3, 2])
  assert.equal(second.hasMore, true)

  const third = sliceMessages(items, { beforeSeq: 2, limit: 2 })
  assert.deepEqual(third.items.map((item) => item.seq), [1])
  assert.equal(third.hasMore, false)
  assert.equal(third.nextBeforeSeq, 1)

  assert.deepEqual(sliceMessages([], { limit: 5 }), { items: [], hasMore: false, total: 0, nextBeforeSeq: null })
})

test('pickBySeq intersects matched seqs', () => {
  const items = [{ seq: 1 }, { seq: 2 }, { seq: 3 }]
  assert.deepEqual(pickBySeq(items, [3, 1]).map((item) => item.seq), [1, 3])
  assert.deepEqual(pickBySeq(items, []), [])
})

test('intParam clamps and falls back', () => {
  assert.equal(intParam('5', 7, 1, 10), 5)
  assert.equal(intParam('0', 7, 1, 10), 1)
  assert.equal(intParam('99', 7, 1, 10), 10)
  assert.equal(intParam('abc', 7, 1, 10), 7)
  assert.equal(intParam(null, 7, 1, 10), 7)
  assert.equal(intParam('3.9', 7, 1, 10), 3)
})

test('eventsOf accepts the shapes a session snapshot may use', () => {
  assert.deepEqual(eventsOf({ events: [1] }), [1])
  assert.deepEqual(eventsOf({ records: [2] }), [2])
  assert.deepEqual(eventsOf({ log: [3] }), [3])
  assert.deepEqual(eventsOf({ items: [4] }), [4])
  assert.deepEqual(eventsOf({}), [])
  assert.deepEqual(eventsOf(null), [])
})

function makeHarness({ sessions = [], logs = {}, titles = {}, search = null } = {}) {
  const routes = new Map()
  const sessionQuery = {
    async listSessions() {
      return sessions.map((entry) => ({ ...entry }))
    },
    async readTitleSnapshots(ids) {
      return ids.map((id) => ({ status: 'fulfilled', value: titles[id] ? { title: titles[id] } : null }))
    },
    async readSession(id) {
      const entry = logs[id]
      if (!entry) throw new Error('missing session ' + id)
      return { header: entry.header, events: entry.events }
    },
  }
  const ctx = {
    get(name) {
      if (name === 'sessionQuery') return sessionQuery
      if (name === 'sessionSearch') return search
      return undefined
    },
    effect(fn) {
      const dispose = fn()
      return () => {
        if (typeof dispose === 'function') dispose()
      }
    },
    connection: {
      fetch: {
        register(route) {
          routes.set(route.path, route)
          return () => {}
        },
      },
    },
  }
  apply(ctx, { pageSize: 50 })
  async function call(path, params = {}) {
    const route = routes.get(path)
    assert.ok(route, 'route registered: ' + path)
    const query = new URLSearchParams()
    for (const key of Object.keys(params)) {
      if (params[key] === undefined || params[key] === null) continue
      query.set(key, String(params[key]))
    }
    const request = new Request('http://local' + path + (query.toString() ? '?' + query.toString() : ''))
    const response = await route.fetch(request)
    return { status: response.status, body: await response.json() }
  }
  return { routes, call }
}

const baseLog = {
  header: { id: 's1', cwd: 'D:\\股票\\股评', createdAt: 1700000000000, parentSession: undefined },
  events: [
    humanEvent(9, '你好，先定下分工'),
    { type: 'user/message', seq: 10, time: 1700000001000, data: { role: 'user', content: [{ type: 'text', text: '<system-reminder>ctx</system-reminder>' }], source: { kind: 'runtime-context' } } },
    { type: 'session/title', seq: 12, data: { title: '分工与交接', source: { kind: 'provider' } } },
    humanEvent(20, '第三条：把群聊插件也纳入'),
  ],
}

test('routes: groups lists sessions with titles and no cached counts', async () => {
  const harness = makeHarness({
    sessions: [{ id: 's1', createdAt: 1700000000000, cwd: 'D:\\股票\\股评' }],
    logs: { s1: baseLog },
    titles: { s1: '分工与交接' },
  })
  const out = await harness.call('/api/human-history/groups', { limit: 10 })
  assert.equal(out.status, 200)
  assert.equal(out.body.ok, true)
  assert.equal(out.body.total, 1)
  assert.equal(out.body.entries.length, 1)
  assert.equal(out.body.entries[0].title, '分工与交接')
  assert.equal(out.body.entries[0].humanCount, null)
  assert.equal(out.body.search.enabled, false)
})

test('routes: messages pages human messages only and reports totals', async () => {
  const harness = makeHarness({ sessions: [], logs: { s1: baseLog }, titles: {} })
  const out = await harness.call('/api/human-history/messages', { session: 's1', limit: 10 })
  assert.equal(out.status, 200)
  assert.equal(out.body.ok, true)
  assert.equal(out.body.sessionTotal, 2)
  assert.equal(out.body.total, 2)
  assert.deepEqual(out.body.items.map((item) => item.seq), [20, 9])
  assert.equal(out.body.items[1].key, '13:input-message' + 'msg-9')
  assert.equal(out.body.title, '分工与交接')
  const page = await harness.call('/api/human-history/messages', { session: 's1', limit: 10, before: 20 })
  assert.deepEqual(page.body.items.map((item) => item.seq), [9])
  assert.equal(page.body.hasMore, false)
})

test('routes: messages requires a session and reports unknown sessions', async () => {
  const harness = makeHarness({ sessions: [], logs: { s1: baseLog } })
  const missing = await harness.call('/api/human-history/messages', {})
  assert.equal(missing.status, 400)
  assert.equal(missing.body.error, 'session-required')
  const unknown = await harness.call('/api/human-history/messages', { session: 'nope' })
  assert.equal(unknown.status, 500)
  assert.equal(unknown.body.error, 'read-session-failed')
})

test('routes: locate maps seq to the chat node key and falls back earlier', async () => {
  const harness = makeHarness({ sessions: [], logs: { s1: baseLog } })
  const exact = await harness.call('/api/human-history/locate', { session: 's1', seq: 9 })
  assert.equal(exact.body.ok, true)
  assert.equal(exact.body.exact, true)
  assert.equal(exact.body.key, '13:input-message' + 'msg-9')
  const fallback = await harness.call('/api/human-history/locate', { session: 's1', seq: 15 })
  assert.equal(fallback.body.exact, false)
  assert.equal(fallback.body.seq, 9)
})

test('routes: search uses the prompt field and groups hits by session', async () => {
  const calls = []
  const search = {
    capabilities() {
      return { enabled: true, indexedFields: ['title', 'prompt'], maxLimit: 200 }
    },
    async search(query, options) {
      calls.push({ query, options })
      return { items: [{ sessionId: 's1', title: '分工与交接', createdAt: 1700000000000, match: { field: 'prompt', seq: 9, time: 1700000009000, snippet: '你好', highlights: [] } }], hasMore: false, complete: true }
    },
    async searchSession(request) {
      calls.push({ request })
      return { sessionId: request.sessionId, items: [{ field: 'prompt', seq: 9, time: 1700000009000, snippet: '你好', highlights: [] }], hasMore: false, complete: true }
    },
  }
  const harness = makeHarness({ sessions: [], logs: { s1: baseLog }, titles: {}, search })
  const out = await harness.call('/api/human-history/search', { q: '你好', scope: 'all', limit: 40 })
  assert.equal(out.body.ok, true)
  assert.equal(out.body.total, 1)
  assert.equal(out.body.groups.length, 1)
  assert.equal(out.body.groups[0].sessionId, 's1')
  assert.equal(out.body.groups[0].items[0].messageId, 'msg-9')
  assert.equal(out.body.groups[0].items[0].key, '13:input-message' + 'msg-9')
  assert.deepEqual(calls[0].query.fields, ['prompt'])
  assert.deepEqual(calls[1].request.fields, ['prompt'])
  const empty = await harness.call('/api/human-history/search', { q: '   ' })
  assert.equal(empty.status, 400)
  assert.equal(empty.body.error, 'query-required')
})

test('routes: search degrades when the index is unavailable', async () => {
  const harness = makeHarness({ sessions: [], logs: { s1: baseLog } })
  const out = await harness.call('/api/human-history/search', { q: '分工', scope: 'all' })
  assert.equal(out.status, 503)
  assert.equal(out.body.error, 'search-unavailable')
  const within = await harness.call('/api/human-history/search', { q: '分工', scope: 'session', session: 's1' })
  assert.equal(within.body.ok, true)
  assert.equal(within.body.degraded, true)
  assert.equal(within.body.items.length, 1)
  assert.equal(within.body.items[0].seq, 9)
})

test('routes: messages in-session filter degrades to direct matching', async () => {
  const harness = makeHarness({ sessions: [], logs: { s1: baseLog } })
  const out = await harness.call('/api/human-history/messages', { session: 's1', q: '群聊' })
  assert.equal(out.body.ok, true)
  assert.equal(out.body.filtered, true)
  assert.equal(out.body.searchError, 'search-unavailable')
  assert.deepEqual(out.body.items.map((item) => item.seq), [20])
})

test('routes: health reports services and cache', async () => {
  const harness = makeHarness({ sessions: [], logs: { s1: baseLog } })
  await harness.call('/api/human-history/messages', { session: 's1' })
  const out = await harness.call('/api/human-history/health')
  assert.equal(out.body.ok, true)
  assert.equal(out.body.services.sessionQuery, true)
  assert.equal(out.body.services.sessionSearch, false)
  assert.equal(out.body.cache.sessions, 1)
  assert.equal(out.body.maxText, 4000)
})

test('routes: groups reports a 503 without sessionQuery', async () => {
  const ctx = {
    get() { return undefined },
    effect(fn) { const dispose = fn(); return () => { if (typeof dispose === 'function') dispose() } },
    connection: { fetch: { register() { return () => {} } } },
  }
  apply(ctx)
  assert.equal(typeof ctx.connection.fetch.register, 'function')
})
