import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import vm from 'node:vm'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function makeReact() {
  const state = new Map()
  let cursor = 0
  return {
    resetRender() { cursor = 0 },
    createElement(type, props, ...children) {
      return { type, props: { ...(props || {}), children: children.length === 0 ? undefined : children.length === 1 ? children[0] : children } }
    },
    useState(initial) {
      const index = cursor++
      if (!state.has(index)) state.set(index, typeof initial === 'function' ? initial() : initial)
      const value = state.get(index)
      return [value, next => state.set(index, typeof next === 'function' ? next(value) : next)]
    },
    useEffect() {},
    useMemo(factory) { return factory() },
  }
}

function loadBundle() {
  const code = readFileSync(resolve(root, 'client.js'), 'utf8')
  let definition = null
  const sandbox = {
    window: { __ModuleLoader__: { load(value) { definition = value } } },
    console,
    setTimeout,
    clearTimeout,
    Promise,
  }
  vm.createContext(sandbox)
  new vm.Script(code, { filename: 'client.js' }).runInContext(sandbox)
  assert.ok(definition, 'bundle called ModuleLoader.load')
  assert.equal(definition.id, '@dc165015/dsh-custom-plugins-tab')
  const react = makeReact()
  const exported = definition.factory(id => {
    if (id === 'react') return react
    throw new Error('unexpected require: ' + id)
  })
  return { exported, react }
}

function fakeContext(rowsRef) {
  const listeners = new Map()
  const cleanups = []
  const locale = {
    dict: null,
    register(namespace, dict) { this.namespace = namespace; this.dict = dict; return () => {} },
    bind() { return key => (locale.dict.zh[key] || locale.dict.en[key] || key) },
    resolveText(text) { return text && typeof text === 'object' ? (text.zh || text.en || '') : String(text || '') },
  }
  const slots = {
    inject(name, callback) { this.slotName = name; return callback() },
    register(registration, component) { this.registration = registration; this.component = component; return () => {} },
  }
  const remote = {
    pluginManager: { async listBundles(options) { remote.listCalls.push(options); return rowsRef.envelope || { ok: true, value: rowsRef.rows } } },
    listCalls: [],
    $on(event, callback) { listeners.set('remote:' + event, callback); return () => listeners.delete('remote:' + event) },
  }
  const ctx = {
    locale,
    slots,
    remote,
    effect(factory) { const disposer = factory(); if (typeof disposer === 'function') cleanups.push(disposer); return disposer },
    on(event, callback) { listeners.set('ctx:' + event, callback); return () => listeners.delete('ctx:' + event) },
    listeners,
    cleanups,
  }
  return ctx
}

function walk(node, visit) {
  if (node === null || node === undefined || typeof node !== 'object') return
  if (Array.isArray(node)) { for (const child of node) walk(child, visit); return }
  visit(node)
  if (node.props) walk(node.props.children, visit)
}

function textOf(node) {
  let out = ''
  walk(node, value => { if (typeof value.props.children === 'string' || typeof value.props.children === 'number') out += String(value.props.children) })
  return out
}

test('built client.js is up to date with lib/core.cjs and the template', () => {
  const result = spawnSync(process.execPath, ['scripts/build-client.mjs', '--check'], { cwd: root, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr || result.stdout)
})

test('bundle registers plugins.tab custom, refreshes on host events, filters rows and passes openPackage through', async () => {
  const { exported, react } = loadBundle()
  assert.deepEqual([...exported.inject], ['slots', 'locale', 'remote', 'remote:pluginManager'])
  const rowsRef = {
    rows: [
      { name: '@dc165015/beta', installed: true, enabled: false, availability: 'missing', version: '2.0.0', description: 'Beta desc', official: false, meta: { title: { zh: '贝塔', en: 'Beta' } } },
      { name: '@dc165015/alpha', installed: true, enabled: true, version: '1.0.0', official: false, meta: { title: { zh: '阿尔法', en: 'Alpha' }, description: { zh: '阿尔法说明', en: 'Alpha desc' } } },
      { name: '@deepseek-ai/official', installed: true, enabled: true, official: true },
      { name: '@dc165015x/not-ours', installed: true, enabled: true, official: false },
      { name: '@dc165015/not-installed', installed: false, enabled: false, official: false },
    ],
  }
  const ctx = fakeContext(rowsRef)
  exported.apply(ctx)
  assert.equal(ctx.slots.slotName, 'plugins.tab')
  assert.equal(ctx.slots.registration.name, 'plugins.tab')
  assert.equal(ctx.slots.registration.id, 'custom')
  assert.equal(ctx.slots.registration.locale, 'custom-plugins-tab')
  assert.equal(ctx.slots.registration.label(), '自定义')
  assert.equal(typeof ctx.slots.component, 'function')

  const changed = ctx.listeners.get('remote:plugin-manager/changed')
  assert.equal(typeof changed, 'function')
  changed()
  await new Promise(r => setTimeout(r, 0))
  assert.equal(ctx.remote.listCalls.length, 1)
  assert.equal(Object.keys(ctx.remote.listCalls[0]).length, 0, 'listBundles is called with an empty filter object')

  const opened = []
  react.resetRender()
  const tree = ctx.slots.component({ openPackage(name) { opened.push(name) } })
  const rows = []
  walk(tree, node => { if (node.type === 'button' && typeof node.props.className === 'string' && node.props.className.includes('cpt-row')) rows.push(node) })
  assert.equal(rows.length, 2, 'only installed @dc165015/ bundles are rendered')
  const rendered = textOf(tree)
  assert.match(rendered, /自定义插件/)
  assert.match(rendered, /阿尔法/)
  assert.match(rendered, /贝塔/)
  assert.doesNotMatch(rendered, /official/)
  assert.doesNotMatch(rendered, /not-ours/)
  assert.match(textOf(rows[0]), /@dc165015\/alpha/)
  assert.match(textOf(rows[1]), /@dc165015\/beta/)
  assert.match(textOf(rows[1]), /缺失/)
  assert.match(textOf(rows[1]), /已停用/)
  rows[0].props.onClick()
  assert.deepEqual(opened, ['@dc165015/alpha'])
  assert.equal(react.resetRender && typeof tree.type, 'string')
  for (const cleanup of ctx.cleanups) cleanup()
})

test('bundle error state is rendered with retry instead of an empty success list', async () => {
  const { exported, react } = loadBundle()
  const rowsRef = { rows: null }
  const ctx = fakeContext(rowsRef)
  exported.apply(ctx)
  ctx.listeners.get('remote:plugin-manager/changed')()
  await new Promise(r => setTimeout(r, 0))
  react.resetRender()
  const tree = ctx.slots.component({ openPackage() {} })
  const text = textOf(tree)
  assert.match(text, /读取插件清单失败/)
  assert.match(text, /Invalid plugin bundle response/)
  const buttons = []
  walk(tree, node => { if (node.type === 'button' && node.props.children === '重试') buttons.push(node) })
  assert.equal(buttons.length, 1)
  assert.equal(typeof buttons[0].props.onClick, 'function')
  for (const cleanup of ctx.cleanups) cleanup()
})

test('bundle surfaces a failed Remote result envelope with its host error message', async () => {
  const { exported, react } = loadBundle()
  const rowsRef = { envelope: { ok: false, error: { code: 'DOWN', message: 'host unreachable' } } }
  const ctx = fakeContext(rowsRef)
  exported.apply(ctx)
  ctx.listeners.get('remote:plugin-manager/changed')()
  await new Promise(r => setTimeout(r, 0))
  react.resetRender()
  const tree = ctx.slots.component({ openPackage() {} })
  const text = textOf(tree)
  assert.match(text, /读取插件清单失败/)
  assert.match(text, /pluginManager\.listBundles failed: DOWN: host unreachable/)
  assert.doesNotMatch(text, /Invalid plugin bundle response/)
  for (const cleanup of ctx.cleanups) cleanup()
})
