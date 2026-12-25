/**
 * Host half of the rev patrol strip: registers an authenticated same-origin
 * route that serves a compact snapshot of the rev intraday patrol outputs
 * (D:\\股票\\股评\\盘中巡查\\<day>\\, read-only).
 */
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'

export const name = 'rev-patrol-strip'
export const inject = ['connection']

export const PATROL_ROOT = 'D:\\股票\\股评\\盘中巡查'
export const ROUTE = '/api/rev-patrol'
export const MAX_AGE_S = 600 // 台账最后一拍距今超过 10 分钟算「停更」（loop 每 4 分钟一轮）
export const HB_FRESH_S = 180 // loop 心跳 3 分钟内算活着（loop 每 20 秒一跳）
export const LEAD_MATCH_S = 30 // 线索文件 ts 与台账最后一拍 ts 相差 ≤30s 才算本轮

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function pad2(n) {
  return String(n).padStart(2, '0')
}

export function localDay(now) {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`
}

function parseLocal(s) {
  if (typeof s !== 'string') return null
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/)
  if (!m) return null
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0))
  return Number.isNaN(d.getTime()) ? null : d
}

function firstQuote(posts) {
  if (!Array.isArray(posts)) return null
  for (const q of posts) {
    const t = q && typeof q.text === 'string' ? q.text.replace(/\s+/g, ' ').trim() : ''
    if (t.length >= 8) return t.slice(0, 60)
  }
  return null
}

/**
 * Reduce the patrol files of one day to the fields the strip shows.
 * @param input {day, isToday, row, leadsDoc, hb, state}
 * @param now reference time (defaults to current local time)
 */
export function buildSnapshot(input, now = new Date()) {
  const src = input && typeof input === 'object' ? input : {}
  const day = typeof src.day === 'string' ? src.day : localDay(now)
  const isToday = src.isToday === true
  const row = src.row && typeof src.row === 'object' && !Array.isArray(src.row) ? src.row : null

  const ts = row && typeof row.ts === 'string' ? row.ts : null
  const tsDate = parseLocal(ts)
  const age = tsDate ? Math.max(0, Math.floor((now.getTime() - tsDate.getTime()) / 1000)) : null
  const stale = !isToday || age === null || age > MAX_AGE_S

  const t = row && row.tags && typeof row.tags === 'object' ? row.tags : {}
  const tags = {
    zt: num(t['涨停']),
    dt: num(t['跌停']),
    big_up: num(t['大涨']),
    big_down: num(t['大跌']),
  }

  const errorsRaw = row && Array.isArray(row.errors) ? row.errors : []
  const errors = errorsRaw.map((e) => String(e)).slice(0, 3)

  // —— leads: only valid when 线索_<day>.json was written in the same round as the last ledger row
  let leads = []
  const ldoc = src.leadsDoc && typeof src.leadsDoc === 'object' ? src.leadsDoc : null
  if (ldoc && Array.isArray(ldoc.leads) && tsDate) {
    const lts = parseLocal(ldoc.ts)
    if (lts && Math.abs(lts.getTime() - tsDate.getTime()) <= LEAD_MATCH_S * 1000) {
      leads = ldoc.leads
        .filter((x) => x && typeof x === 'object')
        .map((x) => ({
          name: typeof x.name === 'string' ? x.name : '',
          code: typeof x.code === 'string' || typeof x.code === 'number' ? String(x.code) : '',
          pct: num(x.pct),
          judge: typeof x.judge === 'string' ? x.judge : '',
          note: typeof x.note === 'string' ? x.note.slice(0, 120) : '',
          quote: firstQuote(x.quotes),
        }))
        .sort((a, b) => {
          const ra = a.judge === 'line' ? 0 : 1
          const rb = b.judge === 'line' ? 0 : 1
          if (ra !== rb) return ra - rb
          return (b.pct ?? -999) - (a.pct ?? -999)
        })
        .slice(0, 4)
    }
  }

  // —— loop heartbeat
  const hb = src.hb && typeof src.hb === 'object' ? src.hb : null
  const hbDate = hb ? parseLocal(hb.ts) : null
  const hbAge = hbDate ? Math.max(0, Math.floor((now.getTime() - hbDate.getTime()) / 1000)) : null
  const alive = !!hb && hb.day === day && hbAge !== null && hbAge <= HB_FRESH_S
  const loop = {
    alive,
    hb_ts: hb && typeof hb.ts === 'string' ? hb.ts : null,
    hb_age_s: hbAge,
    in_window: !!(alive && hb.in_window === true),
    last_eval: hb && typeof hb.last_eval === 'string' ? hb.last_eval : '',
    rounds: num(hb && hb.rounds),
    pid: num(hb && hb.pid),
  }

  const st = src.state && typeof src.state === 'object' ? src.state : null
  const state = {
    alerts: num(st && st.alerts),
    last_alert_ts: st && typeof st.last_alert_ts === 'string' ? st.last_alert_ts : '',
    blocked_streak: num(st && st.blocked_streak),
    dtm_fail_streak: num(st && st.dtm_fail_streak),
  }

  return {
    ok: true,
    day,
    is_today: isToday,
    dir: path.join(PATROL_ROOT, day),
    ts,
    age_s: age,
    stale,
    loop,
    tags,
    candidates_n: num(row && row.candidates_n),
    fetched_n: num(row && row.fetched_n),
    leads_n: num(row && row.leads_n),
    unmapped_n: num(row && row.unmapped_n),
    pending_n: num(row && row.pending_n),
    errors_n: errorsRaw.length,
    errors,
    leads,
    alerts: state.alerts,
    last_alert_ts: state.last_alert_ts,
    blocked_streak: state.blocked_streak,
    dtm_fail_streak: state.dtm_fail_streak,
  }
}

async function readText(p) {
  return readFile(p, 'utf8')
}

async function readJson(p) {
  const text = await readText(p)
  return JSON.parse(text.replace(/^\uFEFF/, ''))
}

async function readLastJsonl(p) {
  let text = await readText(p)
  const lines = text.split(/\r?\n/).filter((l) => l.trim())
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      return JSON.parse(lines[i].replace(/^\uFEFF/, ''))
    } catch {
      // skip a torn line, keep scanning upward
    }
  }
  return null
}

/** Latest day dir ≤ today (so a weekend shows the last trading day), else today. */
async function pickDay(now) {
  const today = localDay(now)
  let dirs = []
  try {
    dirs = (await readdir(PATROL_ROOT)).filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n) && n <= today).sort()
  } catch {
    // root missing → fall through to today
  }
  const day = dirs.length ? dirs[dirs.length - 1] : today
  return { day, isToday: day === today }
}

export async function collect(now = new Date()) {
  const pick = await pickDay(now)
  const dir = path.join(PATROL_ROOT, pick.day)
  const [row, leadsDoc, hb, state] = await Promise.all([
    readLastJsonl(path.join(dir, `台账_${pick.day}.jsonl`)).catch(() => null),
    readJson(path.join(dir, `线索_${pick.day}.json`)).catch(() => null),
    readJson(path.join(dir, '_loop_心跳.json')).catch(() => null),
    readJson(path.join(dir, '_loop_状态.json')).catch(() => null),
  ])
  return buildSnapshot({ day: pick.day, isToday: pick.isToday, row, leadsDoc, hb, state }, now)
}

async function handler() {
  try {
    return Response.json(await collect(), { headers: { 'cache-control': 'no-store' } })
  } catch (error) {
    return Response.json(
      { ok: false, error: String((error && error.message) || error), path: PATROL_ROOT },
      { headers: { 'cache-control': 'no-store' } },
    )
  }
}

export function apply(ctx) {
  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: ROUTE,
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: handler,
      }),
    'rev-patrol-strip: /api/rev-patrol',
  )
}
