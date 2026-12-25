/**
 * Client half of dsh-ui-session-groups: UI-only session grouping for DSH.
 * Groups never change session headers, history, or subagent ownership.
 */
window.__ModuleLoader__.load({
  id: 'dsh-ui-session-groups',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const NS = 'session-groups';
    const PANEL_ID = 'session-groups';
    const EVT_PICK = 'dsh-session-groups:pick';
    const DICT = {
      zh: {
        'panel.title': '任务组',
        'page.title': '任务组',
        'page.subtitle': '把分散的会话归到组长名下，仅作列表分组；不会把它们变成 subagent。',
        'page.empty': '还没有任务组。在任意会话的 ··· 菜单里点「并入其它会话…」。',
        'page.ungrouped': '未分组会话',
        'page.noUngrouped': '所有会话都已归组。',
        'page.loading': '加载中…',
        'page.refresh': '刷新',
        'group.members': '{n} 个组员',
        'group.collapse': '折叠',
        'group.expand': '展开',
        'group.leader': '组长',
        'group.addMember': '添加成员…',
        'group.rename': '重命名',
        'group.dissolve': '解散',
        'group.removeMember': '移出',
        'group.open': '打开',
        'group.dissolveConfirm': '解散任务组「{name}」？组员会话不会被删除。',
        'group.renamePrompt': '新的任务组名称',
        'group.memberRunning': '运行中',
        'group.memberIdle': '空闲',
        'action.assign': '并入其它会话…',
        'badge.group': '组',
        'badge.title': '任务组：{name}',
        'picker.assignTitle': '并入其它会话',
        'picker.addTitle': '添加组员到「{name}」',
        'picker.source': '要归组的会话',
        'picker.target': '选择组长会话（目标）',
        'picker.member': '选择要加入的会话',
        'picker.search': '搜索会话标题或 ID…',
        'picker.confirmAssign': '并入',
        'picker.confirmAdd': '添加',
        'picker.cancel': '取消',
        'picker.inGroup': '已在：{name}',
        'picker.empty': '没有匹配的会话',
        'picker.loading': '正在读取会话列表…',
        'picker.sessionsError': '读取会话列表失败：{message}',
        'picker.error': '操作失败：{message}',
        'picker.hint': 'B 会归到 A 的任务组下显示；B 仍是独立会话，不会被强制停止或自动回传结果。',
      },
      en: {
        'panel.title': 'Session groups',
        'page.title': 'Session groups',
        'page.subtitle': 'Group sessions under a leader for a clearer sidebar. This is only a UI grouping, not subagent conversion.',
        'page.empty': 'No groups yet. Use “Merge into another session…” in any session ··· menu.',
        'page.ungrouped': 'Ungrouped sessions',
        'page.noUngrouped': 'Every session is grouped.',
        'page.loading': 'Loading…',
        'page.refresh': 'Refresh',
        'group.members': '{n} member(s)',
        'group.collapse': 'Collapse',
        'group.expand': 'Expand',
        'group.leader': 'Leader',
        'group.addMember': 'Add member…',
        'group.rename': 'Rename',
        'group.dissolve': 'Dissolve',
        'group.removeMember': 'Remove',
        'group.open': 'Open',
        'group.dissolveConfirm': 'Dissolve group “{name}”? Member sessions are not deleted.',
        'group.renamePrompt': 'New group name',
        'group.memberRunning': 'Running',
        'group.memberIdle': 'Idle',
        'action.assign': 'Merge into another session…',
        'badge.group': 'G',
        'badge.title': 'Group: {name}',
        'picker.assignTitle': 'Merge into another session',
        'picker.addTitle': 'Add member to “{name}”',
        'picker.source': 'Session to group',
        'picker.target': 'Choose leader session (target)',
        'picker.member': 'Choose session to add',
        'picker.search': 'Search session title or ID…',
        'picker.confirmAssign': 'Merge',
        'picker.confirmAdd': 'Add',
        'picker.cancel': 'Cancel',
        'picker.inGroup': 'In: {name}',
        'picker.empty': 'No matching sessions',
        'picker.loading': 'Loading sessions…',
        'picker.sessionsError': 'Could not load sessions: {message}',
        'picker.error': 'Failed: {message}',
        'picker.hint': 'B is grouped under A in the UI; B stays an independent session (no forced stop or auto result return).',
      },
    };
    const CSS = [
      '.sg-page{box-sizing:border-box;display:flex;flex-direction:column;gap:16px;width:min(920px,100%);margin:0 auto;padding:28px 24px 40px;color:var(--dsw-alias-label-primary);font-size:14px;line-height:1.5;}',
      '.sg-head{display:flex;align-items:flex-start;gap:12px;}',
      '.sg-title{flex:1;min-width:0;}',
      '.sg-title h1{margin:0 0 4px;font-size:20px;font-weight:650;}',
      '.sg-title p{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);}',
      '.sg-refresh{flex:none;height:30px;padding:0 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer;}',
      '.sg-refresh:hover{background:var(--dsw-alias-interactive-bg-hover);}',
      '.sg-empty{padding:24px;border:1px dashed var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg,12px);color:var(--dsw-alias-label-secondary);font-size:13px;}',
      '.sg-card{display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg,12px);background:var(--dsw-alias-bg-layer-2);overflow:hidden;}',
      '.sg-card-head{display:flex;align-items:center;flex-wrap:wrap;gap:8px;padding:12px 14px;background:var(--dsw-alias-bg-layer-2);}',
      '.sg-fold{flex:none;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;font-size:12px;}',
      '.sg-fold:hover{background:var(--dsw-alias-interactive-bg-hover);}',
      '.sg-group-name{font-size:15px;font-weight:600;min-width:0;overflow-wrap:anywhere;}',
      '.sg-count{font-size:12px;color:var(--dsw-alias-label-tertiary);}',
      '.sg-leader{font-size:12px;color:var(--dsw-alias-label-secondary);min-width:0;}',
      '.sg-head-actions{display:flex;align-items:center;gap:6px;margin-left:auto;flex-wrap:wrap;}',
      '.sg-small-btn{display:inline-flex;align-items:center;justify-content:center;height:26px;padding:0 9px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer;}',
      '.sg-small-btn:hover{background:var(--dsw-alias-interactive-bg-hover);}',
      '.sg-small-btn.sg-danger{color:var(--dsw-alias-state-error-primary);}',
      '.sg-members{display:flex;flex-direction:column;border-top:1px solid var(--dsw-alias-border-l2);}',
      '.sg-leader-row,.sg-member-row{display:flex;align-items:center;gap:10px;padding:9px 14px;min-width:0;}',
      '.sg-leader-row{background:var(--dsw-alias-bg-base);font-weight:500;}',
      '.sg-member-row{padding-left:34px;border-top:1px solid var(--dsw-alias-border-l2);}',
      '.sg-role{flex:none;display:inline-flex;align-items:center;height:18px;padding:0 6px;border-radius:999px;font-size:11px;font-weight:600;color:var(--dsw-alias-state-business-primary);background:var(--dsw-alias-state-business-tertiary);}',
      '.sg-row-text{display:flex;flex-direction:column;min-width:0;gap:2px;flex:1;}',
      '.sg-row-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.sg-row-id{font-size:11px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.sg-row-actions{display:flex;gap:6px;flex:none;}',
      '.sg-dot{flex:none;width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-label-tertiary);}',
      '.sg-dot[data-running]{background:var(--dsw-alias-state-business-primary);}',
      '.sg-section-title{margin:6px 0 0;font-size:12px;font-weight:600;color:var(--dsw-alias-label-tertiary);}',
      '.sg-ungrouped{display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg,12px);overflow:hidden;background:var(--dsw-alias-bg-layer-2);}',
      '.sg-ungrouped-row{display:flex;align-items:center;gap:10px;padding:8px 12px;min-width:0;}',
      '.sg-ungrouped-row+.sg-ungrouped-row{border-top:1px solid var(--dsw-alias-border-l2);}',
      '.sg-error{font-size:12px;color:var(--dsw-alias-state-error-primary);padding:0 2px;}',
      '.sg-row-badge{flex:none;display:inline-flex;align-items:center;justify-content:center;height:16px;min-width:16px;padding:0 4px;border-radius:999px;font-size:10px;font-weight:600;color:var(--dsw-alias-state-business-primary);background:var(--dsw-alias-state-business-tertiary);}',
      '.sg-menu-item{width:100%;display:flex;align-items:center;padding:6px 10px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;text-align:left;cursor:pointer;}',
      '.sg-menu-item:hover{background:var(--dsw-alias-interactive-bg-hover);}',
      '.sg-layer{position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;padding:24px;background:color-mix(in srgb,var(--dsw-alias-bg-base) 70%,transparent);}',
      '.sg-dialog{display:flex;flex-direction:column;gap:12px;width:min(560px,100%);max-height:calc(100vh - 48px);overflow:auto;box-sizing:border-box;padding:18px 20px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg,12px);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.5;}',
      '.sg-dialog h2{margin:0;font-size:16px;font-weight:600;}',
      '.sg-field-label{font-size:12px;font-weight:600;color:var(--dsw-alias-label-tertiary);display:block;margin-bottom:4px;}',
      '.sg-source{padding:8px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-base);font-weight:500;}',
      '.sg-input{box-sizing:border-box;width:100%;height:32px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;}',
      '.sg-candidates{display:flex;flex-direction:column;gap:4px;max-height:260px;overflow:auto;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md,8px);padding:4px;background:var(--dsw-alias-bg-base);}',
      '.sg-candidate{display:flex;align-items:center;gap:8px;width:100%;padding:7px 8px;border:1px solid transparent;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;text-align:left;cursor:pointer;}',
      '.sg-candidate:hover{background:var(--dsw-alias-interactive-bg-hover);}',
      '.sg-candidate.is-selected{border-color:var(--dsw-alias-state-business-primary);background:var(--dsw-alias-state-business-tertiary);}',
      '.sg-candidate-text{display:flex;flex-direction:column;min-width:0;flex:1;}',
      '.sg-candidate-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.sg-candidate-id{font-size:11px;color:var(--dsw-alias-label-tertiary);}',
      '.sg-in-group{flex:none;font-size:11px;color:var(--dsw-alias-label-tertiary);max-width:130px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.sg-dialog-foot{display:flex;align-items:center;justify-content:flex-end;gap:8px;}',
      '.sg-primary{height:32px;padding:0 14px;border:1px solid var(--dsw-alias-state-business-primary);border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-state-business-tertiary);color:var(--dsw-alias-state-business-primary);font:inherit;font-size:13px;font-weight:600;cursor:pointer;}',
      '.sg-primary:hover:not(:disabled){background:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-bg-layer-2);}',
      '.sg-primary:disabled{opacity:.5;cursor:default;}',
      '.sg-hint{font-size:12px;color:var(--dsw-alias-label-tertiary);}',
    ].join('\n');

    function installStyles() {
      const style = document.createElement('style');
      style.id = 'session-groups-styles';
      style.textContent = CSS;
      document.head.appendChild(style);
      return () => { if (typeof style.remove === 'function') style.remove(); else if (style.parentNode) style.parentNode.removeChild(style); };
    }

    async function api(path, body) {
      const res = await fetch(path, body === undefined
        ? { cache: 'no-store' }
        : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      let data = null;
      try { data = await res.json(); } catch {}
      if (!res.ok || !data || data.ok !== true) throw new Error((data && (data.message || data.error)) || ('HTTP ' + res.status));
      return data;
    }

    function createClientStore() {
      let state = { groups: [], sessions: [], error: '', sessionsError: '', sessionsLoaded: false };
      const listeners = new Set();
      let timer = null;
      let inflight = null;
      const publish = () => { for (const listener of [...listeners]) listener(); };
      async function refresh(all = true) {
        try {
          const g = await api('/api/session-groups');
          let sessions = state.sessions;
          let sessionsLoaded = state.sessionsLoaded;
          let sessionsError = state.sessionsError;
          if (all) {
            try {
              const s = await api('/api/session-groups/sessions');
              sessions = Array.isArray(s.sessions) ? s.sessions : [];
              sessionsLoaded = true;
              sessionsError = '';
            } catch (sessionError) {
              sessionsError = String((sessionError && sessionError.message) || sessionError);
              sessionsLoaded = true;
            }
          }
          state = { groups: Array.isArray(g.groups) ? g.groups : [], sessions, sessionsLoaded, sessionsError, error: '' };
          publish();
        } catch (groupError) {
          state = { ...state, error: String((groupError && groupError.message) || groupError) };
          publish();
        }
      }
      async function mutate(path, body) {
        const result = await api(path, body);
        await refresh(true);
        return result;
      }
      function subscribe(listener) {
        listeners.add(listener);
        if (timer === null) {
          void refresh(true);
          timer = setInterval(() => { if (listeners.size > 0) void refresh(false); }, 2000);
        }
        return () => { listeners.delete(listener); if (listeners.size === 0 && timer !== null) { clearInterval(timer); timer = null; } };
      }
      function useStore() {
        const [, force] = React.useReducer((n) => n + 1, 0);
        React.useEffect(() => subscribe(force), []);
        return state;
      }
      return { useStore, refresh, mutate, getState: () => state };
    }

    function GroupsPanelIcon(props) {
      const size = props.size || 18;
      return h('svg', { width: size, height: size, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M2.5 5.5A1.5 1.5 0 0 1 4 4h3.2l1.5 1.8H16a1.5 1.5 0 0 1 1.5 1.5v7.2A1.5 1.5 0 0 1 16 16H4a1.5 1.5 0 0 1-1.5-1.5v-9Z', stroke: 'currentColor', strokeWidth: '1.4', strokeLinejoin: 'round' }),
        h('path', { d: 'M6.5 9h7M6.5 12h4.5', stroke: 'currentColor', strokeWidth: '1.4', strokeLinecap: 'round' }));
    }

    function GroupRowBadge(props) {
      const state = props.store.useStore();
      const group = state.groups.find((g) => Array.isArray(g.memberSessionIds) && g.memberSessionIds.includes(props.sessionId));
      if (!group) return null;
      const label = props.t('badge.title', { name: group.name });
      return h('span', { className: 'sg-row-badge', title: label, 'aria-label': label, 'data-session-group': group.id }, props.t('badge.group'));
    }

    function SessionGroupMenuItem(props) {
      const [, setMenuOpen] = props.useMenuOpenState();
      return h('button', {
        type: 'button', role: 'menuitem', className: 'sg-menu-item',
        onClick: () => {
          setMenuOpen(false);
          window.dispatchEvent(new CustomEvent(EVT_PICK, { detail: { mode: 'assign', sessionId: props.sessionId, displayTitle: props.displayTitle } }));
        },
      }, props.t('action.assign'));
    }

    function memberTitle(sessions, id) {
      const found = sessions.find((s) => s.sessionId === id);
      return found && found.title ? found.title : id;
    }

    function GroupsPage(props) {
      const state = props.store.useStore();
      const [localError, setLocalError] = React.useState('');
      const groupIds = new Set(state.groups.flatMap((g) => g.memberSessionIds));
      const ungrouped = state.sessions.filter((s) => !groupIds.has(s.sessionId) && s.origin !== 'subagent' && s.origin !== 'side' && s.blank !== true);
      const run = async (path, body) => {
        setLocalError('');
        try { await props.store.mutate(path, body); } catch (error) { setLocalError(String((error && error.message) || error)); }
      };
      const open = (id) => { try { props.openSession(id); } catch {} };
      const rename = async (group) => {
        const next = window.prompt(props.t('group.renamePrompt'), group.name);
        if (next === null) return;
        await run('/api/session-groups/rename', { groupId: group.id, name: next });
      };
      const dissolve = async (group) => {
        if (!window.confirm(props.t('group.dissolveConfirm', { name: group.name }))) return;
        await run('/api/session-groups/dissolve', { groupId: group.id });
      };
      const toggle = (group) => run('/api/session-groups/collapse', { groupId: group.id, collapsed: !group.collapsed });
      return h('div', { className: 'sg-page', 'data-session-groups-page': '' },
        h('div', { className: 'sg-head' },
          h('div', { className: 'sg-title' },
            h('h1', null, props.t('page.title')),
            h('p', null, props.t('page.subtitle')),
          ),
          h('button', { type: 'button', className: 'sg-refresh', onClick: () => { void props.store.refresh(true); } }, props.t('page.refresh')),
        ),
        localError || state.error ? h('div', { className: 'sg-error', role: 'alert' }, localError || state.error) : null,
        state.groups.length === 0
          ? h('div', { className: 'sg-empty' }, props.t('page.empty'))
          : state.groups.map((group) => h('div', { key: group.id, className: 'sg-card', 'data-group-id': group.id },
              h('div', { className: 'sg-card-head' },
                h('button', { type: 'button', className: 'sg-fold', 'aria-label': group.collapsed ? props.t('group.expand') : props.t('group.collapse'), 'aria-expanded': group.collapsed ? 'false' : 'true', onClick: () => { void toggle(group); } }, group.collapsed ? '▸' : '▾'),
                h('span', { className: 'sg-group-name' }, group.name),
                h('span', { className: 'sg-count' }, props.t('group.members', { n: group.memberSessionIds.length })),
                h('div', { className: 'sg-head-actions' },
                  h('button', { type: 'button', className: 'sg-small-btn', onClick: () => { window.dispatchEvent(new CustomEvent(EVT_PICK, { detail: { mode: 'add-member', leaderSessionId: group.leaderSessionId, groupName: group.name } })); } }, props.t('group.addMember')),
                  h('button', { type: 'button', className: 'sg-small-btn', onClick: () => { void rename(group); } }, props.t('group.rename')),
                  h('button', { type: 'button', className: 'sg-small-btn sg-danger', onClick: () => { void dissolve(group); } }, props.t('group.dissolve')),
                ),
              ),
              group.collapsed ? null : h('div', { className: 'sg-members' },
                h('div', { className: 'sg-leader-row' },
                  h('span', { className: 'sg-role' }, props.t('group.leader')),
                  h('div', { className: 'sg-row-text' },
                    h('span', { className: 'sg-row-title' }, memberTitle(state.sessions, group.leaderSessionId)),
                    h('span', { className: 'sg-row-id' }, group.leaderSessionId),
                  ),
                  h('div', { className: 'sg-row-actions' }, h('button', { type: 'button', className: 'sg-small-btn', onClick: () => open(group.leaderSessionId) }, props.t('group.open'))),
                ),
                group.memberSessionIds.map((id) => {
                  const item = state.sessions.find((s) => s.sessionId === id);
                  return h('div', { key: id, className: 'sg-member-row', 'data-member-id': id },
                    h('span', { className: 'sg-dot', 'data-running': item && item.running ? '' : undefined, title: item && item.running ? props.t('group.memberRunning') : props.t('group.memberIdle') }),
                    h('div', { className: 'sg-row-text' },
                      h('span', { className: 'sg-row-title' }, memberTitle(state.sessions, id)),
                      h('span', { className: 'sg-row-id' }, id),
                    ),
                    h('div', { className: 'sg-row-actions' },
                      h('button', { type: 'button', className: 'sg-small-btn', onClick: () => open(id) }, props.t('group.open')),
                      h('button', { type: 'button', className: 'sg-small-btn sg-danger', onClick: () => { void run('/api/session-groups/remove', { sessionId: id }); } }, props.t('group.removeMember')),
                    ),
                  );
                }),
              ),
            )),
        ungrouped.length > 0 ? h('h2', { className: 'sg-section-title' }, props.t('page.ungrouped')) : null,
        ungrouped.length > 0 ? h('div', { className: 'sg-ungrouped' }, ungrouped.map((s) => h('div', { key: s.sessionId, className: 'sg-ungrouped-row' },
          h('div', { className: 'sg-row-text' },
            h('span', { className: 'sg-row-title' }, s.title || s.sessionId),
            h('span', { className: 'sg-row-id' }, s.sessionId),
          ),
          h('div', { className: 'sg-row-actions' },
            h('button', { type: 'button', className: 'sg-small-btn', onClick: () => { window.dispatchEvent(new CustomEvent(EVT_PICK, { detail: { mode: 'assign', sessionId: s.sessionId, displayTitle: s.title || s.sessionId } })); } }, props.t('action.assign')),
            h('button', { type: 'button', className: 'sg-small-btn', onClick: () => open(s.sessionId) }, props.t('group.open')),
          ),
        ))) : null,
      );
    }

    function GroupsOverlay(props) {
      const state = props.store.useStore();
      const [request, setRequest] = React.useState(null);
      const [selected, setSelected] = React.useState('');
      const [query, setQuery] = React.useState('');
      const [error, setError] = React.useState('');
      const [busy, setBusy] = React.useState(false);
      React.useEffect(() => {
        const onPick = (event) => {
          const detail = event && event.detail;
          if (!detail || !detail.mode) return;
          setRequest(detail); setSelected(''); setQuery(''); setError(''); setBusy(false);
          void props.store.refresh(true);
        };
        window.addEventListener(EVT_PICK, onPick);
        return () => window.removeEventListener(EVT_PICK, onPick);
      }, []);
      if (!request) return null;
      const isAdd = request.mode === 'add-member';
      const sourceId = isAdd ? '' : request.sessionId;
      const leaderId = isAdd ? request.leaderSessionId : '';
      const groupOf = (id) => state.groups.find((g) => g.memberSessionIds.includes(id) || g.leaderSessionId === id);
      const filtered = state.sessions.filter((s) => {
        if (!s || !s.sessionId) return false;
        if (isAdd ? s.sessionId === leaderId : s.sessionId === sourceId) return false;
        if (s.origin === 'subagent' || s.origin === 'side') return false;
        if (!query.trim()) return true;
        const q = query.trim().toLowerCase();
        return (s.title || '').toLowerCase().includes(q) || s.sessionId.toLowerCase().includes(q);
      });
      const close = () => { if (!busy) setRequest(null); };
      const submit = async () => {
        if (busy) return;
        const target = isAdd ? selected : selected;
        if (!target) return;
        setBusy(true); setError('');
        try {
          if (isAdd) await props.store.mutate('/api/session-groups/assign', { sessionId: selected, leaderSessionId: leaderId, name: request.groupName });
          else await props.store.mutate('/api/session-groups/assign', { sessionId: sourceId, leaderSessionId: selected, name: (state.sessions.find((s) => s.sessionId === selected)?.title || selected) + ' 的任务组' });
          setRequest(null);
        } catch (err) { setError(props.t('picker.error', { message: String((err && err.message) || err) })); }
        finally { setBusy(false); }
      };
      const source = state.sessions.find((s) => s.sessionId === sourceId);
      const targetLabel = isAdd ? request.groupName : (state.sessions.find((s) => s.sessionId === selected)?.title || selected);
      const title = isAdd ? props.t('picker.addTitle', { name: request.groupName }) : props.t('picker.assignTitle');
      return h('div', { className: 'sg-layer', onClick: close },
        h('div', { className: 'sg-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, onClick: (event) => event.stopPropagation() },
          h('h2', null, title),
          !isAdd ? h('div', null,
            h('span', { className: 'sg-field-label' }, props.t('picker.source')),
            h('div', { className: 'sg-source', 'data-source-id': sourceId }, source?.title || request.displayTitle || sourceId),
          ) : null,
          h('label', null,
            h('span', { className: 'sg-field-label' }, isAdd ? props.t('picker.member') : props.t('picker.target')),
            h('input', { className: 'sg-input', value: query, placeholder: props.t('picker.search'), onChange: (event) => setQuery(event.target.value), autoFocus: true }),
          ),
          h('div', { className: 'sg-candidates', role: 'listbox' },
            state.sessionsError ? h('div', { className: 'sg-error', role: 'alert' }, props.t('picker.sessionsError', { message: state.sessionsError })) : !state.sessionsLoaded ? h('div', { className: 'sg-hint' }, props.t('picker.loading')) : filtered.length === 0 ? h('div', { className: 'sg-hint' }, props.t('picker.empty')) : filtered.map((s) => {
              const existing = groupOf(s.sessionId);
              return h('button', {
                key: s.sessionId, type: 'button', role: 'option', 'aria-selected': selected === s.sessionId ? 'true' : 'false',
                className: 'sg-candidate' + (selected === s.sessionId ? ' is-selected' : ''),
                onClick: () => { setSelected(s.sessionId); setError(''); },
              }, h('div', { className: 'sg-candidate-text' },
                  h('span', { className: 'sg-candidate-title' }, s.title || s.sessionId),
                  h('span', { className: 'sg-candidate-id' }, s.sessionId),
                ),
                existing ? h('span', { className: 'sg-in-group' }, props.t('picker.inGroup', { name: existing.name })) : null,
              );
            }),
          ),
          h('div', { className: 'sg-hint' }, props.t('picker.hint')),
          error ? h('div', { className: 'sg-error', role: 'alert' }, error) : null,
          h('div', { className: 'sg-dialog-foot' },
            h('button', { type: 'button', className: 'sg-small-btn', onClick: close, disabled: busy }, props.t('picker.cancel')),
            h('button', { type: 'button', className: 'sg-primary', disabled: busy || !selected, onClick: () => { void submit(); } }, isAdd ? props.t('picker.confirmAdd') : props.t('picker.confirmAssign')),
          ),
        ),
      );
    }

    return {
      inject: ['slots', 'locale', 'uiWorkspace'],
      apply(ctx) {
        const t = ctx.locale.bind(NS);
        const store = createClientStore();
        ctx.effect(() => ctx.locale.register(NS, DICT), 'session-groups: locale');
        ctx.effect(() => installStyles(), 'session-groups: styles');
        const injected = () => ({ store, openSession: (id) => { const ui = (ctx && ctx.uiWorkspace) || (ctx && typeof ctx.get === 'function' ? ctx.get('uiWorkspace') : undefined); if (ui && typeof ui.openSession === 'function') ui.openSession(id); } });
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_ID, order: 40, label: () => t('panel.title'), locale: NS,
        }, GroupsPanelIcon));
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: PANEL_ID, locale: NS, inject: injected,
        }, GroupsPage));
        ctx.slots.inject('sidebar.workspaces.session.menu.item', () => ctx.slots.register({
          name: 'sidebar.workspaces.session.menu.item', id: 'session-group-assign', order: 450, locale: NS,
        }, SessionGroupMenuItem));
        ctx.slots.inject('sidebar.session.row.trailing', () => ctx.slots.register({
          name: 'sidebar.session.row.trailing', id: 'session-group-badge', order: 15, locale: NS, inject: injected,
        }, GroupRowBadge));
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay', id: 'session-groups', order: 95, locale: NS, inject: injected,
        }, GroupsOverlay));
      },
    };
  },
});
