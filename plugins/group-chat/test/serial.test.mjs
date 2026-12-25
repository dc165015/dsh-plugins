import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { GroupStore, HUMAN_SESSION, viewOfGroup } from '../lib/store.js'
import { GroupService } from '../lib/service.js'

const SESSIONS = ['session-a', 'session-b', 'session-c']

async function harness(overrides = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-group-talk-l-serial-'))
  const calls = []
  let clock = 1_000_000
  const controller = {
    async list() {
      return { items: SESSIONS.map((sessionId) => ({ sessionId })) }
    },
    async prompt(request, signal) {
      if (!signal) throw new Error('prompt requires a signal')
      const text = Array.isArray(request.content)
        ? request.content.filter((block) => block?.type === 'text').map((block) => block.text).join('\n')
        : ''
      calls.push({ sessionId: request.sessionId, text, at: clock })
      return { accepted: true }
    },
  }
  const ctx = { get: (name) => (name === 'sessionController' ? controller : undefined) }
  const store = new GroupStore({ file: join(dir, 'groups.json'), historyLimit: 50 })
  const service = new GroupService({
    store,
    ctx,
    now: () => clock,
    config: {
      historyLimit: 50,
      maxGroupsPerSession: 12,
      maxMembersPerGroup: 16,
      maxGroupsTotal: 100,
      maxRecipientsPerSend: 16,
      deliveryMode: 'queue',
      sendCooldownMs: 0,
      dedupeWindowMs: 0,
      dailyMessagesPerSender: 1000,
      dailyDeliveriesPerSender: 10000,
      dailyMessagesPerGroup: 1000,
      dailyDeliveriesPerGroup: 10000,
      dailyDeliveriesPerTarget: 1000,
      dailyEstimatedTokensPerSender: 100000000,
      dailyEstimatedTokensPerGroup: 100000000,
      dailyEstimatedTokensPerTarget: 100000000,
      serialMode: true,
      serialSettleMs: 8000,
      serialHoldMaxMs: 1800000,
      serialMaxQueue: 200,
      serialHumanBypass: false,
      ...overrides,
    },
    log: () => {},
  })
  const created = await service.create(HUMAN_SESSION, {
    name: 'serial room',
    members: [
      { sessionId: 'session-a', alias: 'a', role: 'participant' },
      { sessionId: 'session-b', alias: 'b', role: 'participant' },
      { sessionId: 'session-c', alias: 'c', role: 'participant' },
    ],
  })
  const delivered = (text) => calls.some((call) => call.text.includes(text))
  const sent = (text) => calls.filter((call) => call.text.includes(text)).length
  return {
    service,
    store,
    calls,
    delivered,
    sent,
    now: () => clock,
    advance: (ms) => { clock += ms },
    groupId: created.id,
    send: (from, body) => service.send(from, { group: created.id, purpose: 'question', ...body }),
    drain: () => service.drainQueues(),
  }
}

test('serial off delivers every message immediately', async () => {
  const h = await harness({ serialMode: false })
  await h.send('session-a', { target: '*', message: 'first' })
  await h.send('session-c', { target: '@b', message: 'second' })
  await h.drain()
  assert.ok(h.delivered('first'))
  assert.ok(h.delivered('second'))
})

test('a second message waits while the window is held', async () => {
  const h = await harness()
  await h.send('session-a', { target: '*', message: 'first', replyOwner: '@b' })
  await h.drain()
  const second = await h.send('session-c', { target: '@b', message: 'second' })
  await h.drain()
  assert.ok(h.delivered('first'))
  assert.ok(!h.delivered('second'))
  assert.equal(second.queued, true)
  assert.equal(second.queuePosition, 1)
})

test('the reply owner answering releases the queued head', async () => {
  const h = await harness()
  await h.send('session-a', { target: '*', message: 'first', replyOwner: '@b' })
  await h.drain()
  await h.send('session-c', { target: '@a', message: 'second' })
  await h.drain()
  assert.ok(!h.delivered('second'))
  await h.send('session-b', { target: '*', message: 'answer' })
  await h.drain()
  assert.ok(h.delivered('second'))
  assert.ok(h.sent('second') >= 1)
  const audits = h.store.get(h.groupId).audit.filter((row) => row.action === 'serial-release')
  assert.ok(audits.some((row) => row.outcome === 'released'))
})

test('a message without a reply owner holds only until the settle window', async () => {
  const h = await harness()
  await h.send('session-a', { target: '*', message: 'notice' })
  await h.drain()
  await h.send('session-c', { target: '@a', message: 'behind' })
  await h.drain()
  assert.ok(!h.delivered('behind'))
  h.advance(8001)
  await h.service.tick()
  await h.drain()
  assert.ok(h.delivered('behind'))
})

test('the long wait ceiling releases the head and restarts the clock', async () => {
  const h = await harness()
  h.service.config.serialHoldMaxMs = 60000
  await h.send('session-a', { target: '*', message: 'slow task', replyOwner: '@b' })
  await h.drain()
  await h.send('session-c', { target: '@a', message: 'behind' })
  await h.drain()
  assert.ok(!h.delivered('behind'))
  h.advance(60001)
  await h.service.tick()
  await h.drain()
  assert.ok(h.delivered('behind'))
  const group = h.store.get(h.groupId)
  assert.equal(group.turn, undefined)
  assert.ok(group.serial.inflight)
  assert.ok(group.serial.inflight.deadlineAt > h.now())
})

test('a full queue refuses the message instead of growing', async () => {
  const h = await harness({ serialMaxQueue: 1 })
  await h.send('session-a', { target: '*', message: 'first', replyOwner: '@b' })
  await h.drain()
  await h.send('session-c', { target: '@a', message: 'second' })
  await h.drain()
  await assert.rejects(
    h.send('session-c', { target: '@a', message: 'third' }),
    (error) => error.code === 'queue-full',
  )
  assert.ok(!h.delivered('third'))
})

test('urgent messages bypass the window', async () => {
  const h = await harness()
  await h.send('session-a', { target: '*', message: 'first', replyOwner: '@b' })
  await h.drain()
  await h.send('session-c', { target: '@b', message: 'alarm', priority: 'urgent' })
  await h.drain()
  assert.ok(h.delivered('alarm'))
})

test('medium priority skips the group queue, high steers, and low still waits', async () => {
  const h = await harness()
  await h.send('session-a', { target: '*', message: 'first', replyOwner: '@b' })
  await h.drain()
  const medium = await h.send('session-c', { target: '@a', message: 'middle', priority: 'medium' })
  assert.ok(!medium.queued)
  assert.ok(h.delivered('middle'))
  assert.equal(medium.message.priority, 'medium')
  const high = await h.send('session-c', { target: '@a', message: 'high one', priority: 'high' })
  assert.ok(!high.queued)
  assert.ok(h.delivered('high one'))
  assert.equal(high.message.priority, 'high')
  // The pre-2.5.8 spellings normalize into the three levels.
  const urgent = await h.send('session-c', { target: '@a', message: 'legacy urgent', priority: 'urgent' })
  assert.equal(urgent.message.priority, 'high')
  const ambient = await h.send('session-c', { target: '@a', message: 'legacy ambient', priority: 'ambient' })
  assert.equal(ambient.queued, true)
  assert.equal(ambient.message.priority, 'low')
  assert.ok(!h.delivered('legacy ambient'))
})

test('the default send asks for a receipt; receipt:false opts out and a receipt reply asks for none', async () => {
  const h = await harness({ serialMode: false })
  const asked = await h.send('session-a', { target: '@b', message: 'please confirm' })
  assert.equal(asked.message.receipt, true)
  assert.ok(h.calls.some((call) => call.text.includes('please confirm') && call.text.includes('"receipt":true')))
  assert.ok(h.calls.some((call) => call.text.includes('回执要求')))
  assert.ok(h.calls.every((call) => !call.text.includes('Receipt requested') && !call.text.includes('Group chat ')))

  const plain = await h.send('session-a', { target: '@b', message: 'plain notice', receipt: false })
  assert.equal(plain.message.receipt, undefined)
  assert.ok(h.calls.some((call) => call.text.includes('plain notice') && !call.text.includes('"receipt":true')))

  const ack = await h.send('session-b', { target: '@a', message: '收到', purpose: 'receipt' })
  assert.equal(ack.message.receipt, undefined, 'a receipt reply does not chain another receipt request')
  assert.ok(h.calls.some((call) => call.text.includes('收到') && !call.text.includes('"receipt":true')))
})

test('a queued low-priority message keeps its receipt request when it is released', async () => {
  const h = await harness()
  await h.send('session-a', { target: '*', message: 'first', replyOwner: '@b' })
  await h.drain()
  const queued = await h.send('session-c', { target: '@a', message: 'confirm later' })
  assert.equal(queued.queued, true)
  assert.ok(!h.delivered('confirm later'))
  await h.send('session-b', { target: '*', message: 'answer', purpose: 'review' })
  await h.drain()
  assert.ok(h.delivered('confirm later'))
  assert.ok(h.calls.some((call) => call.text.includes('confirm later') && call.text.includes('"receipt":true')))
})

test('human messages queue until the bypass switch is on', async () => {
  const h = await harness()
  await h.send('session-a', { target: '*', message: 'first', replyOwner: '@b' })
  await h.drain()
  const queued = await h.send(HUMAN_SESSION, { target: '@c', message: 'note' })
  assert.equal(queued.queued, true)
  assert.ok(!h.delivered('note'))
  h.service.config.serialHumanBypass = true
  await h.send(HUMAN_SESSION, { target: '@c', message: 'now' })
  await h.drain()
  assert.ok(h.delivered('now'))
})

test('presence says who is working and who is waiting', async () => {
  const h = await harness()
  await h.send('session-a', { target: '*', message: 'plan', replyOwner: '@b' })
  await h.drain()
  await h.send('session-c', { target: '@a', message: 'behind' })
  await h.drain()
  const view = viewOfGroup(h.store.get(h.groupId), HUMAN_SESSION, { messageLimit: 10 })
  const byAlias = new Map(view.presence.map((entry) => [entry.alias, entry]))
  assert.equal(byAlias.get('b').state, 'working')
  // c is a target of the open window, so it is waiting on that answer.
  assert.equal(byAlias.get('c').state, 'waiting')
  assert.ok(Number.isFinite(byAlias.get('b').since))
  assert.equal(view.queueLength, 1)
  assert.equal(view.serial.inflight.alias, 'a')
})

test('the serial timeout audit is written and the room keeps running', async () => {
  const h = await harness()
  h.service.config.serialHoldMaxMs = 60000
  await h.send('session-a', { target: '*', message: 'slow', replyOwner: '@b' })
  await h.drain()
  await h.send('session-c', { target: '@a', message: 'next' })
  await h.drain()
  h.advance(60001)
  await h.service.tick()
  await h.drain()
  const audits = h.store.get(h.groupId).audit.filter((row) => row.action === 'serial-release')
  assert.ok(audits.some((row) => row.outcome === 'timeout'))
  const after = await h.send('session-b', { target: '@a', message: 'still here' })
  await h.drain()
  // The released message opened its own settle window: the room stays serial.
  assert.equal(after.queued, true)
})

test('a person can jump the queue for one message', async () => {
  const h = await harness()
  await h.send('session-a', { target: '*', message: 'first', replyOwner: '@b' })
  await h.drain()
  const jumped = await h.send(HUMAN_SESSION, { target: '@b', message: 'jump please', jump: true })
  await h.drain()
  assert.notEqual(jumped.queued, true, 'the jumped send is not queued')
  assert.equal(jumped.message.jumped, true)
  assert.ok(h.delivered('jump please'))
  const audit = h.store.get(h.groupId).audit.filter((row) => row.action === 'serial-jump')
  assert.equal(audit.length, 1)
  assert.match(audit[0].text, /jumped the serial queue/)
})

test('a member can jump the serial queue', async () => {
  const h = await harness()
  await h.send('session-a', { target: '*', message: 'first', replyOwner: '@b' })
  await h.drain()
  const jumped = await h.send('session-c', { target: '@b', message: 're-routed', jump: true })
  await h.drain()
  assert.notEqual(jumped.queued, true)
  assert.equal(jumped.message.jumped, true)
  assert.ok(h.delivered('re-routed'))
  const audit = h.store.get(h.groupId).audit.filter((row) => row.action === 'serial-jump')
  assert.equal(audit.length, 1)
})

test('serialAgentJump off keeps member jumps in the queue while the human still jumps', async () => {
  const h = await harness({ serialAgentJump: false })
  await h.send('session-a', { target: '*', message: 'first', replyOwner: '@b' })
  await h.drain()
  const member = await h.send('session-c', { target: '@b', message: 'member jump', jump: true })
  await h.drain()
  assert.equal(member.queued, true, 'the switch disables member jumps')
  assert.ok(!h.delivered('member jump'))
  const human = await h.send(HUMAN_SESSION, { target: '@b', message: 'human jump', jump: true })
  await h.drain()
  assert.notEqual(human.queued, true)
  assert.equal(human.message.jumped, true, 'the switch never blocks the human operator')
  assert.ok(h.delivered('human jump'))
})

test('a jump with no open window is inert', async () => {
  const h = await harness()
  const first = await h.send('session-c', { target: '@b', message: 'nothing to jump', jump: true })
  await h.drain()
  assert.notEqual(first.message.jumped, true)
  assert.equal(h.store.get(h.groupId).audit.filter((row) => row.action === 'serial-jump').length, 0)
})

test('an explicit replyOwner on a * broadcast opens the turn (2.6.1)', async () => {
  const h = await harness()
  const result = await h.send('session-a', { target: '*', message: 'please report status', replyOwner: 'auto' })
  await h.drain()
  assert.equal(result.message.replyOwner, 'b', 'auto falls back to the first other agent')
  const group = h.store.get(h.groupId)
  assert.equal(group.turn.alias, 'b')
  assert.equal(group.turn.sessionId, 'session-b')
  assert.equal(group.serial.inflight.expectTurn, true)
  assert.equal(group.serial.inflight.ownerSessionId, 'session-b')
  assert.equal(group.serial.inflight.deadlineAt - group.serial.inflight.releasedAt, 1800000, 'the turn holds the long window')
  await h.send('session-b', { target: '*', message: 'here is the status', jump: true })
  await h.drain()
  assert.equal(h.store.get(h.groupId).turn, undefined, 'the owner answering closes the turn')
})

test('an explicit human replyOwner on a * broadcast waits for the person (2.6.1)', async () => {
  const h = await harness()
  const result = await h.send('session-a', { target: '*', message: '请拍板', replyOwner: 'human' })
  await h.drain()
  assert.equal(result.message.replyOwner, 'human')
  const group = h.store.get(h.groupId)
  assert.equal(group.turn.sessionId, HUMAN_SESSION)
  assert.equal(group.turn.alias, 'human')
  assert.equal(group.serial.inflight.expectTurn, true)
  assert.equal(group.serial.inflight.ownerSessionId, HUMAN_SESSION)
  const behind = await h.send('session-c', { target: '@b', message: 'behind the person' })
  assert.equal(behind.queued, true, 'another member waits behind the turn')
  await h.send(HUMAN_SESSION, { target: '@a', message: 'go ahead', jump: true })
  await h.drain()
  assert.equal(h.store.get(h.groupId).turn, undefined, 'the person answering closes the turn')
  assert.ok(h.delivered('behind the person'))
})

test('an explicit human replyOwner on a * broadcast to an agent-only room still hands the turn to the person (2.6.1)', async () => {
  const h = await harness()
  const created = await h.service.create('session-a', {
    name: 'agents only',
    members: [{ sessionId: 'session-b', alias: 'b', role: 'participant' }],
  })
  const result = await h.service.send('session-a', {
    group: created.id,
    target: '*',
    message: 'please check',
    purpose: 'question',
    replyOwner: 'human',
  })
  await h.drain()
  assert.equal(result.message.replyOwner, 'human')
  const group = h.store.get(created.id)
  assert.equal(group.turn.sessionId, HUMAN_SESSION)
  assert.equal(group.serial.inflight.expectTurn, true, 'the release window still waits for the person')
  assert.equal(group.serial.inflight.ownerSessionId, HUMAN_SESSION)
})
