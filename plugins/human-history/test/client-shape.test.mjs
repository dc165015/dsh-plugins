import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

const here = dirname(fileURLToPath(import.meta.url))
const client = readFileSync(join(here, '..', 'client.js'), 'utf8')

const markers = [
  // entry label renamed to the merged name
  "menuTitle: '人类历史'",
  // tabs
  "tabTalk: '人话历史'",
  "tabCards: '人批历史'",
  "className: 'hh-tab' + (tab === 'talk' ? ' is-active' : '')",
  // topic-card data source (read-only, merged tab)
  "'/api/topic-card/history'",
  // human-history routes still in place
  "'/api/human-history/messages'",
  "'/api/human-history/locate'",
  // locate machinery kept
  "function createLocator(ctx, t)",
  // entry lives ABOVE the New Session row: the HOC slot wrapping it
  "const TOP_SPEC = { name: 'sidebar.session.action', id: 'human-history-top', order: 0, locale: NS }",
  "function createTopEntry(ctx)",
  "className: 'hh-top' + (wide ? '' : ' hh-top-rail')",
  // footer stays as the explicit fallback, never the primary mount
  "const FOOTER_SPEC = { name: 'sidebar.footer.action', id: 'human-history-entry', order: 30, locale: NS }",
]

test('client.js keeps the merged-sidebar markers', () => {
  for (const marker of markers) {
    assert.ok(client.includes(marker), 'missing marker: ' + marker)
  }
})

test('client.js mounts the entry on the New Session HOC slot, not on the footer', () => {
  const injects = client.match(/ctx\.slots\.inject\('([a-z.]+)'/g) || []
  assert.deepEqual(injects, ["ctx.slots.inject('sidebar.session.action'"], 'only the HOC slot may be injected')
  const top = client.match(/tryRegister\(TOP_SPEC\.name, TOP_SPEC, createTopEntry\(ctx\)\)/g) || []
  assert.equal(top.length, 1, 'expected exactly one HOC registration attempt')
  const footer = client.match(/tryRegister\(FOOTER_SPEC\.name, FOOTER_SPEC, createSidebarEntry\(ctx\)\)/g) || []
  assert.equal(footer.length, 1, 'footer fallback must exist exactly once')
})

test('client.js passes the wrapped New Session row through', () => {
  const pass = client.match(/props && props\.children/g) || []
  assert.ok(pass.length >= 1, 'the HOC must render its children (the New Session button)')
  assert.ok(client.includes("document.querySelector('.hh-top')"), 'entry check must look for the new wrapper first')
})

test('client.js never calls the topic-card attachment route', () => {
  // attachments are rendered as text only: the route only serves live pending cards
  assert.ok(!client.includes('/api/topic-card/attachment'), 'attachment route must not be called')
})
