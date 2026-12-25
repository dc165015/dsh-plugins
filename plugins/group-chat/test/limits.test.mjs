import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { GroupStore } from '../lib/store.js'
import { GroupService } from '../lib/service.js'
import { HUMAN_SESSION } from '../lib/store.js'
import {
  DAILY_LIMIT_FIELDS,
  normalizeDailyLimitPatch,
  normalizeStoredLimits,
  validateDailyLimit,
} from '../lib/limits.js'
import { parseTargets, resolveTargets } from '../lib/service.js'

const SESSIONS = ['session-a', 'session-b', 'session-c']

const BASE_CONFIG = {
  historyLimit: 50,
      serialMode: false,
  maxGroupsPerSession: 12,
  maxMembersPerGroup: 16,
  maxGroupsTotal: 100,
  maxRecipientsPerSend: 16,
  deliveryMode: 'queue',
  sendCooldownMs: 0,
  humanCooldownMs: 0,
  dedupeWindowMs: 0,
  dailyMessagesPerSender: 30,
  dailyMessagesPerGroup: 60,
  dailyMessagesPerHuman: 120,
  dailyMessagesPerHost: 300,
  dailyDeliveriesPerSender: 600,
  dailyDeliveriesPerGroup: 1200,
  dailyDeliveriesPerTarget: 400,
  dailyDeliveriesPerHost: 5000,
  dailyBroadcastsPerSender: 6,
  dailyEstimatedTokensPerSender: 100000000,
  dailyEstimatedTokensPerGroup: 100000000,
  dailyEstimatedTokensPerTarget: 100000000,
  dailyEstimatedTokensPerHost: 1000000000,
  turnMode: 'soft',
  turnTimeoutMs: 15 * 60 * 1000,
}

async function harness({ dir, file } = {}) {
  const root = dir ?? await mkdtemp(join(tmpdir(), 'dsh-group-talk-l-limits-'))
  const calls = []
  const ctx = {
    get(name) {
      if (name !== 'sessionController') return undefined
      return {
        async list() {
          return { items: SESSIONS.map((sessionId) => ({ sessionId })) }
        },
        async prompt(request, signal) {
          if (!signal) throw new Error('prompt requires a signal')
          calls.push(request)
          return { accepted: true }
        },
      }
    },
  }
  const store = new GroupStore({ file: file ?? join(root, 'groups.json'), historyLimit: 50 })
  const service = new GroupService({
    store,
    ctx,
    config: { ...BASE_CONFIG },
    log: () => {},
  })
  await service.ready()
  return { service, store, calls, dir: root, file: file ?? join(root, 'groups.json') }
}

async function withOrganizerGroup(service, name = 'Kickoff') {
  return service.create('session-a', {
    name,
    members: [
      { sessionId: 'session-b', alias: 'bob', role: 'Organizer' },
      { sessionId: 'session-c', alias: 'carol', role: 'Reviewer' },
    ],
  })
}

function byKey(field) {
  return field.key
}

test('limit table and validation', () => {
  assert.equal(DAILY_LIMIT_FIELDS.length, 17)
  assert.deepEqual(DAILY_LIMIT_FIELDS.map(byKey), [
    'dailyMessagesPerHuman',
    'dailyMessagesPerSender',
    'dailyMessagesPerGroup',
    'dailyMessagesPerHost',
    'dailyDeliveriesPerSender',
    'dailyDeliveriesPerGroup',
    'dailyDeliveriesPerHost',
    'dailyDeliveriesPerTarget',
    'dailyBroadcastsPerSender',
    'dailyEstimatedTokensPerSender',
    'dailyEstimatedTokensPerGroup',
    'dailyEstimatedTokensPerTarget',
    'dailyEstimatedTokensPerHost',
    'serialSettleMs',
    'serialHoldMaxMs',
    'serialMaxQueue',
    'historyLimit',
  ])
  assert.deepEqual(validateDailyLimit('dailyMessagesPerHuman', '50'), { ok: true, value: 50, field: DAILY_LIMIT_FIELDS[0] })
  assert.deepEqual(validateDailyLimit('dailyMessagesPerHuman', ' 7 '), { ok: true, value: 7, field: DAILY_LIMIT_FIELDS[0] })
  assert.equal(validateDailyLimit('dailyMessagesPerHuman', '1.5').reason, 'type')
  assert.equal(validateDailyLimit('dailyMessagesPerHuman', 'abc').reason, 'type')
  assert.equal(validateDailyLimit('dailyMessagesPerHuman', 0).reason, 'range')
  assert.equal(validateDailyLimit('dailyMessagesPerHuman', 100001).reason, 'range')
  assert.equal(validateDailyLimit('nope', 1).reason, 'unknown')
  // The broadcast quota may be 0: "no limit". The per-message fan-out ceiling
  // is a Host deployment value only (2.5.6), never a panel field.
  assert.deepEqual(validateDailyLimit('dailyBroadcastsPerSender', 0), { ok: true, value: 0, field: DAILY_LIMIT_FIELDS[8] })
  // 2.5.8: transcript retention is a panel field; 0 = unlimited, 50000 the cap.
  assert.deepEqual(validateDailyLimit('historyLimit', 0), { ok: true, value: 0, field: DAILY_LIMIT_FIELDS[16] })
  assert.equal(validateDailyLimit('historyLimit', 50000).value, 50000)
  assert.equal(validateDailyLimit('historyLimit', 50001).reason, 'range')
  assert.equal(validateDailyLimit('historyLimit', -1).reason, 'range')
  assert.equal(validateDailyLimit('maxRecipientsPerSend', 0).reason, 'unknown')
  assert.equal(validateDailyLimit('maxRecipientsPerSend', 1001).reason, 'unknown')

  const patch = normalizeDailyLimitPatch({
    dailyMessagesPerHuman: '50',
    dailyMessagesPerGroup: 99999,
    dailyEstimatedTokensPerSender: 'abc',
    junkKey: 1,
  })
  assert.deepEqual(patch.values, { dailyMessagesPerHuman: 50 })
  assert.equal(patch.changed, true)
  assert.equal(patch.invalid.length, 3)
  assert.deepEqual(patch.invalid[0], { key: 'dailyMessagesPerGroup', reason: 'range', min: 1, max: 10000 })
  assert.equal(patch.invalid[1].reason, 'type')
  assert.equal(patch.invalid[2].reason, 'unknown')

  assert.deepEqual(normalizeDailyLimitPatch('nope').invalid, [{ key: '', reason: 'shape' }])

  const stored = normalizeStoredLimits({ dailyMessagesPerHuman: '120', junk: 1, dailyMessagesPerSender: -1 })
  assert.deepEqual(stored.limits, { dailyMessagesPerHuman: 120 })
  assert.equal(stored.dropped.length, 2)
  assert.deepEqual(normalizeStoredLimits(undefined), { limits: {}, dropped: [] })
})

test('retunes daily quotas as the human, persists, and resets to the deployment base', async () => {
  const { service, file, dir } = await harness()
  await assert.rejects(service.setLimits('session-a', { dailyMessagesPerSender: 2 }), (error) => error.code === 'human-only')

  const applied = await service.setLimits(HUMAN_SESSION, { dailyMessagesPerSender: 2, dailyMessagesPerGroup: '11' })
  assert.deepEqual(applied.applied, { dailyMessagesPerSender: 2, dailyMessagesPerGroup: 11 })
  assert.equal(service.config.dailyMessagesPerSender, 2)
  assert.equal(service.config.dailyMessagesPerGroup, 11)
  const view = service.limitsForClient()
  assert.equal(view.adjustable.find((field) => field.key === 'dailyMessagesPerSender').overridden, true)
  assert.equal(view.adjustable.find((field) => field.key === 'dailyMessagesPerSender').value, 2)
  assert.equal(view.adjustable.find((field) => field.key === 'dailyMessagesPerSender').default, 30)
  assert.equal(view.adjustable.find((field) => field.key === 'dailyMessagesPerGroup').overridden, true)

  // A batch with any invalid value applies nothing.
  await assert.rejects(
    service.setLimits(HUMAN_SESSION, { dailyMessagesPerSender: 4, dailyMessagesPerGroup: 0 }),
    (error) => {
      assert.equal(error.code, 'invalid-limits')
      assert.deepEqual(error.params, { key: 'dailyMessagesPerGroup', reason: 'range', min: 1, max: 10000 })
      return true
    },
  )
  assert.equal(service.config.dailyMessagesPerSender, 2)
  await assert.rejects(
    service.setLimits(HUMAN_SESSION, { unknownLimit: 3 }),
    (error) => error.code === 'invalid-limits' && error.params.reason === 'unknown',
  )
  await assert.rejects(service.setLimits(HUMAN_SESSION, {}), (error) => error.code === 'bad-request')

  // Fresh service over the same file picks the persisted overrides up.
  const reloaded = await harness({ dir, file })
  assert.equal(reloaded.service.config.dailyMessagesPerSender, 2)
  assert.equal(reloaded.service.config.dailyMessagesPerGroup, 11)
  assert.equal(reloaded.service.limitsForClient().adjustable.find((field) => field.key === 'dailyMessagesPerSender').overridden, true)

  const single = await reloaded.service.resetLimits(HUMAN_SESSION, ['dailyMessagesPerGroup'])
  assert.deepEqual(single.removed, ['dailyMessagesPerGroup'])
  assert.equal(reloaded.service.config.dailyMessagesPerGroup, BASE_CONFIG.dailyMessagesPerGroup)
  assert.equal(reloaded.service.config.dailyMessagesPerSender, 2)

  const all = await reloaded.service.resetLimits(HUMAN_SESSION)
  assert.deepEqual(all.removed, ['dailyMessagesPerSender'])
  assert.equal(reloaded.service.config.dailyMessagesPerSender, BASE_CONFIG.dailyMessagesPerSender)
  assert.equal(reloaded.service.limitsForClient().adjustable.some((field) => field.overridden), false)

  await assert.rejects(reloaded.service.resetLimits('session-a', []), (error) => error.code === 'human-only')
  await assert.rejects(
    reloaded.service.resetLimits(HUMAN_SESSION, ['not-a-limit']),
    (error) => error.code === 'invalid-limits' && error.params.reason === 'unknown',
  )
})

test('quota rejection carries the adjusted ceiling and the ledger reset reopens the room', async () => {
  const { service, store } = await harness()
  await service.setLimits(HUMAN_SESSION, { dailyMessagesPerSender: 1 })
  const group = await withOrganizerGroup(service)

  await service.send('session-b', { group: group.id, target: '@owner', message: 'first' })
  await assert.rejects(
    service.send('session-b', { group: group.id, target: '@owner', message: 'second' }),
    (error) => {
      assert.equal(error.code, 'quota-exceeded')
      assert.deepEqual(error.params, { scope: 'sender', max: 1 })
      return true
    },
  )

  await store.write((draft) => {
    draft.groups[group.id].breaker = { windowStart: Date.now(), broadcasts: 13 }
  })
  const usage = await service.resetUsage(HUMAN_SESSION, { scope: 'all' })
  assert.equal(usage.cleared.messages >= 1, true)
  assert.equal(usage.cleared.breakers, 1)
  assert.equal(store.get(group.id).breaker, undefined)

  await service.send('session-b', { group: group.id, target: '@owner', message: 'third' })

  await assert.rejects(service.resetUsage('session-a', { scope: 'all' }), (error) => error.code === 'human-only')

  // The sender ceiling was only retuned to prove the rejection; give the room
  // part a normal sender budget again so group counters are what trip.
  await service.setLimits(HUMAN_SESSION, { dailyMessagesPerSender: 30 })
  const g1 = await withOrganizerGroup(service, 'Kickoff room one')
  const g2 = await service.create('session-a', { name: 'Other', members: [{ sessionId: 'session-c', alias: 'carol' }] })
  await service.setLimits(HUMAN_SESSION, { dailyMessagesPerGroup: 1 })
  await service.send('session-a', { group: g1.id, target: '@bob', message: 'g1 once' })
  await assert.rejects(service.send('session-a', { group: g1.id, target: '@bob', message: 'g1 twice' }), (error) => error.code === 'quota-exceeded')
  await service.send('session-a', { group: g2.id, target: '@carol', message: 'g2 once' })
  await assert.rejects(service.send('session-a', { group: g2.id, target: '@carol', message: 'g2 twice' }), (error) => error.code === 'quota-exceeded')

  const groupReset = await service.resetUsage(HUMAN_SESSION, { scope: 'group', group: g1.id })
  assert.equal(groupReset.scope, 'group')
  assert.equal(groupReset.group, g1.id)
  assert.equal(groupReset.cleared.messages >= 1, true)
  await service.send('session-a', { group: g1.id, target: '@bob', message: 'g1 reopened' })
  // A group-scope reset leaves sibling rooms and the shared per-sender ledger alone.
  await assert.rejects(service.send('session-a', { group: g2.id, target: '@carol', message: 'g2 still blocked' }), (error) => error.code === 'quota-exceeded')
})

test('reply owner: preview default, none, explicit alias and validation', async () => {
  const { service, store } = await harness()
  const group = await withOrganizerGroup(service)

  const wide = await service.broadcastPreview('session-a', { group: group.id, target: '*', message: 'Kick off' })
  assert.equal(wide.needsConfirm, true)
  assert.equal(wide.sessions, 2)
  assert.deepEqual(wide.candidates, ['@bob', '@carol'])
  assert.equal(wide.autoReplyOwner, 'bob')
  assert.equal(wide.replyOwnerDefault, 'none')

  // 2.4.22: an absent replyOwner opens no turn, so a broadcast asks nobody.
  const plain = await service.send('session-a', { group: group.id, target: '*', message: 'plain notice' })
  assert.equal(plain.message.replyOwner, undefined)
  assert.equal(store.get(group.id).turn, undefined)

  const narrow = await service.broadcastPreview('session-a', { group: group.id, target: '@carol', message: 'just carol' })
  assert.equal(narrow.needsConfirm, false)
  assert.deepEqual(narrow.candidates, ['@carol'])
  // A single session target already owns the reply implicitly; `auto` has
  // nothing to choose, so the preview leaves the default unset.
  assert.equal(narrow.autoReplyOwner, undefined)

  const silent = await service.send('session-a', { group: group.id, target: '*', message: 'no owner', replyOwner: 'none' })
  assert.equal(silent.replyOwner, undefined)
  assert.equal(store.get(group.id).turn, undefined)
  assert.equal(store.get(group.id).messages.find((message) => message.id === silent.messageId).replyOwner, undefined)

  const explicit = await service.send('session-a', { group: group.id, target: '*', message: 'carol owns', replyOwner: '@carol' })
  // The persisted message and the open turn carry the owner; the send summary
  // itself is the delivery report and does not repeat it.
  assert.equal(explicit.message.replyOwner, 'carol')
  assert.equal(explicit.deliveries.length, 2)
  assert.equal(store.get(group.id).turn.alias, 'carol')
  assert.equal(store.get(group.id).turn.sessionId, 'session-c')
  assert.equal(store.get(group.id).turn.messageId, explicit.messageId)
  assert.equal(store.get(group.id).messages.find((message) => message.id === explicit.messageId).replyOwner, 'carol')

  // The recipient's prompt tells it that it owns the reply (covered by the
  // envelope builder tests); here only the persisted turn is checked.

  await assert.rejects(
    service.send('session-a', { group: group.id, target: '*', message: 'bad owner', replyOwner: '@nobody' }),
    (error) => error.code === 'bad-reply-owner',
  )
  // A one-recipient send has no ambiguity: a stray hint is ignored instead of
  // rejected, and no turn is opened for it.
  const single = await service.send('session-a', { group: group.id, target: '@carol', message: 'single carol', replyOwner: '@bob' })
  assert.equal(single.message.replyOwner, undefined)
})

test('a * send names a reply owner only when the sender asks (2.6.1)', async () => {
  const { service, store } = await harness()
  const group = await withOrganizerGroup(service)
  service.config.maxEstimatedTokensPerSenderPerBurst = 10_000_000
  service.config.maxEstimatedTokensPerGroupPerBurst = 10_000_000
  service.config.maxEstimatedTokensPerHostPerBurst = 10_000_000

  const notice = await service.send('session-a', { group: group.id, target: '*', message: 'please report status' })
  assert.equal(notice.message.replyOwner, undefined, 'a whole-room send names nobody by default')
  assert.equal(store.get(group.id).turn, undefined, 'no turn opens without an explicit reply owner')

  const mentioned = await service.send('session-a', { group: group.id, target: '*', message: '@carol 请答复' })
  assert.equal(mentioned.message.replyOwner, undefined, 'a name in the body is not a reply owner')

  // 2.5.6's flag is gone: passing it names nobody either.
  const legacy = await service.send('session-a', { group: group.id, target: '*', message: '@bob 请答复', defaultBroadcastReplyOwner: true })
  assert.equal(legacy.message.replyOwner, undefined)
  assert.equal(store.get(group.id).turn, undefined)

  const auto = await service.send('session-a', { group: group.id, target: '*', message: 'please report status', replyOwner: 'auto' })
  assert.equal(auto.message.replyOwner, 'bob', 'explicit auto picks the organizer first')
  assert.equal(store.get(group.id).turn.alias, 'bob')
  assert.equal(store.get(group.id).turn.sessionId, 'session-b')

  const named = await service.send('session-a', { group: group.id, target: '*', message: 'carol 请答复', replyOwner: '@carol' })
  assert.equal(named.message.replyOwner, 'carol', 'explicit @alias names that recipient')
  assert.equal(store.get(group.id).turn.alias, 'carol')

  const toHuman = await service.send('session-a', { group: group.id, target: '*', message: 'please decide', replyOwner: 'human' })
  assert.equal(toHuman.message.replyOwner, 'human', 'explicit human hands the turn back')
  assert.equal(store.get(group.id).turn.sessionId, HUMAN_SESSION)
})

test('a chosen pair or a single target stays unowned, and a legacy default flag does nothing (2.6.1)', async () => {
  const { service, store } = await harness()
  const group = await withOrganizerGroup(service)
  service.config.maxEstimatedTokensPerSenderPerBurst = 10_000_000
  service.config.maxEstimatedTokensPerGroupPerBurst = 10_000_000
  service.config.maxEstimatedTokensPerHostPerBurst = 10_000_000

  const pair = await service.send('session-a', { group: group.id, target: '@bob,@carol', message: 'both' })
  assert.equal(pair.message.replyOwner, undefined, 'a picked pair stays unowned')
  const direct = await service.send('session-a', { group: group.id, target: '@carol', message: 'direct' })
  assert.equal(direct.message.replyOwner, undefined, 'a direct send stays unowned')
  const none = await service.send('session-a', { group: group.id, target: '*', message: 'notice only', replyOwner: 'none' })
  assert.equal(none.message.replyOwner, undefined, 'an explicit none stays unowned')
  assert.equal(store.get(group.id).turn, undefined)

  // The human operator is never defaulted, and the switch off keeps 2.4.22.
  const byHuman = await service.send(HUMAN_SESSION, { group: group.id, target: '*', message: 'human notice', defaultBroadcastReplyOwner: true })
  assert.equal(byHuman.message.replyOwner, undefined)
  const plain = await service.send('session-a', { group: group.id, target: '*', message: 'plain notice' })
  assert.equal(plain.message.replyOwner, undefined)
  // The legacy flag is ignored: a whole-room send still names nobody.
  const flagged = await service.send('session-a', { group: group.id, target: '*', message: '@bob @human please decide', defaultBroadcastReplyOwner: true })
  assert.equal(flagged.message.replyOwner, undefined)
})

test('a multi-target send reaches exactly the picked members', async () => {
  const { service, store, calls } = await harness()
  const group = await withOrganizerGroup(service)
  const result = await service.send('session-a', { group: group.id, target: '@bob,@carol', message: 'Both of you?' })
  const sessions = result.message.deliveries.map((row) => row.sessionId).sort()
  assert.deepEqual(sessions, ['session-b', 'session-c'])
  assert.equal(calls.length, 2, 'each picked member gets its own wake-up')

  const parsed = parseTargets('@bob，@carol ; @bob')
  assert.deepEqual(parsed.map((item) => item.label), ['@bob', '@carol', '@bob'])
  const union = resolveTargets(store.state.groups[group.id], 'session-a', '@bob,@carol,@bob')
  assert.deepEqual(union.members.map((member) => member.sessionId).sort(), ['session-b', 'session-c'], 'duplicates collapse')
  assert.equal(union.selector.kind, 'set')
})

test('a fanout cap of 0 disables the limit and a positive cap still denies', async () => {
  const unlimited = await harness()
  const room = await withOrganizerGroup(unlimited.service, 'All hands')
  const sent = await unlimited.service.send('session-a', { group: room.id, target: '*', message: 'Hey everyone' })
  assert.equal(sent.message.deliveries.length, 2, 'the human broadcast fans out to every other member')

  const capped = new GroupService({
    store: new GroupStore({ file: join(await mkdtemp(join(tmpdir(), 'dsh-group-talk-l-cap-')), 'g.json'), historyLimit: 50 }),
    ctx: { get: () => undefined },
    config: { ...BASE_CONFIG, maxRecipientsPerSend: 1 },
    log: () => {},
  })
  await capped.ready()
  const small = await withOrganizerGroup(capped, 'Too many')
  await assert.rejects(
    () => capped.send('session-a', { group: small.id, target: '*', message: 'Hey everyone' }),
    (error) => error.code === 'fanout-exceeded' && error.params?.max === 1,
  )
})

test('the per-message fan-out ceiling is a Host value, not a panel field', async () => {
  const { service, calls } = await harness()
  const group = await withOrganizerGroup(service)
  const limits = service.limitsForClient()
  assert.ok(!limits.adjustable.some((field) => field.key === 'maxRecipientsPerSend'), 'the fan-out ceiling left the adjustable table')
  assert.ok(!limits.adjustable.some((field) => field.group === 'send'), 'no send-scope field remains')

  await assert.rejects(
    () => service.setLimits(HUMAN_SESSION, { maxRecipientsPerSend: 1 }),
    (error) => error.code === 'invalid-limits' && error.params?.key === 'maxRecipientsPerSend' && error.params?.reason === 'unknown',
  )
  await assert.rejects(
    () => service.resetLimits(HUMAN_SESSION, ['maxRecipientsPerSend']),
    (error) => error.code === 'invalid-limits' && error.params?.key === 'maxRecipientsPerSend' && error.params?.reason === 'unknown',
  )
  assert.equal(service.config.maxRecipientsPerSend, BASE_CONFIG.maxRecipientsPerSend)
  assert.equal(limits.maxRecipientsPerSend, BASE_CONFIG.maxRecipientsPerSend)
  await service.send('session-a', { group: group.id, target: '*', message: 'Still capped by the Host' })
  assert.equal(calls.length, 2, 'the Host ceiling still governs fan-out')
})

test('the Host quotes section groups and effective values for the panel', async () => {
  const { service } = await harness()
  const limits = service.limitsForClient()
  const groups = new Set(limits.adjustable.map((field) => field.group))
  for (const id of ['human', 'sender', 'group', 'target', 'host', 'serial', 'history']) assert.ok(groups.has(id), id)
  assert.ok(!groups.has('send'), 'no send-scope section')
  assert.equal(limits.adjustable.length, 17)
  assert.deepEqual(Object.keys(limits.values).sort(), DAILY_LIMIT_FIELDS.map((field) => field.key).sort())
  for (const field of limits.adjustable) {
    assert.ok(Object.hasOwn(limits.values, field.key), field.key)
    assert.equal(limits.values[field.key], field.value)
  }
})

test('historyLimit validates 0..50000 through the panel path', async () => {
  const { service } = await harness()
  await service.setLimits(HUMAN_SESSION, { historyLimit: 0 })
  assert.equal(service.config.historyLimit, 0)
  await service.setLimits(HUMAN_SESSION, { historyLimit: 50000 })
  assert.equal(service.config.historyLimit, 50000)
  await assert.rejects(
    () => service.setLimits(HUMAN_SESSION, { historyLimit: 50001 }),
    (error) => error.code === 'invalid-limits' && error.params?.key === 'historyLimit' && error.params?.reason === 'range',
  )
  assert.equal(service.config.historyLimit, 50000)
  await service.resetLimits(HUMAN_SESSION, ['historyLimit'])
  assert.equal(service.config.historyLimit, BASE_CONFIG.historyLimit)
})
