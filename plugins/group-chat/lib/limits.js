/**
 * Panel-adjustable daily quota fields (S11 extension).
 *
 * The Host still owns the hard ceiling: `config.js` resolves the deployment
 * defaults, and this module only describes the subset a human operator may
 * retune from the Web panel. Ranges here must stay identical to the
 * `integerOption` bounds in `config.js` — the panel, the HTTP route and the
 * persisted overrides all validate against this table.
 *
 * The module is deliberately transport-free and Cordis-free (and dependency
 * free): the store imports it to validate persisted overrides on read, so a
 * cycle with `store.js` would be a loading hazard.
 */

/** Groups shown as separate cards in the panel. */
export const DAILY_LIMIT_GROUPS = ['messages', 'deliveries', 'broadcast', 'tokens']

/**
 * One entry per adjustable field.
 * `group` is the panel section; `default` mirrors `DEFAULTS` in `config.js`.
 */
export const DAILY_LIMIT_FIELDS = [
  { key: 'dailyMessagesPerHuman', group: 'human', min: 1, max: 100000, default: 120 },
  { key: 'dailyMessagesPerSender', group: 'sender', min: 1, max: 10000, default: 30 },
  { key: 'dailyMessagesPerGroup', group: 'group', min: 1, max: 10000, default: 60 },
  { key: 'dailyMessagesPerHost', group: 'host', min: 1, max: 100000, default: 300 },
  { key: 'dailyDeliveriesPerSender', group: 'sender', min: 1, max: 100000, default: 60 },
  { key: 'dailyDeliveriesPerGroup', group: 'group', min: 1, max: 100000, default: 120 },
  { key: 'dailyDeliveriesPerHost', group: 'host', min: 1, max: 1000000, default: 500 },
  { key: 'dailyDeliveriesPerTarget', group: 'target', min: 1, max: 100000, default: 40 },
  { key: 'dailyBroadcastsPerSender', group: 'sender', min: 0, max: 1000, default: 6 },
  { key: 'dailyEstimatedTokensPerSender', group: 'sender', min: 1000, max: 100000000, default: 60000 },
  { key: 'dailyEstimatedTokensPerGroup', group: 'group', min: 1000, max: 100000000, default: 120000 },
  { key: 'dailyEstimatedTokensPerTarget', group: 'target', min: 1000, max: 100000000, default: 30000 },
  { key: 'dailyEstimatedTokensPerHost', group: 'host', min: 1000, max: 1000000000, default: 300000 },
  // Serial window (2.5.0): how long a released message may hold the room.
  { key: 'serialSettleMs', group: 'serial', min: 1000, max: 120000, default: 8000 },
  { key: 'serialHoldMaxMs', group: 'serial', min: 60000, max: 7200000, default: 1800000 },
  { key: 'serialMaxQueue', group: 'serial', min: 1, max: 1000, default: 200 },
  // Retention (2.5.8): live transcript rows kept per room; 0 = unlimited.
  { key: 'historyLimit', group: 'history', min: 0, max: 50000, default: 5000 },
]

/** Key → field, for O(1) lookup. */
const FIELD_BY_KEY = new Map(DAILY_LIMIT_FIELDS.map((field) => [field.key, field]))

/** All adjustable keys, in panel order. */
export function dailyLimitKeys() {
  return DAILY_LIMIT_FIELDS.map((field) => field.key)
}

/** The spec for one key, or `undefined` when the key is not adjustable. */
export function dailyLimitField(key) {
  return typeof key === 'string' ? FIELD_BY_KEY.get(key) : undefined
}

/** Whether a key belongs to the adjustable set (used to filter persisted data). */
export function isDailyLimitKey(key) {
  return FIELD_BY_KEY.has(key)
}

/**
 * Validate one value for one key.
 * @returns {{ok: true, value: number, field: object} | {ok: false, reason: 'unknown'|'type'|'range', field?: object}}
 */
export function validateDailyLimit(key, value) {
  const field = dailyLimitField(key)
  if (!field) return { ok: false, reason: 'unknown' }
  // The panel posts numbers, but a form control or a hand-written payload may
  // arrive as a numeric string; accept only a canonical integer spelling.
  const candidate = typeof value === 'string' && /^\s*\d+\s*$/u.test(value) ? Number(value) : value
  if (typeof candidate !== 'number' || !Number.isFinite(candidate)) return { ok: false, reason: 'type', field }
  if (!Number.isInteger(candidate)) return { ok: false, reason: 'type', field }
  if (candidate < field.min || candidate > field.max) return { ok: false, reason: 'range', field }
  return { ok: true, value: candidate, field }
}

/** Whether a value is a lossless plain record. */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Validate a partial patch from the panel.
 * Unknown keys, non-integers and out-of-range values are collected instead of
 * being written; one invalid key must not silently drop a valid sibling.
 * @returns {{values: object, invalid: Array<{key: string, reason: string, min?: number, max?: number}>, changed: boolean}}
 */
export function normalizeDailyLimitPatch(patch) {
  const values = {}
  const invalid = []
  if (!isRecord(patch)) {
    return { values, invalid: [{ key: '', reason: 'shape' }], changed: false }
  }
  for (const [key, raw] of Object.entries(patch)) {
    const check = validateDailyLimit(key, raw)
    if (check.ok) values[key] = check.value
    else {
      invalid.push({
        key,
        reason: check.reason,
        ...(check.field ? { min: check.field.min, max: check.field.max } : {}),
      })
    }
  }
  return { values, invalid, changed: Object.keys(values).length > 0 }
}

/**
 * Validate and filter a persisted override map.
 *
 * Unlike the HTTP patch path this must never throw: a stale or hand-edited
 * value is dropped so the next write persists a clean map, while every other
 * override keeps working.
 * @returns {{limits: object, dropped: Array<{key: string, reason: string}>}}
 */
export function normalizeStoredLimits(raw) {
  const limits = {}
  const dropped = []
  if (!isRecord(raw)) {
    if (raw !== undefined && raw !== null) dropped.push({ key: '', reason: 'shape' })
    return { limits, dropped }
  }
  for (const [key, value] of Object.entries(raw)) {
    const check = validateDailyLimit(key, value)
    if (check.ok) limits[key] = check.value
    else dropped.push({ key, reason: check.reason })
  }
  return { limits, dropped }
}
