#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
options_chain.py -- A 股票场内 ETF 期权链每日 CSV 导出（上交所 5 标的 + 深交所 4 标的）

用法:
  python options_chain.py                     # 今天盘后快照 -> etf_options_YYYYMMDD.csv
  python options_chain.py --date 20261223     # 历史某交易日（<= 昨天）
  python options_chain.py --date 20261224 --mode snapshot
  python options_chain.py --out D:\tmp        # 改输出目录

数据源（全部直连，不走系统代理；仅标准库）:
  快照: 上交所 DRHY 合约表 + 深交所 option_drhy 合约表(挂则 sina OP 列表兜底)
        + 上交所 yunhq T 型报价(官方 last/量/持仓, 主源)
        + 新浪 CON_OP 实时快照(最新/量/持仓; 深交所与兜底) + 新浪 ETF 现价
  历史: 当前合约表 + 新浪 OP_UP/DOWN 过期月合约；close/volume 依次取
        东财 kline -> 新浪日线(仅 SSE) -> 新浪末笔(日期==目标日)

输出列（vis 消费端 dsh-vis/scripts/option_chain.py load_chain 兼容）:
  product,code,type,strike,expiry,close,settle,volume,oi,underlying
    product   标的代码(510050/159915/...)
    code      合约编码(上交所 SECURITY_ID / 深交所 hybm)
    type      call / put
    strike    行权价
    expiry    YYYY-MM-DD
    close     收盘价(历史=当日收盘; 快照=收盘后最新)
    settle    结算价(无则空)
    volume    成交量(张)
    oi        持仓量(张); 历史模式拿不到则空(load_chain 会把空当 0)
    underlying 标的当日收盘价(数值)
"""
import argparse
import csv
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime

OUT_DIR = r"D:\股票\学习\vis\期权链"
FILENAME = "etf_options_{}.csv"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/126.0 Safari/537.36")
COLUMNS = ["product", "code", "type", "strike", "expiry", "close",
           "settle", "volume", "oi", "underlying"]
SSE_REF = "http://www.sse.com.cn/"
SZSE_REF = "https://www.szse.cn/"
SINA_REF = "https://finance.sina.com.cn/"
SINA_OPT_REF = "https://stock.finance.sina.com.cn/"
EM_REF = "https://quote.eastmoney.com/"
EM_UT = "fa5fd1943c7b386f172d6893dbfba10b"
YUNHQ_REF = "https://www.sse.com.cn/"
YUNHQ_FIELDS = "contractid,last,chg_rate,presetpx,exepx,volume,open_interest,amount,high,low,open"
SSE_PRODS = ["510050", "510300", "510500", "588000", "588080"]
SZSE_PRODS = ["159901", "159915", "159919", "159922"]

# 标的代码 -> 新浪 ETF 行情代码
SINA_UND = {
    "510050": "sh510050", "510300": "sh510300", "510500": "sh510500",
    "588000": "sh588000", "588080": "sh588080",
    "159901": "sz159901", "159915": "sz159915", "159919": "sz159919",
    "159922": "sz159922",
}

_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def http_get(url, referer="", retries=3, timeout=20, sleep=0.4):
    """直连 GET；依次按 utf-8 / gb18030 解码。失败重试。"""
    last = None
    for i in range(retries):
        try:
            hdrs = {"User-Agent": UA, "Accept": "*/*",
                    "Accept-Language": "zh-CN,zh;q=0.9"}
            if referer:
                hdrs["Referer"] = referer
            req = urllib.request.Request(url, headers=hdrs)
            with _OPENER.open(req, timeout=timeout) as r:
                b = r.read()
            for enc in ("utf-8", "gb18030"):
                try:
                    return b.decode(enc)
                except UnicodeDecodeError:
                    pass
            return b.decode("gb18030", "replace")
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(sleep * (i + 1))
    raise RuntimeError("GET failed %s: %r" % (url[:100], last))


def fmt_expiry(s):
    s = str(s or "").strip().replace("/", "-")
    if not s:
        return ""
    m = re.match(r"^(\d{4})-?(\d{2})-?(\d{2})", s)
    return "%s-%s-%s" % m.groups() if m else ""


def to_float(v):
    s = str(v if v is not None else "").strip().replace(",", "")
    if not s or s in ("-", "--"):
        return None
    try:
        return float(s)
    except ValueError:
        return None


def prod_from_text(s):
    s = str(s or "")
    m = re.search(r"\((\d{6})\)", s)
    if m:
        return m.group(1)
    m = re.match(r"^(\d{6})", s)
    return m.group(1) if m else ""


# ---------------------------------------------------------------- 官方合约表
def fetch_sse_drhy():
    q = urllib.parse.urlencode({
        "sqlId": "SSE_ZQPZ_YSP_GGQQZSXT_XXPL_DRHY_SEARCH_L",
        "isPagination": "false", "expireDate": "", "securityId": ""})
    t = http_get("https://query.sse.com.cn/commonQuery.do?" + q,
                 referer=SSE_REF, timeout=30)
    return (json.loads(t) or {}).get("result") or []


def fetch_szse_drhy():
    """深交所当日合约，分页必须走 PAGENO（每页固定 20 条）。"""
    rows, total, page = [], None, 1
    while page <= 80:
        q = urllib.parse.urlencode({
            "SHOWTYPE": "JSON", "CATALOGID": "option_drhy",
            "TABKEY": "tab1", "PAGENO": page})
        t = http_get("https://www.szse.cn/api/report/ShowReport/data?" + q,
                     referer=SZSE_REF, timeout=30)
        j = json.loads(t)
        d = j[0] if isinstance(j, list) else j
        if total is None:
            try:
                total = int(d.get("recordcount") or 0)
            except Exception:  # noqa: BLE001
                total = 0
        data = d.get("data") or []
        if not data:
            break
        rows.extend(data)
        if total and len(rows) >= total:
            break
        page += 1
        time.sleep(0.15)
    return rows, total


def sse_timsave(sse):
    ts = ""
    for r in sse:
        t = str(r.get("TIMESAVE") or "")
        if t > ts:
            ts = t
    return ts.replace("-", "")


def fetch_yunhq(prod):
    """上交所 yunhq T 型报价（http 明文 32041，https 会 SSL WRONG_VERSION_NUMBER）。
    返回 (date8, {contractid: {last, chg, preset(前结算), strike, volume, oi}})。"""
    u = ("http://yunhq.sse.com.cn:32041/v1/sho/list/tstyle/%s?select=%s"
         % (prod, YUNHQ_FIELDS))
    t = http_get(u, referer=YUNHQ_REF, timeout=20, retries=2, sleep=0.3)
    j = json.loads(t)
    out = {}
    for row in j.get("list") or []:
        if not isinstance(row, list) or len(row) < 7:
            continue
        out[str(row[0])] = {
            "last": to_float(row[1]), "chg": to_float(row[2]),
            "preset": to_float(row[3]), "strike": to_float(row[4]),
            "volume": to_float(row[5]), "oi": to_float(row[6])}
    return str(j.get("date") or ""), out


def apply_yunhq(recs, d8, log):
    """SSE 快照主源 yunhq：close=last, volume, oi。只含当日活跃合约；date != d8 不用。"""
    by_cid = {}
    for code, rec in recs.items():
        cid = rec.get("contract_id")
        if cid:
            by_cid[cid] = rec
    if not by_cid:
        return 0
    prods = sorted(set(rec["product"] for rec in recs.values()
                       if rec.get("src", "").startswith("sse")))
    n_applied = 0
    for prod in prods:
        try:
            ydate, ym = fetch_yunhq(prod)
        except Exception as e:  # noqa: BLE001
            log("[warn] yunhq %s failed: %r" % (prod, e))
            continue
        if ydate != d8:
            log("[warn] yunhq %s date=%s != %s, skip (sina fallback)" % (prod, ydate, d8))
            continue
        n = 0
        for cid, y in ym.items():
            rec = by_cid.get(cid)
            if not rec:
                continue
            if y["last"] is not None and y["last"] > 0:
                rec["close"] = y["last"]
                rec["src"] = "sse_yunhq"
            if y["volume"] is not None:
                rec["volume"] = y["volume"]
            if y["oi"] is not None:
                rec["oi"] = y["oi"]
            n += 1
        n_applied += n
        log("[yunhq] %s date=%s matched=%d/%d" % (prod, ydate, n, len(ym)))
        time.sleep(0.08)
    return n_applied


def make_rec(code, product, typ, strike, expiry, name, src):
    return {"code": code, "product": product, "type": typ, "strike": strike,
            "expiry": expiry, "name": name, "close": None, "settle": None,
            "volume": None, "oi": None, "underlying": None, "src": src}


def recs_from_sse(sse, d8):
    ts = sse_timsave(sse)
    fresh = (ts == d8)
    recs = {}
    for r in sse:
        code = str(r.get("SECURITY_ID") or "").strip()
        if not code:
            continue
        prod = (prod_from_text(r.get("SECURITYNAMEBYID"))
                or prod_from_text(r.get("CONTRACT_ID"))
                or prod_from_text(r.get("CONTRACT_SYMBOL")))
        expiry = fmt_expiry(r.get("EXPIRE_DATE"))
        start = fmt_expiry(r.get("START_DATE"))
        cp = str(r.get("CALL_OR_PUT") or "").strip()
        nm = str(r.get("CONTRACT_SYMBOL") or "")
        if cp == "认购":
            typ = "call"
        elif cp == "认沽":
            typ = "put"
        elif "购" in nm and "沽" not in nm:
            typ = "call"
        elif "沽" in nm:
            typ = "put"
        else:
            typ = ""
        rec = make_rec(code, prod, typ, to_float(r.get("EXERCISE_PRICE")),
                       expiry, nm, "sse")
        rec["start"] = start
        rec["contract_id"] = str(r.get("CONTRACT_ID") or "").strip()
        if fresh:
            rec["settle"] = to_float(r.get("SETTL_PRICE"))
            rec["close"] = to_float(r.get("SECURITY_CLOSEPX"))
            rec["und_px"] = to_float(r.get("UNDERLYING_CLOSEPX"))
        recs[code] = rec
    return recs, ts


def recs_from_szse(szse):
    recs = {}
    for r in szse:
        code = str(r.get("hybm") or "").strip()
        if not code:
            continue
        prod = (prod_from_text(r.get("hydm"))
                or prod_from_text(r.get("bdzqdm")))
        expiry = fmt_expiry(r.get("dqrq"))
        nm = str(r.get("hyjc") or "")
        lx = str(r.get("hylx") or "")
        if "沽" in lx or ("沽" in nm and "购" not in nm):
            typ = "put"
        elif "购" in lx or "购" in nm:
            typ = "call"
        else:
            typ = ""
        rec = make_rec(code, prod, typ, to_float(r.get("xqjg")),
                       expiry, nm, "szse")
        recs[code] = rec
    return recs


def szse_from_sina(d8, log, with_quote=True):
    """深交所合约表兜底：OP_UP/DOWN 月份列表重建合约全集 + CON_OP 快照。
    活跃合约合计 504 == 深交所官方 option_drhy 504（159901/159915/159919/159922）。"""
    y, m = int(d8[:4]), int(d8[4:6])
    y0, m0 = y, m - 1
    if m0 < 1:
        m0 += 12
        y0 -= 1
    y1, m1 = y, m + 7
    if m1 > 12:
        m1 -= 12
        y1 += 1
    months = months_between(y0, m0, y1, m1)
    codes = {}
    for prod in SZSE_PRODS:
        for ym in months:
            for c in sina_op_codes(prod, ym):
                codes.setdefault(c, prod)
            time.sleep(0.04)
    if not codes:
        return {}
    qs = sina_conop(list(codes.keys()))
    recs = {}
    for c, f in qs.items():
        q = parse_conop(c, f)
        if q["type"] not in ("call", "put") or q["strike"] is None or not q["expiry"]:
            continue
        if q["expiry"].replace("-", "") < d8:
            continue
        prod = q["product"] or codes.get(c, "")
        if prod not in SZSE_PRODS:
            prod = codes.get(c, prod)
        rec = make_rec(c, prod, q["type"], q["strike"], q["expiry"], q["name"],
                       "sina_szse_op")
        if with_quote:
            if q["last"] is not None and q["last"] > 0:
                rec["close"] = q["last"]
            rec["volume"] = q["volume"]
            rec["oi"] = q["oi"]
        recs[c] = rec
    log("[szse-fallback] months=%s codes=%d built=%d with_quote=%s"
        % (",".join(months), len(codes), len(recs), with_quote))
    return recs


# ---------------------------------------------------------------- 新浪
def sina_conop(codes, chunk=60):
    """批量取 CON_OP 实时快照 -> {code: fields list}"""
    out = {}
    codes = [c for c in codes if c]
    for i in range(0, len(codes), chunk):
        part = codes[i:i + chunk]
        url = "https://hq.sinajs.cn/list=" + ",".join("CON_OP_" + c for c in part)
        t = http_get(url, referer=SINA_REF, timeout=30)
        for m in re.finditer(r'var hq_str_CON_OP_(\d+)="([^"]*)";', t):
            code, body = m.group(1), m.group(2)
            if body.strip():
                out[code] = body.split(",")
        time.sleep(0.12)
    return out


def parse_conop(code, f):
    def g(i):
        return to_float(f[i]) if len(f) > i else None

    def s(i):
        return str(f[i]).strip() if len(f) > i else ""
    q = {"code": code, "name": s(37), "last": g(3), "prev": g(8),
         "oi": g(5), "strike": g(7), "under": s(36), "volume": g(41),
         "amount": g(42), "settle": g(44), "time": s(32)}
    q["expiry"] = fmt_expiry(s(46))
    t = q["time"]
    q["date"] = t[:10].replace("-", "").replace("/", "") if t else ""
    cp = s(45).upper()
    typ = ""
    if cp in ("C", "认购") or "CALL" in cp:
        typ = "call"
    elif cp in ("P", "认沽") or "PUT" in cp:
        typ = "put"
    if not typ:
        nm = q["name"]
        if "沽" in nm:
            typ = "put"
        elif "购" in nm:
            typ = "call"
    q["type"] = typ
    q["product"] = re.sub(r"\D", "", q["under"])[:6]
    return q


def sina_etf():
    """新浪 ETF 现价 -> {product: {price, prev, time}}"""
    syms = list(SINA_UND.values())
    t = http_get("https://hq.sinajs.cn/list=" + ",".join(syms),
                 referer=SINA_REF, timeout=25)
    out = {}
    for prod, sym in SINA_UND.items():
        m = re.search(r'var hq_str_%s="([^"]*)";' % sym, t)
        if not m or not m.group(1):
            continue
        f = m.group(1).split(",")
        if len(f) < 32:
            continue
        out[prod] = {"price": to_float(f[3]), "prev": to_float(f[2]),
                     "name": f[0], "time": f[30] + " " + f[31]}
    return out


def sina_op_codes(prod, yymm):
    """新浪某标的某到期月的全部 contract code（含已过期月份）。"""
    codes = []
    url = ("https://hq.sinajs.cn/list=OP_UP_%s%s,OP_DOWN_%s%s"
           % (prod, yymm, prod, yymm))
    try:
        t = http_get(url, referer=SINA_REF, timeout=20, retries=2, sleep=0.2)
    except Exception:  # noqa: BLE001
        return codes
    for m in re.finditer(r'var hq_str_OP_(?:UP|DOWN)_(\d+)=(?:"([^"]*)"|(\S+));', t):
        body = (m.group(2) or m.group(3) or "").strip()
        if body and body != "null":
            for c in body.split(","):
                c = c.strip().split("_")[-1]
                if c.isdigit():
                    codes.append(c)
    return codes


def sina_option_daily(code, d8):
    """新浪期权日线（仅 SSE 有，无 OI）。"""
    u = ("https://stock.finance.sina.com.cn/futures/api/jsonp_v2.php//"
         "StockOptionDaylineService.getSymbolInfo?symbol=CON_OP_" + code)
    try:
        t = http_get(u, referer=SINA_OPT_REF, timeout=20, retries=2, sleep=0.2)
    except Exception:  # noqa: BLE001
        return None
    a, b = t.find("["), t.rfind("]")
    if a < 0 or b <= a:
        return None
    try:
        arr = json.loads(t[a:b + 1])
    except Exception:  # noqa: BLE001
        return None
    for it in arr or []:
        if str(it.get("d", "")).replace("-", "") == d8:
            # NOTE: 新浪日线 v 与实时成交量/官方合计不一致(见文档)，不用 -> volume=None
            return {"close": to_float(it.get("c"))}
    return None


def sina_etf_kline(prod, d8, datalen=60):
    """新浪 ETF 日线收盘价（历史模式补 underlying）。"""
    sym = SINA_UND.get(prod)
    if not sym:
        return None
    bases = [
        "https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol=%s&scale=240&ma=no&datalen=%d",
        "https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=%s&scale=240&ma=no&datalen=%d",
    ]
    for base in bases:
        try:
            t = http_get(base % (sym, datalen), referer=SINA_REF, timeout=20, retries=2)
            a, b = t.find("["), t.rfind("]")
            arr = json.loads(t[a:b + 1]) if a >= 0 else []
        except Exception:  # noqa: BLE001
            continue
        for it in arr or []:
            if str(it.get("day", "")).replace("-", "") == d8:
                return to_float(it.get("close"))
    return None


# ---------------------------------------------------------------- 东财（历史）
def em_kline(code, is_sse, d8):
    """东财 kline 取某日 close/volume（无 OI）。"""
    secid = ("10." if is_sse else "12.") + code
    q = urllib.parse.urlencode({
        "secid": secid, "klt": "101", "fqt": "1", "beg": d8, "end": d8,
        "fields1": "f1,f2,f3,f4,f5,f6",
        "fields2": "f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61", "ut": EM_UT})
    try:
        t = http_get("https://push2his.eastmoney.com/api/qt/stock/kline/get?" + q,
                     referer=EM_REF, timeout=10, retries=1, sleep=0.1)
        j = json.loads(t)
    except Exception:  # noqa: BLE001
        return None
    kl = ((j.get("data") or {}).get("klines") or [])
    for line in kl:
        f = line.split(",")
        if f and f[0].replace("-", "") == d8:
            return {"close": to_float(f[2]), "volume": to_float(f[5])}
    return None


def months_between(y1, m1, y2, m2):
    out, y, m = [], y1, m1
    while (y, m) <= (y2, m2):
        out.append("%02d%02d" % (y % 100, m))
        m += 1
        if m > 12:
            m = 1
            y += 1
    return out


# ---------------------------------------------------------------- 校验
def fetch_sse_daily_stat(d8):
    try:
        q = urllib.parse.urlencode({
            "sqlId": "COMMON_SSE_ZQPZ_YSP_QQ_SJTJ_MRTJ_CX", "tradeDate": d8})
        t = http_get("https://query.sse.com.cn/commonQuery.do?" + q,
                     referer=SSE_REF, timeout=25)
        return (json.loads(t) or {}).get("result") or []
    except Exception:  # noqa: BLE001
        return []


def fetch_szse_overview(d8):
    d = "%s-%s-%s" % (d8[:4], d8[4:6], d8[6:])
    try:
        q = urllib.parse.urlencode({
            "SHOWTYPE": "JSON", "CATALOGID": "ysprdzb", "TABKEY": "tab1",
            "txtQueryDate": d, "PAGENO": 1})
        t = http_get("https://www.szse.cn/api/report/ShowReport/data?" + q,
                     referer=SZSE_REF, timeout=25)
        j = json.loads(t)
        d0 = j[0] if isinstance(j, list) else j
        return d0.get("data") or []
    except Exception:  # noqa: BLE001
        return []


def verify(recs, d8, log):
    """与交易所官方合计成交/持仓抽验（仅打印）。"""
    agg = {}
    for r in recs.values():
        if r.get("close") is None:
            continue
        p = r["product"]
        a = agg.setdefault(p, {"vol": 0.0, "oi": 0.0, "n": 0, "call": 0, "put": 0})
        a["n"] += 1
        a["call" if r["type"] == "call" else "put"] += 1
        a["vol"] += r.get("volume") or 0.0
        a["oi"] += r.get("oi") or 0.0
    for row in fetch_sse_daily_stat(d8):
        p = str(row.get("SECURITY_CODE") or "").strip()
        a = agg.get(p)
        if not a:
            continue
        log("[verify][SSE] %s my_vol=%.0f official=%s my_oi=%.0f official=%s call=%s put=%s"
            % (p, a["vol"], row.get("TOTAL_VOLUME"), a["oi"], row.get("LEAVES_QTY"),
               row.get("CALL_VOLUME"), row.get("PUT_VOLUME")))
    for row in fetch_szse_overview(d8):
        p = str(row.get("bddm") or "").strip()
        a = agg.get(p)
        if not a:
            continue
        vol_key = "cjl" if "cjl" in row else ""
        oi_key = next((k for k in row if k.lower().startswith("wpch")), "")
        log("[verify][SZSE] %s my_vol=%.0f official=%s my_oi=%.0f official=%s keys=%s"
            % (p, a["vol"], row.get(vol_key) if vol_key else "?",
               a["oi"], row.get(oi_key) if oi_key else "?", ",".join(row.keys())))


# ---------------------------------------------------------------- 输出
def fmt_num(v, dec=4):
    if v is None:
        return ""
    s = "%.*f" % (dec, float(v))
    if "." in s:
        s = s.rstrip("0").rstrip(".")
    return s if s not in ("", "-", "-0") else "0"


def write_csv(recs, d8, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    path = os.path.join(out_dir, FILENAME.format(d8))
    rows = [r for r in recs.values()
            if r.get("close") is not None and r.get("close") > 0
            and r.get("underlying") is not None
            and r.get("type") in ("call", "put")
            and r.get("strike") is not None and r.get("expiry")
            and r.get("product")]
    rows.sort(key=lambda r: (r["product"], r["expiry"],
                             0 if r["type"] == "call" else 1,
                             r["strike"], r["code"]))
    tmp = path + ".tmp"
    with open(tmp, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(COLUMNS)
        for r in rows:
            w.writerow([r["product"], r["code"], r["type"],
                        fmt_num(r["strike"]), r["expiry"],
                        fmt_num(r["close"]), fmt_num(r.get("settle")),
                        fmt_num(r.get("volume"), 0), fmt_num(r.get("oi"), 0),
                        fmt_num(r.get("underlying"), 4)])
    os.replace(tmp, path)
    return path, rows


# ---------------------------------------------------------------- 主流程
def run_snapshot(d8, out_dir, log):
    sse = fetch_sse_drhy()
    try:
        szse, szse_total = fetch_szse_drhy()
    except Exception as e:  # noqa: BLE001
        szse, szse_total = [], None
        log("[warn] szse master failed (fallback sina OP lists): %r" % (e,))
    sse_recs, ts = recs_from_sse(sse, d8)
    recs = dict(sse_recs)
    szse_recs = recs_from_szse(szse)
    if szse_recs:
        recs.update(szse_recs)
    else:
        try:
            fb = szse_from_sina(d8, log, with_quote=True)
        except Exception as e:  # noqa: BLE001
            fb = {}
            log("[warn] szse sina fallback failed: %r" % (e,))
        recs.update(fb)
    log("[snapshot] sse=%d (TIMESAVE=%s%s) szse=%d (total=%s)" % (
        len(sse_recs), ts or "?", "" if ts == d8 else ", official not fresh -> sina/yunhq fallback",
        len(recs) - len(sse_recs), szse_total))
    quotes = sina_conop(list(recs.keys()))
    log("[snapshot] sina CON_OP got %d/%d" % (len(quotes), len(recs)))
    etfs = sina_etf()
    for prod, info in etfs.items():
        log("[etf] %s price=%s at %s" % (prod, info.get("price"), info.get("time")))
    stale = 0
    for code, rec in recs.items():
        raw = quotes.get(code)
        if raw:
            q = parse_conop(code, raw)
            if q["date"] and q["date"] != d8:
                stale += 1
            if rec["close"] is None and q["last"] is not None and q["last"] > 0:
                rec["close"] = q["last"]
            # 新浪 idx44 是前结算价(昨结算)，不是当日结算 -> 不写 settle
            if q["volume"] is not None:
                rec["volume"] = q["volume"]
            if q["oi"] is not None:
                rec["oi"] = q["oi"]
        if rec.get("und_px"):
            rec["underlying"] = rec["und_px"]
        else:
            info = etfs.get(rec["product"]) or {}
            if info.get("price"):
                rec["underlying"] = info["price"]
    log("[snapshot] quote-date != %s rows=%d (stale last-tick carried)" % (d8, stale))
    n = apply_yunhq(recs, d8, log)
    log("[snapshot] yunhq applied rows=%d" % n)
    verify(recs, d8, log)
    path, rows = write_csv(recs, d8, out_dir)
    return path, rows, recs


def run_history(d8, out_dir, today8, log):
    sse = fetch_sse_drhy()
    try:
        szse, _ = fetch_szse_drhy()
    except Exception as e:  # noqa: BLE001
        szse = []
        log("[warn] szse master failed (sina OP metadata fallback): %r" % (e,))
    sse_recs, ts = recs_from_sse(sse, d8)
    keep = {}
    for code, rec in sse_recs.items():
        st = (rec.get("start") or "").replace("-", "")
        if st and st > d8:
            continue
        if rec["expiry"].replace("-", "") < d8:
            continue
        keep[code] = rec
    szse_recs = recs_from_szse(szse)
    if not szse_recs:
        try:
            szse_recs = szse_from_sina(d8, log, with_quote=False)
        except Exception as e:  # noqa: BLE001
            log("[warn] szse sina fallback failed: %r" % (e,))
    for code, rec in szse_recs.items():
        if rec["expiry"].replace("-", "") < d8:
            continue
        keep[code] = rec
    base_n = len(keep)
    months = months_between(int(d8[:4]), int(d8[4:6]),
                            int(today8[:4]), int(today8[4:6]))
    prods = sorted(set(r["product"] for r in keep.values() if r["product"])
                   | set(SINA_UND.keys()))
    extra = {}
    for prod in prods:
        for ym in months:
            for c in sina_op_codes(prod, ym):
                if c not in keep and c not in extra:
                    extra[c] = prod
            time.sleep(0.04)
    if extra:
        qs = sina_conop(list(extra.keys()))
        for c, f in qs.items():
            q = parse_conop(c, f)
            prod = q["product"] or extra[c]
            rec = make_rec(c, prod, q["type"], q["strike"], q["expiry"],
                           q["name"], "sina_op")
            rec["q"] = q
            keep[c] = rec
    log("[history] base=%d extra=%d total=%d (months=%s)" % (
        base_n, len(extra), len(keep), ",".join(months)))
    quotes = {}
    try:
        quotes = sina_conop(list(keep.keys()))
    except Exception as e:  # noqa: BLE001
        log("[warn] sina quotes failed: %r" % (e,))
    und = {}
    datalen = max(60, (datetime.strptime(today8, "%Y%m%d") -
                       datetime.strptime(d8, "%Y%m%d")).days + 30)
    for prod in prods:
        px = sina_etf_kline(prod, d8, datalen)
        if px:
            und[prod] = px
        time.sleep(0.05)
    log("[history] underlying ok %d/%d: %s" % (
        len(und), len(prods), ",".join("%s=%s" % (k, v) for k, v in sorted(und.items()))))
    em_blocked = False
    em_miss = 0
    stat = {"em": 0, "sina_daily": 0, "sina_last": 0, "none": 0}
    for code, rec in keep.items():
        got = None
        if not em_blocked:
            r = em_kline(code, code.startswith("1"), d8)
            if r:
                got = r
                stat["em"] += 1
            else:
                em_miss += 1
                if em_miss >= 5:
                    em_blocked = True
                    log("[warn] eastmoney unreachable x5 -> skip EM for rest")
            time.sleep(0.05)
        if got is None:
            r = sina_option_daily(code, d8)
            if r:
                got = r
                stat["sina_daily"] += 1
            time.sleep(0.05)
        if got is None:
            raw = quotes.get(code)
            if raw:
                q = parse_conop(code, raw)
                if q["date"] == d8 and q["last"] is not None and q["last"] > 0:
                    got = {"close": q["last"], "volume": q["volume"]}
                    rec["oi"] = q["oi"]
                    stat["sina_last"] += 1
        if got is None:
            rec["close"] = None
            rec["_drop"] = "no_data"
            stat["none"] += 1
        else:
            rec["close"] = got.get("close")
            rec["volume"] = got.get("volume")
        # 同月/到期日合约在新浪实时里若最后成交日 == 目标日，可补 volume/oi
        raw = quotes.get(code)
        if raw:
            q = parse_conop(code, raw)
            if q["date"] == d8:
                if rec.get("volume") is None and q["volume"] is not None:
                    rec["volume"] = q["volume"]
                if rec.get("oi") is None and q["oi"] is not None:
                    rec["oi"] = q["oi"]
        rec["underlying"] = und.get(rec["product"])
        if rec["underlying"] is None and rec["close"] is not None:
            rec["_drop"] = "no_underlying"
    log("[history] close source: %s" % stat)
    path, rows = write_csv(keep, d8, out_dir)
    return path, rows, keep


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description="A股 ETF 期权链每日 CSV 导出")
    ap.add_argument("--date", default="", help="YYYYMMDD，默认今天")
    ap.add_argument("--out", default=OUT_DIR, help="输出目录")
    ap.add_argument("--mode", choices=["auto", "snapshot", "history"], default="auto")
    ap.add_argument("--skip-nontrading", action="store_true", help="非交易日直接退出 0（定时任务用）")
    args = ap.parse_args()
    t0 = time.time()
    now = datetime.now()
    today8 = now.strftime("%Y%m%d")
    d8 = args.date.strip() or today8
    if args.skip_nontrading:
        try:
            from trading_gate import check_day
            _trading, _why, _gate_err = check_day(now)
            _trok = (now.weekday() < 5) if _gate_err is not None else bool(_trading)
        except Exception:
            _trok = now.weekday() < 5
        if not _trok:
            print("[skip] non-trading day %s, skip export" % today8)
            return
    if not re.fullmatch(r"\d{8}", d8):
        print("bad --date (need YYYYMMDD): %s" % d8)
        sys.exit(2)
    mode = args.mode
    if mode == "auto":
        if d8 == today8:
            mode = "snapshot" if (now.hour, now.minute) >= (15, 5) else "history"
        else:
            mode = "history"
    if mode == "snapshot" and d8 != today8:
        print("snapshot mode only valid for today %s (got %s)" % (today8, d8))
        sys.exit(2)
    if mode == "history" and d8 > today8:
        print("date in future: %s" % d8)
        sys.exit(2)

    def log(msg):
        print(msg)

    if mode == "snapshot":
        path, rows, recs = run_snapshot(d8, args.out, log)
    else:
        if d8 == today8:
            log("[warn] history mode for today before 15:05 -- data may be partial")
        path, rows, recs = run_history(d8, args.out, today8, log)
    call_n = sum(1 for r in rows if r["type"] == "call")
    put_n = sum(1 for r in rows if r["type"] == "put")
    prods = sorted(set(r["product"] for r in rows))
    months = sorted(set(r["expiry"][:7] for r in rows))
    drops = {}
    for r in recs.values():
        if r.get("_drop"):
            drops[r["_drop"]] = drops.get(r["_drop"], 0) + 1
    size = os.path.getsize(path) if os.path.exists(path) else 0
    log("[done] date=%s mode=%s rows=%d call=%d put=%d products=%d (%s)" % (
        d8, mode, len(rows), call_n, put_n, len(prods), ",".join(prods)))
    log("[done] expiries=%s" % ",".join(months))
    log("[done] dropped=%s  file=%s  bytes=%d  elapsed=%.1fs" % (
        drops or "-", path, size, time.time() - t0))
    if not rows:
        sys.exit(1)


if __name__ == "__main__":
    main()
