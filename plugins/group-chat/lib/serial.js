/**
 * The serial-group window: one message at a time, per group.
 *
 * Problem this solves: a broadcast delivered while another member is still
 * computing replaces that member's picture of the room, so the person answers
 * the newest text with the oldest context. Instead of asking members to
 * behave, the host holds a window: while it is open, new messages are queued
 * and no prompt is sent. The window closes when the message's named reply
 * owner answers, when the person takes over, or when a hard deadline expires.
 *
 * Pure helpers only: no store, no timers, no adapter calls. The service owns
 * persistence and delivery; everything here is decided from state + config so
 * the rules stay testable in isolation.
 */
import { HUMAN_SESSION } from './store.js'

/** Does this send have to wait behind the open window? */
export function shouldQueue({ group, callerSessionId, inRoomOnly, held, priority, mode, nudge, jump, config }) {
  if (config.serialMode === false) return false
  // A paused room (or a held delivery) is already not delivered; queueing it
  // twice would strand the message behind a window nobody is waiting on.
  if (held === true || inRoomOnly === true || nudge === true) return false
  // High (steer) is an explicit "interrupt now", not chatter; medium skips the
  // room queue but still waits for the target's current turn (2.5.8).
  if (mode === 'steer' || priority === 'high' || priority === 'medium' || priority === 'urgent') return false
  // The person asked for this one message to go first (2.5.1): it still does
  // not open or steal a window, it just skips the queue.
  if (jump === true) return false
  // The person may opt out of their own queueing.
  if (callerSessionId === HUMAN_SESSION && config.serialHumanBypass === true) return false
  // No window is open: this message becomes the window itself.
  const holder = group.serial?.inflight
  if (!holder) return false
  // The holder's own continuation (and its answer) must reach everyone now:
  // the answer *is* the release signal, and its follow-up belongs to its turn.
  if (holder.fromSessionId === callerSessionId || holder.ownerSessionId === callerSessionId) return false
  return true
}

/** Append one message to the group's FIFO queue and stamp it. */
export function enqueue(group, message, now) {
  if (!group.serial) group.serial = { seq: 0 }
  const seq = (group.serial.seq ?? 0) + 1
  group.serial.seq = seq
  group.queue = [...(group.queue ?? []), { id: message.id, seq }]
  message.queuedAt = now
  message.queueSeq = seq
  return { position: group.queue.length, seq }
}

/** Take the oldest queued message; returns the message row when it still exists. */
export function dequeueHead(group) {
  const queue = Array.isArray(group.queue) ? [...group.queue] : []
  const head = queue.shift()
  if (!head) return undefined
  group.queue = queue
  const message = group.messages.find((entry) => entry.id === head.id)
  return { head, message }
}

/**
 * Open the window for a released message and, when it names a reply owner,
 * reopen the turn at release time (a queued message must not hold a turn
 * while it waits, or the room would look busy for nobody).
 */
export function openWindow(group, message, config, now) {
  if (!group.serial) group.serial = { seq: 0 }
  const humanAlias = group.members.find((member) => member.sessionId === HUMAN_SESSION)?.alias ?? 'human'
  const ownerAlias = typeof message.replyOwner === 'string' && message.replyOwner !== '' ? message.replyOwner : undefined
  // The human operator owns a turn without a session of their own (2.5.6):
  // a group without a stored human member still opens the turn for the alias.
  const owner = ownerAlias === undefined
    ? undefined
    : (group.members.find((member) => member.alias === ownerAlias)
      ?? (ownerAlias.normalize('NFKC').toLocaleLowerCase('en-US') === humanAlias.normalize('NFKC').toLocaleLowerCase('en-US')
        ? { sessionId: HUMAN_SESSION, alias: humanAlias }
        : undefined))
  const expectTurn = config.turnMode !== 'off' && owner !== undefined
  const holdMs = expectTurn ? config.serialHoldMaxMs : config.serialSettleMs
  const inflight = {
    id: message.id,
    seq: message.queueSeq ?? 0,
    fromSessionId: message.fromSessionId,
    ownerSessionId: owner?.sessionId,
    releasedAt: now,
    deadlineAt: now + holdMs,
    expectTurn,
  }
  group.serial.inflight = inflight
  delete message.queuedAt
  message.releasedAt = now
  if (expectTurn) {
    group.turn = {
      sessionId: owner.sessionId,
      alias: owner.alias,
      messageId: message.id,
      openedAt: now,
    }
  }
  return inflight
}

/** The window is done: the next queued message may go. */
export function closeWindow(group) {
  if (group.serial) delete group.serial.inflight
}

/**
 * Why may (or may not) the next message be released?
 * 'empty' | 'held' | 'turn-closed' | 'settled' | 'timeout'
 */
export function releaseState(group, now) {
  const inflight = group.serial?.inflight
  if (!inflight) return 'empty'
  if (now >= (inflight.deadlineAt ?? 0)) return inflight.expectTurn ? 'timeout' : 'settled'
  if (inflight.expectTurn && !group.turn) return 'turn-closed'
  return 'held'
}

/** Compact, panel-ready description of the current queue. */
export function serialSummary(group) {
  const queue = Array.isArray(group.queue) ? group.queue : []
  const inflight = group.serial?.inflight
  const inflightMessage = inflight ? group.messages.find((message) => message.id === inflight.id) : undefined
  return {
    queueLength: queue.length,
    inflight: inflight && inflightMessage
      ? {
        alias: inflightMessage.fromAlias ?? '',
        messageId: inflight.id,
        releasedAt: inflight.releasedAt,
        deadlineAt: inflight.deadlineAt,
        expectTurn: inflight.expectTurn === true,
      }
      : null,
  }
}
