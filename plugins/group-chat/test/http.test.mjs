import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { apply } from '../lib/index.js'

async function mount({ before, config = {} } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-group-talk-l-http-'))
  const file = join(dir, 'groups.json')
  if (before) await writeFile(file, before)
  const prompts = []
  const registered = []
  const commands = []
  const agents = new Map()
  const makeAgent = (id) => {
    const agent = {
      id,
      ctx: {
        systemPrompt: { section: () => () => {}, getSectionOrder: () => 600 },
        tools: { register: () => () => {} },
      },
    }
    agents.set(id, agent)
    return agent
  }
  makeAgent('session-a')
  makeAgent('session-b')
  const ctx = {
    agents: { list: () => [...agents.values()], get: (id) => agents.get(id) },
    commands: { register: (definition) => { commands.push(definition); return () => {} } },
    effect: (factory) => factory(),
    inject: (_deps, callback) => callback({
      connection: { fetch: { register: (route) => { registered.push(route); return () => {} } } },
      effect: (factory) => factory(),
    }),
    on: () => () => {},
    systemPrompt: { context: () => () => {} },
    get: (name) => {
      if (name !== 'sessionController') return undefined
      return {
        async list() { return { items: [{ sessionId: 'session-a' }, { sessionId: 'session-b' }] } },
        async prompt(request, signal) {
          if (!signal) throw new Error('prompt requires a signal')
          prompts.push(request)
          return { accepted: true }
        },
      }
    },
  }
  const dispose = apply(ctx, {
    dataFile: file,
    historyLimit: 50,
    serialMode: false,
    sendCooldownMs: 0,
    dedupeWindowMs: 0,
    ...config,
  })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(registered.length, 1)
  return { route: registered[0], commands, prompts, dispose, file }
}

const post = (route, body, headers = {}) => route.fetch(new Request('http://localhost/api/group-talk-l', {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
}))

test('the authenticated Fetch route acts only for the human operator', async () => {
  const { route, dispose } = await mount()

  const missing = await route.fetch(new Request('http://localhost/api/group-talk-l', { method: 'GET' }))
  assert.equal(missing.status, 200)
  assert.deepEqual((await missing.json()).groups, [])

  const created = await post(route, {
    action: 'create',
    name: 'Panel room',
    members: [{ sessionId: 'session-b', alias: 'bob', role: 'Designer' }],
  })
  assert.equal(created.status, 200)
  const group = (await created.json()).group
  assert.equal(group.me.alias, 'human')
  assert.equal(group.me.isOwner, true)

  const listed = await route.fetch(new Request('http://localhost/api/group-talk-l', { method: 'GET' }))
  const listBody = await listed.json()
  assert.equal(listBody.groups.length, 1)
  assert.equal(typeof listBody.limits.maxMessageChars, 'number')
  assert.equal(typeof listBody.usage.sender.messages, 'number')
  assert.match(listBody.version, /^\d+\.\d+\.\d+$/u)
  assert.equal(listBody.capabilities.inRoom, true)
  assert.equal(listBody.capabilities.priority, true)

  const sent = await post(route, { action: 'send', group: group.id, target: '@bob', message: 'panel message' })
  assert.equal(sent.status, 200)
  assert.equal((await sent.json()).deliveries[0].status, 'delivered')

  // The panel may post a list instead of a comma string; duplicates collapse.
  const multi = await post(route, { action: 'send', group: group.id, targets: ['@bob', '@bob'], message: 'array target' })
  assert.equal(multi.status, 200)
  assert.equal((await multi.json()).deliveries.length, 1)

  // Body-level identity is not trusted: an agent session cannot use the Web route.
  const impersonate = await post(route, { sessionId: 'session-b', action: 'send', group: group.id, target: '@bob', message: 'spoof' })
  assert.equal(impersonate.status, 403)
  assert.equal((await impersonate.json()).error.code, 'human-only')
  const impersonateGet = await route.fetch(new Request('http://localhost/api/group-talk-l?sessionId=session-b', { method: 'GET' }))
  assert.equal(impersonateGet.status, 403)

  const audit = await post(route, { action: 'audit', group: group.id, limit: 20 })
  assert.equal(audit.status, 200)
  assert.equal((await audit.json()).total, 1)

  const humanLeave = await post(route, { action: 'leave', group: group.id })
  assert.equal(humanLeave.status, 400)
  assert.equal((await humanLeave.json()).error.code, 'human-cannot-leave')

  const crossOrigin = await route.fetch(new Request('http://localhost/api/group-talk-l', {
    method: 'GET',
    headers: { origin: 'https://evil.example' },
  }))
  assert.equal(crossOrigin.status, 403)
  const crossSite = await route.fetch(new Request('http://localhost/api/group-talk-l', {
    method: 'GET',
    headers: { 'sec-fetch-site': 'cross-site' },
  }))
  assert.equal(crossSite.status, 403)

  const badJson = await post(route, '{not json')
  assert.equal(badJson.status, 400)
  const wrongType = await route.fetch(new Request('http://localhost/api/group-talk-l', {
    method: 'POST',
    headers: { 'content-type': 'text/plain' },
    body: '{}',
  }))
  assert.equal(wrongType.status, 415)
  const tooLarge = await post(route, JSON.stringify({ action: 'noop', pad: 'x'.repeat(300000) }))
  assert.equal(tooLarge.status, 413)

  const deleted = await post(route, { action: 'delete', group: group.id })
  assert.equal(deleted.status, 200)
  dispose()
})

test('an unusable store fails closed instead of showing an empty panel', async () => {
  const bad = JSON.stringify({
    version: 1,
    groups: {
      grp_bad: {
        id: 'grp_bad',
        name: 'Broken room',
        topic: '',
        ownerSessionId: 'human',
        status: 'active',
        createdAt: 1,
        updatedAt: 1,
        members: [{ sessionId: 'session-b', alias: 'bob', role: 'Reviewer', duties: '', joinedAt: 1 }],
        messages: [],
        audit: [],
      },
    },
    usage: { day: '', senders: {}, groups: {}, targets: {}, lastSend: {} },
  })
  const { route, dispose } = await mount({ before: bad })
  const listed = await route.fetch(new Request('http://localhost/api/group-talk-l', { method: 'GET' }))
  assert.equal(listed.status, 503)
  assert.equal((await listed.json()).error.code, 'store-unavailable')
  const created = await post(route, { action: 'create', name: 'Should not write' })
  assert.equal(created.status, 503)
  dispose()
})

test('GET is conditional (ETag), bounded by limit, and no longer ships the whole help text every poll', async () => {
  const { route, dispose } = await mount()
  const created = await post(route, { action: 'create', name: 'Paged', members: [{ sessionId: 'session-b', alias: 'bob' }] })
  const groupId = (await created.json()).group.id
  for (let index = 0; index < 3; index += 1) {
    await post(route, { action: 'send', group: groupId, target: '@bob', message: `message ${index}` })
  }
  const first = await route.fetch(new Request('http://localhost/api/group-talk-l?sessionId=human&limit=2'))
  assert.equal(first.status, 200)
  const body = await first.json()
  assert.equal(body.help, undefined)
  assert.ok(body.gate && typeof body.gate.paused === 'boolean')
  assert.ok(Array.isArray(body.relays))
  assert.equal(body.groups[0].messagesShown, 2)
  assert.equal(body.groups[0].messageTotal, 4)
  assert.equal(body.groups[0].hasOlder, true)
  const etag = first.headers.get('etag')
  assert.ok(etag)
  const second = await route.fetch(new Request('http://localhost/api/group-talk-l?sessionId=human&limit=2', {
    headers: { 'if-none-match': etag },
  }))
  assert.equal(second.status, 304)
  dispose()
})

test('a cross-site POST without the panel header is refused before it can mutate state', async () => {
  const { route, dispose } = await mount()
  const response = await post(route, { action: 'create', name: 'CSRF' }, { origin: 'http://localhost' })
  assert.equal(response.status, 403)
  const ok = await post(route, { action: 'create', name: 'CSRF' }, { origin: 'http://localhost', 'x-group-talk-l': '1' })
  assert.equal(ok.status, 200)
  dispose()
})

test('HTTP actions cover pause, relay, export, topic and localized errors', async () => {
  const { route, dispose } = await mount()
  const created = await post(route, { action: 'create', name: 'Ops', members: [{ sessionId: 'session-b', alias: 'bob' }] })
  const group = (await created.json()).group
  const paused = await post(route, { action: 'pause', group: group.id })
  assert.equal((await paused.json()).group.paused, true)
  const held = await post(route, { action: 'send', group: group.id, target: '@bob', message: 'held', broadcast: false })
  assert.equal((await held.json()).held, true)
  const resumed = await post(route, { action: 'resume', group: group.id })
  assert.equal((await resumed.json()).group.paused, false)

  const topic = await post(route, { action: 'setTopic', group: group.id, topic: 'Ship on Friday' })
  assert.equal((await topic.json()).group.topic, 'Ship on Friday')

  const rules = await post(route, { action: 'setRules', group: group.id, rules: 'Only verified facts.' })
  assert.equal((await rules.json()).group.rules, 'Only verified facts.')
  const createdWithRules = await post(route, { action: 'create', name: 'Rules room', rules: 'Speak only with 70% certainty.' })
  const ruled = (await createdWithRules.json()).group
  assert.equal(ruled.rules, 'Speak only with 70% certainty.')
  const rulesTooLong = await post(route, { action: 'setRules', group: group.id, rules: 'x'.repeat(1001), lang: 'zh' })
  assert.equal(rulesTooLong.status, 400)
  assert.equal((await rulesTooLong.json()).error.code, 'invalid-rules')

  const relay = await post(route, { action: 'relay', to: '@bob', intent: 'confirm', message: 'Confirm the date?' })
  assert.equal((await relay.json()).relay.status, 'delivered')

  const exported = await post(route, { action: 'export', group: group.id })
  const markdown = (await exported.json()).text
  assert.match(markdown, /# Ops/u)
  assert.match(markdown, /Confirm the date\?/u)

  const localized = await post(route, { action: 'send', group: 'missing-group', target: '@bob', message: 'hi', lang: 'zh' })
  assert.equal(localized.status, 404)
  const failure = await localized.json()
  assert.equal(failure.error.code, 'group-not-found')
  assert.match(failure.error.message, /找不到/u)
  assert.ok(failure.error.messageEn)

  const preview = await post(route, { action: 'preview', group: group.id, target: '*', message: 'broadcast' })
  const previewBody = await preview.json()
  assert.equal(previewBody.target, '*')
  assert.ok(previewBody.recipients.length >= 1)
  assert.ok(Number.isFinite(previewBody.estimatedTokens))
  dispose()
})

test('history paging and archive search are reachable over HTTP', async () => {
  const { route, dispose } = await mount()
  const created = await post(route, { action: 'create', name: 'Cursor', members: [{ sessionId: 'session-b', alias: 'bob' }] })
  const groupId = (await created.json()).group.id
  for (let index = 0; index < 5; index += 1) {
    await post(route, { action: 'send', group: groupId, target: '@bob', message: `alpha ${index}` })
  }

  const newest = await route.fetch(new Request('http://localhost/api/group-talk-l?sessionId=human&limit=2'))
  const newestBody = await newest.json()
  const shown = newestBody.groups[0].messages
  assert.equal(shown.length, 2)
  const cursor = newestBody.groups[0].earliestAt
  assert.equal(cursor, shown[0].at)

  const older = await route.fetch(new Request(`http://localhost/api/group-talk-l?sessionId=human&limit=2&before=${cursor}`))
  const olderBody = await older.json()
  assert.ok(olderBody.groups[0].messages.every((message) => message.at < cursor))
  assert.equal(olderBody.groups[0].hasOlder, true)

  const page = await post(route, { action: 'history', group: groupId, before: cursor, limit: 3 })
  assert.equal(page.status, 200)
  const pageBody = await page.json()
  assert.equal(pageBody.page.messages.length, 3)
  assert.equal(pageBody.page.hasOlder, true)
  assert.equal(pageBody.page.fromArchive, false)

  const hits = await post(route, { action: 'search', group: groupId, query: 'alpha', limit: 5 })
  assert.equal(hits.status, 200)
  const hitsBody = await hits.json()
  assert.equal(hitsBody.hits.length, 5)
  assert.equal(hitsBody.hits[0].excerpt.includes('alpha'), true)
  assert.equal(typeof hitsBody.archiveAvailable, 'boolean')

  const short = await post(route, { action: 'search', group: groupId, query: '   ' })
  assert.equal(short.status, 400)
  assert.equal((await short.json()).error.code, 'bad-request')
  dispose()
})

test('the panel may mark one send as a queue jump', async () => {
  const { route, dispose } = await mount({ config: { serialMode: true } })
  const created = await post(route, { action: 'create', name: 'Jump room', members: [{ sessionId: 'session-b', alias: 'bob', role: 'Designer' }] })
  const group = (await created.json()).group
  // No window is open yet, so the flag is inert but must be accepted.
  const plain = await post(route, { action: 'send', group: group.id, target: '@bob', message: 'first' })
  assert.equal(plain.status, 200)
  const jumped = await post(route, { action: 'send', group: group.id, target: '@bob', message: 'second', jump: true })
  assert.equal(jumped.status, 200)
  const body = await jumped.json()
  assert.notEqual(body.queued, true)
  assert.equal(body.message.jumped, true, 'the flag is recorded on the message')
  const audit = await post(route, { action: 'audit', group: group.id, limit: 20 })
  const rows = (await audit.json()).audit ?? []
  assert.ok(rows.some((row) => row.action === 'serial-jump'), 'the jump is audited')
  dispose()
})

test('the panel can copy a group as settings only', async () => {
  const { route, dispose } = await mount()
  const created = await post(route, {
    action: 'create',
    name: 'Template room',
    topic: 'Weekly review',
    members: [{ sessionId: 'session-b', alias: 'bob', role: 'Reviewer' }],
  })
  const source = (await created.json()).group
  await post(route, { action: 'send', group: source.id, target: '@bob', message: 'old word' })

  const copiedResponse = await post(route, { action: 'copy', group: source.id, name: 'Template room 2' })
  assert.equal(copiedResponse.status, 200)
  const copied = (await copiedResponse.json()).group
  assert.notEqual(copied.id, source.id)
  assert.equal(copied.name, 'Template room 2')
  assert.equal(copied.topic, 'Weekly review')
  assert.equal(copied.me.isOwner, true)
  assert.ok(!copied.messages.some((message) => message.text === 'old word'), 'the transcript is not copied')
  assert.equal(copied.members.some((member) => member.alias === 'bob' && member.role === 'Reviewer'), true, 'the member role is copied')

  const listed = await route.fetch(new Request('http://localhost/api/group-talk-l', { method: 'GET' }))
  const groups = (await listed.json()).groups
  assert.equal(groups.filter((group) => group.name.startsWith('Template room')).length, 2)

  const duplicate = await post(route, { action: 'copy', group: source.id, name: 'Template room' })
  assert.equal(duplicate.status, 400)
  assert.equal((await duplicate.json()).error.code, 'group-exists')
  dispose()
})
