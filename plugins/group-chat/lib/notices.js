/**
 * One-session-to-one-session notices with an explicit priority ladder and a
 * receipt deadline. The envelope is a plain user message so it survives other
 * session consumers untouched; the group-chat and session-queue-badge clients
 * recognise its leading line for display.
 */
import { randomUUID } from 'node:crypto'
import { GroupError } from './store.js'

export const NOTICE_LABEL = '【别的会话发给我的任务】'
export const NOTICE_PRIORITY_LABELS = ['极高', '高', '中', '低', '极低']
export const NOTICE_PRIORITY_KEYS = {
  极高: 'urgent',
  高: 'high',
  中: 'medium',
  低: 'low',
  极低: 'min',
}
export const NOTICE_DEFAULT_PRIORITY = '中'
export const NOTICE_DEFAULT_RECEIPT_MINUTES = 30
export const NOTICE_MAX_TEXT = 12000

const NOTICE_STATUSES = new Set(['pending', 'held', 'queued', 'steered', 'acked', 'failed', 'expired'])

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function fold(value) {
  return String(value ?? '').trim().toLocaleLowerCase()
}

function oneLine(value, max = 240) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

function formatAt(ms) {
  return new Date(ms).toISOString()
}

function messageText(message) {
  if (!isObject(message) || !Array.isArray(message.content)) return ''
  return message.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
}

/** Deep-freeze a newly built message tree, matching the Session store's input contract. */
function freezeMessage(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) freezeMessage(child)
  }
  return value
}

function makeMessage(text, fromSessionId) {
  const message = {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    // Use the ordinary user source so the existing queue-badge batch hook sees
    // these rows; the envelope itself marks them as peer-authored.
    source: { kind: 'user' },
  }
  return freezeMessage(message)
}

function priorityLabelOf(notice) {
  return notice.priorityLabel ?? NOTICE_PRIORITY_LABELS.find((label) => NOTICE_PRIORITY_KEYS[label] === notice.priority) ?? '中'
}

function rankOfMessage(message) {
  const text = messageText(message)
  if (!text.startsWith(NOTICE_LABEL)) return undefined
  const match = /^优先级：(极高|高|中|低|极低)\s*$/m.exec(text)
  return match ? match[1] : undefined
}

/** Whether a queued row looks like a direct human turn rather than a peer envelope. */
function isDirectHumanMessage(message) {
  const text = messageText(message).trimStart()
  if (!text) return true
  return !/^(?:【(?:群聊|转达|传话回复|别的会话发给我的任务|通知回执|回执超时|通知回执|选题卡|签批|待签批|审批|提醒|Task\b|Topic[ -]?Card)[^】]*】|\[topic[ -]?card\])/i.test(text)
}

/** Build the exact text block placed in the target conversation. */
export function buildNoticeEnvelope(notice) {
  const lines = [
    NOTICE_LABEL,
    `通知编号：${notice.id}`,
    `来自：@${notice.fromTitle || notice.fromSessionId}（${notice.fromSessionId}）`,
    `优先级：${priorityLabelOf(notice)}`,
  ]
  if (notice.receipt !== false) {
    lines.push(`回执截止：${formatAt(notice.receiptByAt)}`)
    lines.push(`回执：收到本通知后请调用 session_notice_ack({"noticeId":"${notice.id}"})；回执只表示收到，不代表任务完成。`)
  }
  lines.push(`正文：${notice.text}`)
  return lines.join('\n')
}

/** A timeout nudge sent to the origin session; no notice/receipt loop is created for it. */
export function buildTimeoutEnvelope(notice, now) {
  return [
    '【回执超时】',
    `通知编号：${notice.id}`,
    `接收会话：@${notice.toTitle || notice.toSessionId}（${notice.toSessionId}）`,
    `回执截止：${formatAt(notice.receiptByAt)}`,
    `超时时间：${formatAt(now)}`,
    `原通知：${oneLine(notice.text, 300)}`,
    '该通知尚未回执；未回执不代表任务失败。',
  ].join('\n')
}

/** A receipt delivered back to the origin session. */
export function buildReceiptEnvelope(notice, now, late) {
  return [
    '【通知回执】',
    `通知编号：${notice.id}`,
    `来自：@${notice.toTitle || notice.toSessionId}（${notice.toSessionId}）`,
    `状态：${late ? '超时后回执' : '已回执'}`,
    `时间：${formatAt(now)}`,
    `原通知：${oneLine(notice.text, 300)}`,
  ].join('\n')
}

function dispatchFieldsOf(notice) {
  const out = {}
  if (typeof notice?.dispatchId === 'string' && notice.dispatchId !== '') out.dispatchId = notice.dispatchId
  if (Array.isArray(notice?.dispatchIds) && notice.dispatchIds.length > 0) out.dispatchIds = notice.dispatchIds.filter((entry) => typeof entry === 'string')
  return out
}

/** Normalize one stored record; isolated so a malformed notice never blocks start-up. */
export function normalizeNotice(raw) {
  if (!isObject(raw)) return undefined
  if (typeof raw.id !== 'string' || raw.id.length === 0) return undefined
  if (typeof raw.toSessionId !== 'string' || raw.toSessionId.length === 0) return undefined
  if (typeof raw.fromSessionId !== 'string' || raw.fromSessionId.length === 0) return undefined
  if (typeof raw.text !== 'string') return undefined
  const priority = Object.values(NOTICE_PRIORITY_KEYS).includes(raw.priority)
    ? raw.priority
    : NOTICE_PRIORITY_KEYS[NOTICE_DEFAULT_PRIORITY] ?? 'medium'
  const status = NOTICE_STATUSES.has(raw.status) ? raw.status : 'queued'
  const value = {
    id: raw.id,
    fromSessionId: raw.fromSessionId,
    toSessionId: raw.toSessionId,
    text: raw.text,
    priority,
    priorityLabel: priorityLabelOf({ ...raw, priority }),
    receipt: raw.receipt !== false,
    createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : 0,
    receiptByAt: Number.isFinite(raw.receiptByAt) ? raw.receiptByAt : 0,
    status,
  }
  for (const key of ['fromTitle', 'toTitle', 'messageId', 'lastError', 'dispatchId', 'kind']) {
    if (typeof raw[key] === 'string') value[key] = raw[key]
  }
  if (Array.isArray(raw.dispatchIds)) {
    value.dispatchIds = raw.dispatchIds.filter((entry) => typeof entry === 'string' && entry !== '').slice(0, 10)
  }
  for (const key of ['deliveredAt', 'ackAt', 'timeoutNotifiedAt']) {
    if (Number.isFinite(raw[key])) value[key] = raw[key]
  }
  if (typeof raw.receiptDelivered === 'boolean') value.receiptDelivered = raw.receiptDelivered
  return value
}

export class SessionNoticeService {
  constructor({ store, ctx, sessions = async () => [], log = () => {}, now = () => Date.now() }) {
    this.store = store
    this.ctx = ctx
    this.sessions = sessions
    this.log = log
    this.now = now
  }

  #controller() {
    const ctx = this.ctx
    if (typeof ctx?.get === 'function') {
      const found = ctx.get('sessionController')
      if (found) return found
    }
    return ctx?.sessionController
  }

  #agents() {
    const ctx = this.ctx
    if (ctx?.agents) return ctx.agents
    if (typeof ctx?.get === 'function') return ctx.get('agents')
    return undefined
  }

  async #visible() {
    try {
      return await this.sessions()
    } catch (error) {
      this.log('could not list sessions for a notice', error)
      return []
    }
  }

  async #resolveTarget(to) {
    const value = typeof to === 'string' ? to.trim() : ''
    if (!value) throw new GroupError('notice-invalid-target', 'to must contain a session id or a session title.')
    const items = await this.#visible()
    const byId = items.find((item) => item.sessionId === value)
    if (byId) return { sessionId: byId.sessionId, title: byId.title || byId.sessionId }
    const matches = items.filter((item) => fold(item.title) === fold(value))
    if (matches.length === 0) {
      throw new GroupError('notice-session-not-found', `No visible ordinary session matches "${value}".`, { params: { value } })
    }
    if (matches.length > 1) {
      throw new GroupError('notice-session-ambiguous', `Several sessions match "${value}"; pass the session id.`, { detail: matches.slice(0, 8).map((item) => `${item.title} [${item.sessionId}]`).join(', ') })
    }
    return { sessionId: matches[0].sessionId, title: matches[0].title || matches[0].sessionId }
  }

  async #sessionTitle(sessionId) {
    const found = (await this.#visible()).find((item) => item.sessionId === sessionId)
    return found?.title || sessionId
  }

  async #resolveAgent(sessionId) {
    const controller = this.#controller()
    if (!controller || typeof controller.resolveAgent !== 'function') {
      throw new GroupError('notice-controller-unavailable', 'The session controller is not available.')
    }
    const found = await controller.resolveAgent(sessionId)
    if (found && typeof found === 'object' && 'error' in found) {
      throw new GroupError('notice-session-unavailable', `Could not open session "${sessionId}": ${found.error?.message ?? String(found.error)}`, { cause: found.error })
    }
    const agent = found?.agent ?? found
    if (!agent || typeof agent !== 'object') {
      throw new GroupError('notice-session-unavailable', `Session "${sessionId}" has no accessible agent.`)
    }
    return agent
  }

  #queuePosition(agent, rank) {
    const queue = agent?.inbox?.nextTurn
    if (!Array.isArray(queue)) return undefined
    if (rank === 'high') {
      // Keep a direct human message at the head, but place this high notice
      // ahead of ordinary queued work and before older high notices? Older high
      // notices stay ahead to preserve FIFO within one priority.
      let index = 0
      while (index < queue.length && isDirectHumanMessage(queue[index])) index += 1
      while (index < queue.length && rankOfMessage(queue[index]) === '高') index += 1
      return index
    }
    if (rank === 'medium') {
      const firstLow = queue.findIndex((message) => {
        const label = rankOfMessage(message)
        return label === '低' || label === '极低'
      })
      return firstLow >= 0 ? firstLow : queue.length
    }
    return queue.length
  }

  #enqueueAt(agent, message, rank) {
    if (rank === 'high') {
      const target = 'next-turn'
      const index = this.#queuePosition(agent, rank)
      if (index === 0 && typeof agent.inbox?.prepend === 'function') agent.inbox.prepend(target, message)
      else if (typeof agent.inbox?.splice === 'function') agent.inbox.splice(target, Number.isInteger(index) ? index : Infinity, 0, [message])
      else agent.followup(message)
    } else if (rank === 'medium') {
      const target = 'next-turn'
      const index = this.#queuePosition(agent, rank)
      if (Number.isInteger(index) && index < (agent.inbox?.nextTurn?.length ?? 0) && typeof agent.inbox?.splice === 'function') {
        agent.inbox.splice(target, index, 0, [message])
      } else {
        agent.inbox.append(target, message)
      }
    } else {
      agent.inbox.append('next-turn', message)
    }
    if (typeof agent.wake === 'function') agent.wake()
  }

  async #deliver(notice, rank) {
    const message = makeMessage(buildNoticeEnvelope(notice), notice.fromSessionId)
    const agent = await this.#resolveAgent(notice.toSessionId)
    if (rank === 'urgent') {
      agent.steer(message)
    } else {
      this.#enqueueAt(agent, message, rank)
    }
    return { messageId: message.id, status: rank === 'urgent' ? 'steered' : 'queued' }
  }

  /**
   * Send one notice. Returns the durable notice id and where it is now: queued
   * immediately, held for a min-priority wait, or failed before admission.
   */
  async send(fromSessionId, input = {}) {
    const rawText = typeof input.message === 'string' ? input.message.trim() : ''
    if (!rawText) throw new GroupError('notice-empty', 'message must contain non-whitespace text.')
    if (rawText.length > NOTICE_MAX_TEXT) {
      throw new GroupError('notice-too-long', `message is longer than ${NOTICE_MAX_TEXT} characters.`)
    }
    const target = await this.#resolveTarget(input.to)
    if (target.sessionId === fromSessionId) throw new GroupError('notice-self', 'A notice must target another session.')
    const priorityLabel = input.priority ?? NOTICE_DEFAULT_PRIORITY
    const priority = NOTICE_PRIORITY_KEYS[priorityLabel]
    if (!priority) {
      throw new GroupError('notice-invalid-priority', `priority must be one of: ${NOTICE_PRIORITY_LABELS.join(', ')}.`)
    }
    const receipt = input.receipt !== false
    const minutes = input.receiptByMinutes === undefined ? NOTICE_DEFAULT_RECEIPT_MINUTES : Number(input.receiptByMinutes)
    if (receipt && (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440)) {
      throw new GroupError('notice-invalid-receipt-time', 'receiptByMinutes must be an integer from 1 to 1440.')
    }
    const now = this.now()
    const fromTitle = await this.#sessionTitle(fromSessionId)
    const notice = {
      id: `notice_${randomUUID()}`,
      fromSessionId,
      fromTitle,
      toSessionId: target.sessionId,
      toTitle: target.title,
      text: rawText,
      priority,
      priorityLabel,
      receipt,
      createdAt: now,
      receiptByAt: receipt ? now + minutes * 60 * 1000 : 0,
      status: priority === 'min' ? 'held' : 'pending',
    }
    if (typeof input.dispatchId === 'string' && input.dispatchId.trim() !== '') notice.dispatchId = input.dispatchId.trim()
    if (Array.isArray(input.dispatchIds)) {
      const ids = input.dispatchIds.filter((entry) => typeof entry === 'string' && entry !== '').slice(0, 10)
      if (ids.length > 0) notice.dispatchIds = ids
    }
    if (typeof input.kind === 'string' && input.kind.trim() !== '') notice.kind = input.kind.trim()
    await this.store.write((draft) => {
      if (!isObject(draft.notices)) draft.notices = {}
      draft.notices[notice.id] = notice
    })
    if (priority === 'min') return { notice_id: notice.id, status: 'held' }
    try {
      const result = await this.#deliver(notice, priority)
      await this.store.write((draft) => {
        const row = draft.notices?.[notice.id]
        if (!row) return
        row.status = result.status
        row.messageId = result.messageId
        row.deliveredAt = this.now()
      })
      return { notice_id: notice.id, status: result.status, message_id: result.messageId }
    } catch (error) {
      await this.store.write((draft) => {
        const row = draft.notices?.[notice.id]
        if (!row) return
        row.status = 'failed'
        row.lastError = String(error?.message ?? error).slice(0, 300)
      }).catch(() => {})
      throw error
    }
  }

  async #sendPlain(sessionId, text) {
    const agent = await this.#resolveAgent(sessionId)
    const message = makeMessage(text, sessionId)
    agent.inbox.append('next-turn', message)
    if (typeof agent.wake === 'function') agent.wake()
    return message.id
  }

  /** Confirm that the recipient received the notice; send a receipt to its origin. */
  async ack(callerSessionId, noticeId) {
    const id = typeof noticeId === 'string' ? noticeId.trim() : ''
    if (!id) throw new GroupError('notice-invalid-ack', 'noticeId is required.')
    await this.store.ready
    const current = this.store.state?.notices?.[id]
    if (!current) throw new GroupError('notice-not-found', `Notice "${id}" was not found.`)
    if (current.toSessionId !== callerSessionId) {
      throw new GroupError('notice-not-recipient', 'Only the target session may acknowledge this notice.')
    }
    if (Number.isFinite(current.ackAt)) {
      return { notice_id: id, status: 'already-acked', ack_at: current.ackAt, ...dispatchFieldsOf(current) }
    }
    const now = this.now()
    const late = current.receipt !== false && Number.isFinite(current.receiptByAt) && now > current.receiptByAt
    await this.store.write((draft) => {
      const row = draft.notices?.[id]
      if (!row) return
      row.status = 'acked'
      row.ackAt = now
    })
    let receiptDelivered = false
    try {
      await this.#sendPlain(current.fromSessionId, buildReceiptEnvelope(current, now, late))
      receiptDelivered = true
    } catch (error) {
      this.log('could not deliver notice receipt', error)
    }
    await this.store.write((draft) => {
      const row = draft.notices?.[id]
      if (row) row.receiptDelivered = receiptDelivered
    }).catch(() => {})
    return { notice_id: id, status: 'acked', late, receipt_delivered: receiptDelivered, ...dispatchFieldsOf(current) }
  }

  async #readyForLow(notice) {
    const agents = this.#agents()
    const agent = agents?.get?.(notice.toSessionId)
    if (!agent) return true
    if (agent.phase?.kind !== undefined && agent.phase.kind !== 'idle') return false
    const nextTurn = agent.inbox?.nextTurn
    const nextStep = agent.inbox?.nextStep
    if (Array.isArray(nextTurn) && nextTurn.length > 0) return false
    if (Array.isArray(nextStep) && nextStep.length > 0) return false
    return true
  }

  /** Maintenance pass: release held min notices and send receipt-timeout nudges. */
  async tick() {
    await this.store.ready
    if (this.store.loadFailure !== undefined) return
    const now = this.now()
    const notices = Object.values(this.store.state?.notices ?? {})
    for (const notice of notices) {
      if (notice.status === 'held' && await this.#readyForLow(notice)) {
        try {
          const result = await this.#deliver(notice, 'low')
          await this.store.write((draft) => {
            const row = draft.notices?.[notice.id]
            if (!row) return
            row.status = result.status
            row.messageId = result.messageId
            row.deliveredAt = now
          })
        } catch (error) {
          this.log('could not release a held notice', error)
        }
      }
      if (
        notice.receipt === false
        || !Number.isFinite(notice.receiptByAt)
        || notice.receiptByAt > now
        || notice.timeoutNotifiedAt
        || Number.isFinite(notice.ackAt)
      ) continue
      try {
        await this.#sendPlain(notice.fromSessionId, buildTimeoutEnvelope(notice, now))
        await this.store.write((draft) => {
          const row = draft.notices?.[notice.id]
          if (row) row.timeoutNotifiedAt = now
        })
      } catch (error) {
        this.log('could not deliver notice timeout', error)
      }
    }
  }
}
