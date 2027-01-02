window.__ModuleLoader__.load({
  id: '@dc165015/dsh-custom-plugins-tab',
  factory(require) {
    const React = require('react')
    /*__CUSTOM_CORE__*/
    const NS = 'custom-plugins-tab'
    const h = React.createElement

    const DICT = {
      zh: {
        title: '自定义',
        heading: '自定义插件',
        subtitle: '已安装、包名以 @dc165015/ 开头的插件',
        searchPlaceholder: '搜索包名、标题或描述…',
        searchLabel: '搜索自定义插件',
        refresh: '刷新',
        refreshing: '正在刷新…',
        loading: '正在读取插件清单…',
        loadFailed: '读取插件清单失败',
        retry: '重试',
        empty: '未发现已安装的 @dc165015/ 自定义插件',
        emptySearch: '没有匹配的自定义插件',
        clearSearch: '清空搜索',
        enabled: '已启用',
        disabled: '已停用',
        missing: '缺失',
        errorBadge: '加载异常',
        updateAvailable: '可更新',
        countAll: '已安装',
        countFiltered: '匹配',
        footerHint: '点击条目打开官方插件详情；本页只读，不安装、不启停任何插件。',
      },
      en: {
        title: 'Custom',
        heading: 'Custom plugins',
        subtitle: 'Installed packages in the @dc165015/ scope',
        searchPlaceholder: 'Search package, title, or description…',
        searchLabel: 'Search custom plugins',
        refresh: 'Refresh',
        refreshing: 'Refreshing…',
        loading: 'Reading the plugin inventory…',
        loadFailed: 'Could not read the plugin inventory',
        retry: 'Retry',
        empty: 'No installed @dc165015/ custom plugins were found',
        emptySearch: 'No custom plugins match this search',
        clearSearch: 'Clear search',
        enabled: 'Enabled',
        disabled: 'Disabled',
        missing: 'Missing',
        errorBadge: 'Load error',
        updateAvailable: 'Update available',
        countAll: 'Installed',
        countFiltered: 'Matching',
        footerHint: 'Click an entry to open its official detail page; this tab is read-only.',
      },
    }

    const CSS = [
      '.cpt-root{box-sizing:border-box;width:100%;max-width:1040px;margin:0 auto;padding:24px 24px 32px;color:var(--dsw-alias-label-primary,inherit);font:inherit}',
      '.cpt-header{display:flex;align-items:flex-start;gap:16px;justify-content:space-between;flex-wrap:wrap;margin-bottom:16px}',
      '.cpt-heading{min-width:0}',
      '.cpt-title{margin:0;font-size:20px;line-height:1.3;font-weight:650;letter-spacing:.2px}',
      '.cpt-subtitle{margin:5px 0 0;color:var(--dsw-alias-label-tertiary,#6b7280);font-size:12.5px}',
      '.cpt-count{flex:0 0 auto;padding:4px 10px;border-radius:999px;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.1));color:var(--dsw-alias-label-secondary,#6b7280);font-size:12px;font-variant-numeric:tabular-nums}',
      '.cpt-toolbar{display:flex;align-items:center;gap:10px;margin-bottom:14px;flex-wrap:wrap}',
      '.cpt-search{flex:1 1 280px;display:flex;align-items:center;min-width:180px;height:36px;padding:0 11px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));border-radius:10px;background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.04))}',
      '.cpt-search:focus-within{border-color:var(--dsw-alias-brand-primary,#4c8dff)}',
      '.cpt-search-input{flex:1 1 auto;min-width:0;width:100%;height:100%;border:0;outline:none;background:transparent;color:inherit;font:inherit;font-size:13px}',
      '.cpt-search-input::placeholder{color:var(--dsw-alias-label-tertiary,#6b7280)}',
      '.cpt-button{display:inline-flex;align-items:center;justify-content:center;height:36px;padding:0 14px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));border-radius:10px;background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.04));color:inherit;font:inherit;font-size:12.5px;cursor:pointer}',
      '.cpt-button:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}',
      '.cpt-button:active{background:var(--dsw-alias-interactive-bg-active,rgba(127,127,127,.16))}',
      '.cpt-button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4c8dff);outline-offset:2px}',
      '.cpt-button[disabled]{opacity:.55;cursor:default}',
      '.cpt-list{display:flex;flex-direction:column;gap:8px}',
      '.cpt-row{display:flex;align-items:center;gap:14px;width:100%;padding:13px 15px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.22));border-radius:12px;background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.035));color:inherit;font:inherit;text-align:left;cursor:pointer}',
      '.cpt-row:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));border-color:var(--dsw-alias-border-l3,rgba(127,127,127,.34))}',
      '.cpt-row:active{background:var(--dsw-alias-interactive-bg-active,rgba(127,127,127,.15))}',
      '.cpt-row:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4c8dff);outline-offset:2px}',
      '.cpt-row-main{display:flex;flex-direction:column;gap:4px;min-width:0;flex:1 1 auto}',
      '.cpt-row-title{font-size:14px;font-weight:620;line-height:1.35;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.cpt-row-package{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11.5px;line-height:1.35;color:var(--dsw-alias-label-secondary,#6b7280);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.cpt-row-desc{font-size:12.5px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#6b7280);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
      '.cpt-row-side{display:flex;align-items:center;gap:8px;flex:0 0 auto}',
      '.cpt-badges{display:flex;align-items:center;gap:5px;flex-wrap:wrap;justify-content:flex-end}',
      '.cpt-badge{padding:2px 7px;border-radius:999px;font-size:11px;line-height:1.35;white-space:nowrap;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.12));color:var(--dsw-alias-label-secondary,#6b7280)}',
      '.cpt-badge-ok{color:var(--dsw-alias-state-success-primary,#2e9d63);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#2e9d63) 14%,transparent)}',
      '.cpt-badge-warn{color:var(--dsw-alias-state-warn-label,#b7791f);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d69e2e) 15%,transparent)}',
      '.cpt-badge-off{color:var(--dsw-alias-label-tertiary,#6b7280);background:var(--dsw-alias-bg-layer-3,rgba(127,127,127,.16))}',
      '.cpt-chevron{color:var(--dsw-alias-label-tertiary,#6b7280);font-size:18px;line-height:1}',
      '.cpt-state{padding:22px 16px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.22));border-radius:12px;background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.03));color:var(--dsw-alias-label-secondary,#6b7280);font-size:13px;text-align:center}',
      '.cpt-state-title{color:var(--dsw-alias-label-primary,inherit);font-weight:600;margin-bottom:8px}',
      '.cpt-state-error{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d64545) 42%,transparent)}',
      '.cpt-error-title{color:var(--dsw-alias-state-error-primary,#d64545);font-weight:600;margin-bottom:6px}',
      '.cpt-error-message{font-size:12px;line-height:1.5;word-break:break-word;margin-bottom:12px}',
      '.cpt-state .cpt-button{margin-top:2px}',
      '.cpt-refreshing{margin-top:8px;text-align:center;color:var(--dsw-alias-label-tertiary,#6b7280);font-size:11.5px}',
      '.cpt-foot{margin:16px 0 0;color:var(--dsw-alias-label-tertiary,#6b7280);font-size:11.5px;line-height:1.55}',
      '@media (max-width:640px){.cpt-root{padding:16px 14px 24px}.cpt-row{align-items:flex-start;gap:8px;padding:12px}.cpt-row-side{flex-direction:column;align-items:flex-end}.cpt-row-title{white-space:normal}}',
    ].join('\n')

    function installStyles() {
      if (typeof document === 'undefined' || !document.head) return () => {}
      const existing = document.getElementById('custom-plugins-tab-styles')
      if (existing) return () => {}
      const style = document.createElement('style')
      style.id = 'custom-plugins-tab-styles'
      style.textContent = CSS
      document.head.appendChild(style)
      return () => { if (style.parentNode) style.parentNode.removeChild(style) }
    }

    function createTabComponent(ReactImpl, controller, t) {
      const el = ReactImpl.createElement
      function badge(text, kind) {
        return el('span', { key: kind + ':' + text, className: 'cpt-badge ' + kind }, text)
      }
      function renderRow(item, openPackage) {
        const badges = [item.enabled ? badge(t('enabled'), 'cpt-badge-ok') : badge(t('disabled'), 'cpt-badge-off')]
        if (item.missing) badges.push(badge(t('missing'), 'cpt-badge-warn'))
        if (item.error) badges.push(badge(t('errorBadge'), 'cpt-badge-warn'))
        if (item.update) badges.push(badge(t('updateAvailable'), 'cpt-badge-warn'))
        const packageLabel = item.version ? item.name + ' · ' + item.version : item.name
        return el('button', {
          key: item.name,
          type: 'button',
          className: 'cpt-row',
          title: item.description || item.name,
          onClick() { if (typeof openPackage === 'function') openPackage(item.name) },
        },
          el('span', { className: 'cpt-row-main' },
            el('span', { className: 'cpt-row-title' }, item.title || item.name),
            el('span', { className: 'cpt-row-package' }, packageLabel),
            item.description ? el('span', { className: 'cpt-row-desc' }, item.description) : null,
          ),
          el('span', { className: 'cpt-row-side' },
            el('span', { className: 'cpt-badges' }, badges),
            el('span', { className: 'cpt-chevron', 'aria-hidden': 'true' }, '›'),
          ),
        )
      }
      return function CustomPluginsTab(props) {
        const openPackage = props && props.openPackage
        const queryState = ReactImpl.useState('')
        const query = queryState[0]
        const setQuery = queryState[1]
        const statePair = ReactImpl.useState(() => controller.snapshot())
        const state = statePair[0]
        const setState = statePair[1]
        ReactImpl.useEffect(() => {
          let active = true
          const unsubscribe = controller.subscribe(next => { if (active) setState(next) })
          setState(controller.snapshot())
          void controller.ensure()
          return () => { active = false; unsubscribe() }
        }, [controller])
        const items = Array.isArray(state.items) ? state.items : []
        const visible = ReactImpl.useMemo(() => Core.filterPlugins(items, query), [items, query])
        const loading = state.status === 'loading'
        const hasQuery = query.trim().length > 0
        const countText = hasQuery
          ? t('countFiltered') + ' ' + visible.length + ' / ' + items.length
          : t('countAll') + ' ' + items.length
        let body
        if (state.status === 'error') {
          body = el('div', { className: 'cpt-state cpt-state-error', role: 'alert' },
            el('div', { className: 'cpt-error-title' }, t('loadFailed')),
            el('div', { className: 'cpt-error-message' }, state.message || t('loadFailed')),
            el('button', { type: 'button', className: 'cpt-button', onClick() { void controller.refresh() } }, t('retry')),
          )
        } else if (loading && items.length === 0) {
          body = el('div', { className: 'cpt-state', role: 'status' }, t('loading'))
        } else if (items.length === 0) {
          body = el('div', { className: 'cpt-state', role: 'status' }, t('empty'))
        } else if (visible.length === 0) {
          body = el('div', { className: 'cpt-state', role: 'status' },
            el('div', { className: 'cpt-state-title' }, t('emptySearch')),
            el('button', { type: 'button', className: 'cpt-button', onClick() { setQuery('') } }, t('clearSearch')),
          )
        } else {
          body = el('div', { className: 'cpt-list', role: 'list', 'aria-label': t('heading') }, visible.map(item => renderRow(item, openPackage)))
        }
        return el('section', { className: 'cpt-root', 'data-plugin-tab': 'custom' },
          el('div', { className: 'cpt-header' },
            el('div', { className: 'cpt-heading' },
              el('h2', { className: 'cpt-title' }, t('heading')),
              el('p', { className: 'cpt-subtitle' }, t('subtitle')),
            ),
            el('span', { className: 'cpt-count', 'aria-live': 'polite' }, countText),
          ),
          el('div', { className: 'cpt-toolbar' },
            el('label', { className: 'cpt-search' },
              el('input', {
                className: 'cpt-search-input',
                type: 'search',
                value: query,
                placeholder: t('searchPlaceholder'),
                'aria-label': t('searchLabel'),
                onChange(event) { setQuery(event.target.value) },
              }),
            ),
            el('button', { type: 'button', className: 'cpt-button', disabled: loading, onClick() { void controller.refresh() } },
              loading ? t('refreshing') : t('refresh'),
            ),
          ),
          body,
          loading && items.length > 0 ? el('div', { className: 'cpt-refreshing', role: 'status' }, t('refreshing')) : null,
          el('p', { className: 'cpt-foot' }, t('footerHint')),
        )
      }
    }

    const inject = ['slots', 'locale', 'remote', 'remote:pluginManager']

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, DICT), 'custom-plugins-tab: locale')
      ctx.effect(() => installStyles(), 'custom-plugins-tab: styles')
      const t = ctx.locale.bind(NS)
      const resolveText = typeof ctx.locale.resolveText === 'function' ? text => ctx.locale.resolveText(text) : undefined
      const logger = typeof console !== 'undefined' ? console : undefined
      const controller = Core.createController({
        // DSH 的 Remote 返回 {ok, value} 结果信封；Core 负责解包并校验 value 为数组。
        listBundles: () => ctx.remote.pluginManager.listBundles({}),
        resolveText,
        logger,
      })
      ctx.effect(() => {
        const disposers = []
        if (ctx.remote && typeof ctx.remote.$on === 'function') {
          disposers.push(ctx.remote.$on('plugin-manager/changed', () => { void controller.refresh() }))
        }
        if (typeof ctx.on === 'function') {
          disposers.push(ctx.on('connection/reset', () => { void controller.invalidate() }))
        }
        return () => {
          for (const dispose of disposers) { try { if (typeof dispose === 'function') dispose() } catch {} }
          controller.dispose()
        }
      }, 'custom-plugins-tab: host invalidations')
      const Component = createTabComponent(React, controller, t)
      ctx.slots.inject('plugins.tab', () => ctx.slots.register({
        name: 'plugins.tab',
        id: 'custom',
        label: () => t('title'),
        locale: NS,
      }, Component))
    }

    return {
      inject,
      apply,
      internals: { ...Core, createTabComponent },
    }
  },
})
