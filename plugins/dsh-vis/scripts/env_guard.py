# -*- coding: utf-8 -*-
"""vis · 数据体检（env_guard）

用法：
  python env_guard.py                     # 人读表
  python env_guard.py --date 2026-12-21   # 指定日期（默认今天）
  python env_guard.py --json              # 机器读

检查项（期望基准：当日 15:05 前期望=上一交易日，之后期望=今日）：
  · 盘中环境.json：generated 日期/时间是否到位（最后时刻 >=14:50）
  · 集中度_读数.json、轮动速度_读数.json：date 是否等于期望交易日
  · 宏观观测_日快照.csv：末行日期；海外指数列是否连续 3 行同值（[冻结]）
  · 宏观观测_日快照.json：derived.margin_date 是否在 2 个交易日内
  · 交易日.json：今日是否在 days（否则标「周历回退」）
  · 财经日历_YYYYMMDD.json：盘前可能尚未生成（正常，09:20 后出）

退出码恒 0；任何 [过期]/[冻结]/[缺失]/[不完整] 由 vis 写进报告「缺数据/存疑」。
"""
from __future__ import annotations

import argparse
import csv
import json
import os
from datetime import date, datetime

try:
    from cal_vis import trading_state
except ImportError:  # 以绝对路径运行时把同目录加进 sys.path
    import sys
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from cal_vis import trading_state

DEFAULT_DIR = r"D:\股票\学习"


def _load_json(path):
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except Exception:  # noqa: BLE001
        return None


def _mmdd(s: str) -> int:
    """YYYY-MM-DD 或 YYYYMMDD → 交易日序号近似（date 对象）。"""
    s = (s or "").strip()
    if len(s) >= 10 and s[4] == "-":
        return date.fromisoformat(s[:10]).toordinal()
    if len(s) == 8 and s.isdigit():
        return date(int(s[:4]), int(s[4:6]), int(s[6:])).toordinal()
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", default=os.environ.get("VIS_DATA_DIR", DEFAULT_DIR))
    ap.add_argument("--date", default=None, help="YYYY-MM-DD（默认今天）")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()
    d0 = a.dir
    now = datetime.now()
    today_s = a.date or now.strftime("%Y-%m-%d")
    today_c = today_s.replace("-", "")
    hm = now.hour * 60 + now.minute

    # ---- 交易日历 ----
    cal = _load_json(os.path.join(d0, "交易日.json")) or {}
    days = sorted(cal.get("days") or [])
    in_cal = today_c in days
    cal_src = "清单"
    if not in_cal:
        _ok, _why = trading_state(today_c)
        if _why in ("json命中", "json已覆盖未含今日", "休市表"):
            in_cal = bool(_ok)
            cal_src = "清单" if _why == "json命中" else ("非交易日" if _why == "json已覆盖未含今日" else "休市表")
        elif "回退" in str(_why):
            in_cal = bool(_ok)
            cal_src = "周历回退"
        else:
            in_cal = bool(_ok)
            cal_src = str(_why) or "非交易日"
    prev = [d for d in days if d < today_c]
    expected = today_c if (in_cal and hm >= 15 * 60 + 5) else (prev[-1] if prev else today_c)
    exp_date = expected[:4] + "-" + expected[4:6] + "-" + expected[6:]

    checks: list[dict] = []

    def add(item, file, asof, status, detail):
        checks.append({"item": item, "file": file, "asof": asof,
                       "status": status, "detail": detail})

    # ---- 1. 盘中环境.json ----
    p = os.path.join(d0, "盘中环境.json")
    env = _load_json(p)
    if not env:
        add("盘中环境", "盘中环境.json", None, "[缺失]", "文件不存在或不能解析")
    else:
        g = str(env.get("generated") or "")
        gd = g[:10].replace("-", "")
        gt = g[11:16] if len(g) >= 16 else ""
        if expected == today_c:
            st = "OK" if gt >= "14:50" else "[不完整]"
        elif gd == today_c:
            st = "OK(今日盘中实时)"
        elif gd == expected:
            st = "OK" if gt >= "14:50" else "[过期](最后时刻不足14:50)"
        else:
            st = "[过期]"
        add("盘中环境", "盘中环境.json", g, st,
            f"期望 {exp_date} 收盘终值；实际 generated={g}, date={env.get('date')}")

    # ---- 2. 集中度 / 轮动 ----
    for label, fn in (("成交集中度", "集中度_读数.json"), ("轮动速度", "轮动速度_读数.json")):
        r = _load_json(os.path.join(d0, fn))
        if not r:
            add(label, fn, None, "[缺失]", "文件不存在或不能解析")
            continue
        rd = str(r.get("date") or "")
        st = "OK" if _mmdd(rd) >= _mmdd(expected) else "[过期]"
        extra = ""
        if label == "成交集中度":
            extra = f" share={r.get('share')} n={r.get('n')} total={r.get('total')}"
        else:
            extra = f" speed={r.get('speed')} overlap={r.get('overlap')}"
        add(label, fn, rd, st, f"期望 date={expected}；实际 date={rd}{extra}")

    # ---- 3. 宏观快照 CSV ----
    cp = os.path.join(d0, "宏观观测_日快照.csv")
    rows = []
    try:
        with open(cp, encoding="utf-8-sig", newline="") as fh:
            rows = list(csv.DictReader(fh))
    except OSError:
        add("宏观快照", "宏观观测_日快照.csv", None, "[缺失]", "文件不存在或不能解析")
    if rows:
        last = rows[-1]
        st = "OK" if _mmdd(last.get("date")) >= _mmdd(expected) else "[过期]"
        add("宏观快照", "宏观观测_日快照.csv", last.get("date"), st,
            f"期望末行 >= {exp_date}；实际 {last.get('date')}（共 {len(rows)} 行）")
        for col, label in (("dji", "道指"), ("nikkei", "日经"), ("ixic", "纳指"), ("hsi", "恒生")):
            vals = [str(r.get(col)) for r in rows[-3:]]
            if len(vals) == 3 and vals[0] == vals[1] == vals[2] and vals[0] not in ("", "None"):
                add(f"{label}(冻结)", "宏观观测_日快照.csv", last.get("date"), "[冻结]",
                    f"末3行 {col} 同为 {vals[0]}（数据源停更）")
    # ---- 4. 两融（json derived） ----
    js = _load_json(os.path.join(d0, "宏观观测_日快照.json")) or {}
    der = js.get("derived") or {}
    md = der.get("margin_date")
    if not md:
        add("两融", "宏观观测_日快照.json", None, "[缺失]", "derived.margin_date 为空")
    else:
        # 交易日间隔
        gap = sum(1 for d in days if md.replace("-", "") < d <= expected)
        st = "OK" if gap <= 2 else "[过期]"
        add("两融", "宏观观测_日快照.json", md, st,
            f"余额 {der.get('margin_balance')} 亿，净买入 {der.get('margin_rzjme')} 亿，距期望 {gap} 个交易日")

    # ---- 5. 交易日 ----
    _cal_st = "OK" if cal_src in ("清单", "休市表") else cal_src
    add("交易日", "交易日.json", today_c, _cal_st,
        f"今日 {today_c}：{cal_src}（清单末位 {days[-1] if days else None}）")

    # ---- 6. 财经日历 ----
    cf = os.path.join(d0, f"财经日历_{today_c}.json")
    if os.path.exists(cf):
        cj = _load_json(cf) or {}
        add("财经日历", os.path.basename(cf), str(cj.get("generated") or ""), "OK",
            f"items={len(cj.get('items') or [])}")
    else:
        add("财经日历", f"财经日历_{today_c}.json", None, "信息",
            "盘前未生成（正常，约 09:20 后出）；用 econ_today.py 的规则项兜底")

    out = {"generated": now.strftime("%Y-%m-%d %H:%M:%S"), "date": today_s,
           "expected": exp_date, "trade_day": in_cal, "trade_day_src": cal_src,
           "checks": checks}
    try:
        os.makedirs(os.path.join(d0, "vis"), exist_ok=True)
        with open(os.path.join(d0, "vis", "数据体检.json"), "w", encoding="utf-8") as fh:
            json.dump(out, fh, ensure_ascii=False, indent=1)
    except OSError:
        pass
    if a.json:
        print(json.dumps(out, ensure_ascii=False, indent=1))
        return 0
    print(f"数据体检 {out['generated']}  期望基准={exp_date}  交易日={cal_src}")
    bad = 0
    for c in checks:
        flag = c["status"]
        if flag.startswith("["):
            bad += 1
        print(f"  {flag:<10} {c['item']:<8} asof={c['asof']}  {c['detail']}")
    print(f"结论：{'全部到位' if bad == 0 else str(bad) + ' 项异常（写进「缺数据/存疑」）'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
