# -*- coding: utf-8 -*-
"""mcp_probe — 客户端 MCP 端口探测：17709 优先 / 17710 兜底。

canonical: D:\股票\学习\tq_api.py，任一边改动必须同步另一边（规格由 dev 2026-12-23 05:0x 定稿）。

规格：
- RPC_PORTS = (17709, 17710)；PROBE_TIMEOUT = 1.5s；TTL = 300s；deadline = timeout + 1.0。
- 探活方法固定 get_market_snapshot {"stock_code": "600000.SH"}；两端口并行各发一次。
- winner **按 RPC_PORTS 顺序取第一个成功**，不是谁先答。
- 失败文案 errors = {端口字符串: 文本}；全失败 = TQ MCP 不可用：候选端口 [17709, 17710] 均探测失败：{errors}。

用法：
  import mcp_probe
  url = mcp_probe.url()      # TTL 300s 缓存；探不到抛 McpUnavailable
  mcp_probe.status()         # {ok, port, url, ports, errors, cached, last_error, detail}
  python mcp_probe.py [--fresh] [--ports 17999,17710]
"""
import json
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor, TimeoutError as _FutTimeout

RPC_PORTS = (17709, 17710)
PROBE_TIMEOUT = 1.5
TTL = 300.0
PROBE_METHOD = "get_market_snapshot"
PROBE_PARAMS = {"stock_code": "600000.SH"}

last_error = ""
_state = {"url": None, "port": None, "ts": 0.0, "detail": {}}


class McpUnavailable(Exception):
    """候选端口全部探测失败。"""


def _url(port):
    return "http://127.0.0.1:%d/" % int(port)


def call(port, method, params=None, timeout=6.0):
    """向指定端口发一次 JSON-RPC，返回解析后的 dict。异常原样抛出。"""
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method,
                       "params": params or {}}).encode()
    req = urllib.request.Request(_url(port), data=body,
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8", "replace"))


def _one(port, timeout):
    t0 = time.time()
    try:
        call(port, PROBE_METHOD, PROBE_PARAMS, timeout=timeout)
        return {"ok": True, "url": _url(port), "error": None,
                "ms": int((time.time() - t0) * 1000)}
    except Exception as e:                       # noqa: BLE001
        return {"ok": False, "url": _url(port),
                "error": "%s: %s" % (type(e).__name__, e),
                "ms": int((time.time() - t0) * 1000)}


def probe(ports=RPC_PORTS, timeout=PROBE_TIMEOUT):
    """并行探活；winner 按 ports 顺序取第一个成功。返回 {ok, port, url, ports, errors, detail}。"""
    ports = tuple(int(p) for p in ports)
    detail = {}
    deadline = time.time() + timeout + 1.0
    ok_port = None
    with ThreadPoolExecutor(max_workers=max(1, len(ports))) as ex:
        futs = {p: ex.submit(_one, p, timeout) for p in ports}
        for p in ports:
            remain = max(0.05, deadline - time.time())
            try:
                detail[p] = futs[p].result(timeout=remain)
            except _FutTimeout:
                detail[p] = {"ok": False, "url": _url(p),
                             "error": "探测超时（%.1fs 内无应答）" % timeout,
                             "ms": None}
            except Exception as e:               # noqa: BLE001
                detail[p] = {"ok": False, "url": _url(p),
                             "error": "%s: %s" % (type(e).__name__, e),
                             "ms": None}
            if detail[p]["ok"]:
                ok_port = p
                break
        for p in ports:                          # 未轮到 / 未应答的端口补文案
            if p not in detail:
                why = ("未等待应答（%d 已先应答）" % ok_port) if ok_port else \
                      ("探测超时（%.1fs 内无应答）" % timeout)
                detail[p] = {"ok": False, "url": _url(p), "error": why, "ms": None}
    errors = {str(p): d["error"] for p, d in detail.items() if not d["ok"]}
    return {"ok": ok_port is not None,
            "port": ok_port,
            "url": _url(ok_port) if ok_port else None,
            "ports": list(ports),
            "errors": errors,
            "detail": {str(p): d for p, d in detail.items()}}


def url(force=False, timeout=PROBE_TIMEOUT):
    """当前可用 MCP URL（TTL 300s 缓存）。探不到抛 McpUnavailable。"""
    global last_error
    if (not force) and _state["url"] and (time.time() - _state["ts"] < TTL):
        return _state["url"]
    r = probe(RPC_PORTS, timeout)
    _state["ts"] = time.time()
    _state["detail"] = r["detail"]
    if r["ok"]:
        _state["url"] = r["url"]
        _state["port"] = r["port"]
        last_error = ""
        return r["url"]
    _state["url"] = None
    _state["port"] = None
    last_error = "TQ MCP 不可用：候选端口 %s 均探测失败：%s" % (list(RPC_PORTS), r["errors"])
    raise McpUnavailable(last_error)


def reset():
    """清缓存（请求异常时用，下次 url() 会重探一次）。"""
    _state["url"] = None
    _state["port"] = None
    _state["ts"] = 0.0


def status(fresh=False, timeout=PROBE_TIMEOUT):
    """当前状态；fresh=True 强制重探。不抛异常。"""
    cached = (not fresh) and bool(_state["url"]) and (time.time() - _state["ts"] < TTL)
    if not cached:
        try:
            url(force=True, timeout=timeout)
        except McpUnavailable:
            pass
    detail = _state["detail"]
    return {"ok": bool(_state["url"]), "port": _state["port"], "url": _state["url"],
            "ports": list(RPC_PORTS),
            "errors": {str(p): d["error"] for p, d in detail.items() if not d.get("ok")},
            "cached": cached, "last_error": last_error,
            "detail": {str(p): d for p, d in detail.items()}}


if __name__ == "__main__":
    ports = RPC_PORTS
    args = sys.argv[1:]
    if "--ports" in args:
        i = args.index("--ports")
        ports = tuple(int(x) for x in args[i + 1].split(","))
    r = probe(ports)
    print(json.dumps(r, ensure_ascii=False, indent=2))
    raise SystemExit(0 if r["ok"] else 1)