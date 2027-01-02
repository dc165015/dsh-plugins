# -*- coding: utf-8 -*-
"""catalyst-eval 校准器（纯标准库）

把 TA台账_结果.csv 里的前瞻收益按维度分桶，回答一个问题：
**本技能的判定到底准不准，该动哪一条阈值？**

用法：
    python calibrate.py --ledger "D:/股票/学习/TA台账_结果.csv"
    python calibrate.py --ledger 结果.csv --by state,zt_tier --min-n 20
    python calibrate.py --ledger 结果.csv --json

规则（写死在代码里，防止自我欺骗）：
  - 每个桶 n < --min-n（默认 20）只报数、不给建议；
  - 只有「均值超额 < 0 且 n ≥ 20」才建议收紧；
  - 只有「均值超额 > 0 且胜率 ≥ 55% 且 n ≥ 20」才建议放宽；
  - 建议永远是"改一处、写 CHANGELOG、回放 3 例"，不是自动改 SKILL.md。

台账列（TA评估台账.py 产物）：date, code, name, action, confidence, risk, state, theme,
note, act, entry_date, entry_px, status, ret{3,5,8,10}, exc{3,5,8,10}, mdd, mfe
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import statistics
import sys
from collections import defaultdict

HORIZONS = (3, 5, 8, 10)
DIMS = ("action", "state", "risk", "theme", "confidence")


def fnum(x):
    try:
        v = float(str(x).strip())
        return v
    except (TypeError, ValueError):
        return None


def load(path: str):
    if not os.path.exists(path):
        print(f"[错误] 找不到台账 {path}")
        return None
    rows = []
    with open(path, encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f):
            rec = {k: (v or "").strip() for k, v in r.items() if k}
            for h in HORIZONS:
                rec[f"ret{h}"] = fnum(rec.get(f"ret{h}"))
                rec[f"exc{h}"] = fnum(rec.get(f"exc{h}"))
            rows.append(rec)
    return rows


def stats(rows: list[dict], h: int) -> dict:
    ex = [r[f"exc{h}"] for r in rows if r.get(f"exc{h}") is not None]
    ret = [r[f"ret{h}"] for r in rows if r.get(f"ret{h}") is not None]
    if not ex:
        return {"n": 0}
    win = sum(1 for v in ex if v > 0) / len(ex)
    return {
        "n": len(ex),
        "mean_exc": statistics.mean(ex),
        "median_exc": statistics.median(ex),
        "win": win,
        "std": statistics.pstdev(ex) if len(ex) > 1 else 0.0,
        "mean_ret": statistics.mean(ret) if ret else None,
    }


def fmt(rows: list[dict], label: str, min_n: int, out: list) -> None:
    line = {"bucket": label, "horizons": {}}
    cells = []
    verdicts = []
    for h in HORIZONS:
        s = stats(rows, h)
        line["horizons"][h] = s
        if s["n"] == 0:
            cells.append("—")
            continue
        cells.append(f"{s['mean_exc']:+.2f}% / {s['win']*100:.0f}% (n={s['n']})")
        if s["n"] >= min_n:
            if s["mean_exc"] < 0:
                verdicts.append((h, "收紧"))
            elif s["win"] >= 0.55 and s["mean_exc"] > 0:
                verdicts.append((h, "可放宽"))
    line["suggest"] = [f"d{h}:{v}" for h, v in verdicts]
    out.append(line)
    flag = "  ← 建议 " + ", ".join(f"{v}({h}日)" for h, v in verdicts) if verdicts else ""
    short = " | ".join(f"d{h}:{c}" for h, c in zip(HORIZONS, cells))
    print(f"{label}  {short}{flag}")


def main(argv: list[str]) -> int:
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:  # noqa: BLE001
        pass
    ap = argparse.ArgumentParser()
    ap.add_argument("--ledger", default=r"D:/股票/学习/TA台账_结果.csv")
    ap.add_argument("--by", default="action,state", help=f"分组维度，逗号分隔：{','.join(DIMS)}")
    ap.add_argument("--min-n", type=int, default=20)
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args(argv)

    rows = load(args.ledger)
    if rows is None:
        return 1
    usable = [r for r in rows if any(r.get(f"exc{h}") is not None for h in HORIZONS)]
    print(f"台账 {args.ledger}")
    print(f"总行 {len(rows)}｜有前瞻收益 {len(usable)}｜最小样本 {args.min_n}")
    if not usable:
        print("\n[提示] 还没有成熟样本（ret/exc 全空）。先跑 TA评估台账.py 让样本成熟再校准。")
        return 0

    print(f"\n{'桶':<20}d3 | d5 | d8 | d10（均值超额/胜率/n）")
    print("-" * 100)
    out: list[dict] = []
    fmt(usable, "全部", args.min_n, out)

    dims = [d.strip() for d in args.by.split(",") if d.strip() in DIMS]
    for dim in dims:
        groups = defaultdict(list)
        for r in usable:
            groups[r.get(dim) or "(空)"].append(r)
        print(f"\n— 按 {dim} —")
        for k in sorted(groups, key=lambda x: -len(groups[x])):
            fmt(groups[k], f"{dim}={k}（{len(groups[k])}）", args.min_n, out)

    print("\n桶 = 维度取值；每格 = 该周期均值超额 / 胜率 / 样本数")
    print("d3/d5/d8/d10 = 持有 3/5/8/10 个交易日的超额收益（相对中证 1000）。")
    print(f"n<{args.min_n} 的桶只报数不建议；建议只是方向，改动须按 SKILL.md §14 的流程走。")

    if args.json:
        print("\n" + json.dumps(out, ensure_ascii=False, default=str, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
