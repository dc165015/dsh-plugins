# -*- coding: utf-8 -*-
"""TQ 桥（tdx 技能自带）：在客户端内验证/代理 TQ 调用。

客户端用 --run_tdx 启动本脚本，因此 tq.initialize 走的是客户端内通道。
外部 Python 连不上 TQ 时，可以看这里写出的状态文件，或用请求/应答文件代理调用。

目录：D:\股票\学习\tdx_tq\
  status.json   {"ok":true,"version":{...},"pid":..,"time":"..","error":null}
  request.json  {"op":"snapshot","code":"600000.SH"}（外部写）
  result.json   {"ok":true,"data":{...},"time":".."}（本脚本写，写完删 request）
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


def main() -> None:
    tq = None
    err = None
    ver = None
    try:
        from tqcenter import tq as _tq
        tq = _tq
        tq.initialize(__file__)
        try:
            ver = tq.get_version()
        except Exception:
            ver = None
    except Exception as e:
        err = "%s: %s" % (type(e).__name__, e)
        dump(STATUS, {"ok": False, "error": err, "time": now(), "pid": os.getpid()})
        # 失败也保持进程存活，方便排障
        while True:
            time.sleep(30)

    dump(STATUS, {"ok": True, "version": ver, "error": None, "time": now(),
                  "pid": os.getpid(), "argv": sys.argv})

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
                               "time": now(), "op": op, "trace": traceback.format_exc()[-800:]})
                try:
                    os.remove(REQ)
                except OSError:
                    pass
            time.sleep(1.0)
        except Exception:
            time.sleep(2.0)


if __name__ == "__main__":
    main()
