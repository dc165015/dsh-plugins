/**
 * Strip document validation for dsh-strip-hub.
 *
 * A strip document (StripDoc) is what the hub renders at the top of the conversation:
 *   {
 *     title?:  string  (<= 40 chars; name used when the row fails, defaults to the strip id)
 *     state:   { text: string (<= 60, required), tip?: string (<= 200), warn?: boolean }
 *     items?:  Array (<= 24) of
 *              | { kind: 'chip', text: <= 160, tone?: 'plus' | 'minus' | 'warn',
 *                  tier?: 1 | 2 | 3, tip?: <= 200 }
 *              | { kind: 'lead', text: <= 160, tone?, tier?, tip? }
 *              | { kind: 'group', label: <= 40 (required), tier?, items: Array (<= 6) of
 *                  { kind: 'chip' | 'lead', text: <= 160, tone?, tier?, tip? } }
 *     time?:   string  (<= 40)
 *     flags?:  string  (<= 120)
 *   }
 *
 * Unknown fields are dropped. Field sizes that exceed the limit throw an Error naming the
 * field, so a caller (Agent tool or a provider plugin's transform) gets a precise message.
 * The client bundle carries its own render-time sanitizer (lenient) because it must never
 * throw inside a render; this module is the validation used by the Host tool and selftest.
 */

const DOC_FIELDS = new Set(['title', 'state', 'items', 'time', 'flags'])
const ITEM_FIELDS = new Set(['kind', 'text', 'label', 'items', 'tone', 'tier', 'tip'])
const KINDS = new Set(['chip', 'lead', 'group'])
const TONES = new Set(['plus', 'minus', 'warn'])
const TIERS = new Set([1, 2, 3])

const LIMITS = {
  stateText: 60,
  stateTip: 200,
  itemText: 160,
  itemTip: 200,
  groupLabel: 40,
  time: 40,
  flags: 120,
  title: 40,
  items: 24,
  groupItems: 6,
}

export { LIMITS }

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function textField(value, max, field, required = false) {
  if (value === undefined || value === null) {
    if (required) throw new Error(`${field} is required (a non-empty string of at most ${max} characters).`)
    return undefined
  }
  if (typeof value !== 'string') throw new Error(`${field} must be a string.`)
  const trimmed = value.trim()
  if (trimmed.length === 0) {
    if (required) throw new Error(`${field} is required (a non-empty string of at most ${max} characters).`)
    return undefined
  }
  if (trimmed.length > max) throw new Error(`${field} is longer than ${max} characters.`)
  return trimmed
}

function itemFields(raw, field) {
  const out = {}
  if (raw.tone !== undefined) {
    if (!TONES.has(raw.tone)) throw new Error(`${field}.tone must be plus, minus or warn.`)
    out.tone = raw.tone
  }
  if (raw.tier !== undefined) {
    if (!TIERS.has(raw.tier)) throw new Error(`${field}.tier must be 1, 2 or 3.`)
    out.tier = raw.tier
  }
  const tip = textField(raw.tip, LIMITS.itemTip, `${field}.tip`)
  if (tip !== undefined) out.tip = tip
  return out
}

function normalizeItem(raw, field, inGroup) {
  if (!isObject(raw)) throw new Error(`${field} must be an object.`)
  const kind = raw.kind === undefined ? 'chip' : raw.kind
  if (!KINDS.has(kind)) throw new Error(`${field}.kind must be chip, lead or group.`)
  if (kind === 'group') {
    if (inGroup) throw new Error(`${field}: a group cannot contain another group.`)
    const label = textField(raw.label, LIMITS.groupLabel, `${field}.label`, true)
    const children = raw.items === undefined ? [] : raw.items
    if (!Array.isArray(children)) throw new Error(`${field}.items must be an array.`)
    if (children.length > LIMITS.groupItems) throw new Error(`${field}.items has more than ${LIMITS.groupItems} items.`)
    const items = children.map((child, index) => normalizeItem(child, `${field}.items[${index}]`, true))
    return { kind: 'group', label, ...(raw.tier !== undefined ? { tier: raw.tier } : {}), items }
  }
  const text = textField(raw.text, LIMITS.itemText, `${field}.text`, true)
  return { kind, text, ...itemFields(raw, field) }
}

/**
 * Validate and normalize a strip document.
 * @param {unknown} input
 * @returns {{ title?: string, state: { text: string, tip?: string, warn?: boolean }, items: any[], time?: string, flags?: string }}
 */
export function normalizeStripDoc(input) {
  if (!isObject(input)) throw new Error('doc must be an object.')
  for (const key of Object.keys(input)) {
    if (!DOC_FIELDS.has(key)) {
      // Unknown fields are dropped, not rejected (forward compatible).
    }
  }
  if (!isObject(input.state)) throw new Error('doc.state is required (an object with text, optional tip and warn).')
  const stateText = textField(input.state.text, LIMITS.stateText, 'doc.state.text', true)
  const state = { text: stateText }
  const stateTip = textField(input.state.tip, LIMITS.stateTip, 'doc.state.tip')
  if (stateTip !== undefined) state.tip = stateTip
  if (input.state.warn === true) state.warn = true

  const rawItems = input.items === undefined ? [] : input.items
  if (!Array.isArray(rawItems)) throw new Error('doc.items must be an array.')
  if (rawItems.length > LIMITS.items) throw new Error(`doc.items has more than ${LIMITS.items} items.`)
  const items = rawItems.map((raw, index) => normalizeItem(raw, `doc.items[${index}]`, false))

  const doc = { state, items }
  const title = textField(input.title, LIMITS.title, 'doc.title')
  if (title !== undefined) doc.title = title
  const time = textField(input.time, LIMITS.time, 'doc.time')
  if (time !== undefined) doc.time = time
  const flags = textField(input.flags, LIMITS.flags, 'doc.flags')
  if (flags !== undefined) doc.flags = flags
  return doc
}

export { ITEM_FIELDS }
