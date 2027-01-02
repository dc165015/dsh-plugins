# -*- coding: utf-8 -*-
"""vis · 今日待公布数据（econ_today）

用法：
  python econ_today.py                 # 人读表
  python econ_today.py --json
  python econ_today.py --date 2026-12-22

来源：
  1) 规则项：LPR（每月 20 日 09:00，遇非交易日顺延至下一交易日）、
     MLF（每月 15 日 09:20，顺延）
  2) 若 D:\\股票\\学习\\财经日历_YYYYMMDD.json 存在且 date=今日，并入其中 kind=data 的条目
status 按当前时间与条目时间比较：未公布 / 已公布。
"""
from __future__ import annotations

import argparse
import json
import os
from datetime import date, datetime, timedelta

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


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", default=os.environ.get("VIS_DATA_DIR", DEFAULT_DIR))
    ap.add_argument("--date", default=None, help="YYYY-MM-DD（默认今天）")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()
    d0 = a.dir
    now = datetime.now()
    today_s = a.date or now.strftime("%Y-%m-%d")
    today = date.fromisoformat(today_s)
    today_c = today.strftime("%Y%m%d")

    cal = _load_json(os.path.join(d0, "交易日.json")) or {}
    days = set(cal.get("days") or [])
    last_day = max(days) if days else ""

    def is_trade(x: date) -> bool:
        c = x.strftime("%Y%m%d")
        if c in days:
            return True
        ok, _why = trading_state(x)
        return bool(ok)

    def shift(x: date) -> date:
        for _ in range(15):
            if is_trade(x):
                return x
            x += timedelta(days=1)
        return x

    events: list[dict] = []

    def add(time_s, title, kind, note):
        hh, mm = [int(v) for v in time_s.split(":")]
        dt = datetime(today.year, today.month, today.day, hh, mm)
        status = "已公布" if now >= dt else "未公布"
        events.append({"time": time_s, "title": title, "kind": kind,
                       "status": status, "note": note})

    # 当日财经日历（若有）先读，规则项按关键词去重
    cf = os.path.join(d0, f"财经日历_{today_c}.json")
    cj = _load_json(cf) if os.path.exists(cf) else None
    cal_titles = " ".join(str(it.get("title") or "") for it in ((cj or {}).get("items") or []))

    # 规则项
    lpr = shift(date(today.year, today.month, 20)) if today.day <= 31 else None
    if lpr and lpr == today and "LPR" not in cal_titles.upper():
        add("09:00", "全国银行间同业拆借中心 LPR 报价（1Y/5Y）", "rule",
            "每月20日09:00，遇非交易日顺延；前值参考财经日历/上月")
    mlf = shift(date(today.year, today.month, 15))
    if mlf == today and "MLF" not in cal_titles.upper() and "中期借贷便利" not in cal_titles:
        add("09:20", "央行 MLF 操作（量/价）", "rule",
            "每月15日，遇非交易日顺延；关注净投放与中标利率")

    # 并入当日财经日历的 data 条目
    cal_note = "无财经日历文件"
    if cj:
        cal_note = f"并入 财经日历_{today_c}.json（generated {cj.get('generated')}）"
        have = {(e["time"], e["title"]) for e in events}
        for it in (cj.get("items") or []):
            if it.get("kind") != "data":
                continue
            if it.get("date") and str(it.get("date")) != today_s:
                continue  # 日历可含多日窗口（S4），只取今日条目
            tm = str(it.get("time") or "00:00")[:5] or "00:00"
            t = str(it.get("title") or it.get("event") or "")
            if not t or (tm, t) in have:
                continue
            have.add((tm, t))
            note = (str(it.get("detail") or "") or str(it.get("where") or "")
                    or "/".join(x for x in [it.get("impact") and f"影响{it.get('impact')}",
                                            it.get("country"), it.get("period")] if x))
            hh, mm = [int(v) for v in tm.split(":")] if ":" in tm else (0, 0)
            dt = datetime(today.year, today.month, today.day, hh, mm)
            events.append({"time": tm, "title": t, "kind": it.get("src") or "data",
                           "status": "已公布" if now >= dt else "未公布", "note": note})

    events.sort(key=lambda e: e["time"])
    out = {"date": today_s, "generated": now.strftime("%Y-%m-%d %H:%M:%S"),
           "calendar": cal_note, "events": events}
    if a.json:
        print(json.dumps(out, ensure_ascii=False, indent=1))
        return 0
    print(f"今日待公布 {today_s}（{out['generated']}）  {cal_note}")
    if not events:
        print("  无")
    for e in events:
        print(f"  {e['time']} [{e['status']}] {e['title']}  | {e['note']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
