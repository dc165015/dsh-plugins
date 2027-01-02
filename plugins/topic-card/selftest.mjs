// Self-test for dsh-topic-card Host behavior without DSH or a browser.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apply, buildAskPolicy, deriveProposer, normalizeAskDefault, normalizeAttachments, normalizeOptions } from './index.js';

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
  const noProposerCard = actx.toolDefs[0].execute({ matter: '缺省出题者', background: 'b', options: [{ label: 'A' }] }, { cwd: 'D:\\股票\\股评' });
  const noProposerPending = (await (await actx.routes.get('/api/topic-card/pending').fetch(new Request('http://local/x'))).json()).cards[0];
  eq(noProposerPending.proposer, 'D:\\股票\\股评', 'omitted proposer derived from cwd');
  await actx.routes.get('/api/topic-card/dismiss').fetch(new Request('http://local/api/topic-card/dismiss', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: noProposerPending.id }),
  }));
  eq((await noProposerCard).status, 'dismissed', 'derived-proposer card dismissed');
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
  // askDefault: session-wide policy section, /policy route, proposer fallback
  {
    eq(normalizeAskDefault(undefined), { enabled: true, mode: 'prefer', exceptions: true }, 'askDefault defaults to prefer');
    eq(normalizeAskDefault({ mode: 'nope', enabled: 'yes' }).mode, 'prefer', 'unknown mode falls back to prefer');
    const prefer = buildAskPolicy({ mode: 'prefer' });
    ok(prefer.includes('topic_card') && prefer.includes('ask_user_question') && prefer.includes('10 分钟'), 'prefer policy mentions tool, builtin and timeout');
    ok(prefer.includes('group_talk_relay'), 'prefer policy tells the agent to relay on timeout');
    ok(buildAskPolicy({ mode: 'only' }).includes('不得改用内置'), 'only policy forbids the builtin ask tool');
    ok(buildAskPolicy({ mode: 'prefer', exceptions: false }).includes('不设例外'), 'exceptions off leaves no builtin escape hatch');
    eq(buildAskPolicy({ enabled: false }), '', 'disabled policy is empty');
    eq(deriveProposer({ cwd: 'D:\\股票\\股评' }), 'D:\\股票\\股评', 'proposer falls back to cwd');
    eq(deriveProposer({ agent: { title: ' eve ' } }), 'eve', 'proposer prefers agent title');
    eq(deriveProposer({}), '未命名会话', 'proposer last resort');

    const policyCtx = contextWithTool();
    const sections = [];
    policyCtx.systemPrompt = {
      getSectionOrder: (sectionName) => (sectionName === 'TEAM_POLICY' ? 120 : undefined),
      context(def) { sections.push(def); return () => {}; },
    };
    apply(policyCtx, { askDefault: { mode: 'only' } });
    eq(sections.length, 1, 'policy section registered once');
    eq(sections[0].name, 'topic-card:ask-policy', 'policy section name');
    eq(sections[0].order, 120, 'policy section order follows TEAM_POLICY');
    eq(sections[0].interpolate, false, 'policy text is not interpolated');
    ok(sections[0].text({ agent: {} }).includes('不得改用内置'), 'registered policy text reflects only mode');
    ok(sections[0].text({}).includes('不得改用内置'), 'policy text does not depend on agent');
    ok(sections[0].text().includes('不得改用内置'), 'policy text works with no argument');
    const policyRes = await policyCtx.routes.get('/api/topic-card/policy').fetch(new Request('http://local/api/topic-card/policy'));
    eq(policyRes.status, 200, 'policy route answers 200');
    const policy = await policyRes.json();
    eq([policy.available, policy.mode], [true, 'only'], 'policy route reports availability and mode');
    eq(policy.mount.version, JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version, 'mount version matches package version');
    ok(policy.text.includes('topic_card'), 'policy route carries the policy text');
    const toolDef = policyCtx.toolDefs[0];
    ok(toolDef.description.startsWith('向人类提问的默认通道'), 'tool description leads with the default channel');
    eq(toolDef.parameters.required, ['matter', 'background', 'options'], 'proposer is optional in the schema');
    ok(toolDef.parameters.properties.proposer.description.includes('缺省'), 'proposer schema documents the fallback');

    const offCtx = contextWithTool();
    const offSections = [];
    offCtx.systemPrompt = { context(def) { offSections.push(def); throw new Error('policy must stay unregistered'); }, getSectionOrder: () => 120 };
    apply(offCtx, { askDefault: { enabled: false } });
    eq(offSections.length, 0, 'disabled run skips registration');
    ok(offCtx.routes.has('/api/topic-card/policy'), 'policy route exists even when disabled');
    const offPolicy = await (await offCtx.routes.get('/api/topic-card/policy').fetch(new Request('http://local/api/topic-card/policy'))).json();
    eq(offPolicy.available, false, 'disabled policy reports available false');

    const oldCtx = contextWithTool();
    apply(oldCtx, {});
    eq(oldCtx.toolDefs.length, 1, 'hosts without systemPrompt still register topic_card');
    eq(oldCtx.routes.size, 6, 'hosts without systemPrompt still register all routes');
    ok(oldCtx.routes.get('/api/topic-card/pending') !== undefined, 'hosts without systemPrompt still register card routes');
    const oldPolicy = await (await oldCtx.routes.get('/api/topic-card/policy').fetch(new Request('http://local/api/topic-card/policy'))).json();
    eq([oldPolicy.available, oldPolicy.mount.tool, oldPolicy.mount.prompt], [false, 'registered', 'unavailable:no-system-prompt-service'], 'missing prompt service is non-fatal');

    const failedCtx = contextWithTool();
    failedCtx.systemPrompt = { getSectionOrder: () => 120, context() { throw new Error('prompt busy'); } };
    apply(failedCtx, {});
    eq(failedCtx.toolDefs.length, 1, 'prompt registration failure keeps topic_card');
    const failedPolicy = await (await failedCtx.routes.get('/api/topic-card/policy').fetch(new Request('http://local/api/topic-card/policy'))).json();
    ok(failedPolicy.mount.prompt.startsWith('failed:'), 'prompt registration failure is reported in mount');

    const patch = readFileSync(new URL('./cordis.patch.yml', import.meta.url), 'utf8');
    ok(/askDefault:\s*\n\s+enabled: true/.test(patch), 'default config enables askDefault');
    ok(/mode: prefer/.test(patch) && /exceptions: true/.test(patch), 'default config is prefer with exceptions');
    eq(normalizeAskDefault(JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version), { enabled: true, mode: 'prefer', exceptions: true }, 'normalizer default matches package behavior');

    // history store + route
    const histDir = mkdtempSync(path.join(os.tmpdir(), 'topic-card-hist-'));
    process.env.DSH_TOPIC_CARD_HISTORY = path.join(histDir, 'history.json');
    const histCtx = contextWithTool();
    apply(histCtx, {});
    ok(histCtx.routes.has('/api/topic-card/history'), 'history route registered');
    const histPending = histCtx.routes.get('/api/topic-card/pending');
    const histRespond = histCtx.routes.get('/api/topic-card/respond');
    const histPromise = histCtx.toolDefs[0].execute(
      { proposer: 'sec', matter: '批不批 A', background: '背景 B', options: [{ label: '批' }, { label: '不批' }] },
      { cwd: 'D:\\股票\\股评' },
    );
    let histCard = null;
    for (let i = 0; i < 25 && !histCard; i += 1) {
      const res = await histPending.fetch(new Request('http://local/api/topic-card/pending'));
      const data = await res.json();
      histCard = data.cards && data.cards[0] ? data.cards[0] : null;
      if (!histCard) await new Promise((resolve) => setTimeout(resolve, 10));
    }
    ok(!!histCard, 'history card reached the pending route');
    const before = await (await histCtx.routes.get('/api/topic-card/history').fetch(new Request('http://local/api/topic-card/history'))).json();
    eq([before.ok, before.counts.pending, before.counts.total], [true, 1, 1], 'history counts the pending card');
    eq([before.entries[0].status, before.entries[0].matter], ['pending', '批不批 A'], 'pending entry carries its matter');
    ok(Number.isFinite(before.entries[0].remainingMs), 'pending entry carries remaining time');
    ok(!before.entries[0].background.includes('背景 B'.repeat(50)), 'history trims long background');
    const answerRes = await histRespond.fetch(new Request('http://local/api/topic-card/respond', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: histCard.id, selected: '批' }),
    }));
    eq(answerRes.status, 200, 'respond answers 200 for the history card');
    const histResult = await histPromise;
    eq(histResult.status, 'answered', 'history card settled as answered');
    const after = await (await histCtx.routes.get('/api/topic-card/history').fetch(new Request('http://local/api/topic-card/history?limit=5'))).json();
    eq([after.counts.pending, after.counts.answered], [0, 1], 'history moves the card from pending to answered');
    eq(after.entries[0].selected, '批', 'settled entry records the choice');
    ok(Number.isFinite(after.entries[0].settledAt) && !('remainingMs' in after.entries[0]), 'settled entry drops the countdown');
    const settledOnly = await (await histCtx.routes.get('/api/topic-card/history').fetch(new Request('http://local/api/topic-card/history?status=settled'))).json();
    eq([settledOnly.entries.length, settledOnly.entries[0].status], [1, 'answered'], 'status filter keeps settled entries only');
    const fileCtx = contextWithTool();
    apply(fileCtx, {});
    const reloaded = await (await fileCtx.routes.get('/api/topic-card/history').fetch(new Request('http://local/api/topic-card/history'))).json();
    eq(reloaded.counts.total, 1, 'history survives a fresh apply()');
    rmSync(histDir, { recursive: true, force: true });
    delete process.env.DSH_TOPIC_CARD_HISTORY;
  }
  console.log('PASS topic_card_selftest: ' + checks + ' checks');
}
main().catch((error) => { console.error(error); process.exit(1); });
