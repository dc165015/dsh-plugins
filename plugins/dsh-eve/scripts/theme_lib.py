# -*- coding: utf-8 -*-
"""theme_lib.py —— 本地题材库：板块列表 + 成分股（含归属原因）

数据来源（用户从 TDX数据工具 v2.63 导出，utf-8-sig，双 BOM）：
  板块列表_YYYYMMDD_HHMMSS.csv   ID,名称,热度,涨停家数,热度增量,涨幅%
  题材成分股_YYYYMMDD_HHMMSS.csv 题材ID,题材名称,一级分类ID/名称,二级分类ID/名称,个股人气,股票代码,股票名称,逻辑说明

产出：D:\\股票\\学习\\题材库.json
  { generated, source, expires_at, stats,
    boards{id:{name,heat,zt,pct,members[{code,name,pop,cat1,cat2,logic}]}},
    by_code{code:[{board,board_id,pop,cat1,logic}]} }

为什么要有它：
  - 事件 → 板块 → 成员 的第三种来源（引擎当日簇之外的历史题材归属）
  - `逻辑说明` 是归属原因，评论个股时可直接引用，不用现编
  - `个股人气` 是板块内相对关注度，可作龙头/中军的辅助排序（不是成交量，别当资金用）

用法：
  python theme_lib.py build --board <板块列表.csv> --stock <题材成分股.csv>
  python theme_lib.py code 688322
  python theme_lib.py board 人形机器人
  python theme_lib.py match 人形机器人
  python theme_lib.py stale

过期：导出日 + --valid-days（默认 60 天）。过期后先重导 CSV 再 build；
      没有 CSV 时按《系统运维手册》"题材库刷新"一节去通达信取。
"""
from __future__ import annotations

import argparse
import csv
import io
import json
import os
import sys
from datetime import datetime, timedelta

BASE = r"D:\股票\学习"
LIB = os.path.join(BASE, "题材库.json")
LOGIC_MAX = 300


def _utf8():
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:  # noqa: BLE001
        pass


def _rows(path: str) -> list[dict]:
    raw = io.open(path, encoding="utf-8-sig").read().lstrip("\ufeff")
    return list(csv.DictReader(io.StringIO(raw)))


def _code(s) -> str:
    d = "".join(ch for ch in str(s or "") if ch.isdigit())
    return d.zfill(6)[:6] if d else ""


def _int(x) -> int:
    try:
        return int(float(str(x).strip() or 0))
    except ValueError:
        return 0


def _float(x) -> float:
    try:
        return float(str(x).strip() or 0)
    except ValueError:
        return 0.0


def _exported_at(*paths: str) -> str:
    """从文件名 `..._YYYYMMDD_HHMMSS.csv` 反推导出时间"""
    for p in paths:
        stem = os.path.basename(p)
        digits = "".join(ch for ch in stem if ch.isdigit())
        if len(digits) >= 14:
            s = digits[-14:]
            try:
                return datetime.strptime(s, "%Y%m%d%H%M%S").strftime("%Y-%m-%d %H:%M:%S")
            except ValueError:
                continue
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def build(board_csv: str, stock_csv: str, out: str = LIB, valid_days: int = 60) -> dict:
    boards = {}
    for r in _rows(board_csv):
        bid = str(r.get("ID") or "").strip()
        name = str(r.get("名称") or "").strip()
        if not bid or not name:
            continue
        boards[bid] = {"name": name, "heat": _int(r.get("热度")), "zt": _int(r.get("涨停家数")),
                       "heat_delta": _int(r.get("热度增量")), "pct": _float(r.get("涨幅%")),
                       "members": []}
    by_code: dict[str, list] = {}
    seen = set()
    for r in _rows(stock_csv):
        bid = str(r.get("题材ID") or "").strip()
        code = _code(r.get("股票代码"))
        b = boards.get(bid)
        if not b or not code:
            continue
        key = (bid, code)
        if key in seen:
            continue
        seen.add(key)
        logic = str(r.get("逻辑说明") or "").strip()[:LOGIC_MAX]
        m = {"code": code, "name": str(r.get("股票名称") or "").strip(),
             "pop": _int(r.get("个股人气")),
             "cat1": str(r.get("一级分类名称") or "").strip(),
             "cat2": str(r.get("二级分类名称") or "").strip(),
             "logic": logic}
        b["members"].append(m)
        by_code.setdefault(code, []).append({"board": b["name"], "board_id": bid,
                                             "pop": m["pop"], "cat1": m["cat1"], "logic": logic})
    for b in boards.values():
        b["members"].sort(key=lambda x: -x["pop"])
    for lst in by_code.values():
        lst.sort(key=lambda x: -x["pop"])
    exported = _exported_at(board_csv, stock_csv)
    exp = (datetime.strptime(exported, "%Y-%m-%d %H:%M:%S")
           + timedelta(days=valid_days)).strftime("%Y-%m-%d")
    doc = {
        "generated": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "source": {"board_csv": board_csv, "stock_csv": stock_csv,
                   "exported_at": exported, "tool": "TDX数据工具 v2.63"},
        "expires_at": exp,
        "stats": {"boards": len(boards), "codes": len(by_code),
                  "rows": sum(len(b["members"]) for b in boards.values())},
        "boards": boards,
        "by_code": by_code,
    }
    tmp = out + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, out)
    return doc


def load(path: str = LIB) -> dict | None:
    if not os.path.exists(path):
        return None
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def lcs(a: str, b: str) -> int:
    if not a or not b:
        return 0
    best = 0
    prev = [0] * (len(b) + 1)
    for i in range(1, len(a) + 1):
        cur = [0] * (len(b) + 1)
        for j in range(1, len(b) + 1):
            if a[i - 1] == b[j - 1]:
                cur[j] = prev[j - 1] + 1
                best = max(best, cur[j])
        prev = cur
    return best


def match_boards(doc: dict, text: str, limit: int = 6) -> list[dict]:
    out = []
    for bid, b in doc["boards"].items():
        name = b["name"]
        ns = lcs(name, text)
        cats = {m["cat1"] for m in b["members"]} | {m["cat2"] for m in b["members"]}
        cat_hit = next((c for c in cats if len(c) >= 3 and c in text), None)
        score = ns * 2 + (3 if cat_hit else 0)
        need = 4 if len(name) >= 3 else 6
        if score >= need:
            out.append({"id": bid, "name": name, "score": score, "zt": b["zt"], "heat": b["heat"],
                        "matched_by": (f"名称命中「{name}」" if ns >= 2 else f"分类命中「{cat_hit}」"),
                        "members": b["members"][:limit]})
    out.sort(key=lambda x: (-x["score"], -x["heat"]))
    return out[:limit]


def stale_days(doc: dict) -> tuple[int, str]:
    exp = doc.get("expires_at") or ""
    gen = doc.get("source", {}).get("exported_at") or doc.get("generated") or ""
    try:
        d = (datetime.strptime(exp, "%Y-%m-%d") - datetime.now()).days
    except ValueError:
        d = -9999
    return d, gen


# ------------------------------------------------------------------ CLI
def main(argv: list[str]) -> int:
    _utf8()
    ap = argparse.ArgumentParser(prog="theme_lib")
    ap.add_argument("--lib", default=LIB)
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("build", help="CSV → 题材库.json")
    p.add_argument("--board", required=True)
    p.add_argument("--stock", required=True)
    p.add_argument("--valid-days", type=int, default=60)

    p = sub.add_parser("code", help="代码属于哪些板块")
    p.add_argument("code")
    p.add_argument("--limit", type=int, default=10)

    p = sub.add_parser("board", help="板块成分（按人气）")
    p.add_argument("name")
    p.add_argument("--limit", type=int, default=15)

    p = sub.add_parser("match", help="事件/文本 → 相关板块")
    p.add_argument("text")
    p.add_argument("--limit", type=int, default=6)

    sub.add_parser("stale", help="题材库是否过期")

    a = ap.parse_args(argv)
    if a.cmd == "build":
        doc = build(a.board, a.stock, a.lib, a.valid_days)
        print(f"[ok] {a.lib}")
        print(f"     板块 {doc['stats']['boards']}｜股票 {doc['stats']['codes']}｜归属 {doc['stats']['rows']} 条")
        print(f"     导出于 {doc['source']['exported_at']}｜有效期至 {doc['expires_at']}")
        return 0

    doc = load(a.lib)
    if not doc:
        print(f"[错误] 找不到题材库 {a.lib}；先跑 build（参数见 --help）")
        return 2

    if a.cmd == "stale":
        d, gen = stale_days(doc)
        doc["boards"] = {}
        if d == -9999:
            print("[警告] 题材库缺少 expires_at，无法判断新鲜度")
            return 2
        if d < 0:
            print(f"[过期] 已过期 {-d} 天｜导出 {gen}｜有效期至 {doc['expires_at']}")
            print("       处置：重新导出两个 CSV → python theme_lib.py build ...")
            return 1
        print(f"[有效] 导出 {gen}｜有效期至 {doc['expires_at']}｜剩 {d} 天")
        return 0

    if a.cmd == "code":
        code = _code(a.code)
        rows = (doc["by_code"].get(code) or [])[: a.limit]
        if not rows:
            print(f"{code} 不在题材库（{doc['stats']['codes']} 只覆盖范围内）")
            return 0
        print(f"{code} 归属 {len(doc['by_code'][code])} 个题材板块：")
        for r in rows:
            print(f"  {r['board']}｜人气 {r['pop']}｜{r['cat1'] or '-'}")
            if r["logic"]:
                print(f"     {r['logic'][:90]}")
        return 0

    if a.cmd == "board":
        b = next((v for v in doc["boards"].values() if v["name"] == a.name), None) or \
            next((v for v in doc["boards"].values() if a.name and a.name in v["name"]), None)
        if not b:
            print(f"[未找到] 板块 {a.name}；可用 match 找相近名")
            return 0
        print(f"板块 {b['name']}｜涨停 {b['zt']}｜热度 {b['heat']}｜涨幅 {b['pct']}%｜成员 {len(b['members'])}")
        for m in b["members"][: a.limit]:
            print(f"  {m['code']} {m['name']:<6} 人气 {m['pop']:>6}｜{m['cat1'] or '-'}")
            if m["logic"]:
                print(f"     {m['logic'][:80]}")
        return 0

    if a.cmd == "match":
        hits = match_boards(doc, a.text, a.limit)
        if not hits:
            print(f"「{a.text}」未匹配到题材库板块（可考虑新建事件）")
            return 0
        print(f"「{a.text}」→ {len(hits)} 个相关板块：")
        for h in hits:
            names = "、".join(m["name"] for m in h["members"][:5])
            print(f"  {h['name']}（{h['matched_by']}｜热度 {h['heat']}｜涨停 {h['zt']}）")
            print(f"     成分前 5：{names}")
        return 0
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
