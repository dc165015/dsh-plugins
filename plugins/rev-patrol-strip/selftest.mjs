import { buildSnapshot, collect, MAX_AGE_S, HB_FRESH_S } from './index.js'

function assert(cond, msg) { if (!cond) { console.error('FAIL', msg); process.exitCode = 1 } else console.log('ok  ', msg) }

const row = {
  ts: '2026-12-23 13:22:18', date: '2026-12-23', dtm_ts: '2026-12-23T13:17:47',
  tags: { '炸板': 19, '涨停': 33, '急拉': 71, '大涨': 57 },
  candidates_n: 13, fetched_n: 3, leads_n: 2, unmapped_n: 0, pending_n: 3, errors: [], elapsed_s: 21.7,
}
const leadsDoc = {
  schema: 'rev-intraday-lead/1', ts: '2026-12-23 13:22:20',
  leads: [
    { code: '603311', name: '金海高科', pct: 8.04, tag: '大涨', judge: 'divergent', note: '分叉：本地归 A，DTM 给 B', quotes: [{ text: '液冷板订单落地，算力基建' }] },
    { code: '301141', name: '中科磁业', pct: 5.88, tag: '大涨', judge: 'line', note: '线：稀土永磁', quotes: [{ text: 'ok' }] },
  ],
}
const hb = { ts: '2026-12-23 13:23:18', pid: 39312, day: '2026-12-23', in_window: true, last_eval: '2026-12-23 13:21:57', rounds: 19 }
const state = { alerts: 1, last_alert_ts: '2026-12-23 10:54:51', blocked_streak: 19, dtm_fail_streak: 0 }

const now = new Date(2026, 11, 23, 13, 23, 30)
const fresh = buildSnapshot({ day: '2026-12-23', isToday: true, row, leadsDoc, hb, state }, now)

assert(fresh.ok === true && fresh.is_today === true && fresh.stale === false, 'fresh: is_today, not stale, age=' + fresh.age_s)
assert(fresh.age_s === 72, 'age_s = 72 (13:22:18 → 13:23:30)')
assert(fresh.loop.alive === true && fresh.loop.in_window === true, 'loop alive and in_window')
assert(fresh.tags.zt === 33 && fresh.tags.dt === 19 && fresh.tags.big_up === 57 && fresh.tags.big_down === 71, 'tags picked')
assert(fresh.candidates_n === 13 && fresh.fetched_n === 3 && fresh.leads_n === 2 && fresh.unmapped_n === 0 && fresh.pending_n === 3, 'counts picked')
assert(fresh.leads.length === 2 && fresh.leads[0].judge === 'line' && fresh.leads[0].name === '中科磁业', 'leads sorted line first')
assert(fresh.leads[1].quote === '液冷板订单落地，算力基建', 'first quote picked: ' + fresh.leads[1].quote)
assert(fresh.alerts === 1 && fresh.last_alert_ts === '2026-12-23 10:54:51', 'alert state picked')

const staleNow = new Date(now.getTime() + (MAX_AGE_S + 1) * 1000)
const stale = buildSnapshot({ day: '2026-12-23', isToday: true, row, leadsDoc, hb, state }, staleNow)
assert(stale.stale === true && stale.is_today === true, 'stale after 601s')
assert(stale.loop.alive === false, 'loop dead after ' + (MAX_AGE_S + 1 + 72) + 's heartbeat age')

const nextDay = buildSnapshot({ day: '2026-12-23', isToday: false, row, leadsDoc, hb, state }, new Date(2026, 11, 24, 9, 20, 0))
assert(nextDay.is_today === false && nextDay.stale === true, 'next day: not today → stale')

const oldLeads = { ...leadsDoc, ts: '2026-12-23 13:10:00' }
const leak = buildSnapshot({ day: '2026-12-23', isToday: true, row, leadsDoc: oldLeads, hb, state }, now)
assert(leak.leads.length === 0 && leak.leads_n === 2, 'old leads file (ts mismatch) does not leak into current round')

const errSnap = buildSnapshot({ day: '2026-12-23', isToday: true, row: { ...row, errors: ['URLError: handshake timed out'] }, leadsDoc, hb, state }, now)
assert(errSnap.errors_n === 1 && errSnap.errors[0].indexOf('URLError') === 0, 'errors counted and listed')

const wrongDayHb = buildSnapshot({ day: '2026-12-23', isToday: true, row, leadsDoc, hb: { ...hb, day: '2026-12-22' }, state }, now)
assert(wrongDayHb.loop.alive === false, 'heartbeat from another day is not alive')

const empty = buildSnapshot({ day: '2026-12-23', isToday: true, row: null, leadsDoc: null, hb: null, state: null }, now)
assert(empty.stale === true && empty.loop.alive === false && empty.leads.length === 0, 'no files → degraded snapshot, no throw')
assert(JSON.stringify(fresh).length <= 1600, 'snapshot is compact: bytes=' + JSON.stringify(fresh).length)

const live = await collect()
console.log('live snapshot:', JSON.stringify(live, null, 1))
if (!process.exitCode) console.log('PASS rev_patrol_selftest')
