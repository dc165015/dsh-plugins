import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  createSessionComposeTracker,
  renderSessionComposeGuidance,
  sessionComposeLine,
  SESSION_COMPOSE_GUIDANCE_LIMIT,
} from '../lib/compose.js'
import { apply } from '../lib/index.js'
import { GroupService } from '../lib/service.js'
import {
  GroupStore,
  HUMAN_SESSION,
  normalizeSessionCompose,
  normalizeSessionComposeEntry,
  normalizeState,
  SESSION_COMPOSE_DEFAULT_PRIORITY,
  SESSION_COMPOSE_DEFAULT_REQUIRE_REPLY,
  SESSION_COMPOSE_LIMIT,
} from '../lib/store.js'

async function harness(overrides = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-group-talk-l-session-compose-'))
  const file = join(dir, 'groups.json')
  let clock = 5_000
  const store = new GroupStore({ file, historyLimit: 100 })
  const service = new GroupService({
    store,
    ctx: { get: () => undefined },
    adapter: {
      name: 'fake',
      capabilities: () => ({ transport: 'fake', wake: true, steer: true, listSessions: true, subagents: false, identity: 'host', mailbox: false }),
      async listSessions() {
        return ['session-x', 'session-y'].map((sessionId) => ({ sessionId }))
      },
      async prompt() {
        return { delivered: true, tokens: 1 }
      },
    },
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
  return { dir, file, store, service, now: () => clock }
}

const messageOf = (rpcId) => ({ role: 'user', content: '', source: { kind: 'user', rpcId } })
const agent = { id: 'session-x' }

test('composer choices default to the lowest priority with reply required, only the human sets them, and they persist (2.12.0)', async () => {
  const h = await harness()
  assert.deepEqual(h.service.sessionCompose(), {})
  assert.equal(SESSION_COMPOSE_DEFAULT_PRIORITY, 'lowest')
  assert.equal(normalizeSessionComposeEntry(undefined), undefined)
  for (const priority of ['lowest', 'low', 'medium', 'high', 'highest']) {
    assert.equal(normalizeSessionComposeEntry({ priority, requireReply: false }).priority, priority)
  }
  assert.equal(normalizeSessionComposeEntry({ priority: 'high', requireReply: false }).priority, 'high')

  await assert.rejects(
    h.service.setSessionCompose('session-a', 'session-x', { priority: 'high' }),
    (error) => error.code === 'human-only',
  )
  await assert.rejects(
    h.service.setSessionCompose(HUMAN_SESSION, 'bad id', { priority: 'high' }),
    (error) => error.code === 'invalid-session',
  )
  await assert.rejects(
    h.service.setSessionCompose(HUMAN_SESSION, 'session-x', { priority: 'urgent' }),
    (error) => error.code === 'bad-request',
  )
  await assert.rejects(
    h.service.setSessionCompose(HUMAN_SESSION, 'session-x', { requireReply: 'yes' }),
    (error) => error.code === 'bad-request',
  )
  await assert.rejects(
    h.service.setSessionCompose(HUMAN_SESSION, 'session-x', {}),
    (error) => error.code === 'bad-request',
  )

  const set = await h.service.setSessionCompose(HUMAN_SESSION, 'session-x', { priority: 'high', requireReply: false })
  assert.deepEqual(set.sessionCompose['session-x'], { priority: 'high', requireReply: false, updatedAt: 5_000 })
  const merged = await h.service.setSessionCompose(HUMAN_SESSION, 'session-x', { requireReply: true })
  assert.equal(merged.sessionCompose['session-x'].priority, 'high', 'a later choice keeps the other field')
  assert.equal(merged.sessionCompose['session-x'].requireReply, true)

  const reloaded = new GroupStore({ file: h.file, historyLimit: 100 })
  await reloaded.ready
  const persisted = normalizeSessionComposeEntry(reloaded.state.sessionCompose['session-x'])
  assert.deepEqual(persisted, { priority: 'high', requireReply: true, updatedAt: 5_000 })
})

test('stored composer choices drop unusable sessions, default bad fields, and stay bounded (2.8.0)', () => {
  assert.deepEqual(normalizeSessionCompose(undefined), {})
  const normalized = normalizeSessionCompose({
    'session-good': { priority: 'medium', requireReply: false, updatedAt: 7 },
    'session-odd': { priority: 'urgent', requireReply: 'yes', updatedAt: 'x' },
    'bad id': { priority: 'high', requireReply: false, updatedAt: 1 },
    ['s'.repeat(201)]: { priority: 'high', requireReply: false, updatedAt: 1 },
    'session-empty': null,
    'session-number': 5,
  })
  assert.equal(normalizeSessionCompose({ 'session-low': { priority: 'low', requireReply: true, updatedAt: 1 } })['session-low'].priority, 'low', 'the fourth level low stays valid')
  assert.deepEqual(Object.keys(normalized).sort(), ['session-good', 'session-odd'])
  assert.deepEqual(normalized['session-odd'], {
    priority: SESSION_COMPOSE_DEFAULT_PRIORITY,
    requireReply: SESSION_COMPOSE_DEFAULT_REQUIRE_REPLY,
    updatedAt: 0,
  })

  const many = {}
  for (let index = 0; index < SESSION_COMPOSE_LIMIT + 20; index++) {
    many[`session-${index}`] = { priority: 'low', requireReply: true, updatedAt: index }
  }
  const bounded = normalizeSessionCompose(many)
  assert.equal(Object.keys(bounded).length, SESSION_COMPOSE_LIMIT, 'the store keeps the newest entries only')
  assert.equal(bounded['session-0'], undefined)
  assert.notEqual(bounded[`session-${SESSION_COMPOSE_LIMIT + 19}`], undefined)
})

test('composer guidance follows each prompt from inbox entry to claim to its own turn end (2.8.0)', async () => {
  const h = await harness()
  const tracker = createSessionComposeTracker({ service: h.service })
  assert.equal(tracker.guidanceFor('session-x'), '')

  // A default choice contributes nothing, exactly like a session never touched.
  tracker.observeInserted({ agent, message: messageOf('r1') })
  tracker.observeClaimed({ agent, message: messageOf('r1'), turn: 1 })
  assert.equal(tracker.guidanceFor('session-x'), '')
  tracker.observeSessionEvent({ id: 'session-x' }, { type: 'turn/end', data: { turn: 1 } })

  await h.service.setSessionCompose(HUMAN_SESSION, 'session-x', { priority: 'high', requireReply: false })
  tracker.observeInserted({ agent, message: messageOf('r2') })
  // The choice captured at entry belongs to that prompt, even if the stored
  // choice changes while the prompt is still queued.
  await h.service.setSessionCompose(HUMAN_SESSION, 'session-x', { priority: 'low', requireReply: true })
  tracker.observeClaimed({ agent, message: messageOf('r2'), turn: 2 })
  const guidance = tracker.guidanceFor('session-x')
  assert.equal(
    guidance,
    `【会话消息设置】用户在本会话输入框选择了（按收到顺序）：\n1. ${sessionComposeLine({ priority: 'high', requireReply: false })}`,
  )
  assert.match(guidance, /优先级 高（下一回合队首）/u)
  assert.match(guidance, /不必回复/u)
  // Another turn's end leaves it alone; its own turn end clears it.
  tracker.observeSessionEvent({ id: 'session-x' }, { type: 'turn/end', data: { turn: 1 } })
  assert.equal(tracker.guidanceFor('session-x'), guidance)
  tracker.observeSessionEvent({ id: 'session-x' }, { type: 'turn/end', data: { turn: 2 } })
  assert.equal(tracker.guidanceFor('session-x'), '')

  // A claim with no captured entry falls back to the stored choice.
  await h.service.setSessionCompose(HUMAN_SESSION, 'session-x', { priority: 'medium', requireReply: true })
  tracker.observeClaimed({ agent, message: messageOf('r3'), turn: 3 })
  assert.match(tracker.guidanceFor('session-x'), /优先级 中（排在低优先级之前）/u)
  assert.equal(tracker.guidanceFor('session-y'), '', 'another session is untouched')

  // A discarded prompt does not carry a captured choice into a later claim.
  tracker.observeInserted({ agent: { id: 'session-y' }, message: messageOf('r4') })
  tracker.observeDiscarded({ message: messageOf('r4') })
  tracker.observeClaimed({ agent: { id: 'session-y' }, message: messageOf('r4'), turn: 1 })
  assert.equal(tracker.guidanceFor('session-y'), '')

  tracker.forgetAgent(agent)
  assert.equal(tracker.guidanceFor('session-x'), '')
})

test('a turn lists at most three composer choices and ignores duplicates (2.8.0)', async () => {
  const h = await harness()
  const tracker = createSessionComposeTracker({ service: h.service })
  await h.service.setSessionCompose(HUMAN_SESSION, 'session-x', { priority: 'high', requireReply: true })
  for (let index = 0; index < 5; index++) {
    tracker.observeInserted({ agent, message: messageOf(`m${index}`) })
    tracker.observeClaimed({ agent, message: messageOf(`m${index}`), turn: 7 })
  }
  const lines = tracker.guidanceFor('session-x').split('\n')
  assert.equal(lines.length, 1 + SESSION_COMPOSE_GUIDANCE_LIMIT)
  assert.match(lines[0], /【会话消息设置】/u)
  assert.match(lines[3], /^3\. 优先级 高/u)
  tracker.observeClaimed({ agent, message: messageOf('m0'), turn: 7 })
  assert.equal(tracker.guidanceFor('session-x').split('\n').length, 1 + SESSION_COMPOSE_GUIDANCE_LIMIT)

  assert.equal(renderSessionComposeGuidance([]), '')
  assert.equal(renderSessionComposeGuidance([{ priority: 'lowest', requireReply: true }]), '')
  assert.match(renderSessionComposeGuidance([{ priority: 'low', requireReply: true }]), /优先级 低（普通队尾）/u)
  assert.equal(sessionComposeLine({ priority: 'lowest', requireReply: true }), '优先级 最低（空闲时送达）：等本会话空闲、没有更早的排队消息时再处理这条消息；要求回复：处理完必须给出答复，不要静默结束。')
})

test('a 2.x store migrates composer priority low/medium/high onto the five levels (2.12.0)', () => {
  const legacy = {
    version: 2,
    groups: {},
    sessionCompose: {
      'session-a': { priority: 'low', requireReply: false, updatedAt: 3 },
      'session-b': { priority: 'medium', requireReply: true, updatedAt: 2 },
      'session-c': { priority: 'high', requireReply: true, updatedAt: 1 },
    },
  }
  const { state } = normalizeState(legacy)
  assert.equal(state.version, 3)
  assert.equal(state.sessionCompose['session-a'].priority, 'lowest')
  assert.equal(state.sessionCompose['session-b'].priority, 'medium')
  assert.equal(state.sessionCompose['session-c'].priority, 'highest')
  const current = normalizeState({
    ...legacy,
    version: 3,
    sessionCompose: { 'session-b': { priority: 'low', requireReply: true, updatedAt: 2 } },
  })
  assert.equal(current.state.sessionCompose['session-b'].priority, 'low', 'a v3 document keeps low as the fourth level')
})

async function mountHttp() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-group-talk-l-compose-http-'))
  const file = join(dir, 'groups.json')
  const registered = []
  const ctx = {
    agents: { list: () => [], get: () => undefined },
    commands: { register: () => () => {} },
    effect: (factory) => factory(),
    on: () => () => {},
    systemPrompt: { context: () => () => {} },
    get: (name) => {
      if (name !== 'sessionController') return undefined
      return { async list() { return { items: [{ sessionId: 'session-a' }] } }, async prompt() { return { accepted: true } } }
    },
    inject: (_deps, callback) => callback({
      connection: { fetch: { register: (route) => { registered.push(route); return () => {} } } },
      effect: (factory) => factory(),
    }),
  }
  const dispose = apply(ctx, { dataFile: file, historyLimit: 50, serialMode: false, sendCooldownMs: 0, dedupeWindowMs: 0 })
  await new Promise((resolve) => setImmediate(resolve))
  return { route: registered[0], dispose }
}

test('the HTTP route saves composer choices and the composer can ask for them alone (2.8.0)', async () => {
  const { route, dispose } = await mountHttp()
  try {
    const composeOnly = await route.fetch(new Request('http://localhost/api/group-talk-l?sessionId=human&compose=1'))
    assert.equal(composeOnly.status, 200)
    const emptyBody = await composeOnly.json()
    assert.deepEqual(emptyBody.sessionCompose, {})
    assert.equal(emptyBody.groups, undefined, 'the composer answer does not load every group')

    const saved = await route.fetch(new Request('http://localhost/api/group-talk-l', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'setSessionCompose', targetSessionId: 'session-a', priority: 'high', requireReply: false }),
    }))
    assert.equal(saved.status, 200)
    assert.equal((await saved.json()).sessionCompose['session-a'].priority, 'high')

    const composed = await (await route.fetch(new Request('http://localhost/api/group-talk-l?sessionId=human&compose=1'))).json()
    assert.equal(composed.sessionCompose['session-a'].requireReply, false)
    assert.deepEqual(Object.keys(composed).sort(), ['sessionCompose', 'version'])

    const full = await (await route.fetch(new Request('http://localhost/api/group-talk-l?sessionId=human'))).json()
    assert.equal(full.sessionCompose['session-a'].priority, 'high')

    const stranger = await route.fetch(new Request('http://localhost/api/group-talk-l', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'session-a', action: 'setSessionCompose', targetSessionId: 'session-a', priority: 'high' }),
    }))
    assert.equal(stranger.status, 403)
    assert.equal((await stranger.json()).error.code, 'human-only')
  } finally {
    dispose()
  }
})
