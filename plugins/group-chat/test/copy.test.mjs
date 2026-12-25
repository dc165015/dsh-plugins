import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { GroupStore, HUMAN_SESSION } from '../lib/store.js'
import { GroupService } from '../lib/service.js'

const SESSIONS = ['session-a', 'session-b', 'session-c', 'session-d', 'human-agent']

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
  burstWindowMs: 60000,
  maxMessagesPerSenderPerBurst: 1000,
  maxMessagesPerGroupPerBurst: 1000,
  maxMessagesPerHostPerBurst: 1000,
  maxDeliveriesPerTargetPerBurst: 1000,
  maxEstimatedTokensPerSenderPerBurst: 100000000,
  maxEstimatedTokensPerGroupPerBurst: 100000000,
  maxEstimatedTokensPerHostPerBurst: 100000000,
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
  defaultSensitivity: 'internal',
}

async function harness({ sessions = SESSIONS } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-group-talk-l-copy-'))
  const ctx = {
    get(name) {
      if (name !== 'sessionController') return undefined
      return {
        async list() {
          return { items: sessions.map((sessionId) => ({ sessionId })) }
        },
        async prompt() {
          return { accepted: true }
        },
      }
    },
  }
  const store = new GroupStore({ file: join(root, 'groups.json'), historyLimit: 50 })
  const service = new GroupService({ store, ctx, config: { ...BASE_CONFIG }, log: () => {} })
  await service.ready()
  return { service, store, dir: root }
}

async function room(service, name = 'Kickoff') {
  return service.create('session-a', {
    name,
    topic: 'Ship it',
    members: [
      { sessionId: 'session-b', alias: 'bob', role: 'Organizer' },
      { sessionId: 'session-c', alias: 'carol', role: 'Reviewer' },
    ],
  })
}

test('copyGroup copies settings and members but never the transcript or runtime state', async () => {
  const { service, store } = await harness()
  const source = await room(service)
  await service.addMember('session-a', source.id, {
    sessionId: 'session-d',
    alias: 'dave',
    role: 'Ops',
    roleId: 'ops',
    duties: 'Watch the deploys.',
  })
  await service.setOrganizer('session-a', source.id, 'carol', true)
  await service.pauseGroup('session-a', source.id, true, 'maintenance')
  await service.send('session-a', { group: source.id, target: '@bob', message: 'first message' })
  await service.send('session-a', {
    group: source.id,
    target: '@bob,@carol',
    message: 'who takes this?',
    replyOwner: '@bob',
  })
  const before = store.get(source.id)
  assert.ok(before.turn, 'the source holds a turn before the copy is made')

  const copied = await service.copyGroup('session-a', source.id, { name: 'Kickoff copy' })
  assert.notEqual(copied.id, source.id, 'the copy gets a new id')

  const copy = store.get(copied.id)
  assert.equal(copy.name, 'Kickoff copy')
  assert.equal(copy.topic, before.topic, 'the topic is copied')
  assert.equal(copy.sensitivity, before.sensitivity, 'the sensitivity is copied')
  assert.equal(copy.status, 'active', 'the copy starts active even when the source is paused')
  const expectedMembers = before.members
    .filter((member) => member.sessionId !== HUMAN_SESSION)
    .map((member) => ({
      sessionId: member.sessionId,
      alias: member.alias,
      role: member.role,
      roleId: member.roleId,
      duties: member.duties,
      organizer: member.organizer === true,
    }))
  const actualMembers = copy.members
    .filter((member) => member.sessionId !== HUMAN_SESSION)
    .map((member) => ({
      sessionId: member.sessionId,
      alias: member.alias,
      role: member.role,
      roleId: member.roleId,
      duties: member.duties,
      organizer: member.organizer === true,
    }))
  assert.deepEqual(actualMembers, expectedMembers, 'members keep alias, role, roleId, duties and organizer')
  assert.equal(copy.members.find((member) => member.sessionId === 'session-c').organizer, true, 'the organizer grant is copied')
  assert.equal(copy.members.find((member) => member.sessionId === 'session-d').roleId, 'ops', 'the roleId is copied')
  assert.equal(copy.members.find((member) => member.sessionId === 'session-d').duties, 'Watch the deploys.', 'duties are copied')

  assert.equal(copy.messages.length, 1, 'only the creation system row is written into the copy')
  assert.ok(copy.messages[0].text.includes('created'), 'the single row is the creation line')
  assert.ok(!copy.messages.some((message) => message.text === 'first message'), 'the source transcript is not copied')
  assert.equal(copy.audit.length, 1, 'the source audit trail is not copied')
  assert.ok(copy.audit[0].text.includes('copied from "Kickoff"'), 'the creation audit names the source group')

  assert.equal(copy.paused, undefined, 'the pause state is not copied')
  assert.equal(copy.turn, undefined, 'the open turn is not copied')
  assert.equal(copy.queue, undefined, 'a pending queue is not copied')
  assert.equal(copy.serial, undefined, 'serial bookkeeping is not copied')
  assert.equal(copy.breaker, undefined, 'a circuit breaker is not copied')
  assert.equal(before.messages.length, 4, 'the source transcript is untouched')
  assert.ok(before.turn, 'the source turn is untouched')
})

test('an operator or the group owner can copy; other members cannot', async () => {
  const { service } = await harness()
  const humanCreated = await room(service, 'Human room')

  await assert.rejects(
    () => service.copyGroup('session-b', humanCreated.id, { name: 'Not yours' }),
    (error) => error.code === 'owner-only' && /Only the owner/u.test(error.message),
  )

  // The person can copy a room owned by a model session.
  const agentOwned = await service.create('session-a', {
    name: 'Agent room',
    topic: 'Deploys',
    members: [
      { sessionId: 'session-b', alias: 'bob', role: 'Reviewer' },
      { sessionId: 'session-c', alias: 'carol', role: 'Ops' },
    ],
  })
  const humanCopy = await service.copyGroup(HUMAN_SESSION, agentOwned.id, { name: 'Agent room (human copy)' })
  assert.equal(humanCopy.ownerSessionId, HUMAN_SESSION, 'a copy made by the person is owned by the person')
  assert.equal(humanCopy.topic, 'Deploys')
  assert.equal(humanCopy.status, 'active')

  // The owner session can copy its own room.
  const ownerCopy = await service.copyGroup('session-a', agentOwned.id, { name: 'Agent room copy' })
  assert.equal(ownerCopy.ownerSessionId, 'session-a')
  assert.equal(ownerCopy.topic, 'Deploys')
})

test('a copy needs a fresh name, and a dissolved source stays copyable', async () => {
  const { service, store } = await harness()
  const source = await room(service, 'Original')

  await assert.rejects(
    () => service.copyGroup('session-a', source.id, { name: 'Original' }),
    (error) => error.code === 'group-exists' && error.params?.name === 'Original',
  )
  assert.equal(store.get(source.id).name, 'Original', 'a rejected copy leaves the source alone')

  await service.dissolve('session-a', source.id)
  const revived = await service.copyGroup('session-a', source.id, { name: 'Original revived' })
  assert.equal(revived.status, 'active', 'the copy of a dissolved room is active')
  assert.equal(store.get(source.id).status, 'dissolved', 'the dissolved source stays dissolved')
})

test('copying a secret room keeps it secret for the person, and never replays the secret transcript', async () => {
  const { service, store } = await harness()
  const source = await service.create(HUMAN_SESSION, {
    name: 'Private room',
    topic: 'Reviews',
    sensitivity: 'secret',
    members: [
      { sessionId: 'session-b', alias: 'bob', role: 'Reviewer' },
      { sessionId: 'session-c', alias: 'carol', role: 'Reviewer' },
    ],
  })
  await service.send(HUMAN_SESSION, { group: source.id, target: '@bob', message: 'secret payload' })

  const copied = await service.copyGroup(HUMAN_SESSION, source.id, { name: 'Private room 2' })
  assert.equal(copied.sensitivity, 'secret', 'the secret label is copied')
  const copy = store.get(copied.id)
  assert.equal(copy.messages.length, 1, 'the secret transcript stays in the source')
  assert.ok(!JSON.stringify(copy).includes('secret payload'), 'no source message text leaks into the copy')

  // A room owned by a model that the person later marks secret cannot be copied by that model.
  const agentOwned = await service.create('session-a', {
    name: 'Agent secret',
    members: [{ sessionId: 'session-b', alias: 'bob', role: 'Reviewer' }],
  })
  await service.setSensitivity(HUMAN_SESSION, agentOwned.id, 'secret')
  await assert.rejects(
    () => service.copyGroup('session-a', agentOwned.id, { name: 'Agent secret copy' }),
    (error) => error.code === 'sensitivity-human-only',
  )
})

test('a member who disappeared is reported rather than silently dropped from the copy', async () => {
  const { service, store } = await harness()
  const source = await service.create('session-a', {
    name: 'With ghost',
    members: [{ sessionId: 'session-b', alias: 'bob', role: 'Reviewer' }],
  })
  await store.write((draft) => {
    draft.groups[source.id].members.push({
      sessionId: 'session-gone',
      alias: 'ghost',
      role: 'Ops',
      roleId: 'participant',
      duties: '',
      joinedAt: Date.now(),
    })
  })
  await assert.rejects(
    () => service.copyGroup('session-a', source.id, { name: 'With ghost copy' }),
    (error) => error.code === 'session-not-found' && error.params?.session === 'session-gone',
  )
  assert.equal(
    Object.values(store.state.groups).some((group) => group.name === 'With ghost copy'),
    false,
    'no partial copy is left behind when a member cannot be verified',
  )
})
