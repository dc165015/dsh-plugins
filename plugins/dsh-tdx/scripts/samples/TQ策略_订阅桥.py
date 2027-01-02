# -*- coding: utf-8 -*-
r"""TQ 订阅桥 v3（tdx 技能）：把客户端 TQ 通道的「策略 + 订阅」重新启起来。

注册：通达信专业研究版 TQ 策略管理器（Kind=1, AutoRun=1），客户端启动时以 --run_tdx 1 拉起本脚本。
做三件事：
1) tqcenter 初始化：安装目录含中文时 TPythClient.dll 用 ANSI 读 TMTconfig.ini 会乱码，传纯英文 junction 的 dll_path。
2) 实时订阅：subscribe_hq 订阅 watch.json 的 codes（缺省 4 只，上限 100）。回调只是「有更新」的通知，
   收到后立刻 get_market_snapshot 取快照落盘。
3) 外部只读调用桥：request.json {op, ...} -> result.json（op=call 只放行白名单读方法 / snap / sub_list）。

产物目录 D:\股票\学习\tdx\sync\tq_live\
  status.json            心跳 {ok, run_id, run_mode, sub, cb, trig, fetched, last_cb, error, time, pid}
  latest.json            {code: {t, Now, pct, LastClose, Volume, Amount, Max, Min}}
  ticks_YYYYMMDD.jsonl   每次触发后的快照（src=snap）
  cb_YYYYMMDD.jsonl      订阅回调原文
  watch.json             入参（可外部改，热加载）
  request.json/result.json  外部桥
  策略日志.txt

自测（外部 python，不用客户端）：python TQ策略_订阅桥.py --selftest
"""
from __future__ import annotations

import hashlib
import json
import os
import queue
import subprocess
import sys
import time
import traceback
from datetime import datetime


def _hide_console():
    """通达信以 cmd /k 起策略会话，控制台窗口会一直挂在任务栏；本脚本自己隐藏它（仅 --run_tdx 启动时）。"""
    try:
        import ctypes
        hwnd = ctypes.windll.kernel32.GetConsoleWindow()
        if hwnd:
            ctypes.windll.user32.ShowWindow(hwnd, 0)  # SW_HIDE
    except Exception:
        pass


if "--run_tdx" in sys.argv:
    _hide_console()

HERE = os.path.dirname(os.path.abspath(__file__))


def _find_root():
    """向上找含 PYPlugins 的安装根（技能 samples 目录下运行时靠 TDX_HOME 或缺省专业版）。"""
    p = HERE
    for _ in range(4):
        cand = os.path.dirname(p)
        if os.path.isdir(os.path.join(cand, "PYPlugins")):
            return cand
        p = cand
    for cand in (os.environ.get("TDX_HOME", ""), r"D:\通达信\通达信专业研究版7.73x64(2026-08-04)"):
        if cand and os.path.isdir(os.path.join(cand, "PYPlugins")):
            return cand
    return ""


ROOT = _find_root()
LIVE = r"D:\股票\学习\tdx\sync\tq_live"
STATUS = os.path.join(LIVE, "status.json")
LATEST = os.path.join(LIVE, "latest.json")
WATCH = os.path.join(LIVE, "watch.json")
REQ = os.path.join(LIVE, "request.json")
RES = os.path.join(LIVE, "result.json")
LOGF = os.path.join(LIVE, "策略日志.txt")
DEFAULT_CODES = ["000001.SH", "399001.SZ", "399006.SZ", "600000.SH"]
MAX_SUB = 100
MIN_FETCH_GAP = 1.0

READ_OPS = {"get_market_snapshot", "get_market_data", "get_stock_info", "formula_get_all",
            "formula_get_info", "get_user_sector", "get_sector_list", "get_stock_list",
            "get_stock_list_in_sector", "get_trading_dates", "get_trading_calendar",
            "get_zdt_data", "get_exday_data", "get_financial_data", "get_subscribe_hq_stock_list"}

os.makedirs(LIVE, exist_ok=True)
_Q = queue.Queue(maxsize=2000)
_CNT = {"cb": 0, "trig": 0, "fetch": 0, "err": 0}
_LAST = {"code": None, "time": None, "payload": None}


def now():
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def dump(path, obj):
    tmp = path + ".tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(obj, f, ensure_ascii=False, default=str)
        os.replace(tmp, path)
    except Exception:
        pass


def log(msg):
    try:
        if os.path.exists(LOGF) and os.path.getsize(LOGF) > 2000000:
            os.replace(LOGF, LOGF + ".old")
        with open(LOGF, "a", encoding="utf-8") as f:
            f.write("[%s] %s\n" % (now(), msg))
    except Exception:
        pass


def ascii_dll():
    """纯英文 junction 里的 TPythClient.dll（绕开 ANSI 读 ini 的中文路径问题）。"""
    if all(ord(c) < 128 for c in ROOT):
        return ""
    alias = os.path.join(os.path.splitdrive(ROOT)[0] + os.sep,
                         "tdxpl_" + hashlib.md5(ROOT.lower().encode("utf-8")).hexdigest()[:6])
    dll = os.path.join(alias, "PYPlugins", "TPythClient.dll")
    if not os.path.exists(dll):
        subprocess.run(["cmd", "/c", "mklink", "/J", alias, ROOT], capture_output=True, timeout=20)
    return dll if os.path.exists(dll) else ""


def _on_hq(data):
    """subscribe_hq 回调（DLL 线程）：只入队 + 记原文，不在回调里取数。"""
    try:
        s = data if isinstance(data, str) else data.decode("utf-8", "replace")
        j = json.loads(s)
        code = str(j.get("Code", ""))
        t = now()
        _CNT["cb"] += 1
        _LAST.update(code=code, time=t, payload=s[:300])
        with open(os.path.join(LIVE, "cb_%s.jsonl" % time.strftime("%Y%m%d")), "a", encoding="utf-8") as f:
            f.write(json.dumps({"t": t, "payload": j}, ensure_ascii=False) + "\n")
        try:
            _Q.put_nowait((code, t))
        except queue.Full:
            _CNT["err"] += 1
    except Exception:
        _CNT["err"] += 1


def read_watch():
    try:
        j = json.load(open(WATCH, encoding="utf-8"))
        codes = j.get("codes") if isinstance(j, dict) else j
        codes = [str(c).strip() for c in (codes or []) if str(c).strip()]
        return list(dict.fromkeys(codes))[:MAX_SUB], True
    except Exception:
        return list(DEFAULT_CODES), False


def handle_req(tq):
    if not os.path.exists(REQ):
        return
    try:
        req = json.load(open(REQ, encoding="utf-8"))
    except Exception:
        try:
            os.remove(REQ)
        except OSError:
            pass
        return
    op = str(req.get("op", "")).lower()
    try:
        if op == "call":
            m = str(req.get("method", ""))
            if m not in READ_OPS:
                raise ValueError("method not allowed: " + m)
            data = getattr(tq, m)(**(req.get("kwargs") or {}))
        elif op == "snap":
            data = tq.get_market_snapshot(str(req.get("code", "600000.SH")))
        elif op == "sub_list":
            data = tq.get_subscribe_hq_stock_list()
        else:
            raise ValueError("unknown op: " + op)
        res = {"ok": True, "op": op, "data": data, "time": now()}
    except Exception as e:
        res = {"ok": False, "op": op, "error": "%s: %s" % (type(e).__name__, e), "time": now()}
    dump(RES, res)
    try:
        os.remove(REQ)
    except OSError:
        pass


def loop(tq):
    codes, from_file = read_watch()
    if codes:
        tq.subscribe_hq(stock_list=codes, callback=_on_hq)
    sub = list(tq.get_subscribe_hq_stock_list())
    log("订阅 %d 只（watch %s）：%s" % (len(sub), "文件" if from_file else "缺省", ",".join(sub)))
    last_status = 0.0
    last_watch = 0.0
    last_fetch = {}
    pending = {}
    fails = 0
    while True:
        try:
            while True:
                try:
                    code, t = _Q.get_nowait()
                except queue.Empty:
                    break
                pending.setdefault(code, t)
                _CNT["trig"] += 1
            nowt = time.time()
            for code in list(pending):
                if nowt - last_fetch.get(code, 0) < MIN_FETCH_GAP:
                    continue
                snap = tq.get_market_snapshot(code)
                if isinstance(snap, dict) and str(snap.get("ErrorId", "0")) == "0":
                    row = {"t": now(), "src": "snap", "code": code, "snap": snap}
                    with open(os.path.join(LIVE, "ticks_%s.jsonl" % time.strftime("%Y%m%d")), "a", encoding="utf-8") as f:
                        f.write(json.dumps(row, ensure_ascii=False, default=str) + "\n")
                    latest = {}
                    try:
                        latest = json.load(open(LATEST, encoding="utf-8"))
                    except Exception:
                        pass
                    try:
                        pct = round((float(snap.get("Now", 0)) / float(snap.get("LastClose", 1)) - 1) * 100, 3)
                    except Exception:
                        pct = None
                    latest[code] = {"t": now(), "Now": snap.get("Now"), "pct": pct,
                                    "LastClose": snap.get("LastClose"), "Volume": snap.get("Volume"),
                                    "Amount": snap.get("Amount"), "Max": snap.get("Max"), "Min": snap.get("Min")}
                    dump(LATEST, latest)
                    _CNT["fetch"] += 1
                last_fetch[code] = time.time()
                pending.pop(code, None)
            nowt = time.time()
            if nowt - last_watch >= 15:
                last_watch = nowt
                codes, _f = read_watch()
                sub = set(tq.get_subscribe_hq_stock_list())
                want = set(codes)
                add, rem = sorted(want - sub), sorted(sub - want)
                if add:
                    tq.subscribe_hq(stock_list=add, callback=_on_hq)
                if rem:
                    tq.unsubscribe_hq(stock_list=rem)
                if add or rem:
                    log("watch 热加载：+%s -%s" % (",".join(add), ",".join(rem)))
            handle_req(tq)
            if nowt - last_status >= 5:
                last_status = nowt
                sub = list(tq.get_subscribe_hq_stock_list())
                dump(STATUS, {"ok": True, "run_id": getattr(tq, "run_id", None),
                              "run_mode": getattr(tq, "run_mode", None),
                              "pid": os.getpid(), "sub": sub, "sub_n": len(sub),
                              "cb": _CNT["cb"], "trig": _CNT["trig"], "fetched": _CNT["fetch"],
                              "err": _CNT["err"], "last_cb": _LAST, "time": now(), "argv": sys.argv[:5]})
            fails = 0
            time.sleep(0.2)
        except Exception as e:
            fails += 1
            _CNT["err"] += 1
            log("循环异常(%d)：%r" % (fails, e))
            dump(STATUS, {"ok": False, "error": "%s: %s" % (type(e).__name__, e), "time": now(),
                          "pid": os.getpid(), "cb": _CNT["cb"], "trig": _CNT["trig"], "fetched": _CNT["fetch"],
                          "trace": traceback.format_exc()[-400:]})
            if fails >= 3:
                raise
            time.sleep(1.0)


def connect():
    sysp = os.path.join(ROOT, "PYPlugins", "sys")
    if os.path.isdir(sysp) and sysp not in sys.path:
        sys.path.insert(0, sysp)
    from tqcenter import tq
    dll = ascii_dll()
    if dll:
        try:
            tq.initialize(__file__, dll_path=dll)
        except TypeError:
            tq.initialize(__file__)
    else:
        tq.initialize(__file__)
    return tq


def main():
    log("=== 订阅桥启动 pid=%d argv=%r" % (os.getpid(), sys.argv[:5]))
    while True:
        try:
            tq = connect()
        except Exception as e:
            log("初始化失败：%r" % (e,))
            dump(STATUS, {"ok": False, "error": "%s: %s" % (type(e).__name__, e), "time": now(),
                          "pid": os.getpid(), "argv": sys.argv[:5]})
            time.sleep(5)
            continue
        try:
            loop(tq)
        except Exception as e:
            log("主循环退出后重连：%r" % (e,))
            try:
                tq.close()
            except Exception:
                pass
            time.sleep(3)


def selftest():
    tq = connect()
    print("init ok run_id=%r run_mode=%r" % (getattr(tq, "run_id", None), getattr(tq, "run_mode", None)))
    r = tq.subscribe_hq(stock_list=["600000.SH", "000001.SZ"], callback=_on_hq)
    print("subscribe:", str(r)[:200])
    t0 = time.time()
    while time.time() - t0 < 8:
        time.sleep(0.5)
    print("cb=%d trig=%d last=%s" % (_CNT["cb"], _CNT["trig"], str(_LAST)[:200]))
    print("sub_list:", tq.get_subscribe_hq_stock_list())
    snap = tq.get_market_snapshot("600000.SH")
    print("snap Now=%s Amount=%s" % (snap.get("Now"), snap.get("Amount")))
    tq.unsubscribe_hq(stock_list=["600000.SH", "000001.SZ"])
    try:
        tq.close()
    except Exception:
        pass
    print("selftest done")


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        selftest()
    else:
        main()
