import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DispatchService, parseRoster } from '../lib/dispatch.js'
import { resolveConfig } from '../lib/config.js'

const SEC_DIR = 'D:/股票/学习/sec'
const SEC_PY = join(SEC_DIR, 'sec.py')
const LEDGER = join(SEC_DIR, '交接簿.json')
const ROSTER_DOC = 'D:/股票/学习/人员名单.md'
const SKIP = existsSync(SEC_PY) && existsSync(LEDGER) && existsSync(ROSTER_DOC) ? false : 'sec.py fixture not present'

const at = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi, 0, 0).getTime()

test('real sec.py integration: create -> notice -> ack -> dispatch-link, validation errors, and sweep dedupe', { skip: SKIP }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'group-chat-dispatch-sec-'))
  const previousRoot = process.env.SEC_ROOT
  t.after(async () => {
    if (previousRoot === undefined) delete process.env.SEC_ROOT
    else process.env.SEC_ROOT = previousRoot
    await rm(dir, { recursive: true, force: true })
  })
  await mkdir(join(dir, 'sec'), { recursive: true })
  await copyFile(LEDGER, join(dir, 'sec', '交接簿.json'))
  await copyFile(ROSTER_DOC, join(dir, '人员名单.md'))
  process.env.SEC_ROOT = dir

  const rosterText = await readFile(join(dir, '人员名单.md'), 'utf8')
  const roster = parseRoster(rosterText)
  const secSession = roster.aliasToSession.get('sec')
  const meSession = roster.aliasToSession.get('me')
  const devSession = roster.aliasToSession.get('dev')
  const eveSession = roster.aliasToSession.get('eve')
  assert.ok(secSession && meSession && devSession && eveSession, 'roster main sessions')

  const sent = []
  const notices = {
    send: async (from, input) => {
      sent.push({ from, ...input })
      return { notice_id: `notice_${sent.length}`, status: 'queued' }
    },
  }
  const clock = { now: at(2026, 12, 30, 10, 0) }
  const logs = []
  const emit = (id) => sent.filter((entry) => entry.kind !== 'dispatch' && (entry.dispatchId === id || (Array.isArray(entry.dispatchIds) && entry.dispatchIds.includes(id)) || String(entry.message ?? '').includes(id)))
  const service = new DispatchService({
    config: resolveConfig({ dispatch: { enabled: true, secDir: SEC_DIR, python: 'python', workspace: dir, quietHours: '', digestAt: '23:55', remindBeforeMin: 30, remindEveryMin: 240, escalateAfterMin: 60, perPersonMerge: false } }).dispatch,
    store: { state: { groups: {} } },
    notices,
    now: () => clock.now,
    log: (...parts) => logs.push(parts.map((p) => (p instanceof Error ? p.message : String(p))).join(' ')),
    stateFile: join(dir, 'dispatch-state.json'),
    rosterFile: join(dir, '人员名单.md'),
  })

  const created = await service.create({ to: 'me', task: 'TEST integration D', input: 'i', accept: 'a', due: '2026-12-31 15:00', priority: '高' }, secSession)
  assert.equal(created.ok, true, JSON.stringify(created))
  const id = created.id
  assert.equal(created.assigneeSession, meSession)
  assert.equal(sent.length, 1, JSON.stringify(sent))
  assert.equal(sent[0].dispatchId, id)
  assert.equal(sent[0].kind, 'dispatch')
  assert.equal(sent[0].to, meSession)
  assert.equal(sent[0].priority, '高')
  assert.equal(sent[0].receipt, true)
  const noticeId = sent[0].dispatchId === id ? created.noticeId : undefined
  assert.ok(noticeId)
  const beforeAck = await service.list({ to: 'me' })
  const itemBefore = beforeAck.items.find((item) => item.id === id)
  assert.ok(itemBefore, JSON.stringify(beforeAck))
  assert.equal(itemBefore.ack_at, null)
  const ack = await service.ackNotice(id)
  assert.equal(ack.ok, true, JSON.stringify(ack))
  const afterAck = await service.list({ to: 'me' })
  const itemAfter = afterAck.items.find((item) => item.id === id)
  assert.ok(itemAfter.ack_at, JSON.stringify(itemAfter))

  const noEvidence = await service.update({ id, status: 'done' }, meSession)
  assert.equal(noEvidence.ok, false)
  assert.equal(noEvidence.error, 'evidence_required')
  const withEvidence = await service.update({ id, status: 'done', evidence: 'H999 集成验证' }, meSession)
  assert.equal(withEvidence.ok, true, JSON.stringify(withEvidence))
  assert.equal(withEvidence.status, 'done')

  // blocked entries are never nudged or escalated
  const blocked = await service.create({ to: 'me', task: 'TEST blocked', due: '2026-12-30 08:00', priority: '中' }, secSession)
  assert.equal(blocked.ok, true)
  const blockRes = await service.update({ id: blocked.id, status: 'blocked', blocked_reason: '等外部' }, meSession)
  assert.equal(blockRes.ok, true, JSON.stringify(blockRes))
  const beforeBlockedSweep = sent.length
  clock.now = at(2026, 12, 30, 9, 45)
  await service.runSweep()
  assert.equal(emit(blocked.id).length, 0)

  // due_soon: one reminder at 09:45 for a 10:00 due, deduped on the next sweep
  const soon = await service.create({ to: 'dev', task: 'TEST due_soon', due: '2026-12-31 10:00', priority: '中' }, secSession)
  assert.equal(soon.ok, true)
  clock.now = at(2026, 12, 31, 9, 45)
  await service.runSweep()
  const soonAfterFirst = emit(soon.id)
  assert.equal(soonAfterFirst.length, 1, JSON.stringify(soonAfterFirst))
  assert.equal(soonAfterFirst[0].kind, 'dispatch-reminder')
  assert.equal(soonAfterFirst[0].priority, '中')
  await service.runSweep()
  assert.equal(emit(soon.id).length, 1)
  const state = JSON.parse(await readFile(join(dir, 'dispatch-state.json'), 'utf8'))
  assert.ok(state.dispatches[soon.id]?.lastNudgeAt)

  // overdue: reminder + escalation once, deduped on the next sweep
  const late = await service.create({ to: 'eve', task: 'TEST overdue', due: '2026-12-31 08:00', priority: '高' }, secSession)
  assert.equal(late.ok, true)
  clock.now = at(2026, 12, 31, 9, 47)
  await service.runSweep()
  const lateNotices = emit(late.id)
  const lateReminder = lateNotices.filter((entry) => entry.kind === 'dispatch-reminder')
  const lateEscalation = lateNotices.filter((entry) => entry.kind === 'dispatch-escalation')
  assert.equal(lateReminder.length, 1, JSON.stringify(lateNotices))
  assert.equal(lateReminder[0].priority, '高')
  assert.equal(lateEscalation.length, 1, JSON.stringify(lateNotices))
  assert.equal(lateEscalation[0].to, secSession)
  assert.equal(lateEscalation[0].receipt, false)
  await service.runSweep()
  assert.equal(emit(late.id).length, 2)
  assert.ok(sent.length > beforeBlockedSweep)
})
