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
  // single sidebar registration (spec object + component)
  "const spec = { name: 'sidebar.footer.action', id: 'human-history-entry', order: 30, locale: NS }",
]

test('client.js keeps the merged-sidebar markers', () => {
  for (const marker of markers) {
    assert.ok(client.includes(marker), 'missing marker: ' + marker)
  }
})

test('client.js registers exactly one sidebar footer row', () => {
  const rows = client.match(/ctx\.slots\.register\(spec, createSidebarEntry\(ctx\)\)/g) || []
  assert.equal(rows.length, 1, 'expected exactly one sidebar footer registration')
})

test('client.js never calls the topic-card attachment route', () => {
  // attachments are rendered as text only: the route only serves live pending cards
  assert.ok(!client.includes('/api/topic-card/attachment'), 'attachment route must not be called')
})
