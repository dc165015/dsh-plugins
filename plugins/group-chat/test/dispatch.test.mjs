import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DispatchError, DispatchService, parseRoster, isQuiet, isWorkday } from '../lib/dispatch.js'
import { resolveConfig } from '../lib/config.js'
import { buildGlobalTools } from '../lib/index.js'
import { SessionNoticeService } from '../lib/notices.js'

const SEC = 'session-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const DEV = 'session-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
const ME = 'session-cccccccc-cccc-cccc-cccc-cccccccccccc'
const EVE = 'session-dddddddd-dddd-dddd-dddd-dddddddddddd'
const ROSTER = [
  '# 团队人员名单',
  '## 主会话 id（测试）',
  'sec `' + SEC + '`；dev `' + DEV + '`；me `' + ME + '`；eve `' + EVE + '`。',
].join('\n')

const at = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi, 0, 0).getTime()
const emptyBuckets = () => ({ overdue: [], due_soon: [], due_today: [], waiting_ack: [], blocked: [], nodue: [] })

async function makeHarness(t, { config = {}, sweep = {}, listItems = [], runner: customRunner, notices: customNotices } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'group-chat-dispatch-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const rosterFile = join(dir, '人员名单.md')
  await writeFile(rosterFile, ROSTER, 'utf8')
  const stateFile = join(dir, 'dispatch-state.json')
  const calls = []
  const sent = []
  const logs = []
  const clock = { now: at(2026, 12, 30, 10, 0) }
  const runner = async (args) => {
    calls.push([...args])
    if (customRunner) {
      const out = await customRunner(args, { calls, sent })
      if (out !== undefined) return out
    }
    const cmd = args[0]
    if (cmd === 'dispatch-sweep') return { ok: true, buckets: { ...emptyBuckets(), ...(sweep.buckets ?? {}) }, items: sweep.items ?? [] }
    if (cmd === 'dispatch') return { ok: true, dispatch: { id: 'D202612300001', to: args[args.indexOf('--to') + 1], task: args[args.indexOf('--task') + 1], due: '2026-12-31 15:00', due_at: '2026-12-31 15:00', status: 'open', priority: args[args.indexOf('--priority') + 1] } }
    if (cmd === 'dispatch-link') return { ok: true }
    if (cmd === 'dispatch-list') return { ok: true, count: listItems.length, items: listItems }
    if (cmd === 'dispatch-update') return { ok: true, dispatch: { id: args[1], status: 'done', closed_at: '2026-12-30 10:00' } }
    if (cmd === 'dispatch-ack') return { ok: true }
    throw new DispatchError('unexpected_cmd', cmd)
  }
  const notices = customNotices ?? {
    send: async (from, input) => { sent.push({ from, ...input }); return { notice_id: `notice_${sent.length}`, status: 'queued' } },
  }
  const resolved = { ...resolveConfig({ dispatch: { enabled: true, ...config } }).dispatch }
  const service = new DispatchService({
    config: resolved,
    store: { state: { groups: {} } },
    notices,
    now: () => clock.now,
    log: (...parts) => logs.push(parts.map((p) => (p instanceof Error ? p.message : String(p))).join(' ')),
    stateFile,
    rosterFile,
    runner,
  })
  return { service, calls, sent, logs, clock, stateFile, dir }
}

test('dispatch defaults are off and the three global tools are not registered while disabled', () => {
  const resolved = resolveConfig({})
  assert.equal(resolved.dispatch.enabled, false)
  const disabled = buildGlobalTools({ config: resolved, notices: {}, dispatch: undefined })
  assert.deepEqual(disabled.filter((t) => t.name.startsWith('group_talk_dispatch_')), [])
  const enabled = buildGlobalTools({ config: resolveConfig({ dispatch: { enabled: true } }), notices: {}, dispatch: {} })
  const names = enabled.map((t) => t.name)
  for (const name of ['group_talk_dispatch_create', 'group_talk_dispatch_update', 'group_talk_dispatch_list']) assert.ok(names.includes(name), name)
})

test('create is restricted to sec/human, resolves the session before touching the ledger, and delivers one notice', async (t) => {
  const h = await makeHarness(t)
  const denied = await h.service.create({ to: 'me', task: 'x' }, DEV)
  assert.deepEqual(denied, { ok: false, error: 'not-authorised' })
  assert.equal(h.calls.length, 0)
  const unknownCaller = await h.service.create({ to: 'me', task: 'x' }, 'session-ffffffff-ffff-ffff-ffff-ffffffffffff')
  assert.equal(unknownCaller.error, 'not-authorised')
  const missing = await h.service.create({ to: 'ghost', task: 'x' }, SEC)
  assert.equal(missing.error, 'assignee_session_not_found')
  assert.equal(missing.to, 'ghost')
  assert.equal(h.calls.length, 0, 'unknown alias must not create a dispatch')
  const ok = await h.service.create({ to: 'me', task: '写测试', input: '输入', accept: '验收', due: '2026-12-31 15:00', priority: '高' }, SEC)
  assert.equal(ok.ok, true)
  assert.equal(ok.id, 'D202612300001')
  assert.equal(ok.assigneeSession, ME)
  assert.equal(ok.noticeId, 'notice_1')
  assert.deepEqual(h.calls.map((c) => c[0]), ['dispatch', 'dispatch-link'])
  assert.equal(h.calls[0][h.calls[0].indexOf('--priority') + 1], '高')
  const link = h.calls[1]
  assert.equal(link[link.indexOf('--id') + 1], 'D202612300001')
  assert.equal(link[link.indexOf('--session') + 1], ME)
  assert.equal(h.sent.length, 1)
  assert.equal(h.sent[0].to, ME)
  assert.equal(h.sent[0].priority, '高')
  assert.equal(h.sent[0].receipt, true)
  assert.equal(h.sent[0].dispatchId, 'D202612300001')
  assert.equal(h.sent[0].kind, 'dispatch')
  assert.match(h.sent[0].message, /\[派单 D202612300001\]/)
  const human = await h.service.create({ to: 'me', task: 'human 建单' }, 'human')
  assert.equal(human.ok, true)
})

test('create reports notice and link failures instead of staying silent', async (t) => {
  const h = await makeHarness(t, {
    notices: { send: async () => { throw new Error('target not visible') } },
  })
  const r = await h.service.create({ to: 'me', task: 'x' }, SEC)
  assert.equal(r.ok, false)
  assert.equal(r.error, 'notice_failed')
  assert.equal(r.id, 'D202612300001')
  assert.match(r.detail, /target not visible/)
  const h2 = await makeHarness(t, {
    runner: async (args) => { if (args[0] === 'dispatch-link') throw new DispatchError('sec_failed', 'lock timeout') },
  })
  const r2 = await h2.service.create({ to: 'me', task: 'x' }, SEC)
  assert.equal(r2.ok, false)
  assert.equal(r2.error, 'sec_failed')
  assert.match(r2.note, /dispatch-link failed/)
})

test('update authorises assignee/sec/human and passes sec.py validation errors through', async (t) => {
  const item = { id: 'D1', to: 'me', status: 'open', due_at: '2026-12-31 15:00' }
  const h = await makeHarness(t, { listItems: [item] })
  const denied = await h.service.update({ id: 'D1', status: 'done', evidence: 'x' }, DEV)
  assert.deepEqual(denied, { ok: false, error: 'not-authorised' })
  assert.equal(h.calls.filter((c) => c[0] === 'dispatch-update').length, 0)
  const assignee = await h.service.update({ id: 'D1', status: 'done', evidence: 'H999' }, ME)
  assert.equal(assignee.ok, true)
  assert.equal(assignee.status, 'done')
  const bySec = await h.service.update({ id: 'D1', status: 'blocked' }, SEC)
  assert.equal(bySec.ok, true)
  const hErr = await makeHarness(t, {
    listItems: [item],
    runner: async (args) => {
      if (args[0] === 'dispatch-update') {
        if (args.includes('--status') && args[args.indexOf('--status') + 1] === 'done' && !args.includes('--evidence')) throw new DispatchError('evidence_required', '')
        throw new DispatchError('blocked_reason_required', '')
      }
    },
  })
  const noEv = await hErr.service.update({ id: 'D1', status: 'done' }, ME)
  assert.equal(noEv.ok, false)
  assert.equal(noEv.error, 'evidence_required')
  const noReason = await hErr.service.update({ id: 'D1', status: 'blocked' }, ME)
  assert.equal(noReason.error, 'blocked_reason_required')
  const missing = await h.service.update({ id: 'D404', status: 'done' }, SEC)
  assert.deepEqual(missing, { ok: false, error: 'dispatch_not_found', id: 'D404' })
})

test('list returns a compact view and passes only the documented filters', async (t) => {
  const h = await makeHarness(t, { listItems: [{ id: 'D1', to: 'me', status: 'open', task: 't', events: [{ secret: true }], result: 'r' }] })
  const listed = await h.service.list({ to: 'me', overdue: true, limit: 5 })
  assert.equal(listed.ok, true)
  assert.equal(listed.count, 1)
  assert.equal(listed.items[0].id, 'D1')
  assert.equal('events' in listed.items[0], false)
  assert.equal(listed.items[0].priority, null)
  assert.equal(JSON.stringify(listed).includes('undefined'), false)
  const cli = h.calls[0]
  assert.ok(cli.includes('--to') && cli.includes('--overdue') && cli.includes('--limit'))
})

test('due_soon reminds once, dedupes until remindEveryMin elapses, and skips acked/blocked/nodue entries', async (t) => {
  const item = { id: 'D1', to: 'me', status: 'open', due_at: '2026-12-30 10:30', minutes_to_due: 30, task: 't' }
  const h = await makeHarness(t, { config: { digestAt: '23:50' }, sweep: { buckets: { due_soon: ['D1'] }, items: [item] } })
  const first = await h.service.runSweep()
  assert.equal(first.ok, true)
  assert.equal(h.sent.length, 1)
  assert.equal(h.sent[0].priority, '中')
  assert.equal(h.sent[0].receipt, true)
  assert.equal(h.sent[0].kind, 'dispatch-reminder')
  assert.equal(h.sent[0].dispatchId, 'D1')
  assert.match(h.sent[0].message, /到期/)
  await h.service.runSweep()
  assert.equal(h.sent.length, 1, 'second tick is deduped')
  h.clock.now = at(2026, 12, 30, 13, 59)
  await h.service.runSweep()
  assert.equal(h.sent.length, 1, 'still inside remindEveryMin')
  h.clock.now = at(2026, 12, 30, 14, 0)
  await h.service.runSweep()
  assert.equal(h.sent.length, 2, 'remindEveryMin elapsed')

  const blockedItem = { ...item, id: 'DB', status: 'blocked' }
  const nodueItem = { ...item, id: 'DN', due_at: null, minutes_to_due: null }
  const ackedItem = { ...item, id: 'DA', ack_at: '2026-12-30 09:00' }
  const h2 = await makeHarness(t, {
    config: { digestAt: '23:50' },
    sweep: { buckets: { due_soon: ['DA'], overdue: ['DB', 'DN'], blocked: ['DB'], nodue: ['DN'], due_today: [] }, items: [blockedItem, nodueItem, ackedItem] },
  })
  await h2.service.runSweep()
  assert.equal(h2.sent.length, 0)
})

test('overdue nudges at most once per remindEveryMin and escalates to sec once per 24h past escalateAfterMin', async (t) => {
  const item = { id: 'D1', to: 'me', status: 'open', due_at: '2026-12-30 08:30', overdue_min: 90, task: 't' }
  const h = await makeHarness(t, { config: { digestAt: '23:50' }, sweep: { buckets: { overdue: ['D1'] }, items: [item] } })
  const r = await h.service.runSweep()
  assert.equal(r.ok, true)
  const reminder = h.sent.find((s) => s.kind === 'dispatch-reminder')
  const escalation = h.sent.find((s) => s.kind === 'dispatch-escalation')
  assert.ok(reminder && escalation)
  assert.equal(reminder.to, ME)
  assert.equal(reminder.priority, '高')
  assert.equal(reminder.receipt, true)
  assert.equal(escalation.to, SEC)
  assert.equal(escalation.priority, '高')
  assert.equal(escalation.receipt, false)
  assert.match(escalation.message, /D1/)
  await h.service.runSweep()
  assert.equal(h.sent.length, 2, 'same tick deduped')
  h.clock.now = at(2026, 12, 30, 11, 0)
  await h.service.runSweep()
  assert.equal(h.sent.length, 2, 'inside 24h and remindEveryMin')
  h.clock.now = at(2026, 12, 31, 11, 0)
  await h.service.runSweep()
  assert.equal(h.sent.length, 4, 'new nudge + 24h escalation')

  const mild = { ...item, overdue_min: 30 }
  const h2 = await makeHarness(t, { config: { digestAt: '23:50' }, sweep: { buckets: { overdue: ['D1'] }, items: [mild] } })
  await h2.service.runSweep()
  assert.equal(h2.sent.some((s) => s.kind === 'dispatch-escalation'), false)
})

test('quiet hours suppress sends, defer into the digest, and workday digests fire once and skip all-zero days', async (t) => {
  const soon = { id: 'D1', to: 'me', status: 'open', due_at: '2026-12-30 22:50', minutes_to_due: 20, task: 'a' }
  const overdue = { id: 'D2', to: 'dev', status: 'open', due_at: '2026-12-30 20:00', overdue_min: 150, task: 'b' }
  const h = await makeHarness(t, {
    config: { quietHours: '21:00-08:00', digestAt: '08:40' },
    sweep: { buckets: { due_soon: ['D1'], overdue: ['D2'], due_today: ['D1', 'D2'] }, items: [soon, overdue] },
  })
  h.clock.now = at(2026, 12, 30, 22, 30)
  assert.equal(isQuiet(h.clock.now, '21:00-08:00'), true)
  const quiet = await h.service.runSweep()
  assert.equal(quiet.quiet, true)
  assert.equal(h.sent.length, 0)
  const state1 = JSON.parse(await readFile(h.stateFile, 'utf8'))
  assert.deepEqual(Object.keys(state1.quietDeferred).sort(), ['D1', 'D2'])

  h.clock.now = at(2026, 12, 31, 8, 39)
  await h.service.runSweep()
  assert.equal(h.sent.some((s) => s.kind === 'dispatch-digest'), false, 'before digestAt')
  h.clock.now = at(2026, 12, 31, 8, 40)
  await h.service.runSweep()
  const digest = h.sent.find((s) => s.kind === 'dispatch-digest')
  assert.ok(digest)
  assert.equal(digest.to, SEC)
  assert.equal(digest.receipt, false)
  assert.match(digest.message, /今日到期 2/)
  assert.match(digest.message, /逾期 1/)
  assert.match(digest.message, /静默期间顺延：D1, D2/)
  const state2 = JSON.parse(await readFile(h.stateFile, 'utf8'))
  assert.equal(state2.digestDate, '2026-12-31')
  assert.deepEqual(state2.quietDeferred, {})
  const before = h.sent.length
  await h.service.runSweep()
  assert.equal(h.sent.filter((s) => s.kind === 'dispatch-digest').length, 1, 'digest only once per day')
  assert.ok(h.sent.length <= before + 1)

  const hZero = await makeHarness(t, { config: { digestAt: '08:40', quietHours: '21:00-08:00' }, sweep: { buckets: {}, items: [] } })
  hZero.clock.now = at(2026, 12, 31, 8, 40)
  assert.equal(isWorkday(hZero.clock.now), true)
  await hZero.service.runSweep()
  assert.equal(hZero.sent.length, 0)
  const st = JSON.parse(await readFile(hZero.stateFile, 'utf8'))
  assert.equal(st.digestDate, '2026-12-31')

  const hWeekend = await makeHarness(t, { config: { digestAt: '08:40' }, sweep: { buckets: { waiting_ack: ['D1'] }, items: [soon] } })
  hWeekend.clock.now = at(2027, 1, 2, 9, 0)
  assert.equal(isWorkday(hWeekend.clock.now), false)
  await hWeekend.service.runSweep()
  assert.equal(hWeekend.sent.length, 0)
})

test('perPersonMerge merges one assignee into a single notice with up to 10 ids, and splits when disabled', async (t) => {
  const d1 = { id: 'D1', to: 'me', status: 'open', due_at: '2026-12-30 10:30', minutes_to_due: 30 }
  const d2 = { id: 'D2', to: 'me', status: 'open', due_at: '2026-12-30 10:20', minutes_to_due: 20 }
  const h = await makeHarness(t, { config: { digestAt: '23:50', perPersonMerge: true }, sweep: { buckets: { due_soon: ['D1', 'D2'] }, items: [d1, d2] } })
  await h.service.runSweep()
  assert.equal(h.sent.length, 1)
  assert.deepEqual(h.sent[0].dispatchIds, ['D1', 'D2'])
  assert.match(h.sent[0].message, /共 2 条/)
  const h2 = await makeHarness(t, { config: { digestAt: '23:50', perPersonMerge: false }, sweep: { buckets: { due_soon: ['D1', 'D2'] }, items: [d1, d2] } })
  await h2.service.runSweep()
  assert.equal(h2.sent.length, 2)
})

test('acknowledging a dispatch notice calls dispatch-ack, and a failing dispatch-ack never blocks the ack result', async (t) => {
  const state = { notices: {} }
  const store = {
    ready: Promise.resolve(), loadFailure: undefined, state,
    async write(fn) { const draft = structuredClone(this.state); fn(draft); this.state = draft },
  }
  const agents = new Map([[ME, { inbox: { nextTurn: [], nextStep: [], append() {}, prepend() {}, splice() {} }, phase: { kind: 'idle' }, wake() {}, steer() {} }]])
  const sessions = [{ sessionId: ME, title: 'me' }]
  const ctx = {
    agents: { get: (id) => agents.get(id) },
    get: (name) => (name === 'sessionController' ? { async resolveAgent(id) { const agent = agents.get(id); return agent ? { agent } : { error: new Error('missing') } } } : undefined),
  }
  const notices = new SessionNoticeService({ store, ctx, sessions: async () => sessions, now: () => at(2026, 12, 30, 10, 0) })
  const sent = await notices.send(SEC, { to: ME, message: '派单', priority: '中', receipt: true, dispatchId: 'D1', dispatchIds: ['D1'], kind: 'dispatch' })
  assert.equal(store.state.notices[sent.notice_id].dispatchId, 'D1')
  assert.equal(store.state.notices[sent.notice_id].kind, 'dispatch')
  const acked = []
  const tools = buildGlobalTools({
    config: resolveConfig({ dispatch: { enabled: true } }),
    ready: async () => {},
    notices,
    dispatch: { ackNotice: async (id) => { acked.push(id) } },
  })
  const ackTool = tools.find((tool) => tool.name === 'session_notice_ack')
  const result = await ackTool.execute({ noticeId: sent.notice_id }, { agent: { id: ME } })
  assert.equal(result.status, 'acked')
  assert.deepEqual(acked, ['D1'])
  const again = await ackTool.execute({ noticeId: sent.notice_id }, { agent: { id: ME } })
  assert.equal(again.status, 'already-acked')
  assert.equal(again.dispatchId, 'D1')

  const sent2 = await notices.send(SEC, { to: ME, message: '派单2', priority: '中', receipt: true, dispatchId: 'D2', kind: 'dispatch' })
  const failing = buildGlobalTools({
    config: resolveConfig({ dispatch: { enabled: true } }),
    ready: async () => {},
    notices,
    dispatch: { ackNotice: async () => { throw new Error('sec.py down') } },
    log: () => {},
  })
  const ackFail = await failing.find((tool) => tool.name === 'session_notice_ack').execute({ noticeId: sent2.notice_id }, { agent: { id: ME } })
  assert.equal(ackFail.status, 'acked')
})

test('sec.py failures are surfaced and error notices are limited to one per key per day', async (t) => {
  const h = await makeHarness(t, {
    config: { digestAt: '23:50' },
    runner: async (args) => { if (args[0] === 'dispatch-sweep') throw new DispatchError('sec_failed', 'stderr boom') },
  })
  const r1 = await h.service.runSweep()
  assert.equal(r1.ok, false)
  assert.equal(r1.error, 'sec_failed')
  assert.equal(r1.detail, 'stderr boom')
  assert.equal(h.sent.filter((s) => s.kind === 'dispatch-error').length, 1)
  assert.match(h.sent[0].message, /sweep_failed/)
  await h.service.runSweep()
  assert.equal(h.sent.filter((s) => s.kind === 'dispatch-error').length, 1, 'same key/day is deduped')
  assert.ok(h.logs.length >= 2)
  const h2 = await makeHarness(t, {
    config: { digestAt: '23:50' },
    runner: async (args) => { if (args[0] === 'dispatch') throw new DispatchError('bad_status', 'invalid') },
  })
  const created = await h2.service.create({ to: 'me', task: 'x' }, SEC)
  assert.equal(created.ok, false)
  assert.equal(created.error, 'bad_status')
  const h3 = await makeHarness(t, { runner: async (args) => { if (args[0] === 'dispatch-ack') throw new DispatchError('sec_failed', 'down') } })
  const ack = await h3.service.ackNotice('D1')
  assert.equal(ack.ok, false)
  assert.equal(ack.error, 'sec_failed')
  assert.equal(h3.sent.filter((s) => s.kind === 'dispatch-error').length, 1)
})

test('parseRoster reads only the main-session line and ignores secondary sessions', () => {
  const bt = String.fromCharCode(96)
  const text = ['## 主会话 id（测试）', `eve ${bt}${EVE}${bt}（eve.1 = ${bt}session-11111111-1111-1111-1111-111111111111${bt}）；sec ${bt}${SEC}${bt}；dev ${bt}${DEV}${bt}。`].join('\n')
  const parsed = parseRoster(text)
  assert.equal(parsed.aliasToSession.get('eve'), EVE)
  assert.equal(parsed.aliasToSession.get('sec'), SEC)
  assert.equal(parsed.sessionToAlias.get(DEV), 'dev')
  assert.equal(parsed.sessionToAlias.has('session-11111111-1111-1111-1111-111111111111'), false)
})
