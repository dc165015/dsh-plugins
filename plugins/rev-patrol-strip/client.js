window.__ModuleLoader__.load({
  id: 'dsh-rev-patrol-strip',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const NS = 'rev-patrol-strip';
    const POLL_MS = 15000;
    const URL = '/api/rev-patrol';

    const DICT = {
      zh: {
        patrol: '个股',
        none: '无新线索',
        hit: '命中 {v} 只',
        closed: '休市',
        off: '离线',
        err: '有报错 {v}',
        last: '最近 {v}',
        zt: '涨停 {v}',
        dt: '炸板 {v}',
        big_up: '大涨 {v}',
        big_down: '急拉 {v}',
        cand: '候选 {v}',
        fetched: '抓取 {v}',
        unmapped: '漏归 {v}',
        pending: '待查 {v}',
        err_chip: '错误 {v}',
        line: '线',
        div: '分叉',
        lead: '{name} {code} {pct} {kind}',
        more: '+{v} 只',
        basis: '依据',
        quote: '引文',
        no_detail: '命中 {v} 只（明细缺失）',
        stale_min: '·停更 {v} 分',
        stale_sec: '·停更 {v} 秒',
        not_today: '·非当日',
        offline: '·离线 上次 {v}',
        dead: '·loop 离线',
        none_tip: '读不到 rev 巡查产物（盘中巡查目录缺失或 JSON 无效）',
        tip_src: '数据源：D:\\股票\\股评\\盘中巡查\\<日期>\\台账_*.jsonl、线索_*.json、_loop_心跳.json · 15 秒自动刷新',
        tip_state: 'rev 盘中巡查：rev_intraday_loop.py 每 4 分钟一轮，源=tdx 实时四池 pools_latest（09:30–11:30/13:00–15:00；09:15–09:30 竞价段用 TQ 快照近似）；每轮最多抓 3 只股吧；判定 line / divergent 才写入 线索_<日期>.json',
        tip_loop: 'loop 心跳 {hb}（pid {pid}，第 {rounds} 拍）· last_eval {last_eval} · 今日报警 {alerts} 次',
        tip_errors: '本轮 errors：{v}',
        tip_ctrl: '状态：休市 / 离线（loop 心跳超时）/ 有报错 N / 命中 N 只 / 无新线索',
        tip_zt: '涨停：tdx 实时池（pools_latest）涨停池只数',
        tip_dt: '炸板：tdx 实时池 炸板池只数（触及涨停后打开）',
        tip_big_up: '大涨：tdx 实时池 5%+ 池只数（含涨停）',
        tip_big_down: '急拉：tdx 实时池 急拉池只数',
        tip_cand: '候选：本轮新进入候选的个股数（tdx 池 涨停/大涨 且此前未见过；竞价段为 TQ 近似）',
        tip_fetched: '抓取：本轮实际抓取股吧页的候选数（loop 默认每轮最多 3 只）',
        tip_unmapped: '漏归：本轮判定 local_unmapped（本地无归属）的候选数',
        tip_pending: '待查：本轮判定 unknown（暂无法判断）的候选数',
      },
      en: {
        patrol: 'Stock',
        none: 'no new lead',
        hit: 'hit {v}',
        closed: 'closed',
        off: 'offline',
        err: 'errors {v}',
        last: 'Last {v}',
        zt: 'Up-limit {v}',
        dt: 'Broken-board {v}',
        big_up: 'Big up {v}',
        big_down: 'Surge {v}',
        cand: 'Cand {v}',
        fetched: 'Fetched {v}',
        unmapped: 'Unmapped {v}',
        pending: 'Pending {v}',
        err_chip: 'Errors {v}',
        line: 'line',
        div: 'divergent',
        lead: '{name} {code} {pct} {kind}',
        more: '+{v}',
        basis: 'Basis',
        quote: 'Quote',
        no_detail: 'hit {v} (no detail)',
        stale_min: '· stale {v}m',
        stale_sec: '· stale {v}s',
        not_today: '· not today',
        offline: '· offline, last {v}',
        dead: '· loop down',
        none_tip: 'Cannot read rev patrol outputs (missing dir or invalid JSON)',
        tip_src: 'Source: D:\\股票\\股评\\盘中巡查\\<date>\\ ledger, leads and loop heartbeat · polls every 15s',
        tip_state: 'Rev intraday patrol: rev_intraday_loop.py runs every 4 minutes on the tdx live pool file pools_latest (09:30-11:30 / 13:00-15:00; 09:15-09:30 auction uses a TQ snapshot approximation), fetches at most 3 guba pages per round; only line / divergent verdicts are written to 线索_<date>.json',
        tip_loop: 'loop heartbeat {hb} (pid {pid}, round {rounds}) · last_eval {last_eval} · alerts today {alerts}',
        tip_errors: 'errors this round: {v}',
        tip_ctrl: 'State: closed / offline (loop heartbeat stale) / errors N / hit N / no new lead',
        tip_zt: 'Up-limit: stocks in the tdx live limit-up pool',
        tip_dt: 'Broken-board: stocks in the tdx live broken-board pool (touched limit-up then opened)',
        tip_big_up: 'Big up: stocks in the tdx live 5%+ pool (includes limit-up)',
        tip_big_down: 'Surge: stocks in the tdx live surge pool',
        tip_cand: 'Candidates: new stocks entering the candidate pool this round (tdx limit-up / big-gain, not seen before; auction phase is a TQ approximation)',
        tip_fetched: 'Fetched: candidates whose guba page was fetched this round (loop default max 3 per round)',
        tip_unmapped: 'Unmapped: candidates judged local_unmapped this round',
        tip_pending: 'Pending: candidates judged unknown this round',
      },
    };

    const CSS = `
.rev-patrol-strip{display:flex;flex-wrap:nowrap;align-items:center;gap:4px;box-sizing:border-box;width:100%;min-width:0;padding:2px 28px 0 20px;font-size:15px;line-height:22px;white-space:nowrap;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary)}
.rev-patrol-strip__item{display:inline-flex;align-items:center;flex:0 0 auto;padding:2px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);text-align:left}
.rev-patrol-strip__state{font-size:16px;font-weight:600;color:var(--dsw-alias-label-primary)}
.rev-patrol-strip__flag{padding:0 0 0 6px;border:0;background:none;font-size:12px;line-height:16px;color:var(--dsw-alias-label-caption)}
.rev-patrol-strip__warn{color:var(--dsw-alias-state-error-primary)}
.rev-patrol-strip__time{padding:0 0 0 10px;border:0;background:none;font-size:12px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
.rev-patrol-strip__none{color:var(--dsw-alias-label-caption)}
.rev-patrol-strip__up{color:var(--dsw-alias-state-error-primary)}
.rev-patrol-strip__down{color:var(--dsw-alias-state-success-primary)}
.rev-patrol-strip__lead{max-width:290px;overflow:hidden;text-overflow:ellipsis;display:inline-block;vertical-align:middle}
@media (max-width:1700px){.rev-patrol-strip__t3{display:none}}
@media (max-width:1280px){.rev-patrol-strip__t2{display:none}}
@media (max-width:980px){.rev-patrol-strip__t1{display:none}}
`;

    function isNum(v) {
      return typeof v === 'number' && Number.isFinite(v);
    }
    function roundInt(v) {
      return isNum(v) ? String(Math.round(v)) : '—';
    }
    function tradingNow() {
      const d = new Date();
      const day = d.getDay();
      if (day === 0 || day === 6) return false;
      const m = d.getHours() * 60 + d.getMinutes();
      return (m >= 570 && m < 690) || (m >= 780 && m < 900);
    }

    function PatrolStrip(props) {
      const t = props && typeof props.t === 'function' ? props.t : (key, vars) => {
        const row = DICT.zh[key] || key;
        if (!vars) return row;
        return row.replace(/\{(\w+)\}/g, (_, k) => (vars[k] === undefined ? '' : String(vars[k])));
      };
      const [snap, setSnap] = React.useState(null);
      const [failed, setFailed] = React.useState(false);
      const [errText, setErrText] = React.useState('');

      React.useEffect(() => {
        let alive = true;
        const load = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
          fetch(URL, { cache: 'no-store', credentials: 'same-origin' })
            .then((res) => (res.ok ? res.json() : Promise.reject(new Error('HTTP ' + res.status))))
            .then((data) => {
              if (!alive) return;
              if (data && data.ok) { setSnap(data); setFailed(false); setErrText(''); }
              else { setFailed(true); setErrText((data && data.error) || 'invalid payload'); }
            })
            .catch((error) => { if (alive) { setFailed(true); setErrText(String((error && error.message) || error)); } });
        };
        load();
        const timer = setInterval(load, POLL_MS);
        const onVis = () => { if (typeof document !== 'undefined' && document.visibilityState === 'visible') load(); };
        document.addEventListener('visibilitychange', onVis);
        return () => {
          alive = false;
          clearInterval(timer);
          document.removeEventListener('visibilitychange', onVis);
        };
      }, []);

      if (!snap || !snap.ok) {
        return h(React.Fragment, null,
          h('style', { key: 'css' }, CSS),
          h('div', { className: 'rev-patrol-strip', 'data-testid': 'rev-patrol-strip', title: errText || t('none_tip') },
            h('span', { className: 'rev-patrol-strip__item rev-patrol-strip__state' }, t('patrol')),
            h('span', { className: 'rev-patrol-strip__item rev-patrol-strip__none' }, '—')));
      }

      const loop = snap.loop || {};
      const tags = snap.tags || {};
      const leads = Array.isArray(snap.leads) ? snap.leads : [];
      const leadsN = isNum(snap.leads_n) ? snap.leads_n : 0;
      const errorsN = isNum(snap.errors_n) ? snap.errors_n : 0;

      // —— state word: 休市 / 离线 / 有报错 / 命中 N 只 / 无新线索
      let word;
      if (!snap.is_today) word = t('closed');
      else if (!loop.alive) word = t('off');
      else if (!loop.in_window) word = t('closed');
      else if (errorsN > 0) word = t('err', { v: errorsN });
      else if (leadsN > 0) word = t('hit', { v: leadsN });
      else word = t('none');

      const items = [];
      items.push({ cls: 'rev-patrol-strip__state', text: t('patrol') + ' ' + word, title: t('tip_ctrl') });

      const ts = typeof snap.ts === 'string' ? snap.ts : '';
      const hhmmss = ts.length >= 19 ? ts.slice(11, 19) : ts.length >= 16 ? ts.slice(11, 16) : '—';
      const shownTime = snap.is_today ? hhmmss : ts.length >= 16 ? ts.slice(5, 10) + ' ' + ts.slice(11, 16) : '—';
      // —— current-round leads (line first, then divergent), at most 2 chips
      if (leadsN > 0) {
        if (!leads.length) {
          items.push({ cls: 'rev-patrol-strip__lead', text: t('no_detail', { v: leadsN }) });
        } else {
          leads.slice(0, 2).forEach((l) => {
            const pct = isNum(l.pct) ? (l.pct >= 0 ? '+' : '') + l.pct.toFixed(1) + '%' : '';
            const kind = l.judge === 'line' ? t('line') : l.judge === 'divergent' ? t('div') : String(l.judge || '');
            const tipParts = [l.name + ' ' + l.code + ' ' + pct + ' ' + kind];
            if (l.note) tipParts.push(t('basis') + '：' + l.note);
            if (l.quote) tipParts.push(t('quote') + '：「' + l.quote + '」');
            items.push({
              cls: 'rev-patrol-strip__lead',
              text: t('lead', { name: l.name, code: l.code, pct: pct, kind: kind }),
              title: tipParts.join('\n'),
            });
          });
          if (leadsN > 2) items.push({ cls: 'rev-patrol-strip__lead', text: t('more', { v: leadsN - 2 }) });
        }
      }

      items.push({ cls: 'rev-patrol-strip__t1 rev-patrol-strip__up', text: t('zt', { v: roundInt(tags.zt) }), title: t('tip_zt') });
      items.push({ cls: 'rev-patrol-strip__t1 rev-patrol-strip__down', text: t('dt', { v: roundInt(tags.dt) }), title: t('tip_dt') });
      items.push({ cls: 'rev-patrol-strip__t2', text: t('big_up', { v: roundInt(tags.big_up) }), title: t('tip_big_up') });
      items.push({ cls: 'rev-patrol-strip__t2', text: t('big_down', { v: roundInt(tags.big_down) }), title: t('tip_big_down') });
      items.push({ cls: 'rev-patrol-strip__t3', text: t('cand', { v: roundInt(snap.candidates_n) }), title: t('tip_cand') });
      items.push({ cls: 'rev-patrol-strip__t3', text: t('fetched', { v: roundInt(snap.fetched_n) }), title: t('tip_fetched') });
      items.push({ cls: 'rev-patrol-strip__t2', text: t('unmapped', { v: roundInt(snap.unmapped_n) }), title: t('tip_unmapped') });
      items.push({ cls: 'rev-patrol-strip__t2', text: t('pending', { v: roundInt(snap.pending_n) }), title: t('tip_pending') });
      if (errorsN > 0) {
        items.push({
          cls: 'rev-patrol-strip__lead rev-patrol-strip__warn',
          text: t('err_chip', { v: errorsN }),
          title: t('tip_errors', { v: (Array.isArray(snap.errors) ? snap.errors : []).join(' | ') }),
        });
      }
      // —— time last, bare text (same as vis env strip)
      items.push({ cls: 'rev-patrol-strip__time', text: t('last', { v: shownTime }) });

      // —— flags: 非当日 / 停更 / loop 离线 / 离线
      const age = isNum(snap.age_s) ? snap.age_s : null;
      let flags = [];
      if (!snap.is_today) flags.push(t('not_today'));
      else {
        if (snap.stale && age !== null) flags.push(age < 60 ? t('stale_sec', { v: age }) : t('stale_min', { v: Math.floor(age / 60) }));
        if (!loop.alive) flags.push(t('dead'));
      }
      const warn = !snap.is_today || (tradingNow() && (snap.stale || !loop.alive));
      if (failed) flags.push(t('offline', { v: shownTime }));
      const flagText = flags.join(' ');

      const loopTip = t('tip_loop', {
        hb: loop.hb_ts || '—',
        pid: loop.pid === null || loop.pid === undefined ? '—' : loop.pid,
        rounds: loop.rounds === null || loop.rounds === undefined ? '—' : loop.rounds,
        last_eval: loop.last_eval || '—',
        alerts: snap.alerts === null || snap.alerts === undefined ? '—' : snap.alerts,
      });
      const stateTip = [
        t('tip_state'),
        loopTip,
        snap.last_alert_ts ? 'last_alert_ts ' + snap.last_alert_ts : '',
        snap.blocked_streak ? 'blocked_streak ' + snap.blocked_streak : '',
        snap.dtm_fail_streak ? 'dtm_fail_streak ' + snap.dtm_fail_streak : '',
        t('tip_src'),
      ].filter(Boolean).join('\n');

      const kids = items.map((it, i) =>
        h('span', {
          key: 'i' + i,
          className: 'rev-patrol-strip__item ' + (it.cls || ''),
          title: it.title || undefined,
        }, it.text));
      if (flagText) {
        kids.push(h('span', {
          key: 'flag',
          className: 'rev-patrol-strip__item rev-patrol-strip__flag ' + (warn && !failed ? 'rev-patrol-strip__warn' : ''),
          title: stateTip,
        }, flagText));
      }

      return h(React.Fragment, null,
        h('style', { key: 'css' }, CSS),
        h('div', {
          className: 'rev-patrol-strip',
          'data-testid': 'rev-patrol-strip',
          'data-stale': snap.stale ? '1' : '0',
          title: (failed ? '离线：' + errText + '\n' : '') + stateTip,
        }, kids));
    }

    // HOC layer: renders the patrol strip, then the conversation frame it wraps
    function PatrolLayer(props) {
      const children = props && props.children;
      return h(React.Fragment, null, h(PatrolStrip, { t: props && props.t }), children);
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICT), 'rev-patrol-strip: dictionaries');
        ctx.slots.inject('conversation.hero.frame', () => ctx.slots.register({
          name: 'conversation.hero.frame',
          id: 'rev-patrol-strip',
          order: 30,
          locale: NS,
        }, PatrolLayer));
      },
    };
  },
});
