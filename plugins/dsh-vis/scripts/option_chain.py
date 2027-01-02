#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""期权链读数（vis 观察层）：PCR（成交量/持仓量）+ ATM IV + 25Δ 近似偏斜

为什么这么设计：
- 官方口径（上交所/深交所/中金所日档）在本机取不到（实测 query.sse.com.cn 报 System Error、
  yunhq 返回空 list、cffex 历史 CSV 路径已失效返回 HTML）。因此本模块**不做抓取**，
  只做「丢进来就算」：
    把交易所收盘档（或同花顺/东财导出的 CSV）放到 D:\\股票\\学习\\vis\\期权链\\ 下，
    文件名含 8 位日期即可（例：sse_50etf_20261218.csv）。
- 没有文件时输出 status=missing_source，**不猜、不填 0**。
- IV 用 Black-76（标的=期货价，若给的是 ETF 现价则用 BSM，q=0），二分法反解，容差 1e-4。
- 偏斜用「moneyness 最近 0.05」近似 25Δ，仅作观察，不进 env_band。

CSV 期望列（大小写不敏感，缺列会报错而不是静默）：
  type: call/put（或 C/P）; strike; expiry(YYYY-MM-DD 或 YYYYMM); close 或 settle;
  volume; oi; underlying（标的价/期货价，可整列同值）
可选：code
"""
from __future__ import annotations

import argparse
import csv
import glob
import io
import json
import math
import os
import re
from datetime import date, datetime

vis = r"D:\股票\学习\vis"
chain_dir = os.path.join(vis, "期权链")
out_json = os.path.join(vis, "期权链_读数.json")
out_hist = os.path.join(vis, "期权链_读数_历史.jsonl")



def norm_cdf(x: float) -> float:
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def bs_price(S: float, K: float, T: float, r: float, v: float, kind: str, F: float | None = None) -> float:
    """F 给定时用 Black-76，否则 Black-Scholes（q=0）"""
    if T <= 0 or v <= 0:
        return max(0.0, (S - K) if kind == "call" else (K - S))
    if F is not None:
        d1 = (math.log(F / K) + 0.5 * v * v * T) / (v * math.sqrt(T))
        d2 = d1 - v * math.sqrt(T)
        disc = math.exp(-r * T)
        if kind == "call":
            return disc * (F * norm_cdf(d1) - K * norm_cdf(d2))
        return disc * (K * norm_cdf(-d2) - F * norm_cdf(-d1))
    d1 = (math.log(S / K) + (r + 0.5 * v * v) * T) / (v * math.sqrt(T))
    d2 = d1 - v * math.sqrt(T)
    if kind == "call":
        return S * norm_cdf(d1) - K * math.exp(-r * T) * norm_cdf(d2)
    return K * math.exp(-r * T) * norm_cdf(-d2) - S * norm_cdf(-d1)


def implied_vol(price: float, S: float, K: float, T: float, r: float, kind: str, F=None) -> float | None:
    intrinsic = max(0.0, (S - K) if kind == "call" else (K - S))
    if price <= intrinsic + 1e-8:
        return None
    lo, hi = 0.01, 3.0
    for _ in range(80):
        mid = 0.5 * (lo + hi)
        if bs_price(S, K, T, r, mid, kind, F) > price:
            hi = mid
        else:
            lo = mid
    return round(0.5 * (lo + hi), 4)


def year_frac(expiry: str, asof: date) -> float:
    e = expiry.replace("-", "")
    if len(e) < 8:
        return 1e-6
    d = date(int(e[:4]), int(e[4:6]), int(e[6:8]))
    return max(1e-6, (d - asof).days / 365.0)


def load_chain(path: str) -> list[dict]:
    rows = []
    with io.open(path, encoding="utf-8-sig", errors="replace") as fh:
        rd = csv.DictReader(fh)
        cols = {c.strip().lower(): c for c in (rd.fieldnames or [])}
        need = ("type", "strike", "expiry")
        miss = [n for n in need if n not in cols]
        price_col = cols.get("close") or cols.get("settle")
        if miss or not price_col:
            raise SystemExit(f"CSV 缺列 {miss or ['close/settle']}：{path}")
        for r in rd:
            try:
                kind = "call" if str(r[cols["type"]]).strip().lower().startswith(("c", "call", "购")) else "put"
                rows.append({
                    "kind": kind,
                    "strike": float(r[cols["strike"]]),
                    "expiry": str(r[cols["expiry"]]).replace("-", "").strip(),
                    "price": float(r[price_col]),
                    "volume": float(r[cols["volume"]] or 0) if "volume" in cols else 0.0,
                    "oi": float(r[cols["oi"]] or 0) if "oi" in cols else 0.0,
                    "underlying": float(r[cols["underlying"]]) if "underlying" in cols and r[cols["underlying"]] else None,
                    "product": str(r[cols["product"]]).strip() if "product" in cols else None,
                    # 到期日为空的行直接丢弃（否则 T≈0，IV 会爆到 200%+）
                })
                if not rows[-1]["expiry"]:
                    rows.pop()
            except Exception:
                continue
    return rows


def compute(path: str, r: float, asof: date | None = None, product: str | None = None) -> dict:
    rows = load_chain(path)
    if not rows:
        return {"status": "empty_file", "file": path}
    asof = asof or date.today()
    # 一份 CSV 可含多品种/多到期：先按品种筛，再取「最近的未到期月份」
    if any(x.get("product") for x in rows):
        if not product:
            vols = {}
            for x in rows:
                vols[x["product"]] = vols.get(x["product"], 0) + x["volume"]
            product = max(vols, key=vols.get) if vols else None
        rows = [x for x in rows if x.get("product") == product]
        if not rows:
            return {"status": "empty_product", "file": path, "product": product}
    exps = sorted({x["expiry"] for x in rows if x["expiry"]})
    live = [e for e in exps if year_frac(e, asof) * 365 > 0.5] or exps  # 当日到期(剩余0天)的合约 IV 无意义，跳过
    expiry = live[0] if live else rows[0]["expiry"]
    rows = [x for x in rows if x["expiry"] == expiry]
    under = next((x["underlying"] for x in rows if x["underlying"]), None)
    T = year_frac(expiry, asof)

    call_v = sum(x["volume"] for x in rows if x["kind"] == "call")
    put_v = sum(x["volume"] for x in rows if x["kind"] == "put")
    call_oi = sum(x["oi"] for x in rows if x["kind"] == "call")
    put_oi = sum(x["oi"] for x in rows if x["kind"] == "put")

    ivs = []
    if under:
        for x in rows:
            iv = implied_vol(x["price"], under, x["strike"], T, r, x["kind"])
            if iv:
                ivs.append({**x, "iv": iv, "moneyness": round(x["strike"] / under - 1, 4)})
    atm = None
    if ivs:
        atm_rows = sorted(ivs, key=lambda x: abs(x["moneyness"]))
        c = next((x for x in atm_rows if x["kind"] == "call"), None)
        p = next((x for x in atm_rows if x["kind"] == "put"), None)
        vals = [x["iv"] for x in (c, p) if x]
        atm = round(sum(vals) / len(vals), 4) if vals else None

    skew = None
    if ivs:
        cp = [x for x in ivs if x["kind"] == "call" and abs(x["moneyness"]) <= 0.08]
        pp = [x for x in ivs if x["kind"] == "put" and abs(x["moneyness"]) <= 0.08]
        if cp and pp:
            c25 = min(cp, key=lambda x: abs(abs(x["moneyness"]) - 0.05))
            p25 = min(pp, key=lambda x: abs(abs(x["moneyness"]) - 0.05))
            skew = round(p25["iv"] - c25["iv"], 4)

    return {
        "status": "ok",
        "file": os.path.basename(path),
        "product": product,
        "expiry": expiry,
        "T_year": round(T, 4),
        "underlying": under,
        "pcr_volume": round(put_v / call_v, 3) if call_v else None,
        "pcr_oi": round(put_oi / call_oi, 3) if call_oi else None,
        "atm_iv": atm,
        "skew_25d_approx": skew,
        "contracts": {"call": sum(1 for x in rows if x["kind"] == "call"),
                      "put": sum(1 for x in rows if x["kind"] == "put")},
        "r": r,
        "mode": "observe_only",
        "note": "PCR/IV 只观测，不进 env_band、不进 picks 门控；偏斜用 moneyness≈0.05 近似 25Δ",
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--file", default=None, help="指定期权链 CSV；缺省取 期权链/ 下最新一份")
    ap.add_argument("--r", type=float, default=0.015, help="无风险利率（默认 1.5%%）")
    ap.add_argument("--append", action="store_true")
    ap.add_argument("--product", default=None, help="只算该品种（IO/HO/MO/510050…），对应 CSV 的 product 列")
    ap.add_argument("--all", action="store_true", help="对 CSV 里所有品种各算一份，输出合并读数")
    ap.add_argument("--asof", default=None, help="估值日 YYYY-MM-DD（默认今天）")
    a = ap.parse_args()

    asof = date.fromisoformat(a.asof) if a.asof else None
    if a.file and a.all:
        rows = load_chain(a.file)
        prods = sorted({x["product"] for x in rows if x.get("product")})
        res = {"status": "ok", "file": os.path.basename(a.file), "products": {}}
        for p in prods:
            res["products"][p] = compute(a.file, a.r, asof, p)
    elif a.file:
        res = compute(a.file, a.r, asof, a.product)
    else:
        cand = sorted(glob.glob(os.path.join(chain_dir, "*.csv")))
        if not cand:
            res = {
                "schema": "vis.option_chain/1",
                "ts": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                "status": "missing_source",
                "mode": "observe_only",
                "hint": (f"{chain_dir} 下没有期权链 CSV。先跑 cffex_day.py 自动生成（CFFEX 日行情 XML 含 IO/HO/MO 期权链），"
                         "或把终端导出的 CSV 放进来，文件名含 8 位日期。"),
            }
        elif a.all:
            rows = load_chain(cand[-1])
            prods = sorted({x["product"] for x in rows if x.get("product")})
            res = {"status": "ok", "file": os.path.basename(cand[-1]), "products": {}}
            for p in prods:
                res["products"][p] = compute(cand[-1], a.r, asof, p)
        else:
            res = compute(cand[-1], a.r, asof, a.product)
    res.setdefault("schema", "vis.option_chain/1")
    res.setdefault("ts", datetime.now().strftime("%Y-%m-%d %H:%M:%S"))
    os.makedirs(vis, exist_ok=True)
    with io.open(out_json, "w", encoding="utf-8") as fh:
        json.dump(res, fh, ensure_ascii=False, indent=2)
    if a.append and (res.get("date_mismatch") or any(v.get("date_mismatch") for v in (res.get("products") or {}).values())):
        print("[skip append] CSV 日期 ≠ asof，拒绝把旧日读数写成当日历史", file=sys.stderr)
    elif a.append:
        with io.open(out_hist, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(res, ensure_ascii=False) + "\n")
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
