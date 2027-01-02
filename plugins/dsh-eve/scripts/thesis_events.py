# -*- coding: utf-8 -*-
"""主线事件流（thesis events）：新闻池 → thesis/events/events_YYYY-MM.jsonl

用法：
  python thesis_events.py ingest [--date YYYY-MM-DD] [--days 7] [--max-per-day 12] [--write]
  python thesis_events.py list [--date YYYY-MM-DD]

读（只读）：D:\\股票\\学习\\新闻池.json（pool_items: title/body/time/src/concepts/key）
            D:\\股票\\学习\\thesis\\机制链库.json（chains[].keywords/boards）
写（--write）：D:\\股票\\学习\\thesis\\events\\events_YYYY-MM.jsonl（追加，按 key 去重）

事件 schema thesis-event/1：
  {event_id, date, time, type, title, summary, source, url, entities[], boards[],
   chain_hits[], surprise, evidence_level, key}
  surprise：无一致预期数据时为 null（不造数）。
  evidence_level：official（官方/公告源或标题含公告/通知/发布）| media | community
边界：只做事件归一化与打标；不做催化可交易性判定（归 eve verdict），不写命题卡。
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from collections import Counter
from datetime import datetime, timedelta

BASE = r"D:\\股票\\学习"
POOL = os.path.join(BASE, "新闻池.json")
LIB = os.path.join(BASE, "thesis", "机制链库.json")
EV_DIR = os.path.join(BASE, "thesis", "events")

OFFICIAL_SRC = ("公告", "巨潮", "交易所", "证监会", "财政部", "工信部", "发改委", "国务院", "央行", "商务部", "能源局", "科技部", "新华社", "人民财讯")
TYPE_RULES = [
    ("policy", ("国务院", "证监会", "央行", "财政部", "工信部", "发改委", "商务部", "网信办", "监管", "条例", "办法", "意见", "规划", "试点", "牌照", "立法", "政策", "通知", "征求意见")),
    ("geopolitics", ("制裁", "出口管制", "禁令", "关税", "地缘", "冲突", "军事", "军演", "袭击")),
    ("macro", ("GDP", "CPI", "PPI", "PMI", "社融", "信贷", "降息", "降准", "利率", "汇率", "外汇", "出口", "进口", "赤字", "国债", "专项债", "工业增加值", "固定资产投资")),
    ("company", ("公告", "中标", "订单", "合同", "业绩", "营收", "净利", "回购", "增持", "减持", "定增", "并购", "重组", "上市")),
    ("tech", ("发布", "上线", "量产", "突破", "研发", "大模型", "芯片", "新品", "专利")),
    ("sentiment", ("热搜", "涨停", "券商", "情绪", "游资")),
]
STRONG = ("国务院", "证监会", "央行", "财政部", "工信部", "发改委", "商务部", "网信办", "公告", "中标", "订单",
          "涨价", "出口管制", "制裁", "试点", "批复", "核准", "政策", "大模型", "发布")


def _utf8_stdout() -> None:
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:  # noqa: BLE001
        pass


def _key(title: str) -> str:
    t = re.sub(r"[\s\W_]+", "", str(title or ""))
    return t[:24]


def _load_lib():
    lib = json.load(open(LIB, encoding="utf-8"))
    chains = lib.get("chains") or []
    for ch in chains:
        ch["_kw"] = [k for k in (ch.get("keywords") or []) if k]
    return chains


def _classify(title: str) -> str:
    for t, kws in TYPE_RULES:
        if any(k in title for k in kws):
            return t
    return "industry"


def _level(src: str, title: str) -> str:
    s = str(src or "")
    if any(x in s for x in OFFICIAL_SRC) or any(x in title for x in ("公告", "通知", "发布", "批复", "征求意见")):
        return "official"
    if "公社" in s or "热搜" in s:
        return "community"
    return "media"


def _score(it: dict, hits: list) -> int:
    text = str(it.get("title") or "") + " " + str(it.get("body") or "")[:200]
    score = len(hits) * 2 + sum(1 for k in STRONG if k in text)
    if _level(it.get("src"), it.get("title")) == "official":
        score += 2
    return score


def _existing(month_file: str) -> set:
    keys = set()
    if os.path.exists(month_file):
        with open(month_file, encoding="utf-8") as f:
            for ln in f:
                ln = ln.strip()
                if not ln:
                    continue
                try:
                    keys.add(json.loads(ln).get("key"))
                except Exception:  # noqa: BLE001
                    pass
    return keys


def ingest(date: str, days: int, max_per_day: int, write: bool) -> dict:
    pool = json.load(open(POOL, encoding="utf-8"))
    items = pool.get("pool_items") or []
    chains = _load_lib()
    d_end = datetime.strptime(date, "%Y-%m-%d").date()
    d_start = d_end - timedelta(days=days - 1)
    lo, hi = d_start.isoformat(), d_end.isoformat()

    by_day = {}
    for it in items:
        day = str(it.get("time", ""))[:10]
        if not (lo <= day <= hi):
            continue
        text = " ".join([str(it.get("title") or ""), str(it.get("body") or ""),
                         " ".join(str(c) for c in (it.get("concepts") or []))])
        hits = [ch for ch in chains if any(k in text for k in ch["_kw"])]
        if not hits:
            continue
        by_day.setdefault(day, []).append((it, hits))

    out = []
    stats = {}
    for day in sorted(by_day):
        seen = set()
        cand = []
        for it, hits in by_day[day]:
            k = _key(it.get("title"))
            if not k or k in seen:
                continue
            seen.add(k)
            cand.append((_score(it, hits), it, hits))
        cand.sort(key=lambda x: (-x[0], str(x[1].get("time", ""))))
        cand = cand[:max_per_day]
        cand.sort(key=lambda x: str(x[1].get("time", "")))
        month_file = os.path.join(EV_DIR, f"events_{day[:7]}.jsonl")
        have = _existing(month_file)
        seq = 0
        n = 0
        for sc, it, hits in cand:
            title = str(it.get("title") or "").strip()[:80]
            key = _key(title)
            if key in have:
                continue
            seq += 1
            boards = []
            for ch in hits[:3]:
                for b in (ch.get("boards") or [])[:3]:
                    if b not in boards:
                        boards.append(b)
            body = re.sub(r"\s+", " ", str(it.get("body") or "")).strip()
            row = {
                "schema": "thesis-event/1",
                "event_id": f"EV-{day.replace('-', '')}-{seq:02d}",
                "date": day, "time": str(it.get("time", "")),
                "type": _classify(title),
                "title": title,
                "summary": body[:160],
                "source": str(it.get("src", "")),
                "url": None,
                "entities": [str(c) for c in (it.get("concepts") or [])][:8],
                "boards": boards[:6],
                "chain_hits": [ch.get("id") for ch in hits],
                "surprise": None,
                "evidence_level": _level(it.get("src"), title),
                "key": key,
            }
            out.append(row)
            have.add(key)
            n += 1
            if write:
                os.makedirs(EV_DIR, exist_ok=True)
                with open(month_file, "a", encoding="utf-8") as f:
                    f.write(json.dumps(row, ensure_ascii=False) + "\n")
        stats[day] = {"cand": len(cand), "new": n}

    # 汇总
    all_hits = Counter(ch for e in out for ch in e["chain_hits"])
    return {"window": [lo, hi], "events": out, "stats": stats,
            "chain_hits": dict(all_hits.most_common()), "write": write}


def main(argv=None) -> int:
    _utf8_stdout()
    ap = argparse.ArgumentParser(description="主线事件流（thesis events）")
    sub = ap.add_subparsers(dest="cmd", required=True)
    ing = sub.add_parser("ingest")
    ing.add_argument("--date", default="")
    ing.add_argument("--days", type=int, default=7)
    ing.add_argument("--max-per-day", type=int, default=12)
    ing.add_argument("--write", action="store_true")
    ls = sub.add_parser("list")
    ls.add_argument("--date", default="")
    a = ap.parse_args(argv)
    if a.cmd == "ingest":
        date = a.date or datetime.now().strftime("%Y-%m-%d")
        r = ingest(date, a.days, a.max_per_day, a.write)
        print(f"窗口 {r['window'][0]} ~ {r['window'][1]}：候选事件 {len(r['events'])} 条（{'已写' if r['write'] else '预览，加 --write 落盘'}）")
        for d, s in r["stats"].items():
            print(f"  {d}: 候选 {s['cand']} / 新写 {s['new']}")
        print("命中链 Top: " + "、".join(f"{k}×{v}" for k, v in list(r["chain_hits"].items())[:12]))
        if not a.write:
            for e in r["events"][:15]:
                print(f"  [{e['date']}] {e['event_id']} {e['type']}/{e['evidence_level']} {e['title'][:44]} ← {','.join(e['chain_hits'][:3])}")
        return 0
    # list
    d = a.date or datetime.now().strftime("%Y-%m-%d")
    mf = os.path.join(EV_DIR, f"events_{d[:7]}.jsonl")
    n = 0
    if os.path.exists(mf):
        for ln in open(mf, encoding="utf-8"):
            ln = ln.strip()
            if not ln:
                continue
            e = json.loads(ln)
            if a.date and e.get("date") != d:
                continue
            n += 1
            print(f"{e.get('date')} {e.get('event_id')} [{e.get('type')}/{e.get('evidence_level')}] {e.get('title')[:60]} | 链 {','.join(e.get('chain_hits') or [])}")
    print(f"共 {n} 条")
    return 0


if __name__ == "__main__":
    sys.exit(main())
