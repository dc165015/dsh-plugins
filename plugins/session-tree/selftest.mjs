import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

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
  addEventListener() {}
  removeEventListener() {}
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
  const logs = { info: [], warn: [], error: [], log: [] };
  const consoleMock = {
    info(...args) { logs.info.push(args); },
    warn(...args) { logs.warn.push(args); },
    error(...args) { logs.error.push(args); },
    log(...args) { logs.log.push(args); },
  };
  const storage = new Map();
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

  const listeners = new Map();
  let captured = null;
  const windowObj = {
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
  const sessions = { list: { getSnapshot: () => sessionsState } };

  const services = { contextMenus: menus, locale, sessions };
  if (provideShortcuts) services.shortcuts = shortcuts;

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

  return {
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

  activeStore.set({ kind: 'session', value: { sessionId: 's2', displayTitle: 'other' } });
  h.flushFrames();
  eq(cmd.resolve({ region: 'editable', modal: null, target: null }), 'pass', 'non-header menu active still respects editable');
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

  // non-sessionHeader active target removes header hints (sidebar menu stays undecorated)
  activeStore.set({ kind: 'session', value: { sessionId: 's1', displayTitle: 'sidebar' } });
  h.flushFrames();
  eq(hintsFor(copyButton).length, 0, 'sidebar-style target is not decorated');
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

function docHasStyle(doc) {
  return doc.head.children.some((el) => el.id === 'dsh-session-tree-style');
}

console.log('PASS session_tree_selftest (' + checks + ' checks)');
