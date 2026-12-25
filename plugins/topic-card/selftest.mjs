// Self-test for dsh-topic-card Host behavior without DSH or a browser.
import assert from 'node:assert/strict';
import { apply, normalizeOptions } from './index.js';

let checks = 0;
function ok(value, message) { assert.ok(value, message); checks += 1; }
function eq(a, b, message) { assert.deepEqual(a, b, message); checks += 1; }

function makeCtx() {
  const tools = [];
  const routes = new Map();
  const cleanups = [];
  return {
    tools, routes, cleanups,
    effect(fn) { const d = fn(); if (typeof d === 'function') cleanups.push(d); return d; },
    toolsRegister: null,
    slots: null,
    connection: {
      fetch: {
        register(route) { routes.set(route.path, route); return () => routes.delete(route.path); },
      },
    },
    get toolDefs() { return tools; },
    install: null,
    locale: null,
  };
}
function contextWithTool() {
  const c = makeCtx();
  c.tools = {
    register(def) { c.toolDefs.push(def); return () => { const i = c.toolDefs.indexOf(def); if (i >= 0) c.toolDefs.splice(i, 1); }; },
  };
  return c;
}

// normalizeOptions: recommended defaults and duplicate labels
const normalized = normalizeOptions([{ label: 'A' }, { label: 'B', recommended: true }, { label: 'C', recommended: true, description: ' third ' }]);
eq(normalized.map((o) => [o.label, o.recommended]), [['A', false], ['B', true], ['C', false]], 'only first recommended kept');
eq(normalized[2].description, 'third', 'description trimmed');
const firstRecommended = normalizeOptions([{ label: 'X' }, { label: 'Y' }]);
eq(firstRecommended.map((o) => o.recommended), [true, false], 'first option recommended when none marked');
assert.throws(() => normalizeOptions([]), /at least one option/); checks += 1;
assert.throws(() => normalizeOptions([{ label: 'X' }, { label: 'X' }]), /duplicate/); checks += 1;
assert.throws(() => normalizeOptions([{ label: '   ' }]), /non-empty label/); checks += 1;

async function main() {
  // answer flow
  const ctx = contextWithTool();
  apply(ctx, {});
  eq(ctx.toolDefs.length, 1, 'one tool registered');
  eq(ctx.toolDefs[0].name, 'topic_card', 'tool name');
  ok(ctx.toolDefs[0].description.includes('group_talk_relay') && ctx.toolDefs[0].description.includes('sec'), 'tool description guides relay');
  ok(ctx.routes.has('/api/topic-card/pending') && ctx.routes.has('/api/topic-card/respond'), 'both routes registered');
  const pendingRoute = ctx.routes.get('/api/topic-card/pending');
  const respondRoute = ctx.routes.get('/api/topic-card/respond');
  const ac = new AbortController();
  const pendingPromise = ctx.toolDefs[0].execute({
    proposer: 'eve',
    matter: '是否调整明日观察仓？',
    background: '第一行背景\n第二行影响。',
    options: [{ label: '调整', recommended: true, description: '按计划执行' }, { label: '维持' }],
  }, { signal: ac.signal });
  const list = await (await pendingRoute.fetch(new Request('http://local/api/topic-card/pending'))).json();
  ok(list.ok === true && list.cards.length === 1, 'pending route returns one card');
  const card = list.cards[0];
  eq(card.proposer, 'eve', 'card proposer');
  eq(card.matter, '是否调整明日观察仓？', 'card matter');
  eq(card.background, '第一行背景\n第二行影响。', 'card background');
  eq(card.options.map((o) => [o.label, o.recommended]), [['调整', true], ['维持', false]], 'card option recommendation');
  eq(card.timeoutSeconds, 600, 'default ten-minute timeout');
  ok(card.deadlineAt - card.createdAt === 600000, 'deadline is 10 minutes after creation');
  const getResponse = await pendingRoute.fetch(new Request('http://local/api/topic-card/pending'));
  eq(getResponse.headers.get('cache-control'), 'no-store', 'pending response not cached');

  const invalid = await respondRoute.fetch(new Request('http://local/api/topic-card/respond', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: card.id, selected: '不存在' }) }));
  eq(invalid.status, 400, 'invalid option rejected');
  const answerRequest = new Request('http://local/api/topic-card/respond', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: card.id, selected: '维持', custom: '等确认' }) });
  const answeredResponse = await respondRoute.fetch(answerRequest);
  eq(answeredResponse.status, 200, 'answer accepted');
  const result = await pendingPromise;
  eq(result.status, 'answered', 'tool returns answered');
  eq(result.selected, '维持', 'selected option returned');
  eq(result.custom, '等确认', 'custom note returned');
  eq(result.timeoutSeconds, 600, 'result timeout seconds');
  ok(result.waitedSeconds >= 0 && result.waitedSeconds <= 2, 'wait time recorded');
  const after = await (await pendingRoute.fetch(new Request('http://local/api/topic-card/pending'))).json();
  eq(after.cards.length, 0, 'answered card removed');
  const duplicate = await respondRoute.fetch(new Request('http://local/api/topic-card/respond', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: card.id, selected: '维持' }) }));
  eq(duplicate.status, 409, 'second answer rejected');

  // timeout flow
  const tctx = contextWithTool();
  apply(tctx, { timeoutSeconds: 0.04 });
  const started = Date.now();
  const timeoutResult = await tctx.toolDefs[0].execute({ proposer: 'vis', matter: '超时测试', background: '背景', options: [{ label: '同意' }, { label: '拒绝' }] }, {});
  ok(Date.now() - started >= 30, 'tool actually waited for timeout');
  eq(timeoutResult.status, 'timeout', 'tool returns timeout');
  ok(timeoutResult.instruction.includes('sec') && timeoutResult.instruction.includes('group_talk_relay'), 'timeout tells caller to ask sec');
  ok(timeoutResult.instruction.includes('超时不等于同意'), 'timeout is not approval');
  const tlist = await (await tctx.routes.get('/api/topic-card/pending').fetch(new Request('http://local/x'))).json();
  eq(tlist.cards.length, 0, 'timed-out card removed');

  // abort flow
  const actx = contextWithTool();
  apply(actx, {});
  const abort = new AbortController();
  const pendingAbort = actx.toolDefs[0].execute({ proposer: 'rev', matter: '中止', background: '理由', options: [{ label: '是' }] }, { signal: abort.signal });
  abort.abort();
  await assert.rejects(pendingAbort, /aborted before the user answered/);
  checks += 1;
  const alist = await (await actx.routes.get('/api/topic-card/pending').fetch(new Request('http://local/x'))).json();
  eq(alist.cards.length, 0, 'aborted card removed');
  // input validation
  await assert.rejects(Promise.resolve().then(() => actx.toolDefs[0].execute({ proposer: '', matter: 'm', background: 'b', options: [{ label: 'A' }] }, {})), /non-empty proposer/); checks += 1;
  await assert.rejects(Promise.resolve().then(() => actx.toolDefs[0].execute({ proposer: 'p', matter: 'm', background: 'b', options: [] }, {})), /at least one option/); checks += 1;
  console.log('PASS topic_card_selftest: ' + checks + ' checks');
}
main().catch((error) => { console.error(error); process.exit(1); });
