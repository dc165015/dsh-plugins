# -*- coding: utf-8 -*-
# pools_guard.py — S13 四池 loop 的看门狗 / 重启壳（2026-12-25 加，dev relay 10:11 故障）
#
# 为什么：pools --loop 之前遇到 17710 读取超时（timeout=30s）直接抛异常退出，
#        Windows 任务 \dsh-tdx\pools-day 每天只触发一次，下一交易日才重跑 → 盘中池全停。
# 现在：tdx_sync.py 单轮异常自己 catch 续跑；本脚本再兜一层——loop 进程若意外退出，
#        3 秒内重拉，直到 15:05 收工。任务改为 09:29 起每分钟触发（IgnoreNew 防并发），
#        所以即使看门狗本身被杀，下一分钟任务也会重新拉起（自愈）。
#
# 窗口：工作日 09:25 <= HH:MM < 15:05。pid 锁：!D:\股票\学习\tdx\sync\pools_guard.lock
#       （同机已有活着的 guard 则直接退出 0；陈旧锁自动夺取）。
# 用法：python pools_guard.py   （pools_day.bat 调它；输出写 win_pools.log）
import ctypes
import os
import subprocess
import sys
import time
from datetime import datetime

SRC = os.path.dirname(os.path.abspath(__file__))
SYNC = r"D:\股票\学习\tdx\sync"
LOCK = os.path.join(SYNC, "pools_guard.lock")
CREATE_NO_WINDOW = 0x08000000
STILL_ACTIVE = 259


def log(msg):
    print("[guard %s] %s" % (datetime.now().strftime("%H:%M:%S"), msg), flush=True)


def in_window(dt):
    # 交易日总闸：统一走 交易日.today_trading()，节假日不算窗口（异常失败关闭）。
    try:
        from trading_gate import is_open
        if not is_open(dt):
            return False
    except Exception:
        return False
    hm = dt.hour * 60 + dt.minute
    return 9 * 60 + 25 <= hm < 15 * 60 + 5


def pid_alive(pid):
    k32 = ctypes.windll.kernel32
    h = k32.OpenProcess(0x1000, False, int(pid))   # PROCESS_QUERY_LIMITED_INFORMATION
    if not h:
        return False
    try:
        code = ctypes.c_ulong()
        if not k32.GetExitCodeProcess(h, ctypes.byref(code)):
            return False
        return code.value == STILL_ACTIVE
    finally:
        k32.CloseHandle(h)


def acquire_lock():
    try:
        with open(LOCK, "r", encoding="utf-8") as fh:
            pid = int((fh.read() or "0").strip() or 0)
    except Exception:
        pid = 0
    if pid and pid != os.getpid() and pid_alive(pid):
        log("already running pid=%d -> exit 0" % pid)
        return False
    os.makedirs(SYNC, exist_ok=True)
    with open(LOCK, "w", encoding="utf-8") as fh:
        fh.write(str(os.getpid()))
    return True


def release_lock():
    try:
        with open(LOCK, "r", encoding="utf-8") as fh:
            if int((fh.read() or "0").strip() or 0) == os.getpid():
                os.remove(LOCK)
    except Exception:
        pass


def main():
    if not in_window(datetime.now()):
        log("outside window -> exit 0")
        return 0
    if not acquire_lock():
        return 0
    py = sys.executable or r"C:\Python314\python.exe"
    child = [py, os.path.join(SRC, "tdx_sync.py"), "pools", "--loop", "--interval", "30"]
    try:
        while in_window(datetime.now()):
            t0 = time.time()
            log("spawn: %s" % " ".join(child))
            try:
                rc = subprocess.call(child, cwd=SRC, creationflags=CREATE_NO_WINDOW)
            except Exception as e:   # noqa: BLE001
                rc = "EXC %r" % (e,)
            log("child exit rc=%s after %.1fs" % (rc, time.time() - t0))
            if not in_window(datetime.now()):
                break
            time.sleep(3.0)
    finally:
        release_lock()
    log("done -> exit 0")
    return 0


if __name__ == "__main__":
    sys.exit(main())