# -*- coding: utf-8 -*-
"""tq_boot — 盘前保障：TQ 未就绪时自动拉起通达信专业研究版并点击登录。

端口：17709 优先 / 17710 兜底（mcp_probe，规格同 D:\股票\学习\tq_api.py）。
探活（probe_alive）= get_market_snapshot，按端口优先；
就绪（ready）= 任一端口 get_market_data 的 result.Value 非空，**不排序**；
任一端口就绪就绝不拉专业版（避免与 AI 版双开抢同一 inode 的 blocknew）。
"""
import json
import os
import subprocess
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import mcp_probe                                     # noqa: E402

CLIENT = r"D:\通达信\通达信专业研究版7.73x64(2026-08-04)\tdxw.exe"
LOGIN = os.path.join(HERE, "tq_login.ps1")


def probe_alive(ports=mcp_probe.RPC_PORTS, timeout=mcp_probe.PROBE_TIMEOUT):
    """探活：snapshot 探两端口，winner 按端口顺序。返回 mcp_probe.probe() 的 dict。"""
    return mcp_probe.probe(ports, timeout)


def ready():
    """就绪：任一端口可用即 True（不排序）。判据 = get_market_data 的 result.Value 非空。

    返回 (ok, port)。探活用 snapshot（probe_alive），就绪看 Value，两者分函数。
    """
    for p in mcp_probe.RPC_PORTS:
        try:
            d = mcp_probe.call(p, "get_market_data",
                               {"stock_list": ["600000.SH"], "period": "1d", "count": 1},
                               timeout=6.0)
        except Exception:                            # noqa: BLE001
            continue
        if isinstance(d, dict) and (d.get("result") or {}).get("Value"):
            return True, p
    return False, None


def click_login():
    try:
        subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", LOGIN],
                       timeout=45, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return True
    except Exception as e:
        print("登录点击失败:", e)
        return False


def ensure(deadline=240):
    ok, port = ready()
    if ok:
        return True, "TQ 已就绪（端口 %d）" % port
    if not os.path.exists(CLIENT):
        return False, "客户端不存在: " + CLIENT
    print("TQ 未就绪（[17709, 17710] 均不可用），启动客户端…")
    subprocess.Popen([CLIENT], cwd=os.path.dirname(CLIENT), close_fds=True)
    t0 = time.time()
    clicked = 0
    while time.time() - t0 < deadline:
        ok, port = ready()
        if ok:
            return True, "客户端已启动并登录（%ds，端口 %d）" % (int(time.time() - t0), port)
        elapsed = time.time() - t0
        if elapsed > 6 and clicked < 6 and elapsed - clicked * 10 > 0:
            clicked += 1
            click_login()
        time.sleep(4)
    return False, "等待超时（%ds），[17709, 17710] 均不可用" % deadline


if __name__ == "__main__":
    if "--check" in sys.argv:
        ok, port = ready()
        print("TQ:", ("已就绪（端口 %d）" % port) if ok else "不可用（[17709, 17710] 均不可用）")
        if "--probe" in sys.argv:
            print(json.dumps(probe_alive(), ensure_ascii=False, indent=2))
        raise SystemExit(0 if ok else 1)
    ok, why = ensure()
    print("TQ:", why)
    raise SystemExit(0 if ok else 1)