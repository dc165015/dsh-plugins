import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const name = 'session-groups'
export const inject = ['tools', 'connection']
export const DEFAULT_DATA_FILE = path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'session-groups.json')
const MAX_NAME = 80
const OUTPUT = { schema: { type: 'object', additionalProperties: true, properties: {} }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] }

class GroupError extends Error {
  constructor(code, status, message) { super(message); this.code = code; this.status = status }
}

function cleanName(value, fallback) {
  if (typeof value !== 'string') return fallback
  const name = value.trim().slice(0, MAX_NAME)
  return name || fallback
}

export function createStore(file) {
  const groups = []
  const load = () => {
    groups.length = 0
    if (!existsSync(file)) return
    let raw
    try { raw = JSON.parse(readFileSync(file, 'utf8')) } catch { return }
    if (!raw || !Array.isArray(raw.groups)) return
    const leaders = new Set()
    const members = new Set()
    for (const g of raw.groups) {
      if (!g || typeof g !== 'object') continue
      const id = typeof g.id === 'string' ? g.id : ''
      const leaderSessionId = typeof g.leaderSessionId === 'string' ? g.leaderSessionId : ''
      if (!id || !leaderSessionId || leaders.has(leaderSessionId) || members.has(leaderSessionId)) continue
      const memberSessionIds = []
      for (const m of Array.isArray(g.memberSessionIds) ? g.memberSessionIds : []) {
        if (typeof m !== 'string' || !m || m === leaderSessionId || members.has(m)) continue
        members.add(m)
        memberSessionIds.push(m)
      }
      if (memberSessionIds.length === 0) continue
      leaders.add(leaderSessionId)
      groups.push({ id, name: cleanName(g.name, '任务组'), leaderSessionId, memberSessionIds, collapsed: g.collapsed === true, createdAt: Number.isFinite(g.createdAt) ? g.createdAt : Date.now(), updatedAt: Number.isFinite(g.updatedAt) ? g.updatedAt : Date.now() })
    }
  }
  const save = () => {
    mkdirSync(path.dirname(file), { recursive: true })
    const tmp = file + '.' + process.pid + '.' + Date.now() + '.tmp'
    writeFileSync(tmp, JSON.stringify({ version: 1, groups }, null, 2) + '\n', 'utf8')
    renameSync(tmp, file)
  }
  const groupById = (id) => groups.find((g) => g.id === id)
  const groupByLeader = (leader) => groups.find((g) => g.leaderSessionId === leader)
  const groupOf = (sessionId) => groups.find((g) => g.memberSessionIds.includes(sessionId))
  const fail = (code, status, message) => { throw new GroupError(code, status, message) }
  const ensureStrings = (body) => {
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : ''
    const leaderSessionId = typeof body?.leaderSessionId === 'string' ? body.leaderSessionId.trim() : ''
    if (!sessionId || !leaderSessionId) fail('invalid-request', 400, 'sessionId and leaderSessionId are required')
    return { sessionId, leaderSessionId }
  }
  load()
  return {
    file, groups,
    assign(body) {
      const { sessionId, leaderSessionId } = ensureStrings(body)
      if (sessionId === leaderSessionId) fail('same-session', 400, 'sessionId and leaderSessionId must differ')
      if (groupByLeader(sessionId)) fail('session-is-leader', 409, 'session is already a group leader')
      if (groupOf(leaderSessionId)) fail('leader-is-member', 409, 'leader is a member of another group (nested groups are not supported)')
      const already = groupByLeader(leaderSessionId)
      if (already && already.memberSessionIds.includes(sessionId)) return { group: { ...already, memberSessionIds: [...already.memberSessionIds] }, movedFrom: null }
      const old = groupOf(sessionId)
      let movedFrom = null
      if (old) {
        movedFrom = old.id
        old.memberSessionIds = old.memberSessionIds.filter((id) => id !== sessionId)
        if (old.memberSessionIds.length === 0) groups.splice(groups.indexOf(old), 1)
        else old.updatedAt = Date.now()
      }
      let group = groupByLeader(leaderSessionId)
      if (!group) {
        group = { id: 'sg_' + randomUUID(), name: cleanName(body?.name, '任务组 ' + leaderSessionId.slice(0, 8)), leaderSessionId, memberSessionIds: [], collapsed: false, createdAt: Date.now(), updatedAt: Date.now() }
        groups.push(group)
      }
      if (!group.memberSessionIds.includes(sessionId)) group.memberSessionIds.push(sessionId)
      group.updatedAt = Date.now()
      save()
      return { group: { ...group, memberSessionIds: [...group.memberSessionIds] }, movedFrom }
    },
    remove(body) {
      const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : ''
      if (!sessionId) fail('invalid-request', 400, 'sessionId is required')
      const group = groupOf(sessionId)
      if (!group) return { removed: false, groupId: null, groupDeleted: false }
      group.memberSessionIds = group.memberSessionIds.filter((id) => id !== sessionId)
      const groupDeleted = group.memberSessionIds.length === 0
      if (groupDeleted) groups.splice(groups.indexOf(group), 1)
      else group.updatedAt = Date.now()
      save()
      return { removed: true, groupId: group.id, groupDeleted }
    },
    rename(body) {
      const group = groupById(typeof body?.groupId === 'string' ? body.groupId : '')
      if (!group) fail('not-found', 404, 'group not found')
      const name = cleanName(body?.name, '')
      if (!name) fail('invalid-name', 400, 'name is required')
      group.name = name
      group.updatedAt = Date.now()
      save()
      return { group: { ...group, memberSessionIds: [...group.memberSessionIds] } }
    },
    dissolve(body) {
      const id = typeof body?.groupId === 'string' ? body.groupId : ''
      const index = groups.findIndex((g) => g.id === id)
      if (index < 0) fail('not-found', 404, 'group not found')
      groups.splice(index, 1)
      save()
      return { dissolved: true, groupId: id }
    },
    collapse(body) {
      const group = groupById(typeof body?.groupId === 'string' ? body.groupId : '')
      if (!group) fail('not-found', 404, 'group not found')
      group.collapsed = body?.collapsed === true
      group.updatedAt = Date.now()
      save()
      return { group: { ...group, memberSessionIds: [...group.memberSessionIds] } }
    },
    groupByLeader, groupOf, groupById,
  }
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
}

async function readBody(request) {
  try { return await request.json() } catch { return null }
}

function sessionTitle(item) {
  return item?.title || item?.displayTitle || item?.projections?.values?.title || item?.projections?.title || item?.projections?.title?.title || item?.sessionId || item?.id || ''
}

export function apply(ctx, config = {}) {
  const store = createStore(config.dataFile || DEFAULT_DATA_FILE)
  const listSessions = async () => {
    const controller = ctx.get('sessionController')
    if (!controller || typeof controller.list !== 'function') throw new GroupError('sessions-unavailable', 503, 'Session list is unavailable')
    const result = await controller.list({}, AbortSignal.timeout(8000))
    const items = Array.isArray(result?.items) ? result.items : []
    return items.map((item) => ({
      sessionId: item.sessionId ?? item.id,
      title: sessionTitle(item),
      origin: item.origin,
      running: item.running === true,
      blank: item.blank === true,
      updatedAt: item.updatedAt,
    })).filter((item) => typeof item.sessionId === 'string' && item.sessionId.length > 0)
  }
  const callerId = (exec) => {
    const id = exec && exec.agent && exec.agent.id
    if (typeof id !== 'string' || id.length === 0) throw new Error('this tool requires a calling Agent')
    return id
  }
  const leaderGroup = (caller) => {
    const group = store.groupByLeader(caller)
    if (!group) throw new Error('当前会话不是任何任务组的组长；session_group_members/session_group_send 只能由组长调用。')
    return group
  }
  const memberTool = {
    name: 'session_group_members',
    description: '查看当前会话作为组长的任务组和组员。仅任务组组长可调用；任务组只是 UI 分组，不是 subagent，不提供强制结束/上下文共享/自动结果回传。',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: OUTPUT,
    async execute(_args, exec) {
      const caller = callerId(exec)
      const group = leaderGroup(caller)
      let titles = {}
      try {
        for (const item of await listSessions()) titles[item.sessionId] = item.title
      } catch {}
      return {
        group: { id: group.id, name: group.name, leaderSessionId: group.leaderSessionId },
        members: group.memberSessionIds.map((sessionId) => ({ sessionId, ...(titles[sessionId] ? { title: titles[sessionId] } : {}) })),
        note: '任务组是界面分组而非 subagent：不会自动返回结果；用 session_group_send 向组员派消息。',
      }
    },
  }
  const sendTool = {
    name: 'session_group_send',
    description: '组长向同一任务组内的组员会话发送一条消息/任务，并尝试唤醒组员会话。仅组长可调用；只能发给 session_group_members 返回的组员。',
    parameters: {
      type: 'object', additionalProperties: false,
      properties: {
        sessionId: { type: 'string', description: '目标组员会话 id（来自 session_group_members）。' },
        message: { type: 'string', description: '要派给组员的消息正文。' },
        mode: { type: 'string', enum: ['queue', 'steer'], description: '投递模式：queue 等目标当前回合结束（默认）；steer 在下一个 step 边界插入。' },
      },
      required: ['sessionId', 'message'],
    },
    output: OUTPUT,
    async execute(args, exec) {
      const caller = callerId(exec)
      const group = leaderGroup(caller)
      const target = typeof args?.sessionId === 'string' ? args.sessionId.trim() : ''
      if (!target || !group.memberSessionIds.includes(target)) throw new Error('目标会话不在当前任务组内')
      const message = typeof args?.message === 'string' ? args.message.trim() : ''
      if (!message) throw new Error('message is required')
      if (message.length > 8000) throw new Error('message is too long (max 8000 characters)')
      const mode = args?.mode === 'steer' ? 'steer' : 'queue'
      const controller = ctx.get('sessionController')
      if (!controller || typeof controller.prompt !== 'function') throw new Error('Session delivery is unavailable in this profile')
      const requestId = 'session-group:' + randomUUID()
      const text = '【会话组消息 · 组长 ' + caller + ' → 组员 ' + target + '】\n' + message + '\n\n（这是任务组组长通过 session_group_send 派发的消息，不是人类直接输入；请按本会话职责处理；需要人类签批时按现有流程发起。）'
      await controller.prompt({ requestId, sessionId: target, mode, content: [{ type: 'text', text }] }, AbortSignal.timeout(30000))
      return { delivered: true, groupId: group.id, from: caller, target, mode, requestId }
    },
  }
  ctx.effect(() => { const d1 = ctx.tools.register(memberTool); const d2 = ctx.tools.register(sendTool); return () => { if (typeof d1 === 'function') d1(); if (typeof d2 === 'function') d2() } }, 'session-groups: tools')
  const handle = async (fn, request) => {
    try { return await fn(request) } catch (error) {
      if (error instanceof GroupError) return json({ ok: false, error: error.code, message: error.message }, error.status)
      return json({ ok: false, error: 'internal', message: String((error && error.message) || error) }, 500)
    }
  }
  const post = (fn) => async (request) => {
    const body = await readBody(request)
    if (body === null) return json({ ok: false, error: 'invalid-json' }, 400)
    const result = fn(body)
    return json({ ok: true, ...result })
  }
  ctx.effect(() => {
    const routes = [
      ctx.connection.fetch.register({ path: '/api/session-groups', methods: ['GET'], requestBody: 'buffered', fetch: () => json({ ok: true, version: 1, groups: store.groups.map((g) => ({ ...g, memberSessionIds: [...g.memberSessionIds] })) }) }),
      ctx.connection.fetch.register({ path: '/api/session-groups/sessions', methods: ['GET'], requestBody: 'buffered', fetch: () => handle(async () => json({ ok: true, sessions: await listSessions() }), null) }),
      ctx.connection.fetch.register({ path: '/api/session-groups/assign', methods: ['POST'], requestBody: 'buffered', fetch: (request) => handle(post((body) => store.assign(body)), request) }),
      ctx.connection.fetch.register({ path: '/api/session-groups/remove', methods: ['POST'], requestBody: 'buffered', fetch: (request) => handle(post((body) => store.remove(body)), request) }),
      ctx.connection.fetch.register({ path: '/api/session-groups/rename', methods: ['POST'], requestBody: 'buffered', fetch: (request) => handle(post((body) => store.rename(body)), request) }),
      ctx.connection.fetch.register({ path: '/api/session-groups/dissolve', methods: ['POST'], requestBody: 'buffered', fetch: (request) => handle(post((body) => store.dissolve(body)), request) }),
      ctx.connection.fetch.register({ path: '/api/session-groups/collapse', methods: ['POST'], requestBody: 'buffered', fetch: (request) => handle(post((body) => store.collapse(body)), request) }),
    ]
    return () => { for (const d of routes) if (typeof d === 'function') d() }
  }, 'session-groups: routes')
}
