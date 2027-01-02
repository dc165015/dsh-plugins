#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""事件发酵榜阈值校准器（dev 资产）

用途：把「事件发酵榜阈值 70/50 是拍出来的」这件事变成可复算的校准流程。
      攒够 N 个交易日后跑一次，回答三件事：
        1. score 分桶后，次日/后3日期望是否单调上升
        2. 「可买 / 观察 / 回避」三档的期望是否显著分层
        3. 若把「可买」门槛从 70 调到别的数，命中率/信号数怎么变

另外做两件配套审计：
        4. 关键字段（io / eval_verdict / main_za）缺失率 —— 缺的字段不该参与评分
        5. 打板四象限（main_za 正负 × seal_flow 高低）的次日溢价

用法：
    python calibrate.py                 # 只读，输出报告到 事件发酵榜_校准报告.md
    python calibrate.py --min-days 10   # 样本不足时在报告开头显著标注
    python calibrate.py --json          # 额外输出机器可读摘要

设计约束（dev 规程）：
  - 阈值全部标 [待校准]，本脚本本身不修改任何业务参数
  - 样本不足时如实说「不足以定论」，不给伪结论
  - 只用本地数据：事件发酵榜_历史.csv / 打板观察_历史.csv / 通达信日线
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import statistics
import struct
from collections import defaultdict
from datetime import datetime

BASE = r"D:\股票\学习"
TDX = r"D:\通达信\通达信AI测试版v7.82_20261127"
HIST = os.path.join(BASE, "事件发酵榜_历史.csv")
DBOARD = os.path.join(BASE, "打板观察_历史.csv")
REPORT = os.path.join(BASE, "事件发酵榜_校准报告.md")

SCORE_BUCKETS = [(0, 40, "<40"), (40, 50, "40-50"), (50, 60, "50-60"),
                 (60, 70, "60-70"), (70, 101, "≥70")]
VERDICTS = ["可买", "观察", "回避"]


# ---------------- 日线读取 ----------------
def _sub(code: str) -> str:
    if code.startswith(("6", "9")):
        return "sh"
    return "sz" if code.startswith(("0", "3")) else "bj"


def day_bars(code: str) -> list[tuple[int, float, float, float]]:
    """[(YYYYMMDD, close, high, low)] 升序"""
    sub = _sub(code)
    fp = os.path.join(TDX, "vipdoc", sub, "lday", f"{sub}{code}.day")
    out = []
    try:
        with open(fp, "rb") as f:
            raw = f.read()
    except OSError:
        return out
    for i in range(0, len(raw) // 32 * 32, 32):
        # .day 布局：date, open, high, low, close（均为 int×100）, amount(float), vol, reserved
        d, _o, h, l, c, _a, _v, _r = struct.unpack("<IIIIIfII", raw[i:i + 32])
        if d < 19900000:
            continue
        out.append((d, c / 100, h / 100, l / 100))
    out.sort()
    return out


def forward(bars: list[tuple[int, float, float, float]], date: str):
    """返回 (next1_ret, next3_ret, max_dd) 或 None"""
    try:
        d0 = int(date.replace("-", ""))
    except ValueError:
        return None
    idx = None
    for i, b in enumerate(bars):
        if b[0] <= d0:
            idx = i
        else:
            break
    if idx is None or idx + 1 >= len(bars):
        return None
    base = bars[idx][1]
    if base <= 0:
        return None
    n1 = bars[idx + 1][1] / base - 1
    n3 = (bars[idx + 3][1] / base - 1) if idx + 3 < len(bars) else None
    lows = [b[3] for b in bars[idx + 1: idx + 4]]
    dd = (min(lows) / base - 1) if lows else None
    return n1 * 100, (n3 * 100 if n3 is not None else None), (dd * 100 if dd is not None else None)


# ---------------- 统计 ----------------
def spearman(xs: list[float], ys: list[float]) -> float | None:
    if len(xs) < 5:
        return None

    def ranks(v):
        order = sorted(range(len(v)), key=lambda i: v[i])
        r = [0.0] * len(v)
        i = 0
        while i < len(order):
            j = i
            while j + 1 < len(order) and v[order[j + 1]] == v[order[i]]:
                j += 1
            avg = (i + j) / 2 + 1
            for k in range(i, j + 1):
                r[order[k]] = avg
            i = j + 1
        return r

    rx, ry = ranks(xs), ranks(ys)
    mx, my = statistics.mean(rx), statistics.mean(ry)
    num = sum((a - mx) * (b - my) for a, b in zip(rx, ry))
    den = (sum((a - mx) ** 2 for a in rx) * sum((b - my) ** 2 for b in ry)) ** 0.5
    return (num / den) if den else None


def pct(x) -> str:
    return "—" if x is None else f"{x:+.2f}%"


def rate(x) -> str:
    return "—" if x is None else f"{x * 100:.0f}%"


# ---------------- 主流程 ----------------
def load_rows() -> list[dict]:
    try:
        with open(HIST, encoding="utf-8-sig") as f:
            return list(csv.DictReader(f))
    except OSError:
        return []


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--min-days", type=int, default=10)
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()

    rows = load_rows()
    if not rows:
        print("没有 事件发酵榜_历史.csv，无法校准")
        return 2
    days = sorted({r["date"] for r in rows})
    n_days = len(days)

    # 附上未来收益
    cache: dict[str, list] = {}
    recs = []
    for r in rows:
        code = (r.get("top1_code") or "").strip()
        if not code:
            continue
        if code not in cache:
            cache[code] = day_bars(code)
        fw = forward(cache[code], r["date"])
        if not fw:
            continue
        n1, n3, dd = fw
        try:
            score = float(r.get("score") or 0)
        except ValueError:
            continue
        recs.append({"date": r["date"], "title": r.get("title", ""), "score": score,
                     "verdict": r.get("verdict", ""), "n1": n1, "n3": n3, "dd": dd,
                     "io": r.get("io", ""), "eval_verdict": r.get("eval_verdict", ""),
                     "main_za": r.get("main_za", "")})

    L = []
    L.append("# 事件发酵榜阈值校准报告\n")
    L.append(f"- 生成时间：{datetime.now():%Y-%m-%d %H:%M}")
    L.append(f"- 样本：{n_days} 个交易日 / {len(rows)} 条记录 / 可算未来收益 {len(recs)} 条")
    if n_days < args.min_days:
        L.append(f"\n> ⚠ **样本不足**：要求 {args.min_days} 个交易日，当前只有 {n_days} 个。")
        L.append("> 下面的数字只能作为**方向性观察**，不足以改阈值。\n")

    # 1) 分桶
    L.append("\n## 1. score 分桶\n")
    L.append("| 分数区间 | 样本 | 次日平均 | 次日胜率 | 后3日平均 | 回撤中位 |")
    L.append("| --- | ---: | ---: | ---: | ---: | ---: |")
    for lo, hi, label in SCORE_BUCKETS:
        g = [x for x in recs if lo <= x["score"] < hi]
        if not g:
            L.append(f"| {label} | 0 | — | — | — | — |")
            continue
        n1s = [x["n1"] for x in g]
        n3s = [x["n3"] for x in g if x["n3"] is not None]
        dds = [x["dd"] for x in g if x["dd"] is not None]
        L.append(f"| {label} | {len(g)} | {pct(statistics.mean(n1s))} | "
                 f"{rate(sum(1 for v in n1s if v > 0) / len(n1s))} | "
                 f"{pct(statistics.mean(n3s) if n3s else None)} | "
                 f"{pct(statistics.median(dds) if dds else None)} |")

    # 2) verdict 分组
    L.append("\n## 2. 三档判定对比\n")
    L.append("| 判定 | 样本 | 次日平均 | 次日胜率 | 后3日平均 |")
    L.append("| --- | ---: | ---: | ---: | ---: |")
    for v in VERDICTS:
        g = [x for x in recs if x["verdict"] == v]
        if not g:
            L.append(f"| {v} | 0 | — | — | — |")
            continue
        n1s = [x["n1"] for x in g]
        n3s = [x["n3"] for x in g if x["n3"] is not None]
        L.append(f"| {v} | {len(g)} | {pct(statistics.mean(n1s))} | "
                 f"{rate(sum(1 for v in n1s if v > 0) / len(n1s))} | "
                 f"{pct(statistics.mean(n3s) if n3s else None)} |")

    # 3) 阈值回测
    L.append("\n## 3. 「可买」门槛回测\n")
    L.append("| 门槛 | 信号数 | 次日平均 | 次日胜率 |")
    L.append("| ---: | ---: | ---: | ---: |")
    for t in (55, 60, 65, 70, 75, 80):
        g = [x for x in recs if x["score"] >= t]
        if not g:
            L.append(f"| ≥{t} | 0 | — | — |")
            continue
        n1s = [x["n1"] for x in g]
        L.append(f"| ≥{t} | {len(g)} | {pct(statistics.mean(n1s))} | "
                 f"{rate(sum(1 for v in n1s if v > 0) / len(n1s))} |")

    # 4) 排序能力
    rho = spearman([x["score"] for x in recs], [x["n1"] for x in recs])
    L.append("\n## 4. 排序能力（score vs 次日涨幅）\n")
    L.append(f"- Spearman ρ = **{'—' if rho is None else f'{rho:+.3f}'}**"
             f"（样本 {len(recs)}；<5 条不计算）")

    # 5) 字段缺失审计
    L.append("\n## 5. 字段可用性审计\n")
    L.append("| 字段 | 非空率 | 结论 |")
    L.append("| --- | ---: | --- |")
    for f in ("io", "eval_verdict", "main_za"):
        ok = sum(1 for r in rows if str(r.get(f) or "").strip())
        ratio = ok / len(rows) if rows else 0
        verdict = "可用" if ratio >= 0.8 else ("部分可用" if ratio >= 0.4 else "**不可用**")
        L.append(f"| {f} | {ratio * 100:.0f}% | {verdict} |")

    # 6) 打板四象限
    L.append("\n## 6. 打板四象限（主力净额 × 封流比）\n")
    try:
        with open(DBOARD, encoding="utf-8-sig") as f:
            drows = list(csv.DictReader(f))
    except OSError:
        drows = []
    if not drows:
        L.append("_没有 打板观察_历史.csv 数据，跳过_")
    else:
        vals = []
        for r in drows:
            code = (r.get("code") or "").strip()
            try:
                za = float(r.get("main_za"))
                sf = float(r.get("seal_flow") or 0)
            except (TypeError, ValueError):
                continue
            bars = cache.get(code) or day_bars(code)
            cache[code] = bars
            fw = forward(bars, r["date"])
            if not fw:
                continue
            # 次日开盘溢价：需要 open 字段，day_bars 未存，退回用次日收盘近似
            vals.append({"za": za, "sf": sf, "n1": fw[0]})
        if not vals:
            L.append("_样本无有效未来收益_")
        else:
            sf_mid = statistics.median([v["sf"] for v in vals])
            L.append(f"封流比中位 = {sf_mid:.2f}%（分组用此中位）\n")
            L.append("| 组 | 样本 | 次日平均 | 次日胜率 |")
            L.append("| --- | ---: | ---: | ---: |")
            for zl in ("主力≥0", "主力<0"):
                for sl in ("封流高", "封流低"):
                    g = [v for v in vals
                         if ((v["za"] >= 0) == (zl == "主力≥0"))
                         and ((v["sf"] >= sf_mid) == (sl == "封流高"))]
                    if not g:
                        L.append(f"| {zl} + {sl} | 0 | — | — |")
                        continue
                    n1s = [v["n1"] for v in g]
                    L.append(f"| {zl} + {sl} | {len(g)} | {pct(statistics.mean(n1s))} | "
                             f"{rate(sum(1 for x in n1s if x > 0) / len(n1s))} |")

    # 结论
    L.append("\n## 7. 结论与建议\n")
    if n_days < args.min_days:
        L.append(f"- **当前不能改阈值**：样本 {n_days}/{args.min_days} 个交易日。")
        L.append(f"- 建议：继续每日落盘，攒到 {args.min_days} 天后再跑本脚本。")
    else:
        L.append("- 按第 2 节三档期望差异、第 3 节门槛回测选择阈值；")
        L.append("- 改动前须人工确认，本脚本**不自动修改** 事件发酵.py 的任何参数。")
    L.append("\n---\n_本报告由 dsh-dev/scripts/calibrate.py 生成；阈值 70/50 仍为 [待校准]。_")

    txt = "\n".join(L) + "\n"
    with open(REPORT, "w", encoding="utf-8") as f:
        f.write(txt)
    print(txt[:1600])
    print(f"...\n已写 {REPORT}")

    if args.json:
        summary = {"days": n_days, "rows": len(rows), "priced": len(recs),
                   "spearman": rho,
                   "insufficient": n_days < args.min_days}
        js = os.path.join(BASE, "事件发酵榜_校准摘要.json")
        json.dump(summary, open(js, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        print("已写", js)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
