import assert from 'node:assert/strict'
import { access, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { appendControl, GroupStore, HUMAN_SESSION, pruneRetention } from '../lib/store.js'
import { GroupService } from '../lib/service.js'
import { createArchive } from '../lib/archive.js'

const SESSIONS = ['session-a', 'session-b', 'session-c']

async function harness({ historyLimit = 20, memberHistoryScope = 'all', retentionDays = 0 } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-group-talk-l-history-'))
  const dataFile = join(dir, 'groups.json')
  const ctx = {
    get(name) {
      if (name !== 'sessionController') return undefined
      return {
        async list() {
          return { items: SESSIONS.map((sessionId) => ({ sessionId })) }
        },
        async prompt() {
          return { accepted: true }
        },
      }
    },
  }
  const store = new GroupStore({ file: dataFile, historyLimit })
  const service = new GroupService({
    store,
    ctx,
    config: {
      dataFile,
      historyLimit,
      retentionDays,
      memberHistoryScope,
      maxGroupsPerSession: 12,
      maxMembersPerGroup: 16,
      maxGroupsTotal: 100,
      maxRecipientsPerSend: 16,
      deliveryMode: 'queue',
      sendCooldownMs: 0,
      dedupeWindowMs: 0,
      burstWindowMs: 60000,
      maxMessagesPerSenderPerBurst: 1000,
      maxMessagesPerGroupPerBurst: 1000,
      maxMessagesPerHostPerBurst: 1000,
      maxDeliveriesPerTargetPerBurst: 1000,
      maxEstimatedTokensPerSenderPerBurst: 100000000,
      maxEstimatedTokensPerGroupPerBurst: 100000000,
      maxEstimatedTokensPerHostPerBurst: 100000000,
      dailyMessagesPerSender: 1000,
      dailyDeliveriesPerSender: 10000,
      dailyMessagesPerGroup: 1000,
      dailyDeliveriesPerGroup: 10000,
      dailyDeliveriesPerTarget: 1000,
      dailyEstimatedTokensPerSender: 100000000,
      dailyEstimatedTokensPerGroup: 100000000,
      dailyEstimatedTokensPerTarget: 100000000,
    },
    log: () => {},
  })
  await service.ready()
  return { service, store, dir, dataFile }
}

async function room(service) {
  const group = await service.create('session-a', {
    name: 'History room',
    members: [
      { sessionId: 'session-b', alias: 'bob', role: 'Reviewer' },
      { sessionId: 'session-c', alias: 'carol', role: 'Ops' },
    ],
  })
  return group
}

async function fill(service, groupId, count = 30) {
  for (let index = 1; index <= count; index += 1) {
    await service.send('session-a', { group: groupId, target: '@bob', message: `marker ${index} from the owner` })
  }
}

test('rows evicted from the live transcript land in the archive', async () => {
  const { service, store, dir } = await harness()
  const group = await room(service)
  await fill(service, group.id, 30)

  const live = store.get(group.id)
  // 1 creation system line + 30 messages; the live window keeps `historyLimit` rows.
  assert.ok(live.messages.length <= 20, `live transcript stays bounded, got ${live.messages.length}`)
  const archiveFile = join(dir, 'archive', `${group.id}.jsonl`)
  await access(archiveFile)
  const text = await readFile(archiveFile, 'utf8')
  const rows = text.split('\n').filter(Boolean).map((line) => JSON.parse(line))
  assert.ok(rows.length >= 10, `archive holds the evicted rows, got ${rows.length}`)
  for (const row of rows) {
    // Only evicted rows are archived; the live window keeps its own copies.
    assert.ok(!live.messages.some((message) => message.id === row.id), 'archived row is no longer live')
  }
})

test('historyPage pages beyond the live window and reports the archive', async () => {
  const { service } = await harness()
  const group = await room(service)
  await fill(service, group.id, 30)

  const first = service.historyPage('session-a', { group: group.id, limit: 40 })
  assert.equal(first.messages.length, 31)
  assert.equal(first.fromArchive, true)
  assert.equal(first.hasOlder, false)
  assert.ok(first.messages[0].at <= first.messages.at(-1).at, 'rows stay chronological')
  assert.ok(first.messages.slice(0, 11).every((message) => message.archived === true), 'the older half comes from the archive')

  const older = service.historyPage('session-a', { group: group.id, limit: 20, before: first.earliestAt })
  assert.equal(older.messages.length, 0)
  assert.equal(older.hasOlder, false)

  // listFor backs the GET route: `before` pages strictly older than a cursor.
  const mid = first.messages[25].at
  const scoped = service.listFor('session-a', { messageLimit: 5, before: mid })
  const messages = scoped[0].messages
  assert.equal(messages.length, 5)
  assert.ok(messages.every((message) => message.at < mid))
})

test('searchHistory finds rows that only exist in the archive', async () => {
  const { service } = await harness()
  const group = await room(service)
  await fill(service, group.id, 30)

  const result = service.searchHistory('session-a', { query: 'marker 1 from', limit: 10 })
  assert.ok(result.hits.length >= 1, 'the earliest message is still findable')
  const hit = result.hits.find((entry) => entry.at < Date.now())
  assert.equal(result.archiveAvailable, true)
  assert.equal(result.hits[0].archived, true, 'the match lives in the archive, not the live window')
  assert.equal(hit.groupId, group.id)
  assert.match(hit.excerpt, /marker 1 from/)
})

test('searchHistory validates the query', async () => {
  const { service } = await harness()
  const group = await room(service)
  assert.throws(() => service.searchHistory('session-a', { query: '   ' }), /search query is required/i)
  assert.throws(() => service.searchHistory('session-a', { query: 'x'.repeat(201) }), /limited to 200 characters/i)
  assert.equal(group.name, 'History room')
})

test('memberHistoryScope=own keeps archived rows private to their addresses', async () => {
  const { service } = await harness({ memberHistoryScope: 'own' })
  const group = await room(service)
  await fill(service, group.id, 30)

  const seen = service.searchHistory('session-c', { query: 'marker 1 from', limit: 10 })
  assert.equal(seen.hits.length, 0, 'carol does not read rows addressed to @bob')
  const page = service.historyPage('session-c', { group: group.id, limit: 40 })
  assert.equal(page.messages.length, 1)
  assert.equal(page.messages[0].kind, 'system', 'only the creation system line is visible to carol')
  const owner = service.searchHistory('session-a', { query: 'marker 1 from', limit: 10 })
  assert.ok(owner.hits.length >= 1, 'the owner still sees its own rows')
})

test('redaction tombstones hide an archived copy of a row', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-group-talk-l-tombstone-'))
  const archive = createArchive({ dataFile: join(dir, 'groups.json') })
  const rows = [{ id: 'msg-1', kind: 'message', at: Date.now() - 1000, text: 'secret line' }]
  assert.equal(archive.append('grp_x', rows), 1)
  const before = archive.readBefore('grp_x', { limit: 10 })
  assert.equal(before.rows.length, 1)
  archive.tombstone('grp_x', 'msg-1')
  const after = archive.readBefore('grp_x', { limit: 10 })
  assert.equal(after.rows.length, 0)
  const search = archive.search({ query: 'secret', groupIds: ['grp_x'] })
  assert.equal(search.hits.length, 0)
})

test('the retention pass reports which rows it drops', async () => {
  const old = Date.now() - 3 * 24 * 60 * 60 * 1000
  const state = {
    groups: {
      grp_r: {
        id: 'grp_r',
        messages: [
          { id: 'm-old', kind: 'message', at: old, text: 'ancient' },
          { id: 'm-new', kind: 'message', at: Date.now(), text: 'fresh' },
        ],
      },
    },
  }
  const result = pruneRetention(state, { now: Date.now(), retentionDays: 1 })
  assert.equal(result.removed, 1)
  assert.equal(result.evicted.length, 1)
  assert.equal(result.evicted[0].groupId, 'grp_r')
  assert.deepEqual(result.evicted[0].rows.map((row) => row.id), ['m-old'])
  assert.deepEqual(state.groups.grp_r.messages.map((row) => row.id), ['m-new'])
})

test('historyLimit 0 keeps the whole transcript and evicts nothing', async () => {
  const { service, store, dir, dataFile } = await harness({ historyLimit: 0 })
  const group = await room(service)
  await fill(service, group.id, 30)

  const live = store.get(group.id)
  assert.equal(live.messages.length, 31, '1 creation system line + 30 messages all stay live')
  assert.equal(live.messages[1].text, 'marker 1 from the owner', 'the oldest message is still live')
  await assert.rejects(() => access(join(dir, 'archive', `${group.id}.jsonl`)), { code: 'ENOENT' })
  const page = service.historyPage('session-a', { group: group.id, limit: 40 })
  assert.equal(page.messages.length, 31)
  assert.equal(page.fromArchive, false, 'nothing was pushed to the archive')

  const reloaded = new GroupStore({ file: dataFile, historyLimit: 0 })
  await reloaded.ready
  assert.equal(reloaded.get(group.id).messages.length, 31, 'a reload with 0 keeps every row')
  assert.equal(reloaded.get(group.id).audit.length, live.audit.length, 'the audit trail survives the reload intact')
})

test('historyLimit 0 removes the 200-row audit cap as well', () => {
  const group = { messages: [], audit: [], updatedAt: 0 }
  for (let index = 0; index < 250; index += 1) {
    appendControl(group, 'owner', { action: 'note', outcome: 'ok', text: `row ${index}` }, 0, 1000 + index)
  }
  assert.equal(group.audit.length, 250, 'all audit rows stay with 0')
  assert.equal(group.messages.length, 250, 'control rows are not trimmed out of the transcript either')

  const bounded = { messages: [], audit: [], updatedAt: 0 }
  appendControl(bounded, 'owner', { action: 'note', outcome: 'ok', text: 'kept' }, 100, 1000)
  assert.equal(bounded.audit.length, 1, 'a positive limit keeps the audit cap')
})

test('the retention field is quoted to the panel with the 5000 default', async () => {
  const { service } = await harness({ historyLimit: 5000 })
  const field = service.limitsForClient().adjustable.find((entry) => entry.key === 'historyLimit')
  assert.ok(field, 'historyLimit is adjustable from the settings dialog')
  assert.equal(field.group, 'history')
  assert.equal(field.min, 0)
  assert.equal(field.max, 50000)
  assert.equal(field.default, 5000)
  assert.equal(field.value, 5000)
  assert.equal(field.overridden, false)
})

test('lowering retention from the panel trims live rooms and archives the overflow', async () => {
  const { service, store, dir } = await harness({ historyLimit: 60 })
  const group = await room(service)
  await fill(service, group.id, 30)
  assert.equal(store.get(group.id).messages.length, 31)

  const result = await service.setLimits(HUMAN_SESSION, { historyLimit: 10 })
  assert.equal(result.applied.historyLimit, 10)
  assert.equal(service.config.historyLimit, 10)
  assert.ok(store.get(group.id).messages.length <= 10, 'the room is trimmed to the new ceiling')
  const archive = await readFile(join(dir, 'archive', `${group.id}.jsonl`), 'utf8')
  assert.ok(archive.includes('marker 1 from the owner'), 'the evicted rows landed in the archive')
  const field = service.limitsForClient().adjustable.find((entry) => entry.key === 'historyLimit')
  assert.equal(field.overridden, true)
  assert.equal(field.value, 10)
})

test('a persisted panel retention governs how much survives a reload', async () => {
  const { service, store, dataFile, dir } = await harness({ historyLimit: 60 })
  const group = await room(service)
  await fill(service, group.id, 30)
  await service.setLimits(HUMAN_SESSION, { historyLimit: 60 })
  assert.equal(store.get(group.id).messages.length, 31, '60 keeps every row so the reload has something to trim')

  const raw = JSON.parse(await readFile(dataFile, 'utf8'))
  raw.settings.limits.historyLimit = 10
  await writeFile(dataFile, JSON.stringify(raw, null, 2))

  const reloaded = new GroupStore({ file: dataFile, historyLimit: 5000 })
  reloaded.attachArchive(createArchive({ dataFile }))
  await reloaded.ready
  assert.ok(reloaded.get(group.id).messages.length <= 10, 'the saved panel value wins over the constructor default')
  const archive = await readFile(join(dir, 'archive', `${group.id}.jsonl`), 'utf8')
  assert.ok(archive.includes('marker 1 from the owner'))
})
