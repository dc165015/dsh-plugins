# -*- coding: utf-8 -*-
"""zt_compare — 快照口径涨停名单（D61），并与 `zt_<date>.json`（tdx 现行口径）做集合差。

为什么需要：ind/队长手里的「外部（腾讯/东财）涨停数」（如 12-16 的 40、推算 35）没有可对账清单；
本脚本用本机快照/lday 按队长口径复算一份，并**解释**与 40/35 的差从哪来（旧 ST 5% 口径、涨幅口径）。

口径（队长 2026-12-16 定）：收盘价 = 当日最高（|Now-Max|<0.005）且 涨幅 ≥ 限幅 − 0.35%；ST 与普通同幅 10/20/30。
输出：
  tdx/synczt_tencent_<date>.json    快照口径名单（code/name/close/pct/limit_price/source…）
  tdx/synczt_old_st5_<date>.json    旧 ST 5% 口径下「多算」的票（解释 40）

    python zt_compare.py --date 20261216
"""
from __future__ import annotations

import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tdx_sync as t  # noqa: E402


def collect(date: str) -> tuple[dict, str]:
    """一次取数，返回 {code: (name, close, high, prev, limit, lp, pct, amount_wan)} 与来源标签。"""
    names = t._names()
    info = {}
    if date == t._stamp():          # 当日：实时快照（收盘后 Now=收盘、Max=当日最高、LastClose=前收）
        for sym, q in t._snap_many(t.syms(), workers=8).items():
            _o, hi, _lo, now, lc, amt, _v = q
            if now <= 0 or lc <= 0:
                continue
            code = sym.split(".")[0]
            nm = names.get(code, "")
            lp = t._limit_pct(code, nm)
            info[code] = (nm, round(now, 2), round(hi, 2), round(lc, 2),
                          round(lc * (1 + lp / 100) + 1e-9, 2), lp, round((now / lc - 1) * 100, 2), round(amt, 2))
        return info, "snapshot(get_market_snapshot)"
    for sym in t.syms():            # 历史日：lday 后两根
        code, sub = sym.split(".")
        sub = sub.lower()
        recs = t._lday_recs(os.path.join(t.TDX, "vipdoc", sub, "lday", f"{sub}{code}.day"), int(date), 2)
        if not recs or len(recs) < 2 or str(recs[-1][0]) != date:
            continue
        prev, close, high = recs[-2][4] / 100.0, recs[-1][4] / 100.0, recs[-1][2] / 100.0
        nm = names.get(code, "")
        lp = t._limit_pct(code, nm)
        info[code] = (nm, close, high, prev, round(prev * (1 + lp / 100) + 1e-9, 2), lp,
                      round((close / prev - 1) * 100, 2) if prev else 0.0, round(recs[-1][5] / 1e4, 2))
    return info, "lday"


def zt_rows(info: dict) -> list:
    rows = []
    for code, (nm, close, high, prev, lim, lp, pct, amt) in info.items():
        if abs(close - high) < 0.005 and pct >= lp - 0.35:
            rows.append({"code": code, "name": nm, "close": close, "pct": pct, "limit_price": lim,
                         "prev": prev, "high": high, "amount_wan": amt})
    rows.sort(key=lambda r: -r["pct"])
    return rows


def main() -> int:
    ap = argparse.ArgumentParser(prog="zt_compare.py")
    ap.add_argument("--date", default=None)
    ap.add_argument("--out", default="")
    a = ap.parse_args()
    date = a.date or t._stamp()
    info, src = collect(date)
    rows = zt_rows(info)
    doc = {"date": date, "generated": t.datetime.now().strftime("%Y-%m-%d %H:%M:%S"), "source": src,
           "rule": "收盘=当日最高(|Now-Max|<0.005) 且 涨幅≥限幅-0.35%；ST 与普通同幅(10/20/30)",
           "count": len(rows), "items": rows}
    out = a.out or os.path.join(t.OUTDIR, f"zt_tencent_{date}.json")
    json.dump(doc, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"快照口径涨停 {len(rows)} 只（{src}）→ {out}")

    # ① 与 tdx 现行口径 zt_<date>.json 集合差
    zt_path = os.path.join(t.OUTDIR, f"zt_{date}.json")
    if os.path.exists(zt_path):
        zt = json.load(open(zt_path, encoding="utf-8")).get("items", []) or []
        mine, theirs = {r["code"] for r in rows}, {r["code"] for r in zt}
        print(f"zt_{date}.json = {len(zt)} 只；集合差：多 {sorted(mine - theirs)} 少 {sorted(theirs - mine)}")
    else:
        print(f"缺 {zt_path}，跳过集合差")

    # ② 旧 ST 5% 口径：解释外部「40」
    st5 = [{"code": c, "name": nm, "close": close, "pct": pct,
            "limit5": round(prev * 1.05 + 1e-9, 2), "limit_now": lim,
            "zt_now": abs(close - high) < 0.005 and pct >= lp - 0.35}
           for c, (nm, close, high, prev, lim, lp, pct, amt) in info.items()
           if "ST" in nm.upper() and close >= round(prev * 1.05 + 1e-9, 2) - 0.005]
    st5.sort(key=lambda r: -r["pct"])
    json.dump({"date": date, "generated": t.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
               "note": "旧 ST 5% 口径下算涨停的 ST 票（zt_now=现行同幅口径是否仍算）",
               "count": len(st5), "items": st5},
              open(os.path.join(t.OUTDIR, f"zt_old_st5_{date}.json"), "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)
    if st5:
        print(f"旧 ST 5% 口径多算 {len(st5)} 只：")
        for r in st5:
            print(f"    {r['code']} {r['name']} 收 {r['close']} {r['pct']}%  5%价 {r['limit5']} / 现行价 {r['limit_now']}"
                  f"  现行还算涨停={r['zt_now']}")

    # ③ 「收盘==涨停价」口径（at_limit，与 ind 的 at_limit 同义）与 strict 的差
    strict_codes = {r["code"] for r in rows}
    atl = {c for c, (nm, close, high, prev, lim, lp, pct, amt) in info.items() if close >= lim - 0.005}
    print(f"at_limit 口径（收盘≥涨停价）：{len(atl)} 只；与 strict 的差：strict 独有 {sorted(strict_codes - atl)} /"
          f" at_limit 独有 {sorted(atl - strict_codes)}")

    # ④ 解释「35」：不校验收盘封板、只按涨幅的口径
    loose = [c for c, (nm, close, high, prev, lim, lp, pct, amt) in info.items() if pct >= lp - 0.35]
    print(f"只看涨幅(pct≥限幅-0.35，不校验收盘=最高)：{len(loose)} 只，比现行口径多 {sorted(set(loose) - {r['code'] for r in rows})}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
