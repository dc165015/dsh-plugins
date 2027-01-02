# -*- coding: utf-8 -*-
"""catchup 盘中护栏（S12-catchup，2026-12-25 人类选 C）

口径：交易日 09:30–15:00（<=15:00 前，不含 15:00）→ 退出码 2：跳过 fillall（足部分钟补丁），只补 day/verify；
其余时段（开盘前 / 盘后 / 非交易日）→ 退出码 0：照常 fillall。
交易日判定用统一入口 交易日.today_trading(now)；休市表未覆盖才回退工作日。
退出码 2 才表示「盘中跳过」；护栏本身出错（1）或其它非 0 非 2 的意外码不改原行为（bat 只认 errorlevel 2）。

用法：
    python catchup_guard.py [--now "YYYY-MM-DD HH:MM"] [--quiet]
"""
import argparse
import sys
from datetime import datetime

BASE = r"D:\股票\学习"


def in_session(now):
    """(是否盘中, 原因)"""
    why = ""
    trading = None
    try:
        from trading_gate import check_day
        trading, why, err = check_day(now)
        if err is not None:
            why = "日历不可用，回退工作日(%r)" % (err,)
            trading = now.weekday() < 5
    except Exception as e:  # 回退工作日，不因日历模块问题改变时段判断
        why = "日历不可用，回退工作日(%r)" % (e,)
        trading = now.weekday() < 5
    hm = now.hour * 60 + now.minute
    if trading and 9 * 60 + 30 <= hm < 15 * 60:
        return True, why
    return False, why


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--now", default="", help="测试用：YYYY-MM-DD HH:MM")
    ap.add_argument("--quiet", action="store_true")
    a = ap.parse_args()
    now = datetime.strptime(a.now, "%Y-%m-%d %H:%M") if a.now else datetime.now()
    inside, why = in_session(now)
    if not a.quiet:
        print("[catchup_guard] %s %s -> %s" % (
            now.strftime("%Y-%m-%d %H:%M"), why,
            "IN-SESSION 09:30-15:00 SKIP fillall (day/verify only)" if inside else "ALLOW fillall"))
    sys.stdout.flush()
    return 2 if inside else 0


if __name__ == "__main__":
    sys.exit(main())
