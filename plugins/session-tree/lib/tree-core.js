/** Pure session-tree state commands. The Host is the only writer; this file performs no I/O. */

export const UNGROUPED = '__ungrouped__'
export const GROUP_COLORS = ['blue', 'green', 'orange', 'purple', 'red', 'teal', 'pink', 'gray']
export const GROUP_ICONS = ['folder', 'star', 'bug', 'book', 'bulb', 'flask']
export const AUTO_EXPAND_MODES = ['always', 'never', 'groupedOnly']
export const GROUP_DEFAULT = '新分组'
const MAX_GROUPS = 10000

export class TreeError extends Error {
  constructor(code, message, candidates) {
    super(message)
    this.name = 'TreeError'
    this.code = code
    if (candidates !== undefined) this.candidates = candidates
  }
}

export function emptyState() { return { version: 1, revision: 0, workspaces: {} } }
export function clone(value) { return JSON.parse(JSON.stringify(value)) }
export function finiteRevision(value) { return Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0 }

export function sanitizeState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.version !== 1 || !raw.workspaces || typeof raw.workspaces !== 'object' || Array.isArray(raw.workspaces)) return emptyState()
  const next = emptyState()
  next.revision = finiteRevision(raw.revision)
  for (const [wsId, value] of Object.entries(raw.workspaces)) {
    if (!wsId || !value || typeof value !== 'object') continue
    const ws = { groups: [], assignments: {}, sessionOrder: {}, ungroupedCollapsed: value.ungroupedCollapsed === true }
    if (AUTO_EXPAND_MODES.includes(value.autoExpand)) ws.autoExpand = value.autoExpand
    const ids = new Set()
    for (const group of Array.isArray(value.groups) ? value.groups : []) {
      if (!group || typeof group !== 'object') continue
      const id = typeof group.id === 'string' ? group.id : ''
      if (!id || ids.has(id) || id === UNGROUPED) continue
      ids.add(id)
      const g = { id, name: typeof group.name === 'string' && group.name.trim() ? group.name.trim().slice(0, 80) : GROUP_DEFAULT, parentId: typeof group.parentId === 'string' ? group.parentId : null, order: Number.isFinite(group.order) ? group.order : 0, collapsed: group.collapsed === true }
      if (GROUP_COLORS.includes(group.color)) g.color = group.color
      if (GROUP_ICONS.includes(group.icon)) g.icon = group.icon
      ws.groups.push(g)
    }
    for (const group of ws.groups) if (group.parentId && !ids.has(group.parentId)) group.parentId = null
    for (const group of ws.groups) {
      const seen = new Set([group.id]); let cursor = group.parentId
      while (cursor) { if (seen.has(cursor)) { group.parentId = null; break } seen.add(cursor); const parent = ws.groups.find(c => c.id === cursor); cursor = parent ? parent.parentId : null }
    }
    if (value.assignments && typeof value.assignments === 'object' && !Array.isArray(value.assignments)) {
      for (const [sessionId, groupId] of Object.entries(value.assignments)) if (sessionId && typeof groupId === 'string' && ids.has(groupId)) ws.assignments[sessionId] = groupId
    }
    if (value.sessionOrder && typeof value.sessionOrder === 'object' && !Array.isArray(value.sessionOrder)) {
      for (const [sessionId, order] of Object.entries(value.sessionOrder)) if (sessionId && Number.isFinite(order)) ws.sessionOrder[sessionId] = order
    }
    healDuplicateSessionOrder(ws)
    next.workspaces[wsId] = ws
  }
  pruneEmptyWorkspaces(next)
  return next
}

export function pruneEmptyWorkspaces(target) {
  for (const wsId of Object.keys(target.workspaces || {})) {
    const ws = target.workspaces[wsId]
    if (!ws || typeof ws !== 'object') { delete target.workspaces[wsId]; continue }
    if (Array.isArray(ws.groups) && ws.groups.length > 0) continue
    if (ws.assignments && Object.keys(ws.assignments).length > 0) continue
    if (ws.sessionOrder && Object.keys(ws.sessionOrder).length > 0) continue
    if (ws.ungroupedCollapsed === true || ws.autoExpand !== undefined) continue
    delete target.workspaces[wsId]
  }
}

export function healDuplicateSessionOrder(ws) {
  const byGroup = new Map()
  for (const sessionId of Object.keys(ws.assignments || {})) {
    const gid = ws.assignments[sessionId]
    if (!byGroup.has(gid)) byGroup.set(gid, [])
    byGroup.get(gid).push(sessionId)
  }
  const ungrouped = Object.keys(ws.sessionOrder || {}).filter(id => !ws.assignments[id])
  if (ungrouped.length) byGroup.set(UNGROUPED, ungrouped)
  for (const members of byGroup.values()) {
    if (members.length < 2) continue
    const seen = new Set(); let dup = false
    for (const id of members) { const o = ws.sessionOrder[id]; if (!Number.isFinite(o)) continue; if (seen.has(o)) { dup = true; break } seen.add(o) }
    if (!dup) continue
    members.slice().sort((a, b) => { const ao = ws.sessionOrder[a], bo = ws.sessionOrder[b], ah = Number.isFinite(ao), bh = Number.isFinite(bo); if (ah && bh && ao !== bo) return ao - bo; if (ah !== bh) return ah ? -1 : 1; return members.indexOf(a) - members.indexOf(b) }).forEach((id, i) => { ws.sessionOrder[id] = i })
  }
}

/** Validate the persisted structure (not just names): reject unsupported or corrupt documents. */
export function assertPersistedState(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.version !== 1) throw new TreeError('storage_corrupt', 'unsupported state version')
  if (value.revision !== undefined && (!Number.isFinite(value.revision) || value.revision < 0)) throw new TreeError('storage_corrupt', 'invalid state revision')
  if (!value.workspaces || typeof value.workspaces !== 'object' || Array.isArray(value.workspaces)) throw new TreeError('storage_corrupt', 'invalid workspaces')
  let groups = 0
  for (const ws of Object.values(value.workspaces)) {
    if (!ws || typeof ws !== 'object' || Array.isArray(ws)) throw new TreeError('storage_corrupt', 'invalid workspace entry')
    if (!Array.isArray(ws.groups)) throw new TreeError('storage_corrupt', 'invalid workspace groups')
    if (ws.assignments && (typeof ws.assignments !== 'object' || Array.isArray(ws.assignments))) throw new TreeError('storage_corrupt', 'invalid assignments')
    if (ws.sessionOrder && (typeof ws.sessionOrder !== 'object' || Array.isArray(ws.sessionOrder))) throw new TreeError('storage_corrupt', 'invalid session order')
    groups += ws.groups.length
  }
  if (groups > MAX_GROUPS) throw new TreeError('storage_corrupt', 'too many groups')
}

function workspaceOf(state, wsId, create = false) {
  if (typeof wsId !== 'string' || !wsId) throw new TreeError('invalid_workspace', 'workspace is required')
  let ws = state.workspaces[wsId]
  if (!ws && create) { ws = { groups: [], assignments: {}, sessionOrder: {}, ungroupedCollapsed: false }; state.workspaces[wsId] = ws }
  if (!ws) throw new TreeError('workspace_not_found', 'workspace has no tree data')
  for (const key of ['groups', 'assignments', 'sessionOrder']) if (!ws[key]) ws[key] = key === 'groups' ? [] : {}
  return ws
}
const findGroup = (ws, id) => ws.groups.find(g => g.id === id)
const requireGroup = (ws, id) => { const g = typeof id === 'string' ? findGroup(ws, id) : undefined; if (!g) throw new TreeError('group_not_found', 'group not found: ' + String(id)); return g }
const sortedChildren = (ws, parentId) => ws.groups.filter(g => (g.parentId ?? null) === (parentId ?? null)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name))
function nextOrder(ws, parentId) { let max = -1; for (const g of sortedChildren(ws, parentId)) max = Math.max(max, Number.isFinite(g.order) ? g.order : 0); return max + 1 }
function descendants(ws, rootId) { const ids = new Set([rootId]); let changed = true; while (changed) { changed = false; for (const g of ws.groups) if (g.parentId && ids.has(g.parentId) && !ids.has(g.id)) { ids.add(g.id); changed = true } } return ids }
function uniqueGroupName(ws, parentId, base, excludeId) {
  const names = new Set(sortedChildren(ws, parentId).filter(g => g.id !== excludeId).map(g => g.name))
  if (!names.has(base)) return base
  for (let i = 2; i < 1000; i++) { const candidate = base + ' ' + i; if (!names.has(candidate)) return candidate }
  return base + ' ' + Date.now().toString(36)
}
function nextSessionOrder(ws, groupId) { let max = -1; for (const [sid, gid] of Object.entries(ws.assignments)) if (gid === groupId && Number.isFinite(ws.sessionOrder[sid])) max = Math.max(max, ws.sessionOrder[sid]); for (const [sid, n] of Object.entries(ws.sessionOrder)) if (!ws.assignments[sid] && groupId === null && Number.isFinite(n)) max = Math.max(max, n); return max + 1 }
function normalizeGroupOrder(ws, groupId) {
  if (groupId === null) return
  const members = Object.keys(ws.assignments).filter(sid => ws.assignments[sid] === groupId).sort((a, b) => { const ao = ws.sessionOrder[a], bo = ws.sessionOrder[b]; const ah = Number.isFinite(ao), bh = Number.isFinite(bo); if (ah && bh && ao !== bo) return ao - bo; if (ah !== bh) return ah ? -1 : 1; return 0 })
  members.forEach((sid, i) => { ws.sessionOrder[sid] = i })
}
function bucketMembers(ws, groupId, sessionIds) {
  const bucket = groupId === null ? null : groupId
  const known = Array.isArray(sessionIds) ? sessionIds.slice() : []
  for (const sid of Object.keys(ws.assignments)) if (!known.includes(sid)) known.push(sid)
  const members = known.filter(sid => groupId === null ? !ws.assignments[sid] : ws.assignments[sid] === groupId)
  return members.sort((a, b) => { const ao = ws.sessionOrder[a], bo = ws.sessionOrder[b], ah = Number.isFinite(ao), bh = Number.isFinite(bo); if (ah && bh && ao !== bo) return ao - bo; if (ah !== bh) return ah ? -1 : 1; return members.indexOf(a) - members.indexOf(b) })
}
function renumber(ws, members) { for (const sid of Object.keys(ws.sessionOrder)) { if (!members.includes(sid)) { const gid = ws.assignments[sid]; if (gid !== undefined) { if (!members.some(m => ws.assignments[m] === gid)) delete ws.sessionOrder[sid] } } } members.forEach((sid, i) => { ws.sessionOrder[sid] = i }) }

/** Apply one mutation to a private cloned state. Returns { state, result, changed }. */
export function applyCommand(current, command, ctx = {}) {
  if (!command || typeof command !== 'object' || typeof command.command !== 'string') throw new TreeError('invalid_command', 'command object is required')
  const op = command.command
  const state = clone(current)
  const sessionIds = Array.isArray(ctx.sessionIds) ? ctx.sessionIds : null
  const requireSession = (sid) => { if (typeof sid !== 'string' || !sid) throw new TreeError('session_not_found', 'session id is required') }
  const workspaceSessions = (sid) => { if (sessionIds && !sessionIds.includes(sid)) throw new TreeError('session_not_in_workspace', 'session is not in this workspace: ' + sid) }
  if (op === 'state.replace' || op === 'state.restore') {
    const allow = op === 'state.restore'
    if (!allow && !command.allowImport) throw new TreeError('invalid_command', 'state.replace requires allowImport')
    const next = sanitizeState(command.state)
    if (command.state && command.state.revision !== undefined && finiteRevision(command.state.revision) > finiteRevision(current.revision)) throw new TreeError('invalid_revision', 'cannot restore a newer revision')
    next.revision = finiteRevision(current.revision) + 1
    return { state: next, result: { restored: allow }, changed: true }
  }
  if (op === 'state.import') {
    if (!['replace', 'merge'].includes(command.mode)) throw new TreeError('invalid_mode', 'mode must be replace or merge')
    const incoming = sanitizeState(command.state)
    if (command.mode === 'replace') { incoming.revision = finiteRevision(current.revision) + 1; return { state: incoming, result: { mode: 'replace' }, changed: true } }
    const merged = mergeState(state, incoming); merged.revision = finiteRevision(current.revision) + 1; return { state: merged, result: { mode: 'merge' }, changed: true }
  }
  const ws = workspaceOf(state, command.workspaceId, true)
  let result = {}
  let changed = true
  const expand = (groupId) => { let g = findGroup(ws, groupId); while (g) { g.collapsed = false; g = g.parentId ? findGroup(ws, g.parentId) : undefined } }
  switch (op) {
    case 'group.create': {
      const parentId = command.parentId ?? null
      if (parentId !== null) { if (!findGroup(ws, parentId)) throw new TreeError('group_not_found', 'parent group not found'); if (findGroup(ws, parentId).collapsed) findGroup(ws, parentId).collapsed = false }
      const id = typeof command.id === 'string' && command.id && command.id !== UNGROUPED ? command.id : 'g-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7)
      if (findGroup(ws, id)) throw new TreeError('group_exists', 'group id already exists')
      if (ws.groups.length >= MAX_GROUPS) throw new TreeError('too_many_groups', 'group limit reached')
      const rawName = typeof command.name === 'string' && command.name.trim() ? command.name.trim().slice(0, 80) : GROUP_DEFAULT
      const name = uniqueGroupName(ws, parentId, rawName)
      const group = { id, name, parentId, order: nextOrder(ws, parentId), collapsed: false }
      ws.groups.push(group)
      if (command.assignSessionId) { requireSession(command.assignSessionId); workspaceSessions(command.assignSessionId); ws.assignments[command.assignSessionId] = id; ws.sessionOrder[command.assignSessionId] = nextSessionOrder(ws, id) }
      result = { group: clone(group) }; break }
    case 'group.rename': {
      const g = requireGroup(ws, command.groupId); const raw = String(command.name ?? '').trim().slice(0, 80)
      if (!raw) throw new TreeError('name_required', 'group name is required')
      g.name = uniqueGroupName(ws, g.parentId ?? null, raw, g.id); result = { group: clone(g) }; break }
    case 'group.update': {
      const g = requireGroup(ws, command.groupId)
      if (command.name !== undefined) { const raw = String(command.name ?? '').trim().slice(0, 80); if (!raw) throw new TreeError('name_required', 'group name is required'); g.name = uniqueGroupName(ws, g.parentId ?? null, raw, g.id) }
      if (command.color !== undefined) { if (command.color === null) delete g.color; else if (GROUP_COLORS.includes(command.color)) g.color = command.color; else throw new TreeError('invalid_value', 'invalid group color') }
      if (command.icon !== undefined) { if (command.icon === null) delete g.icon; else if (GROUP_ICONS.includes(command.icon)) g.icon = command.icon; else throw new TreeError('invalid_value', 'invalid group icon') }
      if (command.collapsed !== undefined) g.collapsed = command.collapsed === true
      result = { group: clone(g) }; break }
    case 'group.delete': {
      const g = requireGroup(ws, command.groupId); const parentId = g.parentId ?? null; let movedSessions = 0, movedChildren = 0
      for (const child of ws.groups) if (child.parentId === g.id) { child.parentId = parentId; movedChildren += 1 }
      if (parentId) normalizeGroupOrder(ws, parentId)
      let destinationOrder = parentId ? nextSessionOrder(ws, parentId) : 0
      for (const [sid, gid] of Object.entries(ws.assignments)) { if (gid !== g.id) continue; movedSessions += 1; if (parentId) { ws.assignments[sid] = parentId; ws.sessionOrder[sid] = destinationOrder++ } else { delete ws.assignments[sid]; delete ws.sessionOrder[sid] } }
      ws.groups = ws.groups.filter(candidate => candidate.id !== g.id)
      if (parentId) { const parent = findGroup(ws, parentId); if (parent && (movedSessions > 0 || movedChildren > 0)) parent.collapsed = false } else if (movedSessions > 0) ws.ungroupedCollapsed = false
      pruneEmptyWorkspaces(state); result = { deleted: g.id, movedSessions, movedChildren }; break }
    case 'group.move': {
      const g = requireGroup(ws, command.groupId); const newParent = command.parentId ?? null
      if (newParent === g.id) throw new TreeError('invalid_parent', 'group cannot be its own parent')
      if (newParent !== null) { requireGroup(ws, newParent); if (descendants(ws, g.id).has(newParent)) throw new TreeError('invalid_parent', 'group cannot move into its descendant') }
      g.parentId = newParent; g.order = nextOrder(ws, newParent); if (newParent !== null) findGroup(ws, newParent).collapsed = false
      result = { group: clone(g) }; break }
    case 'group.reorder': {
      const g = requireGroup(ws, command.groupId); const siblings = sortedChildren(ws, g.parentId ?? null); const index = siblings.findIndex(x => x.id === g.id); let target = index
      if (command.action === 'up') target = index - 1; else if (command.action === 'down') target = index + 1; else if (command.action === 'top') target = 0; else if (command.action === 'bottom') target = siblings.length - 1; else throw new TreeError('invalid_position', 'invalid group reorder action')
      if (target >= 0 && target < siblings.length && target !== index) { siblings.splice(index, 1); siblings.splice(target, 0, g); siblings.forEach((x, i) => { x.order = i }); result = { group: clone(g), index: target } } else { changed = false; result = { group: clone(g), index } }
      break }
    case 'group.sort': {
      const parentId = command.parentId ?? null; if (parentId !== null) requireGroup(ws, parentId)
      const siblings = sortedChildren(ws, parentId).sort((a, b) => a.name.localeCompare(b.name)); siblings.forEach((x, i) => { x.order = i }); result = { sorted: siblings.length }; break }
    case 'workspace.set': {
      if (command.ungroupedCollapsed !== undefined) ws.ungroupedCollapsed = command.ungroupedCollapsed === true
      if (command.autoExpand !== undefined) { if (command.autoExpand === null || command.autoExpand === 'always') delete ws.autoExpand; else if (AUTO_EXPAND_MODES.includes(command.autoExpand)) ws.autoExpand = command.autoExpand; else throw new TreeError('invalid_value', 'invalid autoExpand mode') }
      pruneEmptyWorkspaces(state); result = { workspaceId: command.workspaceId }; break }
    case 'workspace.clear': {
      ws.groups = []; ws.assignments = {}; ws.sessionOrder = {}; ws.ungroupedCollapsed = false
      pruneEmptyWorkspaces(state); result = { workspaceId: command.workspaceId, cleared: true }; break }
    case 'groups.setCollapsed': {
      const gid = command.groupId === undefined || command.groupId === null || command.groupId === UNGROUPED ? UNGROUPED : command.groupId
      if (gid === UNGROUPED) { if (command.collapsed === undefined) ws.ungroupedCollapsed = !ws.ungroupedCollapsed; else ws.ungroupedCollapsed = command.collapsed === true }
      else { const g = requireGroup(ws, gid); g.collapsed = command.collapsed === undefined ? !g.collapsed : command.collapsed === true }
      result = { groupId: gid }; break }
    case 'groups.setAllCollapsed': { for (const g of ws.groups) g.collapsed = command.collapsed === true; if (command.includeUngrouped !== false) ws.ungroupedCollapsed = command.collapsed === true; result = { collapsed: command.collapsed === true }; break }
    case 'session.assign': {
      requireSession(command.sessionId); workspaceSessions(command.sessionId); const gid = command.groupId || null
      const previous = ws.assignments[command.sessionId]
      if (gid === null) { delete ws.assignments[command.sessionId]; delete ws.sessionOrder[command.sessionId]; if (previous) normalizeGroupOrder(ws, previous) }
      else { requireGroup(ws, gid); if (previous !== gid) normalizeGroupOrder(ws, gid); ws.assignments[command.sessionId] = gid; if (previous !== gid) ws.sessionOrder[command.sessionId] = nextSessionOrder(ws, gid); if (previous && previous !== gid) normalizeGroupOrder(ws, previous); if (!command.keepCollapsed) expand(gid) }
      result = { sessionId: command.sessionId, groupId: gid }; break }
    case 'session.move': {
      requireSession(command.sessionId); workspaceSessions(command.sessionId)
      const g = requireGroup(ws, command.groupId); const sid = command.sessionId
      const position = command.position === undefined ? 'last' : command.position
      if (typeof position !== 'string' || !(position === 'first' || position === 'last' || position.startsWith('before:') || position.startsWith('after:'))) throw new TreeError('invalid_position', 'position must be first, last, before:<sessionId>, or after:<sessionId>')
      if (position !== 'last' && position !== 'first' && sid === position.slice(position.indexOf(':') + 1)) throw new TreeError('invalid_position', 'anchor must be another session')
      const members = bucketMembers(ws, g.id, ctx.sessionIds).filter(id => id !== sid)
      let index = members.length
      if (position === 'first') index = 0; else if (position === 'last') index = members.length; else { const after = position.startsWith('after:'); const anchor = position.slice(position.indexOf(':') + 1); const at = members.indexOf(anchor); if (at < 0) throw new TreeError('anchor_not_in_group', 'anchor session is not in the target group: ' + anchor); index = at + (after ? 1 : 0) }
      const previousGroupId = ws.assignments[sid] ?? null
      const beforeMembers = bucketMembers(ws, g.id, ctx.sessionIds)
      const nextMembers = members.slice(); nextMembers.splice(index, 0, sid)
      const unchanged = previousGroupId === g.id && nextMembers.length === beforeMembers.length && nextMembers.every((id, i) => id === beforeMembers[i])
      if (unchanged) {
        changed = false
        result = { sessionId: sid, previousGroupId, groupId: g.id, position: nextMembers.indexOf(sid), order: nextMembers, collapsedChanged: false }
        break
      }
      ws.assignments[sid] = g.id; nextMembers.forEach((id, i) => { ws.sessionOrder[id] = i })
      if (previousGroupId && previousGroupId !== g.id) normalizeGroupOrder(ws, previousGroupId)
      // An Agent move never changes the group's or ancestors' collapsed preference.
      result = { sessionId: sid, previousGroupId, groupId: g.id, position: index, order: nextMembers, collapsedChanged: false }; break }
    case 'session.remove': {
      requireSession(command.sessionId); workspaceSessions(command.sessionId); const previousGroupId = ws.assignments[command.sessionId] ?? null; const wasGrouped = previousGroupId !== null; const hadOrder = Object.hasOwn(ws.sessionOrder, command.sessionId)
      delete ws.assignments[command.sessionId]; delete ws.sessionOrder[command.sessionId]
      if (previousGroupId) normalizeGroupOrder(ws, previousGroupId)
      changed = wasGrouped || hadOrder; result = { sessionId: command.sessionId, previousGroupId, removed: wasGrouped }
      if (!wasGrouped && ws.groups.length === 0 && Object.keys(ws.sessionOrder).length === 0 && !ws.ungroupedCollapsed && ws.autoExpand === undefined) delete state.workspaces[command.workspaceId]
      break }
    case 'session.order': {
      requireSession(command.sessionId); workspaceSessions(command.sessionId); const assignedGroupId = ws.assignments[command.sessionId] ?? null; const groupId = command.groupId === UNGROUPED ? null : (command.groupId ?? assignedGroupId); if (groupId !== null) requireGroup(ws, groupId)
      const sid = command.sessionId; if (groupId !== assignedGroupId) throw new TreeError('session_not_in_group', 'session is not in that group: ' + sid)
      const members = bucketMembers(ws, groupId, ctx.sessionIds).filter(id => id !== sid)
      if (!sessionIds && !members.includes(sid) && !Object.keys(ws.assignments).includes(sid)) throw new TreeError('session_not_found', 'session has no membership in this workspace state')
      let position = command.position
      let index
      if (typeof position === 'string') {
        if (position === 'up') index = -1; else if (position === 'down') index = -2; else if (position === 'top' || position === 'first') index = 0; else if (position === 'bottom' || position === 'last') index = members.length; else if (position.startsWith('before:') || position.startsWith('after:')) { const anchor = position.slice(position.indexOf(':') + 1); if (anchor === sid) throw new TreeError('invalid_position', 'anchor must be another session'); const at = members.indexOf(anchor); if (at < 0) throw new TreeError('anchor_not_in_group', 'anchor session is not in the same group: ' + anchor); index = at + (position.startsWith('after:') ? 1 : 0) } else throw new TreeError('invalid_position', 'invalid position: ' + position) }
      else if (Number.isInteger(position)) index = Math.max(0, Math.min(members.length, position)); else throw new TreeError('invalid_position', 'position must be an action, anchor, or index')
      const bucket = bucketMembers(ws, groupId, ctx.sessionIds); const oldIndex = bucket.indexOf(sid)
      if (index === -1 || index === -2) index = oldIndex + (index === -1 ? -1 : 1)
      if (index < 0 || index >= bucket.length || index === oldIndex) { changed = false; result = { sessionId: sid, groupId, index: oldIndex, order: bucket } }
      else { members.splice(index, 0, sid); members.forEach((id, i) => { ws.sessionOrder[id] = i }); result = { sessionId: sid, groupId, index, order: members } }
      break }
    case 'session.resetOrder': {
      const groupId = command.groupId === undefined || command.groupId === UNGROUPED || command.groupId === null ? null : command.groupId; if (groupId !== null) requireGroup(ws, groupId)
      const members = bucketMembers(ws, groupId, ctx.sessionIds); for (const sid of members) delete ws.sessionOrder[sid]; result = { groupId, reset: members.length }
      if (ws.groups.length === 0 && Object.keys(ws.sessionOrder).length === 0 && !ws.ungroupedCollapsed && ws.autoExpand === undefined) delete state.workspaces[command.workspaceId]
      break }
    default: throw new TreeError('invalid_command', 'unknown command: ' + op)
  }
  pruneEmptyWorkspaces(state)
  if (changed) state.revision = finiteRevision(current.revision) + 1
  else state.revision = finiteRevision(current.revision)
  return { state, result, changed }
}

export function mergeState(base, incoming) {
  const next = clone(base); next.revision = Math.max(finiteRevision(base.revision), finiteRevision(incoming.revision)); next.revision++
  for (const [wsId, src] of Object.entries(incoming.workspaces)) {
    const dst = next.workspaces[wsId] || (next.workspaces[wsId] = { groups: [], assignments: {}, sessionOrder: {}, ungroupedCollapsed: false })
    for (const g of src.groups) {
      const existing = dst.groups.find(x => x.id === g.id)
      if (existing) { if (!dst.groups.some(x => x.id !== g.id && (x.parentId ?? null) === (existing.parentId ?? null) && x.name === g.name)) existing.name = g.name; existing.parentId = g.parentId ?? null; existing.order = g.order; existing.collapsed = g.collapsed; if (g.color !== undefined) existing.color = g.color; else delete existing.color; if (g.icon !== undefined) existing.icon = g.icon; else delete existing.icon }
      else dst.groups.push(clone(g))
    }
    for (const [sid, gid] of Object.entries(src.assignments)) if (dst.groups.some(x => x.id === gid) || src.groups.some(x => x.id === gid)) dst.assignments[sid] = gid
    for (const [sid, n] of Object.entries(src.sessionOrder)) if (!Number.isFinite(dst.sessionOrder[sid])) dst.sessionOrder[sid] = n
    if (src.ungroupedCollapsed) dst.ungroupedCollapsed = true
    if (src.autoExpand !== undefined) dst.autoExpand = src.autoExpand
  }
  const clean = sanitizeState(next); clean.revision = next.revision; return clean
}

/** Resolve a group by id, full slash path, or unique name. */
export function resolveGroup(ws, ref) {
  if (typeof ref !== 'string' || !ref.trim()) throw new TreeError('invalid_argument', 'group reference is required')
  const wanted = ref.trim()
  const pathOf = (g) => { const parts = [g.name]; let p = g.parentId ? findGroup(ws, g.parentId) : undefined; const guard = new Set([g.id]); while (p && !guard.has(p.id)) { guard.add(p.id); parts.unshift(p.name); p = p.parentId ? findGroup(ws, p.parentId) : undefined } return parts.join('/') }
  const exactId = ws.groups.filter(g => g.id === wanted); if (exactId.length === 1) return exactId[0]
  const fullPath = ws.groups.filter(g => pathOf(g) === wanted); if (fullPath.length === 1) return fullPath[0]
  if (fullPath.length > 1) throw new TreeError('group_ambiguous', 'multiple groups match that path', fullPath.map(g => ({ id: g.id, path: pathOf(g) })))
  const byName = ws.groups.filter(g => g.name === wanted); if (byName.length === 1) return byName[0]
  if (byName.length > 1) throw new TreeError('group_ambiguous', 'multiple groups have that name; use a full path or group id', byName.map(g => ({ id: g.id, path: pathOf(g) })))
  throw new TreeError('group_not_found', 'group not found: ' + wanted)
}
export function flattenGroups(ws) {
  const out = []
  const walk = (parentId, prefix, depth, guard) => { const seen = new Set(guard); for (const g of sortedChildren(ws, parentId)) { if (seen.has(g.id)) continue; seen.add(g.id); const path = prefix ? prefix + '/' + g.name : g.name; out.push({ group: g, path, depth, parentId: g.parentId ?? null }); walk(g.id, path, depth + 1, seen) } }
  walk(null, '', 0, new Set())
  for (const g of ws.groups) if (!out.some(x => x.group.id === g.id)) out.push({ group: g, path: g.name, depth: 0, parentId: null })
  return out
}

export function groupMembers(ws, groupId, sessionIds) { return bucketMembers(ws, groupId, sessionIds) }
export function workspaceIsEmpty(ws) { if (!ws) return true; return ws.groups.length === 0 && Object.keys(ws.assignments).length === 0 && Object.keys(ws.sessionOrder).length === 0 && !ws.ungroupedCollapsed && ws.autoExpand === undefined }

// ---- Batch session operations (pure planning helpers; no I/O) ----

export const MAX_SESSION_TITLE_BYTES = 120
export const BATCH_TITLE_MODES = ['affix', 'sequence']
const TITLE_OSC = /(?:\u001B\]|\u009D)(?:(?![\u0007]|\u001B\\)[\s\S])*(?:\u0007|\u001B\\|$)/gu
const TITLE_CSI = /(?:\u001B\[|\u009B)[0-?]*[ -/]*[@-~]/gu
const TITLE_ESC = /\u001B[@-_]/gu
const TITLE_CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/gu
const TITLE_DIRECTIONAL = /[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/gu
const TITLE_WS = /\s+/gu

/** One-line terminal-safe title normalization matching DSH's public title rules. */
export function normalizeTitleText(input) {
  return String(input == null ? '' : input)
    .replace(TITLE_OSC, '')
    .replace(TITLE_CSI, '')
    .replace(TITLE_ESC, '')
    .replace(TITLE_CONTROL, '')
    .replace(TITLE_DIRECTIONAL, '')
    .replace(TITLE_WS, ' ')
    .trim()
}

export function utf8ByteLength(text) {
  return new TextEncoder().encode(String(text)).length
}

function orderedGroupsForRoot(ws, rootId, recursive) {
  if (!findGroup(ws, rootId)) throw new TreeError('group_not_found', 'group not found: ' + String(rootId))
  const out = []
  const seen = new Set()
  const walk = (gid, depth, path) => {
    if (seen.has(gid)) return
    const group = findGroup(ws, gid)
    if (!group) return
    seen.add(gid)
    const nextPath = path ? path + '/' + group.name : group.name
    out.push({ group, depth, path: nextPath })
    if (recursive) for (const child of sortedChildren(ws, gid)) walk(child.id, depth + 1, nextPath)
  }
  walk(rootId, 0, '')
  return out
}

/**
 * Expand one group (and optionally its descendants) into session rows in sidebar order:
 * each group's own ordered members first, then each child group depth-first.
 */
export function orderedGroupMembers(ws, rootGroupId, options = {}) {
  const recursive = options.recursive !== false
  const sessionIds = Array.isArray(options.sessionIds) ? options.sessionIds : null
  const allowed = sessionIds ? new Set(sessionIds) : null
  const archived = new Set(Array.isArray(options.archivedSessionIds) ? options.archivedSessionIds : [])
  const seenSessions = new Set()
  const out = []
  for (const { group, depth, path } of orderedGroupsForRoot(ws, rootGroupId, recursive)) {
    let members = groupMembers(ws, group.id, sessionIds || [])
    if (allowed) members = members.filter((id) => allowed.has(id))
    for (const sessionId of members) {
      if (seenSessions.has(sessionId)) continue
      seenSessions.add(sessionId)
      out.push({ sessionId, groupId: group.id, groupName: group.name, groupPath: path, depth, archived: archived.has(sessionId) })
    }
  }
  return out
}

/** Pick targets for one batched operation. Archive/unarchive restrict by archived state; rename can opt in. */
export function batchOperationTargets(ws, rootGroupId, options = {}) {
  if (!ws) throw new TreeError('group_not_found', 'this workspace has no session groups')
  const op = options.op || 'rename'
  if (!['rename', 'archive', 'unarchive'].includes(op)) throw new TreeError('invalid_argument', 'unknown batch operation: ' + String(op))
  const rows = orderedGroupMembers(ws, rootGroupId, options)
  if (op === 'archive') return rows.filter((row) => !row.archived)
  if (op === 'unarchive') return rows.filter((row) => row.archived)
  return options.includeArchived === true ? rows : rows.filter((row) => !row.archived)
}

function normalizeBatchSpec(spec = {}) {
  const mode = spec.mode === undefined ? 'affix' : spec.mode
  if (!BATCH_TITLE_MODES.includes(mode)) throw new TreeError('invalid_argument', 'mode must be affix or sequence')
  const maxBytes = spec.maxBytes === undefined ? MAX_SESSION_TITLE_BYTES : spec.maxBytes
  if (!Number.isInteger(maxBytes) || maxBytes < 1) throw new TreeError('invalid_argument', 'maxBytes must be a positive integer')
  const prefix = normalizeTitleText(spec.prefix ?? '')
  if (mode === 'affix') {
    const suffix = normalizeTitleText(spec.suffix ?? '')
    if (!prefix && !suffix) throw new TreeError('invalid_argument', 'prefix or suffix is required')
    return { mode, prefix, suffix, start: 1, digits: 2, maxBytes }
  }
  if (!prefix) throw new TreeError('invalid_argument', 'prefix is required for sequence mode')
  const start = spec.start === undefined ? 1 : Number(spec.start)
  const digits = spec.digits === undefined ? 2 : Number(spec.digits)
  if (!Number.isInteger(start) || start < 0) throw new TreeError('invalid_argument', 'start must be a non-negative integer')
  if (!Number.isInteger(digits) || digits < 1 || digits > 6) throw new TreeError('invalid_argument', 'digits must be an integer from 1 to 6')
  return { mode, prefix, suffix: '', start, digits, maxBytes }
}

/**
 * Compute rename candidates in given row order without touching any session.
 * Spec errors throw; per-row title errors are returned as status 'error' so a preview
 * can show every offending row and the caller writes nothing while errors > 0.
 */
export function planBatchTitles(rows, spec = {}) {
  const normalized = normalizeBatchSpec(spec)
  const list = Array.isArray(rows) ? rows : []
  let sequence = normalized.start
  const planned = list.map((row) => {
    const base = normalizeTitleText(row && row.oldTitle != null ? row.oldTitle : '')
    let newTitle
    if (normalized.mode === 'affix') newTitle = normalizeTitleText(normalized.prefix + base + normalized.suffix)
    else {
      newTitle = normalizeTitleText(normalized.prefix + String(sequence).padStart(normalized.digits, '0'))
      sequence += 1
    }
    let status = 'rename'
    let error = null
    if (!newTitle) { status = 'error'; error = { code: 'empty_title', message: 'title is empty after normalization' } }
    else if (utf8ByteLength(newTitle) > normalized.maxBytes) { status = 'error'; error = { code: 'title_too_long', message: 'title exceeds ' + normalized.maxBytes + ' UTF-8 bytes' } }
    else if (newTitle === base) status = 'skip'
    return { ...(row && typeof row === 'object' ? row : {}), oldTitle: row && row.oldTitle != null ? String(row.oldTitle) : null, newTitle, status, ...(error ? { error } : {}) }
  })
  const errors = planned.filter((row) => row.status === 'error').length
  const changes = planned.filter((row) => row.status === 'rename').length
  const skipped = planned.filter((row) => row.status === 'skip').length
  return { ok: errors === 0, mode: normalized.mode, prefix: normalized.prefix, suffix: normalized.suffix, start: normalized.start, digits: normalized.digits, maxBytes: normalized.maxBytes, total: planned.length, errors, changes, skipped, rows: planned }
}
