# -*- coding: utf-8 -*-
"""eve 命题候选扫描（thesis watch v3）：新闻池 × 机制链库 → 共振候选 + 证据包。

用法：
  python thesis_watch.py scan [--date YYYY-MM-DD] [--days 7] [--min-hit 3] [--write]

读（只读）：D:\\股票\\学习\\新闻池.json（pool_items[]: title/body/time/src/concepts）
            D:\\股票\\学习\\thesis\\机制链库.json（schema eve-chain-lib/2）
            D:\\股票\\学习\\thesis\\cards\\*.json（仅取 id/status 标「在库命题」）
            D:\\股票\\学习\\ind\\ind_db.py（板块日线，用于拥挤度；只读）
写（--write）：D:\\股票\\学习\\eve_命题候选_<date>.md
              D:\\股票\\学习\\thesis\\candidates\\_scan_<date>.json
边界：只记录与起草提示，**不写命题卡、不改任何判定**；候选卡由 eve 按 SKILL §19 手写为 proposed。

判定（v3，2026-12-21 增讨论度/拥挤度/持续天数/热度分层）：
  对每条链，当前窗口 [date-days+1, date] 命中 n 条、覆盖 days 个自然日、去重标题 n_uniq 条（按标题归一化前 14 字聚类）；
  前窗口 [date-2*days+1, date-days] 命中 n_prev 条。
  - 未共振：n < min_hit 或 days < 2
  - 新冒头：n >= min_hit 且 days>=2 且 n_prev == 0
  - 加速：  n >= min_hit 且 days>=2 且 n >= 1.5*n_prev（n_prev>0）
  - 持续在热：其余共振
  持续天数 persist_days = 从 date 起向前连续多少个自然日满足「滚动 days 日命中 >= min_hit」。
  讨论度 discussion = {n_uniq, n_src(去重来源数), n_cls(来源类数)}。
  拥挤度 crowd = 主板块（ad_ind_db 解析到的 88 板块）近5日涨幅 ret5、距MA20 dist_ma20、5日均额/20日均额 amt_ratio。
  热度 heat = 新闻分(0-3: n_uniq>=8/4/2) + 价格分(0-3: ret5>=10% 或 dist_ma20>=12% / >=5%或>=6% / >0)
              + 成交分(0-3: amt_ratio>=1.8/1.3/1.0)；合计 >=7 高、4-6 中、<=3 低。
  强候选 = 新冒头/加速 且 n >= 6 且 至少 2 类来源 且 persist_days >= 2 且 热度 != 高（高热度波动大、不追）。
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import re
import sys
from collections import Counter
from datetime import datetime, timedelta

BASE = r"D:\\股票\\学习"
POOL = os.path.join(BASE, "新闻池.json")
CHAIN_LIB = os.path.join(BASE, "thesis", "机制链库.json")
CARDS_DIR = os.path.join(BASE, "thesis", "cards")
CAND_DIR = os.path.join(BASE, "thesis", "candidates")


def _utf8_stdout() -> None:
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:  # noqa: BLE001
        pass


def src_class(src: str, classes: dict) -> str:
    s = str(src or "")
    for cls, names in classes.items():
        for n in names:
            if n in s:
                return cls
    return "other"


def _norm_title(t: str) -> str:
    t = re.sub(r"[\s\W_]+", "", str(t or ""))
    return t[:14]


def card_status() -> dict:
    out = {}
    for p in sorted(glob.glob(os.path.join(CARDS_DIR, "*.json"))):
        try:
            c = json.load(open(p, encoding="utf-8"))
            out[c.get("id")] = c.get("status")
        except Exception:  # noqa: BLE001
            pass
    return out


def _hits_for(ch: dict, items: list, classes: dict) -> list:
    kws = [k for k in ch.get("keywords") or [] if k]
    hits = []
    for it in items:
        text = " ".join([
            str(it.get("title") or ""), str(it.get("body") or ""),
            " ".join(str(c) for c in (it.get("concepts") or [])),
        ])
        found = [k for k in kws if k in text]
        if not found:
            continue
        hits.append({"time": str(it.get("time", "")), "src": str(it.get("src", "")),
                     "cls": src_class(it.get("src", ""), classes),
                     "title": str(it.get("title", ""))[:90], "kw": found[:4],
                     "nt": _norm_title(it.get("title", ""))})
    hits.sort(key=lambda x: x["time"], reverse=True)
    return hits


# ---------------------------------------------------------------- 拥挤度（只读 ind_db）
_BOARD_MAP = None


def _board_map():
    global _BOARD_MAP
    if _BOARD_MAP is not None:
        return _BOARD_MAP
    _BOARD_MAP = {}
    try:
        sys.path.insert(0, os.path.join(BASE, "ind"))
        import ind_db  # noqa: PLC0415
        boards = ind_db.load_boards().get("boards") or {}
        byname = {}
        for c, v in boards.items():
            byname.setdefault(v.get("name"), []).append(c)
        _BOARD_MAP = {"byname": byname, "_db": ind_db}
    except Exception:  # noqa: BLE001
        _BOARD_MAP = {"byname": {}, "_db": None}
    return _BOARD_MAP


def _resolve_board(name: str):
    bm = _board_map()
    db = bm.get("_db")
    if not db:
        return None
    for c in (bm["byname"].get(name) or []):
        if str(c).startswith("88") and len(db.board_day(c, 30)) > 0:
            return c
    return None


def crowd_metrics(ch: dict, date: str) -> dict:
    bm = _board_map()
    db = bm.get("_db")
    code = None
    for nm in ch.get("boards") or []:
        code = _resolve_board(nm)
        if code:
            break
    out = {"board": code, "ret5": None, "dist_ma20": None, "amt_ratio": None}
    if not code or not db:
        return out
    try:
        raw = [(str(d), float(c), float(a)) for d, c, a in db.board_day(code, 80) if c]
    except Exception:  # noqa: BLE001
        return out
    rows = []
    for s0, c, a in raw:
        s0 = s0.replace("-", "")
        if len(s0) == 8 and s0.isdigit():
            rows.append((f"{s0[:4]}-{s0[4:6]}-{s0[6:8]}", c, a))
    ds = f"{date[:4]}-{date[5:7]}-{date[8:10]}"
    rows = sorted([x for x in rows if x[0] <= ds])
    clos = [x[1] for x in rows]
    amts = [x[2] for x in rows]
    if len(clos) >= 6:
        out["ret5"] = round((clos[-1] / clos[-6] - 1) * 100, 2)
    if len(clos) >= 20:
        m20 = sum(clos[-20:]) / 20
        out["dist_ma20"] = round((clos[-1] / m20 - 1) * 100, 2)
        if sum(amts[-20:]) > 0:
            out["amt_ratio"] = round((sum(amts[-5:]) / 5) / (sum(amts[-20:]) / 20), 2)
    return out


def _heat(crowd: dict, n_uniq: int) -> tuple:
    s_news = 3 if n_uniq >= 8 else (2 if n_uniq >= 4 else (1 if n_uniq >= 2 else 0))
    r5, d20 = crowd.get("ret5"), crowd.get("dist_ma20")
    if (r5 is not None and r5 >= 10) or (d20 is not None and d20 >= 12):
        s_price = 3
    elif (r5 is not None and r5 >= 5) or (d20 is not None and d20 >= 6):
        s_price = 2
    elif (r5 is not None and r5 > 0) or (d20 is not None and d20 > 0):
        s_price = 1
    else:
        s_price = 0
    ar = crowd.get("amt_ratio")
    s_amt = 3 if (ar is not None and ar >= 1.8) else (2 if (ar is not None and ar >= 1.3) else (1 if (ar is not None and ar >= 1.0) else 0))
    total = s_news + s_price + s_amt
    tier = "高" if total >= 7 else ("中" if total >= 4 else "低")
    return total, tier


def _persist(chain_id: str, date: str, days: int, min_hit: int, day_counts: dict) -> int:
    d_end = datetime.strptime(date, "%Y-%m-%d").date()
    cnt = day_counts.get(chain_id, {})
    persist = 0
    for k in range(0, 30):
        d = d_end - timedelta(days=k)
        tot = 0
        for j in range(0, days):
            dd = (d - timedelta(days=j)).isoformat()
            tot += cnt.get(dd, 0)
        if tot >= min_hit:
            persist += 1
        else:
            break
    return persist


def scan(date: str, days: int, min_hit: int) -> dict:
    pool = json.load(open(POOL, encoding="utf-8"))
    items = pool.get("pool_items") or []
    lib = json.load(open(CHAIN_LIB, encoding="utf-8"))
    classes = lib.get("source_classes") or {}
    d_end = datetime.strptime(date, "%Y-%m-%d").date()
    d_start = d_end - timedelta(days=days - 1)
    p_end = d_start - timedelta(days=1)
    p_start = p_end - timedelta(days=days - 1)
    lo, hi = d_start.isoformat(), d_end.isoformat()
    plo, phi = p_start.isoformat(), p_end.isoformat()

    def _in(it, a, b):
        return a <= str(it.get("time", ""))[:10] <= b

    cur_items = [it for it in items if _in(it, lo, hi)]
    prev_items = [it for it in items if _in(it, plo, phi)]

    # 逐日命中计数（用于持续天数）：一次性算 20 条链 × 全部池内项
    day_counts = {}
    chains = lib.get("chains") or []
    for ch in chains:
        kws = [k for k in ch.get("keywords") or [] if k]
        cnt = Counter()
        for it in items:
            text = " ".join([str(it.get("title") or ""), str(it.get("body") or ""),
                             " ".join(str(c) for c in (it.get("concepts") or []))])
            if any(k in text for k in kws):
                cnt[str(it.get("time", ""))[:10]] += 1
        day_counts[ch.get("id")] = cnt

    st = card_status()
    res = []
    for ch in chains:
        cur = _hits_for(ch, cur_items, classes)
        prev = _hits_for(ch, prev_items, classes)
        n, n_prev = len(cur), len(prev)
        day_set = {h["time"][:10] for h in cur}
        cls_set = {h["cls"] for h in cur}
        n_uniq = len({h["nt"] for h in cur})
        n_src = len({h["src"] for h in cur})
        kwc = Counter(k for h in cur for k in h["kw"])
        cls_cnt = Counter(h["cls"] for h in cur)
        persist = _persist(ch.get("id"), date, days, min_hit, day_counts)
        crowd = crowd_metrics(ch, date)
        heat_score, heat_tier = _heat(crowd, n_uniq)
        if n < min_hit or len(day_set) < 2:
            verdict = "未共振"
        elif n_prev == 0:
            verdict = "新冒头"
        elif n >= 1.5 * n_prev:
            verdict = "加速"
        else:
            verdict = "持续在热"
        strong = verdict in ("新冒头", "加速") and n >= 6 and len(cls_set) >= 2 and persist >= 2 and heat_tier != "高"
        res.append({
            "id": ch.get("id"), "name": ch.get("name"), "thesis_ref": ch.get("thesis_ref"),
            "thesis_state": st.get(ch.get("thesis_ref")) if ch.get("thesis_ref") else None,
            "boards": ch.get("boards") or [],
            "n": n, "n_prev": n_prev, "ratio": (round(n / n_prev, 2) if n_prev else None),
            "n_uniq": n_uniq, "n_src": n_src, "days": len(day_set), "classes": sorted(cls_set),
            "class_cnt": dict(cls_cnt), "verdict": verdict, "strong": strong,
            "persist_days": persist, "discussion": {"n_uniq": n_uniq, "n_src": n_src, "n_cls": len(cls_set)},
            "crowd": crowd, "heat_score": heat_score, "heat": heat_tier,
            "horizon_days": ch.get("horizon_days") or [],
            "hits": cur, "kw_top": kwc.most_common(8),
            "metrics": ch.get("metrics") or [], "falsify": ch.get("falsify") or "",
            "driver": ch.get("driver") or "", "driver_alive": ch.get("driver_alive") or [],
            "driver_dead": ch.get("driver_dead") or [], "boundary": ch.get("boundary") or "",
            "update": ch.get("update") or [],
            "stages": ch.get("stages") or [], "surprise_rule": ch.get("surprise_rule") or "",
        })
    res.sort(key=lambda x: (-x["n"], x["id"]))
    return {"date": date, "window": [lo, hi], "prev_window": [plo, phi], "days": days,
            "min_hit": min_hit, "pool_updated": pool.get("updated"),
            "pool_items": len(items), "pool_in_window": len(cur_items),
            "pool_prev": len(prev_items),
            "generated": datetime.now().strftime("%Y-%m-%d %H:%M:%S"), "chains": res}


def _fmt_ratio(c):
    return "新" if c["n_prev"] == 0 else f"{c['ratio']}×"


def _fmt_crowd(c):
    cr = c.get("crowd") or {}
    r5 = f"{cr['ret5']:+.1f}%" if cr.get("ret5") is not None else "—"
    d20 = f"{cr['dist_ma20']:+.1f}%" if cr.get("dist_ma20") is not None else "—"
    ar = f"{cr['amt_ratio']:.2f}" if cr.get("amt_ratio") is not None else "—"
    return f"{r5}/{d20}/{ar}"


def to_md(r: dict) -> str:
    L = [f"# eve 命题候选扫描 {r['date']}", ""]
    L.append(f"> `thesis_watch.py scan --write` 生成于 {r['generated']}；**只记录、不晋级**。窗口 {r['window'][0]} ~ {r['window'][1]}（{r['days']} 天），对比前窗 {r['prev_window'][0]} ~ {r['prev_window'][1]}；"
             f"新闻池 updated {r.get('pool_updated')}，池内 {r['pool_items']} 条 / 窗内 {r['pool_in_window']} 条 / 前窗 {r['pool_prev']} 条。")
    L.append(f"> 读法：共振 = 命中 ≥{r['min_hit']} 条且 ≥2 个自然日；**新冒头** = 共振且前窗 0 条；**加速** = 共振且 ≥1.5× 前窗；**持续在热** = 其余共振。"
             "**强候选** = 新冒头/加速 且 命中 ≥6 且 ≥2 类来源 且 持续天数 ≥2 且 热度 ≠ 高（热度 = 新闻分 + 价格分 + 成交分，满分 9）。"
             "拥挤度格式 = 5日涨幅/距MA20/5日额比20日。起草规则见 dsh-eve SKILL §19。")
    L.append("")
    L.append("## 一、新冒头 / 加速（优先看）")
    L.append("")
    L.append("| 链 | 名称 | 命题卡 | 今窗 | 前窗 | 倍数 | 唯一标题 | 来源数 | 天数 | 来源类 | 持续天 | 热度 | 拥挤(5日/MA20/额比) | 判定 | 高频词 |")
    L.append("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |")
    hot = [c for c in r["chains"] if c["verdict"] in ("新冒头", "加速")]
    for c in hot:
        th = (f"{c['thesis_ref']}({c['thesis_state'] or '无卡'})" if c["thesis_ref"] else "—")
        kw = "、".join(f"{k}×{n}" for k, n in c["kw_top"][:4])
        L.append(f"| {c['id']} | {c['name']} | {th} | {c['n']} | {c['n_prev']} | {_fmt_ratio(c)} | {c['n_uniq']} | {c['n_src']} | {c['days']} | {','.join(c['classes'])} | {c['persist_days']} | {c['heat']}({c['heat_score']}) | {_fmt_crowd(c)} | {c['verdict']}{'·强' if c['strong'] else ''} | {kw} |")
    if not hot:
        L.append("| — | 窗口内无新冒头/加速链 | — | — | — | — | — | — | — | — | — | — | — | — | — |")
    L.append("")
    L.append("## 二、持续在热（不构成候选，仅记录）")
    L.append("")
    L.append("| 链 | 名称 | 今窗 | 前窗 | 倍数 | 唯一标题 | 天数 | 持续天 | 热度 | 拥挤(5日/MA20/额比) | 命题卡 |")
    L.append("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |")
    warm = [c for c in r["chains"] if c["verdict"] == "持续在热"]
    for c in warm:
        th = (f"{c['thesis_ref']}({c['thesis_state']})" if c["thesis_ref"] else "—")
        L.append(f"| {c['id']} | {c['name']} | {c['n']} | {c['n_prev']} | {_fmt_ratio(c)} | {c['n_uniq']} | {c['days']} | {c['persist_days']} | {c['heat']}({c['heat_score']}) | {_fmt_crowd(c)} | {th} |")
    if not warm:
        L.append("| — | 无 | — | — | — | — | — | — | — | — | — |")
    L.append("")
    L.append("## 三、候选证据包")
    L.append("")
    for c in hot:
        th = (f"｜命卡 {c['thesis_ref']}（{c['thesis_state']}）" if c["thesis_ref"] else "")
        L.append(f"### {c['id']} {c['name']}{th}｜{c['verdict']}{'·强候选' if c['strong'] else ''}")
        L.append(f"- 今窗 {c['n']} 条 / 前窗 {c['n_prev']} 条（{_fmt_ratio(c)}）/ 唯一标题 {c['n_uniq']} / 来源数 {c['n_src']} / {c['days']} 天 / 来源类 {c['class_cnt']} / 持续天数 {c['persist_days']}")
        L.append(f"- 讨论度：唯一标题 {c['n_uniq']}｜去重来源 {c['n_src']}｜来源类 {len(c['classes'])}｜热度 {c['heat']}（{c['heat_score']}/9）｜拥挤度 {_fmt_crowd(c)}（5日涨幅/距MA20/额比）")
        L.append(f"- 期限：{('T+' + '/T+'.join(str(x) for x in c['horizon_days'])) if c['horizon_days'] else '—'}｜超预期规则：{c.get('surprise_rule') or '—'}")
        L.append(f"- 原因（是否还在）：{c.get('driver') or '—'}｜还在的信号：{'、'.join(c.get('driver_alive') or []) or '—'}｜消失的信号：{'、'.join(c.get('driver_dead') or []) or '—'}")
        L.append(f"- 认知边界（人们停在哪）：{c.get('boundary') or '—'}")
        L.append(f"- 破界信号（什么会迫使其改变）：{'、'.join(c.get('update') or []) or '—'}")
        L.append("- 中间指标（起草必填）：" + "；".join(c["metrics"]))
        L.append(f"- 默认反证：{c['falsify']}")
        seen = set()
        for h in c["hits"][:8]:
            if h["nt"] in seen:
                continue
            seen.add(h["nt"])
            L.append(f"  - {h['time']} {h['src']}〔{h['cls']}〕{h['title']}（{','.join(h['kw'])}）")
        L.append("")
    L.append("## 四、未共振链（计数）")
    L.append("")
    L.append("| 链 | 名称 | 今窗 | 前窗 | 天数 |")
    L.append("| --- | --- | --- | --- | --- |")
    for c in r["chains"]:
        if c["verdict"] == "未共振":
            L.append(f"| {c['id']} | {c['name']} | {c['n']} | {c['n_prev']} | {c['days']} |")
    L.append("")
    L.append("## 五、下一步（eve 按 SKILL §19）")
    L.append("")
    L.append("- 对「新冒头 / 加速」先过「认知边界三问」（SKILL §19.2.1）：①原因还在吗（driver_alive vs driver_dead）②人们的认知停在哪、已定价到哪（boundary）③什么信号会迫使其改变（update/scenarios）；三问答不上 → 不写卡。")
    L.append("- 强候选门槛收紧：命中 ≥6、≥2 类来源、持续天数 ≥2、热度 ≠ 高（高热度拥挤不追）；未达门槛只观察。")
    L.append("- 核源：至少 1 条非媒体源或公告/政策原文；按 §12.1 同结构写 `thesis/candidates/<ID>.json`（`status=proposed`，`author=eve`，`premises` 3 条、`metrics` 2–3 条带窗口、`falsify` ≥1 条、`driver_state`/`boundary`/`scenarios` 必填）；同一机制链 30 天内不重复提，每周 ≤2 条。")
    L.append("- 未写卡的链不保留为命题；新闻池只留 20 天，写卡时把证据标题+时间+来源摘要进 `thesis/证据/<TH-ID>.jsonl`。")
    L.append("- 晋级：周五周度评审由 ind 主笔 + 用户裁决，批准后才移入 `thesis/cards/` 并改 `active`。")
    L.append("")
    return "\n".join(L)


def main(argv=None) -> int:
    _utf8_stdout()
    ap = argparse.ArgumentParser(description="eve 命题候选扫描")
    ap.add_argument("cmd", nargs="?", default="scan", choices=["scan"])
    ap.add_argument("--date", default="")
    ap.add_argument("--days", type=int, default=7)
    ap.add_argument("--min-hit", type=int, default=3)
    ap.add_argument("--write", action="store_true")
    a = ap.parse_args(argv)
    date = a.date or datetime.now().strftime("%Y-%m-%d")
    r = scan(date, a.days, a.min_hit)
    md = to_md(r)
    print(f"窗口 {r['window'][0]}~{r['window'][1]} 新闻 {r['pool_in_window']} 条（前窗 {r['pool_prev']} 条）")
    for c in r["chains"]:
        if c["verdict"] != "未共振":
            print(f"  [{c['verdict']}{'·强' if c['strong'] else ''}] {c['id']} {c['name']} n={c['n']} prev={c['n_prev']} uniq={c['n_uniq']} src={c['n_src']} days={c['days']} persist={c['persist_days']} heat={c['heat']}({c['heat_score']}) crowd={_fmt_crowd(c)}")
    if a.write:
        with open(os.path.join(BASE, f"eve_命题候选_{date}.md"), "w", encoding="utf-8") as f:
            f.write(md)
        os.makedirs(CAND_DIR, exist_ok=True)
        with open(os.path.join(CAND_DIR, f"_scan_{date}.json"), "w", encoding="utf-8") as f:
            json.dump(r, f, ensure_ascii=False, indent=1)
        print(f"已写：{os.path.join(BASE, 'eve_命题候选_' + date + '.md')}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
