import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { buildGlobalTools, apply } from '../lib/index.js'
import { GroupStore } from '../lib/store.js'
import { GroupService } from '../lib/service.js'

const SESSIONS = [
  { sessionId: 'session-owner', title: 'Lead Worker' },
  { sessionId: 'session-b', title: 'Release / 评审' },
  { sessionId: 'session-f', title: 'Release / 评审' },
  { sessionId: 'session-c', title: 'Dup Title' },
  { sessionId: 'session-d', title: 'Dup Title' },
  { sessionId: 'session-sub', title: 'Hidden Child', origin: 'subagent' },
]

async function serviceHarness() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-group-talk-l-agent-'))
  const file = join(dir, 'groups.json')
  const ctx = {
    get(name) {
      if (name !== 'sessionController') return undefined
      return {
        async list() { return { items: SESSIONS } },
        async prompt() { return { accepted: true } },
      }
    },
  }
  const config = {
    historyLimit: 50, serialMode: false, maxGroupsPerSession: 12, maxMembersPerGroup: 16,
    maxGroupsTotal: 100, maxRecipientsPerSend: 16, deliveryMode: 'queue', sendCooldownMs: 0,
    dedupeWindowMs: 0, dailyMessagesPerSender: 1000, dailyDeliveriesPerSender: 10000,
    dailyMessagesPerGroup: 1000, dailyDeliveriesPerGroup: 10000, dailyDeliveriesPerTarget: 1000,
    dailyEstimatedTokensPerSender: 100000000, dailyEstimatedTokensPerGroup: 100000000,
    dailyEstimatedTokensPerTarget: 100000000,
  }
  const store = new GroupStore({ file, historyLimit: 50 })
  const service = new GroupService({ store, ctx, config, log: () => {} })
  await service.ready()
  return { dir, file, ctx, config, store, service }
}

test('global agent tools let any ordinary session discover sessions, create and manage groups by default', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-group-talk-l-global-'))
  const hostTools = new Map()
  const ctx = {
    tools: {
      register(definition) { hostTools.set(definition.name, definition); return () => hostTools.delete(definition.name) },
    },
    agents: { list: () => [], get: () => undefined },
    commands: { register: () => () => {} },
    effect: (factory) => { const dispose = factory(); return typeof dispose === 'function' ? dispose : () => {} },
    on: () => () => {},
    systemPrompt: { context: () => () => {} },
    get(name) {
      if (name !== 'sessionController') return undefined
      return { async list() { return { items: SESSIONS } }, async prompt() { return { accepted: true } } }
    },
  }
  const dispose = apply(ctx, { dataFile: join(dir, 'groups.json'), historyLimit: 50, serialMode: false, sendCooldownMs: 0, dedupeWindowMs: 0 })
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual([...hostTools.keys()].sort(), ['group_talk_create', 'group_talk_invite', 'group_talk_manage', 'group_talk_sessions', 'session_notice', 'session_notice_ack'])
  const exec = { agent: { id: 'session-owner' } }
  try {
    const listed = await hostTools.get('group_talk_sessions').execute({ query: 'Release' }, exec)
    assert.deepEqual(listed.sessions.map((row) => row.sessionId).sort(), ['session-b', 'session-f'])
    assert.ok(listed.sessions.every((row) => row.title === 'Release / 评审'))
    const hidden = await hostTools.get('group_talk_sessions').execute({ query: 'Hidden' }, exec)
    assert.deepEqual(hidden.sessions, [], 'subagent sessions are never listable')
    await assert.rejects(
      () => hostTools.get('group_talk_create').execute({ name: 'Ambiguous', members: [{ title: 'Dup Title' }] }, exec),
      /Several sessions are titled|session-title-ambiguous|Dup Title/, 
    )
    const created = await hostTools.get('group_talk_create').execute({
      name: 'Agent Room',
      members: [{ sessionId: 'session-b' }, { sessionId: 'session-f' }, { sessionId: 'session-c' }],
    }, exec)
    const group = created.group
    assert.equal(group.owner, 'owner')
    assert.equal(group.you.isOwner, true)
    assert.deepEqual(group.members, [
      { alias: 'owner', role: 'owner' },
      { alias: 'Release-评审', role: 'Researcher' },
      { alias: 'Release-评审-2', role: 'Researcher' },
      { alias: 'Dup-Title', role: 'Researcher' },
    ])
    const invited = await hostTools.get('group_talk_invite').execute({ group: group.id, sessionId: 'session-d' }, exec)
    assert.deepEqual(invited.group.members.at(-1), { alias: 'Dup-Title-2', role: 'Researcher' })
    const byTitle = await hostTools.get('group_talk_invite').execute({ group: group.id, title: 'Lead Worker' }, { agent: { id: 'session-b' } })
      .then(() => null, (error) => error)
    assert.match(byTitle.message, /owner|Owner/)
    const renamed = await hostTools.get('group_talk_manage').execute({ group: group.id, action: 'set_alias', member: '@Dup-Title', alias: 'analyst' }, exec)
    assert.ok(renamed.group.members.some((member) => member.alias === 'analyst' && member.role === 'Researcher'))
    const removed = await hostTools.get('group_talk_manage').execute({ group: group.id, action: 'remove_member', member: '@analyst' }, exec)
    assert.equal(removed.group.members.some((member) => member.alias === 'analyst'), false)
  } finally {
    dispose()
  }
})

test('agent permissions are editable only by the human and persist across reloads', async () => {
  const { service, store, file, ctx, config } = await serviceHarness()
  assert.deepEqual(service.agentPermissions(), { create: true, invite: true, manage: true })
  await assert.rejects(service.setAgentPermissions('session-owner', { manage: false }), /human-only|human operator/i)
  const updated = await service.setAgentPermissions('human', { manage: false, invite: false })
  assert.deepEqual(updated.agentPermissions, { create: true, invite: false, manage: false })
  const manageTool = buildGlobalTools(service).find((tool) => tool.name === 'group_talk_manage')
  const inviteTool = buildGlobalTools(service).find((tool) => tool.name === 'group_talk_invite')
  const group = await service.create('session-owner', { name: 'Gate Room', members: [{ sessionId: 'session-b' }] })
  await assert.rejects(() => manageTool.execute({ group: group.id, action: 'remove_member', member: '@Release-评审' }, { agent: { id: 'session-owner' } }), /disabled for model tools/i)
  await assert.rejects(() => inviteTool.execute({ group: group.id, sessionId: 'session-c' }, { agent: { id: 'session-owner' } }), /disabled for model tools/i)
  const createTool = buildGlobalTools(service).find((tool) => tool.name === 'group_talk_create')
  const second = await createTool.execute({ name: 'Still Allowed', members: [] }, { agent: { id: 'session-owner' } })
  assert.equal(second.group.name, 'Still Allowed')
  const reloadedStore = new GroupStore({ file, historyLimit: 50 })
  const reloaded = new GroupService({ store: reloadedStore, ctx, config, log: () => {} })
  await reloaded.ready()
  assert.deepEqual(reloaded.agentPermissions(), { create: true, invite: false, manage: false })
})
