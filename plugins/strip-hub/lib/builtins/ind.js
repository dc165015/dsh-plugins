/** Built-in ind sector patrol strip. Extracted from dsh-ind-patrol-strip; dataDir is configured by strip-hub. */
import { open, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const IND_DEFAULTS = Object.freeze({
  dataDir: 'D:\\股票\\学习\\ind\\数据',
})

function textOption(value, fallback) {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

export function createIndPatrolBuiltin(options = {}) {
  const DATA_DIR = textOption(options.dataDir, IND_DEFAULTS.dataDir)
  const JSONL_PATH = join(DATA_DIR, '盘中巡检.jsonl')
  const HB_PATH = join(DATA_DIR, '盘中巡检_心跳.json')
  const STATE_PATH = join(DATA_DIR, '盘中巡检_状态.json')
  const KB_PATH = join(DATA_DIR, '板块库.json')
  const TRACK_PATH = join(DATA_DIR, '盘中巡检_最弱追踪.json')
  const PREV_PATH = join(DATA_DIR, '盘中巡检_上一拍.json')
  const HB_FRESH_S = 90
  const STALE_S = 720
  const MAX_JSONL_BYTES = 4 * 1024 * 1024
  const MAX_ROWS = 4000
const DAY_KINDS = { industry: ['行业'], segment: ['环节'], theme: ['题材', '概念'] }

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function pad2(n) {
  return String(n).padStart(2, '0')
}

function localDay(now) {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`
}

function parseLocal(s) {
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

function inWindow(now = new Date()) {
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
function parseJsonl(text) {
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

function round1(v) {
  return typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10) / 10 : null
}

function round2(v) {
  return typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) / 100 : null
}

// 板块库按 mtime 缓存（3.4MB，勿每 15s 重解析）
const boardLibCache = { mtimeMs: -1, boards: null }

async function loadBoardLib() {
  try {
    const st = await stat(KB_PATH)
    if (boardLibCache.mtimeMs === st.mtimeMs && boardLibCache.boards) return boardLibCache.boards
    const raw = JSON.parse((await readFile(KB_PATH, 'utf8')).replace(/^\uFEFF/, ''))
    const boards = raw && typeof raw === 'object' && raw.boards && typeof raw.boards === 'object' ? raw.boards : {}
    boardLibCache.mtimeMs = st.mtimeMs
    boardLibCache.boards = boards
    return boards
  } catch {
    return boardLibCache.boards || {}
  }
}

function boardMeta(lib, key) {
  const b = lib && typeof lib === 'object' ? lib[key] : null
  const name = b && typeof b.name === 'string' && b.name ? b.name : String(key || '')
  return { name, short: name, kind: b && typeof b.kind === 'string' ? b.kind : '' }
}

function dayStr(state) {
  const d = state && state.date
  if (typeof d !== 'string' || !/^\d{8}$/.test(d)) return null
  return d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8)
}

// 全天最弱：当日全候选板块（state.all）累计涨幅最低
function universeWeak(state, lib, now = new Date()) {
  if (!state || typeof state !== 'object' || !state.all || typeof state.all !== 'object') return null
  if (dayStr(state) !== localDay(now)) return null
  let lowKey = null
  let lowPct = Infinity
  for (const [key, v] of Object.entries(state.all)) {
    const pct = num(v && v.pct)
    if (pct === null) continue
    if (pct < lowPct) { lowPct = pct; lowKey = key }
  }
  if (!lowKey) return null
  return { ...boardMeta(lib, lowKey), key: lowKey, pct: lowPct, ts: typeof state.ts === 'string' ? state.ts : null }
}

// 当日 track 保留累计涨幅最低者
function mergeWeakTrack(track, cur, today) {
  const trackPct = track && typeof track === 'object' ? num(track.pct) : null
  const hasTrack = !!track && typeof track === 'object' && track.date === today && trackPct !== null
  const curPct = cur ? num(cur.pct) : null
  if (!cur || curPct === null) return { day: hasTrack ? track : null, next: hasTrack ? track : null, changed: false }
  if (hasTrack && trackPct <= curPct) return { day: track, next: track, changed: false }
  const next = {
    date: today,
    key: cur.key,
    name: cur.name,
    short: cur.short ?? cur.name,
    kind: cur.kind || '',
    pct: curPct,
    ts: cur.ts || null,
  }
  return { day: next, next, changed: true }
}

async function updateWeak(state, lib, now = new Date()) {
  const today = localDay(now)
  const cur = universeWeak(state, lib, now)
  if (!cur) return { day: null, next: null }
  const track = await readJson(TRACK_PATH)
  const merged = mergeWeakTrack(track, cur, today)
  if (merged.changed && merged.next) {
    await writeFile(TRACK_PATH, JSON.stringify(merged.next), 'utf8')
  }
  return { day: merged.day, next: merged.next }
}

// 一拍最弱：全候选板块相对上一拍每分钟跌幅最大者
function scanWeak(prev, state, lib, now = new Date()) {
  const today = localDay(now)
  if (!prev || !state) return null
  if (prev.date !== today || dayStr(state) !== today) return null
  const dPrev = parseLocal(prev.ts)
  const dNow = parseLocal(state.ts)
  if (!dPrev || !dNow || dNow.getTime() <= dPrev.getTime()) return null
  if (!prev.all || typeof prev.all !== 'object' || !state.all || typeof state.all !== 'object') return null
  const mins = Math.max(1, (dNow.getTime() - dPrev.getTime()) / 60000)
  let lowKey = null
  let lowSpeed = Infinity
  let lowPct = null
  let lowDelta = null
  for (const [key, v] of Object.entries(state.all)) {
    const pct = num(v && v.pct)
    const pv = prev.all[key]
    const prevPct = num(pv && pv.pct)
    if (pct === null || prevPct === null) continue
    const delta = pct - prevPct
    const speed = delta / mins
    if (speed < lowSpeed) {
      lowSpeed = speed
      lowKey = key
      lowPct = pct
      lowDelta = delta
    }
  }
  if (!lowKey) return null
  return {
    ...boardMeta(lib, lowKey),
    key: lowKey,
    pct: lowPct,
    delta: round2(lowDelta),
    speed: round2(lowSpeed),
    mins: round1(mins),
    prev_ts: prev.ts,
    ts: state.ts,
  }
}

async function updateScanWeak(state, lib, now = new Date()) {
  if (!state || typeof state !== 'object' || typeof state.ts !== 'string') return null
  const today = localDay(now)
  if (dayStr(state) !== today) return null
  const pf = await readJson(PREV_PATH)
  if (pf && pf.ts === state.ts) return pf.date === today ? (pf.dweak || null) : null
  const weak = scanWeak(pf, state, lib, now)
  await writeFile(
    PREV_PATH,
    JSON.stringify({ date: today, ts: state.ts, all: state.all || {}, dweak: weak }),
    'utf8',
  )
  return weak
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
function buildSnapshot({ rows = [], hb = null, state = null, now = new Date() } = {}) {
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

  // 强：触发记录集内 heat 最高（排除 layer='reverse'）
  const hotRows = todayRows.filter((r) => r && r.layer !== 'reverse')
  const latestHot = latestRows.filter((r) => r && r.layer !== 'reverse')
  const day = {}
  for (const [slot, kinds] of Object.entries(DAY_KINDS)) {
    day[slot] = best(hotRows.filter((r) => kinds.includes(r.kind)))
  }
  day.top = best(hotRows)
  // 弱由 handler 用 updateWeak / updateScanWeak 覆盖（旧 worst() 不再用于弱）
  day.bottom = null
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
    latest: { ts: latestTs, n: latestRows.length, top: best(latestHot), bottom: null },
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

let weakQueue = Promise.resolve()
function enqueueWeak(task) {
  const run = weakQueue.then(task, task)
  weakQueue = run.catch(() => {})
  return run
}

async function handler() {
  try {
    const jsonlText = await readJsonl(JSONL_PATH)
    const [hb, state] = await Promise.all([readJson(HB_PATH), readJson(STATE_PATH)])
    const now = new Date()
    const snap = buildSnapshot({ rows: parseJsonl(jsonlText), hb, state, now })
    const lib = await loadBoardLib()
    const weak = await enqueueWeak(async () => {
      const latestBottom = await updateScanWeak(state, lib, now)
      const dayBottom = (await updateWeak(state, lib, now)).day
      return { latestBottom, dayBottom }
    })
    snap.latest.bottom = weak.latestBottom
    snap.day.bottom = weak.dayBottom
    return Response.json(snap, { headers: { 'cache-control': 'no-store' } })
  } catch (error) {
    return Response.json(
      { ok: false, error: String((error && error.message) || error), path: JSONL_PATH },
      { headers: { 'cache-control': 'no-store' } },
    )
  }
}
  return { handler, buildSnapshot, parseJsonl, localDay, inWindow, DATA_DIR }
}
