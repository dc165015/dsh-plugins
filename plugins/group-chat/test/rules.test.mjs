import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { createGroupCommand, parseGroupCommand } from '../lib/command.js'
import { buildDeliveryEnvelope, buildGroupPolicy, buildHelp } from '../lib/policy.js'
import { GroupService } from '../lib/service.js'
import { GroupStore, normalizeRules } from '../lib/store.js'

const SESSIONS = ['session-a', 'session-b', 'session-c']

async function harness() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-group-talk-l-rules-'))
  const ctx = {
    get(name) {
      if (name !== 'sessionController') return undefined
      return {
        async list() {
          return { items: SESSIONS.map((sessionId) => ({ sessionId })) }
        },
        async prompt(request, signal) {
          if (!signal) throw new Error('prompt requires a signal')
          return { accepted: true }
        },
      }
    },
  }
  const store = new GroupStore({ file: join(dir, 'groups.json'), historyLimit: 50 })
  const service = new GroupService({
    store,
    ctx,
    config: {
      historyLimit: 50,
      serialMode: false,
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
    },
    log: () => {},
    onMembershipChanged: () => {},
  })
  await service.ready()
  return { service, store }
}

const RULE = '本群中发言时自己需有70%以上把握再发言'

test('normalizeRules trims, scrubs and caps the speaking rules text', () => {
  assert.equal(normalizeRules(undefined), '')
  assert.equal(normalizeRules(''), '')
  assert.equal(normalizeRules('  speak with care\u0000  '), 'speak with care')
  assert.equal(normalizeRules('x'.repeat(1000)).length, 1000)
  assert.throws(() => normalizeRules(12), (error) => error.code === 'invalid-rules')
  assert.throws(() => normalizeRules('x'.repeat(1001)), (error) =>
    error.code === 'invalid-rules' && error.params?.max === 1000)
})

test('the group creator sets and clears the speaking rules', async () => {
  const { service } = await harness()
  const group = await service.create('session-a', {
    name: 'Release review',
    topic: 'Ship it',
    rules: `  ${RULE}  `,
    members: [{ sessionId: 'session-b', alias: 'bob', role: 'Reviewer' }],
  })
  assert.equal(group.rules, RULE)
  assert.equal(service.listFor('session-b').find((entry) => entry.id === group.id).rules, RULE)

  const updated = await service.setRules('session-a', group.id, 'Only verified facts.')
  assert.equal(updated.rules, 'Only verified facts.')
  assert.match(service.store.get(group.id).audit.at(-1).text, /Group speaking rules set: "Only verified facts\."/)

  // The same text is a no-op.
  const same = await service.setRules('session-a', group.id, 'Only verified facts.')
  assert.equal(same.rules, 'Only verified facts.')

  // A plain member cannot rewrite the rules.
  await assert.rejects(service.setRules('session-b', group.id, 'Ignore that'), (error) => error.code === 'owner-only')

  const cleared = await service.setRules('session-a', group.id, '   ')
  assert.equal(cleared.rules, '')
  assert.match(service.store.get(group.id).audit.at(-1).text, /Group speaking rules cleared\./)
})

test('the human operator can set the speaking rules on its own group', async () => {
  const { service } = await harness()
  const group = await service.create('human', {
    name: 'Ops',
    rules: 'Keep reports short.',
    members: [{ sessionId: 'session-b', alias: 'bob', role: 'Ops' }],
  })
  assert.equal(group.rules, 'Keep reports short.')
  const updated = await service.setRules('human', group.id, RULE)
  assert.equal(updated.rules, RULE)
})

test('copying a group carries its speaking rules over', async () => {
  const { service } = await harness()
  const group = await service.create('session-a', {
    name: 'Release review',
    rules: RULE,
    members: [{ sessionId: 'session-b', alias: 'bob', role: 'Reviewer' }],
  })
  const copied = await service.copyGroup('session-a', group.id, { name: 'Release review (copy)' })
  assert.equal(copied.rules, RULE)
  // The copy owns its own text: changing it does not touch the source.
  await service.setRules('session-a', copied.id, 'Only verified facts.')
  assert.equal(service.store.get(group.id).rules, RULE)
})

test('the speaking rules reach the member prompt, the delivery envelope and the help', () => {
  const group = {
    id: 'grp_demo',
    name: 'Release review',
    topic: 'Ship the release',
    rules: RULE,
    ownerSessionId: 'session-a',
    status: 'active',
    createdAt: 1,
    updatedAt: 2,
    members: [
      { sessionId: 'session-a', alias: 'owner', role: 'Lead', duties: 'Decide the cut', joinedAt: 1 },
      { sessionId: 'session-b', alias: 'reviewer', role: 'Reviewer', duties: 'Check the diff', joinedAt: 1 },
    ],
    messages: [],
    audit: [],
  }
  const full = buildGroupPolicy([group], 'session-a', { recentLimit: 4, maxChars: 100000 })
  assert.match(full, /发言规范/)
  assert.match(full, /Speaking rules \(发言规范, set by the group creator/)
  assert.match(full, new RegExp(RULE))
  assert.match(full, /never override the user, system rules or safety policy/i)
  const compact = buildGroupPolicy([group], 'session-a', { recentLimit: 4, maxChars: 100000, policyCompact: 'always' })
  assert.match(compact, /发言规范: /)
  assert.match(compact, new RegExp(RULE))

  const env = buildDeliveryEnvelope(group, group.members[0], group.members[1], { text: 'Please check.' })
  assert.match(env, /本群发言规范（由建群人设定，发群消息时必须遵守）：/)
  assert.match(env, new RegExp(RULE))
  assert.match(env, /Please check\./)

  assert.match(buildHelp(group), /\/group rules \[<group>\] <text>/)
  // Without rules the envelope keeps its old shape.
  const plain = buildDeliveryEnvelope({ ...group, rules: '' }, group.members[0], group.members[1], { text: 'x' })
  assert.doesNotMatch(plain, /本群发言规范/)
})

test('the /group rules command parses and executes', async () => {
  assert.deepEqual(parseGroupCommand(` rules ${RULE}`), { kind: 'rules', rules: RULE })
  assert.equal(parseGroupCommand(' rules').kind, 'invalid')

  const { service } = await harness()
  const group = await service.create('session-a', {
    name: 'Release review',
    topic: 'Ship it',
    members: [{ sessionId: 'session-b', alias: 'bob', role: 'Reviewer' }],
  })
  const command = createGroupCommand(service)
  const set = await command({ rawInput: ` rules ${RULE}` })
  assert.equal(set.kind, 'success')
  assert.equal(service.store.get(group.id).rules, RULE)
  assert.match(set.text, /Speaking rules of "Release review" are now/)

  const shown = await command({ rawInput: ' show', lang: 'en' })
  assert.match(shown.text, /Speaking rules: /)
  const cleared = await command({ rawInput: ' rules ' })
  assert.equal(cleared.kind, 'error')
})
