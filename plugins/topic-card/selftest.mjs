// Self-test for dsh-topic-card Host behavior without DSH or a browser.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apply, normalizeAttachments, normalizeOptions } from './index.js';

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
  ok(ctx.routes.has('/api/topic-card/pending') && ctx.routes.has('/api/topic-card/respond') && ctx.routes.has('/api/topic-card/dismiss'), 'all routes registered');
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

  // GET respond, dismiss, malformed bodies
  const gctx = contextWithTool();
  apply(gctx, {});
  const gpending = gctx.toolDefs[0].execute({
    proposer: 'ind', matter: 'GET 提交', background: '背景', options: [{ label: '同意' }, { label: '拒绝' }],
  }, {});
  const gcard = (await (await gctx.routes.get('/api/topic-card/pending').fetch(new Request('http://local/x'))).json()).cards[0];
  const getQuery = '?id=' + encodeURIComponent(gcard.id) + '&selected=' + encodeURIComponent('同意') + '&custom=' + encodeURIComponent('查询 提交');
  const gget = await gctx.routes.get('/api/topic-card/respond').fetch(new Request('http://local/api/topic-card/respond' + getQuery));
  eq(gget.status, 200, 'GET answer accepted');
  const gres = await gpending;
  eq(gres.status, 'answered', 'GET answer resolves tool');
  eq(gres.selected, '同意', 'GET selected returned');
  eq(gres.custom, '查询 提交', 'GET custom returned');
  const gdup = await gctx.routes.get('/api/topic-card/respond').fetch(new Request('http://local/api/topic-card/respond' + getQuery));
  eq(gdup.status, 409, 'GET duplicate answer rejected');

  const dctx = contextWithTool();
  apply(dctx, {});
  const dpending = dctx.toolDefs[0].execute({ proposer: 'vis', matter: '关闭测试', background: '背景', options: [{ label: 'A' }] }, {});
  const dcard = (await (await dctx.routes.get('/api/topic-card/pending').fetch(new Request('http://local/x'))).json()).cards[0];
  const dismissResponse = await dctx.routes.get('/api/topic-card/dismiss').fetch(new Request('http://local/api/topic-card/dismiss', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: dcard.id }),
  }));
  eq(dismissResponse.status, 200, 'dismiss accepted');
  const dres = await dpending;
  eq(dres.status, 'dismissed', 'tool returns dismissed');
  ok(dres.instruction.includes('sec'), 'dismiss instruction guides follow-up');
  const dlist = await (await dctx.routes.get('/api/topic-card/pending').fetch(new Request('http://local/x'))).json();
  eq(dlist.cards.length, 0, 'dismissed card removed');
  const ddismiss = await dctx.routes.get('/api/topic-card/dismiss').fetch(new Request('http://local/api/topic-card/dismiss?id=' + encodeURIComponent(dcard.id)));
  eq(ddismiss.status, 409, 'second dismiss rejected');

  const mctx = contextWithTool();
  apply(mctx, { timeoutSeconds: 0.05 });
  const mpending = mctx.toolDefs[0].execute({ proposer: 'p', matter: 'malformed', background: 'b', options: [{ label: 'A' }] }, {});
  const mrespond = mctx.routes.get('/api/topic-card/respond');
  const missing = await mrespond.fetch(new Request('http://local/api/topic-card/respond', { method: 'POST', headers: { 'content-type': 'application/json' } }));
  eq(missing.status, 400, 'missing body rejected');
  eq((await missing.json()).error, 'missing-body', 'missing body code');
  const badjson = await mrespond.fetch(new Request('http://local/api/topic-card/respond', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{not-json' }));
  eq(badjson.status, 400, 'malformed JSON rejected');
  eq((await badjson.json()).error, 'invalid-json', 'malformed JSON code');
  eq((await mpending).status, 'timeout', 'malformed card expires by timeout');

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
  // attachments: validation, pending metadata, serving, settle retention
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'topic-card-selftest-'));
  try {
    const noteFile = path.join(tmp, '说明.md');
    const pngFile = path.join(tmp, '图.png');
    const otherFile = path.join(tmp, 'data.bin');
    writeFileSync(noteFile, '# 说明\n第一行\n');
    writeFileSync(pngFile, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));
    writeFileSync(otherFile, Buffer.from([0x00, 0x01, 0x02]));
    eq(normalizeAttachments(undefined).length, 0, 'no attachments by default');
    const normalizedAttachments = normalizeAttachments([{ path: noteFile, note: ' 先看这段 ' }, pngFile, { path: noteFile }]);
    eq(normalizedAttachments.length, 2, 'duplicate attachment path dropped');
    eq(normalizedAttachments[0].name, '说明.md', 'attachment name defaults to basename');
    eq(normalizedAttachments[0].note, '先看这段', 'attachment note trimmed');
    eq(normalizedAttachments[0].kind, 'text', 'markdown attachment kind');
    eq(normalizedAttachments[0].mime, 'text/markdown; charset=utf-8', 'markdown attachment mime');
    eq(normalizedAttachments[1].kind, 'image', 'png attachment kind');
    eq(normalizedAttachments[1].mime, 'image/png', 'png attachment mime');
    assert.throws(() => normalizeAttachments([path.join(tmp, 'missing.txt')]), /attachment not found/); checks += 1;
    assert.throws(() => normalizeAttachments([{ path: tmp }]), /not a regular file/); checks += 1;
    assert.throws(() => normalizeAttachments(Array.from({ length: 13 }, (_, i) => ({ path: path.join(tmp, 'x' + i) }))), /at most 12 attachments/); checks += 1;

    const attctx = contextWithTool();
    apply(attctx, {});
    const ahandle = attctx.toolDefs[0].execute({
      proposer: 'sec', matter: '带附件的卡', background: '背景',
      options: [{ label: '同意' }, { label: '拒绝' }],
      attachments: [{ path: noteFile, note: '先看这段' }, { path: pngFile, name: '截图.png' }, { path: otherFile }],
    }, {});
    const acard = (await (await attctx.routes.get('/api/topic-card/pending').fetch(new Request('http://local/x'))).json()).cards[0];
    eq(acard.attachments.map((a) => [a.index, a.name, a.kind]), [[0, '说明.md', 'text'], [1, '截图.png', 'image'], [2, 'data.bin', 'other']], 'pending card lists attachments');
    ok(acard.attachments[1].size === 6, 'attachment size recorded');
    eq(acard.attachments[0].note, '先看这段', 'attachment note in pending card');
    eq(acard.attachments[0].path, noteFile, 'attachment path exposed');
    const attachRoute = attctx.routes.get('/api/topic-card/attachment');
    ok(!!attachRoute, 'attachment route registered');
    const textRes = await attachRoute.fetch(new Request('http://local/api/topic-card/attachment?card=' + encodeURIComponent(acard.id) + '&index=0'));
    eq(textRes.status, 200, 'text attachment served');
    eq(textRes.headers.get('content-type'), 'text/markdown; charset=utf-8', 'text attachment content-type');
    eq(await textRes.text(), '# 说明\n第一行\n', 'text attachment body');
    ok(String(textRes.headers.get('content-disposition')).includes("inline; filename*=UTF-8''"), 'attachment served inline with filename');
    eq(textRes.headers.get('cache-control'), 'no-store', 'attachment not cached');
    const pngRes = await attachRoute.fetch(new Request('http://local/api/topic-card/attachment?card=' + encodeURIComponent(acard.id) + '&index=1'));
    eq(pngRes.headers.get('content-type'), 'image/png', 'image attachment content-type');
    eq((await pngRes.arrayBuffer()).byteLength, 6, 'image attachment bytes');
    const binRes = await attachRoute.fetch(new Request('http://local/api/topic-card/attachment?card=' + encodeURIComponent(acard.id) + '&index=2'));
    eq(binRes.headers.get('content-type'), 'application/octet-stream', 'other attachment content-type');
    eq((await attachRoute.fetch(new Request('http://local/api/topic-card/attachment?card=' + encodeURIComponent(acard.id) + '&index=9'))).status, 404, 'invalid attachment index rejected');
    eq((await attachRoute.fetch(new Request('http://local/api/topic-card/attachment?card=nope&index=0'))).status, 404, 'unknown card rejected');
    eq((await attachRoute.fetch(new Request('http://local/api/topic-card/attachment?card=' + encodeURIComponent(acard.id) + '&index=-1'))).status, 404, 'negative index rejected');
    const attRespondRes = await attctx.routes.get('/api/topic-card/respond').fetch(new Request('http://local/api/topic-card/respond', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: acard.id, selected: '同意' }) }));
    eq(attRespondRes.status, 200, 'attachment card answer accepted');
    const ares = await ahandle;
    eq(ares.status, 'answered', 'attachment card answered');
    const keptRes = await attachRoute.fetch(new Request('http://local/api/topic-card/attachment?card=' + encodeURIComponent(acard.id) + '&index=0'));
    eq(keptRes.status, 200, 'settled card attachment still readable briefly');
    ok(attctx.toolDefs[0].parameters.properties.attachments && attctx.toolDefs[0].parameters.properties.attachments.type === 'array', 'tool schema exposes attachments');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  console.log('PASS topic_card_selftest: ' + checks + ' checks');
}
main().catch((error) => { console.error(error); process.exit(1); });
