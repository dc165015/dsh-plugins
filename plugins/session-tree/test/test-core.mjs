import assert from 'node:assert/strict';
import { applyCommand, assertPersistedState, clone, emptyState, finiteRevision, flattenGroups, groupMembers, mergeState, resolveGroup, sanitizeState, TreeError, UNGROUPED, GROUP_DEFAULT } from '../lib/tree-core.js';

let checks = 0;
function ok(v, m) { assert.ok(v, m); checks += 1; }
function eq(a, b, m) { const n = (v) => (v === undefined ? undefined : clone(v)); assert.deepEqual(n(a), n(b), m); checks += 1; }
function throws(fn, code, m) { assert.throws(fn, (err) => err instanceof TreeError && err.code === code, m || ('expected TreeError ' + code)); checks += 1; }
function base() {
  return {
    version: 1,
    revision: 10,
    workspaces: {
      w1: {
        groups: [
          { id: 'gA', name: 'A组', parentId: null, order: 0, collapsed: true },
          { id: 'gB', name: 'B组', parentId: null, order: 1, collapsed: false },
          { id: 'gA1', name: '子组', parentId: 'gA', order: 0, collapsed: false },
        ],
        assignments: { s1: 'gA', s2: 'gA', s3: 'gB', s4: 'gB' },
        sessionOrder: { s1: 0, s2: 1, s3: 0, s4: 1 },
        ungroupedCollapsed: false,
      },
    },
  };
}
const ctx = { sessionIds: ['s1', 's2', 's3', 's4', 's5'] };
function run(state, command, context = ctx) { return applyCommand(state, command, context); }

// --- create / rename / invalid input ---
{
  const s = base();
  let out = run(s, { command: 'group.create', workspaceId: 'w1', name: 'A组' });
  eq(out.state.revision, 11); eq(out.changed, true);
  eq(out.result.group.name, 'A组 2'); eq(out.result.group.parentId, null); eq(out.result.group.order, 2);
  out = run(out.state, { command: 'group.create', workspaceId: 'w1', parentId: 'gA', name: '子组', id: 'custom-1', assignSessionId: 's5' });
  eq(out.result.group.name, '子组 2'); eq(out.result.group.parentId, 'gA'); eq(out.state.workspaces.w1.groups.find(g => g.id === 'gA').collapsed, false);
  eq(out.state.workspaces.w1.assignments.s5, 'custom-1');
  throws(() => run(s, { command: 'group.rename', workspaceId: 'w1', groupId: 'gB', name: '  ' }), 'name_required');
  out = run(s, { command: 'group.rename', workspaceId: 'w1', groupId: 'gB', name: 'A组' });
  eq(out.result.group.name, 'A组 2');
  throws(() => run(s, { command: 'group.rename', workspaceId: 'w1', groupId: 'nope', name: 'x' }), 'group_not_found');
  throws(() => run(s, { command: 'group.create', workspaceId: 'w1', parentId: 'nope' }), 'group_not_found');
  throws(() => run(s, { command: 'group.create', workspaceId: 'w1', assignSessionId: 's6' }), 'session_not_in_workspace');
  throws(() => run(s, { command: 'group.create', workspaceId: 'w1', id: 'gA' }), 'group_exists');
  throws(() => run(s, { command: 'group.create', workspaceId: '' }), 'invalid_workspace');
  throws(() => run(s, { command: 'unknown.command', workspaceId: 'w1' }), 'invalid_command');
  out = run(s, { command: 'group.create', workspaceId: 'w1', name: '   ' });
  eq(out.result.group.name, GROUP_DEFAULT);
  eq(out.state.revision, 11);
  eq(s.revision, 10, 'input state is not mutated');
}

// --- update / appearance / collapse ---
{
  let s = base();
  let out = run(s, { command: 'group.update', workspaceId: 'w1', groupId: 'gA', color: 'blue', icon: 'star', collapsed: false });
  eq(out.result.group.color, 'blue'); eq(out.result.group.icon, 'star'); eq(out.result.group.collapsed, false);
  out = run(out.state, { command: 'group.update', workspaceId: 'w1', groupId: 'gA', color: null, icon: null });
  ok(!('color' in out.result.group)); ok(!('icon' in out.result.group));
  throws(() => run(s, { command: 'group.update', workspaceId: 'w1', groupId: 'gA', color: 'neon' }), 'invalid_value');
  throws(() => run(s, { command: 'group.update', workspaceId: 'w1', groupId: 'gA', icon: 'nope' }), 'invalid_value');
  out = run(s, { command: 'groups.setCollapsed', workspaceId: 'w1', groupId: 'gA' });
  eq(out.result.groupId, 'gA'); eq(out.state.workspaces.w1.groups.find(g => g.id === 'gA').collapsed, false);
  out = run(s, { command: 'groups.setAllCollapsed', workspaceId: 'w1', collapsed: true, includeUngrouped: false });
  ok(out.state.workspaces.w1.groups.every(g => g.collapsed === true)); eq(out.state.workspaces.w1.ungroupedCollapsed, false);
  out = run(s, { command: 'groups.setAllCollapsed', workspaceId: 'w1', collapsed: true });
  eq(out.state.workspaces.w1.ungroupedCollapsed, true);
  out = run(out.state, { command: 'groups.setCollapsed', workspaceId: 'w1', groupId: UNGROUPED, collapsed: false });
  eq(out.state.workspaces.w1.ungroupedCollapsed, false);
  throws(() => run(s, { command: 'groups.setCollapsed', workspaceId: 'w1', groupId: 'missing' }), 'group_not_found');
}

// --- group reorder / sort / move tree validity ---
{
  let s = base();
  s.workspaces.w1.groups.push({ id: 'gC', name: 'C组', parentId: null, order: 2, collapsed: false });
  let out = run(s, { command: 'group.reorder', workspaceId: 'w1', groupId: 'gB', action: 'up' });
  eq(out.result.index, 0);
  eq(out.state.workspaces.w1.groups.filter(g => (g.parentId ?? null) === null).sort((a, b) => a.order - b.order).map(g => g.id), ['gB', 'gA', 'gC']);
  out = run(out.state, { command: 'group.reorder', workspaceId: 'w1', groupId: 'gB', action: 'up' });
  eq(out.changed, false); eq(out.state.revision, 11);
  out = run(s, { command: 'group.reorder', workspaceId: 'w1', groupId: 'gC', action: 'top' });
  eq(out.state.workspaces.w1.groups.find(g => g.id === 'gC').order, 0);
  throws(() => run(s, { command: 'group.reorder', workspaceId: 'w1', groupId: 'gB', action: 'sideways' }), 'invalid_position');
  out = run(s, { command: 'group.sort', workspaceId: 'w1', parentId: null });
  eq(out.result.sorted, 3);
  const roots = flattenGroups(out.state.workspaces.w1).filter(x => x.depth === 0).map(x => x.group.name);
  eq(roots, ['A组', 'B组', 'C组'].sort((a, b) => a.localeCompare(b)));
  throws(() => run(s, { command: 'group.move', workspaceId: 'w1', groupId: 'gA', parentId: 'gA' }), 'invalid_parent');
  throws(() => run(s, { command: 'group.move', workspaceId: 'w1', groupId: 'gA', parentId: 'gA1' }), 'invalid_parent');
  throws(() => run(s, { command: 'group.move', workspaceId: 'w1', groupId: 'gB', parentId: 'missing' }), 'group_not_found');
  out = run(s, { command: 'group.move', workspaceId: 'w1', groupId: 'gB', parentId: 'gA' });
  eq(out.result.group.parentId, 'gA');
  eq(out.state.workspaces.w1.groups.find(g => g.id === 'gA').collapsed, false);
  eq(flattenGroups(out.state.workspaces.w1).find(x => x.group.id === 'gB').path, 'A组/B组');
}

// --- group.delete promotes children and members ---
{
  const s = base();
  let out = run(s, { command: 'group.delete', workspaceId: 'w1', groupId: 'gA' });
  eq(out.result.deleted, 'gA'); eq(out.result.movedSessions, 2); eq(out.result.movedChildren, 1);
  const ws = out.state.workspaces.w1;
  eq(ws.groups.find(g => g.id === 'gA1').parentId, null);
  eq(ws.assignments.s1, undefined); eq(ws.assignments.s2, undefined);
  eq(ws.ungroupedCollapsed, false);
  ok(!ws.groups.some(g => g.id === 'gA'));
  throws(() => run(s, { command: 'group.delete', workspaceId: 'w1', groupId: 'missing' }), 'group_not_found');
}

// --- session.move positions / validation / collapse unchanged ---
{
  const s = base();
  let out = run(s, { command: 'session.move', workspaceId: 'w1', sessionId: 's5', groupId: 'gA', position: 'last' });
  eq(out.result.order, ['s1', 's2', 's5']); eq(out.result.previousGroupId, null); eq(out.result.groupId, 'gA'); eq(out.result.position, 2); eq(out.result.collapsedChanged, false);
  eq(out.state.workspaces.w1.groups.find(g => g.id === 'gA').collapsed, true, 'Agent move preserves collapsed preference');
  eq(out.state.workspaces.w1.assignments.s5, 'gA');
  out = run(s, { command: 'session.move', workspaceId: 'w1', sessionId: 's5', groupId: 'gA', position: 'first' });
  eq(out.result.order, ['s5', 's1', 's2']); eq(out.result.position, 0);
  out = run(s, { command: 'session.move', workspaceId: 'w1', sessionId: 's5', groupId: 'gA', position: 'before:s1' });
  eq(out.result.order, ['s5', 's1', 's2']);
  out = run(s, { command: 'session.move', workspaceId: 'w1', sessionId: 's5', groupId: 'gA', position: 'after:s1' });
  eq(out.result.order, ['s1', 's5', 's2']);
  out = run(s, { command: 'session.move', workspaceId: 'w1', sessionId: 's1', groupId: 'gB', position: 'after:s3' });
  eq(out.result.order, ['s3', 's1', 's4']); eq(out.result.previousGroupId, 'gA'); eq(out.result.groupId, 'gB');
  eq(out.state.workspaces.w1.sessionOrder.s2, 0, 'old group order normalized after move');
  eq(out.state.workspaces.w1.groups.find(g => g.id === 'gA').collapsed, true);
  throws(() => run(s, { command: 'session.move', workspaceId: 'w1', sessionId: 's2', groupId: 'gB', position: 'after:s1' }), 'anchor_not_in_group');
  throws(() => run(s, { command: 'session.move', workspaceId: 'w1', sessionId: 's2', groupId: 'gB', position: 'before:s2' }), 'invalid_position');
  throws(() => run(s, { command: 'session.move', workspaceId: 'w1', sessionId: 's2', groupId: 'missing' }), 'group_not_found');
  throws(() => run(s, { command: 'session.move', workspaceId: 'w1', sessionId: 's2', groupId: 'gA', position: 'middle' }), 'invalid_position');
  throws(() => run(s, { command: 'session.move', workspaceId: 'w1', sessionId: 's6', groupId: 'gA' }), 'session_not_in_workspace');
  throws(() => run(s, { command: 'session.move', workspaceId: 'w1', sessionId: '', groupId: 'gA' }), 'session_not_found');
}

// --- session.remove ---
{
  const s = base();
  let out = run(s, { command: 'session.remove', workspaceId: 'w1', sessionId: 's1' });
  eq(out.result.removed, true); eq(out.result.previousGroupId, 'gA');
  eq(out.state.workspaces.w1.assignments.s1, undefined); eq(out.state.workspaces.w1.sessionOrder.s1, undefined);
  eq(out.state.workspaces.w1.sessionOrder.s2, 0);
  ok(out.state.workspaces.w1.groups.some(g => g.id === 'gA'), 'group is not deleted');
  eq(out.state.revision, 11);
  out = run(out.state, { command: 'session.remove', workspaceId: 'w1', sessionId: 's5' });
  eq(out.changed, false); eq(out.state.revision, 11); eq(out.result.removed, false);
  throws(() => run(s, { command: 'session.remove', workspaceId: 'w1', sessionId: 's6' }), 'session_not_in_workspace');
}

// --- session.assign ---
{
  const s = base();
  let out = run(s, { command: 'session.assign', workspaceId: 'w1', sessionId: 's5', groupId: 'gA' });
  eq(out.state.workspaces.w1.groups.find(g => g.id === 'gA').collapsed, false, 'UI assign expands target');
  eq(out.state.workspaces.w1.sessionOrder.s5, 2);
  out = run(s, { command: 'session.assign', workspaceId: 'w1', sessionId: 's5', groupId: 'gB', keepCollapsed: true });
  eq(out.state.workspaces.w1.assignments.s5, 'gB'); eq(out.state.workspaces.w1.sessionOrder.s5, 2);
  eq(out.state.workspaces.w1.sessionOrder.s1, 0); eq(out.state.workspaces.w1.sessionOrder.s2, 1, 'old group renumbered after assign');
  out = run(s, { command: 'session.assign', workspaceId: 'w1', sessionId: 's1', groupId: null });
  eq(out.state.workspaces.w1.assignments.s1, undefined); eq(out.state.workspaces.w1.sessionOrder.s1, undefined);
  eq(out.state.workspaces.w1.sessionOrder.s2, 0, 'removed session renumbers remaining members');
  throws(() => run(s, { command: 'session.assign', workspaceId: 'w1', sessionId: 's1', groupId: 'missing' }), 'group_not_found');
  throws(() => run(s, { command: 'session.assign', workspaceId: 'w1', sessionId: 's6', groupId: 'gA' }), 'session_not_in_workspace');
}

// --- session.order ---
{
  const s = base();
  let out = run(s, { command: 'session.order', workspaceId: 'w1', sessionId: 's2', groupId: 'gA', position: 'up' });
  eq(out.result.order, ['s2', 's1']); eq(out.result.index, 0);
  out = run(out.state, { command: 'session.order', workspaceId: 'w1', sessionId: 's2', groupId: 'gA', position: 'up' });
  eq(out.changed, false); eq(out.state.revision, 11);
  out = run(s, { command: 'session.order', workspaceId: 'w1', sessionId: 's1', groupId: 'gA', position: 'down' });
  eq(out.result.order, ['s2', 's1']);
  out = run(s, { command: 'session.order', workspaceId: 'w1', sessionId: 's4', groupId: 'gB', position: 'first' });
  eq(out.result.order, ['s4', 's3']);
  out = run(s, { command: 'session.order', workspaceId: 'w1', sessionId: 's4', groupId: 'gB', position: 'last' });
  eq(out.result.order, ['s3', 's4']);
  out = run(s, { command: 'session.order', workspaceId: 'w1', sessionId: 's4', groupId: 'gB', position: 'before:s3' });
  eq(out.result.order, ['s4', 's3']);
  out = run(s, { command: 'session.order', workspaceId: 'w1', sessionId: 's4', groupId: 'gB', position: 'after:s3' });
  eq(out.result.order, ['s3', 's4']);
  out = run(s, { command: 'session.order', workspaceId: 'w1', sessionId: 's2', groupId: 'gA', position: 0 });
  eq(out.result.order, ['s2', 's1']); eq(out.result.index, 0);
  out = run(out.state, { command: 'session.order', workspaceId: 'w1', sessionId: 's2', groupId: 'gA', position: 'first' });
  eq(out.changed, false);
  throws(() => run(s, { command: 'session.order', workspaceId: 'w1', sessionId: 's1', groupId: 'gB', position: 'up' }), 'session_not_in_group');
  throws(() => run(s, { command: 'session.order', workspaceId: 'w1', sessionId: 's1', groupId: 'gA', position: 'after:s3' }), 'anchor_not_in_group');
  throws(() => run(s, { command: 'session.order', workspaceId: 'w1', sessionId: 's1', groupId: 'gA', position: 'before:s1' }), 'invalid_position');
  throws(() => run(s, { command: 'session.order', workspaceId: 'w1', sessionId: 's1', groupId: 'gA', position: 1.5 }), 'invalid_position');
  out = run(s, { command: 'session.order', workspaceId: 'w1', sessionId: 's1', groupId: null, position: 'up' });
  eq(out.changed, false);
  out = run(s, { command: 'session.order', workspaceId: 'w1', sessionId: 's5', groupId: null, position: 'bottom' });
  eq(out.changed, false, 'single ungrouped session cannot reorder');
  out = run(s, { command: 'session.resetOrder', workspaceId: 'w1', groupId: 'gA' });
  eq(out.result.reset, 2); eq(out.state.workspaces.w1.sessionOrder.s1, undefined); eq(out.state.workspaces.w1.sessionOrder.s2, undefined);
  eq(groupMembers(out.state.workspaces.w1, 'gA', ctx.sessionIds), ['s1', 's2']);
  throws(() => run(s, { command: 'session.order', workspaceId: 'w1', sessionId: 's6', groupId: 'gA', position: 'top' }), 'session_not_in_workspace');
}

// --- workspace settings / clear ---
{
  let s = base();
  let out = run(s, { command: 'workspace.set', workspaceId: 'w1', autoExpand: 'never', ungroupedCollapsed: true });
  eq(out.state.workspaces.w1.autoExpand, 'never'); eq(out.state.workspaces.w1.ungroupedCollapsed, true);
  out = run(out.state, { command: 'workspace.set', workspaceId: 'w1', autoExpand: null });
  ok(!('autoExpand' in out.state.workspaces.w1));
  throws(() => run(s, { command: 'workspace.set', workspaceId: 'w1', autoExpand: 'sometimes' }), 'invalid_value');
  out = run(s, { command: 'workspace.clear', workspaceId: 'w1' });
  eq(out.result.cleared, true); eq(out.state.workspaces.w1, undefined);
  eq(s.workspaces.w1.groups.length, 3);
}

// --- restore / replace / import ---
{
  const s = base();
  const moved = run(s, { command: 'session.move', workspaceId: 'w1', sessionId: 's5', groupId: 'gA' }).state;
  let out = run(moved, { command: 'state.restore', state: s });
  eq(out.result.restored, true); eq(out.state.revision, 12); eq(out.state.workspaces.w1.assignments.s5, undefined);
  throws(() => run(s, { command: 'state.restore', state: { ...s, revision: 99 } }), 'invalid_revision');
  throws(() => run(s, { command: 'state.replace', state: s }), 'invalid_command');
  out = run(s, { command: 'state.replace', allowImport: true, state: { ...moved, revision: 0 } });
  eq(out.state.revision, 11); eq(out.state.workspaces.w1.assignments.s5, 'gA');
  const incoming = { version: 1, revision: 3, workspaces: { w1: { groups: [{ id: 'gX', name: 'X组', parentId: null, order: 5, collapsed: true }], assignments: { s1: 'gX' }, sessionOrder: { s1: 0 }, ungroupedCollapsed: false } } };
  out = run(s, { command: 'state.import', mode: 'replace', state: incoming });
  eq(out.result.mode, 'replace'); eq(out.state.revision, 11); eq(out.state.workspaces.w1.groups.map(g => g.id), ['gX']);
  out = run(s, { command: 'state.import', mode: 'merge', state: incoming });
  eq(out.result.mode, 'merge'); eq(out.state.revision, 11);
  ok(out.state.workspaces.w1.groups.some(g => g.id === 'gA')); ok(out.state.workspaces.w1.groups.some(g => g.id === 'gX'));
  eq(out.state.workspaces.w1.assignments.s1, 'gX');
  throws(() => run(s, { command: 'state.import', mode: 'weird', state: incoming }), 'invalid_mode');
  const merged = mergeState(base(), incoming);
  ok(merged.workspaces.w1.groups.some(g => g.id === 'gX'));
  eq(finiteRevision(merged.revision), 11);
}

// --- sanitize / persisted validation / resolveGroup ---
{
  const dirty = {
    version: 1, revision: -5,
    workspaces: {
      empty: { groups: [], assignments: {}, sessionOrder: {}, ungroupedCollapsed: false },
      w: {
        groups: [
          { id: 'a', name: 'A', parentId: 'b', order: 0, collapsed: 1, color: 'bogus' },
          { id: 'b', name: 'B', parentId: 'a', order: 1 },
          { id: 'a', name: 'dup', parentId: null },
          { id: UNGROUPED, name: 'bad' },
          { id: 'c', name: '   ', parentId: 'missing', icon: 'nope' },
          { id: 'd', name: 'D', parentId: null, collapsed: true },
        ],
        assignments: { s1: 'a', s2: 'a', s3: 'c', s4: 'missing' },
        sessionOrder: { s1: 0, s2: 0, s3: 0 },
      },
    },
  };
  const clean = sanitizeState(dirty);
  eq(clean.revision, 0);
  ok(!('empty' in clean.workspaces));
  const ws = clean.workspaces.w;
  eq(ws.groups.map(g => g.id), ['a', 'b', 'c', 'd']);
  eq(ws.groups.find(g => g.id === 'a').parentId, null, 'cycle broken');
  eq(ws.groups.find(g => g.id === 'c').name, GROUP_DEFAULT);
  eq(ws.groups.find(g => g.id === 'c').parentId, null);
  ok(!('color' in ws.groups.find(g => g.id === 'a')));
  ok(!('icon' in ws.groups.find(g => g.id === 'c')));
  eq(ws.assignments, { s1: 'a', s2: 'a', s3: 'c' });
  eq(ws.sessionOrder.s1, 0); eq(ws.sessionOrder.s2, 1, 'duplicate order healed'); eq(ws.sessionOrder.s3, 0);
  assertPersistedState(clean);
  throws(() => assertPersistedState({ version: 2, workspaces: {} }), 'storage_corrupt');
  throws(() => assertPersistedState({ version: 1, revision: -1, workspaces: {} }), 'storage_corrupt');
  throws(() => assertPersistedState({ version: 1, workspaces: [] }), 'storage_corrupt');
  throws(() => assertPersistedState({ version: 1, workspaces: { w: { groups: {} } } }), 'storage_corrupt');
  throws(() => assertPersistedState({ version: 1, workspaces: { w: { groups: Array.from({ length: 10001 }, (_, i) => ({ id: 'g' + i })) } } }), 'storage_corrupt');
  eq(sanitizeState(null), emptyState());

  const s = base();
  s.workspaces.w1.groups.push({ id: 'gDup1', name: '重名', parentId: null, order: 2, collapsed: false });
  s.workspaces.w1.groups.push({ id: 'gDup2', name: '重名', parentId: null, order: 3, collapsed: false });
  throws(() => resolveGroup(s.workspaces.w1, '重名'), 'group_ambiguous');
  eq(resolveGroup(s.workspaces.w1, 'A组/子组').id, 'gA1');
  eq(resolveGroup(s.workspaces.w1, 'gA').id, 'gA');
  throws(() => resolveGroup(s.workspaces.w1, 'nope'), 'group_not_found');
  throws(() => resolveGroup(s.workspaces.w1, ''), 'invalid_argument');
}

console.log('PASS session_tree_core_test (' + checks + ' checks)');
