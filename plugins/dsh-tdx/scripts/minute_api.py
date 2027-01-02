# -*- coding: utf-8 -*-
"""按需分钟数据接口（T32，只服务点名代码，不做全市场批量）。

口径（单日量比，2026-12-11 按用户定义改）
  单日量比 = 今日累计量 ÷ 昨日同时段累计量（D:\股票\指标\基础指标\单日量比.tdx）
  分子：MCP 快照的当日累计量（免费、不需要 Key）
  分母：本地 lc1（vipdoc/*/minline/*.lc1）里上一交易日同一分钟序号的累计量

可选通道（只在需要【逐分钟 bar 本身】时才用，有 Key 额度限制）
  TdxAiData 数据服务（PYPlugins/TdxAiData.dll + 同目录 ini 的数据服务 Key）

失败形式（调用方必须处理）
  返回 {} 或 {"code": None}；附 src/reason 说明，不抛异常给 ind。

节流
  每代码 600 秒内复用缓存（OUTDIR/minute_cache.json），跨进程有效。
"""
from __future__ import annotations

import json
import os
import struct
import sys
import time
import urllib.request
from datetime import datetime

BASE = r"D:\股票\学习"
OUTDIR = os.path.join(BASE, "tdx", "sync")
TDX = r"D:\通达信\通达信AI测试版v7.82_20261127"
DLL_INI_DIR = os.path.join(TDX, "PYPlugins")
CACHE = os.path.join(OUTDIR, "minute_cache.json")
TTL = 600
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mcp_probe as _mcp                       # noqa: E402  端口 17709 优先 / 17710 兜底
URL = None                                     # 惰性：请求时走 _mcp.url()；探不到抛 McpUnavailable


# ---------- 基础 ----------
def _suffix(c: str) -> str:
    c = str(c).strip().zfill(6)
    if "." in c:
        return c
    if c.startswith(("43", "83", "87", "92")):
        return c + ".BJ"
    return c + (".SH" if c.startswith(("6", "9")) else ".SZ" if c.startswith(("0", "3")) else ".BJ")


def _bare(sym: str) -> str:
    return str(sym).split(".")[0].zfill(6)


def _lc1_path(sym: str) -> str:
    s = sym.lower()
    code = _bare(s)
    mkt = "sh" if s.endswith(".sh") else "sz" if s.endswith(".sz") else "bj"
    return os.path.join(TDX, "vipdoc", mkt, "minline", mkt + code + ".lc1")


def _rpc(method, params=None, timeout=60, retry=1):
    body = {"jsonrpc": "2.0", "id": 1, "method": method}
    if params is not None:
        body["params"] = params
    data = json.dumps(body, ensure_ascii=False).encode("utf-8")
    last = None
    for _ in range(retry + 1):
        try:
            _url = _mcp.url()   # 17709 优先 / 17710 兜底（TTL 300s 缓存）
            req = urllib.request.Request(_url, data=data, headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                d = json.loads(r.read().decode("utf-8", "replace"))
            if isinstance(d, dict) and "error" in d:
                last = d["error"]
            else:
                return d.get("result", d)
        except Exception as e:  # noqa: BLE001
            last = str(e)[:120]
        time.sleep(0.4)
    return {"ERR": last}


# ---------- 本地 lc1 ----------
def _read_lc1(sym: str, days: int = 6) -> list[tuple]:
    """读 lc1：32 字节/条 -> (date, hhmm, open, high, low, close, amount, vol)。"""
    p = _lc1_path(sym)
    if not os.path.exists(p):
        return []
    with open(p, "rb") as f:
        raw = f.read()
    n = len(raw) // 32
    rows = []
    for i in range(n):
        d, t, o, h, l, c, amt, vol, _r = struct.unpack("<HHfffffII", raw[i * 32:(i + 1) * 32])
        # lc1 日期：u16 = (year-2004)*2048 + month*100 + day
        year = d // 2048 + 2004
        rest = d % 2048
        month = rest // 100
        day = rest % 100
        if not (1 <= month <= 12 and 1 <= day <= 31):
            continue
        date = year * 10000 + month * 100 + day
        rows.append((date, t, o, h, l, c, amt, vol))
    dates = sorted({r[0] for r in rows})[-days:]
    keep = set(dates)
    out = [r for r in rows if r[0] in keep]
    out.sort(key=lambda x: (x[0], x[1]))
    return out


def _cum_by_minute(bars: list[tuple]) -> dict:
    """单日分钟 -> {hhmm: 累计量}。"""
    cum, tot = {}, 0.0
    for d, t, o, h, l, c, amt, vol in bars:
        tot += float(vol)
        cum[int(t)] = tot
    return cum


def _hhmm_str(t: int) -> str:
    return "%02d:%02d" % (t // 60, t % 60)


def get_history_minutes(code: str, days: int = 5) -> dict:
    """{YYYYMMDD: [[HH:MM,o,h,l,c,vol], ...]}；本地 lc1，不需要网络。"""
    sym = _suffix(code)
    rows = _read_lc1(sym, days + 1)
    out = {}
    for d, t, o, h, l, c, amt, vol in rows:
        out.setdefault(str(d), []).append([_hhmm_str(t), o, h, l, c, int(vol)])
    # 只留最近 days 个完整交易日
    ks = sorted(out)[-days:]
    return {k: out[k] for k in ks}


# ---------- 当日分钟（DLL 数据服务） ----------
def _dll():
    try:
        os.environ.setdefault("TDX_AI_DATA_LIB", os.path.join(DLL_INI_DIR, "TdxAiData.dll"))
        if r"C:\Users\PC\AppData\Roaming\Python\Python314\site-packages" not in sys.path:
            sys.path.insert(0, r"C:\Users\PC\AppData\Roaming\Python\Python314\site-packages")
        from tdxaidata.tdxaidata import _NativeTdxAiData  # noqa: PLC0415
        return _NativeTdxAiData.get_instance()
    except Exception:  # noqa: BLE001
        return None


def _load_cache() -> dict:
    try:
        with open(CACHE, encoding="utf-8") as f:
            return json.load(f)
    except Exception:  # noqa: BLE001
        return {}


def _save_cache(d: dict) -> None:
    os.makedirs(OUTDIR, exist_ok=True)
    tmp = CACHE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(d, f, ensure_ascii=False)
    os.replace(tmp, CACHE)


def _today_minute_one(sym: str, minute: int = 240) -> dict:
    """取当日在 minute 时点的分时条；返回 {'hhmm','o','h','l','c','vol','amt'} 或 {'ERR':...}。"""
    nat = _dll()
    if nat is None:
        return {"ERR": "dll_unavailable"}
    try:
        raw = nat.get_today_minute_data(sym, int(minute))
    except Exception as e:  # noqa: BLE001
        return {"ERR": "call_exc:%s" % str(e)[:80]}
    try:
        v = json.loads(raw) if raw else {}
    except Exception:  # noqa: BLE001
        return {"ERR": "bad_json"}
    if not isinstance(v, dict) or v.get("Error"):
        return {"ERR": str(v.get("Error") or "empty")[:80]}
    try:
        t = int(str(v["Time"][0]).zfill(6))
        hh, mm = t // 10000, (t // 100) % 100
        # DLL 的 Volume 单位是「手」，Amount 是「万元」，统一换算成股 / 元
        return {"hhmm": _hhmm_str(hh * 60 + mm), "o": float(v["Open"][0]),
                "h": float(v["High"][0]), "l": float(v["Low"][0]), "c": float(v["Close"][0]),
                "vol": float(v["Volume"][0]) * 100.0, "amt": float(v["Amount"][0]) * 10000.0}
    except Exception:  # noqa: BLE001
        return {"ERR": "parse"}


def get_minutes(codes, days: int = 5) -> dict:
    """当日分钟（按需、带 600 秒/代码缓存）。

    返回 {code: {"bars": [[HH:MM,o,h,l,c,vol], ...], "src": "dll"|"cache"|"none",
                  "reason": "", "cum_vol": float, "as_of": "HH:MM"}}
    """
    if isinstance(codes, str):
        codes = [codes]
    cache = _load_cache()
    now = time.time()
    out = {}
    for raw in codes:
        sym = _suffix(raw)
        key = _bare(sym)
        hit = cache.get(key)
        if hit and now - float(hit.get("ts", 0)) < TTL:
            out[key] = {"bars": hit.get("bars") or [], "src": "cache",
                        "reason": "", "cum_vol": hit.get("cum_vol"), "as_of": hit.get("as_of")}
            continue
        r = _today_minute_one(sym, 240)
        if "ERR" in r:
            out[key] = {"bars": [], "src": "none", "reason": r["ERR"], "cum_vol": None, "as_of": None}
            continue
        bars = [[r["hhmm"], r["o"], r["h"], r["l"], r["c"], int(r["vol"])]]
        cache[key] = {"ts": now, "bars": bars, "cum_vol": r["vol"], "as_of": r["hhmm"]}
        out[key] = {"bars": bars, "src": "dll", "reason": "", "cum_vol": r["vol"], "as_of": r["hhmm"]}
    try:
        _save_cache(cache)
    except Exception:  # noqa: BLE001
        pass
    return out


# ---------- 单日量比 ----------
def _elapsed_minutes(now=None) -> float:
    now = now or datetime.now()
    m = now.hour * 60 + now.minute + now.second / 60.0
    if m < 570:
        return 0.0
    if m <= 690:
        return m - 570
    if m < 780:
        return 120.0
    if m <= 900:
        return 120 + (m - 780)
    return 240.0


def _snap_vol(codes) -> dict:
    """MCP 快照取今日累计量（Volume）与现价，失败返回 {}。"""
    syms = [_suffix(c) for c in codes]
    out = {}
    for i in range(0, len(syms), 200):
        r = _rpc("get_market_snapshot_batch", {"stock_list": syms[i:i + 200]}, timeout=90)
        for sym, v in ((r or {}).get("Value") or {}).items():
            try:
                out[_bare(sym)] = (float(v.get("Volume") or 0), float(v.get("Now") or 0),
                                   float(v.get("LastClose") or 0))
            except (TypeError, ValueError):
                continue
    return out


def _now_hhmm():
    """当前交易分钟（HHMM 整数）；午休/收盘后夹到 11:30 / 15:00，开盘前返回 None。"""
    now = datetime.now()
    m = now.hour * 60 + now.minute
    if m < 570:
        return None
    if 690 < m < 780:
        m = 690
    if m > 900:
        m = 900
    return (m // 60) * 100 + m % 60


def ratio(codes, days: int = 1, hhmm: int | None = None) -> dict:
    """单日量比 = 今日累计量 ÷ 昨日同时段累计量（用户定义，单日量比.tdx）。

    公式（通达信）：N_TODAY=BARSLAST(DATE<>REF(DATE,1))+1; VT=SUM(V,N_TODAY);
                   N_YEST=REF(N_TODAY,N_TODAY); VY=REF(VT,N_YEST); 量比=VT/VY
    即：分母只取**昨日同一时点**的累计量，不做 N 日均值。
    days 默认 1（= 昨日）；>1 时取最近 days 个交易日同一时点的累计均值（平滑用，非用户定义口径）。
    src="minute"   —— 昨日同序号可得（用户口径）；
    src="estimate" —— 本地缺该分钟历史时，退回「昨日全天量 × 时间进度」并标注；
    src="none"     —— 无历史或无当日量。
    """
    if isinstance(codes, str):
        codes = [codes]
    target = hhmm if hhmm is not None else _now_hhmm()
    snap = _snap_vol(codes)
    out = {}
    today = datetime.now().strftime("%Y%m%d")
    for c in codes:
        key = _bare(_suffix(c))
        today_vol = (snap.get(key) or (0.0, 0.0, 0.0))[0] * 100.0  # MCP Volume 为「手」
        hist = get_history_minutes(c, days=days + 1)
        seq = [d for d in sorted(hist) if d != today][-days:]
        if not seq or today_vol <= 0:
            out[key] = {"ratio": None, "src": "none", "today_vol": today_vol, "base_avg": None,
                        "n_days": len(seq), "as_of": None, "note": "无历史分钟或无当日量"}
            continue
        base = []
        if target is not None:
            for d in seq:
                cum = _cum_by_minute([(int(d), int("".join(b[0].split(":"))), b[1], b[2], b[3],
                                      b[4], 0, b[5]) for b in hist[d]])
                ref = None
                for k, v in sorted(cum.items()):
                    if k <= target:
                        ref = v
                if ref:
                    base.append(ref)
        if base:
            avg = sum(base) / len(base)
            out[key] = {"ratio": round(today_vol / avg, 2) if avg > 0 else None, "src": "minute",
                        "today_vol": today_vol, "base_avg": round(avg, 0), "n_days": len(base),
                        "as_of": ("%02d:%02d" % (target // 100, target % 100)) if target else None,
                        "note": ""}
            continue
        prog = max(_elapsed_minutes() / 240.0, 0.0015)
        avg = sum(float(sum(float(b[5]) for b in hist[d])) for d in seq) / len(seq)
        out[key] = {"ratio": round(today_vol / (avg * prog), 2) if avg > 0 else None, "src": "estimate",
                    "today_vol": today_vol, "base_avg": round(avg, 0), "n_days": len(seq),
                    "as_of": None, "note": "本地缺该分钟历史，按昨日全天×时间进度 %.0f%%" % (prog * 100)}
    return out
def main(argv=None):
    import argparse
    ap = argparse.ArgumentParser(description="按需分钟数据（T32）")
    ap.add_argument("codes", nargs="*", help="股票代码，如 600000 000001")
    ap.add_argument("--codes-file")
    ap.add_argument("--days", type=int, default=1, help="分母回看交易日数（默认1=昨日，用户口径）")
    ap.add_argument("--ratio", action="store_true", help="算单日量比（今日累计÷昨日同时段累计）")
    a = ap.parse_args(argv)
    cs = list(a.codes or [])
    if a.codes_file and os.path.exists(a.codes_file):
        with open(a.codes_file, encoding="utf-8") as f:
            cs += [x.strip() for x in f.read().replace(",", "\n").split() if x.strip()]
    if not cs:
        print("没有代码（位置参数或 --codes-file）")
        return 2
    if a.ratio:
        r = ratio(cs, days=a.days)
        print(json.dumps(r, ensure_ascii=False, indent=1))
    else:
        r = get_minutes(cs, days=a.days)
        print(json.dumps(r, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
