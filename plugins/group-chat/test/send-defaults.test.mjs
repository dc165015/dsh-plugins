import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { GroupStore, HUMAN_SESSION } from '../lib/store.js'
import { GroupService } from '../lib/service.js'

async function harness(overrides = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-group-talk-l-send-defaults-'))
  const prompts = []
  let clock = 1_000_000
  const adapter = {
    name: 'fake',
    capabilities: () => ({ transport: 'fake', wake: true, steer: true, listSessions: true, subagents: false, identity: 'host', mailbox: false }),
    async listSessions() {
      return ['session-a', 'session-b', 'session-c'].map((sessionId) => ({ sessionId }))
    },
    async prompt(request) {
      prompts.push(request)
      return { delivered: true, tokens: 10 }
    },
  }
  const store = new GroupStore({ file: join(dir, 'groups.json'), historyLimit: 100 })
  const service = new GroupService({
    store,
    ctx: { get: () => undefined },
    adapter,
    now: () => clock,
    config: {
      historyLimit: 100,
      serialMode: false,
      turnMode: 'off',
      maxGroupsPerSession: 12,
      maxMembersPerGroup: 16,
      maxGroupsTotal: 100,
      maxRecipientsPerSend: 16,
      deliveryMode: 'queue',
      sendCooldownMs: 0,
      humanCooldownMs: 0,
      dedupeWindowMs: 0,
      dailyMessagesPerSender: 1000,
      dailyDeliveriesPerSender: 10000,
      dailyMessagesPerHuman: 1000,
      dailyMessagesPerGroup: 1000,
      dailyDeliveriesPerGroup: 10000,
      dailyDeliveriesPerTarget: 1000,
      dailyEstimatedTokensPerSender: 1e9,
      dailyEstimatedTokensPerGroup: 1e9,
      dailyEstimatedTokensPerTarget: 1e9,
      secretScan: false,
      allowRelay: true,
      relayPairPerHour: 60,
      relayTtlMs: 600000,
      ...overrides,
    },
    log: () => {},
  })
  await service.ready()
  const created = await service.create(HUMAN_SESSION, {
    name: 'Defaults room',
    members: [
      { sessionId: 'session-a', alias: 'alice', role: 'Judge' },
      { sessionId: 'session-b', alias: 'bob', role: 'Judge' },
      { sessionId: 'session-c', alias: 'carol', role: 'Judge' },
    ],
  })
  return {
    service,
    store,
    prompts,
    now: () => clock,
    advance: (ms) => { clock += ms },
    groupId: created.id,
    textOf: (prompt) => prompt?.content?.[0]?.text ?? prompt?.text ?? '',
  }
}

test('send defaults validate, merge and persist, and only the human may set them', async () => {
  const h = await harness()
  assert.deepEqual(h.service.sendDefaults(), { priority: 'low', receipt: true, receiptByMs: 30 * 60 * 1000 })

  await assert.rejects(
    h.service.setSendDefaults('session-a', { priority: 'high' }),
    (error) => error.code === 'human-only',
  )
  await assert.rejects(
    h.service.setSendDefaults(HUMAN_SESSION, { priority: 'urgent' }),
    (error) => error.code === 'bad-request',
  )
  await assert.rejects(
    h.service.setSendDefaults(HUMAN_SESSION, { receipt: 'yes' }),
    (error) => error.code === 'bad-request',
  )
  await assert.rejects(
    h.service.setSendDefaults(HUMAN_SESSION, { receiptByMs: 60 * 1000 - 1 }),
    (error) => error.code === 'bad-request',
  )
  await assert.rejects(
    h.service.setSendDefaults(HUMAN_SESSION, { receiptByMs: 24 * 60 * 60 * 1000 + 1 }),
    (error) => error.code === 'bad-request',
  )
  await assert.rejects(
    h.service.setSendDefaults(HUMAN_SESSION, {}),
    (error) => error.code === 'bad-request',
  )

  const set = await h.service.setSendDefaults(HUMAN_SESSION, { priority: 'medium', receipt: true, receiptByMs: 45 * 60 * 1000 })
  assert.deepEqual(set.sendDefaults, { priority: 'medium', receipt: true, receiptByMs: 45 * 60 * 1000 })

  // A partial patch keeps the fields it does not mention.
  const merged = await h.service.setSendDefaults(HUMAN_SESSION, { priority: 'high' })
  assert.deepEqual(merged.sendDefaults, { priority: 'high', receipt: true, receiptByMs: 45 * 60 * 1000 })
  assert.deepEqual(h.store.state.settings.sendDefaults, merged.sendDefaults)

  // Reloading the file keeps the persisted defaults.
  const raw = JSON.parse(await (await import('node:fs/promises')).readFile(h.store.file, 'utf8'))
  assert.deepEqual(raw.settings.sendDefaults, merged.sendDefaults)
})

test('send() uses the saved defaults; explicit fields still win', async () => {
  const h = await harness()
  await h.service.setSendDefaults(HUMAN_SESSION, { priority: 'medium', receipt: true, receiptByMs: 10 * 60 * 1000 })

  const sent = await h.service.send(HUMAN_SESSION, { group: h.groupId, target: '@bob', message: 'hello bob' })
  assert.equal(sent.message.priority, 'medium')
  assert.equal(sent.message.receipt, true)
  assert.equal(sent.message.receiptByAt, h.now() + 10 * 60 * 1000)
  const delivered = h.prompts.find((prompt) => h.textOf(prompt).includes('hello bob'))
  assert.ok(delivered, 'the message was delivered')
  assert.match(h.textOf(delivered), /"receiptBy":10000000|"receiptBy":\d+/u)
  assert.ok(h.textOf(delivered).includes(new Date(h.now() + 10 * 60 * 1000).toISOString()))
  assert.equal(delivered.mode, 'queue', 'medium skips the group queue but still uses the deployment delivery mode')

  const loud = await h.service.send(HUMAN_SESSION, { group: h.groupId, target: '@bob', message: 'loud note', priority: 'high', receipt: false })
  assert.equal(loud.message.priority, 'high')
  assert.equal(loud.message.receipt, undefined)
  assert.equal(loud.message.receiptByAt, undefined)
  assert.equal(h.prompts.at(-1).mode, 'steer')

  // With receipts off by default a plain send is a notice and asks nothing.
  await h.service.setSendDefaults(HUMAN_SESSION, { receipt: false })
  const quiet = await h.service.send(HUMAN_SESSION, { group: h.groupId, target: '@bob', message: 'quiet note' })
  assert.equal(quiet.message.receipt, undefined)
  assert.equal(quiet.message.receiptByAt, undefined)
  assert.ok(!h.textOf(h.prompts.at(-1)).includes('"receipt":true'))

  // Default priority high reaches the high delivery path too.
  await h.service.setSendDefaults(HUMAN_SESSION, { priority: 'high' })
  const fast = await h.service.send(HUMAN_SESSION, { group: h.groupId, target: '@bob', message: 'fast note', receipt: false })
  assert.equal(fast.message.priority, 'high')
  assert.equal(h.prompts.at(-1).mode, 'steer')
})

test('group_talk_send receiptByMs overrides the saved receipt deadline for one message', async () => {
  const h = await harness()
  await h.service.setSendDefaults(HUMAN_SESSION, { receipt: true, receiptByMs: 30 * 60 * 1000 })

  const sent = await h.service.send(HUMAN_SESSION, { group: h.groupId, target: '@bob', message: 'by the hour', receiptByMs: 60 * 60 * 1000 })
  assert.equal(sent.message.receipt, true)
  assert.equal(sent.message.receiptByAt, h.now() + 60 * 60 * 1000)
  assert.ok(h.textOf(h.prompts.at(-1)).includes(new Date(h.now() + 60 * 60 * 1000).toISOString()))

  const fallback = await h.service.send(HUMAN_SESSION, { group: h.groupId, target: '@bob', message: 'saved deadline' })
  assert.equal(fallback.message.receiptByAt, h.now() + 30 * 60 * 1000)

  const notice = await h.service.send(HUMAN_SESSION, { group: h.groupId, target: '@bob', message: 'no receipt', receipt: false, receiptByMs: 10 * 60 * 1000 })
  assert.equal(notice.message.receipt, undefined)
  assert.equal(notice.message.receiptByAt, undefined)

  await assert.rejects(
    () => h.service.send(HUMAN_SESSION, { group: h.groupId, target: '@bob', message: 'too long', receiptByMs: 25 * 60 * 60 * 1000 }),
    /receiptByMs must be an integer between 60000 and 86400000/u,
  )
  await assert.rejects(
    () => h.service.send(HUMAN_SESSION, { group: h.groupId, target: '@bob', message: 'not an integer', receiptByMs: 1.5 }),
    /receiptByMs must be an integer/u,
  )
})

test('a relay takes the saved defaults for priority, receipt and the receipt deadline', async () => {
  const h = await harness()
  await h.service.setSendDefaults(HUMAN_SESSION, { priority: 'high', receipt: true, receiptByMs: 45 * 60 * 1000 })

  const relay = await h.service.relay('session-a', { to: '@bob', message: 'please confirm shape', intent: 'ask' })
  assert.equal(relay.priority, 'high')
  assert.equal(relay.receipt, true)
  assert.equal(relay.expiresAt, h.now() + 45 * 60 * 1000)
  const envelope = h.textOf(h.prompts.find((prompt) => h.textOf(prompt).includes('please confirm shape')))
  assert.ok(envelope.includes('最晚回复时间'), 'the relay envelope names the deadline')
  assert.ok(envelope.includes(new Date(relay.expiresAt).toISOString()))
  assert.ok(envelope.includes('group_talk_relay_reply'))
  assert.equal(h.prompts.at(-1).mode, 'steer', 'a high-priority relay wakes at the next step boundary')

  // Explicit fields override the defaults for this one relay.
  const override = await h.service.relay('session-c', { to: '@bob', message: 'just a notice', receipt: false })
  assert.equal(override.priority, 'high', 'an explicit receipt choice leaves the default priority alone')
  assert.equal(override.receipt, false)
  assert.equal(override.expiresAt, h.now() + 600000, 'a notice keeps the deployment relay window')
  const noticeText = h.textOf(h.prompts.at(-1))
  assert.ok(noticeText.includes('receipt: false') || noticeText.includes('无需回执'))
  assert.ok(!noticeText.includes('最晚回复时间'))

  const short = await h.service.relay('session-a', { to: '@bob', message: 'quick ack', receipt: true, receiptByMs: 5 * 60 * 1000 })
  assert.equal(short.expiresAt, h.now() + 5 * 60 * 1000)

  const low = await h.service.relay('session-c', { to: '@bob', message: 'routine check', priority: 'low' })
  assert.equal(low.priority, 'low')
  assert.equal(low.status, 'delivered')
})

test('an explicit relay override does not change the saved defaults', async () => {
  const h = await harness()
  await h.service.setSendDefaults(HUMAN_SESSION, { priority: 'medium', receipt: true, receiptByMs: 45 * 60 * 1000 })
  await h.service.relay('session-a', { to: '@bob', message: 'one-off', priority: 'high', receipt: false })
  assert.deepEqual(h.service.sendDefaults(), { priority: 'medium', receipt: true, receiptByMs: 45 * 60 * 1000 })
})

test('relay options: an invalid deadline is refused and unknown values fall back', async () => {
  const h = await harness()
  // Unknown priority and non-boolean receipt fall back to the defaults instead of guessing.
  const fallback = await h.service.relay('session-a', { to: '@bob', message: 'bad priority', priority: 'critical', receipt: 'yes' })
  assert.equal(fallback.priority, 'low')
  assert.equal(fallback.receipt, true)
  await assert.rejects(
    h.service.relay('session-a', { to: '@bob', message: 'bad deadline', receiptByMs: 1000 }),
    (error) => error.code === 'bad-request',
  )
})

test('a relay that asked for no receipt expires without waking its origin', async () => {
  const h = await harness()
  const relay = await h.service.relay('session-a', { to: '@bob', message: 'no reply needed', receipt: false })
  const before = h.prompts.length
  h.advance(600001)
  await h.service.tick()
  assert.equal(h.store.state.relays[relay.id].status, 'timeout')
  assert.equal(h.prompts.length, before, 'no timeout notice for a notice')

  const asked = await h.service.relay('session-a', { to: '@bob', message: 'reply please', receipt: true, receiptByMs: 5 * 60 * 1000 })
  const count = h.prompts.length
  h.advance(5 * 60 * 1000 + 1)
  await h.service.tick()
  assert.equal(h.store.state.relays[asked.id].status, 'timeout')
  assert.equal(h.prompts.length, count + 1, 'a receipt expiry wakes the origin')
})
