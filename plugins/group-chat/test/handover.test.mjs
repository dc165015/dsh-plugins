import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { apply, buildTools } from '../lib/index.js'
import { GroupService } from '../lib/service.js'
import { GroupStore } from '../lib/store.js'

const SESSIONS = ['session-a', 'session-b', 'session-c', 'session-d', 'session-e']

function baseConfig(options = {}) {
  return {
    historyLimit: 50,
    serialMode: false,
    turnMode: 'soft',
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
    allowAgentCreate: true,
    allowAgentManage: true,
    allowAgentNote: true,
    allowAgentHandover: options.allowAgentHandover ?? true,
    allowRelay: true,
    uiMessageLimit: 100,
  }
}

async function harness(options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-group-talk-l-handover-'))
  const calls = []
  const synced = []
  const sessions = options.sessions ?? SESSIONS
  const extras = options.services ?? {}
  const ctx = {
    get(name) {
      if (name === 'workspaceRegistry') return extras.workspaceRegistry
      if (name === 'schedule') return extras.schedule
      if (name !== 'sessionController') return undefined
      return {
        async list() {
          return { items: sessions.map((sessionId) => ({ sessionId })) }
        },
        async prompt(request, signal) {
          if (!signal) throw new Error('prompt requires a signal')
          calls.push(request)
          return { accepted: true }
        },
      }
    },
  }
  const store = new GroupStore({ file: join(dir, 'groups.json'), historyLimit: 50 })
  const service = new GroupService({
    store,
    ctx,
    config: baseConfig(options),
    log: () => {},
    onMembershipChanged: (sessionIds) => synced.push(sessionIds),
  })
  return { service, store, calls, synced, dir, ctx }
}

test('a rebind keeps the seat, moves the turn and leaves the old session outside the room', async () => {
  const { service, synced } = await harness()
  const group = await service.create('session-a', {
    name: 'Review',
    members: [
      { sessionId: 'session-b', alias: 'bob', role: 'Reviewer' },
      { sessionId: 'session-c', alias: 'carol', role: 'Reviewer' },
    ],
  })
  const opened = await service.send('session-a', {
    group: group.id,
    target: '*',
    message: 'Please review the diff.',
    purpose: 'review',
    replyOwner: '@bob',
  })
  assert.equal(opened.message.replyOwner, 'bob')
  const rebound = await service.rebindMemberSession('human', {
    group: group.id,
    oldSessionId: 'session-b',
    newSessionId: 'session-d',
  })
  assert.equal(rebound.oldSessionId, 'session-b')
  assert.equal(rebound.newSessionId, 'session-d')
  const view = rebound.groups[0]
  const seat = view.members.find((member) => member.alias === 'bob')
  assert.equal(seat.sessionId, 'session-d')
  assert.equal(view.members.some((member) => member.sessionId === 'session-b'), false)
  assert.equal(service.listFor('session-b').length, 0)

  const stored = service.store.get(group.id)
  assert.equal(stored.turn?.sessionId, 'session-d')
  assert.ok(stored.audit.some((row) => row.outcome === 'rebound' && /session rebound session-b -> session-d/.test(row.text)))
  assert.ok(stored.messages.some((row) => row.kind === 'system' && /@bob now runs in session session-d/.test(row.text)))
  assert.ok(synced.some((ids) => ids.includes('session-b') && ids.includes('session-d')))

  const answered = await service.send('session-d', {
    group: group.id,
    target: '@owner',
    message: 'On it.',
    purpose: 'review',
  })
  assert.equal(answered.deliveries[0].alias, 'owner')
  await assert.rejects(
    service.send('session-b', { group: group.id, target: '@bob', message: 'ghost' }),
    /does not belong to an active group|not a member/i,
  )
})

test('rebind validation: same id, human seat, duplicates, visibility and permissions', async () => {
  const { service } = await harness({ allowAgentHandover: false })
  const group = await service.create('session-a', {
    name: 'Review',
    members: [{ sessionId: 'session-b', alias: 'bob', role: 'Reviewer' }],
  })
  const rebind = (caller, patch) => service.rebindMemberSession(caller, { group: group.id, ...patch })
  await assert.rejects(rebind('human', { oldSessionId: 'session-b', newSessionId: 'session-b' }), /must be two different sessions/)
  await assert.rejects(rebind('human', { oldSessionId: 'human', newSessionId: 'session-d' }), /human operator is not a session/i)
  await assert.rejects(rebind('session-c', { oldSessionId: 'session-b', newSessionId: 'session-d' }), /Only the human operator, the owner/)
  await assert.rejects(rebind('human', { oldSessionId: 'session-b', newSessionId: 'session-a' }), /already a member/)
  await assert.rejects(rebind('human', { oldSessionId: 'session-b', newSessionId: 'session-z' }), /not a visible session/)
  await assert.rejects(rebind('session-b', { oldSessionId: 'session-b', newSessionId: 'session-d' }), /Live hand-over is disabled/)
  await assert.rejects(
    service.rebindMemberSession('human', { group: 'No such room', oldSessionId: 'session-b', newSessionId: 'session-d' }),
    /not found|No group/i,
  )

  const allowed = await harness({ allowAgentHandover: true })
  const room = await allowed.service.create('session-a', {
    name: 'Review',
    members: [{ sessionId: 'session-b', alias: 'bob', role: 'Reviewer' }],
  })
  const self = await allowed.service.rebindMemberSession('session-b', {
    group: room.id,
    oldSessionId: 'session-b',
    newSessionId: 'session-d',
  })
  assert.equal(self.groups[0].members.find((member) => member.alias === 'bob').sessionId, 'session-d')
})

test('handover tool: workspace move, pin swap, schedule involve and the permission gate', async () => {
  const pinned = ['session-a']
  const workspaces = new Map([
    ['ws-a', { id: 'ws-a', sessionIds: ['session-a', 'session-b'] }],
    ['ws-b', { id: 'ws-b', sessionIds: ['session-c'] }],
  ])
  const registry = {
    get pinnedSessionIds() { return pinned.slice() },
    get(id) { return workspaces.get(id) },
    resolveBySession(sessionId) { return [...workspaces.values()].find((workspace) => workspace.sessionIds.includes(sessionId)) },
    async pinSession(sessionId) { if (!pinned.includes(sessionId)) pinned.unshift(sessionId) },
    async unpinSession(sessionId) { const index = pinned.indexOf(sessionId); if (index >= 0) pinned.splice(index, 1) },
  }
  for (const workspace of workspaces.values()) {
    workspace.detachSession = async (sessionId) => { workspace.sessionIds = workspace.sessionIds.filter((id) => id !== sessionId) }
    workspace.attachSession = async (sessionId) => { workspace.sessionIds = workspace.sessionIds.filter((id) => id !== sessionId); workspace.sessionIds.push(sessionId) }
    workspace.insertSessionBefore = async (sessionId, before) => {
      const next = workspace.sessionIds.filter((id) => id !== sessionId)
      const at = next.indexOf(before)
      if (at < 0) next.push(sessionId)
      else next.splice(at, 0, sessionId)
      workspace.sessionIds = next
    }
  }
  const scheduleCalls = []
  const schedule = {
    async catalog() {
      return [{ id: 'task-1', title: 'Morning check', updatedAt: '2026-12-28T00:00:00.000Z', involvedSessionIds: ['session-a'] }]
    },
    async edit(request, actor) {
      scheduleCalls.push({ request, actor })
      return { ...request, involvedSessionIds: [...new Set([...request.involvedSessionIds ?? ['session-a'], actor])] }
    },
  }
  const { service } = await harness({ services: { workspaceRegistry: registry, schedule } })
  const tool = buildTools(service).find((entry) => entry.name === 'group_talk_handover')
  assert.ok(tool)
  const disabled = buildTools({ config: { ...service.config, allowAgentHandover: false } })
  assert.equal(disabled.some((entry) => entry.name === 'group_talk_handover'), false)
  const exec = { agent: { id: 'session-e' } }

  const moved = await tool.execute({ action: 'move_to_workspace', sessionId: 'session-a', workspaceId: 'ws-b' }, exec)
  assert.equal(moved.moved, true)
  assert.equal(moved.previousWorkspaceId, 'ws-a')
  assert.deepEqual(moved.sessionIds, ['session-a', 'session-c'])

  const reordered = await tool.execute({ action: 'move_to_workspace', sessionId: 'session-c', workspaceId: 'ws-b', before: 'session-a' }, exec)
  assert.equal(reordered.moved, false)
  assert.deepEqual(reordered.sessionIds, ['session-c', 'session-a'])

  const swapped = await tool.execute({ action: 'replace_pinned', oldSessionId: 'session-a', newSessionId: 'session-d' }, exec)
  assert.equal(swapped.wasPinned, true)
  assert.equal(swapped.added, true)
  assert.deepEqual(swapped.pinnedSessionIds, ['session-d'])

  const involved = await tool.execute({ action: 'schedule_involve', taskId: 'task-1', sessionId: 'session-d' }, exec)
  assert.equal(involved.added, true)
  assert.ok(involved.involvedSessionIds.includes('session-d'))
  assert.equal(scheduleCalls.length, 1)
  assert.equal(scheduleCalls[0].actor, 'session-d')
  assert.deepEqual(scheduleCalls[0].request.patch, { title: 'Morning check' })
  assert.equal(scheduleCalls[0].request.expectedUpdatedAt, '2026-12-28T00:00:00.000Z')

  await assert.rejects(tool.execute({ action: 'schedule_involve', taskId: 'missing', sessionId: 'session-d' }, exec), /was not found/)
  service.config.allowAgentHandover = false
  await assert.rejects(tool.execute({ action: 'replace_pinned', oldSessionId: 'session-a', newSessionId: 'session-b' }, exec), /disabled for model tools/)
})

test('the Web route can rebind a member session for the human operator', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-group-talk-l-handover-http-'))
  const file = join(dir, 'groups.json')
  const registered = []
  const agents = new Map()
  const ctx = {
    agents: { list: () => [...agents.values()], get: (id) => agents.get(id) },
    commands: { register: () => () => {} },
    effect: (factory) => factory(),
    inject: (_deps, callback) => callback({
      connection: { fetch: { register: (route) => { registered.push(route); return () => {} } } },
      effect: (factory) => factory(),
    }),
    on: () => () => {},
    systemPrompt: { context: () => () => {} },
    get: (name) => {
      if (name !== 'sessionController') return undefined
      return {
        async list() { return { items: SESSIONS.map((sessionId) => ({ sessionId })) } },
        async prompt() { return { accepted: true } },
      }
    },
  }
  const dispose = apply(ctx, {
    dataFile: file,
    historyLimit: 50,
    serialMode: false,
    sendCooldownMs: 0,
    dedupeWindowMs: 0,
  })
  await new Promise((resolve) => setImmediate(resolve))
  const route = registered[0]
  const post = (body) => route.fetch(new Request('http://localhost/api/group-talk-l', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }))
  const created = await post({
    action: 'create',
    name: 'Panel room',
    members: [{ sessionId: 'session-b', alias: 'bob', role: 'Reviewer' }],
  })
  const group = (await created.json()).group
  const rebound = await post({
    action: 'rebindSession',
    group: group.id,
    oldSessionId: 'session-b',
    newSessionId: 'session-d',
  })
  assert.equal(rebound.status, 200)
  const body = await rebound.json()
  assert.equal(body.oldSessionId, 'session-b')
  assert.equal(body.newSessionId, 'session-d')
  assert.equal(body.groups[0].members.find((member) => member.alias === 'bob').sessionId, 'session-d')
  const impersonate = await post({
    action: 'rebindSession',
    sessionId: 'session-a',
    group: group.id,
    oldSessionId: 'session-d',
    newSessionId: 'session-e',
  })
  assert.equal(impersonate.status, 403)
  dispose()
})
