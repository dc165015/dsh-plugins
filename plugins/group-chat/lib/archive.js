/**
 * Append-only archive for transcript rows evicted from the live store.
 *
 * The live transcript is bounded (`historyLimit`); rows that fall out of it are
 * appended here as JSONL so the panel can page further back and search history
 * that is no longer in memory. One file per group, optionally rotated when it
 * grows past `maxBytes`; reads are line-bounded so a huge archive can never turn
 * a search into an unbounded scan. A redaction is recorded as a tombstone row
 * (`{ t: 'x', id }`), so hiding a message from the live transcript also hides it
 * from archived reads and search.
 */
import { appendFileSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const ARCHIVE_MAX_BYTES = 20 * 1024 * 1024
export const ARCHIVE_SCAN_LINES = 20000
export const ARCHIVE_HIT_LIMIT = 50

function fold(value) {
  return String(value ?? '').normalize('NFKC').toLocaleLowerCase('en-US')
}

function safeId(id) {
  return String(id ?? '').replace(/[^A-Za-z0-9._-]/g, '_')
}

/** Only the fields the archive needs; keeps files small and stable. */
function toRow(message) {
  const row = {
    id: String(message.id ?? ''),
    kind: message.kind ?? 'message',
    at: Number(message.at ?? 0),
  }
  if (typeof message.fromSessionId === 'string') row.fromSessionId = message.fromSessionId
  if (typeof message.fromAlias === 'string') row.fromAlias = message.fromAlias
  if (typeof message.fromKind === 'string') row.fromKind = message.fromKind
  if (typeof message.target === 'string') row.target = message.target
  if (typeof message.text === 'string') row.text = message.text
  if (typeof message.purpose === 'string') row.purpose = message.purpose
  return row
}

/** A short window around the first match, for search results. */
export function excerptOf(text, query, radius = 80) {
  const source = String(text ?? '')
  const needle = fold(query)
  const at = needle ? fold(source).indexOf(needle) : -1
  const start = at < 0 ? 0 : Math.max(0, at - radius)
  const end = at < 0 ? Math.min(source.length, radius * 2) : Math.min(source.length, at + needle.length + radius)
  const head = start > 0 ? '…' : ''
  const tail = end < source.length ? '…' : ''
  return `${head}${source.slice(start, end)}${tail}`
}

/** `<dataDir>/archive` next to the store file. */
export function archiveDirFor(dataFile) {
  return join(dirname(String(dataFile)), 'archive')
}

/**
 * @param {{dataFile: string, log?: (line: string) => void, enabled?: boolean, maxBytes?: number}} options
 */
export function createArchive({ dataFile, log = () => {}, enabled = true, maxBytes = ARCHIVE_MAX_BYTES } = {}) {
  const dir = archiveDirFor(dataFile)

  const filesFor = (groupId) => {
    let names = []
    try {
      names = readdirSync(dir)
    } catch {
      return []
    }
    const base = `${safeId(groupId)}.jsonl`
    const stem = `${safeId(groupId)}.`
    return names
      .filter((name) => name === base || (name.startsWith(stem) && name.endsWith('.jsonl')))
      .sort((a, b) => (a === base ? 1 : b === base ? -1 : a.localeCompare(b)))
      .map((name) => join(dir, name))
  }

  /** Parse one file into rows, dropping malformed lines instead of failing. */
  const readFileRows = (path, state) => {
    let text = ''
    try {
      text = readFileSync(path, 'utf8')
    } catch (error) {
      log(`archive: could not read ${path}: ${error instanceof Error ? error.message : String(error)}`)
      return []
    }
    const rows = []
    for (const line of text.split('\n')) {
      if (!line) continue
      state.lines += 1
      if (state.lines > state.limit) {
        state.truncated = true
        break
      }
      let parsed
      try {
        parsed = JSON.parse(line)
      } catch {
        continue
      }
      if (!parsed || typeof parsed !== 'object') continue
      if (parsed.t === 'x') {
        if (typeof parsed.id === 'string') state.redacted.add(parsed.id)
        continue
      }
      if (typeof parsed.id !== 'string') continue
      rows.push(parsed)
    }
    return rows
  }

  const archiver = {
    enabled: enabled !== false,
    dir,

    /** Append evicted rows; never throws into the caller's transaction. */
    append(groupId, rows) {
      if (!archiver.enabled || !Array.isArray(rows) || rows.length === 0) return 0
      try {
        mkdirSync(dir, { recursive: true, mode: 0o700 })
        const base = join(dir, `${safeId(groupId)}.jsonl`)
        let size = 0
        try {
          size = statSync(base).size
        } catch {}
        if (size > maxBytes) {
          renameSync(base, join(dir, `${safeId(groupId)}-${Date.now()}.jsonl`))
        }
        appendFileSync(base, `${rows.map((row) => JSON.stringify(toRow(row))).join('\n')}\n`, {
          encoding: 'utf8',
          mode: 0o600,
        })
        return rows.length
      } catch (error) {
        log(`archive: could not append for ${groupId}: ${error instanceof Error ? error.message : String(error)}`)
        return 0
      }
    },

    /** Record a redaction so the archived copy is hidden too. */
    tombstone(groupId, messageId) {
      if (!archiver.enabled || typeof messageId !== 'string' || !messageId) return false
      try {
        mkdirSync(dir, { recursive: true, mode: 0o700 })
        appendFileSync(join(dir, `${safeId(groupId)}.jsonl`), `${JSON.stringify({ t: 'x', id: messageId })}\n`, {
          encoding: 'utf8',
          mode: 0o600,
        })
        return true
      } catch (error) {
        log(`archive: could not write tombstone for ${groupId}: ${error instanceof Error ? error.message : String(error)}`)
        return false
      }
    },

    /** We never archive rows above this age boundary; kept for the service's scope filter. */
    readBefore(groupId, { before, limit = 100 } = {}) {
      const bounded = Math.min(Math.max(1, Number.isFinite(limit) ? Math.trunc(limit) : 100), 200)
      const state = { lines: 0, limit: ARCHIVE_SCAN_LINES, truncated: false, redacted: new Set() }
      const rows = []
      for (const path of filesFor(groupId)) {
        for (const row of readFileRows(path, state)) rows.push(row)
        if (state.truncated) break
      }
      const visible = rows
        .filter((row) => !state.redacted.has(row.id))
        .filter((row) => !Number.isFinite(before) || row.at < before)
        .sort((a, b) => a.at - b.at)
      return {
        rows: visible.slice(-bounded),
        total: visible.length,
        truncated: state.truncated,
      }
    },

    /**
     * Search archived rows. `scanFilter(row)` applies the caller's visibility
     * rule; `groupIds` limits the rooms scanned.
     */
    search({ query, groupIds, limit = 30, scanFilter, scanLines = ARCHIVE_SCAN_LINES } = {}) {
      const needle = fold(query)
      const bounded = Math.min(Math.max(1, Number.isFinite(limit) ? Math.trunc(limit) : 30), ARCHIVE_HIT_LIMIT)
      const hits = []
      let scanned = 0
      let truncated = false
      if (!needle) return { hits, scanned, truncated }
      for (const groupId of Array.isArray(groupIds) ? groupIds : []) {
        const state = { lines: 0, limit: Math.max(1, scanLines - scanned), truncated: false, redacted: new Set() }
        const rows = []
        for (const path of filesFor(groupId)) {
          for (const row of readFileRows(path, state)) rows.push(row)
          if (state.truncated) break
        }
        scanned += state.lines
        truncated = truncated || state.truncated
        for (const row of rows.sort((a, b) => b.at - a.at)) {
          if (state.redacted.has(row.id)) continue
          if (typeof scanFilter === 'function' && !scanFilter({ ...row, groupId })) continue
          const haystack = `${row.text ?? ''}\n${row.fromAlias ?? ''}\n${row.target ?? ''}`
          if (!fold(haystack).includes(needle)) continue
          hits.push({ ...row, groupId, excerpt: excerptOf(row.text, query) })
          if (hits.length >= bounded) {
            truncated = true
            break
          }
        }
        if (hits.length >= bounded || scanned >= scanLines) {
          truncated = true
          break
        }
      }
      return { hits, scanned, truncated }
    },

    sizeOf(groupId) {
      return filesFor(groupId).reduce((total, path) => {
        try {
          return total + statSync(path).size
        } catch {
          return total
        }
      }, 0)
    },
  }
  return archiver
}
