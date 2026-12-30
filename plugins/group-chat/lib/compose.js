/**
 * Per-session composer guidance for ordinary DSH sessions (2.8.0).
 *
 * The DSH composer itself cannot be replaced by a plugin, so the plugin only
 * adds controls beside its submit button. A choice made there must follow the
 * exact prompt the person sent: the choice is captured when the prompt enters
 * the agent's inbox (`agent/inbox/inserted`), marked active when the agent
 * claims that prompt (`agent/inbox/claimed`), and contributes one dynamic
 * system-prompt context while the claimed prompt's turn runs. The default
 * choice (lowest priority since 2.12.0, reply required) contributes nothing,
 * so a session the person never touched keeps the stock DSH behaviour.
 */
import {
  normalizeSessionComposeEntry,
  SESSION_COMPOSE_DEFAULT_PRIORITY,
  SESSION_COMPOSE_DEFAULT_REQUIRE_REPLY,
} from './store.js'

/** Name of the dynamic prompt context contributed to ordinary sessions. */
export const SESSION_COMPOSE_CONTEXT = 'group-talk-l:compose'
/** Context order: after the host's own runtime contexts, before the task prompt sections. */
export const SESSION_COMPOSE_CONTEXT_ORDER = 900
/** How many unclaimed prompt choices are remembered (oldest dropped first). */
export const SESSION_COMPOSE_PENDING_LIMIT = 2000
/** How many claimed prompts one turn's guidance lists (plan: at most three). */
export const SESSION_COMPOSE_GUIDANCE_LIMIT = 3

// Five levels modelled on DSH session_notice (2.12.0). The wording tells the
// agent where this prompt sits; only "highest" also steers queued prompts.
const PRIORITY_PHRASES = {
  highest: '优先级 最高（下一步插入）：在下一步立即插入当前回合，优先处理这条消息',
  high: '优先级 高（下一回合队首）：排在下一回合的最前面处理这条消息',
  medium: '优先级 中（排在低优先级之前）：排在其他低优先级排队消息之前处理这条消息',
  low: '优先级 低（普通队尾）：按正常排队次序处理这条消息',
  lowest: '优先级 最低（空闲时送达）：等本会话空闲、没有更早的排队消息时再处理这条消息',
}
const REPLY_REQUIRED = '要求回复：处理完必须给出答复，不要静默结束。'
const REPLY_NOT_REQUIRED = '不必回复：用户说「你看着办」，无需回答时直接结束本回合，不要输出多余文字。'

/** Whether a normalized choice is the default (nothing is injected for it). */
export function isDefaultSessionCompose(entry) {
  return entry?.priority === SESSION_COMPOSE_DEFAULT_PRIORITY
    && entry?.requireReply === SESSION_COMPOSE_DEFAULT_REQUIRE_REPLY
}

/** One message's settings as a single guidance line. */
export function sessionComposeLine(entry) {
  const priority = PRIORITY_PHRASES[entry?.priority] ?? PRIORITY_PHRASES.lowest
  const reply = entry?.requireReply === false ? REPLY_NOT_REQUIRED : REPLY_REQUIRED
  return `${priority}；${reply}`
}

/** The dynamic context text for one turn's claimed prompts; '' for nothing to say. */
export function renderSessionComposeGuidance(entries) {
  const shown = []
  for (const entry of entries ?? []) {
    if (!entry || isDefaultSessionCompose(entry)) continue
    shown.push(entry)
    if (shown.length >= SESSION_COMPOSE_GUIDANCE_LIMIT) break
  }
  if (shown.length === 0) return ''
  const lines = shown.map((entry, index) => `${index + 1}. ${sessionComposeLine(entry)}`)
  return ['【会话消息设置】用户在本会话输入框选择了（按收到顺序）：', ...lines].join('\n')
}

/**
 * Track composer choices from inbox entry to claim to turn end.
 * State is process-local: a reload only loses prompts already in flight;
 * a claim without a captured choice falls back to the stored choice.
 */
export function createSessionComposeTracker({ service, log = () => {} }) {
  /** rpcId → choice captured when the prompt entered the inbox. */
  const pending = new Map()
  /** sessionId → entries claimed into a turn that has not ended yet. */
  const active = new Map()

  const choiceOf = (sessionId) => normalizeSessionComposeEntry(service?.store?.state?.sessionCompose?.[sessionId])
    ?? { priority: SESSION_COMPOSE_DEFAULT_PRIORITY, requireReply: SESSION_COMPOSE_DEFAULT_REQUIRE_REPLY, updatedAt: 0 }

  const remember = (rpcId, value) => {
    pending.delete(rpcId)
    pending.set(rpcId, value)
    while (pending.size > SESSION_COMPOSE_PENDING_LIMIT) {
      const oldest = pending.keys().next().value
      if (oldest === undefined) break
      pending.delete(oldest)
    }
  }

  const rpcOf = (message) => (message?.source?.kind === 'user' && typeof message.source.rpcId === 'string')
    ? message.source.rpcId
    : undefined

  return {
    /** Capture the choice for one prompt entering the agent inbox (even a default one). */
    observeInserted({ agent, message } = {}) {
      const rpcId = rpcOf(message)
      if (typeof agent?.id !== 'string' || rpcId === undefined) return
      const entry = choiceOf(agent.id)
      remember(rpcId, {
        sessionId: agent.id,
        rpcId,
        priority: entry.priority,
        requireReply: entry.requireReply,
      })
    },

    /** A claimed prompt contributes its guidance to the turn it entered. */
    observeClaimed({ agent, message, turn } = {}) {
      const rpcId = rpcOf(message)
      if (typeof agent?.id !== 'string' || rpcId === undefined) return
      let entry = pending.get(rpcId)
      pending.delete(rpcId)
      if (entry?.sessionId !== agent.id) {
        // Inserted before this plugin loaded (or across a reload): fall back
        // to the stored choice so the guidance still appears.
        entry = { sessionId: agent.id, rpcId, ...choiceOf(agent.id) }
      }
      const list = active.get(agent.id) ?? []
      if (list.some((item) => item.rpcId === rpcId)) return
      list.push({
        rpcId,
        priority: entry.priority,
        requireReply: entry.requireReply,
        turn: typeof turn === 'number' ? turn : undefined,
      })
      active.set(agent.id, list)
    },

    /** A withdrawn prompt must not be picked up later. */
    observeDiscarded({ message } = {}) {
      const rpcId = rpcOf(message)
      if (rpcId !== undefined) pending.delete(rpcId)
    },

    /** A session's turn/end releases the entries claimed for that turn. */
    observeSessionEvent(session, event) {
      if (typeof session?.id !== 'string' || event?.type !== 'turn/end') return
      const turn = event.data?.turn
      const list = active.get(session.id)
      if (!Array.isArray(list)) return
      const kept = typeof turn === 'number' ? list.filter((entry) => entry.turn !== turn) : []
      if (kept.length > 0) active.set(session.id, kept)
      else active.delete(session.id)
    },

    /** An agent's session is gone together with its pending and active choices. */
    forgetAgent(agent) {
      if (typeof agent?.id !== 'string') return
      for (const [rpcId, value] of pending) if (value.sessionId === agent.id) pending.delete(rpcId)
      active.delete(agent.id)
      log(`session composer state cleared for ${agent.id}`)
    },

    /** The context text for one agent's next prompt assembly; '' when nothing was set. */
    guidanceFor(agentId) {
      if (typeof agentId !== 'string') return ''
      return renderSessionComposeGuidance(active.get(agentId) ?? [])
    },

    /** Test seam: forget all in-flight state. */
    clear() {
      pending.clear()
      active.clear()
    },
  }
}
