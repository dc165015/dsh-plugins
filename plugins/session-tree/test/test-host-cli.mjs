import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';

const here = dirname(fileURLToPath(import.meta.url));
const cliPath = join(here, '..', 'bin', 'session-tree.mjs');
let checks = 0;
function ok(value, message) { assert.ok(value, message); checks += 1; }
function eq(a, b, message) { assert.deepEqual(a, b, message); checks += 1; }
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-session-tree-test-'));
const home = join(tempRoot, 'home');
const workspaceDir = join(tempRoot, 'workspace');
await mkdir(workspaceDir, { recursive: true });
process.env.DSH_HOME = home;

const { apply, __test__ } = await import('../lib/index.js');
const wsId = 'ws-test';
const sessionIds = ['session-a', 'session-b', 'session-c', 'session-d'];
const sessionItems = [
  { sessionId: 'session-a', title: '会话甲', updatedAt: 1000, running: false, projections: { values: { title: '会话甲' } } },
  { sessionId: 'session-b', title: '会话乙', updatedAt: 3000, running: true, projections: { values: { title: '会话乙' } } },
  { sessionId: 'session-c', title: '会话丙', updatedAt: 2000, running: false, projections: { values: { title: '会话丙' } } },
  { sessionId: 'session-d', title: '待归类任务', updatedAt: 4000, running: false, projections: { values: { title: '待归类任务' } } },
];
const workspaces = [
  { id: wsId, title: '测试工作区', defaultEnvironmentId: 'env1', sessionIds },
];
const archivedSessions = new Set();
const activities = new Map([['session-b', [{ kind: 'running-task' }]]]);
let createdSequence = 0;
let renameSequence = 0;
const archiveCalls = [];
const attachCalls = [];
let attachAvailable = true;
let attachVisible = true;
const services = {
  workspaceRegistry: {
    list: () => workspaces,
    get(id) {
      const ws = workspaces.find((item) => item.id === id);
      if (!ws) return undefined;
      if (!attachAvailable) return { id: ws.id, title: ws.title };
      return {
        id: ws.id,
        async attachSession(sessionId) {
          attachCalls.push({ workspaceId: id, sessionId });
          const owner = workspaces.find((item) => item.id !== id && item.sessionIds.includes(sessionId));
          if (owner) throw Object.assign(new Error('session is owned by another workspace'), { name: 'WorkspaceSessionOwnedError', code: 'WORKSPACE_SESSION_OWNED', ownerId: owner.id });
          if (!sessionItems.some((row) => row.sessionId === sessionId)) throw new Error("cannot validate session '" + sessionId + "': session persistence holds no such session");
          if (attachVisible && !ws.sessionIds.includes(sessionId)) ws.sessionIds.unshift(sessionId);
        },
      };
    },
    environments: { mainDirectory: (id) => (id === 'env1' ? workspaceDir : '') },
    archivedSessionIds: archivedSessions,
    async archiveSession(sessionId, options) {
      archiveCalls.push({ sessionId, stopActivity: options && options.stopActivity === true });
      const item = sessionItems.find((row) => row.sessionId === sessionId);
      if (!item) throw Object.assign(new Error('not found'), { code: 'session/not-found' });
      const active = (activities.get(sessionId) || []).length > 0 || item.running;
      if (active && !(options && options.stopActivity === true)) {
        throw Object.assign(new Error('active work'), { name: 'WorkspaceActiveSessionError', code: 'workspace/session-active', activity: activities.get(sessionId) || [] });
      }
      item.running = false;
      activities.delete(sessionId);
      archivedSessions.add(sessionId);
    },
    async unarchiveSession(sessionId) {
      if (!sessionItems.some((row) => row.sessionId === sessionId)) throw new Error('not found');
      archivedSessions.delete(sessionId);
    },
  },
  sessionController: {
    async list() { return { items: sessionItems }; },
    async create({ workspaceId }) {
      const sessionId = 'session-new-' + (++createdSequence);
      workspaces.find((ws) => ws.id === workspaceId).sessionIds.push(sessionId);
      sessionItems.push({ sessionId, title: '新会话', updatedAt: 5000 + createdSequence, running: false, projections: { values: { title: '新会话' } } });
      return { sessionId, agentPreset: 'mock-preset' };
    },
    async rename({ sessionId, title }) {
      const item = sessionItems.find((row) => row.sessionId === sessionId);
      if (!item) throw Object.assign(new Error('not found'), { code: 'session/not-found' });
      item.title = title;
      item.projections.values.title = title;
      return { title, seq: ++renameSequence };
    },
  },
  connection: {},
};
const effects = [];
const registeredSkills = [];
const routes = [];
const ctx = {
  get(name) { return services[name]; },
  effect(fn, label) {
    let cleanup = null;
    let disposed = false;
    cleanup = fn();
    const entry = { label, dispose() { if (disposed) return; disposed = true; if (typeof cleanup === 'function') cleanup(); } };
    effects.push(entry);
    return entry.dispose;
  },
  waterfall(event, payload, fallback) {
    if (event === 'workspace/session-activity') return Promise.resolve(activities.get(payload.sessionId) || []);
    return fallback ? fallback() : Promise.resolve([]);
  },
  inject(names, callback) {
    const scope = {
      get(name) { return services[name]; },
      effect: ctx.effect,
      waterfall: ctx.waterfall,
    };
    if (names.includes('skills')) {
      services.skills = {
        register(skill) { registeredSkills.push(skill); return () => {}; },
      };
    }
    if (names.every((name) => services[name] !== undefined)) callback(scope);
  },
};
const webServer = {
  register(route) {
    routes.push(route);
    return () => {};
  },
};
services.webServer = webServer;

const initialState = {
  version: 1,
  revision: 4,
  workspaces: {
    [wsId]: {
      groups: [
        { id: 'g1', name: 'rev组', parentId: null, order: 0, collapsed: true },
        { id: 'g1a', name: '子组', parentId: 'g1', order: 0, collapsed: false },
        { id: 'g2', name: 'ev组', parentId: null, order: 1, collapsed: true },
        { id: 'g3', name: 'vis组', parentId: null, order: 2, collapsed: false },
        { id: 'gd1', name: '同名组', parentId: null, order: 3, collapsed: false },
        { id: 'gd2', name: '同名组', parentId: null, order: 4, collapsed: false },
      ],
      assignments: { 'session-a': 'g1', 'session-b': 'g2' },
      sessionOrder: { 'session-a': 0, 'session-b': 0 },
      ungroupedCollapsed: false,
    },
  },
};
await __test__.saveStored(initialState);

// Start the real Host queue processor (same as plugin apply).
apply(ctx);
eq(routes.length, 1, 'host route registered');
const skillDeadline = Date.now() + 2000;
while (registeredSkills.length === 0 && Date.now() < skillDeadline) await sleep(20);
eq(registeredSkills.length, 1, 'runtime skill registered');
eq(registeredSkills[0].name, 'session-tree');
ok(registeredSkills[0].content.includes('Node='), 'skill embeds Node path');
ok(registeredSkills[0].content.includes('ELECTRON_RUN_AS_NODE=1'), 'skill documents Electron fallback env');
ok(registeredSkills[0].content.includes('调用示例：node '), 'skill recommends node in PATH');
ok(registeredSkills[0].content.includes(JSON.stringify(cliPath)), 'skill embeds CLI path');
ok(registeredSkills[0].content.includes('session move'), 'skill embeds the same guide');
ok(registeredSkills[0].content.includes('session create'), 'skill guide documents session.create');
ok(registeredSkills[0].content.includes('group rename-sessions'), 'skill guide documents batch rename');
ok(registeredSkills[0].description.includes('批量改名'), 'skill description mentions lifecycle batch operations');
ok(registeredSkills[0].content.includes('120 UTF-8'), 'skill guide documents title limit');

function runCli(args, options = {}) {
  const cwd = options.cwd || workspaceDir;
  const envHome = options.home || home;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cliPath, ...args], {
      cwd,
      env: { ...process.env, DSH_HOME: envHome },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', (error) => resolve({ code: -1, stdout, stderr: stderr + String(error), json: null }));
    child.on('close', (code) => {
      let json = null;
      try { json = JSON.parse(stdout.trim()); } catch { /* help or diagnostics */ }
      resolve({ code, stdout, stderr, json });
    });
  });
}
function cliOk(result, message) {
  eq(result.code, 0, message + ' exit code; stderr=' + result.stderr + ' stdout=' + result.stdout);
  ok(result.json && result.json.ok === true, message + ' ok true');
  return result.json;
}
function cliFail(result, code, message) {
  ok(result.code !== 0, message + ' exit non-zero');
  ok(result.json && result.json.ok === false, message + ' ok false');
  eq(result.json && result.json.error && result.json.error.code, code, message + ' error code');
  return result.json;
}

try {
  // ---- read commands and workspace resolution ----
  let r = await runCli(['group', 'list']);
  let j = cliOk(r, 'group list');
  eq(j.workspace.id, wsId);
  eq(j.revision, 4);
  eq(j.groups.length, 6);
  eq(j.groups.find((g) => g.id === 'g1a').path, 'rev组/子组');
  eq(j.groups.find((g) => g.id === 'g1').sessionCount, 1);
  eq(j.groupCount, undefined);
  eq(r.stderr, '');

  j = cliOk(await runCli(['group', 'list', '--workspace', '测试工作区']), 'group list by workspace title');
  eq(j.workspace.id, wsId);

  j = cliOk(await runCli(['group', 'show', 'rev组']), 'group show');
  eq(j.group.id, 'g1'); eq(j.group.path, 'rev组');
  eq(j.sessions, [{ sessionId: 'session-a', title: '会话甲', position: 0 }]);

  j = cliOk(await runCli(['group', 'show', 'rev组/子组']), 'group show by full path');
  eq(j.group.id, 'g1a'); eq(j.sessions, []);

  cliFail(await runCli(['group', 'show', '同名组']), 'group_ambiguous', 'duplicate group name');
  cliFail(await runCli(['group', 'show', '不存在']), 'group_not_found', 'missing group');

  j = cliOk(await runCli(['session', 'find', '任务']), 'session find title');
  eq(j.sessions.length, 1); eq(j.sessions[0].sessionId, 'session-d'); eq(j.sessions[0].groupId, null); eq(j.sessions[0].groupPath, null);
  j = cliOk(await runCli(['session', 'find', 'session-a']), 'session find id');
  eq(j.sessions[0].sessionId, 'session-a'); eq(j.sessions[0].groupId, 'g1');
  cliFail(await runCli(['session', 'find']), 'invalid_argument', 'session find without query');

  cliFail(await runCli(['group', 'list'], { cwd: tempRoot }), 'workspace_not_found', 'cwd outside any workspace');
  cliFail(await runCli(['group', 'list', '--workspace', 'nope']), 'workspace_not_found', 'unknown workspace');
  cliFail(await runCli(['group', 'list', '--bogus']), 'invalid_argument', 'unknown option');
  const help = await runCli(['--help']);
  eq(help.code, 0); ok(help.stdout.includes('session-tree') && !help.stdout.startsWith('{'), 'help is text');
  eq(help.json, null);

  // ---- write: move by name, position variants, collapsed preferences ----
  j = cliOk(await runCli(['session', 'move', 'session-d', '--to', 'rev组', '--position', 'first']), 'move to group first');
  eq(j.group.id, 'g1'); eq(j.sessionId, 'session-d'); eq(j.previousGroupId, null); eq(j.position, 0);
  eq(j.order, ['session-d', 'session-a']); eq(j.collapsedChanged, false);
  eq(j.revision, 5);
  let stored = JSON.parse(await readFile(join(home, 'storages', 'dsh-session-tree', 'state.json'), 'utf8'));
  eq(stored.state.workspaces[wsId].groups.find((g) => g.id === 'g1').collapsed, true, 'Agent move keeps collapsed group');
  eq(stored.state.workspaces[wsId].assignments['session-d'], 'g1');

  j = cliOk(await runCli(['group', 'show', 'rev组']), 'group show after move');
  eq(j.sessions.map((s) => s.sessionId), ['session-d', 'session-a']);

  cliFail(await runCli(['session', 'move', 'session-b', '--to', 'rev组', '--position', 'before:session-c']), 'anchor_not_in_group', 'anchor is in another group');
  cliFail(await runCli(['session', 'move', 'session-b', '--to', 'rev组', '--position', 'before:session-b']), 'invalid_position', 'anchor is self');
  cliFail(await runCli(['session', 'move', 'session-b', '--to', '不存在']), 'group_not_found', 'target group missing');
  cliFail(await runCli(['session', 'move', 'session-zzz', '--to', 'rev组']), 'session_not_in_workspace', 'unknown session');
  cliFail(await runCli(['session', 'move', 'session-b']), 'invalid_argument', 'missing --to');
  cliFail(await runCli(['session', 'move', 'session-b', '--to', '同名组']), 'group_ambiguous', 'ambiguous target group');

  j = cliOk(await runCli(['session', 'move', 'session-b', '--to', 'rev组', '--position', 'after:session-d']), 'move after');
  eq(j.order, ['session-d', 'session-b', 'session-a']); eq(j.position, 1); eq(j.previousGroupId, 'g2');
  eq(j.revision, 6);
  j = cliOk(await runCli(['session', 'move', 'session-a', '--to', 'rev组', '--position', 'last']), 'reorder within same group');
  eq(j.order, ['session-d', 'session-b', 'session-a']); eq(j.position, 2); eq(j.changed, false);
  eq(j.revision, 6, 'no-op move does not bump revision');

  j = cliOk(await runCli(['session', 'move', 'session-a', '--to', 'rev组', '--position', 'first']), 'reorder to first');
  eq(j.order, ['session-a', 'session-d', 'session-b']); eq(j.position, 0); eq(j.changed, true); eq(j.revision, 7);
  j = cliOk(await runCli(['session', 'move', 'session-a', '--to', 'rev组/子组']), 'move to nested group by full path');
  eq(j.group.id, 'g1a'); eq(j.order, ['session-a']); eq(j.position, 0); eq(j.revision, 8);
  eq(j.group.path, 'rev组/子组');

  // ---- concurrent CLI processes are serialized by Host ----
  const [m1, m2] = await Promise.all([
    runCli(['session', 'move', 'session-b', '--to', 'ev组', '--position', 'last']),
    runCli(['session', 'move', 'session-c', '--to', 'ev组', '--position', 'first']),
  ]);
  const j1 = cliOk(m1, 'concurrent move b'); const j2 = cliOk(m2, 'concurrent move c');
  ok(j1.revision !== j2.revision, 'concurrent writes received distinct revisions');
  eq(Math.abs(j1.revision - j2.revision), 1, 'concurrent writes serialized without lost update');
  eq(Math.max(j1.revision, j2.revision), 10);
  stored = JSON.parse(await readFile(join(home, 'storages', 'dsh-session-tree', 'state.json'), 'utf8'));
  const ev = stored.state.workspaces[wsId];
  eq(ev.assignments['session-b'], 'g2'); eq(ev.assignments['session-c'], 'g2');
  eq(ev.groups.find((g) => g.id === 'g2').collapsed, true, 'concurrent moves still preserve collapse');
  j = cliOk(await runCli(['group', 'show', 'ev组']), 'show concurrent group');
  eq(j.sessions.map((s) => s.sessionId), ['session-c', 'session-b']);
  eq(j.sessions.map((s) => s.position), [0, 1]);

  // ---- remove: only classification, never deletes session or group ----
  j = cliOk(await runCli(['session', 'remove', 'session-b']), 'session remove');
  eq(j.removed, true); eq(j.previousGroupId, 'g2'); eq(j.previousGroup.id, 'g2'); eq(j.changed, true);
  eq(j.revision, 11);
  stored = JSON.parse(await readFile(join(home, 'storages', 'dsh-session-tree', 'state.json'), 'utf8'));
  eq(stored.state.workspaces[wsId].assignments['session-b'], undefined);
  eq(stored.state.workspaces[wsId].groups.some((g) => g.id === 'g2'), true);
  eq(workspaces[0].sessionIds.includes('session-b'), true);
  j = cliOk(await runCli(['session', 'remove', 'session-b']), 'remove ungrouped session is no-op');
  eq(j.removed, false); eq(j.previousGroup, null); eq(j.changed, false); eq(j.revision, 11);
  cliFail(await runCli(['session', 'remove', 'session-zzz']), 'session_not_in_workspace', 'remove unknown session');

  // ---- lifecycle: create, rename, archive/unarchive, batch operations ----
  j = cliOk(await runCli(['session', 'create', '--group', 'g1']), 'session create in group');
  eq(j.sessionId, 'session-new-1'); eq(j.created, true); eq(j.assigned, true); eq(j.groupId, 'g1'); eq(j.groupPath, 'rev组');
  eq(j.revision, 12, 'assigning a new session bumps tree revision');
  ok(workspaces[0].sessionIds.includes('session-new-1'), 'new session belongs to workspace');

  j = cliOk(await runCli(['session', 'rename', 'session-new-1', '--title', '新标题']), 'session rename');
  eq(j.previousTitle, '新会话'); eq(j.title, '新标题'); eq(j.changed, true);
  j = cliOk(await runCli(['session', 'rename', 'session-new-1', '--title', '新标题']), 'session rename same title no-op');
  eq(j.changed, false);
  cliFail(await runCli(['session', 'rename', 'session-new-1', '--title', '   ']), 'invalid_argument', 'empty title rejected');
  cliFail(await runCli(['session', 'rename', 'session-new-1', '--title', 'x'.repeat(121)]), 'title_too_long', 'title over 120 UTF-8 bytes rejected');
  cliFail(await runCli(['session', 'rename', 'session-zzz', '--title', 'x']), 'session_not_in_workspace', 'rename unknown session');
  let afterRename = await __test__.loadStored();
  eq(afterRename.state.revision, 12, 'renames do not rewrite tree state');

  j = cliOk(await runCli(['group', 'rename-sessions', 'g1', '--prefix', 'R-', '--suffix', '-S', '--preview']), 'batch rename affix preview');
  eq(j.valid, true); eq(j.applied, false); eq(j.changes, 3); eq(j.total, 3);
  eq(j.rows.map((row) => [row.sessionId, row.oldTitle, row.newTitle]), [
    ['session-d', '待归类任务', 'R-待归类任务-S'],
    ['session-new-1', '新标题', 'R-新标题-S'],
    ['session-a', '会话甲', 'R-会话甲-S'],
  ]);
  eq((await __test__.loadStored()).state.revision, 12, 'batch preview does not mutate state');
  eq(sessionItems.find((x) => x.sessionId === 'session-d').title, '待归类任务', 'preview does not rename sessions');

  j = cliOk(await runCli(['group', 'rename-sessions', 'g1', '--prefix', '长'.repeat(40), '--preview']), 'batch rename too long preview');
  eq(j.valid, false); eq(j.errors, 3); eq(j.applied, false);
  eq(sessionItems.find((x) => x.sessionId === 'session-d').title, '待归类任务', 'invalid preview writes nothing');

  j = cliOk(await runCli(['group', 'rename-sessions', 'g1', '--mode', 'sequence', '--prefix', '任务-', '--start', '3', '--digits', '3']), 'batch rename sequence apply');
  eq(j.valid, true); eq(j.applied, true); eq(j.changed, true); eq(j.renamed.length, 3); eq(j.failures.length, 0);
  eq(sessionItems.find((x) => x.sessionId === 'session-d').title, '任务-003');
  eq(sessionItems.find((x) => x.sessionId === 'session-new-1').title, '任务-004');
  eq(sessionItems.find((x) => x.sessionId === 'session-a').title, '任务-005');

  const rpc = __test__.makeRpcHandler(ctx);
  async function postRpc(method, payload) {
    const req = Readable.from([Buffer.from(JSON.stringify({ type: 'client-request', rpcId: 'rpc-test-1', method, payload }))]);
    req.method = 'POST'; req.headers = { 'content-type': 'application/json' }; req.socket = { remoteAddress: '127.0.0.1' };
    let body = '';
    const res = { writeHead() {}, end(chunk) { if (chunk) body += String(chunk); } };
    await rpc(req, res, {});
    return JSON.parse(body);
  }
  let rpcOut = await postRpc('lifecycle', { method: 'group.batchRename', payload: { workspace: wsId, group: 'g1', mode: 'affix', prefix: 'X-', apply: false } });
  eq(rpcOut.result.ok, true); eq(rpcOut.result.value.valid, true); eq(rpcOut.result.value.applied, false); eq(rpcOut.result.value.changes, 3);
  rpcOut = await postRpc('lifecycle', { method: 'state.import', payload: {} });
  eq(rpcOut.result.ok, false); eq(rpcOut.result.error.code, 'session-tree/invalid-argument');

  j = cliOk(await runCli(['group', 'archive-sessions', 'g1', '--preview']), 'batch archive preview');
  eq(j.valid, true); eq(j.applied, false); eq(j.plannedChanges, 3); eq(j.targets.map((t) => t.sessionId), ['session-d', 'session-new-1', 'session-a']);
  eq(j.active, []);
  j = cliOk(await runCli(['group', 'archive-sessions', 'g1']), 'batch archive apply');
  eq(j.applied, true); eq(j.done.length, 3); eq(j.failed.length, 0);
  ok(archivedSessions.has('session-d') && archivedSessions.has('session-new-1') && archivedSessions.has('session-a'), 'batch archive archived sessions');
  eq((await __test__.loadStored()).state.revision, 12, 'archiving does not rewrite tree classification');
  j = cliOk(await runCli(['group', 'archive-sessions', 'g1', '--preview']), 'batch archive nothing left');
  eq(j.targets, []); eq(j.plannedChanges, 0);
  j = cliOk(await runCli(['group', 'unarchive-sessions', 'g1', '--preview']), 'batch unarchive preview');
  eq(j.targets.map((t) => t.sessionId), ['session-d', 'session-new-1', 'session-a']);
  j = cliOk(await runCli(['group', 'unarchive-sessions', 'g1']), 'batch unarchive apply');
  eq(j.applied, true); eq(j.done.length, 3); eq(j.failed.length, 0);
  ok(!archivedSessions.has('session-d') && !archivedSessions.has('session-new-1') && !archivedSessions.has('session-a'), 'batch unarchive restored sessions');
  j = cliOk(await runCli(['group', 'unarchive-sessions', 'g1', '--preview']), 'batch unarchive nothing left');
  eq(j.targets, []); eq(j.plannedChanges, 0);

  j = cliOk(await runCli(['session', 'move', 'session-b', '--to', 'g2', '--position', 'last']), 'move running session into g2');
  eq(j.revision, 13);
  eq(activities.get('session-b').length, 1, 'session-b still has activity');
  j = cliOk(await runCli(['group', 'archive-sessions', 'g2', '--preview']), 'active archive preview');
  eq(j.targets.map((t) => t.sessionId), ['session-c', 'session-b']);
  eq(j.active.map((a) => a.sessionId), ['session-b']);
  rpcOut = await postRpc('lifecycle', { method: 'group.batchArchive', payload: { workspace: wsId, group: 'g2', apply: true } });
  eq(rpcOut.result.ok, false); eq(rpcOut.result.error.code, 'session-tree/session_active');
  eq(rpcOut.result.error.details.sessions.map((a) => a.sessionId), ['session-b']);
  let activeFail = cliFail(await runCli(['group', 'archive-sessions', 'g2']), 'session_active', 'archive active without stop-activity');
  eq(activeFail.error.details.sessions.map((a) => a.sessionId), ['session-b']);
  ok(!archivedSessions.has('session-c'), 'refused active batch archives nothing');
  j = cliOk(await runCli(['group', 'archive-sessions', 'g2', '--stop-activity']), 'archive active with stop-activity');
  eq(j.applied, true); eq(j.done.length, 2); eq(j.stopActivity, true);
  ok(archiveCalls.some((call) => call.sessionId === 'session-b' && call.stopActivity === true), 'Host forwarded stopActivity');
  ok(archivedSessions.has('session-b'), 'running session archived after stop');
  j = cliOk(await runCli(['session', 'unarchive', 'session-b']), 'session unarchive');
  eq(j.changed, true); eq(j.archived, false);
  j = cliOk(await runCli(['session', 'unarchive', 'session-b']), 'unarchive already-active no-op');
  eq(j.changed, false);
  cliFail(await runCli(['session', 'archive', 'session-zzz']), 'session_not_in_workspace', 'archive unknown session');
  cliFail(await runCli(['group', 'rename-sessions', 'g1', '--mode', 'sequence', '--digits', '9']), 'invalid_argument', 'sequence digits out of range');

  // ---- workspace attach repair for orphaned session-tree assignments ----
  const detachFromWorkspace = (sid) => { const i = workspaces[0].sessionIds.indexOf(sid); if (i >= 0) workspaces[0].sessionIds.splice(i, 1); };
  j = cliOk(await runCli(['session', 'create', '--group', 'g3']), 'create orphan candidate');
  eq(j.sessionId, 'session-new-2');
  eq(j.revision, 14);
  detachFromWorkspace('session-new-2');
  ok(!workspaces[0].sessionIds.includes('session-new-2'), 'detached fixture is orphaned');
  let callsBefore = attachCalls.length;
  cliFail(await runCli(['session', 'move', 'session-new-2', '--to', '不存在']), 'group_not_found', 'orphan invalid group preflight');
  cliFail(await runCli(['session', 'move', 'session-new-2', '--to', 'g1', '--position', 'before:session-b']), 'anchor_not_in_group', 'orphan invalid anchor preflight');
  eq(attachCalls.length, callsBefore, 'failed preflight never attaches');
  eq((await __test__.loadStored()).state.revision, 14);
  attachAvailable = false;
  cliFail(await runCli(['session', 'move', 'session-new-2', '--to', 'g2']), 'workspace_attach_unavailable', 'attach API absent');
  eq(attachCalls.length, callsBefore, 'missing API is not called');
  eq(workspaces[0].sessionIds.includes('session-new-2'), false);
  attachAvailable = true;
  attachVisible = false;
  cliFail(await runCli(['session', 'move', 'session-new-2', '--to', 'g2']), 'workspace_attach_failed', 'attach did not appear in workspace');
  eq(attachCalls.length, callsBefore + 1, 'attach attempted once');
  eq(workspaces[0].sessionIds.includes('session-new-2'), false);
  eq((await __test__.loadStored()).state.revision, 14, 'failed attach does not mutate tree');
  attachVisible = true;
  j = cliOk(await runCli(['session', 'move', 'session-new-2', '--to', 'g2', '--position', 'first']), 'orphan move repairs membership');
  eq(j.workspaceAttached, true); eq(j.sessionId, 'session-new-2'); eq(j.group.id, 'g2'); eq(j.changed, true); eq(j.revision, 15);
  ok(workspaces[0].sessionIds.includes('session-new-2'), 'orphan session now accounted');
  eq(j.order, ['session-new-2', 'session-c', 'session-b']);
  eq(attachCalls.length, callsBefore + 2);
  j = cliOk(await runCli(['group', 'show', 'g2']), 'repaired orphan visible immediately');
  eq(j.sessions.map((item) => item.sessionId), ['session-new-2', 'session-c', 'session-b']);

  detachFromWorkspace('session-new-2');
  callsBefore = attachCalls.length;
  j = cliOk(await runCli(['session', 'rename', 'session-new-2', '--title', '孤儿改名']), 'orphan rename repairs membership');
  eq(j.workspaceAttached, true); eq(j.title, '孤儿改名'); eq(j.changed, true);
  ok(workspaces[0].sessionIds.includes('session-new-2'));
  eq(attachCalls.length, callsBefore + 1);
  detachFromWorkspace('session-new-2');
  j = cliOk(await runCli(['session', 'rename', 'session-new-2', '--title', '孤儿改名']), 'orphan rename same title no-op');
  eq(j.changed, false); eq(j.workspaceAttached, undefined);
  eq(workspaces[0].sessionIds.includes('session-new-2'), false, 'no-op rename does not attach');
  detachFromWorkspace('session-new-2');
  callsBefore = attachCalls.length;
  j = cliOk(await runCli(['session', 'archive', 'session-new-2']), 'orphan archive repairs membership');
  eq(j.workspaceAttached, true); eq(j.archived, true); eq(j.changed, true);
  ok(archivedSessions.has('session-new-2'));
  eq(attachCalls.length, callsBefore + 1);
  detachFromWorkspace('session-new-2');
  j = cliOk(await runCli(['session', 'archive', 'session-new-2']), 'orphan already archived no-op');
  eq(j.changed, false); eq(j.workspaceAttached, undefined);
  eq(archiveCalls.filter((call) => call.sessionId === 'session-new-2').length, 1, 'no-op archive does not call registry');
  eq(workspaces[0].sessionIds.includes('session-new-2'), false);
  detachFromWorkspace('session-new-2');
  callsBefore = attachCalls.length;
  j = cliOk(await runCli(['session', 'unarchive', 'session-new-2']), 'orphan unarchive repairs membership');
  eq(j.workspaceAttached, true); eq(j.archived, false); eq(j.changed, true);
  ok(!archivedSessions.has('session-new-2'));
  eq(attachCalls.length, callsBefore + 1);
  detachFromWorkspace('session-new-2');
  j = cliOk(await runCli(['session', 'unarchive', 'session-new-2']), 'orphan unarchive no-op');
  eq(j.changed, false); eq(j.workspaceAttached, undefined);
  eq(workspaces[0].sessionIds.includes('session-new-2'), false);
  cliFail(await runCli(['session', 'unarchive', 'session-zzz']), 'session_not_in_workspace', 'unarchive unknown session');
  detachFromWorkspace('session-new-2');
  callsBefore = attachCalls.length;
  j = cliOk(await runCli(['session', 'remove', 'session-new-2']), 'orphan remove repairs membership before ungrouping');
  eq(j.workspaceAttached, true); eq(j.removed, true); eq(j.changed, true);
  ok(workspaces[0].sessionIds.includes('session-new-2'));
  eq(attachCalls.length, callsBefore + 1);
  detachFromWorkspace('session-new-2');
  j = cliOk(await runCli(['session', 'remove', 'session-new-2']), 'orphan ungrouped remove no-op');
  eq(j.changed, false); eq(j.workspaceAttached, undefined);
  eq(workspaces[0].sessionIds.includes('session-new-2'), false);

  // A session owned by another workspace is never stolen or reclassified.
  workspaces.push({ id: 'ws-other', title: '其它工作区', defaultEnvironmentId: 'env2', sessionIds: ['session-owned'] });
  sessionItems.push({ sessionId: 'session-owned', title: '别人的会话', updatedAt: 9000, running: false, projections: { values: { title: '别人的会话' } } });
  const revBeforeOwner = (await __test__.loadStored()).state.revision;
  callsBefore = attachCalls.length;
  const ownerFail = cliFail(await runCli(['session', 'move', 'session-owned', '--to', 'g3']), 'session_in_other_workspace', 'owned by another workspace');
  eq(ownerFail.error.details.ownerId, 'ws-other');
  eq(ownerFail.error.details.owner.title, '其它工作区');
  eq(attachCalls.length, callsBefore + 1);
  eq(workspaces[0].sessionIds.includes('session-owned'), false, 'owner not stolen');
  eq((await __test__.loadStored()).state.revision, revBeforeOwner, 'owner refusal leaves tree unchanged');

  // UI commands preflight, attach, then commit.
  j = cliOk(await runCli(['session', 'create', '--group', 'g3']), 'create orphan for UI assign');
  eq(j.sessionId, 'session-new-3');
  detachFromWorkspace('session-new-3');
  callsBefore = attachCalls.length;
  rpcOut = await postRpc('command', { command: 'session.assign', args: { workspaceId: wsId, sessionId: 'session-new-3', groupId: 'missing' } });
  eq(rpcOut.result.ok, false); eq(rpcOut.result.error.code, 'session-tree/group_not_found');
  eq(attachCalls.length, callsBefore, 'invalid UI assign preflight does not attach');
  eq(workspaces[0].sessionIds.includes('session-new-3'), false);
  rpcOut = await postRpc('command', { command: 'session.assign', args: { workspaceId: wsId, sessionId: 'session-new-3', groupId: 'g3' } });
  eq(rpcOut.result.ok, true); eq(rpcOut.result.value.workspaceAttached, true);
  ok(workspaces[0].sessionIds.includes('session-new-3'));
  eq(attachCalls.length, callsBefore + 1);
  detachFromWorkspace('session-new-3');
  callsBefore = attachCalls.length;
  rpcOut = await postRpc('command', { command: 'session.order', args: { workspaceId: wsId, sessionId: 'session-new-3', groupId: 'g3', position: 'first' } });
  eq(rpcOut.result.ok, true); eq(rpcOut.result.value.workspaceAttached, true);
  ok(workspaces[0].sessionIds.includes('session-new-3'));
  eq(attachCalls.length, callsBefore + 1);

  j = cliOk(await runCli(['session', 'create', '--group', 'g3']), 'create orphan for UI group.create');
  eq(j.sessionId, 'session-new-4');
  detachFromWorkspace('session-new-4');
  callsBefore = attachCalls.length;
  rpcOut = await postRpc('command', { command: 'group.create', args: { workspaceId: wsId, name: 'UI新组', parentId: null, assignSessionId: 'session-new-4' } });
  eq(rpcOut.result.ok, true); eq(rpcOut.result.value.workspaceAttached, true);
  ok(workspaces[0].sessionIds.includes('session-new-4'));
  stored = JSON.parse(await readFile(join(home, 'storages', 'dsh-session-tree', 'state.json'), 'utf8'));
  const uiGroup = stored.state.workspaces[wsId].groups.find((g) => g.name === 'UI新组');
  ok(uiGroup, 'UI group.create created group');
  eq(stored.state.workspaces[wsId].assignments['session-new-4'], uiGroup.id);
  eq(attachCalls.length, callsBefore + 1);

  // Batch previews never attach or classify orphaned sessions.
  j = cliOk(await runCli(['session', 'create', '--group', 'g3']), 'create orphan for batch boundary');
  eq(j.sessionId, 'session-new-5');
  detachFromWorkspace('session-new-5');
  callsBefore = attachCalls.length;
  j = cliOk(await runCli(['group', 'rename-sessions', 'g3', '--prefix', 'B-', '--preview']), 'orphan excluded from batch preview');
  eq(j.rows.some((row) => row.sessionId === 'session-new-5'), false);
  eq(attachCalls.length, callsBefore);
  eq(workspaces[0].sessionIds.includes('session-new-5'), false);

  // ---- Host not running: CLI times out non-zero and cleans the request ----
  const offlineHome = join(tempRoot, 'offline-home');
  const offline = await runCli(['group', 'list'], { home: offlineHome });
  ok(offline.code !== 0, 'CLI without Host exits non-zero');
  eq(offline.json.error.code, 'timeout');
  const offlineInbox = join(offlineHome, 'storages', 'dsh-session-tree', 'inbox');
  const leftovers = await readdir(offlineInbox).catch(() => []);
  eq(leftovers.filter((n) => n.endsWith('.json')), [], 'timed-out CLI removed its inbox request');
  ok(String(offline.json.error.message).includes('UNKNOWN'), 'timeout explains result is unknown');

  // ---- duplicate request id is answered from the cache, not re-executed ----
  const directHome = join(tempRoot, 'direct-home');
  process.env.DSH_HOME = directHome;
  await __test__.saveStored(initialState);
  const directProcessor = __test__.makeCliProcessor(ctx);
  const inbox = __test__.inboxDir();
  const outbox = __test__.outboxDir();
  await mkdir(inbox, { recursive: true }); await mkdir(outbox, { recursive: true });
  const reqId = 'dedup-request-001';
  const envelope = { type: 'session-tree-cli-request', requestId: reqId, method: 'session.move', payload: { sessionId: 'session-d', group: 'g1', position: 'last' }, cwd: workspaceDir, createdAt: Date.now() };
  await writeFile(join(inbox, reqId + '.json'), JSON.stringify(envelope));
  await directProcessor();
  const firstResponse = JSON.parse(await readFile(join(outbox, reqId + '.json'), 'utf8'));
  eq(firstResponse.result.ok, true); eq(firstResponse.result.revision, 5); eq(firstResponse.result.order, ['session-a', 'session-d']);
  await writeFile(join(inbox, reqId + '.json'), JSON.stringify(envelope));
  await directProcessor();
  const secondResponse = JSON.parse(await readFile(join(outbox, reqId + '.json'), 'utf8'));
  eq(secondResponse.result.revision, 5, 'duplicate request id does not execute twice');
  const afterDedup = await __test__.loadStored();
  eq(afterDedup.state.revision, 5, 'state revision unchanged by duplicate request');
  eq(await readdir(inbox).then((names) => names.filter((n) => n.endsWith('.json'))), [], 'requests consumed');

  const badEnvelope = { type: 'wrong-type', requestId: 'bad-request-002', method: 'session.move', payload: {}, cwd: workspaceDir };
  await writeFile(join(inbox, 'bad-request-002.json'), JSON.stringify(badEnvelope));
  await directProcessor();
  const badResponse = JSON.parse(await readFile(join(outbox, 'bad-request-002.json'), 'utf8'));
  eq(badResponse.result.ok, false); eq(badResponse.result.error.code, 'invalid_request');
  eq(await __test__.loadStored().then((x) => x.state.revision), 5, 'malformed request never mutates state');

  console.log('PASS session_tree_host_cli_test (' + checks + ' checks)');
} finally {
  for (const entry of effects) { try { entry.dispose(); } catch {} }
  await rm(tempRoot, { recursive: true, force: true }).catch(() => {});
}
