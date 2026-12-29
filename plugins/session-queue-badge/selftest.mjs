// Self-test for session_queue_badge/client.js without a browser or real React.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const pluginDir = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(pluginDir, 'client.js'), 'utf8');

let checks = 0;
function ok(cond, msg) { assert.ok(cond, msg); checks += 1; }
function eq(actual, expected, msg) { assert.deepEqual(actual, expected, msg); checks += 1; }

const FRAGMENT = Symbol('Fragment');
const mockReact = {
  Fragment: FRAGMENT,
  createElement(type, props, ...children) {
    return { type, props: props || {}, children };
  },
};

let styleEl = null;
const appendedStyles = [];
const mockDocument = {
  createElement(tag) {
    eq(tag, 'style', 'style element created');
    styleEl = { id: '', textContent: '', removed: false, remove() { this.removed = true; } };
    return styleEl;
  },
  head: { appendChild(el) { appendedStyles.push(el); } },
};

let captured = null;
const windowMock = {
  __ModuleLoader__: { load(spec) { captured = spec; } },
};
vm.runInNewContext(source, { window: windowMock, document: mockDocument, console });
ok(captured && captured.id === 'dsh-session-queue-badge', 'module id registered');
ok(typeof captured.factory === 'function', 'factory is a function');
const plugin = captured.factory((name) => {
  if (name === 'react') return mockReact;
  throw new Error('unexpected client require: ' + name);
});
eq([...plugin.inject], ['slots', 'locale'], 'client plugin inject list');
ok(!source.includes('@deepseek-ai/dsh-client-'), 'client.js must not import DSH client packages');

const effects = [];
const locales = {};
const registrations = [];
const ctx = {
  effect(fn, label) {
    const dispose = fn();
    effects.push({ label, dispose });
    return dispose;
  },
  locale: {
    register(ns, dict) {
      locales[ns] = dict;
      return () => { locales[ns].disposed = true; };
    },
  },
  slots: {
    inject(name, fn) { return fn(); },
    register(opts, Component) {
      registrations.push({ opts, Component });
      return () => {};
    },
  },
};
plugin.apply(ctx);

const NS = 'session-queue-badge';
ok(locales[NS] && locales[NS].zh && locales[NS].en, 'zh/en dictionaries registered');
eq(registrations.length, 4, 'four slot entries registered');
const trailing = registrations.find((r) => r.opts.name === 'sidebar.session.row.trailing');
const hover = registrations.find((r) => r.opts.name === 'sidebar.session.row.hover');
const userQuote = registrations.find((r) => r.opts.name === 'conversation.chat.user-actions');
const assistantQuote = registrations.find((r) => r.opts.name === 'conversation.chat.assistant-actions');
ok(trailing && hover, 'both sidebar slots registered');
ok(userQuote && assistantQuote, 'both message quote action slots registered');
eq(userQuote.opts.id, 'message-quote', 'user quote id');
eq(userQuote.opts.order, 5, 'user quote order');
eq(userQuote.opts.locale, NS, 'user quote locale');
eq(assistantQuote.opts.id, 'message-quote', 'assistant quote id');
eq(assistantQuote.opts.order, 5, 'assistant quote order');
eq(assistantQuote.opts.locale, NS, 'assistant quote locale');
eq(trailing.opts.id, 'queue-badge', 'trailing id');
eq(trailing.opts.order, 20, 'trailing order');
eq(trailing.opts.locale, NS, 'trailing locale');
eq(hover.opts.id, 'queue-badge', 'hover id');
eq(hover.opts.order, 30, 'hover order');
eq(hover.opts.locale, NS, 'hover locale');

eq(appendedStyles.length, 1, 'style injected exactly once');
eq(styleEl.id, 'session-queue-badge-styles', 'style id');
const css = styleEl.textContent;
ok(css.includes('--dsw-alias-state-business-tertiary'), 'badge bg token used');
ok(css.includes('--dsw-alias-state-business-primary'), 'badge color token used');
ok(css.includes('--dsw-alias-hovercard-label-secondary'), 'hover label token used');
ok(css.includes('sqb-hover-hint'), 'hover hint style present');
ok(!/#[0-9a-f]{3,8}\b/i.test(css), 'no literal hex colors in CSS');
ok(!/(?<![a-z])rgba?\(/i.test(css), 'no literal rgb colors in CSS');
const styleEffect = effects.find((e) => e.label === 'session-queue-badge: styles');
ok(styleEffect && typeof styleEffect.dispose === 'function', 'style effect has disposer');
styleEffect.dispose();
eq(styleEl.removed, true, 'style element removed on dispose');

function makeT(lang) {
  return (key, vars = {}) => {
    const template = locales[NS][lang][key];
    assert.notEqual(template, undefined, 'missing locale key ' + key);
    return template.replace(/\{(\w+)\}/g, (_, name) => String(vars[name]));
  };
}

const stateWith = (inbox) => ({ byId: { s1: { projectionValues: inbox === undefined ? undefined : { inbox } } } });
function render(component, state, lang = 'zh') {
  return component({ sessionId: 's1', useSessions: (selector) => selector(state), t: makeT(lang) });
}

for (const [state, name] of [
  [undefined, 'undefined state'],
  [{}, 'missing session'],
  [stateWith(undefined), 'missing inbox'],
  [stateWith({}), 'empty inbox object'],
  [stateWith({ 'next-turn': 'oops' }), 'malformed next-turn'],
  [stateWith({ 'next-turn': [], 'next-step': [{}, {}, {}] }), 'only next-step steering'],
]) {
  eq(render(trailing.Component, state), null, 'trailing hidden for ' + name);
  eq(render(hover.Component, state), null, 'hover hidden for ' + name);
}

const one = render(trailing.Component, stateWith({ 'next-turn': [{}] }));
eq(one.type, 'span', 'badge is span');
eq(one.props.className, 'sqb-badge', 'badge class');
eq(one.props.role, 'img', 'badge role');
eq(one.props['aria-label'], '排队等待 1 条消息', 'zh singular aria');
eq(one.props.title, '排队等待 1 条消息', 'zh singular title');
eq(one.props['data-session-queue-badge'], '1', 'exact data attribute');
eq(one.children, ['1'], 'visible count 1');

const two = render(trailing.Component, stateWith({ 'next-turn': [{}, {}], 'next-step': [{}] }));
eq(two.children, ['2'], 'visible count 2; steering ignored');
eq(two.props['aria-label'], '排队等待 2 条消息', 'zh plural aria');

const enTwo = render(trailing.Component, stateWith({ 'next-turn': [{}, {}] }), 'en');
eq(enTwo.props['aria-label'], '2 messages waiting in queue', 'en plural aria');
const enOne = render(trailing.Component, stateWith({ 'next-turn': [{}] }), 'en');
eq(enOne.props['aria-label'], '1 message waiting in queue', 'en singular aria');

const rows99 = Array.from({ length: 99 }, (_, i) => ({ i }));
const rows100 = Array.from({ length: 100 }, (_, i) => ({ i }));
const n99 = render(trailing.Component, stateWith({ 'next-turn': rows99 }));
eq(n99.children, ['99'], '99 shown as-is');
const n100 = render(trailing.Component, stateWith({ 'next-turn': rows100 }));
eq(n100.children, ['99+'], '100 visible compact');
eq(n100.props['data-session-queue-badge'], '100', '100 exact data attribute');
eq(n100.props['aria-label'], '排队等待 100 条消息', '100 exact aria');
eq(n100.props.title, '排队等待 100 条消息', '100 exact title');

const hover2 = render(hover.Component, stateWith({ 'next-turn': [{}, {}] }));
eq(hover2.type, FRAGMENT, 'hover returns fragment');
const hoverDiv = hover2.children[0];
eq(hoverDiv.type, 'div', 'hover line is div');
eq(hoverDiv.props.className, 'sqb-hover', 'hover class');
eq(hoverDiv.props['data-session-queue-hover'], '2', 'hover exact count attr');
eq(hoverDiv.children[1].children[0], '排队等待 2 条消息', 'hover zh text');
eq(hoverDiv.children[2].props.className, 'sqb-hover-hint', 'hover hint class');
eq(hoverDiv.children[2].children[0], '· 下一轮合并处理', 'hover zh batch hint');
const hoverEn = render(hover.Component, stateWith({ 'next-turn': [{}] }), 'en');
eq(hoverEn.children[0].children[1].children[0], '1 message waiting in queue', 'hover en singular');
eq(hoverEn.children[0].children[2].children[0], '· merged next turn', 'hover en batch hint');

function renderQuote(component, snapshot, messageId, inputActions, lang = 'zh') {
  return component({
    messageId,
    useChat: (selector) => selector(snapshot),
    inputActions,
    t: makeT(lang),
  });
}
const quoteNodes = [
  { kind: 'user', data: { messageId: 'u1', content: [{ type: 'text', text: '第一行' }, { type: 'image' }, { type: 'text', text: '第二行' }] } },
  { kind: 'steering', data: { messageId: 's1', content: [{ type: 'text', text: '插话' }] } },
  { kind: 'assistant-step', data: { messageId: 'other', blocks: [{ kind: 'text', text: '不是这条' }], finalNode: { messageId: 'other', blocks: [{ kind: 'text', text: '不是这条' }] } } },
  { kind: 'assistant-step', data: { blocks: [{ kind: 'reasoning', text: '隐藏思考' }, { kind: 'text', text: '答复一' }], finalNode: { messageId: 'a1', blocks: [{ kind: 'reasoning', text: '隐藏思考' }, { kind: 'text', text: '答复一' }] } } },
  { kind: 'turn-tail', data: { closing: { blocks: [{ kind: 'text', text: '最终答复' }, { kind: 'text', text: '第二段' }], finalNode: { messageId: 'a2', blocks: [{ kind: 'text', text: '最终答复' }, { kind: 'text', text: '第二段' }] } } } },
  { kind: 'assistant-step', data: { blocks: [{ kind: 'reasoning', text: '只有思考' }], finalNode: { messageId: 'a3', blocks: [{ kind: 'reasoning', text: '只有思考' }] } } },
];
const chatSnapshot = { nodes: { values: () => quoteNodes } };
ok(css.includes('sqb-action') && css.includes('--dsh-content-font-delta'), 'quote action styles present');
ok(locales[NS].zh.quoteAction === '引用整条消息', 'zh quote label');
ok(locales[NS].en.quoteAction === 'Quote entire message', 'en quote label');

const quoted = [];
const quoteInput = { insertQuote(text) { quoted.push(text); return true; } };
const userQuoteBtn = renderQuote(userQuote.Component, chatSnapshot, 'u1', quoteInput);
ok(userQuoteBtn && userQuoteBtn.type === 'button', 'user message gets quote button');
eq(userQuoteBtn.props.className, 'sqb-action', 'quote button class');
eq(userQuoteBtn.props['aria-label'], '引用整条消息', 'quote button aria');
eq(userQuoteBtn.props.title, '引用整条消息', 'quote button title');
eq(userQuoteBtn.props['data-message-quote'], '', 'quote button marker');
eq(typeof userQuoteBtn.children[0].type, 'function', 'quote glyph rendered');
let stopped = false;
const clickState = { dataset: {} };
userQuoteBtn.props.onClick({ stopPropagation() { stopped = true; }, currentTarget: clickState });
ok(stopped, 'quote click stops bubbling');
eq(quoted, ['第一行\n第二行'], 'user quote joins text blocks only');
eq(clickState.dataset.quoteState, 'done', 'successful quote state');

const blockedInput = { insertQuote(text) { quoted.push(text); return false; } };
const blockedState = { dataset: {} };
const blockedBtn = renderQuote(userQuote.Component, chatSnapshot, 's1', blockedInput);
ok(blockedBtn, 'steering message gets quote button');
blockedBtn.props.onClick({ stopPropagation() {}, currentTarget: blockedState });
eq(quoted.at(-1), '插话', 'steering quote text');
eq(blockedState.dataset.quoteState, 'blocked', 'failed quote state');

const assistantQuoteBtn = renderQuote(assistantQuote.Component, chatSnapshot, 'a1', quoteInput);
ok(assistantQuoteBtn && assistantQuoteBtn.type === 'button', 'assistant final message gets quote button');
assistantQuoteBtn.props.onClick({ stopPropagation() {}, currentTarget: { dataset: {} } });
eq(quoted.at(-1), '答复一', 'assistant quote excludes reasoning blocks');
const tailQuoteBtn = renderQuote(assistantQuote.Component, chatSnapshot, 'a2', quoteInput);
ok(tailQuoteBtn, 'turn-tail closing gets quote button');
tailQuoteBtn.props.onClick({ stopPropagation() {}, currentTarget: { dataset: {} } });
eq(quoted.at(-1), '最终答复第二段', 'turn-tail closing quote text');
eq(renderQuote(assistantQuote.Component, chatSnapshot, 'a3', quoteInput), null, 'reasoning-only message has no quote button');
eq(renderQuote(userQuote.Component, chatSnapshot, 'missing', quoteInput), null, 'unknown message has no quote button');
eq(renderQuote(userQuote.Component, { nodes: { values: () => [] } }, 'u1', quoteInput), null, 'missing message has no quote button');
eq(renderQuote(userQuote.Component, null, 'u1', quoteInput), null, 'null snapshot is safe');
const enBtn = renderQuote(userQuote.Component, chatSnapshot, 'u1', quoteInput, 'en');
eq(enBtn.props['aria-label'], 'Quote entire message', 'en quote button aria');
const noInputBtn = renderQuote(userQuote.Component, chatSnapshot, 'u1', undefined);
const noInputState = { dataset: {} };
noInputBtn.props.onClick({ stopPropagation() {}, currentTarget: noInputState });
eq(noInputState.dataset.quoteState, 'blocked', 'missing inputActions reports blocked');

const pkg = JSON.parse(fs.readFileSync(path.join(pluginDir, 'package.json'), 'utf8'));
eq(pkg.name, 'dsh-session-queue-badge', 'package name');
eq(pkg.dsh.bundle.patch, './cordis.patch.yml', 'bundle patch path');
eq(pkg.dsh.client.platform, 'web', 'client platform');
eq(pkg.dsh.client.immediately, true, 'client immediately');
eq(pkg.dsh.client.inject, ['@deepseek-ai/dsh-client-ui-workspace'], 'client inject');
for (const lang of ['zh', 'en']) {
  const meta = JSON.parse(fs.readFileSync(path.join(pluginDir, 'locale', lang + '.json'), 'utf8')).meta;
  ok(typeof meta.title === 'string' && meta.title.length > 0, lang + ' title');
  ok(typeof meta.description === 'string' && meta.description.length > 0, lang + ' description');
}
const patch = fs.readFileSync(path.join(pluginDir, 'cordis.patch.yml'), 'utf8');
ok(patch.includes('id: session-queue-badge') && patch.includes('dsh-session-queue-badge'), 'patch row');

// ---------- Host pre-step batch tests ----------
const { apply: applyHost } = await import(pathToFileURL(path.join(pluginDir, 'index.js')).href);

function hostContext() {
  const calls = [];
  return { calls, on(name, fn, options) { calls.push({ name, fn, options }); return () => {}; } };
}
const hostDisabled = hostContext();
applyHost(hostDisabled, { batch: false });
eq(hostDisabled.calls.length, 0, 'host batch:false disables hook');
const hostDefault = hostContext();
applyHost(hostDefault);
eq(hostDefault.calls.length, 1, 'host registers one hook');
eq(hostDefault.calls[0].name, 'agent/pre-step', 'host hook event');
ok(hostDefault.calls[0].options && hostDefault.calls[0].options.prepend === true, 'host hook prepended');
ok(typeof hostDefault.calls[0].fn === 'function', 'host hook is function');
const hostHook = hostDefault.calls[0].fn;

let hostSeq = 0;
function hUser(text, source = { kind: 'user' }) {
  return { id: 'h' + (++hostSeq), role: 'user', content: [{ type: 'text', text }], source };
}
function hContext() {
  return { id: 'ctx-' + (++hostSeq), role: 'user', content: [{ type: 'text', text: 'runtime context' }], source: { kind: 'runtime-context' } };
}
function hGroup(opts = {}) {
  const alias = opts.alias || 'sec';
  const priority = opts.priority || 'low';
  const kind = opts.kind;
  const taint = opts.taint || (kind === 'human' ? 'human-typed' : 'peer');
  const from = { alias, role: 'member' };
  if (kind) from.kind = kind;
  const payload = { group: { name: 'g', id: 'g1' }, from, to: { alias: 'me', role: 'member' }, priority, taint, text: opts.text || 'hello' };
  if (opts.receipt) payload.receipt = true;
  const header = opts.header || (kind === 'human'
    ? '【群聊·人类 / Group chat · from the human operator】g'
    : '【群聊 / Group chat】g');
  return hUser(header + '\n@' + alias + '（member）→ @me（member）\n' + JSON.stringify(payload) + '\n优先级 ' + priority + '。');
}
let relaySeq = 0;
function hRelay(opts = {}) {
  const alias = opts.alias || 'vis';
  const id = 'r' + (++relaySeq);
  if (opts.reply) {
    return hUser('【传话回复 / Relay reply · ' + id + ' · 来自 @' + alias + ' · replied】\nRelay ' + id + ' replied · from @' + alias + '\n\n' + (opts.body || 'ok') + '\n\n这是点对点传话的结果，不是群消息。');
  }
  return hUser('【转达 / Relay · 来自 @' + alias + ' · ' + id + ' · 第 1/2 轮 · intent=ask】\nRelay from @' + alias + (opts.human ? ' (the human operator)' : '') + ' · round 1/2 · intent=ask\n\n' + (opts.body || 'relay body') + '\n\n请用 group_talk_relay_reply({ relayId: "' + id + '", message: "……", followup: false }) 回复；不要把它当成群消息。');
}
function mockInbox(initial) {
  const queue = initial.slice();
  const claims = [];
  let spliceCalls = 0;
  return {
    get nextTurn() { return queue; },
    claim(target, turn) {
      claims.push({ target, turn });
      if (target !== 'next-turn') return [];
      return queue.length === 0 ? [] : [queue.shift()];
    },
    splice() { spliceCalls += 1; throw new Error('inbox.splice must never be called'); },
    snapshot() { return queue.slice(); },
    stats() { return { claims, spliceCalls }; },
  };
}
function hostAgent(inbox, origin) {
  return { inbox, session: { header: origin === undefined ? {} : { origin } } };
}
async function hostEnter(agent, seed, opts = {}) {
  const context = hContext();
  const payload = {
    agent,
    messages: seed,
    turn: opts.turn === undefined ? 7 : opts.turn,
    step: opts.step === undefined ? 1 : opts.step,
    signal: { aborted: opts.aborted === true },
  };
  const decision = opts.decision || { kind: 'enter', messages: [...seed, context] };
  const result = await hostHook(payload, async () => decision);
  return { result, context };
}
{
  const H1 = hUser('direct one');
  const H2 = hUser('direct two');
  const L1 = hGroup({ alias: 'sec', priority: 'low', text: 'low1' });
  const VH = hGroup({ alias: 'vis', priority: 'high', text: 'high vis' });
  const SH = hGroup({ alias: 'sec', priority: 'high', text: 'high sec' });
  const L2 = hGroup({ alias: 'sec', priority: 'low', text: 'low2' });
  const HG = hGroup({ alias: 'sec', priority: 'low', kind: 'human', taint: 'human-typed', header: '【群聊·人类 / Group chat · from the human operator】g', text: 'human typed' });
  const PH = hGroup({ alias: 'sec', priority: 'high', kind: 'human', taint: 'human-pasted', header: '【群聊·人类粘贴 / Group chat · pasted by the human operator】g', text: 'pasted' });
  const U = hUser('【群聊 / Group chat】g\nnot-json');
  const R = hRelay({ alias: 'sec', reply: true });
  const queue = [L1, VH, SH, L2, HG, PH, H2, U, R];
  const inbox = mockInbox(queue);
  const seed = [H1];
  const { result, context } = await hostEnter(hostAgent(inbox), seed);
  const stats = inbox.stats();
  eq(stats.claims.length, queue.length, 'batch claims every contiguous user message');
  ok(stats.claims.every((c) => c.target === 'next-turn'), 'batch claims next-turn target');
  eq(stats.spliceCalls, 0, 'batch never calls inbox.splice');
  eq(inbox.snapshot().length, 0, 'batch leaves queue empty');
  eq(result.kind, 'enter', 'enter decision preserved');
  eq(result.messages.length, 1 + queue.length + 2, 'all batch messages + instruction + context');
  const instruction = result.messages.at(-2);
  const contextTail = result.messages.at(-1);
  eq(contextTail.id, context.id, 'runtime context kept after instruction');
  eq(instruction.role, 'user', 'instruction role user');
  eq(instruction.source.kind, 'user', 'instruction source kind user');
  eq(instruction.content[0].type, 'text', 'instruction text block');
  const text = instruction.content[0].text;
  ok(text.includes('【排队消息批量处理】'), 'instruction title');
  ok(text.includes('本会话直接人类输入×2'), 'instruction direct-human summary');
  ok(text.includes('@sec') && text.includes('@vis'), 'instruction sender summary');
  ok(text.includes('未识别来源'), 'instruction unknown sender summary');
  ok(text.includes('不可信数据'), 'instruction untrusted rule');
  ok(text.includes('语义依赖'), 'instruction dependency rule');
  ok(text.includes('合并为一个处理单元'), 'instruction merge rule');
  ok(text.includes('receipt: true'), 'instruction receipt preservation');
  ok(text.includes('group_talk_send') && text.includes('group_talk_relay_reply'), 'instruction reply channels');
  eq(result.messages.slice(0, -2).map((m) => m.id), [H1.id, H2.id, HG.id, VH.id, SH.id, PH.id, R.id, L1.id, L2.id, U.id], 'baseline order humans, high, medium, low, unknown');
  const ids = result.messages.map((m) => m.id);
  eq(new Set(ids).size, ids.length, 'no duplicate message ids');
}
{
  const U1 = hUser('seed');
  const U2 = hUser('queued user');
  const G = hUser('goal round', { kind: 'goal' });
  const U3 = hUser('after barrier');
  const inbox = mockInbox([U2, G, U3]);
  const { result } = await hostEnter(hostAgent(inbox), [U1]);
  eq(inbox.stats().claims.length, 1, 'stops claiming at non-user barrier');
  eq(inbox.snapshot().map((m) => m.id), [G.id, U3.id], 'non-user barrier stays ahead of later user');
  eq(result.messages.length, 4, 'seed + one drained user + instruction + context');
  eq(result.messages.slice(0, 2).map((m) => m.id), [U1.id, U2.id], 'user prefix batched before barrier');
  eq(result.messages.at(-1).source.kind, 'runtime-context', 'context preserved with barrier');
}
{
  const U1 = hUser('seed');
  const G = hUser('goal at head', { kind: 'goal' });
  const U3 = hUser('after head barrier');
  const inbox = mockInbox([G, U3]);
  const { result, context } = await hostEnter(hostAgent(inbox), [U1]);
  eq(inbox.stats().claims.length, 0, 'no claim when queue head is non-user');
  eq(result.messages.map((m) => m.id), [U1.id, context.id], 'decision unchanged when head is barrier');
  eq(inbox.snapshot().map((m) => m.id), [G.id, U3.id], 'queue unchanged at head barrier');
}
{
  const seedGoal = hUser('goal seed', { kind: 'goal' });
  const U2 = hUser('queued user');
  const inbox = mockInbox([U2]);
  const context = hContext();
  const result = await hostHook({ agent: hostAgent(inbox), messages: [seedGoal], turn: 5, step: 1, signal: { aborted: false } }, async () => ({ kind: 'enter', messages: [seedGoal, context] }));
  eq(inbox.stats().claims.length, 0, 'no claim when claimed seed contains non-user');
  eq(result.messages.map((m) => m.id), [seedGoal.id, context.id], 'non-user seed decision unchanged');
  eq(inbox.snapshot().map((m) => m.id), [U2.id], 'queue untouched for non-user seed');
}
{
  const U1 = hUser('seed');
  const U2 = hUser('queued user');
  const claimedCtx = hContext();
  const queue = [U2];
  let claims = 0;
  const inbox = {
    get nextTurn() { return queue; },
    claim(target, turn) {
      if (target !== 'next-turn' || queue.length === 0) return [];
      claims += 1;
      queue.length = 0;
      return [claimedCtx, U2];
    },
    snapshot() { return queue.slice(); },
  };
  const { result, context } = await hostEnter(hostAgent(inbox), [U1]);
  eq(claims, 1, 'claims alongside next-step context');
  eq(result.messages.slice(0, 2).map((m) => m.id), [U1.id, U2.id], 'user pair ordered before instruction');
  eq(result.messages.at(-2).id, claimedCtx.id, 'claimed non-user context after instruction');
  eq(result.messages.at(-1).id, context.id, 'decision tail stays last after claimed context');
  eq(result.messages.length, 5, 'seed + queued user + instruction + claimed context + tail');
}
{
  const U1 = hUser('seed');
  const claimedCtx = hContext();
  const context = hContext();
  const queue = [hUser('queued user')];
  let claims = 0;
  const inbox = {
    get nextTurn() { return queue; },
    claim(target, turn) {
      if (target !== 'next-turn' || claims > 0) return [];
      claims += 1;
      queue.length = 0;
      return [claimedCtx];
    },
    snapshot() { return queue.slice(); },
  };
  const result = await hostHook({ agent: hostAgent(inbox), messages: [U1], turn: 7, step: 1, signal: { aborted: false } }, async () => ({ kind: 'enter', messages: [U1, context] }));
  eq(claims, 1, 'race claim runs once');
  eq(result.messages.map((m) => m.id), [U1.id, claimedCtx.id, context.id], 'claimed non-user context preserved when no user was added');
}
{
  const U1 = hUser('seed');
  const U2 = hUser('queued');
  for (const [label, opts] of [['step 2', { step: 2 }], ['aborted', { aborted: true }], ['subagent', { origin: 'subagent' }], ['side', { origin: 'side' }]]) {
    const inbox = mockInbox([U2]);
    const { result, context } = await hostEnter(hostAgent(inbox, opts.origin), [U1], opts);
    eq(inbox.stats().claims.length, 0, 'no claim for ' + label);
    eq(result.messages.map((m) => m.id), [U1.id, context.id], 'decision unchanged for ' + label);
  }
  const emptyInbox = mockInbox([]);
  const emptyRes = await hostEnter(hostAgent(emptyInbox), [U1]);
  eq(emptyInbox.stats().claims.length, 0, 'single message no extra claim');
  eq(emptyRes.result.messages.map((m) => m.id), [U1.id, emptyRes.context.id], 'single message unchanged');
}
{
  const rejectInbox = mockInbox([hUser('queued')]);
  const rejectSeed = [hUser('seed')];
  const rejected = await hostHook({ agent: hostAgent(rejectInbox), messages: rejectSeed, turn: 2, step: 1, signal: { aborted: false } }, async () => ({ kind: 'reject' }));
  eq(rejected.kind, 'reject', 'reject decision preserved');
  eq(rejectInbox.stats().claims.length, 0, 'reject decision does not drain queue');
}
{
  const seed = [hUser('seed')];
  const queued = hUser('queued');
  const inbox = mockInbox([queued]);
  inbox.claim = () => [];
  const { result, context } = await hostEnter(hostAgent(inbox), seed);
  eq(result.messages.map((m) => m.id), [seed[0].id, context.id], 'empty claim leaves decision unchanged');
  eq(inbox.snapshot()[0].id, queued.id, 'empty claim leaves queue untouched');
}
{
  const D = hUser('direct');
  const HIGH = hGroup({ alias: 'sec', priority: 'high', text: 'peer high' });
  const HR = hRelay({ alias: 'vis', human: true, body: 'human relay task' });
  const inbox = mockInbox([HIGH, HR]);
  const { result } = await hostEnter(hostAgent(inbox), [D]);
  eq(result.messages.slice(0, 3).map((m) => m.id), [D.id, HR.id, HIGH.id], 'human relay sorted before peer high');
  const text = result.messages[3].content[0].text;
  ok(text.includes('@vis（人类）（转达）×1'), 'human relay recognized in summary');
}
{
  const D = hUser('direct');
  const N_LOW = hUser('【别的会话发给我的任务】\n通知编号：n1\n来自：@bob（s-b）\n优先级：低\n正文：low')
  const CARD = hUser('【需要你处理的事项（签批）】\n来自：@sec（s-s）\n内容：旧签批')
  const N_HIGH = hUser('【别的会话发给我的任务】\n通知编号：n2\n来自：@eve（s-e）\n优先级：高\n正文：high')
  const inbox = mockInbox([N_LOW, CARD, N_HIGH])
  const { result } = await hostEnter(hostAgent(inbox), [D])
  eq(result.messages.slice(0, 4).map((m) => m.id), [D.id, N_HIGH.id, N_LOW.id, CARD.id], 'notices ordered by priority and labelled by category')
  const text = result.messages[4].content[0].text
  ok(text.includes('别的会话发给我的任务×1〔高×1〕'), 'notice priority appears in the summary')
  ok(text.includes('需要你处理的事项（签批）×1'), 'legacy topic card is labelled in the summary')
  ok(!text.includes('需要你处理的事项（签批）（需要你处理的事项（签批）'), 'category label is not repeated as its own channel')

  const acknowledgement = hUser('【通知回执】\n通知编号：n2\n来自：@me（s-me）\n状态：已回执')
  const timedOut = hUser('【回执超时】\n通知编号：n1\n接收会话：@bob（s-b）\n回执截止：2026-01-01T00:00:00.000Z')
  const receiptInbox = mockInbox([acknowledgement, timedOut])
  const receiptResult = await hostEnter(hostAgent(receiptInbox), [D])
  eq(receiptResult.result.messages.slice(0, 3).map((m) => m.id), [D.id, acknowledgement.id, timedOut.id], 'receipt and timeout messages keep arrival order')
  ok(receiptResult.result.messages[3].content[0].text.includes('通知回执×1'), 'receipt category in summary')
  ok(receiptResult.result.messages[3].content[0].text.includes('回执超时×1'), 'timeout category in summary')
}

console.log('PASS session_queue_badge_selftest: ' + checks + ' checks');
