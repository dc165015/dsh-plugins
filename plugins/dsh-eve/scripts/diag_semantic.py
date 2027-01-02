# -*- coding: utf-8 -*-
"""T87② 语义一致率诊断（68.4% < 70%，不改阈值）。

只做两件事：
 1) 缺口定位：失败的 67 条落在哪些事件、属哪类缺口（词典空/词典有但未过/词域错位）
 2) uplift 归因：事件语义词典.json 实际把哪几条从「失败」抬成「通过」（逐条列事件+命中词）
输出：语义诊断_T87_20261221.md（含 JSON 摘要段）
用法: python diag_semantic.py
"""
import json
import os
import re
import sys

BASE = r"D:\股票\学习"
ART = os.path.join(BASE, "事件归类_个股.json")
SEMDICT = os.path.join(BASE, "事件语义词典.json")
HIST = os.path.join(BASE, "归属审计.json")
OUT = os.path.join(BASE, "语义诊断_T87_20261221.md")


def load(p, d=None):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return d


def bigrams(x):
    x = re.sub(r"[0-9A-Za-z]+", "", x or "")
    return {x[i:i + 2] for i in range(len(x) - 1)}


def lex_of(ev, evmeta, semdict, use_dict=True):
    lex = {}
    for t in re.split(r"[/、+·\s]+", ev or ""):
        if len(t.strip()) >= 2:
            lex.setdefault(t.strip(), "事件名")
    for b in (evmeta.get(ev, {}).get("blocks") or []):
        if b.get("name") and len(b["name"]) >= 2:
            lex.setdefault(b["name"], "板块名")
    for a in (evmeta.get(ev, {}).get("aliases") or []):
        if a and len(a) >= 2:
            lex.setdefault(a, "别名")
    if use_dict:
        for d in (semdict.get(ev) or []):
            if d:
                lex.setdefault(d, "词典")
    return lex


def match(ev, titles, evmeta, semdict, use_dict=True, want_hit=False):
    lex = lex_of(ev, evmeta, semdict, use_dict)
    joined = " ".join(titles)
    for x, src in lex.items():
        if x and x in joined:
            return (True, ("子串", x, src)) if want_hit else True
    for t in titles:
        for seg in re.split(r"[+/>\-、,，；; ]+", t):
            if len(seg) < 2:
                continue
            a = bigrams(seg)
            for x, src in lex.items():
                b = bigrams(x)
                if a and b and len(a & b) / min(len(a), len(b)) >= 0.6:
                    return (True, ("bigram", x, src)) if want_hit else True
    return (False, None) if want_hit else False


def main():
    art = load(ART, {}) or {}
    stocks = art.get("stocks") or {}
    events = art.get("events") or {}
    semdict = (load(SEMDICT, {}) or {}).get("events") or {}
    hist = {}
    for it in (load(HIST, {}) or {}).get("items") or []:
        c = str(it.get("code") or "")
        if c:
            hist[c] = [(d8, t) for d8, t in zip(it.get("yd_dates") or [], it.get("yd_titles") or []) if t]

    sample = [c for c in stocks if c in hist and any(t for _, t in hist.get(c) or [])]
    base = with_d = 0
    fail_rows = []
    uplift = []
    for c in sample:
        st = stocks[c]
        if st.get("history_hits", 0) > 0:
            base += 1
            with_d += 1
            continue
        titles = [t for _, t in (hist.get(c) or []) if t]
        ok_d, hit = match(st.get("event"), titles, events, semdict, True, True)
        ok_b = match(st.get("event"), titles, events, semdict, False)
        base += bool(ok_b)
        with_d += bool(ok_d)
        if ok_d and not ok_b:
            uplift.append({"code": c, "name": st.get("name"), "event": st.get("event"),
                           "hit": hit[1] if hit else "", "via": hit[0] if hit else "",
                           "lex_src": hit[2] if hit else "",
                           "title": titles[0][:60]})
        if not ok_d:
            ev = st.get("event") or ""
            has_dict = bool(semdict.get(ev))
            fail_rows.append({"code": c, "name": st.get("name"), "event": ev,
                              "dict_n": len(semdict.get(ev) or []), "dict_has": has_dict,
                              "title": titles[0][:60], "titles_n": len(titles),
                              "block_n": len((events.get(ev, {}) or {}).get("blocks") or [])})

    n = len(sample)
    pct_b = base / n if n else 0
    pct_d = with_d / n if n else 0
    by_ev = {}
    for r in fail_rows:
        by_ev.setdefault(r["event"], []).append(r)
    cat = {"dict_empty": [r for r in fail_rows if not r["dict_has"]],
           "dict_but_fail": [r for r in fail_rows if r["dict_has"]]}

    lines = []
    lines.append("# T87② 语义一致率诊断（68.4% = 145/212，阈值 70% 不动）\n")
    lines.append(f"- 生成：2026-12-21（eve）｜样本：主库 stocks ∩ 归属审计有 title = **{n}** 只")
    lines.append(f"- 裸口径算过（history_hits>0 直通 + 裸词法命中）= {base}")
    lines.append(f"- 裸词法（无事件语义词典）= {base}/{n} = **{pct_b:.1%}**")
    lines.append(f"- 现口径（含事件语义词典）= {with_d}/{n} = **{pct_d:.1%}**；词典净抬升 "
                 f"**{(with_d - base)}/{n} = +{(pct_d - pct_b) * 100:.1f}pct**")
    lines.append(f"- 距 70% 还差 **{max(0, (0.70 * n - with_d)):.0f} 条**（70% 线 = {0.70 * n:.0f} 条）\n")

    lines.append(f"## 1. 词典 uplift 明细（{len(uplift)} 条）\n")
    if uplift:
        lines.append("| 代码 | 名称 | 事件 | 命中词 | 命中方式 | 词来源 | 原 title |")
        lines.append("|---|---|---|---|---|---|---|")
        for r in uplift:
            lines.append(f"| {r['code']} | {r['name']} | {r['event']} | {r['hit']} | {r['via']} | "
                         f"{r['lex_src']} | {r['title']} |")
    else:
        lines.append("（无：词典未产生任何净 uplift）")
    lines.append("")

    lines.append(f"## 2. 缺口分布（{len(fail_rows)} 条失败，按事件）\n")
    lines.append("| 事件 | 失败数 | 词典词数 | 板块名数 | 缺口类型 |")
    lines.append("|---|---|---|---|---|")
    for ev, rs in sorted(by_ev.items(), key=lambda x: -len(x[1]))[:15]:
        r0 = rs[0]
        typ = "词典空（无词可命中）" if not r0["dict_has"] else "词典有词但未过（词域/阈值）"
        lines.append(f"| {ev} | {len(rs)} | {r0['dict_n']} | {r0['block_n']} | {typ} |")
    lines.append("")
    lines.append(f"- 词典完全为空的事件覆盖失败 **{len(cat['dict_empty'])}** 条；"
                 f"词典已配但仍失败 **{len(cat['dict_but_fail'])}** 条")
    top_empty = sorted({r['event'] for r in cat['dict_empty']})
    lines.append(f"- 词典为空的事件清单（{len(top_empty)}）：" + "、".join(top_empty[:20]))
    lines.append("")
    lines.append("## 3. 结论与动作（不改阈值）")
    need = max(0, int(round(0.70 * n - with_d)))
    lines.append(f"1. 需要再闭 **{need}** 条才到 70%。按上表，缺口集中在"
                 f"「词典空」的 {len({r['event'] for r in cat['dict_empty']})} 个事件"
                 f"（占失败 {len(cat['dict_empty'])}/{len(fail_rows) if fail_rows else 1}）。")
    lines.append("2. 词典抬升仅为 +"
                 f"{(with_d - base) / n * 100 if n else 0:.1f}pct，说明现词典覆盖面太小、"
                 "不是匹配算法问题（裸词法已 145 条靠 history_hits 与子串命中）。")
    lines.append("3. 建议动作（下周）：只为「词典空且失败 ≥3 条」的事件补词，"
                 "每事件 5–8 个行业同义词；不改 0.6 bigram 阈值、不改 70% 门。")
    lines.append("4. 记录：本次不改代码、不改阈值、不改词典（诊断页只供决策）。")
    txt = "\n".join(lines)
    with open(OUT, "w", encoding="utf-8") as f:
        f.write(txt + "\n")
    print(txt)
    print(f"\n[OK] {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
