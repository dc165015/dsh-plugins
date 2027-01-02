import { normalizeStripDoc } from './doc.js'

export const FEED_POLL_MS = 15000
export const FEED_VERSION = 1

const DISPLAY = {
  'vis-env-strip': {
    stripId: 'vis-env-strip',
    title: '环境巡查',
    transform: transformVis,
  },
  'ind-patrol-strip': {
    stripId: 'ind-patrol-strip',
    title: '中观巡检条',
    transform: transformInd,
  },
  'rev-patrol-strip': {
    stripId: 'rev-patrol',
    title: '个股巡查',
    transform: transformRev,
  },
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isNum(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

function clip(value, max) {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  return text.length > max ? text.slice(0, max) : text
}

function clipKeep(value, max) {
  const text = String(value == null ? '' : value)
  return text.length > max ? text.slice(0, max - 1) + '…' : text
}

function interp(dict, key, vars) {
  const row = dict[key] !== undefined ? dict[key] : key
  if (!vars) return row
  return String(row).replace(/\{(\w+)\}/g, (match, name) => {
    const value = vars[name]
    return value === undefined || value === null ? '' : String(value)
  })
}

function tradingNow(day, minuteOfDay) {
  if (isNum(day) && isNum(minuteOfDay)) {
    if (day === 0 || day === 6) return false
    return (minuteOfDay >= 570 && minuteOfDay < 690) || (minuteOfDay >= 780 && minuteOfDay < 900)
  }
  const now = new Date()
  const d = now.getDay()
  if (d === 0 || d === 6) return false
  const m = now.getHours() * 60 + now.getMinutes()
  return (m >= 570 && m < 690) || (m >= 780 && m < 900)
}

const VIS_ZH = {
  env: '环境', zt: '涨停 {v}', dt: '跌停 {v}', up_ratio: '涨比 {v}%', amount_ratio: '量比 {v}', amount: '额 {v}亿',
  prev_zt: '昨停 {v}', cont: '晋级 {v}%', height: '高 {v}', ma20_ratio: 'MA20 {v}%',
  idx_sh: '沪 {v}', idx_sz: '深 {v}', idx_cyb: '创 {v}',
  stale_min: '·过期 {v} 分', stale_sec: '·过期 {v} 秒', not_today: '·非当日',
  arrow_tip: '较昨日 {t}：昨 {b} → 今 {c}',
  tip_cmp: '箭头对比基准：昨日 {t} 同刻（↑高于昨日 ↓低于昨日；红↑绿↓）',
  tip_env: '环境：当前市场状态档位（冰点 → 退潮 → 混沌 → 修复 → 分歧 → 发酵 → 主升）',
  tip_zt: '涨停：全市场今日涨停家数', tip_dt: '跌停：全市场今日跌停家数',
  tip_up_ratio: '涨比：今日上涨家数占全市场比例',
  tip_amount_ratio: '量比：今日累计成交额 ÷ 近 20 个交易日同时段平均成交额（r20）',
  tip_amount: '额：今日累计成交额（亿元）', tip_prev_zt: '昨停：昨日收盘涨停家数',
  tip_cont: '晋级：昨日涨停股今日仍涨停的比例',
  tip_height: '高度：今日最高连板数（连续涨停天数）',
  tip_ma20_ratio: 'MA20：站上 20 日均线的个股占比',
  tip_idx_sh: '沪：上证指数今日涨跌幅', tip_idx_sz: '深：深证成指今日涨跌幅', tip_idx_cyb: '创：创业板指今日涨跌幅',
  tip_src: '数据源：D:\\股票\\学习\\盘中环境.json · 15 秒自动刷新',
}

export function transformVis(snap) {
  if (!snap || snap.ok !== true) throw new Error((snap && snap.error) || 'invalid payload')
  const t = (key, vars) => interp(VIS_ZH, key, vars)
  const m = snap.metrics || {}
  const ix = snap.index || {}
  const auto = Array.isArray(snap.auto) ? snap.auto : []
  const scoreOf = (prefix) => {
    const item = auto.find((x) => x && typeof x.name === 'string' && x.name.indexOf(prefix) === 0)
    return item && isNum(item.score) ? item.score : 0
  }
  const toneOf = (prefix) => {
    const sc = scoreOf(prefix)
    return sc > 0 ? 'plus' : sc < 0 ? 'minus' : ''
  }
  const cv = (snap.cmp && snap.cmp.values) || {}
  const cmpIdx = cv.index && typeof cv.index === 'object' ? cv.index : {}
  const baseHm = snap.cmp && typeof snap.cmp.base_ts === 'string' && snap.cmp.base_ts.length >= 16 ? snap.cmp.base_ts.slice(11, 16) : ''
  const roundInt = (v) => (isNum(v) ? String(Math.round(v)) : '—')
  const roundPct = (v) => (isNum(v) ? String(Math.round(v * 100)) : '—')
  const dec = (v, d) => (isNum(v) ? v.toFixed(d) : '—')
  const pctStr = (v) => roundPct(v) + '%'
  const num2 = (v) => dec(v, 2)
  const arrowOf = (cur, base, shown) => {
    if (!isNum(cur) || !isNum(base) || cur === base) return null
    const up = cur > base
    return { d: up ? 'up' : 'down', s: up ? '↑' : '↓', tip: t('arrow_tip', { t: baseHm || '—', b: shown(base), c: shown(cur) }) }
  }
  const items = []
  const add = (text, cur, base, shown, tip, tier, prefix) => {
    const arrow = arrowOf(cur, base, shown)
    const scoreTone = prefix ? toneOf(prefix) : ''
    const tone = arrow ? (arrow.d === 'up' ? 'plus' : 'minus') : scoreTone
    const item = { kind: 'chip', text: text + (arrow ? ' ' + arrow.s : ''), tier, tip: clip([tip, arrow && arrow.tip].filter(Boolean).join('\n'), 200) }
    if (tone) item.tone = tone
    items.push(item)
  }
  add(t('zt', { v: roundInt(m.zt) }), m.zt, cv.zt, roundInt, t('tip_zt'), 1, '涨停强度')
  add(t('dt', { v: roundInt(m.dt) }), m.dt, cv.dt, roundInt, t('tip_dt'), 1, '亏钱效应')
  add(t('up_ratio', { v: roundPct(m.up_ratio) }), m.up_ratio, cv.up_ratio, pctStr, t('tip_up_ratio'), 2, '赚钱效应')
  add(t('amount_ratio', { v: dec(m.amount_ratio, 2) }), m.amount_ratio, cv.amount_ratio, num2, t('tip_amount_ratio'), 1, '量价')
  add(t('amount', { v: roundInt(m.amount), b: dec(isNum(m.amount) ? m.amount / 10 : null, 1) }), m.amount, cv.amount, roundInt, t('tip_amount'), 1)
  add(t('prev_zt', { v: roundInt(m.prev_zt) }), m.prev_zt, cv.prev_zt, roundInt, t('tip_prev_zt'), 2)
  add(t('cont', { v: roundPct(m.cont) }), m.cont, cv.cont, pctStr, t('tip_cont'), 2)
  add(t('height', { v: roundInt(m.height) }), m.height, cv.height, roundInt, t('tip_height'), 2)
  add(t('ma20_ratio', { v: roundPct(m.ma20_ratio) }), m.ma20_ratio, cv.ma20_ratio, pctStr, t('tip_ma20_ratio'), 2, '趋势')
  add(t('idx_sh', { v: dec(ix.sh, 2) }), ix.sh, cmpIdx.sh, num2, t('tip_idx_sh'), 3)
  add(t('idx_sz', { v: dec(ix.sz, 2) }), ix.sz, cmpIdx.sz, num2, t('tip_idx_sz'), 3)
  add(t('idx_cyb', { v: dec(ix.cyb, 2) }), ix.cyb, cmpIdx.cyb, num2, t('tip_idx_cyb'), 3)

  const gen = typeof snap.generated === 'string' ? snap.generated : ''
  const hhmm = gen.length >= 16 ? gen.slice(11, 16) : '—'
  const shownTime = snap.is_today ? hhmm : gen.length >= 16 ? gen.slice(5, 10) + ' ' + hhmm : '—'
  const age = typeof snap.age_s === 'number' ? snap.age_s : null
  let flag = ''
  if (!snap.is_today) flag = t('not_today')
  else if (snap.stale && age !== null) flag = age < 60 ? t('stale_sec', { v: age }) : t('stale_min', { v: Math.floor(age / 60) })
  const warn = !snap.is_today || (snap.stale && tradingNow())
  const stateTip = clip([
    t('tip_env'),
    gen + ' · ' + (snap.state || '—') + (snap.state_base ? '（基准 ' + snap.state_base + '）' : ''),
    snap.state_note || '',
    snap.cmp && snap.cmp.base_ts ? t('tip_cmp', { t: baseHm || '—' }) : '',
    t('tip_src'),
  ].filter(Boolean).join('\n'), 200)
  const doc = { state: { text: clip(t('env') + ' ' + (snap.state || '—'), 60), tip: stateTip }, items, time: shownTime }
  if (warn) doc.state.warn = true
  if (flag) doc.flags = clip(flag, 120)
  return doc
}

const IND_ZH = {
  title: '中观巡检条', st_run: '板块 运行中', st_closed: '板块 休市', st_offline: '板块 离线', st_stale: '板块 过期', st_none: '板块 —',
  latest: '最近 {v}', chip_strong: '最强 {name} {pct}', chip_weak: '最弱 {name} {pct}', weak_none: '最弱 —',
  rank_one: '一拍', rank_day: '全天', heat: '热 {v}', up: '宽 {v}%', zt: '停 {v}', amt: '额比 {v}%', speed: '速 {v}',
  concept: '概念 {name} {pct}', segment: '环节 {name} {pct}', alerts: '异动 {v}',
  flag_not_today: '·非当日', flag_stale_sec: '·停更 {v} 秒', flag_stale_min: '·停更 {v} 分', flag_loop: '·loop 离线',
  tip_src: '数据源：D:\\股票\\学习\\ind\\数据\\盘中巡检.jsonl / 心跳 / 状态 · 15 秒自动刷新',
  tip_top: '最新一拍触发记录里热度最高的板块（不是全市场最强排名）',
  tip_top_day: '当日全部触发记录里热度最高的板块',
  tip_low_latest: '全候选板块里相对上一拍每分钟跌幅最大的板块（chip 显示该拍跌幅）',
  tip_low_day: '当日全候选板块里累计涨幅最低的板块（跌幅最深）',
  tip_delta: '该拍跌幅 {delta}（相对上一拍 {prev}，{mins} 分钟，{speed}%/分）',
  tip_theme: '今日最强题材/概念（按热度）', tip_seg: '今日最强环节（按热度）',
  tip_alerts: '今日触发 {n} 次、涉及 {boards} 个板块',
  tip_st_run: '板块状态：巡查 loop 心跳正常且处于盘中窗口', tip_st_closed: '板块状态：休市（非盘中时段或无当日数据）',
  tip_st_offline: '板块状态：loop 心跳超时', tip_st_stale: '板块状态：数据停更', tip_st_none: '板块状态：无数据',
  tip_heat: '热度：涨幅分位、涨停强度分位、成交额占比分位三者均值 ×100（0–100）',
  tip_up: '宽：该板块成分股上涨占比（%）', tip_zt: '停：该板块涨停家数 / 成分股数',
  tip_amt: '额比：该板块成交额占全市场成交额比例（%）', tip_speed: '速：7 分钟涨速（%/分，相对上一拍中位涨幅）',
}

export function transformInd(snap, timing) {
  const t = (key, vars) => interp(IND_ZH, key, vars)
  if (!snap || typeof snap !== 'object' || snap.ok !== true) throw new Error((snap && snap.error) || 'invalid payload')
  const isTrading = timing ? tradingNow(timing.day, timing.minuteOfDay) : tradingNow()
  const dec1 = (v) => (isNum(v) ? v.toFixed(1) : '—')
  const dec2 = (v) => (isNum(v) ? v.toFixed(2) : '—')
  const roundInt = (v) => (isNum(v) ? String(Math.round(v)) : '—')
  const fmtPct = (v) => (isNum(v) ? (v >= 0 ? '+' : '') + v.toFixed(2) + '%' : '—')
  const dash = (v) => (v === null || v === undefined || v === '' ? '—' : String(v))
  const toneOf = (v) => (isNum(v) ? (v > 0 ? 'plus' : v < 0 ? 'minus' : undefined) : undefined)
  const boardTip = (header, b) => {
    const tm = typeof b.ts === 'string' && b.ts.length >= 16 ? b.ts.slice(11, 16) : ''
    const lines = [header]
    lines.push((b.name || '—') + (b.kind ? '（' + b.kind + '）' : '') + (tm ? ' ' + tm : ''))
    lines.push('涨幅 ' + fmtPct(b.pct) + '｜宽度 ' + (isNum(b.up) ? dec1(b.up) + '%' : '—') + '｜涨停 ' + roundInt(b.zt) + '/' + roundInt(b.n) + ' 封 ' + roundInt(b.seal) + '｜成交额占比 ' + (isNum(b.amt_share) ? dec2(b.amt_share) + '%' : '—') + '｜热度 ' + (isNum(b.heat) ? b.heat.toFixed(1) : '—') + '｜涨速 ' + dec2(b.speed))
    if (isNum(b.delta)) {
      const prevTm = typeof b.prev_ts === 'string' && b.prev_ts.length >= 16 ? b.prev_ts.slice(11, 16) : '—'
      lines.push(t('tip_delta', { delta: fmtPct(b.delta), prev: prevTm, mins: dec1(b.mins), speed: dec2(b.speed) }))
    }
    if (b.reason) lines.push('原因：' + b.reason)
    return lines.join('\n')
  }
  const hb = snap.hb && typeof snap.hb === 'object' ? snap.hb : null
  const lastEval = typeof snap.last_eval === 'string' ? snap.last_eval : ''
  const hhmmss = lastEval.length >= 19 ? lastEval.slice(11, 19) : lastEval.length >= 16 ? lastEval.slice(11, 16) : '—'
  const shownTime = snap.is_today ? hhmmss : lastEval.length >= 16 ? lastEval.slice(5, 10) + ' ' + lastEval.slice(11, 16) : '—'
  let stateKey
  if (!lastEval) stateKey = 'none'
  else if (!snap.is_today) stateKey = 'closed'
  else if (!hb || !hb.fresh) stateKey = isTrading ? 'offline' : 'closed'
  else if (hb.in_window === false) stateKey = 'closed'
  else if (snap.stale) stateKey = 'stale'
  else stateKey = 'run'

  const today = snap.today || {}
  const latest = snap.latest || {}
  const top = latest.top && typeof latest.top === 'object' ? latest.top : null
  const day = snap.day || {}
  const theme = day.theme && typeof day.theme === 'object' ? day.theme : null
  const segment = day.segment && typeof day.segment === 'object' ? day.segment : null
  const latestBottom = latest.bottom && typeof latest.bottom === 'object' ? latest.bottom : null
  const dayTop = day.top && typeof day.top === 'object' ? day.top : null
  const dayBottom = day.bottom && typeof day.bottom === 'object' ? day.bottom : null

  const items = []
  const pushChip = (text, tip, tier, tone) => {
    const it = { kind: 'chip', text: clip(text, 160) }
    if (tone === 'plus' || tone === 'minus' || tone === 'warn') it.tone = tone
    if (tier === 1 || tier === 2 || tier === 3) it.tier = tier
    if (tip) { const c = clip(tip, 200); if (c) it.tip = c }
    items.push(it)
  }
  const rankPairs = [
    ['rank_one', top, latestBottom, 'tip_top', 'tip_low_latest'],
    ['rank_day', dayTop, dayBottom, 'tip_top_day', 'tip_low_day'],
  ]
  for (const pair of rankPairs) {
    const scopeKey = pair[0], strong = pair[1], weak = pair[2], sTip = pair[3], wTip = pair[4]
    if (!strong && !weak) continue
    const kids = []
    if (strong) {
      kids.push({ kind: 'chip', text: clip(t('chip_strong', { name: strong.short || strong.name, pct: fmtPct(strong.pct) }), 160), tone: 'plus', tip: clip(boardTip(t(sTip), strong), 200) })
    }
    if (weak) {
      const weakPct = isNum(weak.delta) ? weak.delta : weak.pct
      kids.push({ kind: 'chip', text: clip(t('chip_weak', { name: weak.short || weak.name, pct: fmtPct(weakPct) }), 160), tone: 'minus', tip: clip(boardTip(t(wTip), weak), 200) })
    } else {
      kids.push({ kind: 'chip', text: clip(t('weak_none'), 160) })
    }
    items.push({ kind: 'group', label: clip(t(scopeKey), 40), items: kids })
  }
  if (top) {
    if (isNum(top.heat)) pushChip(t('heat', { v: roundInt(top.heat) }), t('tip_heat') + '\n' + top.name + '｜最新一拍 ' + (latest.ts ? latest.ts.slice(11, 16) : '—'), 2)
    if (isNum(top.up)) pushChip(t('up', { v: dec1(top.up) }), t('tip_up'), 2)
    if (isNum(top.zt) || isNum(top.n)) pushChip(t('zt', { v: roundInt(top.zt) + '/' + roundInt(top.n) }), t('tip_zt'), 1)
    if (isNum(top.amt_share)) pushChip(t('amt', { v: dec2(top.amt_share) }), t('tip_amt'), 3)
    if (isNum(top.speed)) pushChip(t('speed', { v: dec2(top.speed) }), t('tip_speed'), 2)
  }
  if (theme) pushChip(t('concept', { name: theme.short || theme.name, pct: fmtPct(theme.pct) }), boardTip(t('tip_theme'), theme), 2, toneOf(theme.pct))
  if (segment) pushChip(t('segment', { name: segment.short || segment.name, pct: fmtPct(segment.pct) }), boardTip(t('tip_seg'), segment), 3, toneOf(segment.pct))
  if (isNum(today.boards)) pushChip(t('alerts', { v: roundInt(today.boards) }), t('tip_alerts', { boards: roundInt(today.boards), n: roundInt(today.n) }), 2)

  const flags = []
  if (!snap.is_today) flags.push(t('flag_not_today'))
  else {
    const staleAge = isNum(snap.stale_s) ? snap.stale_s : snap.age_s
    if (snap.stale && isNum(staleAge)) flags.push(staleAge < 60 ? t('flag_stale_sec', { v: staleAge }) : t('flag_stale_min', { v: Math.floor(staleAge / 60) }))
    if (!hb || !hb.fresh) flags.push(t('flag_loop'))
  }
  const warn = !snap.is_today || (isTrading && (snap.stale || !hb || !hb.fresh))
  const stateTip = [
    t('st_' + stateKey),
    '最近扫描 ' + dash(lastEval) + (isNum(snap.age_s) ? '（' + Math.floor(snap.age_s / 60) + ' 分前）' : ''),
    '心跳 ' + (hb ? dash(hb.ts) + (isNum(hb.age_s) ? '（' + hb.age_s + ' 秒前）' : '') : '—') + '｜pid ' + (hb ? dash(hb.pid) : '—'),
    '今日触发 ' + roundInt(today.n) + ' 次 / ' + roundInt(today.boards) + ' 板块',
  ].filter(Boolean).join(' · ')
  const doc = { state: { text: clip(t('st_' + stateKey), 60), tip: clip(stateTip, 200) }, items: items.slice(0, 24), time: clip(t('latest', { v: shownTime }), 40) }
  if (warn) doc.state.warn = true
  const flagText = clip(flags.join(' '), 120)
  if (flagText) doc.flags = flagText
  return doc
}

const REV_ZH = {
  title: '个股巡查', patrol: '个股', none: '无新线索', hit: '命中 {v} 只', closed: '休市', off: '离线', err: '有报错 {v}', last: '最近 {v}',
  zt: '涨停 {v}', dt: '炸板 {v}', big_up: '大涨 {v}', big_down: '急拉 {v}', cand: '候选 {v}', fetched: '抓取 {v}', unmapped: '漏归 {v}', pending: '待查 {v}', err_chip: '错误 {v}',
  line: '线', div: '分叉', lead: '{name} {code} {pct} {kind}', more: '+{v} 只', basis: '依据', quote: '引文', no_detail: '命中 {v} 只（明细缺失）',
  stale_min: '·停更 {v} 分', stale_sec: '·停更 {v} 秒', not_today: '·非当日', dead: '·loop 离线',
  tip_src: '数据源：D:\\股票\\股评\\盘中巡查\\<日期>\\台账_*.jsonl、线索_*.json、_loop_心跳.json · 15 秒自动刷新',
  tip_state: '个股盘中巡查：rev_intraday_loop.py 每 4 分钟一轮，源=tdx 实时四池 pools_latest（09:30–11:30/13:00–15:00）',
  tip_loop: 'loop 心跳 {hb}（pid {pid}，第 {rounds} 拍）· last_eval {last_eval} · 今日报警 {alerts} 次',
  tip_errors: '本轮 errors：{v}', tip_zt: '涨停：tdx 实时池（pools_latest）涨停池只数', tip_dt: '炸板：tdx 实时池 炸板池只数（触及涨停后打开）',
  tip_big_up: '大涨：tdx 实时池 5%+ 池只数（含涨停）', tip_big_down: '急拉：tdx 实时池 急拉池只数',
  tip_cand: '候选：本轮新进入候选的个股数', tip_fetched: '抓取：本轮实际抓取股吧页的候选数（默认每轮最多 3 只）',
  tip_unmapped: '漏归：本轮判定 local_unmapped 的候选数', tip_pending: '待查：本轮判定 unknown 的候选数',
}

export function transformRev(snap, timing) {
  const t = (key, vars) => interp(REV_ZH, key, vars)
  const s = snap && typeof snap === 'object' ? snap : {}
  const isTrading = timing ? tradingNow(timing.day, timing.minuteOfDay) : tradingNow()
  const loop = s.loop && typeof s.loop === 'object' ? s.loop : {}
  const tags = s.tags && typeof s.tags === 'object' ? s.tags : {}
  const leads = Array.isArray(s.leads) ? s.leads : []
  const leadsN = isNum(s.leads_n) ? s.leads_n : 0
  const errorsN = isNum(s.errors_n) ? s.errors_n : 0
  const roundInt = (v) => (isNum(v) ? String(Math.round(v)) : '—')
  let word
  if (!s.is_today) word = t('closed')
  else if (!loop.alive) word = t('off')
  else if (!loop.in_window) word = t('closed')
  else if (errorsN > 0) word = t('err', { v: errorsN })
  else if (leadsN > 0) word = t('hit', { v: leadsN })
  else word = t('none')
  const ts = typeof s.ts === 'string' ? s.ts : ''
  const hhmmss = ts.length >= 19 ? ts.slice(11, 19) : ts.length >= 16 ? ts.slice(11, 16) : '—'
  const shownTime = s.is_today ? hhmmss : ts.length >= 16 ? ts.slice(5, 10) + ' ' + ts.slice(11, 16) : '—'
  const items = []
  if (leadsN > 0) {
    if (!leads.length) items.push({ kind: 'lead', text: clipKeep(t('no_detail', { v: leadsN }), 160), tier: 1 })
    else {
      leads.slice(0, 2).forEach((l) => {
        const pct = isNum(l.pct) ? (l.pct >= 0 ? '+' : '') + l.pct.toFixed(1) + '%' : ''
        const kind = l.judge === 'line' ? t('line') : l.judge === 'divergent' ? t('div') : String(l.judge || '')
        const tipParts = [l.name + ' ' + l.code + ' ' + pct + ' ' + kind]
        if (l.note) tipParts.push(t('basis') + '：' + l.note)
        if (l.quote) tipParts.push(t('quote') + '：「' + l.quote + '」')
        const item = { kind: 'lead', text: clipKeep(t('lead', { name: l.name, code: l.code, pct, kind }), 160), tier: 1, tip: clipKeep(tipParts.join(' · '), 200) }
        if (isNum(l.pct)) item.tone = l.pct >= 0 ? 'plus' : 'minus'
        items.push(item)
      })
      if (leadsN > 2) items.push({ kind: 'lead', text: clipKeep(t('more', { v: leadsN - 2 }), 160), tier: 2 })
    }
  }
  items.push({ text: clipKeep(t('zt', { v: roundInt(tags.zt) }), 160), tone: 'plus', tier: 1, tip: t('tip_zt') })
  items.push({ text: clipKeep(t('dt', { v: roundInt(tags.dt) }), 160), tone: 'minus', tier: 1, tip: t('tip_dt') })
  items.push({ text: clipKeep(t('big_up', { v: roundInt(tags.big_up) }), 160), tone: 'plus', tier: 2, tip: t('tip_big_up') })
  items.push({ text: clipKeep(t('big_down', { v: roundInt(tags.big_down) }), 160), tone: 'minus', tier: 2, tip: t('tip_big_down') })
  items.push({ text: clipKeep(t('cand', { v: roundInt(s.candidates_n) }), 160), tier: 3, tip: t('tip_cand') })
  items.push({ text: clipKeep(t('fetched', { v: roundInt(s.fetched_n) }), 160), tier: 3, tip: t('tip_fetched') })
  items.push({ text: clipKeep(t('unmapped', { v: roundInt(s.unmapped_n) }), 160), tier: 2, tip: t('tip_unmapped') })
  items.push({ text: clipKeep(t('pending', { v: roundInt(s.pending_n) }), 160), tier: 2, tip: t('tip_pending') })
  if (errorsN > 0) items.push({ kind: 'lead', text: clipKeep(t('err_chip', { v: errorsN }), 160), tone: 'warn', tier: 1, tip: clipKeep(t('tip_errors', { v: (Array.isArray(s.errors) ? s.errors : []).join(' | ') }), 200) })
  const age = isNum(s.age_s) ? s.age_s : null
  const flags = []
  if (!s.is_today) flags.push(t('not_today'))
  else {
    if (s.stale && age !== null) flags.push(age < 60 ? t('stale_sec', { v: age }) : t('stale_min', { v: Math.floor(age / 60) }))
    if (!loop.alive) flags.push(t('dead'))
  }
  const warn = !s.is_today || (isTrading && (s.stale || !loop.alive))
  const loopTip = t('tip_loop', { hb: loop.hb_ts || '—', pid: loop.pid === null || loop.pid === undefined ? '—' : loop.pid, rounds: loop.rounds === null || loop.rounds === undefined ? '—' : loop.rounds, last_eval: loop.last_eval || '—', alerts: s.alerts === null || s.alerts === undefined ? '—' : s.alerts })
  const stateTip = [t('tip_state'), loopTip, t('tip_src')].filter(Boolean).join(' · ')
  const doc = { state: { text: clipKeep(t('patrol') + ' ' + word, 60), tip: clipKeep(stateTip, 200), warn }, items, time: clipKeep(t('last', { v: shownTime }), 40) }
  const flagText = flags.join(' ')
  if (flagText) doc.flags = clipKeep(flagText, 120)
  return doc
}

function failureDoc(title, error) {
  return {
    state: {
      text: clip(String(title || '巡查') + ' 暂不可用', 60),
      tip: clip(String((error && error.message) || error || 'invalid payload'), 200),
      warn: true,
    },
    items: [],
  }
}

export function buildFeed(options) {
  const builtinEntries = Array.isArray(options && options.builtinEntries) ? options.builtinEntries : []
  const rawByBuiltin = options && options.rawByBuiltin instanceof Map ? options.rawByBuiltin : new Map()
  const stateSummaries = Array.isArray(options && options.stateSummaries) ? options.stateSummaries : []
  const timing = options && options.timing
  const entries = []
  const seen = new Set()
  for (const entry of builtinEntries) {
    if (!entry || typeof entry.id !== 'string') continue
    const display = DISPLAY[entry.id]
    if (!display) continue
    const id = display.stripId
    if (seen.has(id)) continue
    seen.add(id)
    const title = clip(entry.title || display.title, 40)
    const raw = rawByBuiltin.get(entry.id)
    let doc
    try {
      if (!raw || typeof raw !== 'object') throw new Error((raw && raw.error) || 'invalid payload')
      if (raw.ok !== true) throw new Error(raw.error || 'invalid payload')
      doc = normalizeStripDoc(display.transform(raw, timing))
    } catch (error) {
      doc = failureDoc(title, error)
    }
    entries.push({ id, title, order: isNum(entry.order) ? entry.order : 100, doc })
  }
  for (const item of stateSummaries) {
    if (!item || typeof item.id !== 'string' || seen.has(item.id)) continue
    seen.add(item.id)
    const title = clip(item.title || item.id, 40)
    let doc
    try { doc = normalizeStripDoc(item.doc) } catch (error) { doc = failureDoc(title, error) }
    entries.push({ id: item.id, title, order: isNum(item.order) ? item.order : 100, doc })
  }
  entries.sort((a, b) => (a.order - b.order) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return { version: FEED_VERSION, entries }
}

function readResponseData(result) {
  if (result && result.ok === false) throw new Error('HTTP ' + result.status)
  if (result && typeof result.json === 'function') return result.json()
  if (result && typeof result === 'object') return result
  throw new Error('built-in handler returned no data')
}

function withTimeout(promise, ms) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('built-in snapshot timeout')), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

export function createStripFeed(options) {
  const stateFile = options.stateFile
  const builtinEntries = Array.isArray(options.builtinEntries) ? options.builtinEntries : []
  const readState = options.readState
  const summaries = options.summaries
  const pollMs = Number.isFinite(options.pollMs) && options.pollMs >= 1000 ? options.pollMs : FEED_POLL_MS
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs >= 100 ? options.timeoutMs : 8000
  const onUpdate = typeof options.onUpdate === 'function' ? options.onUpdate : () => {}
  const fetchBuiltin = typeof options.fetchBuiltin === 'function'
    ? options.fetchBuiltin
    : async (entry) => readResponseData(await entry.handler())
  let timer = null
  let running = false
  let inFlight = null
  let lastSerialized = ''
  let currentFeed = { version: FEED_VERSION, entries: [] }

  async function collect() {
    const tasks = builtinEntries.map(async (entry) => {
      try {
        const data = await withTimeout(Promise.resolve().then(() => fetchBuiltin(entry)), timeoutMs)
        return [entry.id, data]
      } catch (error) {
        return [entry.id, { ok: false, error: String((error && error.message) || error) }]
      }
    })
    const statePromise = readState ? Promise.resolve().then(() => readState(stateFile)).catch(() => ({ strips: {} })) : Promise.resolve({ strips: {} })
    const [state, pairs] = await Promise.all([statePromise, Promise.all(tasks)])
    const rawByBuiltin = new Map(pairs)
    const stateSummaries = summaries && typeof summaries === 'function' ? summaries(state) : []
    return buildFeed({ builtinEntries, rawByBuiltin, stateSummaries })
  }

  async function poll() {
    if (inFlight) return inFlight
    inFlight = (async () => {
      try {
        const feed = await collect()
        currentFeed = feed
        const serialized = JSON.stringify(feed)
        if (serialized !== lastSerialized) {
          lastSerialized = serialized
          try { onUpdate(feed) } catch { /* listener errors must not stop polling */ }
        }
        return feed
      } catch {
        return currentFeed
      } finally {
        inFlight = null
      }
    })()
    return inFlight
  }

  function start() {
    if (running) return
    running = true
    void poll()
    timer = setInterval(() => { if (running) void poll() }, pollMs)
  }

  function stop() {
    running = false
    if (timer) clearInterval(timer)
    timer = null
  }

  return {
    start,
    stop,
    poll,
    current: () => currentFeed,
    isRunning: () => running,
    resetSerial: () => { lastSerialized = '' },
  }
}
