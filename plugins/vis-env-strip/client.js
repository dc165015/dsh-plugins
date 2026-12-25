window.__ModuleLoader__.load({
  id: 'dsh-vis-env-strip',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const NS = 'vis-env-strip';
    const POLL_MS = 15000;
    const URL = '/api/vis-env';

    const DICT = {
      zh: {
        env: '环境',
        zt: '涨停 {v}',
        dt: '跌停 {v}',
        up_ratio: '涨比 {v}%',
        amount_ratio: '量比 {v}',
        amount: '额 {v}亿',
        prev_zt: '昨停 {v}',
        cont: '晋级 {v}%',
        height: '高 {v}',
        ma20_ratio: 'MA20 {v}%',
        idx_sh: '沪 {v}',
        idx_sz: '深 {v}',
        idx_cyb: '创 {v}',
        stale_min: '·过期 {v} 分',
        stale_sec: '·过期 {v} 秒',
        not_today: '·非当日',
        offline: '·离线 上次 {v}',
        none: '环境 —',
        arrow_tip: '较昨日 {t}：昨 {b} → 今 {c}',
        tip_cmp: '箭头对比基准：昨日 {t} 同刻（↑高于昨日 ↓低于昨日；红↑绿↓）',
        tip_env: '环境：当前市场状态档位（冰点 → 退潮 → 混沌 → 修复 → 分歧 → 发酵 → 主升）',
        tip_zt: '涨停：全市场今日涨停家数',
        tip_dt: '跌停：全市场今日跌停家数',
        tip_up_ratio: '涨比：今日上涨家数占全市场比例',
        tip_amount_ratio: '量比：今日累计成交额 ÷ 近 20 个交易日同时段平均成交额（r20）',
        tip_amount: '额：今日累计成交额（亿元）',
        tip_prev_zt: '昨停：昨日收盘涨停家数',
        tip_cont: '晋级：昨日涨停股今日仍涨停的比例',
        tip_height: '高度：今日最高连板数（连续涨停天数）',
        tip_ma20_ratio: 'MA20：站上 20 日均线的个股占比',
        tip_idx_sh: '沪：上证指数今日涨跌幅',
        tip_idx_sz: '深：深证成指今日涨跌幅',
        tip_idx_cyb: '创：创业板指今日涨跌幅',
        none_tip: '读不到盘中环境快照（文件缺失或 JSON 无效）',
        tip_src: '数据源：D:\\股票\\学习\\盘中环境.json · 15 秒自动刷新',
      },
      en: {
        env: 'Env',
        zt: 'Up-limit {v}',
        dt: 'Down-limit {v}',
        up_ratio: 'Up {v}%',
        amount_ratio: 'Vol x{v}',
        amount: 'T/O {b}B CNY',
        prev_zt: 'Prev-limit {v}',
        cont: 'Promo {v}%',
        height: 'High {v}',
        ma20_ratio: 'MA20 {v}%',
        idx_sh: 'SH {v}',
        idx_sz: 'SZ {v}',
        idx_cyb: 'CYB {v}',
        stale_min: '· stale {v}m',
        stale_sec: '· stale {v}s',
        not_today: '· not today',
        offline: '· offline, last {v}',
        none: 'Env —',
        arrow_tip: 'vs yday {t}: {b} → {c}',
        tip_cmp: 'Arrows compare with the same time yesterday ({t}); red ↑ up, green ↓ down',
        tip_env: 'Env: market state tier (Freezing > Ebb > Chaos > Repair > Split > Ferment > Main rise)',
        tip_zt: 'Up-limit: limit-up stocks today (whole market)',
        tip_dt: 'Down-limit: limit-down stocks today',
        tip_up_ratio: 'Up ratio: advancers as % of all stocks today',
        tip_amount_ratio: 'Volume ratio: cumulative turnover / 20-day same-time average (r20)',
        tip_amount: 'T/O: cumulative turnover today (100M CNY)',
        tip_prev_zt: 'Prev-limit: limit-up count at yesterday close',
        tip_cont: 'Promo: % of yesterday limit-ups still limit-up today',
        tip_height: 'High: highest consecutive limit-up streak today',
        tip_ma20_ratio: 'MA20: % of stocks above their 20-day MA',
        tip_idx_sh: 'SH: Shanghai Composite change today (%)',
        tip_idx_sz: 'SZ: Shenzhen Component change today (%)',
        tip_idx_cyb: 'CYB: ChiNext change today (%)',
        none_tip: 'Cannot read the intraday env snapshot (missing file or invalid JSON)',
        tip_src: 'Source: D:\\股票\\学习\\盘中环境.json · polls every 15s',
      },
    };

    const CSS = `
.vis-env-strip{display:flex;flex-wrap:nowrap;align-items:center;gap:4px;box-sizing:border-box;width:100%;min-width:0;padding:6px 28px 0 20px;font-size:15px;line-height:22px;white-space:nowrap;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary)}
.vis-env-strip__item{display:inline-flex;align-items:center;flex:0 0 auto;padding:2px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);text-align:left}
.vis-env-strip__state{font-size:16px;font-weight:600;color:var(--dsw-alias-label-primary)}
.vis-env-strip__time{padding:0 0 0 10px;border:0;background:none;font-size:12px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
.vis-env-strip__flag{color:var(--dsw-alias-label-caption)}
.vis-env-strip__warn{color:var(--dsw-alias-state-error-primary)}
.vis-env-strip__none{color:var(--dsw-alias-label-caption)}
.vis-env-strip__arrow{font-size:13px;line-height:1;margin-left:5px;font-weight:700}
.vis-env-strip__arrow--up{color:var(--dsw-alias-state-error-primary)}
.vis-env-strip__arrow--down{color:var(--dsw-alias-state-success-primary)}
.vis-env-strip__item.vis-env-strip__plus{color:var(--dsw-alias-state-error-primary)}
.vis-env-strip__item.vis-env-strip__minus{color:var(--dsw-alias-state-success-primary)}
@media (max-width:1700px){.vis-env-strip__t3{display:none}}
@media (max-width:1280px){.vis-env-strip__t2{display:none}}
@media (max-width:980px){.vis-env-strip__t1{display:none}}
`;

    function isNum(v) {
      return typeof v === 'number' && Number.isFinite(v);
    }
    function dec(v, d) {
      return isNum(v) ? v.toFixed(d) : '—';
    }
    function roundPct(v) {
      return isNum(v) ? String(Math.round(v * 100)) : '—';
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

    function EnvStrip(props) {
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
          h('div', { className: 'vis-env-strip', 'data-testid': 'vis-env-strip', title: errText || t('none_tip') },
            h('span', { className: 'vis-env-strip__item vis-env-strip__none' }, t('none'))));
      }

      const m = snap.metrics || {};
      const ix = snap.index || {};
      const auto = Array.isArray(snap.auto) ? snap.auto : [];
      const scoreOf = (prefix) => {
        const it = auto.find((x) => x && typeof x.name === 'string' && x.name.indexOf(prefix) === 0);
        return it && isNum(it.score) ? it.score : 0;
      };
      const scCls = (prefix) => {
        const s = scoreOf(prefix);
        return s > 0 ? ' vis-env-strip__plus' : (s < 0 ? ' vis-env-strip__minus' : '');
      };
      const cv = (snap.cmp && snap.cmp.values) || {};
      const cmpIdx = (cv.index && typeof cv.index === 'object') ? cv.index : {};
      const baseHm = snap.cmp && typeof snap.cmp.base_ts === 'string' && snap.cmp.base_ts.length >= 16 ? snap.cmp.base_ts.slice(11, 16) : '';
      const arrowOf = (cur, base, shown) => {
        if (!isNum(cur) || !isNum(base) || cur === base) return null;
        const up = cur > base;
        return {
          d: up ? 'up' : 'down',
          s: up ? '↑' : '↓',
          tip: t('arrow_tip', { t: baseHm || '—', b: shown(base), c: shown(cur) }),
        };
      };
      const pctStr = (v) => roundPct(v) + '%';
      const num2 = (v) => dec(v, 2);
      const items = [];
      const add = (cls, text, cur, base, shown, tip) => items.push({ cls, text, arrow: arrowOf(cur, base, shown), tip });
      items.push({ cls: 'vis-env-strip__state', text: t('env') + ' ' + (snap.state || '—'), tip: t('tip_env') });
      add('vis-env-strip__t1' + scCls('涨停强度'), t('zt', { v: roundInt(m.zt) }), m.zt, cv.zt, roundInt, t('tip_zt'));
      add('vis-env-strip__t1' + scCls('亏钱效应'), t('dt', { v: roundInt(m.dt) }), m.dt, cv.dt, roundInt, t('tip_dt'));
      add('vis-env-strip__t2' + scCls('赚钱效应'), t('up_ratio', { v: roundPct(m.up_ratio) }), m.up_ratio, cv.up_ratio, pctStr, t('tip_up_ratio'));
      add('vis-env-strip__t1' + scCls('量价'), t('amount_ratio', { v: dec(m.amount_ratio, 2) }), m.amount_ratio, cv.amount_ratio, num2, t('tip_amount_ratio'));
      add('vis-env-strip__t1', t('amount', { v: roundInt(m.amount), b: dec(isNum(m.amount) ? m.amount / 10 : null, 1) }), m.amount, cv.amount, roundInt, t('tip_amount'));
      add('vis-env-strip__t2', t('prev_zt', { v: roundInt(m.prev_zt) }), m.prev_zt, cv.prev_zt, roundInt, t('tip_prev_zt'));
      add('vis-env-strip__t2', t('cont', { v: roundPct(m.cont) }), m.cont, cv.cont, pctStr, t('tip_cont'));
      add('vis-env-strip__t2', t('height', { v: roundInt(m.height) }), m.height, cv.height, roundInt, t('tip_height'));
      add('vis-env-strip__t2' + scCls('趋势'), t('ma20_ratio', { v: roundPct(m.ma20_ratio) }), m.ma20_ratio, cv.ma20_ratio, pctStr, t('tip_ma20_ratio'));
      add('vis-env-strip__t3', t('idx_sh', { v: dec(ix.sh, 2) }), ix.sh, cmpIdx.sh, num2, t('tip_idx_sh'));
      add('vis-env-strip__t3', t('idx_sz', { v: dec(ix.sz, 2) }), ix.sz, cmpIdx.sz, num2, t('tip_idx_sz'));
      add('vis-env-strip__t3', t('idx_cyb', { v: dec(ix.cyb, 2) }), ix.cyb, cmpIdx.cyb, num2, t('tip_idx_cyb'));

      const gen = typeof snap.generated === 'string' ? snap.generated : '';
      const hhmm = gen.length >= 16 ? gen.slice(11, 16) : '—';
      const shownTime = snap.is_today ? hhmm : (gen.length >= 16 ? gen.slice(5, 10) + ' ' + hhmm : '—');
      const age = typeof snap.age_s === 'number' ? snap.age_s : null;
      let flag = '';
      if (!snap.is_today) flag = t('not_today');
      else if (snap.stale && age !== null) flag = age < 60 ? t('stale_sec', { v: age }) : t('stale_min', { v: Math.floor(age / 60) });
      const warn = !snap.is_today || (snap.stale && tradingNow());
      if (failed) {
        flag = (flag ? flag + ' ' : '') + t('offline', { v: shownTime });
      }

      const tip = [
        gen + ' · ' + (snap.state || '—') + (snap.state_base ? '（基准 ' + snap.state_base + '）' : ''),
        snap.state_note || '',
        snap.cmp && snap.cmp.base_ts ? t('tip_cmp', { t: baseHm || '—' }) : '',
        t('tip_src'),
      ].filter(Boolean).join('\n');

      const kids = items.map((it, i) =>
        h('span', { key: 'i' + i, className: 'vis-env-strip__item ' + (it.cls || ''), title: it.tip || undefined },
          it.text,
          it.arrow ? h('span', { key: 'a', className: 'vis-env-strip__arrow vis-env-strip__arrow--' + it.arrow.d, title: it.arrow.tip }, it.arrow.s) : null));
      kids.push(h('span', { key: 'time', className: 'vis-env-strip__item vis-env-strip__time' }, shownTime));
      if (flag) kids.push(h('span', { key: 'flag', className: 'vis-env-strip__item ' + (warn && !failed ? 'vis-env-strip__warn' : 'vis-env-strip__flag') }, flag));

      return h(React.Fragment, null,
        h('style', { key: 'css' }, CSS),
        h('div', {
          className: 'vis-env-strip',
          'data-testid': 'vis-env-strip',
          'data-stale': snap.stale ? '1' : '0',
          title: (failed ? '离线：' + errText + '\n' : '') + tip,
        }, kids));
    }

    // HOC layer: renders the env strip, then the conversation frame it wraps
    function EnvStripLayer(props) {
      const children = props && props.children;
      return h(React.Fragment, null, h(EnvStrip, { t: props && props.t }), children);
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICT), 'vis-env-strip: dictionaries');
        ctx.slots.inject('conversation.hero.frame', () => ctx.slots.register({
          name: 'conversation.hero.frame',
          id: 'vis-env-strip',
          order: 5,
          locale: NS,
        }, EnvStripLayer));
      },
    };
  },
});
