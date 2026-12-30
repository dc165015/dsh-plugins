import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { applyCommand, clone as cloneState, emptyState as emptyStateCore } from './lib/tree-core.js';

const here = dirname(fileURLToPath(import.meta.url));
const clientPath = join(here, 'lib', 'client.js');
const source = fs.readFileSync(clientPath, 'utf8');

const MODULE_ID = '@dc165015/dsh-session-groups';
const SHORTCUT_ID = 'session-tree.copySessionId';
const HINT_ATTR = 'data-dsh-st-menu-shortcut';
const BOUND_ATTR = 'data-dsh-st-shortcut-bound';

let checks = 0;
function ok(value, message) {
  assert.ok(value, message);
  checks += 1;
}
function norm(value) {
  return value !== null && typeof value === 'object' ? JSON.parse(JSON.stringify(value)) : value;
}
function eq(actual, expected, message) {
  assert.deepEqual(norm(actual), norm(expected), message);
  checks += 1;
}
function includes(text, needle, message) {
  assert.ok(String(text).includes(needle), message || 'expected to include ' + needle);
  checks += 1;
}

function matchesSelector(element, selector) {
  if (!element || element.nodeType !== 1) return false;
  let rest = selector.trim();
  if (!rest) return false;
  const tagMatch = rest.match(/^([a-zA-Z][\w-]*)/);
  if (tagMatch) {
    if (element.tagName !== tagMatch[1].toUpperCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }
  while (rest.length > 0) {
    if (rest[0] === '.') {
      const m = rest.match(/^\.([\w-]+)/);
      if (!m) return false;
      if (!element.className.split(/\s+/).includes(m[1])) return false;
      rest = rest.slice(m[0].length);
    } else if (rest[0] === '[') {
      const close = rest.indexOf(']');
      if (close < 0) return false;
      const inside = rest.slice(1, close);
      rest = rest.slice(close + 1);
      const m = inside.match(/^([A-Za-z0-9_-]+)(?:(\^?=)(.*))?$/);
      if (!m) return false;
      const attr = element.getAttribute(m[1]);
      if (attr === null) return false;
      if (m[2]) {
        let expected = (m[3] || '').trim();
        if ((expected.startsWith('"') && expected.endsWith('"')) || (expected.startsWith("'") && expected.endsWith("'"))) {
          expected = expected.slice(1, -1);
        }
        if (m[2] === '^=') {
          if (!attr.startsWith(expected)) return false;
        } else if (attr !== expected) {
          return false;
        }
      }
    } else {
      return false;
    }
  }
  return true;
}

class FakeElement {
  constructor(tag, doc) {
    this.nodeType = 1;
    this.tagName = String(tag).toUpperCase();
    this.localName = String(tag).toLowerCase();
    this.ownerDocument = doc;
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this._text = '';
    this._html = '';
    this.style = {};
    this.dataset = {};
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.hidden = false;
    this._listeners = new Map();
  }
  get parentElement() {
    return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
  }
  get id() {
    return this.attributes.get('id') || '';
  }
  set id(value) {
    this.setAttribute('id', value);
  }
  get className() {
    return this.attributes.get('class') || '';
  }
  set className(value) {
    this.setAttribute('class', value);
  }
  get textContent() {
    return this._text + this.children.map((child) => child.textContent).join('');
  }
  set textContent(value) {
    this._text = value === null || value === undefined ? '' : String(value);
    for (const child of this.children.slice()) child.parentNode = null;
    this.children.length = 0;
  }
  get innerHTML() {
    return this._html;
  }
  set innerHTML(value) {
    this._html = String(value);
    this._text = '';
    for (const child of this.children.slice()) child.parentNode = null;
    this.children.length = 0;
  }
  get childElementCount() {
    return this.children.length;
  }
  get isConnected() {
    let node = this;
    while (node) {
      if (node === this.ownerDocument.body) return true;
      node = node.parentNode;
    }
    return false;
  }
  setAttribute(name, value) {
    this.attributes.set(String(name), String(value));
  }
  getAttribute(name) {
    return this.attributes.has(String(name)) ? this.attributes.get(String(name)) : null;
  }
  hasAttribute(name) {
    return this.attributes.has(String(name));
  }
  removeAttribute(name) {
    this.attributes.delete(String(name));
  }
  append(...nodes) {
    for (const raw of nodes) {
      if (raw === null || raw === undefined) continue;
      if (typeof raw === 'string' || typeof raw === 'number') {
        this._text += String(raw);
        continue;
      }
      const node = raw;
      if (node.parentNode) node.parentNode.removeChild(node);
      node.parentNode = this;
      this.children.push(node);
    }
  }
  appendChild(node) {
    this.append(node);
    return node;
  }
  removeChild(node) {
    const index = this.children.indexOf(node);
    if (index >= 0) {
      this.children.splice(index, 1);
      node.parentNode = null;
    }
    return node;
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null;
    this.children.length = 0;
    this._text = '';
    this.append(...nodes);
  }
  contains(node) {
    let current = node;
    while (current) {
      if (current === this) return true;
      current = current.parentNode;
    }
    return false;
  }
  closest(selector) {
    let current = this;
    while (current && current.nodeType === 1) {
      if (matchesSelector(current, selector)) return current;
      current = current.parentNode;
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (element) => {
      for (const child of element.children) {
        if (matchesSelector(child, selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
  focus(...args) {
    this.ownerDocument.activeElement = this;
    this.ownerDocument.focusCalls.push({ element: this, args });
  }
  select() {
    this.selected = true;
    this.ownerDocument.selectCalls.push(this);
  }
  addEventListener(type, fn) {
    const key = String(type);
    if (!this._listeners.has(key)) this._listeners.set(key, new Set());
    this._listeners.get(key).add(fn);
  }
  removeEventListener(type, fn) {
    const set = this._listeners.get(String(type));
    if (set) set.delete(fn);
  }
  dispatchEvent(event) {
    const set = this._listeners.get(String(event.type));
    const payload = event.target === undefined ? { ...event, target: this } : event;
    for (const fn of Array.from(set || [])) fn(payload);
    return true;
  }
  click() {
    return this.dispatchEvent({ type: 'click', target: this, preventDefault() {}, stopPropagation() {} });
  }
}

function createDocument() {
  const doc = {
    nodeType: 9,
    documentElement: null,
    head: null,
    body: null,
    activeElement: null,
    focusCalls: [],
    selectCalls: [],
    execCalls: [],
    execReturn: true,
    execThrow: false,
  };
  doc.createElement = (tag) => new FakeElement(tag, doc);
  doc.documentElement = new FakeElement('html', doc);
  doc.head = new FakeElement('head', doc);
  doc.body = new FakeElement('body', doc);
  doc.documentElement.append(doc.head, doc.body);
  doc.documentElement.lang = 'zh-CN';
  const initialFocus = new FakeElement('button', doc);
  doc.body.append(initialFocus);
  doc.activeElement = initialFocus;
  doc.initialFocus = initialFocus;
  doc.querySelector = (selector) => doc.documentElement.querySelector(selector);
  doc.querySelectorAll = (selector) => doc.documentElement.querySelectorAll(selector);
  doc.execCommand = function execCommand(command) {
    const textarea = doc.body.children.find((el) => el.tagName === 'TEXTAREA') || null;
    doc.execCalls.push({ command, textarea });
    if (doc.execThrow) throw new Error('exec failed');
    return doc.execReturn;
  };
  return doc;
}

function makeStore(initial) {
  let value = initial;
  const subscribers = new Set();
  return {
    subscribers,
    getSnapshot() {
      return value;
    },
    set(next) {
      value = next;
      for (const fn of Array.from(subscribers)) fn();
    },
    subscribe(fn) {
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },
  };
}

function makeCatalogEntry(keys, aria) {
  return {
    id: SHORTCUT_ID,
    label: '复制 Session ID',
    aliases: ['copy session id'],
    keys: keys || ['Ctrl', '+', 'Shift', '+', 'C'],
    aria: aria === undefined ? 'Control+Shift+C' : aria,
    binding: { code: 'KeyC', modifiers: ['primary', 'shift'] },
    modified: false,
    conflicts: [],
    issue: null,
  };
}

function createHarness(options = {}) {
  const registerThrows = options.registerThrows === true;
  const provideShortcuts = options.provideShortcuts !== false;
  const doc = createDocument();
  const docListeners = new Map();
  if (typeof doc.addEventListener !== 'function') {
    doc.addEventListener = (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    };
    doc.removeEventListener = (type, fn) => {
      const set = docListeners.get(type);
      if (set) {
        set.delete(fn);
        if (set.size === 0) docListeners.delete(type);
      }
    };
  }
  const logs = { info: [], warn: [], error: [], log: [] };
  const consoleMock = {
    info(...args) { logs.info.push(args); },
    warn(...args) { logs.warn.push(args); },
    error(...args) { logs.error.push(args); },
    log(...args) { logs.log.push(args); },
  };
  const storage = new Map();
  if (options.localState) storage.set('dsh-session-tree.state.v1', JSON.stringify(options.localState));
  const localStorage = {
    getItem(key) { return storage.has(String(key)) ? storage.get(String(key)) : null; },
    setItem(key, value) { storage.set(String(key), String(value)); },
    removeItem(key) { storage.delete(String(key)); },
    clear() { storage.clear(); },
    key(index) { return Array.from(storage.keys())[index] || null; },
    get length() { return storage.size; },
  };
  const clip = { writes: [], reject: false };
  const clipboardMock = {
    async writeText(text) {
      clip.writes.push(text);
      if (clip.reject) throw new Error('clipboard denied');
    },
  };
  const navigator = { language: 'zh-CN', clipboard: clipboardMock };

  const observers = [];
  class FakeMutationObserver {
    constructor(callback) {
      this.callback = callback;
      this.target = null;
      this.options = null;
      this.disconnected = true;
      observers.push(this);
    }
    observe(target, opts) {
      this.target = target;
      this.options = opts;
      this.disconnected = false;
    }
    disconnect() {
      this.disconnected = true;
      this.target = null;
    }
  }

  let frameSeq = 0;
  let frames = [];
  function requestAnimationFrame(cb) {
    const id = ++frameSeq;
    frames.push({ id, cb });
    return id;
  }
  function cancelAnimationFrame(id) {
    frames = frames.filter((frame) => frame.id !== id);
  }
  function flushFrames() {
    let guard = 0;
    while (frames.length > 0 && guard < 50) {
      guard += 1;
      const batch = frames;
      frames = [];
      for (const frame of batch) frame.cb(0);
    }
    if (frames.length > 0) throw new Error('frame loop did not settle');
  }

  let timerSeq = 0;
  const timers = new Map();
  function fakeSetTimeout(fn, ms) {
    const id = ++timerSeq;
    timers.set(id, { fn, ms });
    return id;
  }
  function fakeClearTimeout(id) {
    timers.delete(id);
  }

  let intervalSeq = 0;
  const intervals = new Map();
  function fakeSetInterval(fn, ms) {
    const id = ++intervalSeq;
    intervals.set(id, { fn, ms });
    return id;
  }
  function fakeClearInterval(id) {
    intervals.delete(id);
  }

  const listeners = new Map();
  let captured = null;
  const windowObj = {
    setInterval: fakeSetInterval,
    clearInterval: fakeClearInterval,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      const set = listeners.get(type);
      if (set) {
        set.delete(fn);
        if (set.size === 0) listeners.delete(type);
      }
    },
    __ModuleLoader__: {
      load(spec) {
        if (captured) throw new Error('module registered twice');
        captured = spec;
      },
    },
  };

  const vmContext = {
    window: windowObj,
    document: doc,
    navigator,
    localStorage,
    MutationObserver: FakeMutationObserver,
    requestAnimationFrame,
    cancelAnimationFrame,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    setInterval: fakeSetInterval,
    clearInterval: fakeClearInterval,
    console: consoleMock,
  };
  vm.runInNewContext(source, vmContext, { filename: 'client.js' });
  if (!captured) throw new Error('client module did not register');
  const plugin = captured.factory((name) => {
    throw new Error('unexpected require: ' + name);
  });

  const localeMap = {
    'menu.sessionId': '复制 Session ID',
    'toast.sessionIdCopied': 'Session ID 已复制',
    'toast.sessionIdCopyFailed': '复制失败，请重试',
  };
  const localeSubs = new Set();
  const locale = {
    bind(ns) {
      return (key) => (ns === 'workspace' && localeMap[key] !== undefined ? localeMap[key] : '');
    },
    subscribe(fn) {
      localeSubs.add(fn);
      return () => localeSubs.delete(fn);
    },
  };
  function emitLocale() {
    for (const fn of Array.from(localeSubs)) fn();
  }

  const catalogStore = makeStore(options.catalogEntries || [makeCatalogEntry()]);
  const activeStore = makeStore(null);
  const notices = [];
  const providers = [];
  const menus = {
    active: activeStore,
    closeCalls: 0,
    notifyThrows: false,
    register(provider) {
      providers.push(provider);
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        const index = providers.indexOf(provider);
        if (index >= 0) providers.splice(index, 1);
        if (typeof menus.unregister === 'function') menus.unregister(provider.id);
      };
    },
    close() {
      menus.closeCalls += 1;
      activeStore.set(null);
    },
    notify(text, success) {
      if (menus.notifyThrows) throw new Error('notify failed');
      notices.push({ text, success });
    },
  };

  const commands = [];
  const unregistered = [];
  const shortcuts = {
    catalog: catalogStore,
    register(command) {
      if (registerThrows) throw new Error('duplicate shortcut id');
      commands.push(command);
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        const index = commands.indexOf(command);
        if (index >= 0) commands.splice(index, 1);
        unregistered.push(command.id);
      };
    },
  };

  const sessionsState = {
    byId: options.sessions || {
      s2: { id: 's2', retainedBy: { mainView: 0 } },
      s1: { id: 's1', retainedBy: { mainView: 1 } },
    },
  };
  const sessions = { list: { getSnapshot: () => sessionsState }, ...(typeof options.sessionsCreate === 'function' ? { create: options.sessionsCreate } : {}) };

  const services = { contextMenus: menus, locale, sessions };
  if (options.workspaces) services.workspaces = options.workspaces;
  if (options.uiWorkspace) services.uiWorkspace = options.uiWorkspace;
  if (provideShortcuts) services.shortcuts = shortcuts;

  // Optional in-memory Host used by the command-layer tests. It mirrors lib/index.js:
  // load returns the whole state; command applies pure commands with revision CAS.
  const host = options.host
    ? {
        state: cloneState(options.host.state || options.host || emptyStateCore()),
        sessionIds: options.host.sessionIds || ['s1', 's2', 's3', 's4', 's5'],
        lifecycle: typeof options.lifecycle === 'function' ? options.lifecycle : null,
        calls: [],
        offline: false,
        changed: false,
      }
    : null;
  if (host) {
    const hostRpc = {
      async call(channel, method, payload) {
        if (host.offline) {
          const error = new Error('host offline');
          error.code = 'session-tree/host_unavailable';
          throw error;
        }
        host.calls.push({ channel, method, payload: cloneState(payload || {}) });
        if (method === 'load') {
          return {
            ok: true,
            value: {
              state: cloneState(host.state),
              revision: host.state.revision,
              changed: host.changed,
              updatedAt: null,
            },
          };
        }
        if (method === 'command') {
          if (payload.expectedRevision < host.state.revision) {
            return { ok: false, error: { code: 'session-tree/stale_revision', message: 'stale revision' } };
          }
          const combined = Object.assign({}, payload.args || {}, { command: payload.command });
          const out = applyCommand(host.state, combined, { sessionIds: host.sessionIds });
          host.state = out.state;
          host.changed = out.changed;
          return {
            ok: true,
            value: {
              state: cloneState(out.state),
              revision: host.state.revision,
              result: out.result,
              changed: out.changed,
              updatedAt: null,
            },
          };
        }
        if (method === 'lifecycle') {
          if (!host.lifecycle) return { ok: false, error: { code: 'session-tree/unsupported', message: 'lifecycle mock missing' } };
          try {
            const value = await host.lifecycle(payload.method, payload.payload || {}, host);
            return { ok: true, value };
          } catch (error) {
            const rawCode = error && error.code ? String(error.code).replace(/^session-tree\//, '') : 'lifecycle_failed';
            return {
              ok: false,
              error: {
                code: 'session-tree/' + rawCode,
                message: (error && error.message) || 'lifecycle failed',
                ...(error && error.details ? { details: error.details } : {}),
              },
            };
          }
        }
        return { ok: false, error: { code: 'session-tree/use-command', message: 'use command' } };
      },
    };
    services.connection = { rpc: hostRpc };
  }
  

  const effects = [];
  function effect(fn, label) {
    let cleanup = null;
    let disposed = false;
    cleanup = fn();
    const entry = {
      label: String(label),
      get disposed() {
        return disposed;
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        if (typeof cleanup === 'function') cleanup();
      },
    };
    effects.push(entry);
    return () => entry.dispose();
  }
  const root = {
    effect,
    get(name) {
      return services[name];
    },
    inject(names, callback) {
      const list = Array.isArray(names) ? names : [names];
      if (!list.every((name) => services[name] !== undefined)) return;
      const scope = Object.create(root);
      for (const name of list) scope[name] = services[name];
      callback(scope);
    },
  };
  for (const [name, service] of Object.entries(services)) root[name] = service;

  plugin.apply(root);
  flushFrames();

  function triggerObservers(added, removed) {
    const record = {
      type: 'childList',
      target: doc.body,
      addedNodes: added || [],
      removedNodes: removed || [],
    };
    for (const observer of observers.slice()) {
      if (!observer.disconnected) observer.callback([record]);
    }
  }
  function disposePlugin() {
    const entry = effects.find((item) => !item.disposed && item.label.endsWith(': sidebar tree'));
    if (!entry) throw new Error('plugin effect not found');
    entry.dispose();
  }
  function warnText() {
    return logs.warn.map((args) => args.map((arg) => String(arg)).join(' ')).join('\n');
  }
  function headerTarget(sessionId) {
    return { kind: 'sessionHeader', value: { sessionId: sessionId || 'hdr-9' } };
  }

  async function settle(rounds = 14) {
    for (let i = 0; i < rounds; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
      flushFrames();
    }
  }

  return {
    host,
    intervals,
    settle,
    doc,
    view: windowObj,
    navigator,
    localStorage,
    logs,
    warnText,
    captured,
    plugin,
    observers,
    localeMap,
    localeSubs,
    emitLocale,
    catalogStore,
    activeStore,
    menus,
    providers,
    notices,
    clip,
    clipboardMock,
    shortcuts,
    commands,
    unregistered,
    sessionsState,
    effects,
    timers,
    listeners,
    get frames() { return frames; },
    flushFrames,
    requestAnimationFrame,
    cancelAnimationFrame,
    triggerObservers,
    disposePlugin,
    headerTarget,
    get instance() { return windowObj.__DSH_SESSION_TREE_INSTANCE__; },
  };
}

function makeMenuItem(doc, labelText) {
  const button = doc.createElement('button');
  button.setAttribute('type', 'button');
  button.setAttribute('role', 'menuitem');
  const icon = doc.createElement('span');
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = 'icon';
  const label = doc.createElement('span');
  label.className = 'itemLabel';
  label.textContent = labelText;
  button.append(icon, label);
  return button;
}

function makeMenu(doc, labels) {
  const menu = doc.createElement('div');
  menu.setAttribute('role', 'menu');
  const buttons = labels.map((label) => makeMenuItem(doc, label));
  menu.append(...buttons);
  return { menu, buttons };
}

function hintsFor(button) {
  return button.children.filter((child) => typeof child.getAttribute === 'function' && child.getAttribute(HINT_ATTR) !== null);
}

const drain = () => new Promise((resolve) => setImmediate(resolve));

// ---------------------------------------------------------------- main harness
{
  const h = createHarness();
  const { doc, menus, activeStore, catalogStore, commands, clip, notices, effects, localeMap } = h;

  eq(h.captured.id, MODULE_ID);
  eq(Array.isArray(h.plugin.inject) ? h.plugin.inject.length : -1, 0);
  ok(h.instance, 'sidebar tree instance should be created');
  eq(commands.length, 1, 'one shortcut command should be registered');
  eq(h.observers.length, 2, 'main tree observer + hint observer');
  ok(doc.head.children.some((el) => el.id === 'dsh-session-tree-style'), 'style element injected');
  includes(source, '.dsh-st-menu-shortcut', 'hint CSS class exists');
  includes(source, 'pointer-events:none', 'hint CSS is pointer-events none');

  const cmd = commands[0];
  eq(cmd.id, SHORTCUT_ID);
  eq(cmd.label(), '复制 Session ID');
  eq(Array.from(cmd.regions), ['page']);
  eq(Array.from(cmd.modals), ['sidebar', 'other']);
  eq(cmd.defaults, {
    'desktop:windows': { code: 'KeyC', modifiers: ['primary', 'shift'] },
    'desktop:macos': { code: 'KeyC', modifiers: ['primary', 'shift'] },
    'web:windows': { code: 'KeyC', modifiers: ['primary', 'shift'] },
    'web:macos': { code: 'KeyC', modifiers: ['primary', 'shift'] },
  });
  ok(!('desktop:linux' in cmd.defaults) && !('web:linux' in cmd.defaults), 'linux profiles are not bound by default');

  // ---- resolve() guards -------------------------------------------------
  eq(cmd.resolve({ region: 'editable', modal: null, target: null }), 'pass');
  eq(cmd.resolve({ region: 'terminal', modal: null, target: null }), 'pass');
  eq(cmd.resolve({ region: 'page', modal: 'sidebar', target: null }), 'pass');
  eq(cmd.resolve({ region: 'page', modal: 'other', target: null }), 'pass');
  eq(cmd.resolve(null), 'pass');
  const savedSessions = h.sessionsState.byId;
  h.sessionsState.byId = {};
  eq(cmd.resolve({ region: 'page', modal: null, target: null }), 'pass');
  h.sessionsState.byId = savedSessions;

  // Both DSH 0.4.0 session menu kinds resolve to the menu target: the sidebar row
  // menu ("session") and the conversation header menu ("sessionHeader").
  activeStore.set({ kind: 'session', value: { sessionId: 's2', displayTitle: 'other' } });
  h.flushFrames();
  notices.length = 0;
  clip.writes.length = 0;
  menus.closeCalls = 0;
  const rowMenuDecision = cmd.resolve({ region: 'editable', modal: 'sidebar', target: null });
  eq(rowMenuDecision.status, 'handled', 'session (sidebar row menu) target wins even in editable/modal');
  rowMenuDecision.run();
  await drain();
  eq(clip.writes, ['s2'], 'session row menu target id copied');
  eq(menus.closeCalls, 1);
  activeStore.set(null);
  h.flushFrames();

  // ---- page-level fallback: current main view session -------------------
  function resetRun() {
    notices.length = 0;
    clip.writes.length = 0;
    menus.closeCalls = 0;
    doc.execCalls.length = 0;
    doc.focusCalls.length = 0;
    doc.selectCalls.length = 0;
  }
  function resolvePage() {
    return cmd.resolve({ region: 'page', modal: null, target: null });
  }

  resetRun();
  clip.reject = false;
  let decision = resolvePage();
  eq(decision.status, 'handled');
  ok(typeof decision.run === 'function');
  decision.run();
  await drain();
  eq(menus.closeCalls, 1, 'menu should be closed when shortcut runs');
  eq(clip.writes, ['s1'], 'main-view session id copied');
  eq(notices[notices.length - 1], { text: 'Session ID 已复制', success: true });

  // ---- active sessionHeader target takes priority over context guards ----
  activeStore.set(h.headerTarget('hdr-9'));
  h.flushFrames();
  resetRun();
  decision = cmd.resolve({ region: 'editable', modal: 'sidebar', target: null });
  eq(decision.status, 'handled', 'header menu target wins even in editable/modal');
  decision.run();
  await drain();
  eq(menus.closeCalls, 1);
  eq(clip.writes, ['hdr-9']);
  eq(activeStore.getSnapshot(), null, 'closing the header menu clears active target');
  eq(notices[notices.length - 1], { text: 'Session ID 已复制', success: true });
  h.flushFrames();

  // ---- clipboard fallbacks / messages -----------------------------------
  resetRun();
  clip.reject = true;
  doc.execReturn = true;
  decision = resolvePage();
  decision.run();
  await drain();
  eq(clip.writes, ['s1'], 'clipboard API was attempted first');
  eq(doc.execCalls.length, 1, 'execCommand fallback used');
  eq(doc.execCalls[0].command, 'copy');
  const textarea = doc.execCalls[0].textarea;
  ok(textarea, 'fallback textarea was created');
  eq(textarea.value, 's1');
  eq(textarea.getAttribute('readonly'), '');
  eq(textarea.style.position, 'fixed');
  eq(textarea.style.left, '-9999px');
  eq(textarea.selected, true);
  eq(doc.selectCalls.length, 1);
  ok(!textarea.isConnected, 'fallback textarea removed after copy');
  ok(doc.activeElement === doc.initialFocus, 'focus restored');
  eq(doc.focusCalls.length, 1, 'only restoring focus is recorded');
  ok(doc.focusCalls[0].element === doc.initialFocus, 'restored focus element is the original one');
  eq(doc.focusCalls[0].args, [{ preventScroll: true }]);
  eq(notices[notices.length - 1], { text: 'Session ID 已复制', success: true });

  resetRun();
  clip.reject = true;
  doc.execReturn = false;
  decision = resolvePage();
  decision.run();
  await drain();
  eq(notices[notices.length - 1], { text: '复制失败，请重试', success: false });

  resetRun();
  const savedClipboard = h.navigator.clipboard;
  const savedExec = doc.execCommand;
  h.navigator.clipboard = undefined;
  doc.execCommand = undefined;
  clip.reject = false;
  decision = resolvePage();
  decision.run();
  await drain();
  eq(notices[notices.length - 1], { text: '复制失败，请重试', success: false }, 'no copy API yields failure toast');
  h.navigator.clipboard = savedClipboard;
  doc.execCommand = savedExec;
  doc.execReturn = true;

  // notify unavailable -> plugin toast fallback
  resetRun();
  menus.notifyThrows = true;
  decision = resolvePage();
  decision.run();
  await drain();
  menus.notifyThrows = false;
  const toastHost = doc.body.querySelector('.dsh-st-toasts');
  ok(toastHost, 'plugin toast host created when contextMenus.notify throws');
  eq(toastHost.getAttribute('role'), 'status');
  const toastEl = toastHost.querySelector('.dsh-st-toast');
  ok(toastEl, 'plugin toast element created');
  eq(toastEl.textContent, 'Session ID 已复制');

  // ---- header menu shortcut hint decoration ----------------------------
  const { menu } = makeMenu(doc, ['复制 Session ID', '重命名会话']);
  const copyButton = menu.children[0];
  const renameButton = menu.children[1];
  doc.body.append(menu);

  activeStore.set(h.headerTarget('hdr-9'));
  h.flushFrames();

  eq(hintsFor(copyButton).length, 1, 'copy item gets one hint');
  const hint = hintsFor(copyButton)[0];
  eq(hint.tagName, 'SPAN');
  eq(hint.className, 'dsh-st-menu-shortcut');
  eq(hint.getAttribute('aria-hidden'), 'true');
  eq(hint.children.map((child) => child.tagName), ['KBD', 'SPAN', 'KBD', 'SPAN', 'KBD']);
  eq(hint.children.map((child) => child.className), ['dsh-st-menu-key', 'dsh-st-menu-key-sep', 'dsh-st-menu-key', 'dsh-st-menu-key-sep', 'dsh-st-menu-key']);
  eq(hint.children.map((child) => child.textContent), ['Ctrl', '+', 'Shift', '+', 'C']);
  eq(hint.textContent, 'Ctrl+Shift+C');
  eq(copyButton.getAttribute('aria-keyshortcuts'), 'Control+Shift+C');
  eq(copyButton.getAttribute(BOUND_ATTR), '1');
  eq(hintsFor(renameButton).length, 0, 'non-matching item is untouched');
  eq(renameButton.getAttribute('aria-keyshortcuts'), null);
  eq(renameButton.getAttribute(BOUND_ATTR), null);

  // spatially last child so margin-inline-start:auto right-aligns it
  ok(copyButton.children[copyButton.children.length - 1] === hint, 'hint is appended as the last child so auto margin right-aligns it');

  // new matching row added after decoration
  const copyButton2 = makeMenuItem(doc, '复制 Session ID');
  menu.append(copyButton2);
  h.triggerObservers([copyButton2], []);
  h.flushFrames();
  eq(hintsFor(copyButton2).length, 1, 'late-rendered matching item is decorated');
  eq(hintsFor(copyButton).length, 1);
  ok(copyButton2.children[copyButton2.children.length - 1] === hintsFor(copyButton2)[0], 'hint is appended last on late-rendered row');

  // idempotence under multiple notifications
  activeStore.set(h.headerTarget('hdr-9'));
  h.flushFrames();
  catalogStore.set([makeCatalogEntry()]);
  h.flushFrames();
  h.emitLocale();
  h.flushFrames();
  eq(hintsFor(copyButton).length, 1, 'decorating twice does not duplicate the hint');
  eq(hintsFor(copyButton2).length, 1);
  eq(copyButton.children.filter((child) => child.getAttribute && child.getAttribute(HINT_ATTR) !== null).length, 1);

  // key rebinding updates the caps
  const baseEntry = makeCatalogEntry();
  catalogStore.set([{ ...baseEntry, keys: ['⌘', '⇧', 'C'], aria: 'Meta+Shift+C' }]);
  h.flushFrames();
  for (const button of [copyButton, copyButton2]) {
    const selected = hintsFor(button);
    eq(selected.length, 1);
    eq(selected[0].children.map((child) => child.tagName), ['KBD', 'KBD', 'KBD']);
    eq(selected[0].textContent, '⌘⇧C');
    eq(button.getAttribute('aria-keyshortcuts'), 'Meta+Shift+C');
  }

  // conflicts still show catalog keys (no silent hiding)
  catalogStore.set([{ ...baseEntry, keys: ['Ctrl', '+', 'Alt', '+', 'C'], aria: 'Control+Alt+C', conflicts: ['another.shortcut'] }]);
  h.flushFrames();
  eq(hintsFor(copyButton).length, 1);
  eq(hintsFor(copyButton)[0].textContent, 'Ctrl+Alt+C');

  // unbinding removes the hint and our aria
  catalogStore.set([{ ...baseEntry, keys: [], aria: undefined, binding: null }]);
  h.flushFrames();
  eq(hintsFor(copyButton).length, 0, 'empty keys remove hint');
  eq(copyButton.getAttribute('aria-keyshortcuts'), null, 'unbound removes our aria-keyshortcuts');
  eq(copyButton.getAttribute(BOUND_ATTR), null);
  eq(hintsFor(copyButton2).length, 0);

  // missing catalog entry also removes the hint
  catalogStore.set([baseEntry]);
  h.flushFrames();
  eq(hintsFor(copyButton).length, 1);
  catalogStore.set([]);
  h.flushFrames();
  eq(hintsFor(copyButton).length, 0, 'missing catalog entry removes hint');
  eq(copyButton.getAttribute('aria-keyshortcuts'), null);
  catalogStore.set([baseEntry]);
  h.flushFrames();
  eq(hintsFor(copyButton).length, 1);

  // locale switch: English label from workspace locale, including reactive re-match
  localeMap['menu.sessionId'] = 'Copy Session ID';
  h.emitLocale();
  h.flushFrames();
  eq(cmd.label(), 'Copy Session ID');
  eq(hintsFor(copyButton).length, 0, 'old Chinese label no longer matches English locale');
  copyButton.children[1].textContent = 'Copy Session ID';
  copyButton2.children[1].textContent = 'Copy Session ID';
  h.triggerObservers([copyButton.children[1]], []);
  h.flushFrames();
  eq(hintsFor(copyButton).length, 1, 'English-labeled item decorated');
  eq(hintsFor(copyButton2).length, 1);
  eq(hintsFor(copyButton)[0].textContent, 'Ctrl+Shift+C');

  // restore Chinese labels
  localeMap['menu.sessionId'] = '复制 Session ID';
  copyButton.children[1].textContent = '复制 Session ID';
  copyButton2.children[1].textContent = '复制 Session ID';
  h.emitLocale();
  h.triggerObservers([copyButton.children[1]], []);
  h.flushFrames();
  eq(hintsFor(copyButton).length, 1);
  eq(hintsFor(copyButton2).length, 1);
  eq(cmd.label(), '复制 Session ID');

  // plugin dictionary fallback when the workspace locale has no key
  const savedLabel = localeMap['menu.sessionId'];
  delete localeMap['menu.sessionId'];
  doc.documentElement.lang = 'en-US';
  h.navigator.language = 'en-US';
  h.emitLocale();
  h.flushFrames();
  eq(cmd.label(), 'Copy Session ID', 'fallback plugin dictionary used for en label');
  copyButton.children[1].textContent = 'Copy Session ID';
  copyButton2.children[1].textContent = 'Copy Session ID';
  h.triggerObservers([copyButton.children[1]], []);
  h.flushFrames();
  eq(hintsFor(copyButton).length, 1, 'fallback label still decorates matching item');
  eq(hintsFor(copyButton2).length, 1);

  localeMap['menu.sessionId'] = savedLabel;
  doc.documentElement.lang = 'zh-CN';
  h.navigator.language = 'zh-CN';
  copyButton.children[1].textContent = '复制 Session ID';
  copyButton2.children[1].textContent = '复制 Session ID';
  h.emitLocale();
  h.triggerObservers([copyButton.children[1]], []);
  h.flushFrames();
  eq(hintsFor(copyButton).length, 1);
  eq(cmd.label(), '复制 Session ID');

  // feature observer ignores changes that are only our own hint nodes
  h.flushFrames();
  eq(h.frames.length, 0);
  const hintObserver = h.observers[1];
  ok(hintObserver && !hintObserver.disconnected);
  const ownHint = hintsFor(copyButton)[0];
  hintObserver.callback([{ type: 'childList', target: doc.body, addedNodes: [ownHint], removedNodes: [] }]);
  eq(h.frames.length, 0, 'own hint mutation does not schedule decoration');
  hintObserver.callback([{ type: 'childList', target: doc.body, addedNodes: [renameButton], removedNodes: [] }]);
  eq(h.frames.length, 1, 'foreign mutation schedules decoration');
  h.flushFrames();
  eq(h.frames.length, 0);

  // session (sidebar row menu) target is decorated just like the header target;
  // any other context-menu kind removes the hints.
  activeStore.set({ kind: 'session', value: { sessionId: 's1', displayTitle: 'sidebar' } });
  h.flushFrames();
  eq(hintsFor(copyButton).length, 1, 'session row menu target is decorated');
  eq(copyButton.getAttribute('aria-keyshortcuts'), 'Control+Shift+C');
  activeStore.set({ kind: 'workspace', value: { workspaceId: 'w-1' } });
  h.flushFrames();
  eq(hintsFor(copyButton).length, 0, 'non-session target is not decorated');
  eq(hintsFor(copyButton2).length, 0);
  eq(copyButton.getAttribute('aria-keyshortcuts'), null);
  eq(copyButton.getAttribute(BOUND_ATTR), null);

  // header target active again
  activeStore.set(h.headerTarget('hdr-9'));
  h.flushFrames();
  eq(hintsFor(copyButton).length, 1);
  eq(copyButton.getAttribute('aria-keyshortcuts'), 'Control+Shift+C');

  // mismatched label added later stays untouched
  const extraRename = makeMenuItem(doc, '重命名');
  menu.append(extraRename);
  h.triggerObservers([extraRename], []);
  h.flushFrames();
  eq(hintsFor(extraRename).length, 0);
  eq(extraRename.getAttribute('aria-keyshortcuts'), null);

  // removing a matching row clears its hint even while detached
  menu.removeChild(copyButton2);
  h.triggerObservers([], [copyButton2]);
  h.flushFrames();
  eq(hintsFor(copyButton2).length, 0, 'detached matching row is cleaned');
  eq(copyButton2.getAttribute('aria-keyshortcuts'), null);
  eq(copyButton2.getAttribute(BOUND_ATTR), null);
  eq(hintsFor(copyButton).length, 1);

  // ---- cleanup: pending frame canceled, subscriptions/offs/observer gone --
  catalogStore.set([makeCatalogEntry()]);
  eq(h.frames.length, 1, 'pending decoration frame before dispose');
  h.disposePlugin();
  eq(h.frames.length, 0, 'pending frame canceled by dispose');
  eq(h.instance, undefined, 'window instance removed');
  ok(h.observers.every((observer) => observer.disconnected), 'all DOM observers disconnected');
  eq(h.activeStore.subscribers.size, 0, 'contextMenus.active subscription removed');
  eq(h.catalogStore.subscribers.size, 0, 'shortcuts.catalog subscription removed');
  eq(h.localeSubs.size, 0, 'locale subscription removed');
  eq(commands.length, 0, 'shortcut command unregistered');
  eq(h.unregistered, [SHORTCUT_ID]);
  for (const button of [copyButton, renameButton, copyButton2, extraRename]) {
    eq(hintsFor(button).length, 0, 'cleanup removes hints');
    eq(button.getAttribute('aria-keyshortcuts'), null, 'cleanup removes our aria');
    eq(button.getAttribute(BOUND_ATTR), null);
  }
  eq(h.observers[0].target, null);
  eq(doc.head.children.length, 0, 'style element removed');
  eq(doc.body.querySelector('.dsh-st-toasts') === null, true, 'toast host removed');
  ok((h.listeners.get('keydown') ? h.listeners.get('keydown').size : 0) === 0, 'history keydown listener removed');
  ok((h.listeners.get('storage') ? h.listeners.get('storage').size : 0) === 0, 'storage listener removed');
  const effectEntries = h.effects;
  ok(effectEntries.some((entry) => entry.label.endsWith(': sidebar tree') && entry.disposed), 'plugin effect disposed');
  ok(effectEntries.some((entry) => entry.label.endsWith(': copy session id shortcut') && entry.disposed), 'command effect disposed');

  // no reactive work after dispose
  activeStore.set(h.headerTarget('hdr-9'));
  catalogStore.set([]);
  h.emitLocale();
  eq(h.frames.length, 0, 'no decoration scheduled after dispose');
}

// ------------------------------------------- registration failure is contained
{
  const h = createHarness({ registerThrows: true, catalogEntries: [] });
  const { doc } = h;
  eq(h.commands.length, 0);
  includes(h.warnText(), 'copy session ID shortcut registration failed');
  includes(h.warnText(), 'duplicate shortcut id');
  ok(h.instance, 'tree still instantiates when shortcut registration fails');
  eq(h.observers.length, 2, 'feature observer still installed after contained failure');
  ok(doc.head.children.some((el) => el.id === 'dsh-session-tree-style'), 'tree style still injected');

  const { menu } = makeMenu(doc, ['复制 Session ID']);
  const button = menu.children[0];
  doc.body.append(menu);
  h.activeStore.set(h.headerTarget('hdr-1'));
  h.flushFrames();
  eq(hintsFor(button).length, 0, 'registration conflict does not decorate with another command');
  eq(button.getAttribute('aria-keyshortcuts'), null);

  h.disposePlugin();
  eq(h.instance, undefined);
  ok(h.observers.every((observer) => observer.disconnected));
  eq(h.unregistered.length, 0);
  ok(!h.effects.some((entry) => entry.label.endsWith(': copy session id shortcut')), 'no command effect was left by failed registration');
}

// --------------------------------------------- older DSH without shortcuts API
{
  const h = createHarness({ provideShortcuts: false });
  eq(h.commands.length, 0);
  ok(h.instance, 'tree works without the shortcuts service');
  eq(h.observers.length, 1, 'no hint observer without a shortcut service');
  ok(docHasStyle(h.doc), 'tree style present without shortcuts');
  ok(!h.warnText().includes('shortcut'), 'optional shortcuts inject does not warn when absent');
  const { menu } = makeMenu(h.doc, ['复制 Session ID']);
  const button = menu.children[0];
  h.doc.body.append(menu);
  h.activeStore.set(h.headerTarget('hdr-1'));
  h.flushFrames();
  eq(hintsFor(button).length, 0, 'no shortcut hint without the service');
  h.disposePlugin();
  eq(h.instance, undefined);
  ok(h.observers.every((observer) => observer.disconnected));
}

// --------------------------------------------- Host single-writer command layer
function toastText(h) {
  const host = h.doc.body.querySelector('.dsh-st-toasts');
  if (!host) return '';
  return Array.from(host.children || []).map((el) => el.textContent || '').join('\n');
}

async function hostTests() {
  const initial = {
    version: 1,
    revision: 5,
    workspaces: {
      ws1: {
        groups: [
          { id: 'gA', name: 'A组', parentId: null, order: 0, collapsed: true },
          { id: 'gB', name: 'B组', parentId: null, order: 1, collapsed: false },
        ],
        assignments: { s1: 'gA' },
        sessionOrder: { s1: 0 },
        ungroupedCollapsed: false,
      },
    },
  };
  {
    const h = createHarness({ host: { state: initial } });
    await h.settle();
    const api = h.view.__DSH_SESSION_TREE__;
    ok(h.instance, 'instance with host');
    eq(api.hostMode, true);
    eq(api.hostLoaded, true);
    eq(api.state.revision, 5);
    eq(api.state.workspaces.ws1.assignments, { s1: 'gA' });
    eq(h.intervals.size, 1, 'host polling timer installed');
    eq(Array.from(h.intervals.values())[0].ms, 2500);
    eq(h.host.calls.filter((c) => c.method === 'load').length, 1);
    eq(h.localStorage.getItem('dsh-session-tree.host-migrated.v1'), '1');

    // UI mutation is a Host command; local state only adopts the committed answer.
    const moved = await api.moveSession('ws1', 's2', 'gA');
    eq(moved, true);
    eq(h.host.state.revision, 6);
    eq(h.host.state.workspaces.ws1.assignments.s2, 'gA');
    eq(h.host.state.workspaces.ws1.sessionOrder.s2, 1);
    eq(h.host.state.workspaces.ws1.groups.find((g) => g.id === 'gA').collapsed, false, 'UI assign expands target group');
    eq(api.state.revision, 6);
    eq(api.state.workspaces.ws1.assignments.s2, 'gA');
    eq(api.canUndo(), true);
    eq(api.canRedo(), false);
    eq(h.host.calls.filter((c) => c.method === 'command').pop().payload.expectedRevision, 5);
    eq(h.host.calls.filter((c) => c.method === 'save').length, 0, 'client never sends whole-state save');

    // Undo / redo replay inverse commands through the Host.
    eq(await api.undo(), true);
    eq(h.host.state.revision, 7);
    eq(h.host.state.workspaces.ws1.assignments.s2, undefined);
    eq(api.state.workspaces.ws1.assignments.s2, undefined);
    eq(api.canUndo(), false);
    eq(api.canRedo(), true);
    eq(h.host.calls.filter((c) => c.method === 'command').pop().payload.command, 'state.restore');

    eq(await api.redo(), true);
    eq(h.host.state.revision, 8);
    eq(h.host.state.workspaces.ws1.assignments.s2, 'gA');
    eq(api.state.workspaces.ws1.assignments.s2, 'gA');
    eq(api.canUndo(), true);
    eq(api.canRedo(), false);

    // UI createGroup goes through group.create; rename txn stays open like the editor.
    const created = await api.createGroup('ws1', null, { silent: true, assignSessionId: 's4' });
    ok(created && created.id, 'created group returned');
    eq(h.host.state.revision, 9);
    ok(h.host.state.workspaces.ws1.groups.some((g) => g.id === created.id && g.name === '新分组'));
    eq(h.host.state.workspaces.ws1.assignments.s4, created.id);
    eq(api.state.workspaces.ws1.groups.some((g) => g.id === created.id), true);
    eq(h.host.calls.filter((c) => c.method === 'command').pop().payload.command, 'group.create');

    // An external writer (Agent / other window) advances the Host revision; the
    // visible page notices it on poll, adopts it and drops its stale undo stack.
    const external = applyCommand(h.host.state, { command: 'session.move', workspaceId: 'ws1', sessionId: 's3', groupId: 'gB' }, { sessionIds: h.host.sessionIds });
    h.host.state = external.state;
    h.host.changed = true;
    await api.refreshFromHost();
    await h.settle();
    eq(api.state.revision, 10);
    eq(api.state.workspaces.ws1.assignments.s3, 'gB');
    eq(api.canUndo(), false, 'external update clears undo history');
    eq(api.canRedo(), false);
    includes(toastText(h), '其他窗口或 Agent', 'external change toast mentions external update');

    // Stale-revision challenge: a command based on an old revision is rejected,
    // the client re-loads the newer tree instead of overwriting it.
    const external2 = applyCommand(h.host.state, { command: 'session.move', workspaceId: 'ws1', sessionId: 's5', groupId: 'gB' }, { sessionIds: h.host.sessionIds });
    h.host.state = external2.state;
    const staleResult = await api.moveSession('ws1', 's2', 'gB');
    eq(staleResult, false);
    eq(api.state.revision, 11);
    eq(api.state.workspaces.ws1.assignments.s5, 'gB', 'newer external change survives');
    eq(h.host.state.workspaces.ws1.assignments.s2, 'gA', 'stale command was not applied');
    eq(api.canUndo(), false);
    includes(toastText(h), '其他窗口或 Agent', 'stale revision toast mentions external update');

    // Host offline: sidebar becomes read-only, no local write or optimistic edit.
    const before = JSON.stringify(api.state.workspaces);
    const callsBefore = h.host.calls.length;
    h.host.offline = true;
    const offlineMove = await api.moveSession('ws1', 's4', 'gA');
    eq(offlineMove, false);
    eq(api.hostMode, false);
    eq(JSON.stringify(api.state.workspaces), before, 'offline write leaves local mirror untouched');
    eq(h.host.state.workspaces.ws1.assignments.s4, created.id, 'offline move leaves host assignment unchanged');
    eq(h.host.calls.length, callsBefore, 'offline RPC never reaches host');
    includes(toastText(h), '只读', 'offline toast explains read-only state');
    h.disposePlugin();
    eq(api.hostMode, false);
  }
  {
    // Legacy localStorage tree is migrated once with an explicit state.import,
    // after which the remote Host state is authoritative.
    const localState = {
      version: 1,
      revision: 12,
      workspaces: {
        ws1: {
          groups: [{ id: 'gL', name: '本地组', parentId: null, order: 0, collapsed: false }],
          assignments: { s1: 'gL' },
          sessionOrder: { s1: 0 },
          ungroupedCollapsed: false,
        },
      },
    };
    const emptyHost = { version: 1, revision: 0, workspaces: {} };
    const h = createHarness({ host: { state: emptyHost }, localState });
    await h.settle();
    const api = h.view.__DSH_SESSION_TREE__;
    eq(api.hostMode, true);
    const imports = h.host.calls.filter((c) => c.method === 'command' && c.payload.command === 'state.import');
    eq(imports.length, 1, 'legacy state migrated once');
    eq(imports[0].payload.args.mode, 'replace');
    eq(h.host.state.revision, 1);
    eq(h.host.state.workspaces.ws1.groups[0].name, '本地组');
    eq(api.state.workspaces.ws1.assignments.s1, 'gL');
    eq(h.localStorage.getItem('dsh-session-tree.host-migrated.v1'), '1');
    h.disposePlugin();
  }
  {
    // Without Host or with failing loads the UI stays read-only, never writes.
    const h = createHarness({ localState: initial });
    await h.settle();
    const api = h.view.__DSH_SESSION_TREE__;
    eq(api.hostMode, false);
    eq(h.intervals.size, 0);
    const r = await api.moveSession('ws1', 's1', 'gA');
    eq(r, false);
    eq(api.hostMode, false);
    includes(toastText(h), '只读');
    h.disposePlugin();
  }
}

async function lifecycleUiTests() {
  const initial = {
    version: 1,
    revision: 7,
    workspaces: {
      ws1: {
        groups: [{ id: 'gA', name: 'A组', parentId: null, order: 0, collapsed: false }],
        assignments: { s1: 'gA', s2: 'gA' },
        sessionOrder: { s1: 0, s2: 1 },
        ungroupedCollapsed: false,
      },
    },
  };
  const renameCalls = [];
  const archiveCalls = [];
  const unarchiveCalls = [];
  const createCalls = [];
  const openCalls = [];
  const archived = new Set();
  const sessionsCreate = async ({ workspaceId }) => { createCalls.push(workspaceId); return 's-new'; };
  const sessionsState = {
    byId: {
      s1: { id: 's1', title: '标题1' },
      s2: { id: 's2', title: '标题2' },
      s3: { id: 's3', title: '标题3' },
    },
  };
  const workspaces = {
    list: {
      getSnapshot: () => ({
        items: [{ workspaceId: 'ws1', path: 'D:/ability', sessionIds: ['s1', 's2', 's3'] }],
        archivedSessionIds: archived,
      }),
    },
  };
  const uiWorkspace = {
    requestSessionRename(sessionId, title) {
      renameCalls.push([sessionId, title]);
    },
    async archiveSession(sessionId) {
      archiveCalls.push(sessionId);
      archived.add(sessionId);
    },
    async unarchiveSession(sessionId) {
      unarchiveCalls.push(sessionId);
      archived.delete(sessionId);
    },
    openSession(sessionId) { openCalls.push(sessionId); },
  };
  const lifecycleCalls = [];
  let renameValid = true;
  let archiveActive = [{ sessionId: 's1', title: '标题1' }];
  let archiveTargets = ['s1', 's2'];
  let unarchiveTargets = ['s1'];
  const lifecycle = async (method, payload) => {
    lifecycleCalls.push({ method, payload: cloneState(payload) });
    if (method === 'group.batchRename') {
      if (!renameValid) {
        return {
          valid: false,
          applied: false,
          plannedChanges: 0,
          changes: 0,
          total: 2,
          skipped: 0,
          errors: 1,
          rows: [{ sessionId: 's1', oldTitle: '标题1', newTitle: null, status: 'error', error: { code: 'title_empty', message: '标题为空' } }],
        };
      }
      const prefix = payload.prefix || '';
      const suffix = payload.suffix || '';
      const start = Number(payload.start === undefined ? 1 : payload.start);
      const digits = Number(payload.digits === undefined ? 2 : payload.digits);
      const title = (index, oldTitle) => (payload.mode === 'sequence' ? prefix + String(start + index).padStart(digits, '0') : prefix + oldTitle + suffix);
      const rows = [
        { sessionId: 's1', oldTitle: '标题1', newTitle: title(0, '标题1'), status: 'rename' },
        { sessionId: 's2', oldTitle: '标题2', newTitle: title(1, '标题2'), status: 'rename' },
      ];
      const base = { valid: true, changes: 2, total: 2, skipped: 0, errors: 0, rows };
      if (payload.apply !== true) return { ...base, applied: false, plannedChanges: 2 };
      return {
        ...base,
        applied: true,
        plannedChanges: 2,
        changed: true,
        renamed: rows.map((row) => ({ sessionId: row.sessionId, oldTitle: row.oldTitle, newTitle: row.newTitle })),
        failures: [],
      };
    }
    if (method === 'group.batchArchive') {
      const base = { valid: true, targets: archiveTargets, active: archiveActive, group: { id: 'gA', name: 'A组' } };
      if (payload.apply !== true) return { ...base, applied: false, plannedChanges: archiveTargets.length };
      return { ...base, applied: true, changed: true, done: archiveTargets.slice(), failed: [] };
    }
    if (method === 'group.batchUnarchive') {
      const base = { valid: true, targets: unarchiveTargets, group: { id: 'gA', name: 'A组' } };
      if (payload.apply !== true) return { ...base, applied: false, plannedChanges: unarchiveTargets.length };
      return { ...base, applied: true, changed: true, done: unarchiveTargets.slice(), failed: [] };
    }
    throw new Error('unexpected lifecycle ' + method);
  };

  const h = createHarness({
    host: { state: initial, sessionIds: ['s1', 's2', 's3', 's-new'] },
    lifecycle,
    sessions: sessionsState.byId,
    sessionsCreate,
    workspaces,
    uiWorkspace,
  });
  await h.settle();
  const workspaceProvider = h.providers.find((provider) => provider.id.endsWith('.workspace'));
  const groupProvider = h.providers.find((provider) => provider.id.endsWith('.group'));
  const sessionProvider = h.providers.find((provider) => provider.id.endsWith('.session'));
  ok(workspaceProvider, 'workspace context menu provider installed');
  ok(groupProvider, 'group context menu provider installed');
  ok(sessionProvider, 'session context menu provider installed');

  // Single-session menu items: rename opens the native rename flow.
  let sessionItems = sessionProvider.resolve({ sessionId: 's1' });
  const renameItem = sessionItems.find((item) => item.id === 'rename-session');
  ok(renameItem, 'session menu has rename item');
  eq(renameItem.label, '重命名会话…');
  renameItem.run();
  eq(renameCalls, [['s1', '标题1']], 'rename item invokes native rename with the current title');
  let archiveItem = sessionItems.find((item) => item.id === 'archive-session-toggle');
  ok(archiveItem, 'session menu has archive toggle');
  eq(archiveItem.label, '归档会话');
  archiveItem.run();
  await h.settle();
  eq(archiveCalls, ['s1'], 'archive item calls native archiveSession');
  eq(Array.from(archived), ['s1']);
  sessionItems = sessionProvider.resolve({ sessionId: 's1' });
  archiveItem = sessionItems.find((item) => item.id === 'archive-session-toggle');
  eq(archiveItem.label, '取消归档', 'archived session menu offers unarchive');
  archiveItem.run();
  await h.settle();
  eq(unarchiveCalls, ['s1'], 'unarchive item calls native unarchiveSession');
  ok(!archived.has('s1'));

  // Group menu entries.
  const groupItems = groupProvider.resolve({ workspaceId: 'ws1', groupId: 'gA' });
  const ids = groupItems.map((item) => item.id);
  ok(ids.includes('batch-rename'), 'group menu has batch rename');
  ok(ids.includes('batch-archive'), 'group menu has batch archive');
  ok(ids.includes('batch-unarchive'), 'group menu has batch unarchive');
  eq(groupItems.find((item) => item.id === 'batch-rename').disabled, false);

  // New session: workspace menu creates immediately; group menu creates and assigns into the group.
  const workspaceItems = workspaceProvider.resolve({ workspaceId: 'ws1', displayTitle: '工作区' });
  const workspaceNew = workspaceItems.find((item) => item.id === 'new-session');
  ok(workspaceNew, 'workspace menu has new session');
  await workspaceNew.run();
  await h.settle();
  eq(createCalls, ['ws1'], 'workspace new session calls sessions.create');
  eq(openCalls, ['s-new'], 'workspace new session opens created session');
  const groupNew = groupItems.find((item) => item.id === 'new-session');
  ok(groupNew, 'group menu has new session in group');
  await groupNew.run();
  await h.settle();
  eq(createCalls, ['ws1', 'ws1'], 'group new session calls sessions.create');
  eq(openCalls, ['s-new', 's-new'], 'group new session opens created session');
  eq(h.host.state.workspaces.ws1.assignments['s-new'], 'gA', 'group new session assigns into group');

  // Batch rename dialog: affix preview, sequence preview, apply.
  groupItems.find((item) => item.id === 'batch-rename').run();
  await h.settle();
  let backdrop = h.doc.body.querySelector('.dsh-st-backdrop');
  ok(backdrop, 'batch rename dialog opens');
  let dialog = backdrop.querySelector('.dsh-st-dialog');
  includes(dialog.textContent, '批量重命名组内会话');
  includes(dialog.textContent, 'A组');
  let fields = dialog.querySelectorAll('.dsh-st-dialog-field');
  eq(fields.length, 4, 'prefix, suffix, start, digits fields');
  fields[0].value = 'X';
  fields[0].dispatchEvent({ type: 'input', target: fields[0] });
  let debounce = Array.from(h.timers.values()).filter((timer) => timer.ms === 220).pop();
  ok(debounce, 'input schedules debounce preview');
  debounce.fn();
  await h.settle();
  let renameCallsSeen = lifecycleCalls.filter((call) => call.method === 'group.batchRename');
  eq(renameCallsSeen.length, 1);
  eq(renameCallsSeen[0].payload, {
    workspace: 'ws1', group: 'gA', mode: 'affix', prefix: 'X', suffix: '', recursive: true, includeArchived: false, apply: false,
  });
  let previewStatus = dialog.querySelector('.dsh-st-dialog-message');
  includes(previewStatus.textContent, '将改名 2 条');
  let previewItems = dialog.querySelectorAll('.dsh-st-preview-item');
  eq(previewItems.length, 2, 'preview lists two rows');
  eq(previewItems[0].textContent, '标题1 → X标题1');
  let applyBtn = dialog.querySelector('.dsh-st-btn-primary');
  eq(applyBtn.disabled, false, 'valid preview enables apply');

  const modeButtons = dialog.querySelectorAll('.dsh-st-mode');
  eq(modeButtons.length, 2);
  eq(modeButtons[1].dataset.mode, 'sequence');
  modeButtons[1].click();
  fields[0].value = 'S';
  fields[2].value = '5';
  fields[3].value = '3';
  fields[0].dispatchEvent({ type: 'input', target: fields[0] });
  debounce = Array.from(h.timers.values()).filter((timer) => timer.ms === 220).pop();
  ok(debounce, 'sequence input schedules debounce preview');
  debounce.fn();
  await h.settle();
  renameCallsSeen = lifecycleCalls.filter((call) => call.method === 'group.batchRename');
  eq(renameCallsSeen.length, 2);
  eq(renameCallsSeen[1].payload, {
    workspace: 'ws1', group: 'gA', mode: 'sequence', prefix: 'S', start: 5, digits: 3, recursive: true, includeArchived: false, apply: false,
  });
  previewItems = dialog.querySelectorAll('.dsh-st-preview-item');
  eq(previewItems[0].textContent, '标题1 → S005');
  eq(previewItems[1].textContent, '标题2 → S006');
  applyBtn.click();
  await h.settle();
  renameCallsSeen = lifecycleCalls.filter((call) => call.method === 'group.batchRename');
  eq(renameCallsSeen.length, 3);
  eq(renameCallsSeen[2].payload, {
    workspace: 'ws1', group: 'gA', mode: 'sequence', prefix: 'S', start: 5, digits: 3, recursive: true, includeArchived: false, apply: true,
  });
  eq(h.doc.body.querySelector('.dsh-st-backdrop'), null, 'dialog closes after apply');
  includes(toastText(h), '已重命名 2 个会话');

  // Invalid preview disables apply and lists the offending row.
  renameValid = false;
  groupProvider.resolve({ workspaceId: 'ws1', groupId: 'gA' }).find((item) => item.id === 'batch-rename').run();
  await h.settle();
  backdrop = h.doc.body.querySelector('.dsh-st-backdrop');
  ok(backdrop, 'invalid preview dialog stays open');
  dialog = backdrop.querySelector('.dsh-st-dialog');
  fields = dialog.querySelectorAll('.dsh-st-dialog-field');
  fields[0].value = 'X';
  fields[0].dispatchEvent({ type: 'input', target: fields[0] });
  debounce = Array.from(h.timers.values()).filter((timer) => timer.ms === 220).pop();
  debounce.fn();
  await h.settle();
  previewStatus = dialog.querySelector('.dsh-st-dialog-message');
  includes(previewStatus.textContent, '有 1 条标题无效');
  eq(dialog.querySelector('.dsh-st-btn-primary').disabled, true, 'invalid preview keeps apply disabled');
  ok(dialog.querySelectorAll('.dsh-st-preview-item').some((li) => li.textContent.includes('标题为空')), 'invalid row error shown');
  dialog.querySelector('.dsh-st-btn').click();
  await h.settle();
  eq(h.doc.body.querySelector('.dsh-st-backdrop'), null, 'cancel closes batch rename dialog');
  renameValid = true;

  // Batch archive previews first, then confirms (active sessions get a stop-activity warning).
  archiveActive = [{ sessionId: 's1', title: '标题1' }];
  groupProvider.resolve({ workspaceId: 'ws1', groupId: 'gA' }).find((item) => item.id === 'batch-archive').run();
  await h.settle();
  let archivePreview = lifecycleCalls.filter((call) => call.method === 'group.batchArchive' && call.payload.apply === false);
  eq(archivePreview.length, 1);
  eq(archivePreview[0].payload, { workspace: 'ws1', group: 'gA', recursive: true, apply: false });
  backdrop = h.doc.body.querySelector('.dsh-st-backdrop');
  ok(backdrop, 'archive confirmation dialog opens');
  includes(backdrop.textContent, '归档运行中的会话');
  includes(backdrop.textContent, '标题1');
  backdrop.querySelector('.dsh-st-btn-danger').click();
  await h.settle();
  let archiveApply = lifecycleCalls.filter((call) => call.method === 'group.batchArchive' && call.payload.apply === true);
  eq(archiveApply.length, 1);
  eq(archiveApply[0].payload, { workspace: 'ws1', group: 'gA', recursive: true, apply: true, stopActivity: true });
  includes(toastText(h), '已归档 2 个会话');

  // Batch unarchive: no active warning, confirm, then apply without stopActivity.
  groupProvider.resolve({ workspaceId: 'ws1', groupId: 'gA' }).find((item) => item.id === 'batch-unarchive').run();
  await h.settle();
  backdrop = h.doc.body.querySelector('.dsh-st-backdrop');
  ok(backdrop, 'unarchive confirmation dialog opens');
  includes(backdrop.textContent, '取消归档组内会话');
  backdrop.querySelector('.dsh-st-btn-primary').click();
  await h.settle();
  const unarchiveApply = lifecycleCalls.filter((call) => call.method === 'group.batchUnarchive' && call.payload.apply === true);
  eq(unarchiveApply.length, 1);
  eq(unarchiveApply[0].payload, { workspace: 'ws1', group: 'gA', recursive: true, apply: true });
  includes(toastText(h), '已取消归档 1 个会话');

  // Nothing to archive / unarchive: no confirmation dialog.
  archiveTargets = [];
  groupProvider.resolve({ workspaceId: 'ws1', groupId: 'gA' }).find((item) => item.id === 'batch-archive').run();
  await h.settle();
  eq(h.doc.body.querySelector('.dsh-st-backdrop'), null, 'empty archive preview opens no dialog');
  includes(toastText(h), '组内没有可归档的会话');
  unarchiveTargets = [];
  groupProvider.resolve({ workspaceId: 'ws1', groupId: 'gA' }).find((item) => item.id === 'batch-unarchive').run();
  await h.settle();
  eq(h.doc.body.querySelector('.dsh-st-backdrop'), null, 'empty unarchive preview opens no dialog');
  includes(toastText(h), '组内没有已归档的会话');

  h.disposePlugin();
  eq(h.instance, undefined);
}

async function runHostTests() {
  await hostTests();
  await lifecycleUiTests();
  console.log('HOST_CHECKS ' + checks);
}

function docHasStyle(doc) {
  return doc.head.children.some((el) => el.id === 'dsh-session-tree-style');
}

await runHostTests();
console.log('PASS session_tree_selftest (' + checks + ' checks)');
