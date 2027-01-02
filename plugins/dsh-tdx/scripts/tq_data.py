r"""tq_data.py —— 各线共享的 TQ(tqcenter) 取数助手（2026-12-25，tdx 0.6.42）

背景：tqcenter 初始化根因已查明（TPythClient 走 ANSI 读 TMTconfig.ini，中文安装目录需 ASCII
dll_path 别名，已由 tdx.tq_ascii_alias 自动处理）。这里提供进程内取数的薄封装，供 dev / me /
rev / ind / vis / eve 直接 import，或命令行调用。

用法（Python）：
    import sys; sys.path.insert(0, r"C:/Users/PC/.dsh/profiles/desktop/node_modules/@dc165015/dsh-tdx/scripts")
    import tq_data
    d = tq_data.connect()                      # 自动选正在运行的客户端（专业版优先），可传 home="专业研究版"/"AI测试版"
    snap = tq_data.snapshot("600000.SH")       # 单只：26 字段（Now/Min/Max/Before5MinNow/Zangsu/五档…）
    snaps = tq_data.snapshots(codes6, workers=4)   # 批量：{code6: snap}，内部线程
    info = tq_data.more_info("600000.SH")      # fLianB 量比 / fHSL 换手 / Wtb 委比 / Zsz Ltsz 市值 / ZTPrice …
    ex = tq_data.exdays(["600000"])            # exday Amo/Vol 4×4（万元）；17ms/只，适合小集合
    rel = tq_data.relation("600000")           # 板块归属（行业/概念/自定义）
    df = tq_data.kline(period="1d", codes=["600000"], fields=["Close"], start="20261224", end="20261224")

命令行：
    python tq_data.py snap 600000 000001 --fields Now,Min,Zangsu
    python tq_data.py info 600000
    python tq_data.py exday 600000
    python tq_data.py rel 600000
    python tq_data.py kline 600000 --period 1m --start 20261224 --end 20261224 --fields Close,Volume

约束（实测 2026-12-25）：
- 客户端须运行并已登录、已开 TQ 数据服务；外部进程 init 约 0.02 s。
- 专业版 tqcenter 1.0.16 无 get_market_snapshot_batch（AI 1.3.4 才有）；本模块 snapshots 用线程池逐只。
- 订阅 subscribe_hq 上限 100 只/run，回调只给 Code（自行 snapshot 取数），见 samples/TQ策略_订阅桥.py。
- 量比/换手/市值在 get_more_info（非 snapshot）；主力净额公式仍走 tq_api/main_fund 或走进阶 exday。
- 账户 query_stock_positions/query_stock_asset 实测「账户ID无效」，暂不可用。
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import threading
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import tdx as _tdx  # noqa: E402  （同目录的工具模块：pick_home / tq_ascii_alias / tq_initialize / load_tq）

_lock = threading.Lock()
_state: dict = {"home": None, "tq": None}


def norm_code(code: str) -> str:
    """6 位补后缀；已带 .SH/.SZ/.BJ 的原样返回。"""
    c = str(code).strip().upper()
    if c.endswith((".SH", ".SZ", ".BJ")):
        return c
    c6 = c.zfill(6)
    if c6.startswith(("4", "8", "9")):
        return c6 + ".BJ"
    if c6.startswith(("6", "5")):
        return c6 + ".SH"
    if c6.startswith(("0", "1", "2", "3")):
        return c6 + ".SZ"
    return c6 + ".SH"


def code6(sym: str) -> str:
    return str(sym).strip().split(".")[0]


def _pymp_port(home: str) -> int | None:
    """读安装目录 TMTconfig.ini 的 [PYMP] Port（客户端启动时重写）。"""
    p = os.path.join(home, "TMTconfig.ini")
    try:
        raw = open(p, "rb").read()
    except OSError:
        return None
    for enc in ("utf-8", "gbk"):
        try:
            txt = raw.decode(enc)
            break
        except UnicodeDecodeError:
            txt = ""
    import re as _re
    sec = ""
    for line in txt.splitlines():
        s = line.strip()
        if s.startswith("[") and s.endswith("]"):
            sec = s[1:-1].strip().upper()
            continue
        if sec == "PYMP":
            m = _re.match(r"Port\s*=\s*(\d+)", s, _re.I)
            if m:
                return int(m.group(1))
    return None


def _port_open(port: int, timeout: float = 0.25) -> bool:
    import socket
    s = socket.socket()
    s.settimeout(timeout)
    try:
        return s.connect_ex(("127.0.0.1", port)) == 0
    finally:
        s.close()


def resolve_home(name: str | None = None) -> str:
    """有 name 就按名找；否则按「自有 TQ 服务的端口是否在听」挑正在运行的客户端（专业研究版 > AI > 其他）。"""
    if name:
        return _tdx.pick_home(name)
    def rank(d: str) -> int:
        b = os.path.basename(d)
        for i, kw in enumerate(("专业研究版", "AI", "MPV", "金融终端")):
            if kw in b:
                return i
        return 9
    homes = sorted(set(_tdx.list_homes()), key=rank)
    for h in homes:
        port = _pymp_port(h)
        if port and _port_open(port):
            return h
    running = []
    for r in _tdx.client_instances():
        d = os.path.dirname((r.get("path") or "").strip(chr(34)))
        if d and os.path.isdir(os.path.join(d, "PYPlugins", "sys", "tqcenter.py")):
            running.append(d)
    if running:
        return sorted(set(running), key=rank)[0]
    return _tdx.pick_home(None)


def connect(home: str | None = None):
    """初始化并返回 tq 单例（进程内只 init 一次；换 home 时重建）。"""
    with _lock:
        h = resolve_home(home)
        tq = _state["tq"]
        if tq is not None and _state["home"] == h:
            return tq
        if _state["tq"] is not None:
            try:
                _state["tq"].close()
            except Exception:
                pass
            _state["tq"] = None
        if "tqcenter" in sys.modules and _state["home"] not in (None, h):
            sys.modules.pop("tqcenter", None)
        tq = _tdx.load_tq(h)
        _tdx.tq_initialize(tq, h, os.path.abspath(__file__))
        _state.update({"home": h, "tq": tq})
        return tq


def info() -> dict:
    return {"home": _state.get("home"), "path": os.path.abspath(__file__)}


def close() -> None:
    with _lock:
        tq = _state.get("tq")
        if tq is not None:
            try:
                tq.close()
            finally:
                _state["tq"] = None


def _valid(v) -> bool:
    return isinstance(v, dict) and str(v.get("ErrorId", "0")) == "0" and bool(v.get("Now") or v.get("Name") or len(v) > 3)


def snapshot(code: str, home: str | None = None) -> dict | None:
    """单只快照；失败回 None。字段见 references/TQ取数提效_20261225.md。"""
    tq = connect(home)
    try:
        v = tq.get_market_snapshot(stock_code=norm_code(code))
    except Exception:
        return None
    if isinstance(v, dict) and str(v.get("ErrorId", "0")) == "0" and v.get("Now"):
        return v
    return None


def snapshots(codes, workers: int = 4, home: str | None = None) -> dict:
    """批量快照 {code6: snap}；专业版无 batch，走线程池逐只（实测 4 线程 ≈ 200 只用 1.9s）。"""
    tq = connect(home)
    syms = [norm_code(c) for c in codes]
    def one(s: str):
        try:
            v = tq.get_market_snapshot(stock_code=s)
        except Exception:
            return s, None
        if isinstance(v, dict) and str(v.get("ErrorId", "0")) == "0" and v.get("Now"):
            return s, v
        return s, None
    out = {}
    w = max(1, int(workers or 1))
    if w == 1:
        for s in syms:
            k, v = one(s)
            if v:
                out[code6(k)] = v
        return out
    with ThreadPoolExecutor(max_workers=w) as ex:
        for k, v in ex.map(one, syms):
            if v:
                out[code6(k)] = v
    return out


def more_info(code: str, home: str | None = None) -> dict | None:
    tq = connect(home)
    try:
        v = tq.get_more_info(stock_code=norm_code(code))
    except Exception:
        return None
    return v if isinstance(v, dict) and v else None


def more_infos(codes, workers: int = 4, home: str | None = None) -> dict:
    tq = connect(home)
    syms = [norm_code(c) for c in codes]
    def one(s: str):
        try:
            return s, tq.get_more_info(stock_code=s)
        except Exception:
            return s, None
    out = {}
    with ThreadPoolExecutor(max_workers=max(1, int(workers or 1))) as ex:
        for s, v in ex.map(one, syms):
            if isinstance(v, dict) and v:
                out[code6(s)] = v
    return out


def exday(code: str, count: int = 1, home: str | None = None):
    """个股交易统计（Amo/Vol 4×4 万元）。返回 list 或 None。"""
    tq = connect(home)
    try:
        r = tq.get_exday_data(stock_code=norm_code(code), count=int(count))
    except Exception:
        return None
    return r or None


def exdays(codes, count: int = 1, workers: int = 4, home: str | None = None) -> dict:
    tq = connect(home)
    syms = [norm_code(c) for c in codes]
    def one(s: str):
        try:
            return s, tq.get_exday_data(stock_code=s, count=int(count))
        except Exception:
            return s, None
    out = {}
    with ThreadPoolExecutor(max_workers=max(1, int(workers or 1))) as ex:
        for s, v in ex.map(one, syms):
            if v:
                out[code6(s)] = v
    return out


def relation(code: str, home: str | None = None) -> list:
    """个股板块归属：BlockCode/BlockName/BlockType/GPNume。"""
    tq = connect(home)
    try:
        r = tq.get_relation(stock_code=norm_code(code))
    except Exception:
        return []
    return r if isinstance(r, list) else []


def kline(period: str = "1d", codes=("600000",), fields=("Close",), start: str = "", end: str = "", home: str | None = None):
    """get_market_data 直通（1d：100 只 0.28s；1m：100 只 240 行 ~20s）。返回 dict[field] → DataFrame。"""
    tq = connect(home)
    syms = [norm_code(c) for c in codes]
    return tq.get_market_data(field_list=list(fields), stock_list=syms, start_time=start, end_time=end,
                              period=period, dividend_type="none", fill_data=True)


def pick(d: dict | None, fields) -> dict:
    """按字段名裁剪快照/信息字典（缺的键跳过）。"""
    if not isinstance(d, dict):
        return {}
    return {k: d.get(k) for k in fields if k in d}


def _print_stdout_utf8() -> None:
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


def main() -> int:
    _print_stdout_utf8()
    p = argparse.ArgumentParser(prog="tq_data.py", description="TQ(tqcenter) 共享取数助手")
    p.add_argument("--home", default=None, help="安装目录名片段：专业研究版 / AI测试版")
    sub = p.add_subparsers(dest="cmd", required=True)
    ps = sub.add_parser("snap"); ps.add_argument("codes", nargs="+"); ps.add_argument("--fields", default=""); ps.add_argument("--workers", type=int, default=4)
    pi = sub.add_parser("info"); pi.add_argument("codes", nargs="+"); pi.add_argument("--fields", default="")
    pe = sub.add_parser("exday"); pe.add_argument("codes", nargs="+"); pe.add_argument("--count", type=int, default=1)
    pr = sub.add_parser("rel"); pr.add_argument("codes", nargs="+")
    pk = sub.add_parser("kline"); pk.add_argument("codes", nargs="+"); pk.add_argument("--period", default="1d"); pk.add_argument("--fields", default="Close"); pk.add_argument("--start", default=""); pk.add_argument("--end", default="")
    a = p.parse_args()
    flds = [x.strip() for x in a.fields.split(",") if x.strip()] if getattr(a, "fields", "") else []
    try:
        if a.cmd == "snap":
            d = snapshots(a.codes, workers=a.workers, home=a.home) if len(a.codes) > 1 else ({code6(a.codes[0]): snapshot(a.codes[0], home=a.home)} if True else {})
            if flds:
                d = {k: pick(v, flds) for k, v in d.items()}
            print(json.dumps(d, ensure_ascii=False, default=str))
        elif a.cmd == "info":
            d = {code6(c): more_info(c, home=a.home) for c in a.codes}
            if flds:
                d = {k: pick(v, flds) for k, v in d.items()}
            print(json.dumps(d, ensure_ascii=False, default=str))
        elif a.cmd == "exday":
            print(json.dumps({code6(c): exday(c, a.count, home=a.home) for c in a.codes}, ensure_ascii=False, default=str))
        elif a.cmd == "rel":
            print(json.dumps({code6(c): relation(c, home=a.home) for c in a.codes}, ensure_ascii=False, default=str))
        elif a.cmd == "kline":
            k = kline(a.period, a.codes, flds or ["Close"], a.start, a.end, home=a.home)
            out = {f: (df.to_dict() if hasattr(df, "to_dict") else df) for f, df in k.items()}
            print(json.dumps(out, ensure_ascii=False, default=str)[:20000])
    finally:
        try:
            close()
        except Exception:
            pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())