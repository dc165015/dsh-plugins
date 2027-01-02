/**
 * Dispatch auto-follow (2.12.0): the group-chat shell around sec.py dispatch.
 *
 * sec.py owns 交接簿.json and is the only writer. This module never reads or
 * writes that ledger directly: every mutation and every sweep goes through the
 * CLI (`<python> -X utf8 <secDir>/sec.py <cmd> ... --json`). The plugin keeps
 * only its own dedupe bookkeeping in $DSH_HOME/group-chat/dispatch-state.json.
 */
import { execFile } from 'node:child_process'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { HUMAN_SESSION } from './store.js'

export const DISPATCH_ORIGIN = 'dispatch'
export const DISPATCH_STATE_VERSION = 1
const DAY_MS = 24 * 60 * 60 * 1000
const MINUTE_TEXT = /^([01]\d|2[0-3]):[0-5]\d$/
const QUIET_TEXT = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/

export class DispatchError extends Error {
  constructor(code, detail = '', meta) {
    super(`${code}: ${detail}`)
    this.name = 'DispatchError'
    this.code = code
    this.detail = detail
    this.meta = meta
  }
}

export function oneLine(value, max = 240) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

export function formatLocalDate(ms) {
  const d = new Date(ms)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export function formatLocalMinute(ms) {
  const d = new Date(ms)
  const p = (n) => String(n).padStart(2, '0')
  return `${formatLocalDate(ms)} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export function parseQuietRange(text) {
  if (typeof text !== 'string') return undefined
  const m = QUIET_TEXT.exec(text.trim())
  if (!m) return undefined
  return { start: Number(m[1]) * 60 + Number(m[2]), end: Number(m[3]) * 60 + Number(m[4]) }
}

/** Whether local wall-clock time falls in quietHours (supports a range crossing midnight). */
export function isQuiet(nowMs, quietHours) {
  const range = parseQuietRange(quietHours)
  if (!range) return false
  const d = new Date(nowMs)
  const minute = d.getHours() * 60 + d.getMinutes()
  if (range.start === range.end) return false
  return range.start < range.end
    ? minute >= range.start && minute < range.end
    : minute >= range.start || minute < range.end
}

export function isWorkday(nowMs) {
  const day = new Date(nowMs).getDay()
  return day >= 1 && day <= 5
}

/** Parse the 人员名单.md `主会话 id` line into alias<->session maps. */
export function parseRoster(text) {
  const aliasToSession = new Map()
  const sessionToAlias = new Map()
  const lines = String(text ?? '').split(/\r?\n/)
  let rosterLine = ''
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (!/主会话\s*id/u.test(line)) continue
    if (/`session-[0-9a-f-]+`/u.test(line)) { rosterLine = line; break }
    for (let j = i + 1; j < lines.length; j += 1) {
      const next = lines[j].trim()
      if (!next) continue
      if (/^#{1,6}\s/u.test(next) || next.startsWith('<!--')) break
      rosterLine = next
      break
    }
    if (rosterLine) break
  }
  for (const part of rosterLine.split(/[；;]/u)) {
    const match = /^\s*([\p{L}\p{N}_-]+)\s+`(session-[0-9a-f-]+)`/u.exec(part)
    if (!match) continue
    const alias = match[1]
    const sessionId = match[2]
    if (!aliasToSession.has(alias)) aliasToSession.set(alias, sessionId)
    if (!sessionToAlias.has(sessionId)) sessionToAlias.set(sessionId, alias)
  }
  return { aliasToSession, sessionToAlias, rosterLine }
}

export function buildDispatchText(dispatch) {
  const lines = [`[派单 ${dispatch.id}]`, `责任人：@${dispatch.to}`, `任务：${oneLine(dispatch.task, 500)}`]
  if (dispatch.input) lines.push(`输入：${oneLine(dispatch.input, 500)}`)
  if (dispatch.acceptance) lines.push(`验收：${oneLine(dispatch.acceptance, 500)}`)
  lines.push(`时限：${dispatch.due_at || dispatch.due || '未指定'}`)
  lines.push('回执要求：收到本通知后请调用 session_notice_ack 回执；回执只表示收到，不代表任务完成。完成时请调用 group_talk_dispatch_update 提交状态与 evidence。')
  return lines.join('\n')
}

function chunkArray(list, size) {
  const out = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

function errorResult(error) {
  if (error instanceof DispatchError) return { ok: false, error: error.code, detail: error.detail || '' }
  return { ok: false, error: 'sec_failed', detail: String(error?.message ?? error ?? '').slice(0, 300) }
}

function defaultState() {
  return { version: DISPATCH_STATE_VERSION, dispatches: {}, digestDate: '', quietDeferred: {}, errorNotified: {} }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function makeDefaultRunner(config) {
  const script = join(config.secDir, 'sec.py')
  return (args) => new Promise((resolve, reject) => {
    execFile(config.python, ['-X', 'utf8', script, ...args, '--json'], {
      cwd: config.workspace,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      timeout: 30000,
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      const out = String(stdout ?? '').trim()
      const errOut = String(stderr ?? '').trim()
      let parsed
      const rows = out.split(/\r?\n/).filter((row) => row.trim() !== '')
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        try { parsed = JSON.parse(rows[i]); break } catch {}
      }
      const detail = (errOut || (isPlainObject(parsed) ? String(parsed.error ?? '') : '')).slice(0, 300)
      if (error) {
        if (isPlainObject(parsed) && parsed.ok === false) {
          reject(new DispatchError(parsed.error || 'sec_failed', detail, parsed))
        } else {
          reject(new DispatchError(parsed?.error || 'sec_failed', detail || String(error.message ?? error).slice(0, 300), parsed))
        }
        return
      }
      if (parsed === undefined) { reject(new DispatchError('sec_failed', out.slice(0, 300) || 'empty sec.py output')); return }
      if (isPlainObject(parsed) && parsed.ok === false) { reject(new DispatchError(parsed.error || 'sec_failed', detail, parsed)); return }
      resolve(parsed)
    })
  })
}

export function defaultDispatchStateFile() {
  const home = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh')
  return join(home, 'group-chat', 'dispatch-state.json')
}

export class DispatchService {
  constructor({ config, store, notices, now = () => Date.now(), log = () => {}, stateFile, rosterFile, runner, humanSession = HUMAN_SESSION } = {}) {
    this.config = config || {}
    this.store = store
    this.notices = notices
    this.now = now
    this.log = log
    this.humanSession = humanSession
    this.stateFile = stateFile || defaultDispatchStateFile()
    this.rosterFile = rosterFile || join(this.config.workspace || '.', '人员名单.md')
    this.runCli = runner || makeDefaultRunner({
      python: this.config.python || 'python',
      secDir: this.config.secDir || '',
      workspace: this.config.workspace || process.cwd(),
    })
    this.state = undefined
  }

  async #ensureState() {
    if (this.state !== undefined) return this.state
    let parsed
    try {
      const text = await readFile(this.stateFile, 'utf8')
      parsed = JSON.parse(text)
    } catch (error) {
      if (error?.code !== 'ENOENT') this.log(`could not read dispatch state ${this.stateFile}`, error)
      this.state = defaultState()
      return this.state
    }
    const base = defaultState()
    if (isPlainObject(parsed)) {
      if (isPlainObject(parsed.dispatches)) base.dispatches = parsed.dispatches
      if (typeof parsed.digestDate === 'string') base.digestDate = parsed.digestDate
      if (isPlainObject(parsed.quietDeferred)) base.quietDeferred = parsed.quietDeferred
      if (isPlainObject(parsed.errorNotified)) base.errorNotified = parsed.errorNotified
    }
    this.state = base
    return this.state
  }

  async #saveState() {
    const state = await this.#ensureState()
    try {
      await mkdir(dirname(this.stateFile), { recursive: true })
      const tmp = `${this.stateFile}.${process.pid}.tmp`
      await writeFile(tmp, JSON.stringify(state, null, 2), 'utf8')
      await rename(tmp, this.stateFile)
    } catch (error) {
      this.log(`could not persist dispatch state ${this.stateFile}`, error)
    }
  }

  async #loadRoster() {
    let text
    try {
      text = await readFile(this.rosterFile, 'utf8')
    } catch (error) {
      throw new DispatchError('roster_read_failed', `${this.rosterFile}: ${String(error?.message ?? error)}`.slice(0, 300))
    }
    return parseRoster(text)
  }

  /** Caller session id -> alias. Unknown/absent returns undefined (default deny). */
  async aliasOf(sessionId) {
    if (sessionId === this.humanSession || sessionId === 'human') return 'human'
    if (typeof sessionId !== 'string' || sessionId === '') return undefined
    const roster = await this.#loadRoster()
    const direct = roster.sessionToAlias.get(sessionId)
    if (direct) return direct
    const groups = this.store?.state?.groups
    if (isPlainObject(groups)) {
      for (const group of Object.values(groups)) {
        const members = Array.isArray(group?.members) ? group.members : []
        const found = members.find((member) => member?.sessionId === sessionId)
        if (found?.alias) return String(found.alias)
      }
    }
    return undefined
  }

  async sessionOfAlias(alias) {
    const value = typeof alias === 'string' ? alias.trim() : ''
    if (!value) return undefined
    if (value === 'human' || value === this.humanSession) return this.humanSession
    const roster = await this.#loadRoster()
    return roster.aliasToSession.get(value)
  }

  async create(args = {}, callerSessionId) {
    let callerAlias
    try { callerAlias = await this.aliasOf(callerSessionId) } catch (error) { return errorResult(error) }
    if (callerAlias !== 'sec' && callerAlias !== 'human') return { ok: false, error: 'not-authorised' }
    const to = typeof args.to === 'string' ? args.to.trim() : ''
    const task = typeof args.task === 'string' ? args.task.trim() : ''
    if (!to || !task) return { ok: false, error: 'bad_request', detail: 'to and task are required' }
    const priority = args.priority === undefined || args.priority === null || args.priority === '' ? '中' : String(args.priority).trim()
    if (!['高', '中', '低'].includes(priority)) return { ok: false, error: 'bad_priority', detail: 'priority must be 高, 中 or 低' }
    let assigneeSession
    try { assigneeSession = await this.sessionOfAlias(to) } catch (error) { return errorResult(error) }
    if (!assigneeSession) return { ok: false, error: 'assignee_session_not_found', to, hint: `run sec.py member ${to}` }
    const cli = ['dispatch', '--to', to, '--task', task]
    if (typeof args.input === 'string' && args.input.trim()) cli.push('--input', args.input.trim())
    if (typeof args.accept === 'string' && args.accept.trim()) cli.push('--accept', args.accept.trim())
    if (typeof args.due === 'string' && args.due.trim()) cli.push('--due', args.due.trim())
    cli.push('--priority', priority)
    let created
    try { created = await this.runCli(cli) } catch (error) { return errorResult(error) }
    const dispatch = isPlainObject(created?.dispatch) ? created.dispatch : created
    if (!dispatch || typeof dispatch.id !== 'string' || dispatch.id === '') {
      return { ok: false, error: 'sec_failed', detail: 'sec.py dispatch returned no dispatch id' }
    }
    let notice
    try {
      notice = await this.notices.send(DISPATCH_ORIGIN, {
        to: assigneeSession,
        message: buildDispatchText(dispatch),
        priority,
        receipt: true,
        dispatchId: dispatch.id,
        dispatchIds: [dispatch.id],
        kind: 'dispatch',
      })
    } catch (error) {
      this.log(`dispatch notice failed for ${dispatch.id}`, error)
      return { ok: false, error: 'notice_failed', detail: String(error?.message ?? error).slice(0, 300), id: dispatch.id, note: 'dispatch created but notice delivery failed' }
    }
    const noticeId = notice?.notice_id ?? notice?.noticeId ?? notice?.id
    try {
      await this.runCli(['dispatch-link', '--id', dispatch.id, '--notice-id', String(noticeId ?? ''), '--session', assigneeSession])
    } catch (error) {
      const r = errorResult(error)
      return { ok: false, error: r.error, detail: r.detail, id: dispatch.id, noticeId, note: 'dispatch created and notice delivered but dispatch-link failed' }
    }
    return { ok: true, id: dispatch.id, to: dispatch.to ?? to, assigneeSession, noticeId, dueAt: dispatch.due_at ?? dispatch.due ?? null }
  }

  async update(args = {}, callerSessionId) {
    const id = typeof args.id === 'string' ? args.id.trim() : ''
    if (!id) return { ok: false, error: 'bad_request', detail: 'id is required' }
    let callerAlias
    try { callerAlias = await this.aliasOf(callerSessionId) } catch (error) { return errorResult(error) }
    if (!callerAlias) return { ok: false, error: 'not-authorised' }
    let item
    try {
      const listed = await this.runCli(['dispatch-list', '--limit', '10000'])
      item = (Array.isArray(listed?.items) ? listed.items : []).find((entry) => entry?.id === id)
    } catch (error) { return errorResult(error) }
    if (!item) return { ok: false, error: 'dispatch_not_found', id }
    if (!(callerAlias === 'sec' || callerAlias === 'human' || callerAlias === item.to)) return { ok: false, error: 'not-authorised' }
    const cli = ['dispatch-update', '--id', id]
    const pairs = [['status', '--status'], ['result', '--result'], ['evidence', '--evidence'], ['blocked_reason', '--blocked-reason'], ['blockedReason', '--blocked-reason']]
    const used = new Set()
    for (const [key, flag] of pairs) {
      if (used.has(flag)) continue
      const value = args[key]
      if (value === undefined || value === null) continue
      used.add(flag)
      cli.push(flag, String(value))
    }
    let updated
    try { updated = await this.runCli(cli) } catch (error) { return errorResult(error) }
    const d = isPlainObject(updated?.dispatch) ? updated.dispatch : updated
    const out = { ok: true, id }
    const status = d?.status ?? item.status
    if (status !== undefined) out.status = status
    const dueAt = d?.due_at ?? item.due_at
    if (dueAt !== undefined) out.due_at = dueAt
    if (d?.closed_at !== undefined) out.closed_at = d.closed_at
    return out
  }

  async list(args = {}) {
    const cli = ['dispatch-list']
    if (typeof args.to === 'string' && args.to.trim()) cli.push('--to', args.to.trim())
    if (typeof args.status === 'string' && args.status.trim()) cli.push('--status', args.status.trim())
    if (args.overdue === true) cli.push('--overdue')
    if (args.due_today === true) cli.push('--due-today')
    if (args.waiting_ack === true) cli.push('--waiting-ack')
    if (args.limit !== undefined && args.limit !== null && args.limit !== '') {
      const limit = Number(args.limit)
      if (Number.isInteger(limit) && limit > 0) cli.push('--limit', String(limit))
    }
    let listed
    try { listed = await this.runCli(cli) } catch (error) { return errorResult(error) }
    const items = (Array.isArray(listed?.items) ? listed.items : []).map((item) => ({
      id: item.id ?? null,
      to: item.to ?? null,
      status: item.status ?? null,
      priority: item.priority ?? null,
      due_at: item.due_at ?? null,
      overdue: item.overdue === true,
      overdue_min: Number.isFinite(item.overdue_min) ? item.overdue_min : null,
      minutes_to_due: Number.isFinite(item.minutes_to_due) ? item.minutes_to_due : null,
      delivered_at: item.delivered_at ?? null,
      ack_at: item.ack_at ?? null,
      blocked_reason: item.blocked_reason ? oneLine(item.blocked_reason, 200) : null,
      task: item.task ? oneLine(item.task, 120) : null,
      acceptance: item.acceptance ? oneLine(item.acceptance, 120) : null,
    }))
    return { ok: true, count: Number.isFinite(listed?.count) ? listed.count : items.length, items }
  }

  async ackNotice(dispatchId) {
    if (typeof dispatchId !== 'string' || dispatchId.trim() === '') return { ok: false, error: 'bad_request' }
    try {
      await this.runCli(['dispatch-ack', '--id', dispatchId.trim()])
      return { ok: true, id: dispatchId.trim() }
    } catch (error) {
      const r = errorResult(error)
      this.log(`dispatch-ack failed for ${dispatchId}: ${r.error} ${r.detail}`)
      await this.recordError('ack_failed', `${dispatchId} ${r.error} ${r.detail || ''}`)
      return r
    }
  }

  async recordError(key, detail) {
    const state = await this.#ensureState()
    const today = formatLocalDate(this.now())
    if (state.errorNotified[key] === today) {
      this.log(`dispatch error (already notified today) ${key}: ${oneLine(detail, 300)}`)
      return
    }
    state.errorNotified[key] = today
    await this.#saveState()
    this.log(`dispatch error ${key}: ${oneLine(detail, 300)}`)
    try {
      const secSession = await this.sessionOfAlias('sec')
      if (!secSession) return
      await this.notices.send(DISPATCH_ORIGIN, {
        to: secSession,
        message: `[dispatch 错误] ${key}: ${oneLine(detail || '', 300)}`,
        priority: '中',
        receipt: false,
        kind: 'dispatch-error',
      })
    } catch (error) {
      this.log(`could not notify sec of dispatch error ${key}`, error)
    }
  }

  async #targetSessionOf(item, alias) {
    const stored = item?.assignee_session
    if (typeof stored === 'string' && stored.startsWith('session-')) return stored
    try { return await this.sessionOfAlias(alias) } catch (error) { this.log(`could not resolve dispatch target @${alias}`, error); return undefined }
  }

  /** Maintenance pass: one sweep, dedupe against the local state file, send via notices. */
  async runSweep() {
    const nowMs = this.now()
    let sweep
    try {
      sweep = await this.runCli([
        'dispatch-sweep',
        '--remind-before', String(this.config.remindBeforeMin),
        '--now', formatLocalMinute(nowMs),
      ])
    } catch (error) {
      const r = errorResult(error)
      await this.recordError('sweep_failed', `${r.error} ${r.detail || ''}`)
      return r
    }
    const state = await this.#ensureState()
    const rawBuckets = isPlainObject(sweep?.buckets) ? sweep.buckets : {}
    const buckets = {
      overdue: Array.isArray(rawBuckets.overdue) ? rawBuckets.overdue.filter((id) => typeof id === 'string') : [],
      due_soon: Array.isArray(rawBuckets.due_soon) ? rawBuckets.due_soon.filter((id) => typeof id === 'string') : [],
      due_today: Array.isArray(rawBuckets.due_today) ? rawBuckets.due_today.filter((id) => typeof id === 'string') : [],
      waiting_ack: Array.isArray(rawBuckets.waiting_ack) ? rawBuckets.waiting_ack.filter((id) => typeof id === 'string') : [],
      blocked: Array.isArray(rawBuckets.blocked) ? rawBuckets.blocked.filter((id) => typeof id === 'string') : [],
      nodue: Array.isArray(rawBuckets.nodue) ? rawBuckets.nodue.filter((id) => typeof id === 'string') : [],
    }
    const items = Array.isArray(sweep?.items) ? sweep.items.filter((item) => item && typeof item.id === 'string') : []
    const byId = new Map(items.map((item) => [item.id, item]))
    const openIds = new Set(items.map((item) => item.id))
    let dirty = false
    for (const key of Object.keys(state.dispatches)) if (!openIds.has(key)) { delete state.dispatches[key]; dirty = true }
    for (const key of Object.keys(state.quietDeferred)) if (!openIds.has(key)) { delete state.quietDeferred[key]; dirty = true }
    const blockedIds = new Set(buckets.blocked)
    const nodueIds = new Set(buckets.nodue)
    const skipNudge = (item) => blockedIds.has(item.id) || nodueIds.has(item.id) || item.status === 'blocked' || Boolean(item.ack_at || item.ackAt)
    const nudgeDue = (id) => {
      const entry = state.dispatches[id]
      const last = entry?.lastNudgeAt ? Date.parse(entry.lastNudgeAt) : NaN
      return !Number.isFinite(last) || nowMs - last >= this.config.remindEveryMin * 60000
    }
    const dueSoonItems = buckets.due_soon.map((id) => byId.get(id)).filter((item) => item && !skipNudge(item))
    const overdueItems = buckets.overdue.map((id) => byId.get(id)).filter((item) => item && !skipNudge(item))
    const reminders = []
    const escalations = []
    for (const item of dueSoonItems) if (nudgeDue(item.id)) reminders.push({ item, kind: 'due_soon', priority: '中' })
    for (const item of overdueItems) {
      if (nudgeDue(item.id)) reminders.push({ item, kind: 'overdue', priority: '高' })
      const entry = state.dispatches[item.id]
      const lastEsc = entry?.lastEscalatedAt ? Date.parse(entry.lastEscalatedAt) : NaN
      if (Number(item.overdue_min) > this.config.escalateAfterMin && (!Number.isFinite(lastEsc) || nowMs - lastEsc >= DAY_MS)) escalations.push(item)
    }
    if (isQuiet(nowMs, this.config.quietHours)) {
      for (const r of reminders) { state.quietDeferred[r.item.id] = true; dirty = true }
      for (const item of escalations) { state.quietDeferred[item.id] = true; dirty = true }
      if (dirty) await this.#saveState()
      return { ok: true, quiet: true, sent: 0, reminders: reminders.length, escalations: escalations.length }
    }
    let sent = 0
    const groups = new Map()
    if (this.config.perPersonMerge) {
      for (const candidate of reminders) {
        const key = String(candidate.item.to ?? '')
        if (!groups.has(key)) groups.set(key, [])
        groups.get(key).push(candidate)
      }
    } else {
      reminders.forEach((candidate, index) => groups.set(`#${index}`, [candidate]))
    }
    for (const group of groups.values()) {
      for (const part of chunkArray(group, 10)) {
        const alias = String(part[0].item.to ?? '')
        const targetSession = await this.#targetSessionOf(part[0].item, alias)
        const ids = part.map((entry) => entry.item.id)
        if (!targetSession) {
          await this.recordError(`session:${alias}`, `assignee session not found for ${ids.join(',')}`)
          continue
        }
        const text = buildReminderText(part)
        const priority = part.some((entry) => entry.kind === 'overdue') ? '高' : '中'
        try {
          await this.notices.send(DISPATCH_ORIGIN, {
            to: targetSession,
            message: text,
            priority,
            receipt: true,
            dispatchId: ids[0],
            dispatchIds: ids,
            kind: 'dispatch-reminder',
          })
        } catch (error) {
          this.log(`dispatch reminder failed for ${ids.join(',')}`, error)
          await this.recordError(`notice:${alias}`, `${ids.join(',')} ${String(error?.message ?? error).slice(0, 200)}`)
          continue
        }
        sent += 1
        for (const id of ids) {
          const entry = state.dispatches[id] || (state.dispatches[id] = {})
          entry.lastNudgeAt = new Date(nowMs).toISOString()
          entry.nudges = (Number(entry.nudges) || 0) + 1
          dirty = true
        }
      }
    }
    for (const part of chunkArray(escalations, 10)) {
      let secSession
      try { secSession = await this.sessionOfAlias('sec') } catch (error) { this.log('could not resolve sec for dispatch escalation', error) }
      if (!secSession) { await this.recordError('sec_session_missing', 'sec alias not found in roster'); continue }
      try {
        await this.notices.send(DISPATCH_ORIGIN, {
          to: secSession,
          message: buildEscalationText(part, this.config.escalateAfterMin),
          priority: '高',
          receipt: false,
          kind: 'dispatch-escalation',
        })
      } catch (error) {
        this.log('dispatch escalation send failed', error)
        await this.recordError('escalation_failed', String(error?.message ?? error).slice(0, 200))
        continue
      }
      sent += 1
      for (const item of part) {
        const entry = state.dispatches[item.id] || (state.dispatches[item.id] = {})
        entry.lastEscalatedAt = new Date(nowMs).toISOString()
        entry.escalations = (Number(entry.escalations) || 0) + 1
        dirty = true
      }
    }
    const today = formatLocalDate(nowMs)
    const nowTime = formatLocalMinute(nowMs).slice(11, 16)
    if (isWorkday(nowMs) && nowTime >= this.config.digestAt && state.digestDate !== today) {
      const dueTodayIds = buckets.due_today
      const overdueIds = buckets.overdue
      const waitingIds = buckets.waiting_ack
      const allZero = dueTodayIds.length === 0 && overdueIds.length === 0 && waitingIds.length === 0
      if (allZero) {
        state.digestDate = today
        state.quietDeferred = {}
        dirty = true
      } else {
        let secSession
        try { secSession = await this.sessionOfAlias('sec') } catch (error) { this.log('could not resolve sec for dispatch digest', error) }
        if (!secSession) {
          await this.recordError('sec_session_missing', 'sec alias not found in roster')
        } else {
          try {
            await this.notices.send(DISPATCH_ORIGIN, {
              to: secSession,
              message: buildDigestText(today, { dueTodayIds, overdueIds, waitingIds, deferredIds: Object.keys(state.quietDeferred) }),
              priority: '中',
              receipt: false,
              kind: 'dispatch-digest',
            })
            state.digestDate = today
            state.quietDeferred = {}
            dirty = true
            sent += 1
          } catch (error) {
            this.log('dispatch digest send failed', error)
            await this.recordError('digest_failed', String(error?.message ?? error).slice(0, 200))
          }
        }
      }
    }
    if (dirty) await this.#saveState()
    return { ok: true, quiet: false, sent, reminders: reminders.length, escalations: escalations.length }
  }
}

function buildReminderText(candidates) {
  const lines = [candidates.some((entry) => entry.kind === 'overdue') ? '[dispatch 催办]' : '[dispatch 到期提醒]']
  if (candidates.length === 1) {
    const { item, kind } = candidates[0]
    if (kind === 'overdue') lines.push(`${item.id} 已逾期 ${Number(item.overdue_min) || 0} 分钟（到期 ${item.due_at}，责任人 @${item.to}）`)
    else lines.push(`${item.id} 即将到期：到期 ${item.due_at}（责任人 @${item.to}）`)
    if (item.task) lines.push(`任务：${oneLine(item.task, 120)}`)
  } else {
    lines.push(`共 ${candidates.length} 条待处理：`)
    for (const { item, kind } of candidates) {
      lines.push(kind === 'overdue'
        ? `- ${item.id}（@${item.to}）已逾期 ${Number(item.overdue_min) || 0} 分钟，到期 ${item.due_at}`
        : `- ${item.id}（@${item.to}）到期 ${item.due_at}`)
    }
  }
  lines.push('回执：收到请调用 session_notice_ack；完成后用 group_talk_dispatch_update 提交 evidence。')
  return lines.join('\n')
}

function buildEscalationText(items, escalateAfterMin) {
  const lines = [`[dispatch 升级] 逾期超过 ${escalateAfterMin} 分钟未处理（共 ${items.length} 条）：`]
  for (const item of items.slice(0, 10)) {
    lines.push(`- ${item.id} → @${item.to}，到期 ${item.due_at}，逾期 ${Number(item.overdue_min) || 0} 分钟`)
  }
  lines.push('请 sec 关注。')
  return lines.join('\n')
}

function buildDigestText(today, { dueTodayIds, overdueIds, waitingIds, deferredIds }) {
  const list = (ids, max) => (ids.length === 0 ? '无' : ids.slice(0, max).join(', '))
  const lines = [
    `【dispatch 日汇总】${today}`,
    `今日到期 ${dueTodayIds.length}：${list(dueTodayIds, 20)}`,
    `逾期 ${overdueIds.length}：${list(overdueIds, 20)}`,
    `等待回执 ${waitingIds.length}：${list(waitingIds, 20)}`,
  ]
  if (deferredIds.length > 0) lines.push(`静默期间顺延：${list(deferredIds, 10)}`)
  return lines.join('\n')
}
