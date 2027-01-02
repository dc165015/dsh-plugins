/**
 * Client half of dsh-session-queue-badge.
 *
 * Reads the Session list inbox projection for each sidebar row and shows how
 * many messages are waiting in the next-turn queue. No Host route, polling, or
 * Session binding: the list summary projection is live-updated by the global
 * Session Control stream.
 */
window.__ModuleLoader__.load({
  id: 'dsh-session-queue-badge',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const NS = 'session-queue-badge';

    const DICT = {
      zh: {
        queuedOne: '排队等待 1 条消息',
        queuedMany: '排队等待 {n} 条消息',
        batchHint: '· 下一轮合并处理',
        quoteAction: '引用整条消息',
        filterRunning: '只看正在运行',
        filterUnread: '只看有未读消息',
        markAllRead: '全部已读',
        filterEmpty: '没有符合筛选条件的会话',
        markAllReadFailed: '全部已读失败：{n} 个会话未标记',
        markAllReadUnavailable: '未读状态尚未同步，无法全部已读',
      },
      en: {
        queuedOne: '1 message waiting in queue',
        queuedMany: '{n} messages waiting in queue',
        batchHint: '· merged next turn',
        quoteAction: 'Quote entire message',
        filterRunning: 'Only running sessions',
        filterUnread: 'Only sessions with unread messages',
        markAllRead: 'Mark all as read',
        filterEmpty: 'No sessions match the current filters',
        markAllReadFailed: 'Mark all as read failed for {n} session(s)',
        markAllReadUnavailable: 'Unread status is not synchronized yet; try again shortly',
      },
    };

    const CSS = `
.sqb-badge{display:inline-flex;flex:none;align-items:center;justify-content:center;box-sizing:border-box;min-width:18px;height:18px;padding:0 5px;border-radius:999px;corner-shape:round;font-size:11px;font-weight:600;line-height:16px;font-variant-numeric:tabular-nums;white-space:nowrap;color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 70%,var(--dsw-alias-label-primary));background:var(--dsw-alias-state-business-tertiary);}
.sqb-hover{display:flex;align-items:center;gap:6px;min-width:0;color:var(--dsw-alias-hovercard-label-secondary);font-size:12px;line-height:16px;}
.sqb-hover-dot{flex:none;width:6px;height:6px;border-radius:50%;corner-shape:round;background:currentColor;}
.sqb-hover-hint{font-size:11px;white-space:nowrap;color:var(--dsw-alias-hovercard-label-secondary);}
.sqb-action{display:inline-flex;flex:none;align-items:center;justify-content:center;width:calc(28px + var(--dsh-content-font-delta, 0px));height:calc(28px + var(--dsh-content-font-delta, 0px));padding:6px;border:none;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;}
.sqb-action svg{flex:none;width:calc(16px + var(--dsh-content-font-delta, 0px));height:calc(16px + var(--dsh-content-font-delta, 0px));}
@media (hover:hover){.sqb-action:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);}}
.sqb-action:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px;}
.sqb-action[data-quote-state="done"]{color:var(--dsw-alias-state-business-primary);}
`;

    const CSS_EXTRA = [
      '.sqb-menu-item{display:flex;align-items:center;gap:8px;width:100%;min-height:32px;box-sizing:border-box;padding:0 12px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;text-align:left;cursor:pointer;}',
      '@media (hover:hover){.sqb-menu-item:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);}}',
      '.sqb-menu-item:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px;}',
      '.sqb-menu-item:disabled{color:var(--dsw-alias-label-tertiary);opacity:.55;cursor:default;}',
      '.sqb-menu-check{display:inline-flex;flex:none;align-items:center;justify-content:center;width:16px;color:var(--dsw-alias-state-business-primary);font-size:12px;line-height:1;}',
      '.sqb-menu-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.sqb-menu-separator{height:1px;margin:4px 0;background:color-mix(in srgb,var(--dsw-alias-label-tertiary) 22%,transparent);}',
      '.sqb-filter-empty{padding:18px 12px;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;text-align:center;}',
      '[data-sqb-filter-hidden="true"],[data-sqb-filter-empty="true"]{display:none !important;}',
      'button[data-sqb-filter-active="true"]{position:relative !important;}',
      'button[data-sqb-filter-active="true"]::after{content:"";position:absolute;top:4px;right:4px;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-business-primary);pointer-events:none;}',
      '.sqb-alert{position:fixed;z-index:2147483647;left:50%;bottom:24px;transform:translateX(-50%);max-width:min(420px,calc(100vw - 32px));box-sizing:border-box;padding:8px 12px;border-radius:var(--dsw-radius-sm);border:1px solid color-mix(in srgb,var(--dsw-alias-state-business-primary) 45%,transparent);background:var(--dsw-alias-bg-primary);color:var(--dsw-alias-label-primary);box-shadow:0 4px 16px color-mix(in srgb,var(--dsw-alias-label-primary) 18%,transparent);font-size:12px;line-height:18px;}',
    ].join('\n');

    /** Count Host-confirmed messages waiting for a later turn. */
    function queuedCount(inbox) {
      if (inbox === null || typeof inbox !== 'object') return 0;
      const rows = inbox['next-turn'];
      return Array.isArray(rows) ? rows.length : 0;
    }

    /** Keep the visible number compact while exact counts stay in labels. */
    function formatCount(count) {
      return count > 99 ? '99+' : String(count);
    }

    function queuedLabel(t, count) {
      return count === 1 ? t('queuedOne') : t('queuedMany', { n: count });
    }

    function countFromState(state, sessionId) {
      const summary = state && state.byId ? state.byId[sessionId] : undefined;
      const values = summary && summary.projectionValues;
      return queuedCount(values ? values.inbox : undefined);
    }

    /** Text from durable user content blocks. */
    function userContentText(content) {
      if (!Array.isArray(content)) return '';
      const parts = [];
      for (const block of content) {
        if (block && (block.type === 'text' || block.kind === 'text') && typeof block.text === 'string') {
          parts.push(block.text);
        }
      }
      return parts.join('\n').trim();
    }

    /** Visible prose from assistant blocks, matching the built-in copy action. */
    function assistantBlocksText(blocks) {
      if (!Array.isArray(blocks)) return '';
      const parts = [];
      for (const block of blocks) {
        if (block && (block.kind === 'text' || block.type === 'text') && typeof block.text === 'string') {
          parts.push(block.text);
        }
      }
      return parts.join('').trim();
    }

    /** Resolve the full visible text of one durable message from the Chat snapshot. */
    function messageText(snapshot, messageId) {
      if (!snapshot || !snapshot.nodes || typeof snapshot.nodes.values !== 'function' || typeof messageId !== 'string') return '';
      for (const node of snapshot.nodes.values()) {
        const data = node && node.data;
        if (!data) continue;
        if ((node.kind === 'user' || node.kind === 'steering') && data.messageId === messageId) {
          return userContentText(data.content);
        }
        if (node.kind === 'assistant-step' && data.finalNode && data.finalNode.messageId === messageId) {
          const text = assistantBlocksText(data.blocks) || assistantBlocksText(data.finalNode.blocks);
          if (text) return text;
        }
        if (node.kind === 'turn-tail' && data.closing && data.closing.finalNode && data.closing.finalNode.messageId === messageId) {
          const text = assistantBlocksText(data.closing.blocks) || assistantBlocksText(data.closing.finalNode.blocks);
          if (text) return text;
        }
        if (data.messageId === messageId) {
          if (Array.isArray(data.content)) return userContentText(data.content);
          if (Array.isArray(data.blocks)) return assistantBlocksText(data.blocks);
        }
      }
      return '';
    }

    function QuoteGlyph() {
      return h('svg', {
        viewBox: '0 0 16 16',
        fill: 'none',
        'aria-hidden': 'true',
        focusable: 'false',
      }, h('path', {
        d: 'M2.2 11.2V8.6C2.2 5.7 3.84 3.6 6.6 2.4l.55 1.3C5.2 4.5 4.3 5.6 4.2 7h2v4.2H2.2Zm7 0V8.6c0-2.9 1.64-5 4.4-6.2l.55 1.3C12.2 4.5 11.3 5.6 11.2 7h2v4.2H9.2Z',
        fill: 'currentColor',
      }));
    }

    /** Per-message action that quotes the whole durable message into the composer. */
    function MessageQuoteAction(props) {
      const text = props.useChat((snapshot) => messageText(snapshot, props.messageId));
      if (!text) return null;
      const label = props.t('quoteAction');
      return h('button', {
        type: 'button',
        className: 'sqb-action',
        'aria-label': label,
        title: label,
        'data-message-quote': '',
        onClick(event) {
          if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
          const input = props.inputActions;
          const ok = Boolean(input && typeof input.insertQuote === 'function' && input.insertQuote(text));
          if (event && event.currentTarget && event.currentTarget.dataset) {
            event.currentTarget.dataset.quoteState = ok ? 'done' : 'blocked';
          }
        },
      }, h(QuoteGlyph));
    }

    /** Row-trailing badge after the time label (sidebar.session.row.trailing). */
    function QueueBadge(props) {
      const count = props.useSessions((state) => countFromState(state, props.sessionId));
      if (!(count > 0)) return null;
      const label = queuedLabel(props.t, count);
      return h('span', {
        className: 'sqb-badge',
        role: 'img',
        'aria-label': label,
        title: label,
        'data-session-queue-badge': String(count),
      }, formatCount(count));
    }

    /** Hover-card line that keeps the count visible while the row icons hide. */
    function QueueHover(props) {
      const count = props.useSessions((state) => countFromState(state, props.sessionId));
      if (!(count > 0)) return null;
      return h(React.Fragment, null,
        h('div', {
          className: 'sqb-hover',
          'data-session-queue-hover': String(count),
        },
          h('span', { className: 'sqb-hover-dot', 'aria-hidden': 'true' }),
          h('span', null, queuedLabel(props.t, count)),
          h('span', { className: 'sqb-hover-hint' }, props.t('batchHint')),
        ),
      );
    }

    const VIEW_OPTIONS_LABELS = new Set([
      '视图选项', 'View options', '表示オプション', 'Ver opciones',
      'Afficher les options', 'Optionen anzeigen', 'Параметры просмотра', 'Ver opções',
    ]);
    const FILTER_SECTION_LABELS = [
      '筛选会话', 'Filter sessions', 'セッションを絞り込む', 'Filtrar sesiones',
      'Filtrer les sessions', 'Sitzungen filtern', 'Фильтровать сессии', 'Filtrar sessões',
    ];

    function statusLanguage(ctx) {
      try {
        const active = ctx && ctx.locale && typeof ctx.locale.getLocale === 'function'
          ? ctx.locale.getLocale().active
          : undefined;
        if (active) return String(active).toLowerCase().startsWith('zh') ? 'zh' : 'en';
      } catch (error) {}
      const lang = typeof document !== 'undefined' && document.documentElement
        ? document.documentElement.lang
        : '';
      return String(lang || '').toLowerCase().startsWith('zh') ? 'zh' : 'en';
    }

    function domText(ctx, key, vars) {
      const dict = DICT[statusLanguage(ctx)] || DICT.en;
      const template = dict[key] || DICT.en[key] || key;
      return String(template).replace(/\{(\w+)\}/g, function (match, name) {
        return vars && name in vars ? String(vars[name]) : match;
      });
    }

    function toggleStatusFilter(state, key) {
      const next = {
        running: Boolean(state && state.running),
        unread: Boolean(state && state.unread),
      };
      if (key === 'running' || key === 'unread') next[key] = !next[key];
      return next;
    }

    function deriveRunningIds(sessions, statuses) {
      const ids = new Set();
      const byId = sessions && sessions.byId ? sessions.byId : {};
      const baseRunning = function (id) {
        const status = statuses && typeof statuses.get === 'function' ? statuses.get(id) : undefined;
        if (status && typeof status.running === 'boolean') return status.running;
        return Boolean(byId[id] && byId[id].running === true);
      };
      for (const id of Object.keys(byId)) {
        if (baseRunning(id)) ids.add(id);
      }
      if (statuses && typeof statuses.forEach === 'function') {
        statuses.forEach(function (_status, id) {
          if (baseRunning(id)) ids.add(id);
        });
      }
      const projections = sessions && sessions.projectionsBySession ? sessions.projectionsBySession : {};
      for (const parentId of Object.keys(projections)) {
        const projection = projections[parentId];
        const catalog = projection && projection.values && projection.values.subagentCatalog;
        if (Array.isArray(catalog) && catalog.some(function (child) {
          return Boolean(child && baseRunning(child.id));
        })) {
          ids.add(parentId);
        }
      }
      return ids;
    }

    function collectUnreadIds(statuses) {
      const ids = [];
      if (statuses && typeof statuses.forEach === 'function') {
        statuses.forEach(function (status, id) {
          if (status && status.completionUnread === true) ids.push(id);
        });
      }
      return ids;
    }

    function matchesFilter(sessionId, state, statuses, runningIds) {
      if (!state || !state.running && !state.unread) return true;
      if (state.running && !(runningIds && runningIds.has(sessionId))) return false;
      if (state.unread) {
        const status = statuses && typeof statuses.get === 'function' ? statuses.get(sessionId) : undefined;
        if (!status || status.completionUnread !== true) return false;
      }
      return true;
    }

    function installSidebarFilters(ctx) {
      if (typeof document === 'undefined' || !document
        || typeof document.addEventListener !== 'function'
        || typeof document.querySelectorAll !== 'function') {
        return function () {};
      }
      const uiSession = (ctx && ctx.uiSession)
        || (ctx && typeof ctx.get === 'function' ? ctx.get('uiSession') : undefined);
      const sessionStatus = uiSession && uiSession.sessionStatus;
      if (!sessionStatus || typeof sessionStatus.getSnapshot !== 'function') return function () {};
      const sessions = (ctx && ctx.sessions)
        || (ctx && typeof ctx.get === 'function' ? ctx.get('sessions') : undefined);
      const sessionsList = sessions && sessions.list;
      const filterState = { running: false, unread: false };
      const autoExpanded = new Set();
      let anchor = null;
      let activeMenu = null;
      let emptyNode = null;
      let alertNode = null;
      let alertTimer = 0;
      let frame = 0;
      let disposed = false;

      function currentStatuses() {
        try {
          const snapshot = sessionStatus.getSnapshot();
          return snapshot && typeof snapshot.get === 'function' ? snapshot : new Map();
        } catch (error) {
          return new Map();
        }
      }

      function currentSessions() {
        try {
          return sessionsList && typeof sessionsList.getSnapshot === 'function'
            ? sessionsList.getSnapshot()
            : null;
        } catch (error) {
          return null;
        }
      }

      function unreadIds() {
        return collectUnreadIds(currentStatuses());
      }

      function markAllAvailable() {
        const ready = sessionStatus.readingReady;
        if (ready && typeof ready.getSnapshot === 'function') {
          try {
            if (ready.getSnapshot() === false) return false;
          } catch (error) {}
        }
        return unreadIds().length > 0;
      }

      function setAnchorActive() {
        if (!anchor) return;
        const active = filterState.running || filterState.unread;
        const current = typeof anchor.getAttribute === 'function'
          ? anchor.getAttribute('data-sqb-filter-active')
          : null;
        if (active) {
          if (current !== 'true') anchor.setAttribute('data-sqb-filter-active', 'true');
        } else if (current !== null) {
          anchor.removeAttribute('data-sqb-filter-active');
        }
      }

      function makeMenuButton(key, label, checkable, checked, disabled, handler) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'sqb-menu-item';
        button.setAttribute('role', checkable ? 'menuitemcheckbox' : 'menuitem');
        button.setAttribute('data-sqb-menu-filter', key);
        if (checkable) {
          button.setAttribute('aria-checked', checked ? 'true' : 'false');
          const check = document.createElement('span');
          check.className = 'sqb-menu-check';
          check.setAttribute('aria-hidden', 'true');
          check.textContent = checked ? '✓' : '';
          button.appendChild(check);
        }
        const text = document.createElement('span');
        text.className = 'sqb-menu-label';
        text.textContent = label;
        button.appendChild(text);
        button.disabled = disabled;
        if (disabled) button.setAttribute('aria-disabled', 'true');
        button.addEventListener('mousedown', function (event) {
          if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
        });
        button.addEventListener('click', function (event) {
          if (event && typeof event.preventDefault === 'function') event.preventDefault();
          if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
          handler(event);
        });
        return button;
      }

      function closeMenu() {
        if (anchor && typeof anchor.click === 'function') {
          anchor.click();
          return;
        }
        try {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        } catch (error) {}
      }

      function showAlert(text) {
        if (!document.body) return;
        if (alertNode && alertNode.parentNode) alertNode.parentNode.removeChild(alertNode);
        if (alertTimer) {
          clearTimeout(alertTimer);
          alertTimer = 0;
        }
        const node = document.createElement('div');
        node.className = 'sqb-alert';
        node.setAttribute('role', 'alert');
        node.setAttribute('data-sqb-alert', '');
        node.textContent = text;
        document.body.appendChild(node);
        alertNode = node;
        alertTimer = setTimeout(function () {
          if (alertNode === node && node.parentNode) node.parentNode.removeChild(node);
          if (alertNode === node) alertNode = null;
          alertTimer = 0;
        }, 5000);
      }

      function updateMenu(menu) {
        for (const key of ['running', 'unread']) {
          const button = menu.querySelector('[data-sqb-menu-filter="' + key + '"]');
          if (!button) continue;
          const checked = filterState[key];
          button.setAttribute('aria-checked', checked ? 'true' : 'false');
          const check = button.querySelector ? button.querySelector('.sqb-menu-check') : null;
          if (check) check.textContent = checked ? '✓' : '';
        }
        const all = menu.querySelector('[data-sqb-menu-allread="true"]');
        if (all) {
          const disabled = !markAllAvailable();
          if (all.disabled !== disabled) all.disabled = disabled;
          all.setAttribute('aria-disabled', disabled ? 'true' : 'false');
        }
      }

      async function markAllRead() {
        const ids = unreadIds();
        if (!ids.length) {
          if (activeMenu) updateMenu(activeMenu);
          return;
        }
        const ready = sessionStatus.readingReady;
        if (ready && typeof ready.getSnapshot === 'function') {
          try {
            if (ready.getSnapshot() === false) {
              showAlert(domText(ctx, 'markAllReadUnavailable'));
              closeMenu();
              return;
            }
          } catch (error) {}
        }
        closeMenu();
        let failed = 0;
        for (const id of ids) {
          try {
            if (typeof sessionStatus.mark !== 'function') throw new Error('sessionStatus.mark unavailable');
            await sessionStatus.mark(id, false);
          } catch (error) {
            failed += 1;
          }
        }
        if (failed > 0) showAlert(domText(ctx, 'markAllReadFailed', { n: failed }));
        schedule();
      }

      function ensureMenu(menu) {
        activeMenu = menu;
        let running = menu.querySelector('[data-sqb-menu-filter="running"]');
        let unread = menu.querySelector('[data-sqb-menu-filter="unread"]');
        let all = menu.querySelector('[data-sqb-menu-allread="true"]');
        if (!running) {
          running = makeMenuButton('running', domText(ctx, 'filterRunning'), true, filterState.running, false, function () {
            filterState.running = !filterState.running;
            closeMenu();
            schedule();
          });
          menu.appendChild(running);
        }
        if (!unread) {
          unread = makeMenuButton('unread', domText(ctx, 'filterUnread'), true, filterState.unread, false, function () {
            filterState.unread = !filterState.unread;
            closeMenu();
            schedule();
          });
          menu.appendChild(unread);
        }
        if (!all) {
          const separator = document.createElement('div');
          separator.className = 'sqb-menu-separator';
          separator.setAttribute('role', 'separator');
          separator.setAttribute('data-sqb-menu-separator', 'true');
          menu.appendChild(separator);
          all = makeMenuButton('allread', domText(ctx, 'markAllRead'), false, false, false, function () {
            void markAllRead();
          });
          all.setAttribute('data-sqb-menu-allread', 'true');
          menu.appendChild(all);
        }
        updateMenu(menu);
      }

      function findMenu() {
        let menus = [];
        try {
          menus = Array.prototype.slice.call(document.querySelectorAll('[role="menu"]'));
        } catch (error) {
          return null;
        }
        for (let index = menus.length - 1; index >= 0; index -= 1) {
          const menu = menus[index];
          const text = (menu && menu.textContent) || '';
          for (const label of FILTER_SECTION_LABELS) {
            if (text.indexOf(label) !== -1) return menu;
          }
        }
        return null;
      }

      function updateEmptyNotice(root, show) {
        if (show) {
          if (!emptyNode) {
            emptyNode = document.createElement('div');
            emptyNode.className = 'sqb-filter-empty';
            emptyNode.setAttribute('role', 'status');
            emptyNode.textContent = domText(ctx, 'filterEmpty');
          }
          if (emptyNode && emptyNode.parentNode !== root) {
            root.appendChild(emptyNode);
          }
        } else if (emptyNode && emptyNode.parentNode === root) {
          if (emptyNode.parentNode) emptyNode.parentNode.removeChild(emptyNode);
          emptyNode = null;
        }
      }

      const savedDisplays = new WeakMap();

      function hideWithAttribute(element, attribute) {
        if (!element || typeof element.setAttribute !== 'function') return;
        if (element.getAttribute(attribute) === 'true') return;
        const style = element.style;
        if (style && typeof style.setProperty === 'function' && !savedDisplays.has(element)) {
          savedDisplays.set(element, {
            value: typeof style.getPropertyValue === 'function' ? style.getPropertyValue('display') : '',
            priority: typeof style.getPropertyPriority === 'function' ? style.getPropertyPriority('display') : '',
          });
          style.setProperty('display', 'none', 'important');
        }
        element.setAttribute(attribute, 'true');
      }

      function showWithAttribute(element, attribute) {
        if (!element) return;
        if (typeof element.removeAttribute === 'function' && element.getAttribute(attribute) !== null) {
          element.removeAttribute(attribute);
        }
        const style = element.style;
        if (style && typeof style.removeProperty === 'function') {
          const saved = savedDisplays.get(element);
          if (saved && saved.value) style.setProperty('display', saved.value, saved.priority || '');
          else style.removeProperty('display');
        }
        savedDisplays.delete(element);
      }

      function queryAll(selector) {
        try {
          return Array.prototype.slice.call(document.querySelectorAll(selector));
        } catch (error) {
          return [];
        }
      }

      function syncRows() {
        const statuses = currentStatuses();
        const runningIds = deriveRunningIds(currentSessions(), statuses);
        const active = filterState.running || filterState.unread;
        // Process every sidebar list area and also tolerate a list that moved outside
        // the official data-sidebar-list-area container; hiding must never depend on
        // which of several mounted list areas happens to come first in the document.
        const rows = queryAll('[data-row-key^="session:"]');
        for (const row of rows) {
          const key = (typeof row.getAttribute === 'function' && row.getAttribute('data-row-key')) || '';
          const id = key.slice('session:'.length);
          if (matchesFilter(id, filterState, statuses, runningIds)) {
            showWithAttribute(row, 'data-sqb-filter-hidden');
          } else {
            hideWithAttribute(row, 'data-sqb-filter-hidden');
          }
        }
        const headers = queryAll('[data-row-key^="workspace:"]');
        for (const header of headers) {
          const section = header.parentElement;
          if (!section || typeof section.querySelectorAll !== 'function') continue;
          const inner = Array.prototype.slice.call(section.querySelectorAll('[data-row-key^="session:"]'));
          let sectionVisible = false;
          for (const row of inner) {
            if (row.getAttribute('data-sqb-filter-hidden') !== 'true') {
              sectionVisible = true;
              break;
            }
          }
          if (active && !sectionVisible) {
            hideWithAttribute(section, 'data-sqb-filter-empty');
          } else {
            showWithAttribute(section, 'data-sqb-filter-empty');
          }
        }
        if (active) {
          const overflow = queryAll('[data-row-key^="overflow:"]');
          for (const button of overflow) {
            const key = ((typeof button.getAttribute === 'function' && button.getAttribute('data-row-key')) || '')
              .slice('overflow:'.length);
            if (button.getAttribute('aria-expanded') === 'false') {
              autoExpanded.add(key);
              try {
                if (typeof button.click === 'function') button.click();
              } catch (error) {}
            }
          }
        } else if (autoExpanded.size > 0) {
          const keys = Array.from(autoExpanded);
          autoExpanded.clear();
          for (const key of keys) {
            const button = document.querySelector('[data-row-key="overflow:' + key + '"]');
            if (button && button.getAttribute('aria-expanded') === 'true'
              && typeof button.click === 'function') {
              try { button.click(); } catch (error) {}
            }
          }
        }
        const roots = queryAll('[data-sidebar-list-area]');
        for (const root of roots) {
          const rootRows = Array.prototype.slice.call(root.querySelectorAll('[data-row-key^="session:"]'));
          if (!rootRows.length) continue;
          let rootVisible = 0;
          for (const row of rootRows) {
            if (row.getAttribute('data-sqb-filter-hidden') !== 'true') {
              rootVisible += 1;
              break;
            }
          }
          updateEmptyNotice(root, active && rootVisible === 0);
        }
        setAnchorActive();
      }

      function isRelevantMutation(node) {
        try {
          if (!node) return false;
          const element = node.nodeType === 1 ? node : node.parentElement;
          if (!element) return false;
          if (typeof element.closest === 'function') {
            if (element.closest('[data-sidebar-list-area]')) return true;
            if (element.closest('[role="menu"]')) return true;
          }
          if (typeof element.getAttribute === 'function'
            && (element.getAttribute('role') === 'menu'
              || element.getAttribute('data-sidebar-list-area') !== null)) return true;
          if (typeof element.querySelector === 'function'
            && element.querySelector('[data-sidebar-list-area],[role="menu"]')) return true;
        } catch (error) {}
        return false;
      }

      function refresh() {
        if (disposed) return;
        const menu = findMenu();
        if (menu) ensureMenu(menu);
        else activeMenu = null;
        syncRows();
      }

      function schedule() {
        if (disposed || frame) return;
        const raf = typeof requestAnimationFrame === 'function'
          ? requestAnimationFrame
          : function (fn) { return setTimeout(fn, 0); };
        frame = raf(function () {
          frame = 0;
          refresh();
        });
      }

      function onDocumentClick(event) {
        const target = event && event.target;
        const button = target && typeof target.closest === 'function' ? target.closest('button') : null;
        if (!button) return;
        const label = typeof button.getAttribute === 'function' ? button.getAttribute('aria-label') : '';
        if (label && VIEW_OPTIONS_LABELS.has(label)) {
          anchor = button;
          schedule();
        }
      }

      document.addEventListener('click', onDocumentClick, true);
      const offs = [];
      if (typeof sessionStatus.subscribe === 'function') {
        offs.push(sessionStatus.subscribe(function () { schedule(); }));
      }
      if (sessionStatus.readingReady && typeof sessionStatus.readingReady.subscribe === 'function') {
        offs.push(sessionStatus.readingReady.subscribe(function () { schedule(); }));
      }
      if (sessionsList && typeof sessionsList.subscribe === 'function') {
        offs.push(sessionsList.subscribe(function () { schedule(); }));
      }
      if (ctx && ctx.locale && typeof ctx.locale.subscribe === 'function') {
        offs.push(ctx.locale.subscribe(function () { schedule(); }));
      }
      let observer = null;
      if (typeof MutationObserver === 'function' && document.body) {
        observer = new MutationObserver(function (mutations) {
          for (const mutation of mutations || []) {
            if (isRelevantMutation(mutation.target)) {
              schedule();
              return;
            }
            const nodes = mutation.addedNodes || [];
            for (let index = 0; index < nodes.length; index += 1) {
              if (isRelevantMutation(nodes[index])) {
                schedule();
                return;
              }
            }
          }
        });
        observer.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['data-row-key', 'role', 'aria-expanded'],
        });
      }
      schedule();

      return function dispose() {
        disposed = true;
        if (frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
        document.removeEventListener('click', onDocumentClick, true);
        for (const off of offs) {
          try { if (typeof off === 'function') off(); } catch (error) {}
        }
        if (observer) {
          try { observer.disconnect(); } catch (error) {}
        }
        if (alertTimer) clearTimeout(alertTimer);
        if (alertNode && alertNode.parentNode) alertNode.parentNode.removeChild(alertNode);
        if (emptyNode && emptyNode.parentNode) emptyNode.parentNode.removeChild(emptyNode);
        if (activeMenu) {
          try {
            const injected = Array.prototype.slice.call(
              activeMenu.querySelectorAll('[data-sqb-menu-filter],[data-sqb-menu-separator],[data-sqb-menu-allread]'),
            );
            for (const element of injected) {
              if (element.parentNode) element.parentNode.removeChild(element);
            }
          } catch (error) {}
          activeMenu = null;
        }
        if (autoExpanded.size > 0) {
          const keys = Array.from(autoExpanded);
          autoExpanded.clear();
          try {
            for (const key of keys) {
              const button = document.querySelector('[data-row-key="overflow:' + key + '"]');
              if (button && button.getAttribute('aria-expanded') === 'true'
                && typeof button.click === 'function') {
                button.click();
              }
            }
          } catch (error) {}
        }
        if (anchor && anchor.getAttribute('data-sqb-filter-active') !== null) {
          anchor.removeAttribute('data-sqb-filter-active');
        }
        try {
          const marked = queryAll('[data-sqb-filter-hidden],[data-sqb-filter-empty]');
          for (const element of marked) {
            if (element.getAttribute('data-sqb-filter-hidden') !== null) {
              showWithAttribute(element, 'data-sqb-filter-hidden');
            }
            if (element.getAttribute('data-sqb-filter-empty') !== null) {
              showWithAttribute(element, 'data-sqb-filter-empty');
            }
          }
        } catch (error) {}
      };
    }

    function installStyles() {
      const style = document.createElement('style');
      style.id = 'session-queue-badge-styles';
      style.textContent = CSS + '\n' + CSS_EXTRA;
      document.head.appendChild(style);
      return () => {
        if (typeof style.remove === 'function') style.remove();
        else if (style.parentNode) style.parentNode.removeChild(style);
      };
    }

    return {
      inject: ['slots', 'locale', 'uiSession', 'uiSession:sessionStatus', 'sessions'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICT), 'session-queue-badge: locale');
        ctx.effect(() => installStyles(), 'session-queue-badge: styles');
        ctx.slots.inject('sidebar.session.row.trailing', () => ctx.slots.register({
          name: 'sidebar.session.row.trailing',
          id: 'queue-badge',
          order: 20,
          locale: NS,
        }, QueueBadge));
        ctx.slots.inject('sidebar.session.row.hover', () => ctx.slots.register({
          name: 'sidebar.session.row.hover',
          id: 'queue-badge',
          order: 30,
          locale: NS,
        }, QueueHover));
        ctx.slots.inject('conversation.chat.user-actions', () => ctx.slots.register({
          name: 'conversation.chat.user-actions',
          id: 'message-quote',
          order: 5,
          locale: NS,
        }, MessageQuoteAction));
        ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
          name: 'conversation.chat.assistant-actions',
          id: 'message-quote',
          order: 5,
          locale: NS,
        }, MessageQuoteAction));
        ctx.effect(() => installSidebarFilters(ctx), 'session-queue-badge: sidebar filters');
      },
      __test: {
        VIEW_OPTIONS_LABELS,
        FILTER_SECTION_LABELS,
        toggleStatusFilter,
        deriveRunningIds,
        collectUnreadIds,
        matchesFilter,
        installSidebarFilters,
      },
    };
  },
});
