window.__ModuleLoader__.load({
  id: 'dsh-ind-patrol-strip',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const NS = 'ind-patrol-strip';
    const POLL_MS = 15000;
    const URL = '/api/ind-patrol';

    const DICT = {
      zh: {
        st_run: '板块 运行中',
        st_closed: '板块 休市',
        st_offline: '板块 离线',
        st_stale: '板块 过期',
        st_none: '板块 —',
        latest: '最近 {v}',
        top: '最强 {name} {pct}',
        chip_strong: '最强 {name} {pct}',
        chip_weak: '最弱 {name} {pct}',
        rank_one: '一拍',
        rank_day: '全天',
        heat: '热 {v}',
        up: '宽 {v}%',
        zt: '停 {v}',
        amt: '额比 {v}%',
        speed: '速 {v}',
        concept: '概念 {name} {pct}',
        segment: '环节 {name} {pct}',
        alerts: '异动 {v}',
        flag_not_today: '·非当日',
        flag_stale_sec: '·停更 {v} 秒',
        flag_stale_min: '·停更 {v} 分',
        flag_loop: '·loop 离线',
        flag_offline: '·离线 上次 {v}',
        none_tip: '读不到盘中巡检数据（文件缺失或 JSON 无效）',
        tip_src: '数据源：D:\\股票\\学习\\ind\\数据\\盘中巡检.jsonl / 心跳 / 状态 · 15 秒自动刷新',
        tip_top: '最新一拍触发记录里热度最高的板块（不是全市场最强排名）',
        tip_top_day: '当日全部触发记录里热度最高的板块',
        tip_low_latest: '最新一拍触发记录里热度最低的板块（触发集内最弱，不是全市场跌幅最大）',
        tip_low_day: '当日全部触发记录里热度最低的板块（触发集内最弱，不是全市场跌幅最大）',
        tip_theme: '今日最强题材/概念（按热度）',
        tip_seg: '今日最强环节（按热度）',
        tip_alerts: '今日触发 {n} 次、涉及 {boards} 个板块',
        rev_chip: '反 {name} {pct}{tm}',
        tip_rev: '当日最近一笔反向异动（7 分钟涨速 ≤ −0.30%/分；按发生时间取最近，不是跌幅排名）',
        tip_st_run: '板块状态：巡查 loop 心跳正常且处于盘中窗口',
        tip_st_closed: '板块状态：休市（非盘中时段或无当日数据）',
        tip_st_offline: '板块状态：loop 心跳超时',
        tip_st_stale: '板块状态：数据停更',
        tip_st_none: '板块状态：无数据',
        tip_heat: '热度：涨幅分位、涨停强度分位、成交额占比分位三者均值 ×100（0–100）',
        tip_up: '宽：该板块成分股上涨占比（%）',
        tip_zt: '停：该板块涨停家数 / 成分股数',
        tip_amt: '额比：该板块成交额占全市场成交额比例（%）',
        tip_speed: '速：7 分钟涨速（%/分，相对上一拍中位涨幅）',
      },
      en: {
        st_run: 'Sector run',
        st_closed: 'Sector closed',
        st_offline: 'Sector offline',
        st_stale: 'Sector stale',
        st_none: 'Sector —',
        latest: 'Latest {v}',
        top: 'Top {name} {pct}',
        chip_strong: 'Top {name} {pct}',
        chip_weak: 'Weak {name} {pct}',
        rank_one: '1-tick',
        rank_day: 'Day',
        heat: 'Heat {v}',
        up: 'Width {v}%',
        zt: 'Limit {v}',
        amt: 'T/O {v}%',
        speed: 'Speed {v}',
        concept: 'Concept {name} {pct}',
        segment: 'Segment {name} {pct}',
        alerts: 'Hits {v}',
        flag_not_today: '· not today',
        flag_stale_sec: '· stale {v}s',
        flag_stale_min: '· stale {v}m',
        flag_loop: '· loop offline',
        flag_offline: '· offline, last {v}',
        none_tip: 'Cannot read the ind patrol snapshot (missing file or invalid JSON)',
        tip_src: 'Source: D:\\股票\\学习\\ind\\数据\\盘中巡检.jsonl / heartbeat / state · polls every 15s',
        tip_top: 'Highest-heat board among the latest scan triggers (not a market-wide ranking)',
        tip_top_day: 'Highest-heat board among all of today\'s trigger records',
        tip_low_latest: 'Lowest-heat board among the latest scan triggers (weakest inside the trigger set, not the market-wide loser)',
        tip_low_day: 'Lowest-heat board among all of today\'s trigger records (weakest inside the trigger set, not the market-wide loser)',
        tip_theme: 'Hottest theme/concept today (by heat)',
        tip_seg: 'Hottest segment today (by heat)',
        tip_alerts: '{n} triggers today across {boards} boards',
        rev_chip: 'Drop {name} {pct}{tm}',
        tip_rev: 'Latest reverse trigger today (7-min speed ≤ -0.30%/min; newest by time, not a ranking)',
        tip_st_run: 'Sector patrol state: loop heartbeat fresh and inside the trading window',
        tip_st_closed: 'Sector patrol state: market closed / no data today',
        tip_st_offline: 'Sector patrol state: loop heartbeat timed out',
        tip_st_stale: 'Sector patrol state: snapshot stale',
        tip_st_none: 'Sector patrol state: no data',
        tip_heat: 'Heat: mean of percentile ranks of pct / limit-up strength / turnover share, ×100',
        tip_up: 'Width: % of constituents advancing',
        tip_zt: 'Limit: limit-up count / constituent count of this board',
        tip_amt: 'T/O share: board turnover as % of whole market',
        tip_speed: 'Speed: 7-min rise rate (%/min vs previous scan median)',
      },
    };

    const CSS = `
.ind-patrol-strip{display:flex;flex-wrap:wrap;align-items:center;row-gap:3px;column-gap:4px;flex:none;box-sizing:border-box;width:100%;min-width:0;padding:6px 28px 4px 20px;overflow:hidden;font-size:15px;line-height:22px;white-space:nowrap;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary)}
.ind-patrol-strip__rank{display:inline-flex;align-items:center;gap:4px;padding:1px 6px 1px 0;border-right:1px solid var(--dsw-alias-border-l2)}
.ind-patrol-strip__rank-label{font-size:12px;line-height:16px;color:var(--dsw-alias-label-caption)}
.ind-patrol-strip__item--strong{font-size:16px;font-weight:600;padding:3px 12px}
.ind-patrol-strip__item--weak{font-size:13px;line-height:18px;padding:1px 8px;opacity:.9}
.ind-patrol-strip__item{display:inline-flex;align-items:center;flex:0 0 auto;padding:2px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);text-align:left}
.ind-patrol-strip__state{font-size:16px;font-weight:600;color:var(--dsw-alias-label-primary)}
.ind-patrol-strip__flag{padding:0 4px;border:0;background:none;font-size:12px;line-height:16px;color:var(--dsw-alias-label-caption)}
.ind-patrol-strip__warn{color:var(--dsw-alias-state-error-primary)}
.ind-patrol-strip__none{color:var(--dsw-alias-label-caption)}
.ind-patrol-strip__time{padding:0 0 0 10px;border:0;background:none;font-size:12px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
.ind-patrol-strip__item.ind-patrol-strip__plus{color:var(--dsw-alias-state-error-primary)}
.ind-patrol-strip__item.ind-patrol-strip__minus{color:var(--dsw-alias-state-success-primary)}
@media (max-width:1700px){.ind-patrol-strip__t3{display:none}}
@media (max-width:1280px){.ind-patrol-strip__t2{display:none}}
`;

    function isNum(v) {
      return typeof v === 'number' && Number.isFinite(v);
    }
    function dec1(v) {
      return isNum(v) ? v.toFixed(1) : '—';
    }
    function dec2(v) {
      return isNum(v) ? v.toFixed(2) : '—';
    }
    function roundInt(v) {
      return isNum(v) ? String(Math.round(v)) : '—';
    }
    function fmtPct(v) {
      return isNum(v) ? (v >= 0 ? '+' : '') + v.toFixed(2) + '%' : '—';
    }
    function signCls(v) {
      return isNum(v) ? (v > 0 ? ' ind-patrol-strip__plus' : v < 0 ? ' ind-patrol-strip__minus' : '') : '';
    }
    function tradingNow() {
      const d = new Date();
      const day = d.getDay();
      if (day === 0 || day === 6) return false;
      const m = d.getHours() * 60 + d.getMinutes();
      return (m >= 565 && m < 695) || (m >= 780 && m < 905);
    }
    function dash(v) {
      return v === null || v === undefined || v === '' ? '—' : String(v);
    }
    function boardTip(header, b) {
      const tm = typeof b.ts === 'string' && b.ts.length >= 16 ? b.ts.slice(11, 16) : '';
      const lines = [header];
      lines.push((b.name || '—') + (b.kind ? '（' + b.kind + '）' : '') + (tm ? ' ' + tm : ''));
      lines.push(
        '涨幅 ' + fmtPct(b.pct) +
        '｜宽度 ' + (isNum(b.up) ? dec1(b.up) + '%' : '—') +
        '｜涨停 ' + roundInt(b.zt) + '/' + roundInt(b.n) +
        ' 封 ' + roundInt(b.seal) +
        '｜成交额占比 ' + (isNum(b.amt_share) ? dec2(b.amt_share) + '%' : '—') +
        '｜热度 ' + (isNum(b.heat) ? b.heat.toFixed(1) : '—') +
        '｜涨速 ' + dec2(b.speed)
      );
      if (b.reason) lines.push('原因：' + b.reason);
      return lines.join('\n');
    }

    function IndPatrolStrip(props) {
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
          h('div', { className: 'ind-patrol-strip', 'data-testid': 'ind-patrol-strip', title: errText || t('none_tip') },
            h('span', { className: 'ind-patrol-strip__item ind-patrol-strip__state' }, t('st_none'))));
      }

      const hb = snap.hb && typeof snap.hb === 'object' ? snap.hb : null;
      const lastEval = typeof snap.last_eval === 'string' ? snap.last_eval : '';
      const hhmmss = lastEval.length >= 19 ? lastEval.slice(11, 19) : (lastEval.length >= 16 ? lastEval.slice(11, 16) : '—');
      const shownTime = snap.is_today ? hhmmss
        : (lastEval.length >= 16 ? lastEval.slice(5, 10) + ' ' + lastEval.slice(11, 16) : '—');

      let stateKey;
      if (!lastEval) stateKey = 'none';
      else if (!snap.is_today) stateKey = 'closed';
      else if (!hb || !hb.fresh) stateKey = tradingNow() ? 'offline' : 'closed';
      else if (hb.in_window === false) stateKey = 'closed';
      else if (snap.stale) stateKey = 'stale';
      else stateKey = 'run';

      const today = snap.today || {};
      const latest = snap.latest || {};
      const top = latest.top && typeof latest.top === 'object' ? latest.top : null;
      const day = snap.day || {};
      const rev = day.reverse && typeof day.reverse === 'object' ? day.reverse : null;
      const theme = day.theme && typeof day.theme === 'object' ? day.theme : null;
      const segment = day.segment && typeof day.segment === 'object' ? day.segment : null;
      const latestBottom = latest.bottom && typeof latest.bottom === 'object' ? latest.bottom : null;
      const dayTop = day.top && typeof day.top === 'object' ? day.top : null;
      const dayBottom = day.bottom && typeof day.bottom === 'object' ? day.bottom : null;

      const items = [];
      items.push({ cls: 'ind-patrol-strip__state', text: t('st_' + stateKey), title: t('tip_st_' + stateKey) });

      // 四强四弱：一拍/全天 × 最强/最弱（触发记录集内，按热度；强=大条，弱=小条）
      const rankPairs = [
        ['rank_one', top, latestBottom, 'tip_top', 'tip_low_latest'],
        ['rank_day', dayTop, dayBottom, 'tip_top_day', 'tip_low_day'],
      ];
      for (const [scopeKey, strong, weak, sTip, wTip] of rankPairs) {
        if (!strong && !weak) continue;
        const parts = [h('span', { key: 'l', className: 'ind-patrol-strip__rank-label' }, t(scopeKey))];
        if (strong) {
          parts.push(h('span', {
            key: 's',
            className: 'ind-patrol-strip__item ind-patrol-strip__item--strong' + signCls(strong.pct),
            title: boardTip(t(sTip), strong),
          }, t('chip_strong', { name: strong.short || strong.name, pct: fmtPct(strong.pct) })));
        }
        if (weak) {
          parts.push(h('span', {
            key: 'w',
            className: 'ind-patrol-strip__item ind-patrol-strip__item--weak' + signCls(weak.pct),
            title: boardTip(t(wTip), weak),
          }, t('chip_weak', { name: weak.short || weak.name, pct: fmtPct(weak.pct) })));
        }
        items.push({ raw: h('span', { key: 'rank-' + scopeKey, className: 'ind-patrol-strip__rank' }, parts) });
      }

      if (top) {
        if (isNum(top.heat)) {
          items.push({
            cls: 'ind-patrol-strip__t2',
            text: t('heat', { v: roundInt(top.heat) }),
            title: t('tip_heat') + '\n' + top.name + '｜最新一拍 ' + (latest.ts ? latest.ts.slice(11, 16) : '—'),
          });
        }
        if (isNum(top.up)) items.push({ cls: 'ind-patrol-strip__t2', text: t('up', { v: dec1(top.up) }), title: t('tip_up') });
        if (isNum(top.zt) || isNum(top.n)) {
          items.push({ cls: '', text: t('zt', { v: roundInt(top.zt) + '/' + roundInt(top.n) }), title: t('tip_zt') });
        }
        if (isNum(top.amt_share)) items.push({ cls: 'ind-patrol-strip__t3', text: t('amt', { v: dec2(top.amt_share) }), title: t('tip_amt') });
        if (isNum(top.speed)) items.push({ cls: 'ind-patrol-strip__t2', text: t('speed', { v: dec2(top.speed) }), title: t('tip_speed') });
      }

      if (theme) {
        items.push({
          cls: 'ind-patrol-strip__t2' + signCls(theme.pct),
          text: t('concept', { name: theme.short || theme.name, pct: fmtPct(theme.pct) }),
          title: boardTip(t('tip_theme'), theme),
        });
      }
      if (segment) {
        items.push({
          cls: 'ind-patrol-strip__t3' + signCls(segment.pct),
          text: t('segment', { name: segment.short || segment.name, pct: fmtPct(segment.pct) }),
          title: boardTip(t('tip_seg'), segment),
        });
      }
      if (isNum(today.boards)) {
        items.push({
          cls: 'ind-patrol-strip__t2',
          text: t('alerts', { v: roundInt(today.boards) }),
          title: t('tip_alerts', { boards: roundInt(today.boards), n: roundInt(today.n) }),
        });
      }
      if (rev) {
        const revTm = typeof rev.ts === 'string' && rev.ts.length >= 16 ? ' ' + rev.ts.slice(11, 16) : '';
        items.push({
          cls: 'ind-patrol-strip__t2' + signCls(rev.pct),
          text: t('rev_chip', { name: rev.short || rev.name, pct: fmtPct(rev.pct), tm: revTm }),
          title: boardTip(t('tip_rev'), rev) + '｜涨速 ' + (isNum(rev.speed) ? dec2(rev.speed) + '%/分' : '—'),
        });
      }

      // —— time last, bare text (same as vis env strip)
      items.push({ cls: 'ind-patrol-strip__time', text: t('latest', { v: shownTime }) });

      const flags = [];
      if (!snap.is_today) flags.push(t('flag_not_today'));
      else {
        const staleAge = isNum(snap.stale_s) ? snap.stale_s : snap.age_s;
        if (snap.stale && isNum(staleAge)) {
          flags.push(staleAge < 60 ? t('flag_stale_sec', { v: staleAge }) : t('flag_stale_min', { v: Math.floor(staleAge / 60) }));
        }
        if (!hb || !hb.fresh) flags.push(t('flag_loop'));
      }
      const warn = !snap.is_today || (tradingNow() && (snap.stale || !hb || !hb.fresh));
      if (failed) flags.push(t('flag_offline', { v: shownTime }));
      const flagText = flags.join(' ');

      const stateTip = [
        t('st_' + stateKey),
        '最近扫描 ' + dash(lastEval) + (isNum(snap.age_s) ? '（' + Math.floor(snap.age_s / 60) + ' 分前）' : ''),
        '心跳 ' + (hb ? dash(hb.ts) + (isNum(hb.age_s) ? '（' + hb.age_s + ' 秒前）' : '') : '—') +
          '｜pid ' + (hb ? dash(hb.pid) : '—') + '｜in_window ' + (hb && hb.in_window !== null && hb.in_window !== undefined ? hb.in_window : '—'),
        '今日触发 ' + roundInt(today.n) + ' 次 / ' + roundInt(today.boards) + ' 个板块',
        t('tip_src'),
      ].filter(Boolean).join('\n');

      const kids = items.map((it, i) =>
        it.raw || h('span', {
          key: 'i' + i,
          className: 'ind-patrol-strip__item ' + (it.cls || ''),
          title: it.title || undefined,
        }, it.text));
      if (flagText) {
        kids.push(h('span', {
          key: 'flag',
          className: 'ind-patrol-strip__item ind-patrol-strip__flag ' + (warn && !failed ? 'ind-patrol-strip__warn' : ''),
          title: stateTip,
        }, flagText));
      }

      return h(React.Fragment, null,
        h('style', { key: 'css' }, CSS),
        h('div', {
          className: 'ind-patrol-strip',
          'data-testid': 'ind-patrol-strip',
          'data-stale': snap.stale ? '1' : '0',
          title: (failed ? '离线：' + errText + '\n' : '') + stateTip,
        }, kids));
    }

    function IndPatrolLayer(props) {
      const children = props && props.children;
      return h(React.Fragment, null, h(IndPatrolStrip, { t: props && props.t }), children);
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICT), 'ind-patrol-strip: dictionaries');
        ctx.slots.inject('conversation.hero.frame', () => ctx.slots.register({
          name: 'conversation.hero.frame',
          id: 'ind-patrol-strip',
          order: 20,
          locale: NS,
        }, IndPatrolLayer));
      },
    };
  },
});
