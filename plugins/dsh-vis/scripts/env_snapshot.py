# -*- coding: utf-8 -*-
"""vis · 本地环境快照（读 环境读数_历史.csv，输出当前读数、分位档位与仓位上限建议）

用法：
  python env_snapshot.py                     # 人读
  python env_snapshot.py --json              # 机器读
  python env_snapshot.py --dir D:\\股票\\学习   # 指定数据目录

数据目录优先级：--dir > 环境变量 VIS_DATA_DIR > D:\\股票\\学习
缺文件或缺列时输出 "missing"，**不编造读数**。

口径来源：交易方法论_总纲_v0.2 第二章（260 日滚动分位，禁绝对值）。
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import sys

DEFAULT_DIR = r"D:\股票\学习"
FILE = "环境读数_历史.csv"

# 变量 -> (列名, 中文名, 方向说明)
METRICS = {
    "ma20_ratio": ("ma20_ratio", "站上20日线比例", "越高越宽"),
    "up_ratio": ("up_ratio", "涨跌比", "越高越强"),
    "amount_ratio": ("amount_ratio", "量能/20日均", "越高越活跃"),
    "seal": ("seal", "封板率", "越高越硬"),
    "height": ("height", "连板高度", "越高越热"),
    "cont": ("cont", "续板率", "越高接力越强"),
    "zt": ("zt", "涨停家数", "越高越强"),
    "dt": ("dt", "跌停家数", "越高越差"),
}


def _q(vals: list[float], p: float) -> float:
    if not vals:
        return 0.0
    i = min(len(vals) - 1, max(0, int(round(p * (len(vals) - 1)))))
    return vals[i]


def _fmt(x: float) -> str:
    return f"{x:.3f}" if abs(x) < 100 else f"{x:.0f}"


def load(path: str) -> list[dict]:
    with open(path, encoding="utf-8-sig") as f:
        return [r for r in csv.DictReader(f) if r.get("date")]


def level_of(cur: float, p20: float, p50: float, p80: float) -> str:
    if cur <= p20:
        return "≤p20"
    if cur <= p50:
        return "p20–p50"
    if cur <= p80:
        return "p50–p80"
    return ">p80"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", default=os.environ.get("VIS_DATA_DIR", DEFAULT_DIR))
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()

    path = os.path.join(a.dir, FILE)
    if not os.path.exists(path):
        out = {"status": "missing", "reason": f"找不到 {path}"}
        print(json.dumps(out, ensure_ascii=False, indent=1) if a.json
              else f"[missing] 找不到 {path}")
        return 2

    rows = load(path)
    if not rows:
        print("[missing] 文件为空")
        return 2

    cur = rows[-1]
    res: dict = {"status": "ok", "date": cur.get("date"), "rows": len(rows),
                 "state": cur.get("state"), "metrics": {}, "missing": []}

    for key, (col, label, _) in METRICS.items():
        series = []
        for r in rows:
            try:
                series.append(float(r[col]))
            except (KeyError, TypeError, ValueError):
                continue
        try:
            now = float(cur[col])
        except (KeyError, TypeError, ValueError):
            res["missing"].append(label)
            continue
        series.sort()
        p20, p50, p80 = _q(series, 0.2), _q(series, 0.5), _q(series, 0.8)
        res["metrics"][key] = {
            "label": label, "now": round(now, 4),
            "p20": round(p20, 4), "p50": round(p50, 4), "p80": round(p80, 4),
            "level": level_of(now, p20, p50, p80),
        }

    m = res["metrics"]
    breadth = m.get("ma20_ratio", {}).get("level", "未知")
    base = {"≤p20": 0.2, "p20–p50": 0.4, "p50–p80": 0.6, ">p80": 0.8}.get(breadth, 0.3)
    cap = {"≤p20": 0.3, "p20–p50": 0.5, "p50–p80": 0.7, ">p80": 1.0}.get(breadth, 0.3)

    notes = []
    if "dt" in m and m["dt"]["level"] == ">p80":
        cap = round(cap * 0.7, 2)
        notes.append(f"跌停 {m['dt']['now']:.0f} 家 > p80，仓位上限打七折")
    if "concentration" not in res["metrics"]:
        cap = min(cap, 0.5)
        notes.append("成交集中度未取数（需 Top10 个股成交额占比），按保守下限封顶 0.5")

    res["participation"] = {"base": base, "position_cap": cap,
                            "breadth_level": breadth, "notes": notes}
    res["hint"] = {
        "集中度": "高集中→做主线持续性；低集中→只做最短窗口",
        "轮动速度": "快轮动→压缩持仓到 ≤2 天",
        "缺数据": "不要用本快照替代判读，先补齐字段",
    }

    if a.json:
        print(json.dumps(res, ensure_ascii=False, indent=1))
        return 0

    print(f"数据日 {res['date']}（历史 {res['rows']} 行）  系统状态：{res['state']}")
    print(f"{'指标':<16}{'当前':>9}{'p20':>9}{'p50':>9}{'p80':>9}   档位")
    for key, v in m.items():
        print(f"{v['label']:<16}{_fmt(v['now']):>9}{_fmt(v['p20']):>9}"
              f"{_fmt(v['p50']):>9}{_fmt(v['p80']):>9}   {v['level']}")
    if res["missing"]:
        print("缺列：", "、".join(res["missing"]))
    p = res["participation"]
    print(f"\n宽度档位：{p['breadth_level']}  →  基准参与率 {p['base']:.0%}，仓位上限 {p['position_cap']:.0%}")
    for n in p["notes"]:
        print("  ·", n)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
