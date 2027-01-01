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
  // entry lives ABOVE the plugin menu: a `sidebar.panellist` row with a tiny order
  "const PANEL_ID = 'human-history'",
  "name: 'sidebar.panellist'",
  "order: 1,",
  "name: 'main',",
  "key: PANEL_ID,",
  "function createIconComponent()",
  // footer stays as the explicit fallback, never the primary mount
  "const FOOTER_SPEC = { name: 'sidebar.footer.action', id: 'human-history-entry', order: 30, locale: NS }",
]

test('client.js keeps the merged-sidebar markers', () => {
  for (const marker of markers) {
    assert.ok(client.includes(marker), 'missing marker: ' + marker)
  }
})

test('client.js mounts a panellist row first and only falls back to the footer', () => {
  const pageInjects = client.match(/pageCtx\.slots\.inject\('([a-z.]+)'/g) || []
  assert.deepEqual(
    pageInjects.sort(),
    ["pageCtx.slots.inject('main'", "pageCtx.slots.inject('sidebar.panellist'"],
    'the row and its panel are the only page-level slots',
  )
  const fallback = client.match(/registerFooterFallback\(\)/g) || []
  assert.equal(fallback.length, 2, 'one immediate fallback call plus one delayed retry')
  assert.ok(!client.includes('sidebar.session.action'), 'the HOC slot is gone: it was never registered')
})

test('client.js renders the dialog inline inside the main panel', () => {
  assert.ok(client.includes("className: 'hh-panel' + (inline ? ' hh-panel-inline' : '')"), 'inline frame variant missing')
  assert.ok(client.includes('inline: true'), 'panel component must request the inline frame')
  assert.ok(client.includes("document.querySelector('.hh-rail-icon')"), 'entry check must look for the rail glyph')
})

test('client.js never calls the topic-card attachment route', () => {
  // attachments are rendered as text only: the route only serves live pending cards
  assert.ok(!client.includes('/api/topic-card/attachment'), 'attachment route must not be called')
})
