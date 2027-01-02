#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""vis 国家队一句话（汇金系宽基 ETF 份额估算 → 工作台环境卡一行）。

口径（外部参照，2026-12-24 检索）：
  wj624/national-team-etf-flow : 35 只 / 13 类汇金系宽基篮子；
      净买卖 =（当日份额 − 上一交易日份额）× 当日价
  zheqi-fan/etf-monitor         : flow_t = (S_t − S_{t−1}) × NAV_t
      「份额变化是估算代理，识别不了持有人；国家队是媒体统称」
  lacrimosa-da/dsh-etf-monitor  : 盘中量比推定 = 现成交额 ÷ 已过分钟外推；
      溢价 = 市价 vs IOPV（腾讯 qt.gtimg.cn 第 78 项）

数据：腾讯 qt.gtimg.cn（第 72 项 = 基金总份额；已核 510300 == 上交所 TOT_VOL×10000）
      20 日均成交额 / 历史收盘 = 本地通达信 .day（D:\通达信\vipdoc）
      份额种子 = jsdelivr 镜像 wj624 `_etf_shares_cache.json`（只做种子与校验）
盘中份额未出 → 给「量比+溢价」疑似承接信号；盘后份额更新 → 给净申赎与主要方向。
输出 D:\股票\学习\vis\国家队_一句话.json（vis.national_sentence/1）
每 57 分钟由 Windows 任务 vis_national_watch 跑（schtasks）。
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import struct
import sys

BASE = r"D:\股票\学习"
VIS = os.path.join(BASE, "vis")
OUT = os.path.join(VIS, "国家队_一句话.json")
SHARES = os.path.join(VIS, "国家队_份额.json")
LOG = os.path.join(VIS, "国家队_一句话.log")
TDX = r"D:\通达信\vipdoc"
MIRROR = "https://cdn.jsdelivr.net/gh/wj624/national-team-etf-flow@main/_etf_shares_cache.json"
LATEST = "https://cdn.jsdelivr.net/gh/wj624/national-team-etf-flow@main/latest.json"
SCHEMA = "vis.national_sentence/1"

# 35 只 / 13 类（取 wj624 latest.json 2026-12-24）
BASKET = {
    "沪深300": ["510300", "510310", "510330", "159919", "515330"],
    "上证50": ["510050", "510100"],
    "中证500": ["510500", "512500", "159922"],
    "中证1000": ["512100", "560010", "159845", "159629", "159633"],
    "创业板": ["159915", "159952", "159977"],
    "创业板50": ["159949"],
    "科创板50": ["588000", "588050", "588080"],
    "上证180": ["510180"],
    "上证180金融": ["510230"],
    "深证100": ["159901"],
    "中证800": ["515800"],
    "中证A500": ["563360", "512050", "563800", "563220", "159338", "159352", "159361", "159351"],
    "MSCI中国A50": ["560050"],
}
CODES = [c for v in BASKET.values() for c in v]
CAT_OF = {c: k for k, v in BASKET.items() for c in v}
assert len(CODES) == 35 and len(set(CODES)) == 35 and len(BASKET) == 13

NOTE = "份额估算=全体持有人合计，非国家队持仓确证；篮子=wj624 汇金系35只/13类"


def _now():
    return dt.datetime.now()


def _mkt(code):
    return "sh" if code[0] == "5" else "sz"


def _qcode(code):
    return _mkt(code) + code


def _read_json(path, default=None):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def _atomic_write(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def _tj():
    try:
        if BASE not in sys.path:
            sys.path.insert(0, BASE)
        import 交易日  # noqa: F401
        return 交易日
    except Exception:
        return None


def today_is_trading(now):
    tj = _tj()
    if tj:
        try:
            return bool(tj.today_trading(now)[0])
        except Exception:
            pass
    return now.weekday() < 5


def latest_trade_day(now):
    tj = _tj()
    t = now.strftime("%Y%m%d")
    if tj:
        try:
            days = tj.load()
            arr = [d for d in days if d <= t]
            if arr:
                return arr[-1]
        except Exception:
            pass
    d = now.date()
    while d.weekday() >= 5:
        d -= dt.timedelta(days=1)
    return d.strftime("%Y%m%d")


def share_day(now):
    """此刻腾讯份额若为「新」的一天，对应哪个交易日。"""
    tj = _tj()
    t = now.strftime("%Y%m%d")
    hm = now.hour * 100 + now.minute
    if today_is_trading(now):
        if hm < 930:
            if tj:
                try:
                    p = tj.prev(t)
                    if p:
                        return p
                except Exception:
                    pass
            d = now.date() - dt.timedelta(days=1)
            while d.weekday() >= 5:
                d -= dt.timedelta(days=1)
            return d.strftime("%Y%m%d")
        return t
    return latest_trade_day(now)


# ---------------- 腾讯行情 ----------------
def fetch_quotes(timeout=12):
    import requests
    s = requests.Session()
    s.trust_env = False
    url = "https://qt.gtimg.cn/q=" + ",".join(_qcode(c) for c in CODES)
    r = s.get(url, headers={"User-Agent": "Mozilla/5.0", "Referer": "https://finance.qq.com/"}, timeout=timeout)
    r.raise_for_status()
    txt = r.content.decode("gbk", "replace")
    out = {}
    for seg in txt.split(";"):
        if "=" not in seg:
            continue
        body = seg.split("=", 1)[1].strip().strip('"')
        f = body.split("~")
        if len(f) < 82:
            continue
        code = f[2]
        if code not in CAT_OF:
            continue

        def _f(i):
            try:
                return float(f[i])
            except Exception:
                return None

        amt = _f(37)
        if amt is None and len(f) > 35:
            parts = f[35].split("/")
            if len(parts) == 3:
                try:
                    amt = float(parts[2]) / 1e4
                except Exception:
                    amt = None
        out[code] = {
            "name": f[1], "price": _f(3), "prev": _f(4), "pct": _f(32),
            "dt": f[30], "amount_wan": amt, "shares": _f(72), "iopv": _f(78),
        }
    return out or None


def fetch_xcheck(asof):
    """第三方 latest.json 的同日 net 做交叉校验（只读、缺则 None）。"""
    try:
        import requests
        s = requests.Session()
        s.trust_env = False
        r = s.get(LATEST, headers={"User-Agent": "Mozilla/5.0"}, timeout=15)
        r.raise_for_status()
        d = r.json()
        if str(d.get("asof", "")).replace("-", "") != asof:
            return None
        t = d.get("today") or {}
        if t.get("net") is None:
            return None
        return {"src": "wj624 latest.json", "net_yi": t.get("net"), "buy": t.get("buy_count"),
                "sell": t.get("sell_count")}
    except Exception:
        return None


# ---------------- 份额历史 ----------------
def load_shares():
    d = _read_json(SHARES, None)
    if isinstance(d, dict) and isinstance(d.get("dates"), dict):
        return {"dates": d["dates"], "flows": d.get("flows") or {}}
    return {"dates": {}, "flows": {}}


def save_shares(s):
    _atomic_write(SHARES, {
        "schema": "vis.national_shares/1",
        "updated": _now().isoformat(timespec="seconds"),
        "dates": s["dates"], "flows": s.get("flows") or {},
        "note": "腾讯第72项=基金总份额；种子=jsdelivr wj624 缓存；净额为估算",
    })


def seed_hist(n=30, timeout=60):
    import requests
    s = requests.Session()
    s.trust_env = False
    r = s.get(MIRROR, headers={"User-Agent": "Mozilla/5.0"}, timeout=timeout)
    r.raise_for_status()
    sh = (r.json().get("shares") or {})
    ks = sorted(k for k in sh if len(k) == 8 and k.isdigit())[-n:]
    dates = {}
    for k in ks:
        row = sh[k]
        dates[k] = {c: float(row[c]) for c in CODES if c in row}
    return dates


# ---------------- 通达信日线（ETF 价 ÷1000） ----------------
def tdx_rows(code):
    p = os.path.join(TDX, _mkt(code), "lday", _mkt(code) + code + ".day")
    try:
        b = open(p, "rb").read()
    except OSError:
        return []
    out = []
    for i in range(len(b) // 32):
        r = struct.unpack("<IIIIIfII", b[i * 32:i * 32 + 32])
        out.append((r[0], r[4] / 1000.0, r[5] or 0.0))
    return out


def _split_zeroed(s0, s1, p0, p1):
    """份额合并/折算识别（同 wj624 refresh.py）：
    份额骤变 |rs-1|>30% 且 价格(净值)反向变动 且 乘积在 0.6~1.6 → 非实际申赎，净额置 0。"""
    try:
        if not s0 or not s1 or not p0 or not p1:
            return False
        rs = float(s1) / float(s0)
        rn = float(p1) / float(p0)
        return abs(rs - 1.0) > 0.30 and (rs - 1.0) * (rn - 1.0) < 0 and 0.6 < rs * rn < 1.6
    except Exception:
        return False


def backfill_flows(sh):
    """用 TDX 收盘把历史份额差换成净额（只为 近5日 与核对）。"""
    dates = sorted(sh["dates"])
    if len(dates) < 2:
        return
    fl = sh.setdefault("flows", {})
    closes = {}
    for c in CODES:
        closes[c] = {d: cl for d, cl, _ in tdx_rows(c)}
    for i in range(1, len(dates)):
        d0, d1 = dates[i - 1], dates[i]
        if d1 in fl and isinstance(fl[d1], dict):
            continue
        h0 = sh["dates"].get(d0) or {}
        h1 = sh["dates"].get(d1) or {}
        net = 0.0
        cats = {}
        buy = sell = flat = 0
        zeroed = []
        for c in CODES:
            s0, s1 = h0.get(c), h1.get(c)
            cl = closes.get(c, {}).get(int(d1))
            if not s0 or not s1 or not cl:
                continue
            d = (s1 - s0) * cl / 1e8
            if _split_zeroed(s0, s1, closes.get(c, {}).get(int(d0)), cl):
                d = 0.0
                zeroed.append(c)
            net += d
            cats[CAT_OF[c]] = cats.get(CAT_OF[c], 0.0) + d
            if d > 0.001:
                buy += 1
            elif d < -0.001:
                sell += 1
            else:
                flat += 1
        fl[d1] = {"net": round(net, 2), "buy": buy, "sell": sell, "flat": flat,
                  "cats": sorted([[k, round(v, 2)] for k, v in cats.items()], key=lambda x: -x[1]),
                  "zeroed": zeroed}


# ---------------- 计算 ----------------
def flow_from_quotes(quotes, prev_row):
    net = 0.0
    cats = {}
    buy = sell = flat = 0
    zeroed = []
    for c in CODES:
        q = quotes.get(c) or {}
        s, p = q.get("shares"), (q.get("price") or q.get("prev"))
        s0 = (prev_row or {}).get(c)
        if not s or not p or not s0:
            continue
        d = (s - s0) * p / 1e8
        if _split_zeroed(s0, s, q.get("prev"), p):
            d = 0.0
            zeroed.append(c)
        net += d
        cats[CAT_OF[c]] = cats.get(CAT_OF[c], 0.0) + d
        if d > 0.001:
            buy += 1
        elif d < -0.001:
            sell += 1
        else:
            flat += 1
    return {"net": round(net, 2), "buy": buy, "sell": sell, "flat": flat,
            "cats": sorted([[k, round(v, 2)] for k, v in cats.items()], key=lambda x: -x[1]),
            "zeroed": zeroed}


def _same_as(row, quotes):
    n = 0
    for c in CODES:
        q = quotes.get(c) or {}
        s = q.get("shares")
        prev = (row or {}).get(c)
        if s and prev and abs(s - prev) < 1:
            n += 1
    return n >= 20


def w5_net(flows):
    ds = sorted(flows)
    tot = 0.0
    for d in ds[-5:]:
        v = flows[d]
        if isinstance(v, dict):
            tot += float(v.get("net") or 0)
    return round(tot, 1)


def _label(d):
    return f"{d[4:6]}-{d[6:]}"


def _cat_txt(cats, sign=1):
    pick = [c for c in cats if (c[1] >= 0.05 if sign > 0 else c[1] <= -0.05)][:2]
    if not pick:
        pick = cats[:2]
    return "、".join(f"{n} {v:+.1f} 亿" for n, v in pick)


def text_postclose(asof, rec, w5):
    net = rec["net"]
    cats = rec.get("cats") or []
    word = "净申购" if net >= 0 else "净赎回"
    head = f"{_label(asof)} 汇金系宽基 ETF 份额{word} {net:+.1f} 亿（{rec['buy']} 买 {rec['sell']} 卖）"
    if abs(net) < 0.5:
        return f"{_label(asof)} 汇金系宽基 ETF 份额基本持平（{net:+.1f} 亿）；近5日 {w5:+.1f} 亿"
    side = "主要买" if net >= 0 else "主要卖"
    return f"{head}，{side} {_cat_txt(cats, 1 if net >= 0 else -1)}；近5日 {w5:+.1f} 亿"


def text_await(today, asof, rec, w5):
    net = rec["net"]
    word = "净申购" if net >= 0 else "净赎回"
    cats = rec.get("cats") or []
    return f"{_label(today)} 份额待公布（最近 {_label(asof)}：{word} {net:+.1f} 亿，{_cat_txt(cats)}）"


def text_intraday(today, sigs, yest):
    head = f"{_label(today)} 盘中宽基 ETF 放量："
    if sigs:
        body = "、".join(f"{s['name']} 量比 {s['ratio']:.1f}× 溢价 {s['premium']:+.2f}%" for s in sigs[:2])
        tail = f" → 疑似承接（昨日份额{yest}）" if yest else " → 疑似承接"
        return head + body + tail
    mx = sigs[0]["ratio"] if sigs else None
    tail = f"（昨日份额 {yest}）" if yest else ""
    return f"{_label(today)} 盘中宽基 ETF 无放量承接信号（最高量比 {mx:.1f}×）{tail}" if mx else \
           f"{_label(today)} 盘中宽基 ETF 无放量承接信号{tail}"


# ---------------- 盘中量比/溢价 ----------------
def _progress(now):
    m = now.hour * 60 + now.minute + now.second / 60.0
    if m <= 9 * 60 + 30:
        return 0.02
    if m <= 11 * 60 + 30:
        e = m - (9 * 60 + 30)
    elif m < 13 * 60:
        e = 120
    elif m <= 15 * 60:
        e = 120 + (m - 13 * 60)
    else:
        e = 240
    return max(0.02, min(1.0, e / 240.0))


def intraday_stats(quotes, now):
    prog = _progress(now)
    t = int(now.strftime("%Y%m%d"))
    rows = []
    for c in CODES:
        q = quotes.get(c) or {}
        price, iopv, amt = q.get("price"), q.get("iopv"), q.get("amount_wan")
        if not price or not amt:
            continue
        base = None
        rws = [r for r in tdx_rows(c) if r[0] < t]
        amts = [a for _, _, a in rws[-20:] if a]
        if amts:
            base = sum(amts) / len(amts)
        ratio = (amt * 1e4 / base / prog) if base else None
        prem = (price - iopv) / iopv * 100 if iopv else None
        rows.append({"code": c, "name": (q.get("name") or c)[:10], "ratio": ratio,
                     "premium": prem, "amount_yi": amt / 1e4})
    rows = [r for r in rows if r["ratio"] is not None]
    rows.sort(key=lambda r: -r["ratio"])
    sigs = [r for r in rows if r["ratio"] >= 1.5 and (r["premium"] is None or r["premium"] >= 0)]
    return rows, sigs


# ---------------- 主流程 ----------------
def _write_stale(now, old, err):
    o = dict(old or {})
    o.update({
        "schema": SCHEMA,
        "generated": now.isoformat(timespec="seconds"),
        "stale": True,
        "error": (err or "")[:200],
        "rule": "vis.national_sentence/v1",
    })
    if not o.get("sentence"):
        o["sentence"] = "国家队份额估算未就绪（首次抓取失败，待下次 57 分钟刷新）"
        o.setdefault("phase", "stale")
    _atomic_write(OUT, o)
    _log(now, o.get("phase", "stale"), o.get("sentence", ""))
    return o


def _log(now, phase, sentence):
    try:
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(f"{now.isoformat(timespec='seconds')}\t{phase}\t{sentence}\n")
    except Exception:
        pass


def build(now=None, selftest=False):
    now = now or _now()
    sh = load_shares()
    dates = sh["dates"]
    if not dates:
        try:
            dates = seed_hist(30)
            sh["dates"] = dates
            if not dates:
                raise RuntimeError("seed empty")
        except Exception as e:
            return _write_stale(now, _read_json(OUT, None), f"seed: {e!r}")
    # 先补历史 flows（TDX 收盘）→ 供近5日
    try:
        backfill_flows(sh)
        save_shares(sh)
    except Exception:
        pass

    quotes = None
    err = None
    try:
        quotes = fetch_quotes()
        if not quotes:
            raise RuntimeError("quotes empty")
    except Exception as e:
        err = f"quotes: {e!r}"

    old = _read_json(OUT, None) or {}
    if quotes is None:
        return _write_stale(now, old, err)

    ds = sorted(sh["dates"])
    last = ds[-1]
    flows = sh.setdefault("flows", {})
    today = now.strftime("%Y%m%d")
    is_tr = today_is_trading(now)
    hm = now.hour * 100 + now.minute

    new_day = not _same_as(sh["dates"][last], quotes)
    if new_day:
        cur = share_day(now)
        rec = flow_from_quotes(quotes, sh["dates"][last])
        sh["dates"][cur] = {c: quotes[c]["shares"] for c in CODES if quotes.get(c) and quotes[c].get("shares")}
        flows[cur] = rec
        save_shares(sh)
        asof = cur
    else:
        asof = last
        rec = flows.get(asof) if isinstance(flows.get(asof), dict) else None

    w5 = w5_net(flows)
    detail = {
        "net_yi": rec["net"] if rec else None,
        "buy": rec["buy"] if rec else None, "sell": rec["sell"] if rec else None,
        "flat": rec["flat"] if rec else None,
        "cats": [{"name": k, "net_yi": v} for k, v in (rec.get("cats") or [])] if rec else [],
        "w5_net_yi": w5,
        "note": NOTE,
    }

    # 收盘后的新份额
    posted_today = new_day and asof == today
    sig = None
    if is_tr and 915 <= hm < 1505:
        rows, sigs = intraday_stats(quotes, now)
        yest = rec["net"] if rec else None
        ytxt = (f"{'净申购' if yest >= 0 else '净赎回'} {yest:+.1f} 亿") if yest is not None else ""
        if sigs:
            text = text_intraday(today, sigs, ytxt)
        else:
            mx = rows[0]["ratio"] if rows else None
            text = (f"{_label(today)} 盘中宽基 ETF 无放量承接信号（最高量比 {mx:.1f}×）"
                    + (f"（昨日份额 {ytxt}）" if ytxt else "")) if mx else \
                   (f"{_label(today)} 盘中宽基 ETF 无放量承接信号" + (f"（昨日份额 {ytxt}）" if ytxt else ""))
        phase = "intraday"
        detail["intraday"] = {"ratio_max": rows[0]["ratio"] if rows else None,
                              "code": rows[0]["code"] if rows else None,
                              "premium_pct": round(rows[0]["premium"], 2) if rows and rows[0]["premium"] is not None else None,
                              "signal": bool(sigs), "top": [{"code": r["code"], "ratio": round(r["ratio"], 2),
                                                             "premium": round(r["premium"], 2) if r["premium"] is not None else None}
                                                            for r in (sigs or rows)[:3]]}
    elif new_day and (posted_today or not is_tr or hm >= 1505):
        phase = "post_close"
        text = text_postclose(asof, rec, w5) if rec else "国家队份额估算无变化"
    elif is_tr and hm >= 1505:
        phase = "await_shares"
        text = text_await(today, asof, rec, w5) if rec else "国家队份额待公布"
    else:
        phase = "hold"
        text = text_postclose(asof, rec, w5) if rec else "国家队份额估算无变化"

    out = {
        "schema": SCHEMA,
        "generated": now.isoformat(timespec="seconds"),
        "as_of": asof,
        "as_of_label": _label(asof),
        "phase": phase,
        "stale": False,
        "sentence": text,
        "detail": detail,
        "rule": "vis.national_sentence/v1",
    }
    out["detail"]["xcheck"] = fetch_xcheck(asof)
    _atomic_write(OUT, out)
    _log(now, phase, text)
    if selftest:
        print(text)
        print(json.dumps(out["detail"], ensure_ascii=False)[:800])
    return out


def selftest():
    """复算 12-22→12-23 净额（TDX 收盘）对 wj624 138.8 亿。"""
    sh = load_shares()
    if not sh["dates"]:
        sh["dates"] = seed_hist(30)
    backfill_flows(sh)
    ds = sorted(sh["dates"])
    last = ds[-1]
    rec = sh["flows"].get(last) or {}
    print("asof", last, "net", rec.get("net"), "buy", rec.get("buy"), "sell", rec.get("sell"))
    print("cats", rec.get("cats")[:4] if rec.get("cats") else None)
    print("zeroed", rec.get("zeroed"))
    print("counts", "buy", rec.get("buy"), "sell", rec.get("sell"), "flat", rec.get("flat"))
    x = fetch_xcheck(last)
    print("xcheck", json.dumps(x, ensure_ascii=False) if x else None)
    if x and rec.get("net") is not None:
        print("diff", round(rec["net"] - float(x["net_yi"]), 2), "亿")
    save_shares(sh)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--selftest", action="store_true")
    ap.add_argument("--quiet", action="store_true")
    ap.add_argument("--now", default="")
    a = ap.parse_args()
    if a.selftest:
        selftest()
        return
    now = None
    if a.now:
        now = dt.datetime.strptime(a.now, "%Y-%m-%d %H:%M:%S")
    out = build(now=now)
    if not a.quiet:
        print(out.get("sentence", ""))


if __name__ == "__main__":
    main()
