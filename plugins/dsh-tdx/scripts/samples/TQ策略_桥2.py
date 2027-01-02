# -*- coding: utf-8 -*-
"""TQ 桥 v2（tdx 技能）：带重试的客户端内 TQ 探测/代理。

客户端用 --run_tdx 启动本脚本。启动阶段 TQ 服务可能尚未就绪，所以每 5 秒重试一次，
最多 3 分钟；每次尝试都刷新 status.json，便于外部判断「最终能不能连上」。
连上后进入请求/应答代理（request.json -> result.json）。
"""
from __future__ import annotations

import json
import os
import sys
import time
import traceback
from datetime import datetime

DIR = r"D:\股票\学习\tdx_tq"
STATUS = os.path.join(DIR, "status.json")
REQ = os.path.join(DIR, "request.json")
RES = os.path.join(DIR, "result.json")
os.makedirs(DIR, exist_ok=True)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))


def now() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def dump(path: str, obj) -> None:
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False)
    os.replace(tmp, path)


def connect():
    from tqcenter import tq
    tq.initialize(__file__)
    return tq


def main() -> None:
    tq, last_err, ok = None, None, False
    attempts = 0
    deadline = time.time() + 180
    while time.time() < deadline and not ok:
        attempts += 1
        try:
            tq = connect()
            ok = True
            dump(STATUS, {"ok": True, "attempt": attempts, "time": now(),
                          "version": getattr(tq, "get_version", lambda: None)(),
                          "pid": os.getpid(), "argv": sys.argv})
        except Exception as e:
            last_err = "%s: %s" % (type(e).__name__, e)
            dump(STATUS, {"ok": False, "attempt": attempts, "error": last_err,
                          "time": now(), "pid": os.getpid()})
            time.sleep(5)

    if not ok:
        return

    while True:
        try:
            if os.path.exists(REQ):
                try:
                    req = json.load(open(REQ, encoding="utf-8"))
                except Exception:
                    req = {}
                op = str(req.get("op", "")).lower()
                try:
                    if op == "snapshot":
                        data = tq.get_market_snapshot(stock_code=req.get("code", "600000.SH"))
                    elif op == "formula_list":
                        data = tq.formula_get_all(formula_type=int(req.get("type", 0)))
                    elif op == "formula_put":
                        data = tq.formula_set(formula_src=req.get("src", ""),
                                              formula_name=req.get("name", ""),
                                              formula_type=int(req.get("type", 0)),
                                              draw_type=int(req.get("draw", 0)),
                                              del_flag=0, at_once=0)
                    elif op == "sector_push":
                        data = tq.send_user_block(block_code=req.get("block", ""),
                                                  stocks=req.get("codes", []), show=0)
                    else:
                        raise ValueError("unknown op: " + op)
                    dump(RES, {"ok": True, "data": data, "time": now(), "op": op})
                except Exception as e:
                    dump(RES, {"ok": False, "error": "%s: %s" % (type(e).__name__, e),
                               "time": now(), "op": op, "trace": traceback.format_exc()[-600:]})
                try:
                    os.remove(REQ)
                except OSError:
                    pass
            time.sleep(1.0)
        except Exception:
            time.sleep(2.0)


if __name__ == "__main__":
    main()
