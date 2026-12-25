/**
 * Host half of the ind patrol strip: registers a same-origin route that serves
 * a compact snapshot of the ind intraday patrol data (read-only):
 *   D:\股票\学习\ind\数据\盘中巡检.jsonl      recent trigger records
 *   D:\股票\学习\ind\数据\盘中巡检_心跳.json    loop heartbeat
 *   D:\股票\学习\ind\数据\盘中巡检_状态.json    last eval state
 */
import { open, readFile } from 'node:fs/promises'

export const name = 'ind-patrol-strip'
export const inject = ['connection']

export const DATA_DIR = 'D:\\股票\\学习\\ind\\数据'
export const JSONL_PATH = DATA_DIR + '\\盘中巡检.jsonl'
export const HB_PATH = DATA_DIR + '\\盘中巡检_心跳.json'
export const STATE_PATH = DATA_DIR + '\\盘中巡检_状态.json'
export const ROUTE = '/api/ind-patrol'
export const HB_FRESH_S = 90
export const STALE_S = 720
export const MAX_JSONL_BYTES = 4 * 1024 * 1024
export const MAX_ROWS = 4000

const DAY_KINDS = { industry: ['行业'], segment: ['环节'], theme: ['题材', '概念'] }

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function pad2(n) {
  return String(n).padStart(2, '0')
}

export function localDay(now) {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`
}

export function parseLocal(s) {
  if (typeof s !== 'string') return null
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/)
  if (!m) return null
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0))
  return Number.isNaN(d.getTime()) ? null : d
}

function ageSeconds(now, d) {
  return d ? Math.max(0, Math.floor((now.getTime() - d.getTime()) / 1000)) : null
}

// 交易窗口（与 ind_watch_loop.py 一致）：工作日 09:25–11:35、12:55–15:05
const WIN_RANGES = [
  [9 * 60 + 25, 11 * 60 + 35],
  [12 * 60 + 55, 15 * 60 + 5],
]

export function inWindow(now = new Date()) {
  const wd = now.getDay()
  if (wd === 0 || wd === 6) return false
  const m = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60
  return WIN_RANGES.some(([a, b]) => m >= a && m < b)
}

// 只计交易窗口内经过的秒数：停更读数不把午休、夜间算进去
function windowSeconds(from, to) {
  if (!from || !to || to <= from) return 0
  let acc = 0
  const day = new Date(from.getFullYear(), from.getMonth(), from.getDate())
  for (let i = 0; i < 8; i++) {
    if (day.getTime() > to.getTime()) break
    const wd = day.getDay()
    if (wd !== 0 && wd !== 6) {
      for (const [a, b] of WIN_RANGES) {
        const ws = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(a / 60), a % 60, 0, 0)
        const we = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(b / 60), b % 60, 0, 0)
        const lo = Math.max(from.getTime(), ws.getTime())
        const hi = Math.min(to.getTime(), we.getTime())
        if (hi > lo) acc += (hi - lo) / 1000
      }
    }
    day.setDate(day.getDate() + 1)
  }
  return acc
}

/**
 * Parse the patrol jsonl defensively: skip blank and malformed lines.
 * @param text raw file text
 * @returns array of records that carry a string ts
 */
export function parseJsonl(text) {
  const rows = []
  const lines = String(text || '').split(/\r?\n/)
  for (const line of lines) {
    const s = line.trim()
    if (!s) continue
    try {
      const o = JSON.parse(s)
      if (o && typeof o === 'object' && !Array.isArray(o) && typeof o.ts === 'string') rows.push(o)
    } catch {
      /* a partially written trailing line is expected while the loop appends */
    }
  }
  return rows.length > MAX_ROWS ? rows.slice(rows.length - MAX_ROWS) : rows
}

function compact(r) {
  if (!r || typeof r !== 'object') return null
  const kind = typeof r.kind === 'string' ? r.kind : ''
  const name = typeof r.name === 'string' ? r.name : ''
  const short = kind === '环节' && typeof r.seg_name === 'string' && r.seg_name ? r.seg_name : name
  if (!name) return null
  return {
    name,
    short,
    kind,
    ts: typeof r.ts === 'string' ? r.ts : null,
    pct: num(r.pct),
    up: num(r.up),
    zt: num(r.zt),
    n: num(r.n),
    seal: num(r.seal),
    amt_share: num(r.amt_share),
    heat: num(r.heat),
    speed: num(r.speed),
    reason: typeof r.reason === 'string' ? r.reason.slice(0, 160) : '',
  }
}

function heatOf(r) {
  const h = num(r.heat)
  return h === null ? -Infinity : h
}

function best(rows) {
  let top = null
  for (const r of rows) {
    if (!top) { top = r; continue }
    const dh = heatOf(r) - heatOf(top)
    const dp = (num(r.pct) ?? -Infinity) - (num(top.pct) ?? -Infinity)
    if (dh > 0 || (dh === 0 && dp > 0)) top = r
  }
  return top ? compact(top) : null
}

function worst(rows) {
  let low = null
  for (const r of rows) {
    if (!low) { low = r; continue }
    const dh = heatOf(r) - heatOf(low)
    const dp = (num(r.pct) ?? Infinity) - (num(low.pct) ?? Infinity)
    if (dh < 0 || (dh === 0 && dp < 0)) low = r
  }
  return low ? compact(low) : null
}

function pickLastEval(hb, state, rows) {
  if (hb && typeof hb.last_eval === 'string' && parseLocal(hb.last_eval)) return hb.last_eval
  if (state && typeof state.ts === 'string' && parseLocal(state.ts)) return state.ts
  let latest = null
  for (const r of rows) {
    if (typeof r.ts === 'string' && (!latest || r.ts > latest)) latest = r.ts
  }
  return latest
}

/**
 * Reduce the raw patrol files to the fields the strip shows.
 * @param input rows / heartbeat / state / now
 */
export function buildSnapshot({ rows = [], hb = null, state = null, now = new Date() } = {}) {
  const today = localDay(now)
  const hbTs = hb && typeof hb.ts === 'string' ? hb.ts : null
  const hbAge = ageSeconds(now, parseLocal(hbTs))
  const hbDayOk = !!(hb && typeof hb.day === 'string' && hb.day === today.replace(/-/g, ''))
  const hbFresh = hbAge !== null && hbAge <= HB_FRESH_S && hbDayOk
  const lastEval = pickLastEval(hb, state, rows)
  const evalAge = ageSeconds(now, parseLocal(lastEval))
  const isToday = typeof lastEval === 'string' && lastEval.slice(0, 10) === today
  const evalTime = parseLocal(lastEval)
  const staleWin = isToday && evalTime ? Math.floor(windowSeconds(evalTime, now)) : null

  const todayRows = rows.filter(
    (r) => typeof r.ts === 'string' && r.ts.slice(0, 10) === today && (!lastEval || r.ts <= lastEval),
  )

  let latestTs = null
  for (const r of todayRows) {
    if (!latestTs || r.ts > latestTs) latestTs = r.ts
  }
  const latestRows = latestTs ? todayRows.filter((r) => r.ts === latestTs) : []

  const boards = new Set()
  for (const r of todayRows) boards.add(typeof r.key === 'string' && r.key ? r.key : `${r.kind}|${r.name}`)

  const day = {}
  for (const [slot, kinds] of Object.entries(DAY_KINDS)) {
    day[slot] = best(todayRows.filter((r) => kinds.includes(r.kind)))
  }
  day.top = best(todayRows)
  day.bottom = worst(todayRows)
  // latest reverse trigger today (7-min fastest drop, layer='reverse')
  let reverse = null
  for (const r of todayRows) {
    if (r.layer !== 'reverse') continue
    if (!reverse || (typeof r.ts === 'string' && r.ts > reverse.ts)) reverse = r
  }
  day.reverse = reverse ? compact(reverse) : null

  return {
    ok: true,
    generated: localDay(now) + ' ' + pad2(now.getHours()) + ':' + pad2(now.getMinutes()) + ':' + pad2(now.getSeconds()),
    last_eval: lastEval || null,
    date: typeof lastEval === 'string' ? lastEval.slice(0, 10) : null,
    age_s: evalAge,
    is_today: isToday,
    stale: isToday && staleWin !== null && staleWin > STALE_S,
    stale_s: isToday ? staleWin : null,
    in_window: inWindow(now),
    hb: hb
      ? {
          ts: hbTs,
          age_s: hbAge,
          fresh: hbFresh,
          in_window: hb.in_window === true ? true : hb.in_window === false ? false : null,
          pid: hb.pid === undefined ? null : hb.pid,
        }
      : null,
    today: { n: todayRows.length, boards: boards.size },
    latest: { ts: latestTs, n: latestRows.length, top: best(latestRows), bottom: worst(latestRows) },
    day,
  }
}

async function readJson(path) {
  try {
    return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
}

async function readJsonl(path) {
  const fh = await open(path, 'r')
  try {
    const st = await fh.stat()
    const size = st.size
    if (size <= MAX_JSONL_BYTES) return await fh.readFile({ encoding: 'utf8' })
    const buf = Buffer.alloc(MAX_JSONL_BYTES)
    await fh.read(buf, 0, MAX_JSONL_BYTES, size - MAX_JSONL_BYTES)
    const text = buf.toString('utf8')
    const firstNl = text.indexOf('\n')
    return firstNl >= 0 ? text.slice(firstNl + 1) : text
  } finally {
    await fh.close()
  }
}

async function handler() {
  try {
    const jsonlText = await readJsonl(JSONL_PATH)
    const [hb, state] = await Promise.all([readJson(HB_PATH), readJson(STATE_PATH)])
    const snap = buildSnapshot({ rows: parseJsonl(jsonlText), hb, state, now: new Date() })
    return Response.json(snap, { headers: { 'cache-control': 'no-store' } })
  } catch (error) {
    return Response.json(
      { ok: false, error: String((error && error.message) || error), path: JSONL_PATH },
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
    'ind-patrol-strip: /api/ind-patrol',
  )
}
