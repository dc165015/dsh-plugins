import test from 'node:test'
import assert from 'node:assert/strict'
import { SessionNoticeService, NOTICE_LABEL } from '../lib/notices.js'

class FakeInbox {
  constructor() {
    this.nextTurn = []
    this.nextStep = []
  }

  append(target, message) {
    ;(target === 'next-step' ? this.nextStep : this.nextTurn).push(message)
  }

  prepend(target, message) {
    ;(target === 'next-step' ? this.nextStep : this.nextTurn).unshift(message)
  }

  splice(target, index, count, items) {
    const list = target === 'next-step' ? this.nextStep : this.nextTurn
    const start = Number.isInteger(index) && index >= 0 ? Math.min(index, list.length) : list.length
    list.splice(start, count, ...items)
  }
}

function fakeMessage(text, id) {
  return {
    id: id ?? Math.random().toString(36).slice(2),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  }
}

class FakeAgent {
  constructor() {
    this.inbox = new FakeInbox()
    this.phase = { kind: 'idle' }
    this.steered = []
    this.woke = 0
  }

  steer(message) {
    this.steered.push(message)
  }

  wake() {
    this.woke += 1
  }
}

function setup({ now = 0 } = {}) {
  const clock = { now }
  const state = { notices: {} }
  const store = {
    ready: Promise.resolve(),
    loadFailure: undefined,
    state,
    async write(fn) {
      const draft = structuredClone(this.state)
      fn(draft)
      this.state = draft
    },
  }
  const agents = new Map([
    ['session-a', new FakeAgent()],
    ['session-b', new FakeAgent()],
  ])
  const sessions = [
    { sessionId: 'session-a', title: '猎头' },
    { sessionId: 'session-b', title: '秘书' },
  ]
  const ctx = {
    agents: { get: (id) => agents.get(id) },
    get: (name) => name === 'sessionController' ? {
      async resolveAgent(id) {
        const agent = agents.get(id)
        if (!agent) return { error: new Error('missing') }
        return { agent }
      },
    } : undefined,
  }
  const service = new SessionNoticeService({
    store,
    ctx,
    sessions: async () => sessions,
    now: () => clock.now,
  })
  return { clock, state, store, agents, service }
}

test('notice enqueue order follows the five-level ladder and keeps a direct human first', async () => {
  const { agents, service, store } = setup()
  const inbox = agents.get('session-b').inbox
  inbox.nextTurn.push(fakeMessage('human direct task', 'human-1'))

  const low = await service.send('session-a', { to: '秘书', message: '低优先级任务', priority: '低' })
  const mid = await service.send('session-a', { to: '秘书', message: '中优先级任务', priority: '中' })
  const high = await service.send('session-a', { to: '秘书', message: '高优先级任务', priority: '高' })
  const urgent = await service.send('session-a', { to: 'session-b', message: '紧急任务', priority: '极高' })
  assert.equal(low.status, 'queued')
  assert.equal(mid.status, 'queued')
  assert.equal(high.status, 'queued')
  assert.equal(urgent.status, 'steered')
  assert.deepEqual(inbox.nextTurn.map((message) => message.content[0].text.split('\n')[0]), [
    'human direct task', NOTICE_LABEL, NOTICE_LABEL, NOTICE_LABEL,
  ])
  assert.match(inbox.nextTurn[1].content[0].text, /正文：高优先级任务/)
  assert.match(inbox.nextTurn[2].content[0].text, /正文：中优先级任务/)
  assert.match(inbox.nextTurn[3].content[0].text, /正文：低优先级任务/)
  assert.match(agents.get('session-b').steered[0].content[0].text, /正文：紧急任务/)
  assert.equal(agents.get('session-b').woke, 3, 'three queued notices wake the target')
  assert.equal(store.state.notices[urgent.notice_id].status, 'steered')
})

test('极低 waits until the target is idle and its queue is empty', async () => {
  const { agents, service } = setup()
  const agent = agents.get('session-b')
  const held = await service.send('session-a', { to: '秘书', message: '最低优先级任务', priority: '极低' })
  assert.equal(held.status, 'held')
  assert.equal(agent.inbox.nextTurn.length, 0)
  agent.phase = { kind: 'running' }
  await service.tick()
  assert.equal(agent.inbox.nextTurn.length, 0)
  agent.phase = { kind: 'idle' }
  agent.inbox.nextTurn.push(fakeMessage('still queued'))
  await service.tick()
  assert.equal(agent.inbox.nextTurn.length, 1)
  agent.inbox.nextTurn = []
  await service.tick()
  assert.equal(agent.inbox.nextTurn.length, 1)
  assert.match(agent.inbox.nextTurn[0].content[0].text, /优先级：极低/)
  assert.match(agent.inbox.nextTurn[0].content[0].text, /正文：最低优先级任务/)
})

test('notice envelope carries the default 30-minute receipt deadline and ack instruction', async () => {
  const { agents, service } = setup({ now: Date.UTC(2026, 0, 1) })
  const sent = await service.send('session-a', { to: 'session-b', message: '请回执' })
  const message = agents.get('session-b').inbox.nextTurn[0]
  const text = message.content[0].text
  assert.match(text, /^【别的会话发给我的任务】/)
  assert.match(text, /优先级：中/)
  assert.match(text, /回执截止：2026-01-01T00:30:00\.000Z/)
  assert.match(text, /session_notice_ack\(\{"noticeId":"notice_/)
  assert.equal(message.source.kind, 'user')
  assert.ok(Object.isFrozen(message))
  assert.equal(sent.status, 'queued')
})

test('ack is recipient-only, once, and returns a receipt to the origin', async () => {
  const { agents, service } = setup()
  const sent = await service.send('session-a', { to: '秘书', message: '确认收到' })
  await assert.rejects(() => service.ack('session-a', sent.notice_id), /Only the target session/)
  const first = await service.ack('session-b', sent.notice_id)
  assert.equal(first.status, 'acked')
  assert.equal(first.late, false)
  assert.equal(first.receipt_delivered, true)
  const originQueue = agents.get('session-a').inbox.nextTurn
  assert.equal(originQueue.length, 1)
  assert.match(originQueue[0].content[0].text, /^【通知回执】/)
  assert.match(originQueue[0].content[0].text, /状态：已回执/)
  const second = await service.ack('session-b', sent.notice_id)
  assert.equal(second.status, 'already-acked')
  assert.equal(agents.get('session-a').inbox.nextTurn.length, 1)
})

test('a missed receipt deadline notifies the origin once', async () => {
  const { clock, agents, service } = setup({ now: 0 })
  const sent = await service.send('session-a', { to: 'session-b', message: '请确认', receiptByMinutes: 1 })
  clock.now = 60_001
  await service.tick()
  const originQueue = agents.get('session-a').inbox.nextTurn
  assert.equal(originQueue.length, 1)
  assert.match(originQueue[0].content[0].text, /^【回执超时】/)
  assert.match(originQueue[0].content[0].text, new RegExp(sent.notice_id))
  await service.tick()
  assert.equal(agents.get('session-a').inbox.nextTurn.length, 1)
  const late = await service.ack('session-b', sent.notice_id)
  assert.equal(late.late, true)
  assert.match(agents.get('session-a').inbox.nextTurn.at(-1).content[0].text, /状态：超时后回执/)
})

test('receipt:false omits the receipt clause and never sends a timeout nudge', async () => {
  const { clock, agents, service } = setup({ now: 0 })
  await service.send('session-a', { to: 'session-b', message: '不需要回执', receipt: false })
  const text = agents.get('session-b').inbox.nextTurn[0].content[0].text
  assert.doesNotMatch(text, /回执截止：|session_notice_ack/)
  clock.now = 3_600_000
  await service.tick()
  assert.equal(agents.get('session-a').inbox.nextTurn.length, 0)
})

test('target and priority validation reject unsafe or ambiguous input', async () => {
  const { service } = setup()
  await assert.rejects(() => service.send('session-a', { to: 'session-a', message: 'x' }), /another session/)
  await assert.rejects(() => service.send('session-a', { to: 'missing', message: 'x' }), /No visible ordinary session/)
  await assert.rejects(() => service.send('session-a', { to: 'session-b', message: '   ' }), /non-whitespace/)
  await assert.rejects(() => service.send('session-a', { to: 'session-b', message: 'x', priority: '紧急' }), /priority must be one of/)
  await assert.rejects(() => service.send('session-a', { to: 'session-b', message: 'x', receiptByMinutes: 0 }), /integer from 1 to 1440/)
})
