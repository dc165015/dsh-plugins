# -*- coding: utf-8 -*-
"""统一交易日总闸（2027-01-01 休市误跑整改）。

退出码：0=交易日放行；2=休市（stdout 仅一行「休市」）；3=日历判定异常（失败关闭）。
用法：python trading_gate.py [--now "YYYY-MM-DD"|"YYYY-MM-DD HH:MM"]
"""
import argparse
import os
import sys
from datetime import datetime

BASE = r"D:\股票\学习"
CAL_DIRS = (os.path.join(BASE, "dev", "code"), BASE)


def check_day(now=None):
    """返回 (是否交易日, 原因, 异常)。任何异常都视为失败关闭。"""
    if now is None:
        now = datetime.now()
    try:
        # 2027-01-01 路径归一后，交易日.py 在 dev/code；保留 BASE 兼容旧位置。
        for d in reversed(CAL_DIRS):
            if os.path.isdir(d) and d not in sys.path:
                sys.path.insert(0, d)
        import 交易日 as _td
        trading, why = _td.today_trading(now)
        return bool(trading), str(why), None
    except Exception as e:  # noqa: BLE001
        return False, "", e


def is_open(now=None):
    trading, _why, err = check_day(now)
    if err is not None:
        raise err
    return trading


def parse_now(text):
    s = (text or "").strip()
    for fmt in ("%Y-%m-%d", "%Y-%m-%d %H:%M"):
        try:
            return datetime.strptime(s, fmt)
        except ValueError:
            pass
    raise ValueError("无法解析 --now=%r" % text)


def main(argv=None):
    ap = argparse.ArgumentParser(description="tdx 交易日总闸")
    ap.add_argument("--now", default=None, help="测试用时间 YYYY-MM-DD 或 'YYYY-MM-DD HH:MM'")
    args = ap.parse_args(argv)
    try:
        now = parse_now(args.now) if args.now else datetime.now()
    except ValueError as e:
        print("交易日判定失败: %s" % e, file=sys.stderr, flush=True)
        return 3
    trading, why, err = check_day(now)
    if err is not None:
        print("交易日判定失败: %s" % err, file=sys.stderr, flush=True)
        return 3
    if not trading:
        print("休市", flush=True)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())