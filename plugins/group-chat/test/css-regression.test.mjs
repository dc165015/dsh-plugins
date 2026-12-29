import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const source = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')

function rule(selector) {
  const start = source.indexOf(`${selector} {`)
  assert.notEqual(start, -1, `${selector} CSS rule is missing`)
  const end = source.indexOf('}', start)
  return source.slice(start, end)
}

test('message rows cannot shrink inside the scrolling transcript', () => {
  // Regression: 62 messages were squeezed to 1px by flex-shrink. The transcript
  // must scroll, not compress its children.
  assert.match(source, /\.dsh-group-talk-l-message \{[^}]*flex:\s*none/u)
  assert.match(rule('.dsh-group-talk-l-members'), /overflow-y:\s*auto/u)
  assert.match(rule('.dsh-group-talk-l-messages'), /min-height:\s*0/u)
})

test('collapsed panes and in-room audit keep dedicated layout hooks', () => {
  assert.match(source, /\.dsh-group-talk-l-shell-list-collapsed/u)
  assert.match(source, /\.dsh-group-talk-l-audit-modal/u)
  assert.match(source, /flex-wrap:\s*wrap/u)
})

test('the settings dialog lays out in columns inside a scrolling body', () => {
  // Regression: 13 quota rows pushed the dialog past the viewport and the body
  // could not scroll, so the buttons at the bottom were unreachable.
  assert.match(rule('.dsh-group-talk-l-settings'), /display:\s*grid/u)
  assert.match(rule('.dsh-group-talk-l-settings'), /repeat\(auto-fit, minmax\(300px, 1fr\)\)/u)
  assert.match(rule('.dsh-group-talk-l-settings'), /overflow-y:\s*auto/u)
  assert.match(rule('.dsh-group-talk-l-settings'), /flex:\s*1 1 auto/u)
  assert.match(rule('.dsh-group-talk-l-settings'), /min-height:\s*0/u)
  assert.match(rule('.dsh-group-talk-l-settings'), /max-height:\s*none/u)
  assert.doesNotMatch(source, /\.dsh-group-talk-l-settings \{[^}]*calc\(100vh - 148px\)/u)
  assert.match(rule('.dsh-group-talk-l-settings-content'), /flex:\s*1 1 auto/u)
  assert.match(rule('.dsh-group-talk-l-settings-content'), /min-height:\s*0/u)
  assert.match(rule('.dsh-group-talk-l-modal.dsh-group-talk-l-modal'), /position:\s*relative/u)
  assert.match(rule('.dsh-group-talk-l-resize-layer'), /pointer-events:\s*none/u)
  assert.match(rule('.dsh-group-talk-l-resize-handle'), /pointer-events:\s*auto/u)
  assert.match(rule('.dsh-group-talk-l-resize-se'), /cursor:\s*nwse-resize/u)
  assert.match(rule('.dsh-group-talk-l-resize-ne'), /cursor:\s*nesw-resize/u)
  assert.match(rule('.dsh-group-talk-l-limit-grid'), /repeat\(auto-fill, minmax\(300px, 1fr\)\)/u)
  assert.match(rule('.dsh-group-talk-l-settings > .dsh-group-talk-l-limits-card'), /grid-column:\s*1 \/ -1/u)
  assert.match(rule('.dsh-group-talk-l-control-row'), /justify-content: space-between/u)
  assert.match(rule('.dsh-group-talk-l-control-label'), /font-size: 13px/u)
  assert.match(rule('.dsh-group-talk-l-limit-grid .dsh-group-talk-l-select'), /min-width: 0/u)
  assert.match(rule('.dsh-group-talk-l-limit-input-slot'), /width: 88px/u)
  assert.match(rule('.dsh-group-talk-l-limit-input-slot > *'), /width: 100%/u)
  assert.match(rule('.dsh-group-talk-l-limit-grid .dsh-group-talk-l-limit-line'), /display: flex/u)
  // 宿主 .YND1Ca_dialog 与我们同为单类选择器、文档顺序在后 → 必须重复类名抬优先级才能赢
  assert.match(rule('.dsh-group-talk-l-modal.dsh-group-talk-l-modal'), /width:\s*min\(1040px, calc\(100vw - 48px\)\)/u)
  assert.match(rule('.dsh-group-talk-l-modal.dsh-group-talk-l-modal'), /max-height:\s*min\(92vh, 100%\)/u)
  assert.doesNotMatch(source, /\n\.dsh-group-talk-l-modal \{/u, 'single-class width rule would lose to the host dialog rule')
  assert.match(source, /\.dsh-group-talk-l-settings \{ grid-template-columns: minmax\(0, 1fr\)/u, 'single column on narrow windows')
})
test('the relay log keeps its fold and detail hooks (2.4.23)', () => {
  assert.match(rule('.dsh-group-talk-l-relay-row'), /width:\s*100%/u)
  assert.match(rule('.dsh-group-talk-l-relay-row'), /text-align:\s*left/u)
  assert.match(source, /\.dsh-group-talk-l-relay-row\[aria-expanded="true"\] \{/u)
  assert.match(rule('.dsh-group-talk-l-relay-grid'), /grid-template-columns:\s*60px minmax\(0, 1fr\)/u)
  assert.match(rule('.dsh-group-talk-l-relay-msg-text'), /white-space:\s*pre-wrap/u)
  assert.match(rule('.dsh-group-talk-l-relay-msg-text'), /overflow:\s*auto/u)
})

test('messages are spaced apart and grouped rows no longer overlap (2.7.0)', () => {
  assert.match(rule('.dsh-group-talk-l-messages'), /gap:\s*12px/u)
  assert.match(rule('.dsh-group-talk-l-message-grouped'), /margin-top:\s*0/u)
})
