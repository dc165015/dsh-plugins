# -*- coding: utf-8 -*-
"""vis 侧交易日判定统一入口（S11，2026-12-24）

规则：交易日 = 工作日 - 交易所休市表。所有 vis 脚本不要再自己写 weekday<5：

    from cal_vis import trading_state
    ok, why = trading_state(now)      # now: datetime/date/"YYYYMMDD"/"YYYY-MM-DD"/None

判定链（委托 D:\\股票\\学习\\交易日.py，只读、不调用 load() 以避免触发网络取数）：
  1) 交易日.json 的 days 含该日 → (True, "json命中")
  2) days 已覆盖到今天却没今日 → (False, "json已覆盖未含今日")
  3) 休市表 交易日_休市.json 覆盖该年 → (is_trading_day, "休市表")
  4) 年份未覆盖/无表 → 回退 weekday<5，why="回退工作日"（调用方须把它写进输出）
"""
from __future__ import annotations

import importlib.util
import os
from datetime import datetime

_CACHE = {"m": None, "tried": False}


def _candidates():
    out = []
    env_dir = os.environ.get("VIS_DATA_DIR")
    if env_dir:
        out.append(os.path.join(env_dir, "交易日.py"))
    out.append(r"D:\股票\学习\dev\code\交易日.py")
    return out


def _load_cal():
    if _CACHE["tried"]:
        return _CACHE["m"]
    _CACHE["tried"] = True
    for p in _candidates():
        try:
            if not os.path.exists(p):
                continue
            spec = importlib.util.spec_from_file_location("vis_shared_tradecal", p)
            m = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(m)
            _CACHE["m"] = m
            return m
        except Exception:  # noqa: BLE001
            continue
    _CACHE["m"] = None
    return None


def _weekday_of(now):
    if hasattr(now, "weekday"):
        return now.weekday()
    s = str(now or "").replace("-", "").strip()[:8]
    if len(s) == 8 and s.isdigit():
        return datetime.strptime(s, "%Y%m%d").weekday()
    return datetime.now().weekday()


def trading_state(now=None):
    """→ (is_trading_day: bool, why: str)。why 以「回退工作日」开头表示日历未覆盖、按星期推定。"""
    m = _load_cal()
    if m is not None and hasattr(m, "today_trading"):
        try:
            ok, why = m.today_trading(now)
            return bool(ok), str(why)
        except Exception:  # noqa: BLE001
            pass
    return _weekday_of(now) < 5, "回退工作日(交易日模块不可用)"


def trading_day_rule(now=None):
    """一行说明：'交易日 2026-12-24 (json命中)' / '非交易日 ... (休市表)'。"""
    ok, why = trading_state(now)
    if hasattr(now, "strftime"):
        d = now.strftime("%Y-%m-%d")
    else:
        d = str(now or "")
    return "%s %s (%s)" % ("交易日" if ok else "非交易日", d, why)
