import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

/** Load the client bundle and execute its `apply` against a tiny slot harness. */
function loadClientModule(React, primitives, globals = {}) {
  let exported
  const context = {
    locale: { register: () => {} },
    effect: (factory) => factory(),
    uiWorkspace: { openSession: () => {} },
    slots: {
      inject: (name, install) => install(),
      register: (_definition, component) => {
        context.component = component
        return () => {}
      },
    },
  }
  const document = {
    createElement: () => ({ dataset: {}, textContent: "" }),
    head: { appendChild: () => {} },
    querySelector: () => null,
    addEventListener: () => {},
    removeEventListener: () => {},
    hidden: false,
  }
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load: ({ factory }) => {
          exported = factory((name) => (name === "react" ? React : primitives))
        },
      },
    },
    document,
    console,
    // Effects only run in the effectful mode; real timers/fetch keep a mount
    // from failing on browser globals the test VM does not provide.
    setInterval: () => 0,
    clearInterval: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    URLSearchParams,
    AbortSignal: { timeout: () => undefined },
    fetch: () => Promise.reject(new Error("offline")),
    ...globals,
  }
  vm.runInNewContext(readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8'), sandbox)
  exported.apply(context)
  return { component: context.component, internals: exported.__internals }
}

function loadClient(React, primitives) {
  return loadClientModule(React, primitives).component
}

function fakeReact({ initiallyOpen = false, runEffects = false, stateful = false } = {}) {
  let stateIndex = 0
  const slots = []
  const Fragment = Symbol("Fragment")
  const createElement = (type, props, ...children) => {
    const flat = children.flat(Infinity)
    return {
      type,
      props: { ...(props ?? {}), ...(flat.length === 0 ? {} : { children: flat.length === 1 ? flat[0] : flat }) },
      children: flat,
    }
  }
  return {
    Fragment,
    createElement,
    resetHooks() { stateIndex = 0 },
    useState(initial) {
      const index = stateIndex++
      // `initiallyOpen` only stands in for the header action's boolean `open`
      // state; other components keep their real initial values.
      if (!stateful) return [index === 0 && initial === false ? initiallyOpen : initial, () => {}]
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial
      return [slots[index], (next) => { slots[index] = typeof next === 'function' ? next(slots[index]) : next }]
    },
    useEffect(effect) {
      // Real React runs effects after commit; running them inline is enough to
      // surface a dangling reference in an effect body.
      if (runEffects) effect()
    },
    useMemo(factory) { return factory() },
    useCallback(factory) { return factory },
    useRef(value) { return { current: value } },
  }
}

/** Render with hooks reset so a stateful `fakeReact` pass starts at slot 0. */
function rerender(React, node) {
  React.resetHooks?.()
  return render(node, React.Fragment)
}

function fakePrimitives() {
  const passthrough = ({ children }) => children ?? null
  const noop = () => null
  return {
    Button: passthrough,
    Checkbox: noop,
    Input: noop,
    Modal: ({ open, children }) => (open ? children : null),
    StateDot: noop,
    Switch: noop,
    Tag: passthrough,
    Tooltip: passthrough,
    IconChevronLeftOutlineRegular: noop,
    IconEditOutlineRegular: noop,
    IconPaperPlaneOutlineRegular: noop,
    IconPlusOutlineRegular: noop,
    IconRefreshOutlineRegular: noop,
    IconRightUpOutlineRegular: noop,
    IconTrashOutlineRegular: noop,
    IconUserOutlineRegular: noop,
    IconUsersOutlineRegular: noop,
  }
}

function render(node, Fragment) {
  if (node === null || node === undefined || typeof node !== "object") return node
  if (Array.isArray(node)) return node.map((child) => render(child, Fragment))
  if (node.type === Fragment) return node.children.map((child) => render(child, Fragment))
  if (typeof node.type === "function") return render(node.type(node.props), Fragment)
  return { ...node, children: node.children.map((child) => render(child, Fragment)) }
}

function stringsIn(value, found = []) {
  if (typeof value === "string") found.push(value)
  else if (Array.isArray(value)) for (const item of value) stringsIn(item, found)
  else if (value && typeof value === "object") {
    for (const child of value.children ?? []) stringsIn(child, found)
  }
  return found
}

function detailGroup(overrides = {}) {
  return {
    id: 'grp_demo',
    name: 'Release review',
    topic: 'Ship it',
    status: 'active',
    ownerSessionId: 'session-a',
    members: [
      { sessionId: 'session-a', alias: 'owner', role: 'Lead', duties: '' },
      { sessionId: 'session-b', alias: 'bob', role: 'Reviewer', duties: 'Check the diff' },
    ],
    me: { sessionId: 'session-a', alias: 'owner', role: 'Lead', duties: '', isOwner: true },
    messages: [
      { id: 'msg_1', kind: 'system', at: 1, text: 'Group created.', deliveries: [] },
      { id: 'msg_2', kind: 'message', at: 2, fromAlias: 'bob', fromSessionId: 'session-b', target: '@owner', text: 'Ready for review.', deliveries: [{ sessionId: 'session-a', alias: 'owner', status: 'delivered' }] },
    ],
    messageTotal: 2,
    ...overrides,
  }
}

test('the embedded panel renders its initial empty state without a store', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, fakePrimitives())
  const useSessions = (selector) => selector({ ids: [], byId: {}, phase: "ready" })
  const tree = render(React.createElement(internals.GroupCenter, {
    embedded: true,
    open: true,
    onClose: () => {},
    sessionId: 'human',
    useSessions,
    openSession: () => {},
    t: (key) => key,
  }), React.Fragment)
  const strings = stringsIn(tree)
  assert.ok(strings.includes("emptyTitle"))
  assert.ok(strings.includes("emptyText"))
  assert.ok(strings.includes("title"))
})

test('the full-area panel renders inside its page shell', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, fakePrimitives())
  const list = {
    getSnapshot: () => ({ ids: [], byId: {}, phase: 'ready' }),
    subscribe: () => () => {},
  }
  const tree = render(React.createElement(internals.GroupTalkLPanel, {
    sessionList: list,
    closePanel: () => {},
    openSession: () => {},
    t: (key) => key,
  }), React.Fragment)
  const strings = stringsIn(tree)
  assert.ok(strings.includes('panelSubtitle'))
  assert.ok(strings.includes('backToChat'))
  assert.ok(strings.includes('emptyTitle'))
})

test('mounting the group panel runs its effects without a dangling reference', () => {
  const React = fakeReact({ runEffects: true })
  const { internals } = loadClientModule(React, fakePrimitives())
  const list = {
    getSnapshot: () => ({ ids: [], byId: {}, phase: 'ready' }),
    subscribe: () => () => {},
  }
  assert.doesNotThrow(() => render(React.createElement(internals.GroupTalkLPanel, {
    sessionList: list,
    closePanel: () => {},
    openSession: () => {},
    t: (key) => key,
  }), React.Fragment))
  assert.doesNotThrow(() => render(React.createElement(internals.GroupCenter, {
    embedded: true,
    open: true,
    onClose: () => {},
    sessionId: 'human',
    useSessions: (selector) => selector({ ids: [], byId: {}, phase: 'ready' }),
    openSession: () => {},
    t: (key) => key,
  }), React.Fragment))
})

function renderDetail(props = {}) {
  const React = fakeReact()
  const { internals } = loadClientModule(React, fakePrimitives())
  const group = props.group ?? detailGroup()
  const tree = render(React.createElement(internals.GroupDetail, {
    group,
    sessionId: 'session-a',
    busy: '',
    notice: null,
    error: null,
    limits: { replyNudgeAfterMs: 120000 },
    usage: null,
    onSend: () => {},
    onEditRole: () => {},
    onRemoveMember: () => {},
    onOpen: () => {},
    onDissolve: () => {},
    onDelete: () => {},
    onAddMember: () => {},
    onLeave: () => {},
    onNudge: () => {},
    version: '5.0.0',
    t: (key) => key,
    useSessions: (selector) => selector({ byId: {} }),
    ...props.extra,
  }), React.Fragment)
  return stringsIn(tree)
}

test('the composer offers three priority levels and a receipt switch, and no jump switch', () => {
  const strings = renderDetail()
  assert.ok(strings.includes('priorityLow') && strings.includes('priorityMedium') && strings.includes('priorityHigh'), 'three priority options render')
  assert.ok(strings.includes('composerReceipt'), 'the receipt switch label is rendered')
  assert.ok(!strings.includes('composerJump'), 'the one-shot jump switch is gone')
  assert.ok(!strings.includes('serialJumpTag'), 'no jumped badge is drawn before anything jumps')
})

test('the composer defaults to low priority and requests a receipt', () => {
  const React = fakeReact()
  const primitives = { ...fakePrimitives(), Switch: (props) => ({ type: 'SwitchMarker', props, children: [] }) }
  const { internals } = loadClientModule(React, primitives)
  const tree = render(React.createElement(internals.GroupDetail, {
    group: detailGroup(),
    sessionId: 'session-a',
    busy: '',
    notice: null,
    error: null,
    limits: { replyNudgeAfterMs: 120000 },
    usage: null,
    onSend: () => {},
    onEditRole: () => {},
    onRemoveMember: () => {},
    onOpen: () => {},
    onDissolve: () => {},
    onDelete: () => {},
    onAddMember: () => {},
    onLeave: () => {},
    onNudge: () => {},
    prioritySupported: true,
    version: '5.0.0',
    t: (key) => key,
    useSessions: (selector) => selector({ byId: {} }),
  }), React.Fragment)
  let select
  let receiptSwitch
  walk(tree, (node) => {
    if (node.type === 'select' && node.props['aria-label'] === 'priority') select = node
    if (node.type === 'SwitchMarker' && node.props?.label === 'composerReceipt') receiptSwitch = node
  })
  assert.equal(select?.props.value, 'low')
  assert.deepEqual(select?.children.map((option) => option.props.value), ['low', 'medium', 'high'])
  assert.equal(receiptSwitch?.props.checked, true)
})

test('a jumped message is labelled in the transcript', () => {
  const group = detailGroup({
    messages: [
      { id: 'msg_1', kind: 'message', at: 3, fromAlias: 'bob', fromSessionId: 'session-b', target: '@owner', text: 'Jumped in.', jumped: true, deliveries: [] },
    ],
    messageTotal: 1,
  })
  const strings = renderDetail({ group })
  assert.ok(strings.includes('serialJumpTag'), 'the 插队 badge is rendered')
})

test('the group detail renders members, messages, version and owner controls', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, fakePrimitives())
  const group = detailGroup()
  const tree = render(React.createElement(internals.GroupDetail, {
    group,
    sessionId: 'session-a',
    busy: '',
    notice: null,
    error: null,
    limits: { replyNudgeAfterMs: 120000 },
    usage: null,
    onSend: () => {},
    onEditRole: () => {},
    onRemoveMember: () => {},
    onOpen: () => {},
    onDissolve: () => {},
    onDelete: () => {},
    onAddMember: () => {},
    onLeave: () => {},
    onNudge: () => {},
    version: '1.5.0',
    t: (key) => key,
    useSessions: (selector) => selector({ byId: {} }),
  }), React.Fragment)
  const strings = stringsIn(tree)
  assert.ok(strings.includes('Release review'))
  assert.ok(strings.includes('@bob'))
  assert.ok(strings.includes('Ready for review.'))
  assert.ok(strings.includes('dissolve'))
  assert.ok(strings.includes('send'))
  assert.ok(strings.some((value) => value.includes('Host 1.5.0')))
})

test('the create screen renders its session picker and owner fields', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, fakePrimitives())
  const useSessions = (selector) => selector({
    ids: ['session-b'],
    byId: { 'session-b': { sessionId: 'session-b', id: 'session-b', title: 'Other task', updatedAt: 1 } },
    phase: 'ready',
  })
  const tree = render(React.createElement(internals.CreateForm, {
    sessionId: 'session-a',
    useSessions,
    onCreate: () => {},
    onCancel: () => {},
    busy: '',
    error: null,
    t: (key) => key,
  }), React.Fragment)
  const strings = stringsIn(tree)
  assert.ok(strings.includes('name'))
  assert.ok(strings.includes('selectParticipants'))
  assert.ok(strings.includes('createAction'))
  assert.ok(!strings.includes('currentSession'))
})

test('picking a member fills its name with the session title, deduped (2.7.2)', () => {
  const React = fakeReact({ stateful: true, runEffects: true })
  const { internals } = loadClientModule(React, {
    ...markerPrimitives(),
    Checkbox: (props) => ({ type: 'CheckboxMarker', props: { ...props }, children: [] }),
  })
  const useSessions = (selector) => selector({
    ids: ['session-b', 'session-c'],
    byId: {
      'session-b': { sessionId: 'session-b', id: 'session-b', title: 'Release review', updatedAt: 2 },
      'session-c': { sessionId: 'session-c', id: 'session-c', title: 'Release review', updatedAt: 1 },
    },
    phase: 'ready',
  })
  const node = React.createElement(internals.CreateForm, {
    sessionId: 'session-a',
    useSessions,
    onCreate: () => {},
    onCancel: () => {},
    busy: '',
    error: null,
    t: (key) => key,
  })
  const first = rerender(React, node)
  const boxes = []
  walk(first, (item) => { if (item.type === 'CheckboxMarker') boxes.push(item) })
  assert.equal(boxes.length, 2)
  boxes[0].props.onChange()
  const second = rerender(React, node)
  const aliasInputs = (tree) => {
    const found = []
    walk(tree, (item) => { if (item.type === 'InputMarker' && item.props['aria-label'] === 'alias') found.push(item) })
    return found
  }
  assert.equal(aliasInputs(second)[0]?.props.value, 'Release-review', 'the session title is the default name')
  const boxesSecond = []
  walk(second, (item) => { if (item.type === 'CheckboxMarker') boxesSecond.push(item) })
  boxesSecond[1].props.onChange()
  const third = rerender(React, node)
  assert.deepEqual(aliasInputs(third).map((item) => item.props.value), ['Release-review', 'Release-review-2'], 'a duplicate title gets a suffix')
})

test('a preselected session takes the title as its default name (2.7.2)', () => {
  const React = fakeReact({ stateful: true, runEffects: true })
  const { internals } = loadClientModule(React, markerPrimitives())
  const useSessions = (selector) => selector({
    ids: ['session-b'],
    byId: { 'session-b': { sessionId: 'session-b', id: 'session-b', title: '插件 加工', updatedAt: 1 } },
    phase: 'ready',
  })
  const node = React.createElement(internals.CreateForm, {
    sessionId: 'session-a',
    useSessions,
    preselectId: 'session-b',
    onCreate: () => {},
    onCancel: () => {},
    busy: '',
    error: null,
    t: (key) => key,
  })
  rerender(React, node)
  const second = rerender(React, node)
  const found = []
  walk(second, (item) => { if (item.type === 'InputMarker' && item.props['aria-label'] === 'alias') found.push(item) })
  assert.equal(found[0]?.props?.value, '插件-加工', 'the preselected member is named after its session title')
})

test('waiting survives system rows, covers #role, and clears on a reply', () => {
  const { internals } = loadClientModule(fakeReact(), fakePrimitives())
  const base = {
    status: 'active',
    messages: [
      { id: 's1', kind: 'system', at: 1, text: 'created' },
      { id: 'm1', kind: 'message', at: 10, fromSessionId: 'a', target: '#Reviewer', deliveries: [{ sessionId: 'b', alias: 'bob', status: 'delivered' }] },
      { id: 's2', kind: 'system', at: 20, text: 'bob joined' },
    ],
  }
  const waiting = internals.deriveWaiting(base, 'a')
  assert.equal(waiting.target, '#Reviewer')
  assert.equal(waiting.since, 10)
  assert.equal(waiting.nudgeable, true)

  const replied = {
    ...base,
    messages: [...base.messages, { id: 'm2', kind: 'message', at: 30, fromSessionId: 'b', target: '@a', deliveries: [] }],
  }
  assert.equal(internals.deriveWaiting(replied, 'a'), null)

  const failed = {
    ...base,
    messages: [{ id: 'm1', kind: 'message', at: 10, fromSessionId: 'a', target: '@bob', deliveries: [{ sessionId: 'b', alias: 'bob', status: 'failed' }] }],
  }
  assert.equal(internals.deriveWaiting(failed, 'a'), null)

  const alias = {
    ...base,
    messages: [{ id: 'm1', kind: 'message', at: 10, fromSessionId: 'a', target: '@bob', deliveries: [{ sessionId: 'b', alias: 'bob', status: 'delivered' }] }],
  }
  assert.equal(internals.deriveWaiting(alias, 'a').nudgeable, true)
})

test('waiting ignores an in-room message to the human operator', () => {
  const { internals } = loadClientModule(fakeReact(), fakePrimitives())
  const group = {
    status: 'active',
    members: [
      { sessionId: 'human', alias: 'owner', role: 'owner' },
      { sessionId: 'b', alias: 'B', role: 'Designer' },
    ],
    messages: [{
      id: 'm1',
      kind: 'message',
      at: 10,
      fromSessionId: 'b',
      target: '@owner',
      deliveries: [{ sessionId: 'human', alias: 'owner', status: 'in-room' }],
    }],
  }
  assert.equal(internals.deriveWaiting(group, 'b'), null)
})

test('unread counts only other members after the watermark, ignoring system rows', () => {
  const { internals } = loadClientModule(fakeReact(), fakePrimitives())
  const group = {
    id: 'g1',
    status: 'active',
    me: { sessionId: 'a', alias: 'owner' },
    messages: [
      { kind: 'message', at: 9, fromSessionId: 'b' },
      { kind: 'message', at: 11, fromSessionId: 'a' },
      { kind: 'message', at: 12, fromSessionId: 'b' },
      { kind: 'message', at: 13, fromSessionId: 'a' },
      { kind: 'message', at: 14, fromSessionId: 'b' },
      { kind: 'system', at: 15, fromSessionId: 'b' },
    ],
  }
  assert.equal(internals.unreadFor(group, { g1: 10 }), 2)
  assert.equal(internals.unreadFor(group, { g1: 14 }), 0)
  assert.equal(internals.unreadFor(group, {}), 0)
  assert.equal(internals.unreadFor({ ...group, status: 'dissolved' }, { g1: 10 }), 0)
})

test('first sight seeds the watermark so history is not unread', () => {
  const { internals } = loadClientModule(fakeReact(), fakePrimitives())
  const seen = {}
  const groups = [{ id: 'g1', status: 'active', updatedAt: 99, messages: [{ kind: 'message', at: 50, fromSessionId: 'b' }] }]
  assert.equal(internals.seedSeen(groups, seen), true)
  assert.equal(seen.g1, 99)
  assert.equal(internals.seedSeen(groups, seen), false)
  assert.equal(internals.markSeen(groups[0], seen), false)
  groups[0].messages.push({ kind: 'message', at: 120, fromSessionId: 'b' })
  assert.equal(internals.markSeen(groups[0], seen), true)
  assert.equal(seen.g1, 120)
})

test('the group list shows unread badges only when a group has unread messages', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, fakePrimitives())
  const groups = [
    { id: 'g1', name: 'Alpha', status: 'active', members: [1, 2], me: { alias: 'owner' } },
    { id: 'g2', name: 'Beta', status: 'active', members: [1], me: { alias: 'owner' } },
  ]
  const tree = render(React.createElement(internals.GroupList, {
    groups,
    selectedId: 'g1',
    unreadById: { g1: 3, g2: 0 },
    loading: false,
    error: null,
    onSelect: () => {},
    onCreate: () => {},
    onRetry: () => {},
    t: (key) => key,
  }), React.Fragment)
  const strings = stringsIn(tree)
  assert.ok(strings.includes('3'))
  assert.ok(!strings.includes('99+'))
})

test('the detail shows the timeout hint, nudge and open-target controls', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, fakePrimitives())
  const group = detailGroup({
    messages: [{
      id: 'msg_1',
      kind: 'message',
      at: 10,
      fromAlias: 'owner',
      fromSessionId: 'session-a',
      target: '@bob',
      text: 'Please review.',
      deliveries: [{ sessionId: 'session-b', alias: 'bob', status: 'delivered' }],
    }],
    messageTotal: 1,
  })
  const tree = render(React.createElement(internals.GroupDetail, {
    group,
    sessionId: 'session-a',
    busy: '',
    notice: null,
    error: null,
    limits: { replyNudgeAfterMs: 120000 },
    usage: null,
    onSend: () => {},
    onEditRole: () => {},
    onRemoveMember: () => {},
    onOpen: () => {},
    onDissolve: () => {},
    onDelete: () => {},
    onAddMember: () => {},
    onLeave: () => {},
    onNudge: () => {},
    version: '1.5.0',
    t: (key) => key,
    useSessions: (selector) => selector({ byId: {} }),
  }), React.Fragment)
  const strings = stringsIn(tree)
  assert.ok(strings.includes('waitingLong'))
  assert.ok(strings.includes('nudge'))
  assert.ok(strings.includes('openTarget'))
})

test('the host gate is 2.0.1, not just major 2', () => {
  const { internals } = loadClientModule(fakeReact(), fakePrimitives())
  assert.equal(internals.versionAtLeast('1.5.0', [2, 0, 1]), false)
  assert.equal(internals.versionAtLeast('2.0.0', [2, 0, 1]), false)
  assert.equal(internals.versionAtLeast('2.0.1', [2, 0, 1]), true)
  assert.equal(internals.versionAtLeast('2.1.0', [2, 0, 1]), true)
})

test('secretary and organizer presets are available to the role UI', () => {
  const { internals } = loadClientModule(fakeReact(), fakePrimitives())
  const ids = internals.ROLE_PRESETS.map((preset) => preset.id)
  assert.ok(ids.includes('secretary'))
  assert.ok(ids.includes('organizer'))
  assert.ok(ids.includes('security'))
  assert.match(internals.ROLE_PRESETS.find((preset) => preset.id === 'secretary').dutiesZh, /日志|回退/)
  assert.match(internals.ROLE_PRESETS.find((preset) => preset.id === 'organizer').dutiesZh, /调度|冲突/)
})

test('control entries render in the transcript and the audit view', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, fakePrimitives())
  const group = detailGroup({
    messages: [{
      id: 'ctl_1',
      kind: 'control',
      at: 10,
      action: 'delegate',
      outcome: 'completed',
      fromAlias: 'org',
      text: 'Delegation task_1 completed: done.',
      deliveries: [],
    }],
    messageTotal: 1,
  })
  const tree = render(React.createElement(internals.AuditView, {
    group,
    onBack: () => {},
    t: (key) => key,
  }), React.Fragment)
  const strings = stringsIn(tree)
  assert.ok(strings.some((value) => value.includes('controlDelegate')))
  assert.ok(strings.includes('Delegation task_1 completed: done.'))
  assert.ok(strings.includes('auditTitle'))
})

test('the group list shows a flat preview and a collapse control', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, fakePrimitives())
  const groups = [{
    id: 'g1',
    name: 'Alpha',
    status: 'active',
    members: [{ sessionId: 'human' }],
    me: { sessionId: 'human', alias: 'human' },
    messages: [{ kind: 'message', fromAlias: 'bob', text: 'Latest preview text', at: 1 }],
  }]
  const tree = render(React.createElement(internals.GroupList, {
    groups,
    selectedId: 'g1',
    unreadById: {},
    loading: false,
    error: null,
    onSelect: () => {},
    onCreate: () => {},
    onRetry: () => {},
    t: (key) => key,
  }), React.Fragment)
  const strings = stringsIn(tree)
  assert.ok(strings.some((value) => value.includes('Latest preview text')))
  assert.ok(strings.includes('collapseGroups') || strings.includes('▾'))
})


test('long messages expose expand/copy controls and priority is visible', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, fakePrimitives())
  const group = detailGroup({
    messages: [{
      id: 'msg_long',
      kind: 'message',
      at: 10,
      fromAlias: 'bob',
      fromSessionId: 'session-b',
      target: '@human',
      priority: 'high',
      text: 'x'.repeat(800),
      deliveries: [{ sessionId: 'human', alias: 'human', status: 'in-room' }],
    }],
    messageTotal: 1,
  })
  const tree = render(React.createElement(internals.GroupDetail, {
    group,
    sessionId: 'session-a',
    busy: '',
    notice: null,
    error: null,
    limits: { replyNudgeAfterMs: 120000, allowAgentDelegate: false },
    usage: null,
    onSend: () => {},
    onEditRole: () => {},
    onRemoveMember: () => {},
    onOpen: () => {},
    onDissolve: () => {},
    onDelete: () => {},
    onAddMember: () => {},
    onLeave: () => {},
    onNudge: () => {},
    onAudit: () => {},
    onTogglePin: () => {},
    pinned: false,
    prioritySupported: true,
    version: '2.1.0',
    t: (key) => key,
    useSessions: (selector) => selector({ byId: {} }),
  }), React.Fragment)
  const strings = stringsIn(tree)
  assert.ok(strings.some((value) => value.includes('priorityHighShort')))
  assert.ok(strings.includes('expandMessage'))
  assert.ok(strings.includes('copyFull'))
  assert.ok(strings.some((value) => value.includes('hideGroupList')))
  assert.ok(strings.some((value) => value.includes('expandMembers')))
})


test('priority is capability-gated in the composer hint', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, fakePrimitives())
  const make = (supported) => render(React.createElement(internals.GroupDetail, {
    group: detailGroup(),
    sessionId: 'session-a',
    busy: '',
    notice: null,
    error: null,
    limits: { replyNudgeAfterMs: 120000 },
    usage: null,
    onSend: () => {},
    onEditRole: () => {},
    onRemoveMember: () => {},
    onOpen: () => {},
    onDissolve: () => {},
    onDelete: () => {},
    onAddMember: () => {},
    onLeave: () => {},
    onNudge: () => {},
    onAudit: () => {},
    onTogglePin: () => {},
    pinned: false,
    prioritySupported: supported,
    version: '2.1.0',
    t: (key) => key,
    useSessions: (selector) => selector({ byId: {} }),
  }), React.Fragment)
  const unsupported = stringsIn(make(false))
  const supported = stringsIn(make(true))
  assert.ok(unsupported.some((value) => value.includes('priorityUnsupported')))
  assert.ok(!supported.some((value) => value.includes('priorityUnsupported')))
})

function walk(node, visit) {
  if (Array.isArray(node)) { for (const child of node) walk(child, visit); return }
  if (!node || typeof node !== 'object') return
  visit(node)
  for (const child of node.children ?? []) walk(child, visit)
}

function markerPrimitives() {
  return {
    ...fakePrimitives(),
    Input: (props) => ({ type: 'InputMarker', props: { ...props }, children: [] }),
    Switch: (props) => ({ type: 'SwitchMarker', props: { ...props }, children: [] }),
  }
}

test('the per-group limits dialog stays editable on the legacy amount vocabulary', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, markerPrimitives())
  // A Host bundle that still tags fields by amount must not make the dialog blank.
  const field = (key, group, min, max, value) => ({ key, group, min, max, base: value, default: value, value, overridden: false })
  const limits = {
    adjustable: [
      field('dailyMessagesPerHuman', 'human', 0, 1000, 200),
      field('dailyMessagesPerSender', 'sender', 0, 1000, 60),
      field('dailyBroadcastsPerSender', 'sender', 0, 1000, 6),
      field('dailyMessagesPerGroup', 'group', 0, 1000, 300),
      field('dailyDeliveriesPerTarget', 'target', 0, 1000, 40),
      field('dailyEstimatedTokensPerSender', 'host', 0, 100000000, 2000000),
    ],
    values: { dailyMessagesPerHuman: 200, dailyMessagesPerSender: 60, dailyBroadcastsPerSender: 6, dailyMessagesPerGroup: 300, dailyDeliveriesPerTarget: 40, dailyEstimatedTokensPerSender: 2000000 },
  }
  const usage = { fields: [], me: { sessionId: 'session-a', alias: 'owner' }, bySession: [], totals: { messages: 3, deliveries: 1, broadcasts: 2, tokens: 12000 } }
  const translate = internals.makeTranslator(null, 'zh')
  const tree = render(React.createElement(internals.SettingsModal, {
    limits,
    usage,
    group: detailGroup(),
    sessionId: 'session-a',
    lang: 'zh',
    capabilities: { version: '2.0.1' },
    gate: null,
    stats: null,
    onClose: () => {},
    onToggleHostPause: () => {},
    onToggleRelayPause: () => {},
    onCleanup: () => {},
    onExport: () => {},
    onUnhide: () => {},
    onReload: () => {},
    hiddenCount: 0,
    busy: '',
    t: translate,
  }), React.Fragment)
  let inputs = 0
  walk(tree, (node) => { if (node.type === 'InputMarker') inputs += 1 })
  assert.equal(inputs, limits.adjustable.length, 'every adjustable field renders as an editable input')
  const strings = stringsIn(tree)
  assert.ok(!strings.some((value) => /^limitGroup_|^usageResetGroup|^resetUsage$|^savedSettings$/.test(value)), 'no raw translation keys leak')
  assert.ok(strings.includes('每日额度'), 'sections are named')
  const grids = []
  walk(tree, (node) => { if (node.props?.className === 'dsh-group-talk-l-limit-grid') grids.push(node) })
  assert.equal(grids.length, 1, 'the quota sections live in one column grid')
  assert.equal(grids[0].children.filter(Boolean).filter((node) => node.props?.className === 'dsh-group-talk-l-limit-head').length, 5, 'one header per scope group')
  let lines = 0
  walk(tree, (node) => { if (node.props?.className === 'dsh-group-talk-l-limit-line') lines += 1 })
  assert.ok(lines >= 5, `label and input share one line per field (got ${lines})`)

})

test('the settings dialog no longer renders a send-scope ceiling (2.5.6)', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, markerPrimitives())
  const field = (key, group, min, max, value, overridden = false) => ({ key, group, min, max, base: value, default: value, value, overridden })
  const adjustable = [
    field('dailyMessagesPerHuman', 'human', 0, 1000, 200),
    field('serialMaxQueue', 'serial', 1, 1000, 200),
  ]
  const limits = { adjustable, values: Object.fromEntries(adjustable.map((item) => [item.key, item.value])) }
  const usage = { fields: [], me: { sessionId: 'session-a', alias: 'owner' }, bySession: [], totals: { messages: 3, deliveries: 1, broadcasts: 2, tokens: 12000 } }
  const translate = internals.makeTranslator(null, 'zh')
  const tree = render(React.createElement(internals.SettingsModal, {
    limits,
    usage,
    group: detailGroup(),
    sessionId: 'session-a',
    lang: 'zh',
    capabilities: { version: '2.0.1' },
    gate: null,
    stats: null,
    onClose: () => {},
    onToggleHostPause: () => {},
    onToggleRelayPause: () => {},
    onCleanup: () => {},
    onExport: () => {},
    onUnhide: () => {},
    onReload: () => {},
    hiddenCount: 0,
    busy: '',
    t: translate,
  }), React.Fragment)
  const strings = stringsIn(tree)
  assert.ok(!strings.some((value) => value.includes('单次发送')), 'no fan-out section or field label is rendered')
  assert.ok(!strings.some((value) => /^limitGroup_|^limit_maxRecipientsPerSend$/.test(value)), 'no raw translation key leaks')
  assert.ok(strings.includes('串行会话'), 'the dynamically grouped serial section still renders')
  let inputs = 0
  walk(tree, (node) => { if (node.type === 'InputMarker') inputs += 1 })
  assert.equal(inputs, adjustable.length, 'only the Host-provided fields render as inputs')
})

test('the retention field renders its translated section and label in both languages', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, markerPrimitives())
  const field = { key: 'historyLimit', group: 'history', min: 0, max: 50000, base: 5000, default: 5000, value: 5000, overridden: false }
  const limits = { adjustable: [field], values: { historyLimit: 5000 } }
  const usage = { fields: [], me: { sessionId: 'session-a', alias: 'owner' }, bySession: [], totals: { messages: 0, deliveries: 0, broadcasts: 0, tokens: 0 } }
  const seen = {}
  for (const lang of ['zh', 'en']) {
    const translate = internals.makeTranslator(null, lang)
    const tree = render(React.createElement(internals.SettingsModal, {
      limits,
      usage,
      group: detailGroup(),
      sessionId: 'session-a',
      lang,
      capabilities: null,
      gate: null,
      stats: null,
      onClose: () => {},
      onToggleHostPause: () => {},
      onToggleRelayPause: () => {},
      onCleanup: () => {},
      onExport: () => {},
      onUnhide: () => {},
      onReload: () => {},
      hiddenCount: 0,
      busy: '',
      t: translate,
    }), React.Fragment)
    const strings = stringsIn(tree)
    assert.ok(!strings.some((value) => /^limitGroup_|^limit_historyLimit$/.test(value)), `${lang}: no raw translation key leaks`)
    seen[lang] = strings.join(' | ')
  }
  assert.match(seen.zh, /记录保留/)
  assert.match(seen.zh, /群聊记录保留条数（0 = 不限）/)
  assert.match(seen.en, /Retention/)
  assert.match(seen.en, /Transcript rows kept per room \(0 = unlimited\)/)
})

function dialogPrimitives() {
  const childrenOf = (value) => (value === undefined || value === null ? [] : (Array.isArray(value) ? value : [value]))
  return {
    ...markerPrimitives(),
    Button: (props) => ({ type: 'ButtonMarker', props: { ...props }, children: childrenOf(props.children) }),
    // Keep the dialog's children, footer and onClose so a test can click the
    // footer buttons and close the dialog the way a person would.
    Modal: (props) => ({ type: 'ModalMarker', props: { ...props }, children: [...childrenOf(props.children), ...childrenOf(props.footer)] }),
  }
}

function quotaFixture() {
  const field = (key, group, min, max, value, overridden = false) => ({ key, group, min, max, base: value, default: value, value, overridden })
  const adjustable = [
    field('dailyMessagesPerHuman', 'human', 0, 1000, 200, true),
    field('dailyMessagesPerSender', 'sender', 0, 1000, 60),
  ]
  return { adjustable, values: Object.fromEntries(adjustable.map((item) => [item.key, item.value])) }
}

function settingsElement(React, internals, { limits, t, onClose = () => {}, onReload = () => {} }) {
  return React.createElement(internals.SettingsModal, {
    limits,
    usage: null,
    group: detailGroup(),
    sessionId: 'session-a',
    lang: 'zh',
    capabilities: { version: '2.0.1' },
    gate: null,
    stats: null,
    onClose,
    onToggleHostPause: () => {},
    onToggleRelayPause: () => {},
    onCleanup: () => {},
    onExport: () => {},
    onUnhide: () => {},
    onReload,
    hiddenCount: 0,
    busy: '',
    t,
  })
}

test('the settings dialog drops the per-field default/range hints and the separate save button', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, dialogPrimitives())
  const translate = internals.makeTranslator(null, 'zh')
  const limits = quotaFixture()
  const tree = render(settingsElement(React, internals, { limits, t: translate }), React.Fragment)
  const strings = stringsIn(tree)
  assert.ok(!strings.includes('已覆盖'), 'no "overridden" hint under an input')
  assert.ok(!strings.includes('默认 200'), 'no default-value hint under an input')
  assert.ok(!strings.includes('默认 60'), 'no default-value hint under an untouched input')
  assert.ok(!strings.some((value) => value.includes('· 0–1000')), 'no range hint under an input')
  const metaRows = []
  const buttonLabels = []
  walk(tree, (node) => {
    if (node.props?.className === 'dsh-group-talk-l-limit-meta') metaRows.push(node)
    if (node.type === 'ButtonMarker' && typeof node.props.children === 'string') buttonLabels.push(node.props.children)
  })
  assert.equal(metaRows.length, 1, 'only an overridden field keeps a meta row for its restore link')
  assert.ok(stringsIn(metaRows[0]).includes('恢复默认'), 'the overridden field can still be restored')
  assert.ok(buttonLabels.includes('关闭'), 'the dialog keeps its close button')
  assert.ok(!buttonLabels.includes('保存额度'), 'the separate save button is gone')
  let restoreLinks = 0
  walk(tree, (node) => { if (node.props?.className === 'dsh-group-talk-l-linkish') restoreLinks += 1 })
  assert.equal(restoreLinks, 1, 'only the overridden field carries a restore link inside the quota card')
})

function fetchStub(calls, limits) {
  return (url, init) => {
    calls.push({ url, init, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null })
    return Promise.resolve({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({ limits }),
    })
  }
}

test('closing the settings dialog saves an edited quota before it closes', async () => {
  const React = fakeReact({ stateful: true })
  const calls = []
  const limits = quotaFixture()
  const { internals } = loadClientModule(React, dialogPrimitives(), { fetch: fetchStub(calls, limits) })
  const translate = internals.makeTranslator(null, 'zh')
  let closed = 0
  const node = settingsElement(React, internals, { limits, t: translate, onClose: () => { closed += 1 } })
  const first = rerender(React, node)
  const input = first && (() => { let found = null; walk(first, (item) => { if (!found && item.type === 'InputMarker') found = item }); return found })()
  assert.ok(input, 'the first adjustable field renders an input')
  input.props.onChange({ target: { value: '321' } })
  const second = rerender(React, node)
  let modal = null
  let edited = null
  walk(second, (item) => {
    if (!modal && item.type === 'ModalMarker') modal = item
    if (!edited && item.type === 'InputMarker') edited = item
  })
  assert.equal(edited?.props?.value, '321', 'the draft keeps what the person typed')
  assert.equal(typeof modal?.props?.onClose, 'function')
  await modal.props.onClose()
  assert.equal(calls.length, 1, 'closing sends one save request')
  assert.equal(calls[0].body.action, 'setLimits')
  assert.deepEqual(calls[0].body.limits, { dailyMessagesPerHuman: 321 })
  assert.equal(closed, 1, 'the dialog closes after the save succeeds')
})

test('closing an untouched settings dialog sends nothing and just closes', async () => {
  const React = fakeReact({ stateful: true })
  const calls = []
  const limits = quotaFixture()
  const { internals } = loadClientModule(React, dialogPrimitives(), { fetch: fetchStub(calls, limits) })
  const translate = internals.makeTranslator(null, 'zh')
  let closed = 0
  const node = settingsElement(React, internals, { limits, t: translate, onClose: () => { closed += 1 } })
  const tree = rerender(React, node)
  let modal = null
  walk(tree, (item) => { if (!modal && item.type === 'ModalMarker') modal = item })
  await modal.props.onClose()
  assert.equal(calls.length, 0, 'nothing to save means no request')
  assert.equal(closed, 1, 'the dialog still closes')
})

test('an out-of-range quota keeps the settings dialog open with an error', async () => {
  const React = fakeReact({ stateful: true })
  const calls = []
  const limits = quotaFixture()
  const { internals } = loadClientModule(React, dialogPrimitives(), { fetch: fetchStub(calls, limits) })
  const translate = internals.makeTranslator(null, 'zh')
  let closed = 0
  const node = settingsElement(React, internals, { limits, t: translate, onClose: () => { closed += 1 } })
  const first = rerender(React, node)
  let input = null
  walk(first, (item) => { if (!input && item.type === 'InputMarker') input = item })
  input.props.onChange({ target: { value: '1001' } })
  const second = rerender(React, node)
  let modal = null
  walk(second, (item) => { if (!modal && item.type === 'ModalMarker') modal = item })
  await modal.props.onClose()
  assert.equal(calls.length, 0, 'an invalid value is never sent')
  assert.equal(closed, 0, 'the dialog stays open')
  const third = rerender(React, node)
  assert.ok(stringsIn(third).includes('「人类每日消息数」需是 0–1000 之间的整数。'), 'the invalid field is named in the error')
})

test('the target picker keeps several picked members and toggles them off', () => {
  const React = fakeReact({ initiallyOpen: true })
  const { internals } = loadClientModule(React, fakePrimitives())
  const calls = []
  const group = {
    ...detailGroup(),
    members: [...detailGroup().members, { sessionId: 'session-c', alias: 'carol', role: 'Reviewer', duties: '' }],
  }
  const tree = render(React.createElement(internals.TargetPicker, {
    group,
    sessionId: 'session-a',
    target: '@bob,@carol',
    onChange: (value) => calls.push(value),
    openSignal: 0,
    maxRecipients: 0,
    t: (key, values) => (key === 'pickCount' ? `count=${values.count}` : key),
  }), React.Fragment)
  assert.ok(stringsIn(tree).some((value) => value.includes('count=2')))
  const marked = []
  walk(tree, (node) => { if (node.props && node.props['aria-pressed'] === true) marked.push(stringsIn(node).join(' ')) })
  assert.equal(marked.length, 2, 'both picked rows carry the pressed marker')
  walk(tree, (node) => {
    const label = stringsIn(node).join(' ')
    if (node.props && typeof node.props.onClick === 'function' && label.includes('@bob')) node.props.onClick()
  })
  assert.deepEqual(calls, ['@carol'], 'clicking a picked alias removes it and keeps the rest')
})
test('every adjustable field carries a translated label (no raw keys in the panel)', () => {
  const React = fakeReact()
  const primitives = fakePrimitives()
  const { component: TalkPanel, internals } = loadClientModule(React, primitives)
  const tree = render(TalkPanel, {
    open: true,
    lang: 'zh',
    limits: {
      adjustable: true,
      values: internals?.limitsForTest ?? {},
      caps: {},
      usage: {},
      effective: {},
    },
    groups: [],
    activeGroupId: 'g1',
    group: { id: 'g1', name: 'qq', members: [], messages: [], sessionId: 's1' },
    settingsOpen: true,
  })
  const strings = stringsIn(tree)
  const rawKeys = strings.filter((text) => /^daily[A-Z][A-Za-z]+$/.test(text))
  assert.deepEqual(rawKeys, [], `panel shows raw field keys: ${rawKeys.join(', ')}`)
})

test('the pause controls live in one card as two switches', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, markerPrimitives())
  const translate = internals.makeTranslator(null, 'zh')
  const renderSettings = (gate) => render(React.createElement(internals.SettingsModal, {
    limits: null,
    usage: null,
    group: detailGroup(),
    sessionId: 'session-a',
    lang: 'zh',
    capabilities: null,
    gate,
    stats: null,
    onClose: () => {},
    onToggleHostPause: () => {},
    onToggleRelayPause: () => {},
    onCleanup: () => {},
    onExport: () => {},
    onUnhide: () => {},
    onReload: () => {},
    hiddenCount: 0,
    busy: '',
    t: translate,
  }), React.Fragment)

  const paused = renderSettings({ paused: true, relayPaused: false })
  const switches = []
  let controlCard = null
  walk(paused, (node) => {
    if (node.type === 'SwitchMarker') switches.push(node.props)
    if (String(node.props?.className ?? '').includes('dsh-group-talk-l-controls-card')) controlCard = node
  })
  assert.equal(switches.length, 2, 'host pause and relay pause are two switches, not two buttons')
  assert.deepEqual(switches.map((entry) => entry.label), ['全站急停', '传话筒'])
  assert.equal(switches[0].checked, true, 'host switch reflects gate.paused')
  assert.equal(switches[1].checked, false, 'relay switch reflects gate.relayPaused')
  assert.ok(controlCard !== null, 'both switches sit in one controls card')
  let rows = 0
  walk(controlCard, (node) => {
    if (String(node.props?.className ?? '').includes('dsh-group-talk-l-control-row')) rows += 1
  })
  assert.equal(rows, 2, 'one row per switch inside the shared card')
})

test('the broadcast dialog defaults to naming no reply owner (2.4.22)', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, markerPrimitives())
  const preview = {
    target: '*',
    recipients: ['@alice', '@bob', '@carol'],
    sessions: 3,
    inRoom: 1,
    estimatedTokens: 9000,
    perTargetTokens: 3000,
    overCap: false,
    needsConfirm: true,
    paused: false,
    autoReplyOwner: 'bob',
    replyOwnerDefault: 'none',
    candidates: ['@alice', '@bob', '@carol'],
  }
  const tree = render(React.createElement(internals.BroadcastModal, {
    preview,
    secret: false,
    onConfirm: () => {},
    onClose: () => {},
    busy: '',
    t: internals.makeTranslator(null, 'zh'),
  }), React.Fragment)
  let select = null
  walk(tree, (node) => { if (node.type === 'select') select = node })
  assert.ok(select !== null, 'the dialog offers a reply-owner selector')
  assert.equal(select.props.value, 'none', 'no owner is preselected')
  const options = []
  walk(select, (node) => { if (node.type === 'option') options.push(node) })
  assert.deepEqual(options.map((option) => option.props.value), ['none', 'auto', '@alice', '@bob', '@carol'], 'None comes first, Auto stays available')
  const strings = stringsIn(select)
  assert.ok(strings.includes('不指定（不开启回合）'), 'None option is explained')
  assert.ok(strings.some((value) => value.includes('自动（当前为 @bob）')), 'Auto names the alias it would pick')
})
function relayFixtures() {
  return [
    {
      id: 'rly_1', status: 'expired', intent: 'ask', round: 2, maxRounds: 3,
      peer: { alias: 'bob' }, last: { from: 'owner', text: 'question one' },
      createdAt: 1, updatedAt: 2, expiresAt: 3,
      messages: [
        { round: 1, from: 'owner', at: 1, text: 'question one' },
        { round: 2, from: 'bob', at: 2, text: 'answer one' },
      ],
      refs: [{ kind: 'file', value: 'notes.md' }],
    },
    {
      id: 'rly_2', status: 'created', intent: 'confirm', round: 1, maxRounds: 1,
      peer: { alias: 'carol' }, updatedAt: 4,
    },
  ]
}

test('the relay log folds by default and counts open relays (2.4.23)', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, markerPrimitives())
  const tree = render(React.createElement(internals.RelayLog, {
    relays: relayFixtures(),
    expanded: false,
    expandedId: undefined,
    onToggle: () => {},
    onExpand: () => {},
    t: internals.makeTranslator(null, 'zh'),
  }), React.Fragment)
  const buttons = []
  const rows = []
  walk(tree, (node) => {
    if (node.type === 'button') buttons.push(node)
    if (String(node.props?.className ?? '').includes('dsh-group-talk-l-relay-row')) rows.push(node)
  })
  assert.equal(buttons.length, 1, 'only the title toggles the log')
  assert.equal(String(buttons[0].props.className), 'dsh-group-talk-l-linkish')
  assert.equal(buttons[0].props['aria-expanded'], false)
  const summary = (stringsIn(tree) ?? []).find((value) => value.startsWith('传话记录 ('))
  assert.ok(summary, 'the folded header still names the log')
  assert.ok(summary.includes('(2 · 进行中 1)'), `header counts entries and open relays: ${summary}`)
  assert.ok(summary.endsWith('展开参与者'), 'folded state offers to expand')
  assert.equal(rows.length, 0, 'a folded log renders no rows')
})

test('expanding the relay log lists every row as a button (2.4.23)', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, markerPrimitives())
  const tree = render(React.createElement(internals.RelayLog, {
    relays: relayFixtures(),
    expanded: true,
    expandedId: undefined,
    onToggle: () => {},
    onExpand: () => {},
    t: internals.makeTranslator(null, 'zh'),
  }), React.Fragment)
  const rows = []
  const details = []
  walk(tree, (node) => {
    if (String(node.props?.className ?? '').includes('dsh-group-talk-l-relay-row')) rows.push(node)
    if (String(node.props?.className ?? '').includes('dsh-group-talk-l-relay-detail')) details.push(node)
  })
  assert.equal(rows.length, 2, 'one row per relay')
  for (const row of rows) {
    assert.equal(row.type, 'button')
    assert.equal(row.props.type, 'button')
    assert.equal(row.props['aria-expanded'], false, 'no row is open yet')
  }
  assert.equal(details.length, 0, 'a closed row shows no detail')
})

test('a relay row opens its stats and message thread (2.4.23)', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, markerPrimitives())
  const tree = render(React.createElement(internals.RelayLog, {
    relays: relayFixtures(),
    expanded: true,
    expandedId: 'rly_1',
    onToggle: () => {},
    onExpand: () => {},
    t: internals.makeTranslator(null, 'zh'),
  }), React.Fragment)
  const rows = []
  const details = []
  walk(tree, (node) => {
    if (String(node.props?.className ?? '').includes('dsh-group-talk-l-relay-row')) rows.push(node)
    if (String(node.props?.className ?? '').includes('dsh-group-talk-l-relay-detail')) details.push(node)
  })
  assert.equal(rows.length, 2)
  assert.equal(rows[0].props['aria-expanded'], true, 'the clicked row is flagged open')
  assert.equal(rows[1].props['aria-expanded'], false, 'only one row opens at a time')
  assert.equal(details.length, 1, 'exactly one detail panel')
  const strings = stringsIn(details[0])
  const joined = strings.join(' | ')
  for (const expected of ['消息线程', 'answer one', 'question one', 'file: notes.md', '创建', '超时', '第 2 轮']) {
    assert.ok(joined.includes(expected), `detail shows ${expected}`)
  }
})

test('a relay row without messages shows the empty hint (2.4.23)', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, markerPrimitives())
  const tree = render(React.createElement(internals.RelayLog, {
    relays: relayFixtures(),
    expanded: true,
    expandedId: 'rly_2',
    onToggle: () => {},
    onExpand: () => {},
    t: internals.makeTranslator(null, 'zh'),
  }), React.Fragment)
  const details = []
  walk(tree, (node) => {
    if (String(node.props?.className ?? '').includes('dsh-group-talk-l-relay-detail')) details.push(node)
  })
  assert.equal(details.length, 1)
  assert.ok(stringsIn(details[0]).includes('暂无发言'), 'missing thread shows an empty state')
})

test('history hits render time, speakers, excerpt and the archive tag', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, fakePrimitives())
  const rows = internals.searchHitRows([
    { groupId: 'g1', messageId: 'm1', at: 1798000000000, fromAlias: 'owner', target: '@bob', excerpt: 'marker 1 from the owner', archived: true },
    { groupId: 'g1', messageId: 'm2', at: 1798000100000, fromAlias: '@bob', target: '*', excerpt: 'live row', archived: false },
  ], (key) => key)
  const strings = stringsIn(React.createElement('div', null, rows)).join(' ')
  assert.ok(strings.includes('marker 1 from the owner'))
  assert.ok(strings.includes('searchArchiveNote'))
  assert.ok(strings.includes('@bob'))
  assert.ok(!strings.includes('1798000000000'))
})

function serialDetail(React, internals, props) {
  return render(React.createElement(internals.GroupDetail, props), React.Fragment)
}

test('the settings card exposes the serial switches, the member jump switch and the wait ceiling', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, markerPrimitives())
  const translate = internals.makeTranslator(null, 'zh')
  const setSerial = []
  const tree = render(React.createElement(internals.SettingsModal, {
    limits: null,
    usage: null,
    group: detailGroup(),
    sessionId: 'session-a',
    lang: 'zh',
    capabilities: { version: '2.5.0' },
    gate: null,
    stats: null,
    serial: { mode: true, humanBypass: false, agentJump: true, settleMs: 8000, holdMaxMs: 1800000, maxQueue: 200 },
    onSetSerial: (patch) => setSerial.push(patch),
    onClose: () => {},
    onToggleHostPause: () => {},
    onToggleRelayPause: () => {},
    onCleanup: () => {},
    onExport: () => {},
    onUnhide: () => {},
    onReload: () => {},
    hiddenCount: 0,
    busy: '',
    t: translate,
  }), React.Fragment)
  const switches = []
  walk(tree, (node) => { if (node.type === 'SwitchMarker') switches.push(node.props) })
  const serialSwitches = switches.filter((props) => ['会话串行', '人类消息不排队', '允许成员插队'].includes(props.label))
  assert.equal(switches.length, 5, 'pause card has two switches, the serial card adds three more')
  assert.deepEqual(serialSwitches.map((props) => props.label), ['会话串行', '人类消息不排队', '允许成员插队'])
  assert.equal(serialSwitches[0].checked, true, 'serial mode is on by default')
  assert.equal(serialSwitches[1].checked, false, 'the human bypass is off by default')
  assert.equal(serialSwitches[2].checked, true, 'member jumps are allowed by default')
  serialSwitches[0].onChange()
  serialSwitches[1].onChange()
  serialSwitches[2].onChange()
  assert.equal(JSON.stringify(setSerial), JSON.stringify([{ mode: false }, { humanBypass: true }, { agentJump: false }]))
  const strings = stringsIn(tree)
  assert.ok(strings.some((value) => value.includes('最长等待 30 分钟')), 'the card states the 30-minute default')
})

test('the settings card exposes the credential-scan switch when the Host reports it', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, markerPrimitives())
  const translate = internals.makeTranslator(null, 'zh')
  const renderModal = (secretScan, onSetSecretScan) => render(React.createElement(internals.SettingsModal, {
    limits: null,
    usage: null,
    group: detailGroup(),
    sessionId: 'session-a',
    lang: 'zh',
    capabilities: { version: '2.5.5' },
    gate: null,
    stats: null,
    serial: null,
    secretScan,
    onSetSecretScan,
    onClose: () => {},
    onToggleHostPause: () => {},
    onToggleRelayPause: () => {},
    onCleanup: () => {},
    onExport: () => {},
    onUnhide: () => {},
    onReload: () => {},
    hiddenCount: 0,
    busy: '',
    t: translate,
  }), React.Fragment)
  const calls = []
  const findSwitch = (tree) => {
    const switches = []
    walk(tree, (node) => { if (node.type === 'SwitchMarker') switches.push(node.props) })
    return switches.find((props) => props.label === '发送前审查凭据')
  }
  const off = findSwitch(renderModal(false, (enabled) => calls.push(enabled)))
  assert.ok(off, 'the switch is rendered when the Host sends a boolean')
  assert.equal(off.checked, false, 'off by default')
  off.onChange()
  const on = findSwitch(renderModal(true, (enabled) => calls.push(enabled)))
  assert.equal(on.checked, true, 'on reflects the Host state')
  on.onChange()
  assert.deepEqual(calls, [true, false])
})

test('a held window, its queue and the member states are visible', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, fakePrimitives())
  const translate = internals.makeTranslator(null, 'zh')
  const group = detailGroup({
    serial: { inflight: { alias: 'bob', messageId: 'msg_2', releasedAt: 1798000000000, deadlineAt: 1798001800000, expectTurn: true } },
    queueLength: 2,
    presence: [
      { sessionId: 'session-a', alias: 'owner', state: 'working', since: 1798000000000 },
      { sessionId: 'session-b', alias: 'bob', state: 'waiting' },
    ],
    messages: [
      { id: 'msg_1', kind: 'system', at: 1, text: 'Group created.', deliveries: [] },
      { id: 'msg_2', kind: 'message', at: 2, fromAlias: 'bob', fromSessionId: 'session-b', target: '@owner', text: 'Ready for review.', deliveries: [{ sessionId: 'session-a', alias: 'owner', status: 'delivered' }] },
      { id: 'msg_3', kind: 'message', at: 3, fromAlias: 'owner', fromSessionId: 'session-a', target: '@bob', text: 'Held while bob works.', queuedAt: 1798000001000, deliveries: [] },
    ],
    messageTotal: 3,
  })
  const tree = serialDetail(React, internals, {
    group,
    sessionId: 'session-a',
    busy: '',
    notice: null,
    error: null,
    limits: { replyNudgeAfterMs: 120000 },
    usage: null,
    onSend: () => {},
    onEditRole: () => {},
    onRemoveMember: () => {},
    onOpen: () => {},
    onDissolve: () => {},
    onDelete: () => {},
    onAddMember: () => {},
    onLeave: () => {},
    onNudge: () => {},
    version: '2.5.0',
    t: translate,
    useSessions: (selector) => selector({ byId: {} }),
  })
  const strings = stringsIn(tree)
  assert.ok(strings.some((value) => value.includes('bob 正在处理')), 'the window names its holder')
  assert.ok(strings.some((value) => value.includes('排队 2 条')), 'the queue size is visible')
  assert.ok(strings.includes('排队中'), 'a queued message carries its badge')
  let serialBar = null
  walk(tree, (node) => {
    if (String(node.props?.className ?? '').includes('dsh-group-talk-l-serial-window')) serialBar = node
  })
  assert.ok(serialBar !== null, 'the window bar renders above the composer')

  // Member rows live in the members modal, so the dot is exercised directly.
  const working = render(React.createElement(internals.MemberRow, {
    member: group.members[0],
    group,
    sessionId: 'session-a',
    presence: { sessionId: 'session-a', alias: 'owner', state: 'working', since: 1 },
    t: translate,
  }), React.Fragment)
  const waiting = render(React.createElement(internals.MemberRow, {
    member: group.members[1],
    group,
    sessionId: 'session-a',
    presence: { sessionId: 'session-b', alias: 'bob', state: 'waiting' },
    t: translate,
  }), React.Fragment)
  const classes = []
  walk([working, waiting], (node) => classes.push(String(node.props?.className ?? '')))
  assert.ok(classes.some((value) => value.includes('dsh-group-talk-l-dot-working')), 'a working member is marked')
  assert.ok(classes.some((value) => value.includes('dsh-group-talk-l-dot-waiting')), 'a waiting member is marked')
  const idle = render(React.createElement(internals.presenceDot, { presence: { state: 'idle' }, t: translate }), React.Fragment)
  assert.ok(String(idle.props?.className ?? '').includes('dsh-group-talk-l-dot-idle'), 'an idle member keeps the quiet dot')
})

test('the group detail offers Copy group to the owner only, and wires its callback', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, fakePrimitives())
  let copied = 0
  const props = {
    busy: '',
    notice: null,
    error: null,
    limits: null,
    usage: null,
    onSend: () => {},
    onEditRole: () => {},
    onRemoveMember: () => {},
    onOpen: () => {},
    onDissolve: () => {},
    onDelete: () => {},
    onAddMember: () => {},
    onLeave: () => {},
    onNudge: () => {},
    version: '1.5.0',
    t: (key) => key,
    useSessions: (selector) => selector({ byId: {} }),
  }
  const tree = render(React.createElement(internals.GroupDetail, {
    ...props,
    group: detailGroup(),
    sessionId: 'session-a',
    onCopy: () => { copied += 1 },
  }), React.Fragment)
  let copyButton = null
  walk(tree, (node) => {
    if (node.type === 'button' && node.children?.length === 1 && node.children[0] === 'copyGroup') copyButton = node
  })
  assert.ok(copyButton !== null, 'the owner sees the copy menu item')
  copyButton.props.onClick()
  assert.equal(copied, 1, 'clicking the item calls onCopy')

  const notOwner = render(React.createElement(internals.GroupDetail, {
    ...props,
    group: detailGroup({ me: { sessionId: 'session-a', alias: 'owner', role: 'Lead', duties: '', isOwner: false } }),
    sessionId: 'session-a',
    onCopy: () => {},
  }), React.Fragment)
  assert.ok(!stringsIn(notOwner).includes('copyGroup'), 'a plain member never sees the copy item')
})

test('the copy prompt prefills a suffixed name and shows the copy hint', async () => {
  const React = fakeReact({ stateful: true })
  const { internals } = loadClientModule(React, dialogPrimitives())
  const translate = internals.makeTranslator(null, 'zh')
  const en = internals.makeTranslator(null, 'en')
  assert.equal(translate('copyGroup'), '复制群聊')
  assert.equal(translate('copySuffix'), '（副本）')
  assert.equal(translate('copiedGroup'), '已创建群聊副本')
  assert.ok(translate('copyHint').includes('聊天记录'), 'the hint says the history is not copied')
  assert.ok(en('copyGroup') !== 'copyGroup' && en('copyHint') !== 'copyHint', 'English keys are translated')
  assert.ok(en('copySuffix').includes('copy'))

  let saved = null
  const node = React.createElement(internals.TextPromptModal, {
    title: translate('copyTitle'),
    label: translate('groupName'),
    value: 'Release review（副本）',
    placeholder: translate('copyPlaceholder'),
    hint: translate('copyHint'),
    maxLength: 64,
    confirmLabel: translate('copyAction'),
    onSave: (value) => { saved = value },
    onClose: () => {},
    busy: '',
    error: null,
    t: translate,
  })
  const tree = rerender(React, node)
  let input = null
  let confirm = null
  walk(tree, (item) => {
    if (item.type === 'InputMarker') input = item
    if (item.type === 'ButtonMarker' && item.props.children === '创建副本') confirm = item
  })
  assert.ok(input !== null, 'the name field renders')
  assert.equal(input.props.value, 'Release review（副本）', 'the name is prefilled with the copy suffix')
  assert.equal(input.props.maxLength, 64, 'the name field respects the group-name limit')
  assert.ok(stringsIn(tree).includes(translate('copyHint')), 'the hint under the field explains what is copied')
  assert.ok(confirm !== null, 'the confirm button uses the copy label')
  confirm.props.onClick()
  assert.equal(saved, 'Release review（副本）')
})

test('copying a group from the panel posts the copy action and opens the copied room', async () => {
  const React = fakeReact({ stateful: true, runEffects: true })
  const calls = []
  const source = { ...detailGroup(), id: 'grp_demo', name: 'Release review' }
  const copied = {
    ...source,
    id: 'grp_copy_1',
    name: 'Release review（副本）',
    messages: [{ id: 'msg_copy_1', kind: 'system', at: 5, text: 'Group "Release review（副本）" created.', deliveries: [] }],
    messageTotal: 1,
  }
  const reply = (body) => Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, json: async () => body })
  const fetchMock = (_url, init) => {
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null
    if (method === 'POST') {
      calls.push({ action: body?.action, body })
      if (body?.action === 'copy') return reply({ group: copied })
      return reply({ ok: true })
    }
    const groups = calls.some((call) => call.action === 'copy') ? [source, copied] : [source]
    return reply({ groups, version: '2.5.7', limits: null, usage: null, relays: [], stats: null, secretScan: false, serial: null, gate: null, capabilities: { inRoom: true, audit: true, control: true } })
  }
  const { internals } = loadClientModule(React, dialogPrimitives(), { fetch: fetchMock })
  const translate = internals.makeTranslator(null, 'zh')
  const useSessions = (selector) => selector({ ids: [], byId: {}, phase: 'ready' })
  const node = React.createElement(internals.GroupCenter, {
    embedded: true,
    open: true,
    onClose: () => {},
    sessionId: 'human',
    useSessions,
    openSession: () => {},
    t: translate,
  })
  const settle = () => new Promise((resolve) => setImmediate(resolve))
  let tree = rerender(React, node)
  for (let step = 0; step < 4; step += 1) {
    await settle()
    tree = rerender(React, node)
  }
  let copyButton = null
  walk(tree, (item) => {
    if (item.type === 'button' && item.children?.length === 1 && item.children[0] === '复制群聊') copyButton = item
  })
  assert.ok(copyButton !== null, 'the owner sees the copy item in the rendered menu')
  copyButton.props.onClick()
  tree = rerender(React, node)
  let input = null
  walk(tree, (item) => { if (item.type === 'InputMarker') input = item })
  assert.ok(input !== null, 'the copy prompt opens')
  assert.equal(input.props.value, 'Release review（副本）', 'the copy name is prefilled')
  input.props.onChange({ target: { value: 'Release review 2' } })
  tree = rerender(React, node)
  let confirm = null
  walk(tree, (item) => {
    if (item.type === 'ButtonMarker' && item.props.children === '创建副本') confirm = item
  })
  assert.ok(confirm !== null, 'the confirm button is present')
  await confirm.props.onClick()
  await settle()
  tree = rerender(React, node)
  const copyCall = calls.find((call) => call.action === 'copy')
  assert.ok(copyCall, 'a POST copy request was sent')
  assert.equal(copyCall.body.group, 'grp_demo')
  assert.equal(copyCall.body.name, 'Release review 2')
  assert.ok(stringsIn(tree).includes('已创建群聊副本'), 'the copy completion notice is shown')
})

test('the settings dialog commits send defaults: priority and receipt apply at once, the deadline on close (2.5.9)', async () => {
  const React = fakeReact({ stateful: true })
  const calls = []
  const limits = quotaFixture()
  const saved = { priority: 'medium', receipt: true, receiptByMs: 1800000 }
  const stub = (url, init) => {
    calls.push({ url, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null })
    return Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({ limits, sendDefaults: saved }) })
  }
  const { internals } = loadClientModule(React, dialogPrimitives(), { fetch: stub })
  const translate = internals.makeTranslator(null, 'zh')
  const defaultsCalls = []
  let closed = 0
  const makeNode = (sendDefaults) => React.createElement(internals.SettingsModal, {
    limits,
    usage: null,
    group: detailGroup(),
    sessionId: 'session-a',
    lang: 'zh',
    capabilities: { version: '2.0.1' },
    gate: null,
    stats: null,
    sendDefaults,
    onSetSendDefaults: (patch) => defaultsCalls.push(patch),
    onClose: () => { closed += 1 },
    onToggleHostPause: () => {},
    onToggleRelayPause: () => {},
    onCleanup: () => {},
    onExport: () => {},
    onUnhide: () => {},
    onReload: () => {},
    hiddenCount: 0,
    busy: '',
    t: translate,
  })
  const tree = rerender(React, makeNode(saved))
  const strings = stringsIn(tree)
  assert.ok(strings.includes('发送默认值'), 'the send-defaults card renders')
  assert.ok(strings.includes('默认要求回执'))
  assert.ok(strings.includes('回执最晚回复时间（分钟）'))
  let priority = null
  walk(tree, (item) => { if (!priority && item.type === 'select' && item.props?.['aria-label'] === '默认优先级') priority = item })
  assert.ok(priority !== null, 'the default priority select is present')
  assert.equal(priority.props.value, 'medium')
  priority.props.onChange({ target: { value: 'high' } })
  assert.equal(JSON.stringify(defaultsCalls[0]), JSON.stringify({ priority: 'high' }), 'priority is saved immediately')
  let receiptSwitch = null
  walk(tree, (item) => { if (!receiptSwitch && item.type === 'SwitchMarker' && item.props?.label === '默认要求回执') receiptSwitch = item })
  receiptSwitch.props.onChange()
  assert.equal(JSON.stringify(defaultsCalls[1]), JSON.stringify({ receipt: false }), 'the receipt switch is saved immediately')
  const inputs = []
  walk(tree, (item) => { if (item.type === 'InputMarker') inputs.push(item) })
  const minutes = inputs.at(-1)
  assert.equal(minutes.props.value, '30', 'the deadline starts at 30 minutes')
  minutes.props.onChange({ target: { value: '45' } })
  const second = rerender(React, makeNode(saved))
  let modal = null
  walk(second, (item) => { if (item.type === 'ModalMarker') modal = item })
  await modal.props.onClose()
  assert.equal(calls.length, 1, 'only the changed deadline is posted')
  assert.equal(calls[0].body.action, 'setSendDefaults')
  assert.deepEqual(calls[0].body.sendDefaults, { receiptByMs: 2700000 })
  assert.equal(closed, 1, 'the dialog closes after the save succeeds')
})

test('the relay dialog offers priority, receipt and the deadline, pre-filled from the saved defaults (2.5.9)', () => {
  const React = fakeReact({ stateful: true })
  const { internals } = loadClientModule(React, dialogPrimitives())
  const translate = internals.makeTranslator(null, 'zh')
  const sends = []
  const node = React.createElement(internals.RelayModal, {
    member: { alias: 'bob', role: 'Judge', duties: '' },
    sendDefaults: { priority: 'medium', receipt: true, receiptByMs: 45 * 60 * 1000 },
    onSend: (value) => sends.push(value),
    onClose: () => {},
    busy: '',
    error: null,
    t: translate,
  })
  let tree = rerender(React, node)
  const priorities = []
  walk(tree, (item) => { if (item.type === 'select' && item.props?.['aria-label'] === '优先级') priorities.push(item) })
  assert.equal(priorities.length, 1)
  assert.equal(priorities[0].props.value, 'medium', 'priority is pre-filled from the saved default')
  const due = (() => { let found = null; walk(tree, (item) => { if (!found && item.type === 'InputMarker' && item.props?.['aria-label'] === '回执最晚回复时间（分钟）') found = item }); return found })()
  assert.ok(due !== null, 'the deadline field is shown while a receipt is requested')
  assert.equal(due.props.value, '45')
  const area = (() => { let found = null; walk(tree, (item) => { if (!found && item.type === 'textarea') found = item }); return found })()
  area.props.onChange({ target: { value: 'confirm the plan' } })
  due.props.onChange({ target: { value: '15' } })
  tree = rerender(React, node)
  let send = null
  walk(tree, (item) => { if (!send && item.type === 'ButtonMarker' && stringsIn(item).includes('发出传话')) send = item })
  assert.ok(send !== null)
  send.props.onClick()
  assert.equal(sends.length, 1)
  assert.equal(sends[0].priority, 'medium')
  assert.equal(sends[0].receipt, true)
  assert.equal(sends[0].receiptByMs, 15 * 60 * 1000)
  assert.equal(sends[0].intent, 'confirm')
  assert.equal(sends[0].to, '@bob')
  assert.equal(sends[0].message, 'confirm the plan')
})

test('the group detail shows the speaking rules and the owner can edit them', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, fakePrimitives())
  let edited = 0
  const props = {
    busy: '',
    notice: null,
    error: null,
    limits: null,
    usage: null,
    onSend: () => {},
    onEditRole: () => {},
    onRemoveMember: () => {},
    onOpen: () => {},
    onDissolve: () => {},
    onDelete: () => {},
    onAddMember: () => {},
    onLeave: () => {},
    onNudge: () => {},
    version: '2.6.0',
    t: (key) => key,
    useSessions: (selector) => selector({ byId: {} }),
  }
  const rule = '本群中发言时自己需有70%以上把握再发言'
  const tree = render(React.createElement(internals.GroupDetail, {
    ...props,
    group: detailGroup({ rules: rule }),
    sessionId: 'session-a',
    onRules: () => { edited += 1 },
  }), React.Fragment)
  assert.ok(stringsIn(tree).includes(`rulesField：${rule}`), 'the rules show under the topic')
  let rulesButton = null
  walk(tree, (node) => {
    if (node.type === 'button' && node.children?.length === 1 && node.children[0] === 'rulesTitle') rulesButton = node
  })
  assert.ok(rulesButton !== null, 'the owner sees the speaking-rules menu item')
  rulesButton.props.onClick()
  assert.equal(edited, 1, 'clicking the item calls onRules')

  const notOwner = render(React.createElement(internals.GroupDetail, {
    ...props,
    group: detailGroup({ rules: rule, me: { sessionId: 'session-a', alias: 'owner', role: 'Lead', duties: '', isOwner: false } }),
    sessionId: 'session-a',
    onRules: () => {},
  }), React.Fragment)
  assert.ok(!stringsIn(notOwner).includes('rulesTitle'), 'a plain member never sees the rules editor item')
  // Without rules the header keeps its old shape.
  const plain = render(React.createElement(internals.GroupDetail, {
    ...props,
    group: detailGroup({ rules: '' }),
    sessionId: 'session-a',
    onRules: () => {},
  }), React.Fragment)
  assert.ok(!stringsIn(plain).some((value) => value.startsWith('rulesField：')))
})

test('editing the speaking rules from the panel posts setRules and reports completion (2.6.0)', async () => {
  const React = fakeReact({ stateful: true, runEffects: true })
  const calls = []
  const rule = '本群中发言时自己需有70%以上把握再发言'
  const source = { ...detailGroup(), id: 'grp_demo', name: 'Release review', rules: rule }
  const reply = (body) => Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, json: async () => body })
  const fetchMock = (_url, init) => {
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null
    if (method === 'POST') {
      calls.push({ action: body?.action, body })
      if (body?.action === 'setRules') return reply({ group: { ...source, rules: body.rules } })
      return reply({ ok: true })
    }
    return reply({ groups: [source], version: '2.6.0', limits: null, usage: null, relays: [], stats: null, secretScan: false, serial: null, gate: null, capabilities: { inRoom: true, audit: true, control: true } })
  }
  const { internals } = loadClientModule(React, dialogPrimitives(), { fetch: fetchMock })
  const translate = internals.makeTranslator(null, 'zh')
  const useSessions = (selector) => selector({ ids: [], byId: {}, phase: 'ready' })
  const node = React.createElement(internals.GroupCenter, {
    embedded: true,
    open: true,
    onClose: () => {},
    sessionId: 'human',
    useSessions,
    openSession: () => {},
    t: translate,
  })
  const settle = () => new Promise((resolve) => setImmediate(resolve))
  let tree = rerender(React, node)
  for (let step = 0; step < 4; step += 1) {
    await settle()
    tree = rerender(React, node)
  }
  let rulesButton = null
  walk(tree, (item) => {
    if (item.type === 'button' && item.children?.length === 1 && item.children[0] === '编辑发言规范') rulesButton = item
  })
  assert.ok(rulesButton !== null, 'the owner sees the speaking-rules menu item')
  rulesButton.props.onClick()
  tree = rerender(React, node)
  let input = null
  walk(tree, (item) => { if (item.type === 'InputMarker') input = item })
  assert.ok(input !== null, 'the rules prompt opens')
  assert.equal(input.props.value, rule, 'the prompt starts from the current rules')
  assert.ok(stringsIn(tree).includes(translate('rulesHint')), 'the hint explains who writes and obeys the rules')
  input.props.onChange({ target: { value: 'Only verified facts.' } })
  tree = rerender(React, node)
  let confirm = null
  walk(tree, (item) => {
    if (item.type === 'ButtonMarker' && item.props.children === '保存') confirm = item
  })
  assert.ok(confirm !== null, 'the save button is present')
  await confirm.props.onClick()
  await settle()
  tree = rerender(React, node)
  const call = calls.find((entry) => entry.action === 'setRules')
  assert.ok(call, 'a POST setRules request was sent')
  assert.equal(call.body.group, 'grp_demo')
  assert.equal(call.body.rules, 'Only verified facts.')
  assert.ok(stringsIn(tree).includes('发言规范已保存'), 'the completion notice is shown')
})

test('zero Host caps read as unlimited in the composer hint and the settings summary (2.7.0)', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, markerPrimitives())
  const translate = internals.makeTranslator(null, 'zh')
  const limits = {
    replyNudgeAfterMs: 120000, maxMessageChars: 2000, sendCooldownMs: 3, humanCooldownMs: 3,
    maxRecipientsPerSend: 0, maxBroadcastRecipients: 0, policyMaxChars: 1200, maxConcurrentDeliveries: 4, retentionDays: 7,
  }
  const strings = renderDetail({ extra: { limits, t: translate } })
  assert.ok(strings.some((value) => value.includes('不限')), 'the composer hint and settings summary show 不限')
  assert.ok(strings.some((value) => value.includes('单次最多 不限')), 'the composer hint renders the unlimited fan-out')
})

test('the ordinary session composer offers priority and reply-required controls (2.8.0)', async () => {
  const React = fakeReact({ stateful: true, runEffects: true })
  const requests = []
  let stored = { priority: 'medium', requireReply: false }
  const reply = (body) => Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, json: async () => body })
  const fetchMock = (url, init) => {
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null
    requests.push({ url: String(url), method, body })
    if (method === 'POST') {
      if (body?.action === 'setSessionCompose') stored = { priority: body.priority, requireReply: body.requireReply }
      return reply({ sessionCompose: { 'session-x': { ...stored, updatedAt: 1 } } })
    }
    return reply({ version: '2.8.0', sessionCompose: { 'session-x': { ...stored, updatedAt: 1 } } })
  }
  const steered = []
  const { internals } = loadClientModule(React, markerPrimitives(), { fetch: fetchMock })
  const translate = internals.makeTranslator(null, 'zh')
  const node = React.createElement(internals.SessionComposeControls, {
    sessionId: 'session-x',
    useSession: (selector) => selector({ running: true }),
    useProjection: (name) => (name === 'inbox' ? { 'next-turn': [{ id: 'm1', source: { kind: 'user', rpcId: 'r1' } }, { id: 'm2', source: { kind: 'user', rpcId: 'r2' } }] } : undefined),
    updateQueue: (itemId, action) => { steered.push([itemId, action?.kind]); return Promise.resolve() },
    t: translate,
  })
  const settle = () => new Promise((resolve) => setImmediate(resolve))
  const draw = async () => {
    let drawn = rerender(React, node)
    for (let step = 0; step < 3; step += 1) {
      await settle()
      drawn = rerender(React, node)
    }
    return drawn
  }
  let tree = await draw()
  let select = null
  let checkbox = null
  const options = []
  walk(tree, (item) => {
    if (item.type === 'select') select = item
    if (item.type === 'option') options.push(item.props.value)
    if (item.type === 'input' && item.props.type === 'checkbox') checkbox = item
  })
  assert.ok(select !== null && checkbox !== null, 'both controls render beside the composer submit action')
  assert.equal(select.props.value, 'medium', 'the saved priority is shown')
  assert.equal(checkbox.props.checked, false, 'the saved reply choice is shown')
  assert.deepEqual(options, ['highest', 'high', 'medium', 'low', 'lowest'])
  assert.ok(stringsIn(tree).includes(translate('composeReplyLabel')), 'the reply switch is labelled')
  assert.ok(stringsIn(tree).includes('中'), 'the select names the current level')
  let labelNode = null
  walk(tree, (item) => { if (item.type === 'span' && item.props?.className === 'dsh-group-talk-l-compose-label') labelNode = item })
  assert.ok(labelNode !== null, 'the priority select has a text label')
  assert.ok(stringsIn(labelNode).includes('优先级'), 'the label reads 优先级')

  select.props.onChange({ target: { value: 'low' } })
  tree = await draw()
  const postLow = requests.filter((item) => item.method === 'POST' && item.body?.action === 'setSessionCompose').at(-1)
  assert.equal(postLow.body.priority, 'low', 'the fourth level is saved as given')
  assert.deepEqual(steered, [], 'levels below highest do not steer queued prompts')

  select = null
  walk(tree, (item) => { if (item.type === 'select') select = item })
  select.props.onChange({ target: { value: 'highest' } })
  tree = await draw()
  const post = requests.filter((item) => item.method === 'POST' && item.body?.action === 'setSessionCompose').at(-1)
  assert.ok(post, 'the choice is sent to the Host')
  assert.equal(post.body.targetSessionId, 'session-x')
  assert.equal(post.body.priority, 'highest')
  assert.equal(post.body.requireReply, false, 'the server always receives the whole choice')
  assert.match(post.url, /sessionId=human/u)
  assert.deepEqual(steered, [['m1', 'steer'], ['m2', 'steer']], 'highest moves this session\'s queued prompts ahead')

  checkbox = null
  walk(tree, (item) => { if (item.type === 'input' && item.props.type === 'checkbox') checkbox = item })
  checkbox.props.onChange({ target: { checked: true } })
  tree = await draw()
  const second = requests.filter((item) => item.method === 'POST' && item.body?.action === 'setSessionCompose').at(-1)
  assert.equal(second.body.priority, 'highest')
  assert.equal(second.body.requireReply, true)
  checkbox = null
  walk(tree, (item) => { if (item.type === 'input' && item.props.type === 'checkbox') checkbox = item })
  assert.equal(checkbox.props.checked, true, 'the toggle is saved and reflected')
})

test('AddMemberModal defaults to a title-derived alias and Researcher, and keeps manual edits', async () => {
  const React = fakeReact({ stateful: true, runEffects: true })
  const { internals } = loadClientModule(React, dialogPrimitives())
  const translate = internals.makeTranslator(null, 'zh')
  const useSessions = (selector) => selector({
    ids: ['session-c', 'session-d'],
    byId: {
      'session-c': { sessionId: 'session-c', id: 'session-c', title: 'Release review', updatedAt: 2 },
      'session-d': { sessionId: 'session-d', id: 'session-d', title: 'Dup Title', updatedAt: 1 },
    },
    phase: 'ready',
  })
  const added = []
  const node = React.createElement(internals.AddMemberModal, {
    group: detailGroup(),
    sessionId: 'human',
    useSessions,
    onAdd: (value) => added.push(value),
    onClose: () => {},
    busy: '',
    error: null,
    t: translate,
  })
  const pick = (tree, title) => {
    let found = null
    walk(tree, (item) => {
      if (item.type === 'button' && item.props?.className?.startsWith('dsh-group-talk-l-row') && stringsIn(item).includes(title)) found = item
    })
    return found
  }
  const field = (tree, label) => {
    let found = null
    walk(tree, (item) => { if (item.type === 'InputMarker' && item.props?.['aria-label'] === label) found = item })
    return found
  }
  let tree = rerender(React, node)
  assert.ok(pick(tree, 'Release review'), 'the candidate session row renders')
  pick(tree, 'Release review').props.onClick()
  tree = rerender(React, node)
  assert.equal(field(tree, translate('alias'))?.props?.value, 'Release-review', 'the alias starts as the sanitized session title')
  assert.equal(field(tree, translate('role'))?.props?.value, '研究员', 'the default role is Researcher / 研究员')
  field(tree, translate('alias')).props.onChange({ target: { value: 'my-custom-name' } })
  tree = rerender(React, node)
  pick(tree, 'Dup Title').props.onClick()
  tree = rerender(React, node)
  assert.equal(field(tree, translate('alias'))?.props?.value, 'my-custom-name', 'a manually edited alias survives picking another session')
  let add = null
  walk(tree, (item) => { if (!add && item.type === 'ButtonMarker' && item.props.children === '添加') add = item })
  assert.ok(add, 'the add button renders')
  await add.props.onClick()
  assert.equal(added.length, 1)
  assert.equal(added[0].sessionId, 'session-d')
  assert.equal(added[0].alias, 'my-custom-name')
  assert.equal(added[0].role, '研究员')
  assert.equal(added[0].roleId, 'researcher')
})

test('CreateForm submits the Researcher role with the title alias by default', async () => {
  const React = fakeReact({ stateful: true, runEffects: true })
  const { internals } = loadClientModule(React, {
    ...dialogPrimitives(),
    Checkbox: (props) => ({ type: 'CheckboxMarker', props: { ...props }, children: [] }),
  })
  const translate = internals.makeTranslator(null, 'zh')
  const useSessions = (selector) => selector({
    ids: ['session-b'],
    byId: { 'session-b': { sessionId: 'session-b', id: 'session-b', title: 'Release review', updatedAt: 2 } },
    phase: 'ready',
  })
  const created = []
  const node = React.createElement(internals.CreateForm, {
    sessionId: 'session-a',
    useSessions,
    onCreate: (value) => { created.push(value); return Promise.resolve() },
    onCancel: () => {},
    busy: '',
    error: null,
    t: translate,
  })
  let tree = rerender(React, node)
  let box = null
  walk(tree, (item) => { if (!box && item.type === 'CheckboxMarker') box = item })
  box.props.onChange()
  tree = rerender(React, node)
  let roleSelect = null
  walk(tree, (item) => { if (!roleSelect && item.type === 'select' && item.props?.['aria-label'] === translate('roleLabel')) roleSelect = item })
  assert.ok(roleSelect, 'the role selector renders for the picked member')
  assert.equal(roleSelect.props.value, 'researcher', 'Researcher is preselected')
  let nameInput = null
  walk(tree, (item) => { if (!nameInput && item.type === 'InputMarker' && item.props.placeholder === translate('namePlaceholder')) nameInput = item })
  nameInput.props.onChange({ target: { value: 'Release room' } })
  tree = rerender(React, node)
  let create = null
  walk(tree, (item) => { if (!create && item.type === 'ButtonMarker' && item.props.children === translate('createAction')) create = item })
  assert.ok(create, 'the create button renders')
  await create.props.onClick()
  assert.equal(created.length, 1)
  assert.equal(created[0].name, 'Release room')
  assert.equal(created[0].members[0].alias, 'Release-review')
  assert.equal(created[0].members[0].role, '研究员')
  assert.equal(created[0].members[0].roleId, 'researcher')
})

test('the settings dialog exposes the three agent permission switches and calls back with patches', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, markerPrimitives())
  const translate = internals.makeTranslator(null, 'zh')
  const calls = []
  const tree = render(React.createElement(internals.SettingsModal, {
    limits: null,
    usage: null,
    group: detailGroup(),
    sessionId: 'session-a',
    lang: 'zh',
    capabilities: { version: '2.10.0' },
    gate: null,
    stats: null,
    agentPermissions: { create: true, invite: false, manage: true },
    onSetAgentPermissions: (patch) => calls.push(patch),
    onClose: () => {},
    onToggleHostPause: () => {},
    onToggleRelayPause: () => {},
    onCleanup: () => {},
    onExport: () => {},
    onUnhide: () => {},
    onReload: () => {},
    hiddenCount: 0,
    busy: '',
    t: translate,
  }), React.Fragment)
  const switches = []
  walk(tree, (node) => { if (node.type === 'SwitchMarker') switches.push(node.props) })
  const permissionSwitches = switches.filter((props) => ['允许 Agent 新建群聊', '允许 Agent 拉人入群', '允许 Agent 管理群聊（含踢人、解散、删除）'].includes(props.label))
  assert.equal(permissionSwitches.length, 3, 'create, invite and manage each have a switch')
  assert.deepEqual(permissionSwitches.map((props) => props.checked), [true, false, true], 'switches reflect the Host state')
  permissionSwitches[0].onChange()
  permissionSwitches[1].onChange()
  permissionSwitches[2].onChange()
  assert.equal(JSON.stringify(calls), JSON.stringify([
    { create: false, invite: false, manage: true },
    { create: true, invite: true, manage: true },
    { create: true, invite: false, manage: false },
  ]))
  const strings = stringsIn(tree)
  assert.ok(strings.includes('Agent 权限'), 'the permissions card is titled')
  const english = internals.makeTranslator(null, 'en')
  const enTree = render(React.createElement(internals.SettingsModal, {
    limits: null, usage: null, group: detailGroup(), sessionId: 'session-a', lang: 'en',
    capabilities: { version: '2.10.0' }, gate: null, stats: null,
    agentPermissions: { create: true, invite: true, manage: true },
    onSetAgentPermissions: () => {}, onClose: () => {}, onToggleHostPause: () => {},
    onToggleRelayPause: () => {}, onCleanup: () => {}, onExport: () => {}, onUnhide: () => {},
    onReload: () => {}, hiddenCount: 0, busy: '', t: english,
  }), React.Fragment)
  assert.ok(stringsIn(enTree).includes('Allow agents to manage groups (kick, dissolve, delete)'))
  assert.equal(english('roleDefault'), 'Researcher')
  assert.equal(translate('roleDefault'), '研究员')
})

test('timeout failures are recognized so a later successful poll can clear the notice', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, markerPrimitives())
  const timeout = Object.assign(new Error('signal timed out'), { name: 'TimeoutError' })
  assert.equal(internals.isTimeoutReason(timeout), true)
  assert.equal(internals.isTimeoutReason(new Error('signal timed out')), true)
  assert.equal(internals.isTimeoutReason(new Error('boom')), false)
  assert.equal(internals.isTimeoutReason('network timeout'), true)
})

test('the settings dialog exposes edge/corner resize handles and a scroll layout hook', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, dialogPrimitives())
  const translate = internals.makeTranslator(null, 'zh')
  const tree = render(settingsElement(React, internals, { limits: quotaFixture(), t: translate }), React.Fragment)
  let modal = null
  let settings = null
  const handles = []
  walk(tree, (node) => {
    if (node.type === 'ModalMarker' && !modal) modal = node
    if (node.props?.className === 'dsh-group-talk-l-settings') settings = node
    if (node.props?.['data-resize']) handles.push(node.props['data-resize'])
  })
  assert.equal(modal.props.contentClassName, 'dsh-group-talk-l-settings-content')
  assert.ok(settings?.props?.ref, 'the settings body is the dialog lookup anchor')
  assert.deepEqual(handles.slice().sort(), ['e', 'n', 'ne', 'nw', 's', 'se', 'sw', 'w'])
})

test('resizeDialogRect keeps opposite edges fixed and clamps to bounds and minimums', () => {
  const React = fakeReact()
  const { internals } = loadClientModule(React, fakePrimitives())
  const { resizeDialogRect } = internals
  const bounds = { left: 0, top: 0, right: 1200, bottom: 800 }
  const start = { left: 200, top: 100, width: 600, height: 400 }
  const plain = (value) => JSON.parse(JSON.stringify(value))
  assert.deepEqual(plain(resizeDialogRect(start, 'e', 50, 0, bounds)), { left: 200, top: 100, width: 650, height: 400 })
  assert.deepEqual(plain(resizeDialogRect(start, 'w', 50, 0, bounds)), { left: 250, top: 100, width: 550, height: 400 })
  assert.deepEqual(plain(resizeDialogRect(start, 'se', 50, 30, bounds)), { left: 200, top: 100, width: 650, height: 430 })
  assert.deepEqual(plain(resizeDialogRect(start, 'e', 2000, 0, bounds)), { left: 200, top: 100, width: 1000, height: 400 })
  assert.deepEqual(plain(resizeDialogRect(start, 'w', 800, 0, bounds)), { left: 380, top: 100, width: 420, height: 400 })
  assert.deepEqual(plain(resizeDialogRect(start, 'n', 0, 60, bounds)), { left: 200, top: 160, width: 600, height: 340 })
  assert.deepEqual(plain(resizeDialogRect(start, 's', 0, 2000, bounds)), { left: 200, top: 100, width: 600, height: 700 })
  assert.deepEqual(
    plain(resizeDialogRect({ left: 10, top: 10, width: 280, height: 180 }, 'e', 100, 100, { left: 0, top: 0, right: 300, bottom: 200 })),
    { left: 0, top: 0, width: 300, height: 200 })
})
