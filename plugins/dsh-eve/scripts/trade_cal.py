#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""交易日历工具（pending 收敛层唯一判据源，v1.2 2026-12-21；v1.3 2026-12-24 加休市表）。

只读：直接读 `D:\\股票\\学习\\交易日.json`；**不调 交易日.py 的 load()** —— 缓存过期时会重写
交易日.json，09:10 只读链路不允许写盘。前瞻只用 交易日.py 的纯函数
is_trading_day / next_trading_day / coverage_through（只读 交易日_休市.json）。

口径：
  - days 为 yyyymmdd 升序字符串列表（交易日.py 的产出，source=上证指数.day）。
  - expired(vnext, today)：唯一判据 `vnext < today`；**TTL 当天不判**（09:10 盘前常没跑完）。
    禁用「上一交易日」字面写法：12-21 的上一交易日=12-18，`12-19 <= 12-18` 为假会漏判。
  - fix_ttl(vnext, days, valid_from)：vnext 不在日历（周末/节假日）或为空 → 顺延到「日历中
    第一个 > vnext 的交易日」；日历没有更后日期时查休市表（2026/2027 官方安排），
    覆盖期外才按工作日顺延（跳过六日）。
"""
from __future__ import annotations

import json
import re
import struct
import sys
from datetime import datetime, timedelta

DAYS_JSON = r"D:\股票\学习\交易日.json"
DAY_FILE = r"D:\通达信\通达信AI测试版v7.82_20261127\vipdoc\sh\lday\sh000001.day"
BASE_LEARN = r"D:\股票\学习"
_LEARN = {"mod": None, "tried": False}


def as_ymd(day) -> str:
    """任意写法 → 'yyyymmdd'；不可解析返回 ''。"""
    t = re.sub(r"[^0-9]", "", str(day or ""))
    return t if len(t) == 8 else ""


def as_iso(ymd) -> str:
    """'20261221' / '2026-12-21' → '2026-12-21'；不可解析返回 ''。"""
    y = as_ymd(ymd)
    return f"{y[:4]}-{y[4:6]}-{y[6:8]}" if y else ""


def load_days(path: str = DAYS_JSON) -> list:
    """读日历 days（只读，不落盘）。读不到返回 []。"""
    try:
        with open(path, encoding="utf-8") as f:
            d = json.load(f)
        days = [as_ymd(x) for x in (d.get("days") or [])]
        return sorted(x for x in days if x)
    except Exception:      # noqa: BLE001
        return []


def last_day(days) -> str:
    return as_iso(days[-1]) if days else ""


def is_trade_day(day, days) -> bool:
    """严格在册（日历闸用）：只认 交易日.json 里的日期，未入册一律 False。

    2026-12-21 修：日历末位之后的日期**不**乐观推定 —— 闸门口径是「宁可晚判」，
    乐观推定会让 09:10/16:05 在日历滞后时误判可写。乐观推定只用于 fix_ttl（见 _tradeable）。
    """
    t = as_ymd(day)
    return bool(t) and t in set(days or [])


def _learn():
    """懒加载 D:\\股票\\学习\\交易日.py（只用纯函数，见文件头）。拿不到返回 None。"""
    if _LEARN["tried"]:
        return _LEARN["mod"]
    _LEARN["tried"] = True
    try:
        if BASE_LEARN not in sys.path:
            sys.path.insert(0, BASE_LEARN)
        import 交易日  # noqa: PLC0415
        _LEARN["mod"] = 交易日
    except Exception:      # noqa: BLE001
        _LEARN["mod"] = None
    return _LEARN["mod"]


def trading_day(day, days) -> bool | None:
    """前瞻判交易日：在册 → True；否则查休市表 → bool；都无解 → None（调用方自行回退）。"""
    t = as_ymd(day)
    if not t:
        return None
    if t in set(days or []):
        return True
    m = _learn()
    if m is None:
        return None
    try:
        return m.is_trading_day(t)
    except Exception:      # noqa: BLE001
        return None


def coverage_through() -> str:
    """休市表覆盖期末（yyyymmdd）；无表返回 ''。"""
    m = _learn()
    try:
        return m.coverage_through() if m is not None else ""
    except Exception:      # noqa: BLE001
        return ""


def _tradeable(t: str, days) -> bool:
    """fix_ttl 专用：在册即真；超出末位查休市表（覆盖期内准确）；无解才按工作日乐观推定。"""
    days = days or []
    if not t:
        return False
    if t in set(days):
        return True
    last = as_ymd(last_day(days))
    if last and t > last:
        td = trading_day(t, days)
        if td is not None:
            return bool(td)
        try:
            return datetime.strptime(t, "%Y%m%d").weekday() < 5
        except ValueError:
            return False
    return False


def refresh_days(n: int = 600, path: str = DAY_FILE) -> list:
    """从 `sh000001.day` 现读日期序列（**只读，不写盘**）。

    2026-12-21 修（rev 复核提示 2）：`交易日.json` 由 `交易日.load()` 在 09:xx 写一次，
    而当日 bar 要到收盘后 15:05 才进 .day —— 缓存当天不再刷新，16:05 复用旧缓存会让
    `today_in_calendar` 恒 false、收敛永远关不掉。故收敛侧自己现读 .day，不看缓存新鲜度。
    """
    out = []
    try:
        with open(path, "rb") as f:
            raw = f.read()
    except OSError:
        return []
    for i in range(len(raw) // 32):
        d = struct.unpack("<I", raw[i * 32:i * 32 + 4])[0]
        if 19900101 <= d <= 20991231:
            out.append(str(d))
    return sorted(set(out))[-n:]


def load_days_fresh(prefer_fresh: bool = True, n: int = 600) -> tuple:
    """→ (days, src)。prefer_fresh 时先现读 .day（src='day_file'），取不到回落 交易日.json（'json'）。"""
    if prefer_fresh:
        fresh = refresh_days(n)
        if fresh:
            return fresh, "day_file"
    return load_days(), "json"


def biz_gap(last, today) -> int:
    """日历末位 → today 的**工作日**差（只数周一至周五）；last 缺失返回 -1。

    用于区分「正常隔夜滞后（gap=1，今日 bar 收盘后才落盘）」与「日历真的停更（gap>=2）」。
    """
    a, b = as_ymd(last), as_ymd(today)
    if not a or not b:
        return -1
    if a == b:
        return 0
    if a > b:
        return -1
    try:
        d0 = datetime.strptime(a, "%Y%m%d")
        d1 = datetime.strptime(b, "%Y%m%d")
    except ValueError:
        return -1
    n = 0
    while d0 < d1:
        d0 += timedelta(days=1)
        if d0.weekday() < 5:
            n += 1
    return n


def next_trade_after(day, days) -> str:
    """日历中第一个 > day 的交易日；日历用尽查休市表（覆盖期内），无解才按工作日顺延。"""
    y = as_ymd(day)
    days = days or []
    if not y:
        return ""
    for x in days:
        if x > y:
            return as_iso(x)
    m = _learn()
    if m is not None:
        try:
            return as_iso(m.next_trading_day(y))
        except Exception:      # noqa: BLE001
            pass
    try:
        dt = datetime.strptime(y, "%Y%m%d")
    except ValueError:
        return ""
    for _ in range(15):
        dt += timedelta(days=1)
        if dt.weekday() < 5:                      # 0-4 周一至周五
            return dt.strftime("%Y-%m-%d")
    return ""


def fix_ttl(vnext, days, valid_from="") -> tuple:
    """→ (修正后的 ISO 日期, reason)。reason: '' 不变 / 'non_trade_day' / 'missing'。"""
    v = as_iso(vnext)
    if not v:
        nv = next_trade_after(valid_from, days) if as_ymd(valid_from) else ""
        return nv, ("missing" if nv else "")
    if _tradeable(as_ymd(v), days):
        return v, ""
    nv = next_trade_after(v, days)
    return (nv, "non_trade_day") if nv else (v, "")


def expired(vnext, today) -> bool:
    """唯一判据：vnext < today（TTL 当天不判）。"""
    v, t = as_iso(vnext), as_iso(today)
    return bool(v and t and v < t)


def calendar_lag(today, days) -> bool:
    """今日尚未入册且日历末位早于今日（周更数据未到）。"""
    t, last = as_ymd(today), as_ymd(last_day(days))
    return bool(t) and (t not in set(days or [])) and bool(last) and last < t


if __name__ == "__main__":
    try:
        import sys
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:      # noqa: BLE001
        pass
    days = load_days()
    print(f"日历 {len(days)} 个，末位 {last_day(days)}")
    for probe in ("20261219", "20261218", "20261221"):
        print(f"  {probe}: is_trade_day={is_trade_day(probe, days)} "
              f"next_after={next_trade_after(probe, days)}")
    print("  fix_ttl('2026-12-19') ->", fix_ttl("2026-12-19", days, "2026-12-18"))
    print("  fix_ttl('2026-12-18') ->", fix_ttl("2026-12-18", days, "2026-12-17"))
    print("  expired('2026-12-21','2026-12-21') ->", expired("2026-12-21", "2026-12-21"),
          "| expired('2026-12-18','2026-12-21') ->", expired("2026-12-18", "2026-12-21"))
    print("  calendar_lag('2026-12-21') ->", calendar_lag("2026-12-21", days))
    print(f"  休市表覆盖到 {coverage_through() or '无'}")
    print("  next_trade_after('2026-12-31') ->", next_trade_after("2026-12-31", days))
    print("  fix_ttl('2027-01-01') ->", fix_ttl("2027-01-01", days, "2026-12-31"))
    print("  trading_day('2027-01-04') ->", trading_day("2027-01-04", days),
          "| trading_day('2027-02-05') ->", trading_day("2027-02-05", days))
