// Self-test for dsh-ui-session-groups Host store, routes and leader tools.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apply, createStore } from './index.js';
let checks = 0;
function ok(v, m) { assert.ok(v, m); checks += 1; }
function eq(a, b, m) { assert.deepEqual(a, b, m); checks += 1; }
const file = path.join(os.tmpdir(), 'session-groups-selftest-' + process.pid + '.json');
const listItems = [
  { sessionId: 'sA', title: 'A 会话', origin: 'normal', running: false },
  { sessionId: 'sB', title: 'B 任务', origin: 'normal', running: true },
  { sessionId: 'sC', title: 'C 任务', origin: 'normal', running: false },
  { sessionId: 'sD', title: 'D 会话', origin: 'normal', running: false },
  { sessionId: 'sub1', title: '子代理', origin: 'subagent', running: false },
];
const prompts = [];
const controller = {
  async list(_q, _s) { return { items: listItems } },
  async prompt(req, signal) { prompts.push({ ...req, hasSignal: signal instanceof AbortSignal }); return { delivered: true } },
};
function makeCtx() {
  const tools = [], routes = new Map(), effects = [];
  return {
    toolDefs: tools, routes, effects,
    get(name) { return name === 'sessionController' ? controller : undefined; },
    tools: { register(def) { tools.push(def); return () => { const i = tools.indexOf(def); if (i >= 0) tools.splice(i, 1) } } },
    connection: { fetch: { register(route) { routes.set(route.path, route); return () => routes.delete(route.path) } } },
    effect(fn) { const d = fn(); if (typeof d === 'function') effects.push(d); return d },
  };
}
async function post(ctx, route, body) {
  const res = await ctx.routes.get(route).fetch(new Request('http://local' + route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
}
const ctx = makeCtx();
apply(ctx, { dataFile: file });
eq(ctx.toolDefs.length, 2, 'two leader tools registered');
eq(ctx.toolDefs.map((t) => t.name).sort(), ['session_group_members', 'session_group_send'], 'tool names');
eq(ctx.routes.size, 7, 'seven HTTP routes registered');
const get = async (route) => (await ctx.routes.get(route).fetch(new Request('http://local' + route))).json();
let r = await get('/api/session-groups/sessions');
eq(r.sessions.length, 5, 'session list route returns items');
eq(r.sessions.find((s) => s.sessionId === 'sB').title, 'B 任务', 'session title mapped');
r = await post(ctx, '/api/session-groups/assign', { sessionId: 'sB', leaderSessionId: 'sA', name: 'A 的任务组' });
eq(r.status, 200, 'assign B to A');
ok(r.body.ok && r.body.group.leaderSessionId === 'sA' && r.body.group.name === 'A 的任务组', 'group created with name');
const groupA = r.body.group.id;
r = await post(ctx, '/api/session-groups/assign', { sessionId: 'sC', leaderSessionId: 'sA' });
eq(r.status, 200, 'assign C to A');
eq(r.body.group.id, groupA, 'same leader reuses group');
eq(r.body.group.memberSessionIds, ['sB', 'sC'], 'members accumulate');
const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
eq(saved.version, 1, 'data file version');
eq(saved.groups.length, 1, 'one persisted group');
r = await post(ctx, '/api/session-groups/assign', { sessionId: 'sB', leaderSessionId: 'sA' });
eq(r.status, 200, 'reassign same member idempotent-ish');
eq(r.body.group.memberSessionIds, ['sB', 'sC'], 'no duplicate member');
r = await post(ctx, '/api/session-groups/assign', { sessionId: 'sB', leaderSessionId: 'sC' });
eq(r.status, 409, 'leader-is-member rejected');
eq(r.body.error, 'leader-is-member', 'nested group error code');
r = await post(ctx, '/api/session-groups/assign', { sessionId: 'sA', leaderSessionId: 'sD' });
eq(r.status, 409, 'existing leader cannot become member');
eq(r.body.error, 'session-is-leader', 'session-is-leader error code');
r = await post(ctx, '/api/session-groups/assign', { sessionId: 'sD', leaderSessionId: 'sD' });
eq(r.status, 400, 'same session rejected');
r = await post(ctx, '/api/session-groups/rename', { groupId: groupA, name: ' 盘后任务组 ' });
eq(r.status, 200, 'rename accepted');
eq(r.body.group.name, '盘后任务组', 'name trimmed');
r = await post(ctx, '/api/session-groups/collapse', { groupId: groupA, collapsed: true });
eq(r.status, 200, 'collapse accepted');
eq(r.body.group.collapsed, true, 'collapsed persisted');
r = await post(ctx, '/api/session-groups/remove', { sessionId: 'sC' });
eq(r.status, 200, 'remove member');
eq(r.body.removed, true, 'remove flags removed');
eq(r.body.groupDeleted, false, 'group stays while member remains');
r = await get('/api/session-groups');
eq(r.groups[0].memberSessionIds, ['sB'], 'member removed');
// leader tools
const memberTool = ctx.toolDefs.find((t) => t.name === 'session_group_members');
const sendTool = ctx.toolDefs.find((t) => t.name === 'session_group_send');
await assert.rejects(() => memberTool.execute({}, { agent: { id: 'sB' } }), /不是任何任务组/); checks += 1;
const members = await memberTool.execute({}, { agent: { id: 'sA' } });
eq(members.group.leaderSessionId, 'sA', 'leader sees own group');
eq(members.members, [{ sessionId: 'sB', title: 'B 任务' }], 'members include title');
await assert.rejects(() => sendTool.execute({ sessionId: 'sD', message: 'hi' }, { agent: { id: 'sA' } }), /不在当前任务组/); checks += 1;
const sent = await sendTool.execute({ sessionId: 'sB', message: '请整理今天的巡查结果', mode: 'steer' }, { agent: { id: 'sA' } });
eq(sent.delivered, true, 'send delivered');
eq(sent.mode, 'steer', 'mode passed');
eq(prompts.length, 1, 'sessionController.prompt called once');
eq(prompts[0].sessionId, 'sB', 'prompt targets member');
eq(prompts[0].mode, 'steer', 'prompt mode');
ok(Array.isArray(prompts[0].content) && prompts[0].content[0].text.includes('session_group_send') && prompts[0].content[0].text.includes('请整理今天的巡查结果'), 'sent message content');
ok(prompts[0].hasSignal === true && typeof prompts[0].requestId === 'string', 'prompt requestId/signal');
// persistence reload and dissolve
const ctx2 = makeCtx();
apply(ctx2, { dataFile: file });
r = await (await ctx2.routes.get('/api/session-groups').fetch(new Request('http://local/x'))).json();
eq(r.groups.length, 1, 'store reloads from disk');
eq(r.groups[0].name, '盘后任务组', 'persisted rename');
r = await post(ctx2, '/api/session-groups/dissolve', { groupId: r.groups[0].id });
eq(r.status, 200, 'dissolve succeeds');
r = await post(ctx2, '/api/session-groups/dissolve', { groupId: groupA });
eq(r.status, 404, 'dissolve unknown 404');
r = await post(ctx2, '/api/session-groups/assign', 'bad json');
eq(r.status, 400, 'invalid JSON 400');
r = await (await ctx2.routes.get('/api/session-groups').fetch(new Request('http://local/x'))).json();
eq(r.groups.length, 0, 'group dissolved');
try { fs.unlinkSync(file); } catch {}
console.log('PASS session_groups_selftest: ' + checks + ' checks');
