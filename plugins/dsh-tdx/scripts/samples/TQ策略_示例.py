# -*- coding: utf-8 -*-
r"""TQ 策略模板（tdx 技能自带示例）

放到 <安装>\PYPlugins\user\，用 py_strategy.cfg 注册（Kind=1, Lang=0, AutoRun=1）。
客户端运行时会以 --run_tdx <mode> 启动本脚本；非交易时段静默。

约定：
- 循环里自己 sleep，别阻塞太久（官方建议 ≤ 10s 一次）。
- 只用 tqcenter 的读接口 + 自己的文件，不改别人的数据。
"""
from __future__ import annotations

import os
import sys
import time
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))


def log(msg: str) -> None:
    print("[%s] %s" % (datetime.now().strftime("%m-%d %H:%M:%S"), msg), flush=True)


def _ascii_dll() -> str:
    """安装目录含中文时 TPythClient.dll 用 ANSI 读 TMTconfig.ini 会乱码 → 建纯英文 junction 传 dll_path。"""
    root = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
    if all(ord(c) < 128 for c in root):
        return ""
    import hashlib
    import subprocess
    alias = os.path.join(os.path.splitdrive(root)[0] + os.sep,
                         "tdxpl_" + hashlib.md5(root.lower().encode("utf-8")).hexdigest()[:6])
    dll = os.path.join(alias, "PYPlugins", "TPythClient.dll")
    if not os.path.exists(dll):
        subprocess.run(["cmd", "/c", "mklink", "/J", alias, root], capture_output=True, timeout=20)
    return dll if os.path.exists(dll) else ""

def main() -> None:
    log("tdx 示例策略启动")
    try:
        from tqcenter import tq
        dll = _ascii_dll()
        try:
            tq.initialize(__file__, dll_path=dll) if dll else tq.initialize(__file__)
        except TypeError:
            tq.initialize(__file__)
        log("TQ 已连接")
        while True:
            try:
                snap = tq.get_market_snapshot(stock_code="600000.SH", field_list=["Now", "Volume"])
                log("600000.SH %s" % snap)
            except Exception as e:
                log("取数失败：%s" % e)
            time.sleep(10)
    except Exception as e:
        log("TQ 不可用，模板空转：%s" % e)


if __name__ == "__main__":
    main()
