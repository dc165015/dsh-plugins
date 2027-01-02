/**
 * dsh-session-tree host half: sole writer of sidebar group data.
 * Browser UI and the CLI both submit commands through this Host process.
 */
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { TreeError, MAX_SESSION_TITLE_BYTES, applyCommand, assertPersistedState, batchOperationTargets, emptyState, finiteRevision, flattenGroups, groupMembers, normalizeTitleText, orderedGroupMembers, planBatchTitles, resolveGroup, sanitizeState, utf8ByteLength } from './tree-core.js'

export const name = 'session-tree'
export const inject = ['webServer']

const CHANNEL = '/session-tree'
const FORMAT = 'dsh-session-tree'
const STATE_VERSION = 1
const MAX_STATE_BYTES = 4 * 1024 * 1024
const MAX_REQUEST_BYTES = MAX_STATE_BYTES + 64 * 1024
const MAX_WORKSPACES = 2000
const MAX_GROUPS = 10000
const CLI_REQUEST_ID = /^[A-Za-z0-9_-]{8,80}$/
const CLI_POLL_MS = 250
const CLI_CACHE_MS = 5 * 60 * 1000
const CLI_STALE_MS = 10 * 60 * 1000
const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = resolve(HERE, '..')
const CLI_PATH = join(HERE, '..', 'bin', 'session-tree.mjs')
const GUIDE_PATH = join(PLUGIN_ROOT, 'docs', 'AGENT_GUIDE.md')

let writeChain = Promise.resolve()
function serialize(task) {
  const run = writeChain.then(task, task)
  writeChain = run.catch(() => {})
  return run
}

export function resolveDshHome() {
  const configured = String(process.env.DSH_HOME || '').trim()
  if (configured) {
    if (configured === '~') return homedir()
    if (configured.startsWith('~/') || configured.startsWith('~\\')) return join(homedir(), configured.slice(2))
    return configured
  }
  return join(homedir(), '.dsh')
}
function stateFile() { return join(resolveDshHome(), 'storages', 'dsh-session-tree', 'state.json') }
function backupFile() { return stateFile() + '.bak' }
function queueRoot() { return join(resolveDshHome(), 'storages', 'dsh-session-tree') }
function inboxDir() { return join(queueRoot(), 'inbox') }
function outboxDir() { return join(queueRoot(), 'outbox') }

function failure(code, message, details) {
  return { ok: false, error: { code, message, ...(details && Object.keys(details).length ? { details } : {}) } }
}
function publicError(error) {
  if (error instanceof TreeError) return { code: error.code, message: error.message, ...(error.candidates ? { candidates: error.candidates } : {}), ...(error.details ? { details: error.details } : {}) }
  return { code: 'host_error', message: String((error && error.message) || error) }
}
function detailedError(code, message, details) { const error = new TreeError(code, message); if (details !== undefined) error.details = details; return error }

/** Read and validate one saved document. Throws ENOENT only when the file is absent. */
async function readDocument(path) {
  const info = await stat(path)
  if (info.size > MAX_STATE_BYTES) throw new TreeError('storage_corrupt', 'state file is too large')
  const raw = await readFile(path, 'utf8')
  if (Buffer.byteLength(raw, 'utf8') > MAX_STATE_BYTES) throw new TreeError('storage_corrupt', 'state file is too large')
  let parsed
  try { parsed = JSON.parse(raw) } catch { throw new TreeError('storage_corrupt', 'state file is not JSON') }
  if (!parsed || parsed.format !== FORMAT || parsed.version !== STATE_VERSION) throw new TreeError('storage_corrupt', 'unsupported state file')
  try { assertPersistedState(parsed.state) } catch (error) { if (error instanceof TreeError) throw error; throw new TreeError('storage_corrupt', String(error.message || error)) }
  return { state: parsed.state, updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null }
}

/** Missing main and backup = fresh empty state. Damaged main = backup if readable, else hard storage_corrupt. */
async function loadStored() {
  try {
    return await readDocument(stateFile())
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      // A missing main file with a readable backup is also corruption (interrupted rename/manual deletion).
      try { return await readDocument(backupFile()) } catch (backupError) {
        if (backupError && backupError.code === 'ENOENT') return { state: null, updatedAt: null }
        throw new TreeError('storage_corrupt', 'main state is missing and backup is unreadable; refusing writes')
      }
    }
    console.warn('[dsh-session-tree] could not read host state, trying backup', error)
    try {
      const backup = await readDocument(backupFile())
      console.warn('[dsh-session-tree] recovered host state from backup')
      return backup
    } catch { throw new TreeError('storage_corrupt', 'state and backup are unreadable; refusing writes') }
  }
}

async function saveStored(state) {
  assertPersistedState(state)
  if (finiteRevision(state.revision) !== state.revision) throw new TreeError('storage_corrupt', 'state revision is invalid')
  const file = stateFile()
  const updatedAt = new Date().toISOString()
  const body = JSON.stringify({ format: FORMAT, version: STATE_VERSION, updatedAt, state }, null, 2)
  if (Buffer.byteLength(body, 'utf8') > MAX_STATE_BYTES) throw new TreeError('state_too_large', 'state is too large to save')
  await mkdir(dirname(file), { recursive: true })
  try { await readDocument(file); await copyFile(file, backupFile()) } catch (error) { if (!error || error.code !== 'ENOENT') console.warn('[dsh-session-tree] skipped backup rotation', error) }
  const temporary = file + '.' + process.pid + '.' + Date.now().toString(36) + '.' + Math.random().toString(36).slice(2, 7) + '.tmp'
  try { await writeFile(temporary, body, 'utf8'); await rename(temporary, file) } catch (error) { try { await rm(temporary, { force: true }) } catch {} throw error }
  return updatedAt
}

function runtimeFromScope(scope) {
  const get = (key) => { try { return scope && typeof scope.get === 'function' ? scope.get(key) : scope ? scope[key] : undefined } catch { return undefined } }
  const registry = get('workspaceRegistry')
  if (!registry || typeof registry.list !== 'function') throw new TreeError('service_unavailable', 'workspace registry is unavailable')
  if (!registry.environments || typeof registry.environments.mainDirectory !== 'function') throw new TreeError('service_unavailable', 'workspace environments are unavailable')
  const sessionController = get('sessionController')
  const runtime = {
    workspaces() {
      const list = registry.list()
      if (!Array.isArray(list) || list.length > MAX_WORKSPACES) throw new TreeError('service_unavailable', 'workspace registry returned an invalid list')
      return list.map((ws) => {
        let dir = ''
        try { dir = registry.environments.mainDirectory(ws.defaultEnvironmentId) } catch {}
        return { id: String(ws.id), title: String(ws.title || ''), path: dir, sessionIds: Array.from(ws.sessionIds || []).map(String) }
      })
    },
    async sessions() {
      if (!sessionController || typeof sessionController.list !== 'function') throw new TreeError('service_unavailable', 'session controller is unavailable')
      let response
      try { response = await sessionController.list({}, AbortSignal.timeout(8000)) } catch (error) { throw new TreeError('service_unavailable', 'could not list sessions: ' + String(error && error.message || error)) }
      const items = response && Array.isArray(response.items) ? response.items : []
      return items.map((item) => ({
        id: String(item.sessionId),
        title: (item.projections && item.projections.values && typeof item.projections.values.title === 'string' ? item.projections.values.title : null),
        running: item.running === true,
        updatedAt: Number.isFinite(item.updatedAt) ? item.updatedAt : null,
      }))
    },
    archivedSessionIds() {
      const ids = registry.archivedSessionIds
      if (!ids || typeof ids[Symbol.iterator] !== 'function') return []
      return Array.from(ids).map(String)
    },
    async activity(sessionId) {
      if (!scope || typeof scope.waterfall !== 'function') return []
      try {
        const value = await scope.waterfall('workspace/session-activity', { sessionId }, () => Promise.resolve([]))
        return Array.isArray(value) ? value : []
      } catch { return [] }
    },
    async createSession(workspaceId) {
      if (!sessionController || typeof sessionController.create !== 'function') throw new TreeError('service_unavailable', 'session controller cannot create sessions')
      const created = await sessionController.create({ workspaceId })
      const sessionId = created && created.sessionId != null ? String(created.sessionId) : ''
      if (!sessionId) throw new TreeError('session_create_failed', 'session controller returned no session id')
      return { sessionId, agentPreset: created.agentPreset ?? null }
    },
    async renameSession(sessionId, title) {
      if (!sessionController || typeof sessionController.rename !== 'function') throw new TreeError('service_unavailable', 'session controller cannot rename sessions')
      const accepted = await sessionController.rename({ sessionId, title })
      const acceptedTitle = accepted && typeof accepted.title === 'string' ? accepted.title : title
      return { title: acceptedTitle, seq: accepted && Number.isFinite(accepted.seq) ? accepted.seq : null }
    },
    async archiveSession(sessionId, options) {
      if (!registry || typeof registry.archiveSession !== 'function') throw new TreeError('service_unavailable', 'workspace registry cannot archive sessions')
      try { await registry.archiveSession(sessionId, options && options.stopActivity === true ? { stopActivity: true } : {}) }
      catch (error) {
        if (error && (error.name === 'WorkspaceActiveSessionError' || error.code === 'workspace/session-active')) throw detailedError('session_active', 'session has active work; pass stopActivity to stop and archive it', { sessionId, activity: Array.isArray(error.activity) ? error.activity : [] })
        if (error && (error.name === 'WorkspaceUnknownSessionError' || error.code === 'session/not-found')) throw new TreeError('session_not_found', 'session not found: ' + sessionId)
        throw error
      }
    },
    async unarchiveSession(sessionId) {
      if (!registry || typeof registry.unarchiveSession !== 'function') throw new TreeError('service_unavailable', 'workspace registry cannot unarchive sessions')
      await registry.unarchiveSession(sessionId)
    },
    async attachSession(workspaceId, sessionId) {
      let workspace
      try { workspace = await (typeof registry.get === 'function' ? registry.get(workspaceId) : undefined) } catch (error) { throw detailedError('workspace_attach_failed', 'could not access workspace: ' + String((error && error.message) || error), { sessionId }) }
      if (!workspace || typeof workspace.attachSession !== 'function') return { supported: false, attached: false, missing: false }
      try {
        await workspace.attachSession(sessionId)
        return { supported: true, attached: true, missing: false }
      } catch (error) {
        if (error && (error.name === 'WorkspaceSessionOwnedError' || error.code === 'WORKSPACE_SESSION_OWNED')) {
          const ownerId = error.ownerId != null ? String(error.ownerId) : null
          const owner = ownerId ? runtime.workspaces().find(item => item.id === ownerId) : null
          const ownerLabel = owner ? (owner.title || owner.id) : ownerId || ''
          throw detailedError('session_in_other_workspace', 'session already belongs to another workspace' + (ownerLabel ? ': ' + ownerLabel : ''), { sessionId, ownerId, ...(owner ? { owner: { id: owner.id, title: owner.title } } : {}) })
        }
        if (error && (error.code === 'session/not-found' || error.name === 'WorkspaceUnknownSessionError' || /holds no such session|cannot validate session/i.test(String((error && error.message) || '')))) return { supported: true, attached: false, missing: true }
        throw detailedError('workspace_attach_failed', 'could not attach session: ' + String((error && error.message) || error), { sessionId })
      }
    },
  }
  return runtime
}

function previewSessionIds(workspaceSessionIds, sid) {
  return workspaceSessionIds.includes(sid) ? workspaceSessionIds : [...workspaceSessionIds, sid]
}

async function ensureSessionAccounted(runtime, workspaceId, sessionId) {
  const before = runtime.workspaces().find(w => w.id === workspaceId)
  if (!before) throw new TreeError('workspace_not_found', 'workspace not found: ' + workspaceId)
  if (before.sessionIds.includes(sessionId)) return { workspace: before, attached: false }
  const outcome = await runtime.attachSession(workspaceId, sessionId)
  if (!outcome.supported) throw detailedError('workspace_attach_unavailable', 'this DSH host cannot attach a session to a workspace automatically', { sessionId })
  if (outcome.missing) throw new TreeError('session_not_in_workspace', 'session does not belong to this workspace: ' + sessionId)
  const after = runtime.workspaces().find(w => w.id === workspaceId)
  if (!after || !after.sessionIds.includes(sessionId)) throw detailedError('workspace_attach_failed', 'session was attached but is not listed in this workspace', { sessionId })
  return { workspace: after, attached: outcome.attached }
}

function wsPurpose(pw) {
  let x = String(pw || '').replace(/\\/g, '/').replace(/\/+$/, '')
  if (/^[A-Za-z]:/.test(x)) x = x.toLowerCase()
  return x
}

/** Resolve --workspace by id, title, or path; without one, match the CLI cwd against workspace main directories. */
function resolveWorkspace(runtime, selector, cwd) {
  const all = runtime.workspaces()
  let chosen
  if (typeof selector === 'string' && selector.trim()) {
    const q = selector.trim()
    chosen = all.filter(w => w.id === q)
    if (chosen.length === 0) chosen = all.filter(w => w.title === q)
    if (chosen.length === 0) {
      const qp = wsPurpose(q)
      const abs = wsPurpose(resolve(q))
      chosen = all.filter(w => { const wp = wsPurpose(w.path); return wp === qp || wp === abs || (wp && (wp.startsWith(qp + '/') || qp.startsWith(wp + '/'))) })
    }
    if (chosen.length === 0) throw new TreeError('workspace_not_found', 'workspace not found: ' + q)
  } else {
    if (typeof cwd !== 'string' || !cwd.trim()) throw new TreeError('workspace_required', 'pass --workspace or run the CLI from a workspace directory')
    const cp = wsPurpose(resolve(cwd))
    chosen = all.filter(w => wsPurpose(w.path) === cp)
    if (chosen.length === 0) {
      const matching = all.filter(w => { const wp = wsPurpose(w.path); return wp && cp.startsWith(wp + '/') })
      const longest = Math.max(...matching.map(w => wsPurpose(w.path).length), -1)
      chosen = matching.filter(w => wsPurpose(w.path).length === longest)
    }
    if (chosen.length === 0) throw new TreeError('workspace_not_found', 'no workspace matches cwd; pass --workspace')
  }
  if (chosen.length > 1) throw new TreeError('workspace_ambiguous', 'multiple workspaces match; pass --workspace', chosen.map(w => ({ id: w.id, title: w.title, path: w.path })))
  return chosen[0]
}

function wsInfo(ws) { return { id: ws.id, title: ws.title, path: ws.path } }

async function loadForMutation() {
  const stored = await loadStored()
  const current = stored.state ? sanitizeState(stored.state) : emptyState()
  // A recovered backup carries the last good revision; preserve the stored timestamp for no-op reads.
  return { current, updatedAt: stored.updatedAt }
}

async function commitMutation(mutate, { expectedRevision, ctx } = {}) {
  return serialize(async () => {
    const { current, updatedAt } = await loadForMutation()
    const currentRevision = finiteRevision(current.revision)
    if (expectedRevision !== undefined) {
      if (!Number.isFinite(expectedRevision) || expectedRevision < 0) throw new TreeError('invalid_revision', 'expectedRevision must be a non-negative number')
      if (expectedRevision < currentRevision) throw new TreeError('stale_revision', 'tree was changed elsewhere; reload before editing')
    }
    const outcome = mutate(current, ctx)
    if (!outcome.changed) return { state: current, revision: currentRevision, updatedAt, result: outcome.result, changed: false }
    const nextRevision = currentRevision + 1
    outcome.state.revision = nextRevision
    const savedAt = await saveStored(outcome.state)
    return { state: outcome.state, revision: nextRevision, updatedAt: savedAt, result: outcome.result, changed: true }
  })
}

/** UI command endpoint: one atomic command against the latest revision. */
const UI_COMMANDS = new Set(['state.replace', 'state.restore', 'state.import', 'group.create', 'group.rename', 'group.update', 'group.delete', 'group.move', 'group.reorder', 'group.sort', 'workspace.set', 'workspace.clear', 'groups.setCollapsed', 'groups.setAllCollapsed', 'session.assign', 'session.order', 'session.resetOrder'])
async function uiCommand(payload, scope) {
  const { command, args, expectedRevision } = payload || {}
  if (typeof command !== 'string' || !args || typeof args !== 'object' || Array.isArray(args)) throw new TreeError('invalid_command', 'command and args are required')
  if (!UI_COMMANDS.has(command)) throw new TreeError('invalid_command', 'command is not available from the sidebar: ' + command)
  let sessionIds
  let runtime, workspace
  if (command !== 'state.replace' && command !== 'state.restore' && command !== 'state.import') {
    if (typeof args.workspaceId !== 'string' || !args.workspaceId) throw new TreeError('invalid_workspace', 'workspace is required')
    runtime = runtimeFromScope(scope)
    workspace = runtime.workspaces().find(w => w.id === args.workspaceId)
    if (!workspace) throw new TreeError('workspace_not_found', 'workspace not found: ' + args.workspaceId)
    sessionIds = workspace.sessionIds
  }
  let workspaceAttached = false
  if (runtime && workspace) {
    const sid = command === 'session.assign' || command === 'session.order' ? args.sessionId : command === 'group.create' ? args.assignSessionId : null
    if (typeof sid === 'string' && sid && !workspace.sessionIds.includes(sid)) {
      const stored = await serialize(loadStored)
      const current = stored.state ? sanitizeState(stored.state) : emptyState()
      // Preflight the exact command on a cloned state before touching workspace membership.
      applyCommand(current, { ...args, command }, { sessionIds: previewSessionIds(workspace.sessionIds, sid) })
      const accounting = await ensureSessionAccounted(runtime, workspace.id, sid)
      workspaceAttached = accounting.attached
      sessionIds = accounting.workspace.sessionIds
    }
  }
  const outcome = await commitMutation((current) => applyCommand(current, { ...args, command }, sessionIds ? { sessionIds } : {}), { expectedRevision })
  return workspaceAttached ? { ...outcome, workspaceAttached: true } : outcome
}

async function sessionsMap(scope) {
  try { const list = await runtimeFromScope(scope).sessions(); return new Map(list.map(s => [s.id, s])) } catch { return new Map() }
}

function requireResult(value) { return value }

async function readSessionMap(runtime) {
  let list
  try { list = await runtime.sessions() } catch (error) { if (error instanceof TreeError) throw error; throw new TreeError('service_unavailable', 'could not list sessions: ' + String((error && error.message) || error)) }
  return new Map(list.map(s => [s.id, s]))
}
async function storedRevision() {
  const stored = await serialize(loadStored)
  return stored.state ? finiteRevision(stored.state.revision) : 0
}
function publicFailureOf(error) {
  if (error instanceof TreeError) return publicError(error)
  return { code: 'host_error', message: String((error && error.message) || error) }
}

const LIFECYCLE_METHODS = new Set(['session.create', 'session.rename', 'session.archive', 'session.unarchive', 'group.batchRename', 'group.batchArchive', 'group.batchUnarchive'])

async function batchContext(scope, runtime, workspace, input, op) {
  const stored = await serialize(loadStored)
  const current = stored.state ? sanitizeState(stored.state) : emptyState()
  const tree = current.workspaces[workspace.id]
  if (!tree) throw new TreeError('group_not_found', 'this workspace has no session groups')
  const group = resolveGroup(tree, input.group)
  const archived = runtime.archivedSessionIds()
  const rows = batchOperationTargets(tree, group.id, {
    op, recursive: input.recursive !== false, includeArchived: input.includeArchived === true,
    sessionIds: workspace.sessionIds, archivedSessionIds: archived,
  })
  const infos = await readSessionMap(runtime)
  const path = flattenGroups(tree).find(x => x.group.id === group.id)?.path || group.name
  return { stored, current, tree, group, groupInfo: { id: group.id, name: group.name, path }, rows, infos }
}

async function runBatchLifecycle(scope, runtime, workspace, input, op) {
  const { current, groupInfo, rows, infos, tree } = await batchContext(scope, runtime, workspace, input, op)
  const targets = rows.map(row => ({ sessionId: row.sessionId, title: infos.get(row.sessionId)?.title ?? null, groupId: row.groupId, groupPath: row.groupPath, archived: row.archived }))
  const stopActivity = input.stopActivity === true
  let active = []
  if (op === 'archive') {
    for (const row of targets) {
      const reported = await runtime.activity(row.sessionId)
      const running = infos.get(row.sessionId)?.running === true
      if (reported.length > 0 || running) active.push({ sessionId: row.sessionId, title: row.title, activity: reported.length > 0 ? reported : [{ kind: 'running' }] })
    }
  }
  const base = { workspace: wsInfo(workspace), revision: finiteRevision(current.revision), group: groupInfo, op }
  if (input.apply === false) return { ...base, valid: true, applied: false, plannedChanges: targets.length, targets, ...(op === 'archive' ? { active, stopActivity } : {}) }
  if (op === 'archive' && active.length > 0 && !stopActivity) {
    throw detailedError('session_active', active.length + ' session(s) have active work; pass stopActivity to stop and archive them', { sessions: active })
  }
  const done = [], failed = []
  for (const target of targets) {
    try {
      if (op === 'archive') await runtime.archiveSession(target.sessionId, { stopActivity })
      else await runtime.unarchiveSession(target.sessionId)
      done.push(target.sessionId)
    } catch (error) { failed.push({ sessionId: target.sessionId, error: publicFailureOf(error) }) }
  }
  return { ...base, valid: true, applied: true, plannedChanges: targets.length, changed: done.length > 0, archived: op === 'archive' ? done : undefined, unarchived: op === 'unarchive' ? done : undefined, done, failed, ...(op === 'archive' ? { stopActivity } : {}) }
}

async function executeCli(scope, method, payload, cwd) {
  const input = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {}
  if (!['group.list', 'group.show', 'session.find', 'session.move', 'session.remove', 'state.info', ...LIFECYCLE_METHODS].includes(method)) throw new TreeError('invalid_command', 'unknown command: ' + String(method))
  const runtime = runtimeFromScope(scope)
  const workspace = resolveWorkspace(runtime, input.workspace, cwd)
  const ws = wsInfo(workspace)
  let workspaceSessionIds = workspace.sessionIds
  let workspaceAttached = false
  const attachField = () => (workspaceAttached ? { workspaceAttached: true } : {})
  const accountSession = async (sid) => {
    if (workspaceSessionIds.includes(sid)) return false
    const accounting = await ensureSessionAccounted(runtime, workspace.id, sid)
    workspaceSessionIds = accounting.workspace.sessionIds
    if (accounting.attached) workspaceAttached = true
    return accounting.attached
  }
  const requireKnownIfUnaccounted = async (sid) => {
    if (workspaceSessionIds.includes(sid)) return
    const infos = await readSessionMap(runtime)
    if (!infos.has(sid)) throw new TreeError('session_not_in_workspace', 'session does not belong to this workspace: ' + sid)
  }
  if (method === 'state.info') {
    const stored = await serialize(loadStored)
    return { workspace: ws, revision: stored.state ? finiteRevision(stored.state.revision) : 0, hasGroups: !!(stored.state && stored.state.workspaces[workspace.id]), updatedAt: stored.updatedAt }
  }
  if (method === 'group.list') {
    const stored = await serialize(loadStored)
    const current = stored.state ? sanitizeState(stored.state) : emptyState()
    const tree = current.workspaces[workspace.id]
    const flat = tree ? flattenGroups(tree) : []
    const live = new Set(workspaceSessionIds)
    const all = flat.slice(0, 500).map(({ group, path, depth }) => ({ id: group.id, name: group.name, path, parentId: group.parentId ?? null, depth, sessionCount: Object.entries(tree.assignments).filter(([sid, gid]) => gid === group.id && live.has(sid)).length }))
    return { workspace: ws, revision: finiteRevision(current.revision), groups: all, truncated: flat.length > 500, total: flat.length }
  }
  if (method === 'group.show') {
    const stored = await serialize(loadStored)
    const current = stored.state ? sanitizeState(stored.state) : emptyState()
    const tree = current.workspaces[workspace.id]
    if (!tree) throw new TreeError('group_not_found', 'this workspace has no session groups')
    const group = resolveGroup(tree, input.group)
    const path = flattenGroups(tree).find(x => x.group.id === group.id)?.path || group.name
    if (workspaceSessionIds.length === 0 && tree.groups.length === 0) throw new TreeError('group_not_found', 'group not found')
    const live = new Set(workspaceSessionIds)
    const memberIds = groupMembers(tree, group.id, workspaceSessionIds).filter(id => live.has(id))
    const smap = await sessionsMap(scope)
    return { workspace: ws, revision: finiteRevision(current.revision), group: { id: group.id, name: group.name, path, parentId: group.parentId ?? null }, sessions: memberIds.map((id, position) => ({ sessionId: id, title: smap.get(id)?.title ?? null, position })) }
  }
  if (method === 'session.find') {
    const query = typeof input.query === 'string' ? input.query.trim() : ''
    if (!query) throw new TreeError('invalid_argument', 'search text must not be empty')
    if (query.length > 200) throw new TreeError('invalid_argument', 'search text is too long')
    const stored = await serialize(loadStored)
    const current = stored.state ? sanitizeState(stored.state) : emptyState()
    const tree = current.workspaces[workspace.id]
    const infos = await runtime.sessions()
    const smap = new Map(infos.map(s => [s.id, s]))
    const archivedIds = new Set(runtime.archivedSessionIds())
    const flat = tree ? flattenGroups(tree) : []
    const pathByGroup = new Map(flat.map(x => [x.group.id, x.path]))
    const q = query.toLowerCase()
    const matches = []
    for (const id of workspaceSessionIds) {
      const item = smap.get(id)
      const title = item && item.title != null ? item.title : ''
      if (!title.toLowerCase().includes(q) && !id.toLowerCase().includes(q)) continue
      const gid = tree && tree.assignments[id]
      matches.push({ sessionId: id, title: title || null, groupId: gid && pathByGroup.has(gid) ? gid : null, groupPath: gid ? pathByGroup.get(gid) ?? null : null, running: !!(item && item.running), archived: archivedIds.has(id) })
    }
    matches.sort((a, b) => Number(b.groupId !== null) - Number(a.groupId !== null) || (smap.get(b.sessionId)?.updatedAt ?? 0) - (smap.get(a.sessionId)?.updatedAt ?? 0) || a.sessionId.localeCompare(b.sessionId))
    return { workspace: ws, revision: finiteRevision(current.revision), query, sessions: matches.slice(0, 50), truncated: matches.length > 50, total: matches.length }
  }
  if (LIFECYCLE_METHODS.has(method)) {
    if (method === 'group.batchRename' || method === 'group.batchArchive' || method === 'group.batchUnarchive') {
      const op = method === 'group.batchRename' ? 'rename' : method === 'group.batchArchive' ? 'archive' : 'unarchive'
      if (op !== 'rename') return runBatchLifecycle(scope, runtime, workspace, input, op)
      const { current, groupInfo, rows, infos } = await batchContext(scope, runtime, workspace, input, 'rename')
      const planned = planBatchTitles(rows.map(row => ({ ...row, oldTitle: infos.get(row.sessionId)?.title ?? null })), {
        ...(input.mode !== undefined ? { mode: input.mode } : {}),
        ...(input.prefix !== undefined ? { prefix: input.prefix } : {}),
        ...(input.suffix !== undefined ? { suffix: input.suffix } : {}),
        ...(input.start !== undefined ? { start: input.start } : {}),
        ...(input.digits !== undefined ? { digits: input.digits } : {}),
        ...(input.maxBytes !== undefined ? { maxBytes: input.maxBytes } : {}),
      })
      const { ok: valid, ...plan } = planned
      const base = { workspace: ws, revision: finiteRevision(current.revision), group: groupInfo, valid, ...plan }
      if (!valid) return { ...base, applied: false, plannedChanges: 0 }
      if (input.apply === false) return { ...base, applied: false, plannedChanges: planned.changes }
      const renamed = [], failures = []
      for (const row of planned.rows.filter(r => r.status === 'rename')) {
        try {
          const accepted = await runtime.renameSession(row.sessionId, row.newTitle)
          renamed.push({ sessionId: row.sessionId, oldTitle: row.oldTitle, newTitle: accepted.title })
        } catch (error) { failures.push({ sessionId: row.sessionId, oldTitle: row.oldTitle, newTitle: row.newTitle, error: publicFailureOf(error) }) }
      }
      return { ...base, applied: true, plannedChanges: planned.changes, changed: renamed.length > 0, renamed, failures }
    }
    if (method === 'session.create') {
      let group = null, groupPath = null
      if (input.group !== undefined && input.group !== null && input.group !== '') {
        const stored = await serialize(loadStored)
        const current = stored.state ? sanitizeState(stored.state) : emptyState()
        const tree = current.workspaces[workspace.id]
        if (!tree) throw new TreeError('group_not_found', 'this workspace has no session groups')
        group = resolveGroup(tree, input.group)
        groupPath = flattenGroups(tree).find(x => x.group.id === group.id)?.path || group.name
      }
      let created
      try { created = await runtime.createSession(workspace.id) } catch (error) { if (error instanceof TreeError) throw error; throw detailedError('session_create_failed', 'could not create session: ' + String((error && error.message) || error)) }
      const sessionId = created.sessionId
      let assigned = false, groupError = null, revision = await storedRevision(), outcomeRevision = revision
      if (group) {
        try {
          const freshWorkspace = runtime.workspaces().find(w => w.id === workspace.id) || workspace
          const outcome = await commitMutation((current) => applyCommand(current, { command: 'session.assign', workspaceId: workspace.id, sessionId, groupId: group.id }, { sessionIds: freshWorkspace.sessionIds }), { expectedRevision: undefined })
          assigned = outcome.changed; outcomeRevision = outcome.revision
        } catch (error) { groupError = publicFailureOf(error) }
      }
      return { workspace: ws, revision: group ? outcomeRevision : revision, sessionId, created: true, changed: true, agentPreset: created.agentPreset, groupId: assigned ? group.id : null, groupPath: assigned ? groupPath : null, assigned, ...(groupError ? { groupError } : {}) }
    }
    const sid = typeof input.sessionId === 'string' ? input.sessionId.trim() : ''
    if (!sid) throw new TreeError('invalid_argument', 'sessionId is required')
    if (method === 'session.rename') {
      const title = normalizeTitleText(input.title)
      if (!title) throw new TreeError('invalid_argument', 'title must not be empty')
      if (utf8ByteLength(title) > MAX_SESSION_TITLE_BYTES) throw new TreeError('title_too_long', 'title exceeds ' + MAX_SESSION_TITLE_BYTES + ' UTF-8 bytes')
      const infos = await readSessionMap(runtime)
      const previousTitle = infos.get(sid)?.title ?? null
      if (previousTitle === title) return { workspace: ws, revision: await storedRevision(), sessionId: sid, previousTitle, title, changed: false }
      await accountSession(sid)
      let accepted
      try { accepted = await runtime.renameSession(sid, title) } catch (error) { if (error instanceof TreeError) throw error; throw detailedError('session_rename_failed', 'could not rename session: ' + String((error && error.message) || error)) }
      return { workspace: ws, revision: await storedRevision(), sessionId: sid, previousTitle, title: accepted.title, seq: accepted.seq, changed: true, ...attachField() }
    }
    if (method === 'session.archive') {
      if (runtime.archivedSessionIds().includes(sid)) return { workspace: ws, revision: await storedRevision(), sessionId: sid, archived: true, changed: false }
      const stopActivity = input.stopActivity === true
      const activity = await runtime.activity(sid)
      const infos = await readSessionMap(runtime)
      const running = infos.get(sid)?.running === true
      if (!stopActivity && (activity.length > 0 || running)) throw detailedError('session_active', 'session has active work; pass stopActivity to stop and archive it', { sessionId: sid, activity: activity.length > 0 ? activity : [{ kind: 'running' }] })
      await accountSession(sid)
      try { await runtime.archiveSession(sid, { stopActivity }) } catch (error) { if (error instanceof TreeError) throw error; throw detailedError('session_archive_failed', 'could not archive session: ' + String((error && error.message) || error)) }
      return { workspace: ws, revision: await storedRevision(), sessionId: sid, archived: true, changed: true, stopActivity, stoppedActivity: activity.length > 0 || running, ...attachField() }
    }
    if (method === 'session.unarchive') {
      if (!runtime.archivedSessionIds().includes(sid)) {
        await requireKnownIfUnaccounted(sid)
        return { workspace: ws, revision: await storedRevision(), sessionId: sid, archived: false, changed: false }
      }
      await accountSession(sid)
      try { await runtime.unarchiveSession(sid) } catch (error) { if (error instanceof TreeError) throw error; throw detailedError('session_unarchive_failed', 'could not unarchive session: ' + String((error && error.message) || error)) }
      return { workspace: ws, revision: await storedRevision(), sessionId: sid, archived: false, changed: true, ...attachField() }
    }
  }
  // Agent writes: only existing groups, only sessions belonging to this workspace (or repaired via workspace attach), never collapse/expand preferences.
  const sid = typeof input.sessionId === 'string' ? input.sessionId.trim() : ''
  if (!sid) throw new TreeError('invalid_argument', 'sessionId is required')
  const stored = await serialize(loadStored)
  const current = stored.state ? sanitizeState(stored.state) : emptyState()
  const tree = current.workspaces[workspace.id]
  if (method === 'session.move') {
    if (!tree) throw new TreeError('group_not_found', 'this workspace has no session groups')
    const group = resolveGroup(tree, input.group)
    const command = {
      command: 'session.move', workspaceId: workspace.id, sessionId: sid, groupId: group.id,
      position: input.position === undefined || input.position === null || input.position === '' ? 'last' : input.position,
    }
    applyCommand(current, command, { sessionIds: previewSessionIds(workspaceSessionIds, sid) })
    await accountSession(sid)
    const outcome = await commitMutation((latest) => {
      const latestTree = latest.workspaces[workspace.id]
      if (!latestTree) throw new TreeError('group_not_found', 'this workspace has no session groups')
      const latestGroup = resolveGroup(latestTree, input.group)
      const out = applyCommand(latest, { ...command, groupId: latestGroup.id }, { sessionIds: workspaceSessionIds })
      return { ...out, result: { ...out.result, group: { id: latestGroup.id, name: latestGroup.name, path: flattenGroups(latestTree).find(x => x.group.id === latestGroup.id)?.path || latestGroup.name } } }
    }, { expectedRevision: undefined, ctx: { sessionIds: workspaceSessionIds } })
    return { workspace: ws, revision: outcome.revision, ...outcome.result, changed: outcome.changed, ...attachField() }
  }
  const removeCommand = { command: 'session.remove', workspaceId: workspace.id, sessionId: sid }
  const removePreview = applyCommand(current, removeCommand, { sessionIds: previewSessionIds(workspaceSessionIds, sid) })
  if (!removePreview.changed) {
    await requireKnownIfUnaccounted(sid)
    return { workspace: ws, revision: finiteRevision(current.revision), ...removePreview.result, previousGroup: null, changed: false }
  }
  await accountSession(sid)
  const outcome = await commitMutation((latest) => {
    const latestTree = latest.workspaces[workspace.id]
    const out = applyCommand(latest, removeCommand, { sessionIds: workspaceSessionIds })
    const prev = out.result.previousGroupId ? latestTree?.groups.find(g => g.id === out.result.previousGroupId) : null
    return { ...out, result: { ...out.result, previousGroup: prev ? { id: prev.id, name: prev.name } : null } }
  }, { expectedRevision: undefined, ctx: { sessionIds: workspaceSessionIds } })
  return { workspace: ws, revision: outcome.revision, ...outcome.result, changed: outcome.changed, ...attachField() }
}

// ---- authenticated HTTP RPC -------------------------------------------------
const MAX_RPC_BYTES = MAX_REQUEST_BYTES
function authorized(req, connection) {
  if (connection && typeof connection.requestRejection === 'function') { try { return connection.requestRejection(req) === undefined } catch { return false } }
  const address = (req.socket && req.socket.remoteAddress) || ''
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}
function readBody(req) {
  return new Promise((resolveBody, reject) => {
    const chunks = []; let total = 0; let settled = false
    const fail = (error) => { if (settled) return; settled = true; reject(error) }
    req.on('data', (chunk) => { if (settled) return; total += chunk.length; if (total > MAX_RPC_BYTES) { fail(Object.assign(new Error('request is too large'), { code: 'request-too-large' })); return } chunks.push(chunk) })
    req.on('end', () => { if (settled) return; settled = true; resolveBody(Buffer.concat(chunks).toString('utf8')) })
    req.on('error', fail); req.on('aborted', () => fail(new Error('request aborted')))
  })
}
function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, { 'cache-control': 'no-store', 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body, 'utf8') })
  res.end(body)
}

function makeRpcHandler(scope) {
  return async function handleRpc(req, res, connection) {
    if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST', 'cache-control': 'no-store' }); res.end(); return }
    if (!authorized(req, connection)) { res.writeHead(401, { 'cache-control': 'no-store' }); res.end('unauthorized'); return }
    const contentType = String(req.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase()
    if (contentType !== 'application/json') { res.writeHead(415, { 'cache-control': 'no-store' }); res.end('content type must be application/json'); return }
    let envelope
    try { envelope = JSON.parse(await readBody(req)) } catch (error) {
      if (error && error.code === 'request-too-large') { res.writeHead(413, { 'cache-control': 'no-store' }); res.end('request is too large'); return }
      res.writeHead(400, { 'cache-control': 'no-store' }); res.end('body is not JSON'); return
    }
    if (!envelope || typeof envelope !== 'object' || envelope.type !== 'client-request' || typeof envelope.rpcId !== 'string' || typeof envelope.method !== 'string') { res.writeHead(400, { 'cache-control': 'no-store' }); res.end('invalid request envelope'); return }
    const payload = envelope.payload && typeof envelope.payload === 'object' ? envelope.payload : {}
    let result
    try {
      if (envelope.method === 'load' || envelope.method === 'state') {
        const stored = await serialize(loadStored)
        const state = stored.state ? sanitizeState(stored.state) : null
        result = { ok: true, value: { state, updatedAt: stored.updatedAt, revision: state ? finiteRevision(state.revision) : 0 } }
      } else if (envelope.method === 'command') {
        const value = await uiCommand(payload, scope)
        result = { ok: true, value }
      } else if (envelope.method === 'lifecycle') {
        const method = typeof payload.method === 'string' ? payload.method : ''
        if (!LIFECYCLE_METHODS.has(method)) result = failure('session-tree/invalid-argument', 'unknown lifecycle method ' + JSON.stringify(method))
        else {
          const input = payload.payload && typeof payload.payload === 'object' && !Array.isArray(payload.payload) ? payload.payload : {}
          const value = await executeCli(scope, method, input, typeof payload.cwd === 'string' ? payload.cwd : '')
          result = { ok: true, value }
        }
      } else if (envelope.method === 'save') {
        result = failure('session-tree/use-command', 'full-state save is disabled; submit commands to the Host')
      } else {
        result = failure('session-tree/not-found', 'unknown endpoint ' + JSON.stringify(String(envelope.method)))
      }
    } catch (error) {
      if (error instanceof TreeError) result = { ok: false, error: { code: 'session-tree/' + error.code, message: error.message, ...((error.candidates || error.details) ? { details: { ...(error.candidates ? { candidates: error.candidates } : {}), ...(error.details || {}) } } : {}) } }
      else { console.warn('[dsh-session-tree] host RPC failed', error); result = failure('session-tree/host-error', 'host command failed') }
    }
    sendJson(res, 200, { type: 'server-response', rpcId: envelope.rpcId, result })
  }
}

// ---- CLI file queue (same-user local files, no listening port, no token) ----
function validateCliEnvelope(value) {
  if (!value || typeof value !== 'object' || value.type !== 'session-tree-cli-request' || typeof value.requestId !== 'string' || !CLI_REQUEST_ID.test(value.requestId) || typeof value.method !== 'string' || !value.payload || typeof value.payload !== 'object' || Array.isArray(value.payload)) throw new TreeError('invalid_request', 'invalid CLI request envelope')
  if (typeof value.cwd !== 'string' || value.cwd.length > 4096) throw new TreeError('invalid_request', 'CLI request must include cwd')
  if (JSON.stringify(value.payload).length > 64 * 1024) throw new TreeError('invalid_request', 'CLI payload is too large')
  return value
}

async function atomicJson(path, value) {
  const tmp = path + '.' + process.pid + '.' + Math.random().toString(36).slice(2, 8) + '.tmp'
  try { await writeFile(tmp, JSON.stringify(value), { encoding: 'utf8', mode: 0o600 }); await rename(tmp, path) } catch (error) { try { await rm(tmp, { force: true }) } catch {} throw error }
}
async function safeUnlink(path) { try { await rm(path, { force: true }) } catch {} }

function makeCliProcessor(scope, options) {
  const cache = new Map()
  const log = options && options.log ? options.log : console
  async function processOne(requestPath) {
    let raw
    try { raw = await readFile(requestPath, 'utf8') } catch { return }
    let envelope
    try { envelope = validateCliEnvelope(JSON.parse(raw)) } catch (error) {
      let requestId = 'invalid'
      try { const v = JSON.parse(raw); if (v && typeof v.requestId === 'string' && CLI_REQUEST_ID.test(v.requestId)) requestId = v.requestId } catch {}
      if (requestId !== 'invalid') { try { await atomicJson(join(outboxDir(), requestId + '.json'), { type: 'session-tree-cli-response', requestId, createdAt: Date.now(), result: { ok: false, error: publicError(error) } }) } catch {} }
      await safeUnlink(requestPath); return
    }
    const requestId = envelope.requestId
    const cached = cache.get(requestId)
    if (cached && Date.now() - cached.at < CLI_CACHE_MS) {
      await atomicJson(join(outboxDir(), requestId + '.json'), { type: 'session-tree-cli-response', requestId, createdAt: cached.at, result: cached.result })
      await safeUnlink(requestPath); return
    }
    let result
    try {
      const value = await executeCli(scope, envelope.method, envelope.payload, envelope.cwd)
      result = { ok: true, ...value }
    } catch (error) {
      result = { ok: false, error: publicError(error) }
      if (!(error instanceof TreeError)) log.warn('[dsh-session-tree] CLI command failed', error)
    }
    cache.set(requestId, { at: Date.now(), result })
    if (cache.size > 500) { const oldest = cache.keys().next().value; cache.delete(oldest) }
    await mkdir(outboxDir(), { recursive: true })
    await atomicJson(join(outboxDir(), requestId + '.json'), { type: 'session-tree-cli-response', requestId, createdAt: Date.now(), result })
    await safeUnlink(requestPath)
  }
  return async function drain() {
    try {
      await mkdir(inboxDir(), { recursive: true }); await mkdir(outboxDir(), { recursive: true })
      // Clean abandoned requests/responses only after a wide retention window.
      const now = Date.now()
      for (const dir of [inboxDir(), outboxDir()]) {
        let names = []
        try { names = await readdir(dir) } catch { continue }
        for (const n of names) {
          const p = join(dir, n)
          try { const st = await stat(p); if (st.isFile() && now - st.mtimeMs > CLI_STALE_MS) await safeUnlink(p) } catch {}
        }
      }
      const names = (await readdir(inboxDir())).filter(n => n.endsWith('.json')).sort()
      for (const n of names) await processOne(join(inboxDir(), n))
    } catch (error) { log.warn('[dsh-session-tree] CLI queue drain failed', error) }
  }
}

// ---- runtime skill -----------------------------------------------------------
async function readGuide(path) { return (await readFile(path, 'utf8')) }

function installRoute(scope, webServer) {
  const handler = makeRpcHandler(scope)
  return webServer.register({ kind: 'prefix', path: CHANNEL, handler: (req, res) => {
    void handler(req, res, (() => { try { return typeof scope.get === 'function' ? scope.get('connection') : scope.connection } catch { return undefined } })()).catch((error) => {
      console.warn('[dsh-session-tree] host route failed', error)
      if (!res.headersSent) { res.writeHead(500, { 'cache-control': 'no-store' }); res.end('internal error') } else res.end()
    })
  } })
}

export function apply(ctx) {
  try {
    const webServer = ctx.webServer || (typeof ctx.get === 'function' ? ctx.get('webServer') : undefined)
    if (!webServer || typeof webServer.register !== 'function') { console.warn('[dsh-session-tree] web server is unavailable; host persistence is off'); return }
    let dispose
    try { dispose = installRoute(ctx, webServer) } catch (error) {
      const message = String((error && error.message) || error)
      if (/duplicate/i.test(message)) { console.warn('[dsh-session-tree] host route already registered; reusing mounted route', message); return }
      console.error('[dsh-session-tree] could not register host route', error); return
    }
    ctx.effect(() => () => { try { if (typeof dispose === 'function') dispose() } catch {} }, 'session-tree: host persistence route')

    let timer = null, stopped = false, draining = false
    const drain = makeCliProcessor(ctx)
    const tick = async () => { if (stopped || draining) return; draining = true; try { await drain() } finally { draining = false } }
    const arm = () => { if (stopped) return; timer = setTimeout(async () => { timer = null; await tick(); arm() }, CLI_POLL_MS); if (timer.unref) timer.unref() }
    mkdir(inboxDir(), { recursive: true }).then(() => mkdir(outboxDir(), { recursive: true })).then(arm).catch((error) => console.warn('[dsh-session-tree] could not start CLI queue', error))
    ctx.effect(() => () => { stopped = true; if (timer) clearTimeout(timer) }, 'session-tree: CLI queue')

    const registerSkill = async (scope) => {
      try {
        const skills = scope && (typeof scope.get === 'function' ? scope.get('skills') : scope.skills)
        if (!skills || typeof skills.register !== 'function') return
        const guide = await readGuide(GUIDE_PATH)
        const node = process.execPath, cli = CLI_PATH
        const content = '本机路径（由 Host 自动填写）：CLI=' + JSON.stringify(cli) + '；DSH 运行时 Node=' + JSON.stringify(node) + '（Electron 可执行文件；只有设置环境变量 ELECTRON_RUN_AS_NODE=1 时才可作为 node 使用）。调用示例：node ' + JSON.stringify(cli) + ' group list。若 PATH 中没有 node：先将环境变量 ELECTRON_RUN_AS_NODE 设为 1，再执行 ' + JSON.stringify(node) + ' ' + JSON.stringify(cli) + ' group list。\n\n' + guide
        scope.effect(() => skills.register({
          name: 'session-tree',
          description: '左侧会话树/分组：用 shell CLI 查看工作区分组和会话，归类/换位已有分组，按需新建、重命名、归档/取消归档会话，或批量改名/归档/恢复组内会话。Host 会在单会话命令预演通过后自动补登记缺失的工作区归属（不跨工作区抢会话）。用户要求按分组管理或整理会话时使用；不创建/删除分组，不删除会话。',
          whenToUse: '需要查看或调整 DSH 左侧工作区会话分组，或按用户要求新建/改名/归档/恢复会话时；若会话报未归属当前工作区，按指南区分可自动补登记与跨工作区拒绝。',
          source: 'runtime',
          content,
          metadata: { source: 'dsh-session-groups', cli, guide: GUIDE_PATH },
        }), 'session-tree: runtime skill')
      } catch (error) { console.warn('[dsh-session-tree] could not register runtime skill', error) }
    }
    if (typeof ctx.inject === 'function') {
      try { ctx.inject(['skills'], (skillCtx) => { void registerSkill(skillCtx) }) } catch { void registerSkill(ctx) }
    } else { void registerSkill(ctx) }
  } catch (error) { console.error('[dsh-session-tree] host setup failed', error) }
}

export const __test__ = { executeCli, loadStored, saveStored, makeCliProcessor, makeRpcHandler, uiCommand, serialize, resolveWorkspace, stateFile, inboxDir, outboxDir }
