# -*- coding: utf-8 -*-
"""news_index.py —— 新闻池的实体倒排索引（个股 / 板块 / 行业 / 关键词）

新闻池 20 天约 5–6k 条，逐条扫关键词越来越慢。这个脚本把「新闻 → 实体」做成一次
预计算，之后按代码/板块/行业/关键词查询都是 O(1) 取列表。

实体来源（都在本地，不联网）：
  个股   ← 题材库.json 的成员（名称 → 代码，仅取 ≥3 字的名称，避免两字词误命中）
  板块   ← 题材库.json 的 254 个板块名（≥3 字）
  行业   ← 事件影响.json 的 industries[].name
  关键词 ← 新闻自带的 concepts（新闻轮询.py 已打标）+ scope=global

产物 D:\\股票\\学习\\新闻索引.json：
  { generated, pool_updated, items[{i,time,src,title,concepts,codes,boards,industries}],
    by_code{code:[i]}, by_board{name:[i]}, by_industry{name:[i]}, by_kw{kw:[i]},
    stats{items, codes, boards, industries, kws} }

用法：
  python news_index.py build
  python news_index.py find --code 688322
  python news_index.py find --board 人形机器人 --days 5
  python news_index.py find --industry 半导体 --kw 订单 --limit 8
  python news_index.py stats
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from datetime import datetime, timedelta

BASE = r"D:\股票\学习"
POOL = os.path.join(BASE, "新闻池.json")
LIB = os.path.join(BASE, "题材库.json")
IMPACT = os.path.join(BASE, "事件影响.json")
IDX = os.path.join(BASE, "新闻索引.json")

CODE_RE = re.compile(r"(?<!\d)(\d{6})(?!\d)")


def _utf8():
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:  # noqa: BLE001
        pass


def load(path: str, default=None):
    if not os.path.exists(path):
        return default
    with open(path, encoding="utf-8-sig") as f:
        return json.load(f)


def build_entities() -> tuple[dict, dict, dict, re.Pattern | None]:
    """返回 (name→code, 板块名集合, 行业名集合, 名称匹配正则)"""
    name2code: dict[str, str] = {}
    boards: set[str] = set()
    event_terms: set[str] = set()
    lib = load(LIB, {}) or {}
    for b in (lib.get("boards") or {}).values():
        nm = str(b.get("name") or "").strip()
        if len(nm) >= 3:
            boards.add(nm)
        for m in b.get("members") or []:
            n, c = str(m.get("name") or "").strip(), str(m.get("code") or "")
            if len(n) >= 3 and c and n not in name2code:
                name2code[n] = c
    # 事件名（当日事件 + 发酵榜）作为「重要关键词」：新闻挂靠事件靠它
    for fn, key in (("催化事件_盘中.json", "events"), ("事件发酵榜.json", "items")):
        d = load(os.path.join(BASE, fn), {}) or {}
        for e in d.get(key) or []:
            nm = str(e.get("title") or "").strip()
            if len(nm) >= 3:
                event_terms.add(nm)
    industries: set[str] = set()
    imp = load(IMPACT, {}) or {}
    for ind in imp.get("industries") or []:
        nm = str(ind.get("name") or "").strip()
        if len(nm) >= 2:
            industries.add(nm)

    # 名称正则：长名优先，避免「中际旭创」被「旭创」截断
    names = sorted(name2code, key=len, reverse=True)
    pat = None
    if names:
        try:
            pat = re.compile("|".join(re.escape(x) for x in names))
        except re.error:
            pat = None
    return name2code, boards, industries, pat, event_terms


GENERIC_NAMES = {"机器人"}   # 300024 简称就是「机器人」，会命中所有机器人新闻


def _drop_generic(recs, by_code, name2code):
    """剔除通用名与离群实体：一个代码命中量 >=4x 第二名且 >=25 条 -> 视为通用词污染。

    实测：300024（机器人）45/1000，第二名 8 条。不做这步，按代码查全是噪音。
    """
    drop = set()
    for nm, c in name2code.items():
        if nm in GENERIC_NAMES:
            drop.add(c)
    cnt = sorted(((c, len(v)) for c, v in by_code.items()), key=lambda x: -x[1])
    if cnt:
        top_c, top_n = cnt[0]
        second = cnt[1][1] if len(cnt) > 1 else 0
        if top_n >= 25 and top_n >= 4 * max(second, 1):
            drop.add(top_c)
    if drop:
        for r in recs:
            r["codes"] = [c for c in r["codes"] if c not in drop]
        for c in drop:
            by_code.pop(c, None)
    return drop


def build(pool_path: str = POOL, out: str = IDX) -> dict:
    pool = load(pool_path, {}) or {}
    items = pool.get("pool_items") or []
    name2code, board_set, ind_set, pat, event_terms = build_entities()
    board_pat = re.compile("|".join(re.escape(x) for x in sorted(board_set, key=len, reverse=True))) if board_set else None
    ind_pat = re.compile("|".join(re.escape(x) for x in sorted(ind_set, key=len, reverse=True))) if ind_set else None
    evt_pat = re.compile("|".join(re.escape(x) for x in sorted(event_terms, key=len, reverse=True))) if event_terms else None

    recs, by_code, by_board, by_industry, by_kw = [], {}, {}, {}, {}
    for i, it in enumerate(items):
        title = str(it.get("title") or "")
        body = str(it.get("body") or "")
        text = title + " " + body
        codes, names, bds, inds = [], [], [], []
        for c in CODE_RE.findall(text):
            if c not in codes:
                codes.append(c)
        if pat:
            for m in pat.finditer(text):
                nm = m.group(0)
                c = name2code.get(nm)
                if c and c not in codes:
                    codes.append(c)
                if nm not in names:
                    names.append(nm)
        if board_pat:
            for m in board_pat.finditer(text):
                if m.group(0) not in bds:
                    bds.append(m.group(0))
        if ind_pat:
            for m in ind_pat.finditer(text):
                if m.group(0) not in inds:
                    inds.append(m.group(0))
        kws = [str(k) for k in (it.get("concepts") or [])]
        if str(it.get("scope") or "") == "global" and "海外" not in kws:
            kws.append("海外")
        if evt_pat:
            for m in evt_pat.finditer(text):
                if m.group(0) not in kws:
                    kws.append(m.group(0))
        recs.append({"i": i, "time": it.get("time"), "src": it.get("src"), "title": title,
                     "concepts": kws, "codes": codes, "names": names,
                     "boards": bds, "industries": inds})
        for c in codes:
            by_code.setdefault(c, []).append(i)
        for b in bds:
            by_board.setdefault(b, []).append(i)
        for n in inds:
            by_industry.setdefault(n, []).append(i)
        for k in kws:
            by_kw.setdefault(k, []).append(i)

    dropped = _drop_generic(recs, by_code, name2code)
    doc = {
        "generated": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "pool_updated": pool.get("updated") or "",
        "policy": "20 天保留；索引随池重建",
        "items": recs,
        "by_code": by_code, "by_board": by_board,
        "by_industry": by_industry, "by_kw": by_kw,
        "stats": {"items": len(recs), "codes": len(by_code), "boards": len(by_board),
                  "industries": len(by_industry), "kws": len(by_kw),
                  "name_dict": len(name2code), "board_dict": len(board_set),
                  "event_dict": len(event_terms),
                  "dropped_generic": sorted(dropped)},
    }
    tmp = out + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, out)
    return doc


def ensure(out: str = IDX) -> dict | None:
    """索引缺失或落后于新闻池时自动重建（供 eve.py find 复用）"""
    pool = load(POOL, {}) or {}
    doc = load(out)
    if doc and doc.get("pool_updated") == (pool.get("updated") or ""):
        return doc
    return build(POOL, out)


def query(doc: dict, code="", board="", industry="", kw="", days: int = 0, limit: int = 10) -> list[dict]:
    sets = []
    if code:
        sets.append(set(doc["by_code"].get(str(code), [])))
    if board:
        sets.append(set(doc["by_board"].get(board, [])))
    if industry:
        sets.append(set(doc["by_industry"].get(industry, [])))
    if kw:
        sets.append(set(doc["by_kw"].get(kw, [])))
    if not sets:
        return []
    hits = set.intersection(*sets) if len(sets) > 1 else sets[0]
    recs = [doc["items"][i] for i in sorted(hits)]
    if days:
        cutoff = (datetime.now() - timedelta(days=days)).strftime("%Y-%m-%d %H:%M:%S")
        recs = [r for r in recs if str(r.get("time") or "") >= cutoff]
    recs.sort(key=lambda r: str(r.get("time") or ""), reverse=True)
    return recs[:limit]


def main(argv: list[str]) -> int:
    _utf8()
    ap = argparse.ArgumentParser(prog="news_index")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("build", help="重建索引")
    p = sub.add_parser("find", help="按实体查询新闻")
    p.add_argument("--code", default="")
    p.add_argument("--board", default="")
    p.add_argument("--industry", default="")
    p.add_argument("--kw", default="")
    p.add_argument("--days", type=int, default=0)
    p.add_argument("--limit", type=int, default=10)
    sub.add_parser("stats", help="索引概览")
    a = ap.parse_args(argv)

    if a.cmd == "build":
        doc = build()
        st = doc["stats"]
        print(f"[ok] {IDX}")
        print(f"     新闻 {st['items']} 条｜代码索引 {st['codes']}｜板块 {st['boards']}｜"
              f"行业 {st['industries']}｜关键词 {st['kws']}")
        print(f"     词表：股票名 {st['name_dict']}｜板块名 {st['board_dict']}")
        return 0
    doc = ensure()
    if not doc:
        print("[错误] 新闻池为空，无法建索引")
        return 2
    if a.cmd == "stats":
        st = doc["stats"]
        print(f"索引 {doc['generated']}｜池 {doc['pool_updated']}")
        print(f"  新闻 {st['items']}｜代码 {st['codes']}｜板块 {st['boards']}｜"
              f"行业 {st['industries']}｜关键词 {st['kws']}")
        top = sorted(doc["by_board"].items(), key=lambda x: -len(x[1]))[:5]
        print("  板块提及 Top5：" + "、".join(f"{k}({len(v)})" for k, v in top))
        return 0
    hits = query(doc, a.code, a.board, a.industry, a.kw, a.days, a.limit)
    cond = " ".join(x for x in (f"code={a.code}" if a.code else "",
                                f"board={a.board}" if a.board else "",
                                f"industry={a.industry}" if a.industry else "",
                                f"kw={a.kw}" if a.kw else "") if x)
    if not hits:
        print(f"[无命中] {cond}")
        return 0
    print(f"[{cond}] 命中 {len(hits)} 条（最多显示 {a.limit}）：")
    for r in hits:
        tag = "/".join((r["names"] or [])[:2] + (r["boards"] or [])[:2])
        print(f"  {r['time']} [{r['src']}] {r['title'][:62]}")
        if tag:
            print(f"     {tag}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
