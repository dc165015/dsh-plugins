#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""盘中宏观观测（vis）· 只观测、不判定、不进 env_band、不进 picks 门控

三项（对应 vis/宏观观测_外部范式与盘中指标_v1.md §五）：
  1) IC/IM 主力基差率   新浪 CFF_RE_IF0 / CFF_RE_IM0  vs  现货指数 000300 / 000852
  2) 10Y 国债期货 vs 上证 同向/背离   CFF_RE_T0  vs  s_sh000001
  3) 首板晋级率（昨涨停→今涨停）    本地 tdx/sync/序列_YYYYMMDD.txt

用法：
  python intraday_macro.py            # 只算并打印
  python intraday_macro.py --append    # 并追加到 盘中宏观观测_历史.jsonl
  python intraday_macro.py --append --out "D:/股票/学习/vis/盘中宏观观测.json"

设计约束：
  - 仅用标准库；数据源不可达时该字段置 None 并标 err，不伪造 0。
  - 分位只在历史样本 >= 20 时给，否则 null（避免 3 个点就算分位）。
  - 周六/周日：行情为上一交易日收盘，输出里标 stale=true，不当盘中值用。
"""
from __future__ import annotations

import argparse
import io
import json
import os
import re
import sys
import urllib.request
from datetime import datetime

VIS_DIR = r"D:\股票\学习\vis"
HIST = os.path.join(VIS_DIR, "盘中宏观观测_历史.jsonl")
DEFAULT_OUT = os.path.join(VIS_DIR, "盘中宏观观测.json")
XT = r"D:\股票\学习\tdx\sync"

SINA = "https://hq.sinajs.cn/list="
HDR = {"Referer": "https://finance.sina.com.cn", "User-Agent": "Mozilla/5.0"}

SYMS = {
    "IF0": "CFF_RE_IF0",
    "IM0": "CFF_RE_IM0",
    "T0": "CFF_RE_T0",
    "HS300": "s_sh000300",
    "CSI1000": "s_sh000852",
    "SZZS": "s_sh000001",
    "A50": "hf_CHA50CFD",
}


def fetch(codes: list[str]) -> dict[str, list[str]]:
    url = SINA + ",".join(codes)
    req = urllib.request.Request(url, headers=HDR)
    with urllib.request.urlopen(req, timeout=15) as r:
        raw = r.read().decode("gbk", "replace")
    out = {}
    for m in re.finditer(r'var hq_str_([A-Za-z0-9_]+)="([^"]*)"', raw):
        key, body = m.group(1), m.group(2)
        if body:
            out[key] = body.split(",")
    return out


def f(parts, i, default=None):
    try:
        v = parts[i]
        return float(v) if v not in ("", None) else default
    except Exception:
        return default


def basis(fut: list[str], spot: list[str]) -> dict:
    """基差率 = (期货最新 - 现货最新)/现货最新 × 100"""
    pf = f(fut, 3)  # 新浪商品格式：0开/1高/2低/3最新
    ps = f(spot, 1)  # 指数行：名称,最新价,涨跌额,涨跌幅,...
    if not pf or not ps:
        return {"basis_pct": None, "err": "no_quote"}
    b = (pf - ps) / ps * 100
    return {"fut": pf, "spot": ps, "basis_pct": round(b, 3)}


def pct_of_index(parts: list[str]) -> float | None:
    """指数行第 4 位是涨跌幅（%）"""
    return f(parts, 3)


def pct_of_a50(parts: list[str]) -> float | None:
    """A50 连续：0=最新, 7=昨收"""
    p, prev = f(parts, 0), f(parts, 7)
    if not p or not prev:
        return None
    return round((p - prev) / prev * 100, 3)


def zt_codes(path: str) -> set[str]:
    codes = set()
    with io.open(path, encoding="utf-8", errors="replace") as fh:
        for line in fh:
            parts = line.split("|")
            if len(parts) >= 2 and re.fullmatch(r"\d{6}", parts[1]):
                codes.add(parts[1])
    return codes


def promotion_rate() -> dict:
    files = sorted(
        (p for p in os.listdir(XT) if re.fullmatch(r"序列_\d{8}\.txt", p)), reverse=True
    )
    if len(files) < 2:
        return {"promotion_pct": None, "err": "need_two_days"}
    today_f, prev_f = files[0], files[1]
    t, p = zt_codes(os.path.join(XT, today_f)), zt_codes(os.path.join(XT, prev_f))
    if not p:
        return {"promotion_pct": None, "err": "prev_empty"}
    hit = t & p
    return {
        "prev_date": prev_f[3:11],
        "today_date": today_f[3:11],
        "prev_zt": len(p),
        "today_zt": len(t),
        "promoted": len(hit),
        "promotion_pct": round(len(hit) / len(p) * 100, 2),
        "stocks": sorted(hit),
    }


def percentile(values: list[float], x: float) -> float | None:
    if len(values) < 20:
        return None
    return round(sum(1 for v in values if v <= x) / len(values) * 100, 1)


def load_hist_basis() -> dict[str, list[float]]:
    keys = ("if_basis", "im_basis", "promotion")
    acc = {k: [] for k in keys}
    if not os.path.exists(HIST):
        return acc
    with io.open(HIST, encoding="utf-8") as fh:
        for line in fh:
            try:
                r = json.loads(line)
            except Exception:
                continue
            for k, path in (("if_basis", ("basis", "if", "basis_pct")),
                            ("im_basis", ("basis", "im", "basis_pct")),
                            ("promotion", ("promotion", "promotion_pct"))):
                node = r
                for p in path:
                    node = (node or {}).get(p) if isinstance(node, dict) else None
                if isinstance(node, (int, float)):
                    acc[k].append(float(node))
    return acc


def load_hist_t0(cur_date: str):
    """取「最近一条行情日 != 今日」记录里的 T0 收盘，用于算涨跌。
    同一天重复记录不得当昨日用（否则会得到 0.00% 的假涨跌）。"""
    if not os.path.exists(HIST):
        return None
    prev = None
    prev_qd = ""
    with io.open(HIST, encoding="utf-8") as fh:
        for line in fh:
            try:
                r = json.loads(line)
            except Exception:
                continue
            qd = r.get("market_day") or r.get("quote_date") or r.get("date")
            if qd and qd != cur_date:
                v = ((r.get("items") or {}).get("bond_vs_equity") or {}).get("T0")
                if isinstance(v, (int, float)):
                    prev = float(v)
                    prev_qd = qd
    return prev_qd, prev


def load_official_oi() -> dict | None:
    """读 vis/期指持仓_官方.csv（cffex_day.py 生成）：
    date,product,contract,volume,oi,prev_oi,... → 取最新日期 IF 主力的 volume/oi/prev_oi
    （文件缺失或首行为注释时静默返回 None，不编数）"""
    p = os.path.join(VIS_DIR, "期指持仓_官方.csv")
    if not os.path.exists(p):
        return None
    best = None
    with io.open(p, encoding="utf-8-sig", errors="replace") as fh:
        header = None
        for line in fh:
            parts = [x.strip() for x in line.split(",")]
            if not parts or parts[0].startswith("#") or not parts[0]:
                continue
            if header is None and "product" in parts:
                header = {k: i for i, k in enumerate(parts)}
                continue
            if header is None or parts[1].upper() != "IF":
                continue
            try:
                best = {
                    "date": parts[header["date"]],
                    "contract": parts[header.get("contract", 2)],
                    "volume": float(parts[header["volume"]]),
                    "oi": float(parts[header["oi"]]),
                    "prev_oi": float(parts[header["prev_oi"]]) if "prev_oi" in header else None,
                }
            except Exception:
                continue
    return best


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--append", action="store_true")
    ap.add_argument("--out", default=DEFAULT_OUT)
    a = ap.parse_args()

    q = fetch(list(SYMS.values()))
    md = ""
    for cell in q.get(SYMS["IF0"], []):
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", cell):
            md = cell
            break
    now = datetime.now()
    result = {
        "schema": "vis.intraday_macro/1",
        "ts": now.strftime("%Y-%m-%d %H:%M:%S"),
        "date": now.strftime("%Y-%m-%d"),
        "weekday": now.strftime("%a"),
        "mode": "observe_only",
        "note": "观测层：不判定、不进 env_band、不进 picks 门控；周末/盘后值为上一交易日收盘",
        "items": {},
        "err": [],
    }

    # 1 基差
    try:
        if_b, im_b = basis(q[SYMS["IF0"]], q[SYMS["HS300"]]), basis(q[SYMS["IM0"]], q[SYMS["CSI1000"]])
        hist = load_hist_basis()
        for tag, b, key in (("if", if_b, "if_basis"), ("im", im_b, "im_basis")):
            if b.get("basis_pct") is not None:
                b["pctile_260"] = percentile(hist[key], b["basis_pct"])
        result["items"]["basis"] = {"if": if_b, "im": im_b}
    except Exception as e:
        result["err"].append(f"basis:{e}")

    # 2 债期背离
    try:
        t_last = f(q[SYMS["T0"]], 3)
        prev_qd, t_prev_hist = load_hist_t0(md)  # 上一「不同行情日」的收盘；无则 None
        t_real, t_reason = None, None
        if not t_prev_hist:
            t_reason = "no_prev_day"
        elif not prev_qd or prev_qd == md:
            t_reason = "same_day_or_unknown_prev"  # 同一天重复记录不得当昨日，否则得到假涨跌
        elif abs(t_last - t_prev_hist) > 1e-9:
            t_real = round((t_last - t_prev_hist) / t_prev_hist * 100, 3)
        sz = pct_of_index(q[SYMS["SZZS"]])
        diverg = None
        if t_real is not None and sz is not None:
            diverg = "risk_off" if (sz < 0 < t_real) else ("liq_tight" if (sz < 0 and t_real < 0) else "same_sign")
        result["items"]["bond_vs_equity"] = {
            "T0": t_last, "T0_pct": t_real, "szzs_pct": sz, "divergence": diverg,
            "t_pct_reason": t_reason, "prev_quote_date": prev_qd or None,
        }
    except Exception as e:
        result["err"].append(f"bond:{e}")

    # 2b A50
    try:
        result["items"]["a50"] = {"last": f(q[SYMS["A50"]], 0), "pct": pct_of_a50(q[SYMS["A50"]])}
    except Exception as e:
        result["err"].append(f"a50:{e}")


    # 4 期指 OI（字段位未校准：给候选，不给单一值；有官方 CSV 才判）
    try:
        row = q.get(SYMS["IF0"], [])
        oi_cand = {
            "f4": f(row, 4),
            "f6": f(row, 6),
            "f15": f(row, 15),
        }
        official = load_official_oi()
        oi = {"candidates": oi_cand, "chosen": None,
              "verify": {"source": "vis/期指持仓_官方.csv", "official": official,
                         "status": "unverified" if official is None else "pending"}}
        if official:
            # 官方值当日 = 三字段各测一次：f4↔成交量、f6↔持仓量、f15↔昨持仓（12-18 实测正是此映射）
            for tag, key in (("f4", "volume"), ("f6", "oi"), ("f15", "prev_oi")):
                v, o = oi_cand.get(tag), official.get(key)
                if v is not None and o:
                    oi["verify"][tag + "_vs_" + key] = round(abs(v - o) / o, 6)
            hit = [t for t, k in (("f4", "volume"), ("f6", "oi"), ("f15", "prev_oi"))
                   if oi_cand.get(t) is not None and official.get(k) and abs(oi_cand[t] - official[k]) <= max(1.0, official[k] * 0.01)]
            off_date = (official or {}).get("date")
            q_date = result.get("market_day")
            if off_date and q_date and off_date != q_date:
                oi["verify"]["date_mismatch"] = {"official": off_date, "quotes": q_date,
                    "note": "官方日行情与行情时间戳不同日，仅作字段位映射校验，不算当日核对"}
            oi["verify"]["matched"] = hit
            oi["verify"]["status"] = "verified" if len(hit) == 3 and not oi["verify"].get("date_mismatch") \
                else ("date_mismatch" if len(hit) == 3 else ("partial" if hit else "mismatch"))
            oi["field_map"] = {"f4": "volume", "f6": "oi", "f15": "prev_oi"} if len(hit) == 3 else None
            if len(hit) == 3:
                oi["chosen"] = "f6"  # 持仓量口径
        result["items"]["futures_oi"] = oi
    except Exception as e:
        result["err"].append(f"oi:{e}")

    # 5 ETF 期权聚合（SSE commonQuery，官方口径：CP_RATE 与 LeavesCall/Put）
    try:
        d = md or now.strftime("%Y-%m-%d")
        u = ("http://query.sse.com.cn/commonQuery.do?sqlId=COMMON_SSE_ZQPZ_YSP_QQ_SJTJ_MRTJ_L"
             f"&tradeDate={d}")
        req = urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0", "Referer": "http://www.sse.com.cn/"})
        with urllib.request.urlopen(req, timeout=15) as x:
            j = json.loads(x.read().decode("utf-8"))
        rows = j.get("result") or []
        stats_dates = sorted({str(r.get("TRADE_DATE") or "") for r in rows})
        etf = []
        for r in rows:
            etf.append({
                "code": r.get("SECURITY_CODE"),
                "name": r.get("SECURITY_ABBR"),
                "cp_rate": float(r["CP_RATE"]) if r.get("CP_RATE") not in (None, "", "-") else None,
                "call_vol": int(r["CALL_VOLUME"].replace(",", "")) if r.get("CALL_VOLUME") else None,
                "put_vol": int(r["PUT_VOLUME"].replace(",", "")) if r.get("PUT_VOLUME") else None,
                "oi_call": int(r["LEAVES_CALL_QTY"].replace(",", "")) if r.get("LEAVES_CALL_QTY") else None,
                "oi_put": int(r["LEAVES_PUT_QTY"].replace(",", "")) if r.get("LEAVES_PUT_QTY") else None,
            })
        # 等权 PCR（只观测）
        pv = [e["put_vol"] / e["call_vol"] for e in etf if e["call_vol"] and e["put_vol"]]
        if not etf:
            raise RuntimeError(f"SSE 返回 0 行（{d} 非交易日或参数变动）")
        stats_date = stats_dates[0] if len(stats_dates) == 1 else (d if not stats_dates else ",".join(stats_dates))
        result["items"]["etf_option"] = {
            "date": stats_date, "requested_date": d, "stats_date": stats_date,
            "stats_lag": bool(stats_date and stats_date != d),
            "n": len(etf),
            "status": "ok" if d == (md or d) else "date_mismatch", "pcr_vol_equalweight": round(sum(pv) / len(pv), 3) if pv else None,
            "rows": etf, "source": "sse:COMMON_SSE_ZQPZ_YSP_QQ_SJTJ_MRTJ_L",
        }
    except Exception as e:
        result["err"].append(f"etf_option:{e}")

    # 3 晋级率
    try:
        result["items"]["promotion"] = promotion_rate()
    except Exception as e:
        result["err"].append(f"promotion:{e}")

    # stale 判定：行情时间戳与今日不同 → 非当日盘中
    try:
        md = md or ""
        result["quote_date"] = md
        result["market_day"] = md or now.strftime("%Y-%m-%d")
        result["stale"] = bool(md and md != now.strftime("%Y-%m-%d"))
    except Exception:
        result["stale"] = None
    # 非交易日守卫：全天读数一律标 as_of_last_trading_day，禁止当"今日盘中值"用
    result["freshness"] = "as_of_last_trading_day" if result.get("stale") else "live_or_same_day"

    os.makedirs(VIS_DIR, exist_ok=True)
    with io.open(a.out, "w", encoding="utf-8") as fh:
        json.dump(result, fh, ensure_ascii=False, indent=2)
    if a.append:
        with io.open(HIST, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(result, ensure_ascii=False) + "\n")

    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
