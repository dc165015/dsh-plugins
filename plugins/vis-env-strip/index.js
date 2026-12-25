/**
 * Host half of the rev env strip: registers an authenticated same-origin route
 * that serves a compact snapshot of D:\股票\学习\盘中环境.json (read-only).
 */
import { readFile } from 'node:fs/promises'

export const name = 'vis-env-strip'
export const inject = ['connection']

export const ENV_PATH = 'D:\\股票\\学习\\盘中环境.json'
export const MAX_AGE_S = 900
export const ROUTE = '/api/vis-env'
// 环境分快照（vis 的 env_score_snap.py 每 5 分钟写）的「较昨日同刻」对比产物（只读）
export const CMP_PATH = 'D:/股票/学习/vis/环境分快照/对比_最新.json'

const METRIC_KEYS = ['zt', 'dt', 'up_ratio', 'amount', 'prev_zt', 'cont', 'height', 'ma20_ratio', 'amount_ratio']
const INDEX_KEYS = ['sh', 'sz', 'cyb']

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function pad2(n) {
  return String(n).padStart(2, '0')
}

export function localDay(now) {
  return `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}`
}

function parseLocal(s) {
  if (typeof s !== 'string') return null
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/)
  if (!m) return null
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0))
  return Number.isNaN(d.getTime()) ? null : d
}

/**
 * Reduce the raw 盘中环境.json to the fields the strip shows.
 * @param raw parsed JSON object
 * @param now reference time (defaults to current local time)
 */
export function buildSnapshot(raw, now = new Date()) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new TypeError('snapshot: raw must be an object')
  const gen = parseLocal(raw.generated)
  const age = gen ? Math.max(0, Math.floor((now.getTime() - gen.getTime()) / 1000)) : null
  const date = raw.date === undefined || raw.date === null ? '' : String(raw.date)
  const isToday = date === localDay(now)
  const stale = !isToday || age === null || age > MAX_AGE_S

  const m = raw.metrics && typeof raw.metrics === 'object' ? raw.metrics : {}
  const metrics = {}
  for (const k of METRIC_KEYS) metrics[k] = num(m[k])
  metrics.r20 = m.same_window && typeof m.same_window === 'object' ? num(m.same_window.r20) : null

  const ixRaw = (m.index && typeof m.index === 'object' ? m.index : null) ||
    (raw.index && typeof raw.index === 'object' ? raw.index : {})
  const ix = ixRaw
  const index = {}
  for (const k of INDEX_KEYS) {
    const row = ix[k]
    index[k] = row && typeof row === 'object' ? num(row.pct) : null
  }

  return {
    ok: true,
    generated: typeof raw.generated === 'string' ? raw.generated : null,
    date,
    age_s: age,
    is_today: isToday,
    stale,
    state: raw.state ?? null,
    state_base: raw.state_base ?? null,
    state_note: raw.state_note ?? null,
    state_changed: raw.state_changed === true,
    volprice: raw.volprice && typeof raw.volprice.label === 'string' ? raw.volprice.label : null,
    metrics,
    index,
    auto: Array.isArray(raw.auto)
      ? raw.auto
          .filter((x) => x && typeof x === 'object')
          .map((x) => ({ name: typeof x.name === 'string' ? x.name : '', score: num(x.score) }))
      : [],
    auto_score: num(raw.auto_score),
    auto_den: num(raw.auto_den),
  }
}

async function readCmp() {
  try {
    const text = await readFile(CMP_PATH, 'utf8')
    return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
  } catch {
    return null
  }
}

function attachCmp(snap, raw, cmp) {
  if (!cmp || typeof cmp !== 'object' || !cmp.values || typeof cmp.values !== 'object') return snap
  if (cmp.date !== snap.date || cmp.generated !== raw.generated) return snap
  snap.cmp = {
    base_date: cmp.base_date ?? null,
    base_ts: cmp.base_ts ?? null,
    base_source: cmp.base_source ?? null,
    values: cmp.values,
  }
  return snap
}

async function handler() {
  try {
    const text = await readFile(ENV_PATH, 'utf8')
    const raw = JSON.parse(text.replace(/^\uFEFF/, ''))
    return Response.json(attachCmp(buildSnapshot(raw), raw, await readCmp()), { headers: { 'cache-control': 'no-store' } })
  } catch (error) {
    return Response.json(
      { ok: false, error: String((error && error.message) || error), path: ENV_PATH },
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
    'vis-env-strip: /api/vis-env',
  )
}
