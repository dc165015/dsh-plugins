# -*- coding: utf-8 -*-
"""vis · 宏观观测拉取（免 key 数据源：新浪行情 + 中国货币网 SHIBOR + 东财数据中心）

用法：
  python macro_pull.py                 # 人读表
  python macro_pull.py --json          # 机器读
  python macro_pull.py --dir D:\\股票\\学习 --save
  python macro_pull.py --json --save    # 同时写 宏观观测_日快照.json / .csv

设计原则（与 SKILL §7 一致）：
  · 每个指标独立 try，失败只影响自己，写在 missing 里，**绝不编数**
  · 抓不到的就标 missing 并给"替代方案"，不假装能算
  · 全部免 API key，只依赖公网 HTTP

已接：汇率(在岸/离岸)、美元指数、美/日/港股指、SHIBOR、股指期货基差
待接：两融余额口径、中债/美债收益率、人民币中间价（chinamoney 结构待解析）
"""
from __future__ import annotations

import argparse
import calendar
import csv
import json
import os
import re
import shutil
import sys
import time
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import requests

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"}
SINA_REF = {"Referer": "https://finance.sina.com.cn"}
DEFAULT_DIR = r"D:\股票\学习"
TIMEOUT = 10

SINA_CODES = [
    "fx_susdcny", "fx_susdcnh", "DINIW",
    "int_dji", "gb_$ixic", "int_nikkei", "int_hangseng", "rt_hkHSI",
    "s_sh000300",
    "nf_IF0", "nf_IH0", "nf_IC0", "nf_IM0",
]


def sina() -> dict:
    """返回 {code: [fields...]}；GBK 解码。"""
    url = "http://hq.sinajs.cn/list=" + ",".join(SINA_CODES)
    try:
        r = requests.get(url, headers={**UA, **SINA_REF}, timeout=TIMEOUT)
        txt = r.content.decode("gbk", errors="replace")
    except Exception as e:  # noqa: BLE001
        return {"_error": str(e)}
    out = {}
    for m in re.finditer(r'hq_str_([^=]+)="([^"]*)"', txt):
        code, body = m.group(1), m.group(2)
        out[code] = body.split(",") if body else []
    return out


def f(x) -> float | None:
    try:
        v = float(x)
        return v
    except (TypeError, ValueError):
        return None


def shibor() -> dict:
    """最新一条 SHIBOR 曲线。"""
    url = ("https://www.chinamoney.com.cn/ags/ms/cm-u-bk-shibor/ShiborHis"
           "?lang=CN&startDate=2026-11-01&endDate=2026-12-31")
    try:
        rec = requests.get(url, headers=UA, timeout=TIMEOUT).json().get("records") or []
    except Exception as e:  # noqa: BLE001
        return {"_error": str(e)}
    if not rec:
        return {"_error": "empty"}
    r0 = rec[0]
    keys = {"ON": "on", "1W": "w1", "1M": "m1", "3M": "m3", "1Y": "y1"}
    out = {v: f(r0.get(k)) for k, v in keys.items()}
    out["date"] = r0.get("showDateCN")
    return out


def margin() -> dict:
    """两融（东财数据中心 RPTA_RZRQ_LSHJ）。

    2026-12-21 修正：旧代码取 RPTA_WEB_RZRQ_LSHJ 的 NEW 字段——该报表已 success=False；
    可用的 RPTA_RZRQ_LSHJ 里 NEW=3990.6961 实为沪深300收盘，不是两融。
    正确口径：两融余额 = 融资余额(RZYE) + 融券余额(RQYE)；RZJME = 融资净买入。
    """
    url = ("https://datacenter-web.eastmoney.com/api/data/v1/get"
           "?reportName=RPTA_RZRQ_LSHJ&columns=ALL&pageSize=1"
           "&sortColumns=DIM_DATE&sortTypes=-1&source=WEB&client=WEB")
    try:
        j = requests.get(url, headers=UA, timeout=TIMEOUT).json()
    except Exception as e:  # noqa: BLE001
        return {"_error": f"{type(e).__name__}: {e}"}
    data = ((j or {}).get("result") or {}).get("data") or []
    if not data:
        return {"_error": "no report"}
    r0 = data[0]
    rzye, rqye, rzjme = f(r0.get("RZYE")), f(r0.get("RQYE")), f(r0.get("RZJME"))
    return {
        "report": "RPTA_RZRQ_LSHJ",
        "date": (r0.get("DIM_DATE") or "")[:10],
        "rzrq_ye": round((rzye + rqye) / 1e8, 2) if rzye is not None and rqye is not None else None,
        "rze": round(rzye / 1e8, 2) if rzye is not None else None,
        "rqye": round(rqye / 1e8, 2) if rqye is not None else None,
        "rzjme": round(rzjme / 1e8, 2) if rzjme is not None else None,
        "rzyezb": f(r0.get("RZYEZB")),
        "_note": "两融余额=融资余额(RZYE)+融券余额(RQYE)，单位亿；rzjme=融资净买入(亿)；NEW 字段=沪深300收盘，弃用",
    }


# ---- 东财 push2 / push2his（2026-12-21：新浪 int_dji/int_nikkei 与 Yahoo 回补源均已冻结，改用东财） ----
EM_PUSH2 = ("https://push2.eastmoney.com/api/qt/stock/get?secid={secid}"
            "&fields=f43,f58,f170,f86")
EM_KLINE = ("https://push2his.eastmoney.com/api/qt/stock/kline/get?secid={secid}"
            "&klt=101&fqt=1&beg={beg}&end={end}&fields1=f1,f2,f3&fields2=f51,f53")
EM_INDEX = {"dji": "100.DJIA", "ixic": "100.NDX", "nikkei": "100.N225", "hsi": "100.HSI"}
EM_LABEL = {"dji": "道指", "ixic": "纳指", "nikkei": "日经", "hsi": "恒生"}


def em_push2(secid: str) -> dict | None:
    """东财实时快照：f43 价格(×100)、f170 涨跌幅(×100)、f86 时间戳(秒)。"""
    j = None
    for _ in range(3):
        try:
            j = requests.get(EM_PUSH2.format(secid=secid), headers=UA, timeout=TIMEOUT).json()
            break
        except Exception:  # noqa: BLE001
            time.sleep(0.4)
    if j is None:
        return None
    d = (j or {}).get("data") or {}
    if not d or f(d.get("f43")) is None:
        return None
    ts = d.get("f86")
    return {"price": f(d["f43"]) / 100.0, "name": d.get("f58"),
            "pct": (f(d.get("f170")) / 100.0) if f(d.get("f170")) is not None else None,
            "ts": datetime.fromtimestamp(ts).strftime("%Y-%m-%d %H:%M") if ts else None}


def em_kline_daily(secid: str, start: str, end: str) -> dict[str, float]:
    """东财指数日线收盘（回补用）。"""
    t = _http_get(EM_KLINE.format(secid=secid, beg=start.replace("-", ""),
                                  end=end.replace("-", "")),
                  referer="https://quote.eastmoney.com/")
    j = json.loads(t)
    kl = ((j or {}).get("data") or {}).get("klines") or []
    out: dict[str, float] = {}
    for line in kl:
        p = line.split(",")
        if len(p) >= 2 and len(p[0]) == 10:
            try:
                out[p[0]] = float(p[1])
            except ValueError:
                continue
    if not out:
        raise RuntimeError(f"{secid}: 无收盘数据")
    return out


def em_quote(secid: str) -> dict | None:
    """东财报价：优先 push2 实时；失败则退回 push2his 日线最近收盘（避免用新浪冻结值）。"""
    e = em_push2(secid)
    if e:
        e["src"] = "em"
        return e
    try:
        today = datetime.now()
        k = em_kline_daily(secid, (today - timedelta(days=14)).strftime("%Y-%m-%d"),
                           today.strftime("%Y-%m-%d"))
        if k:
            dmax = max(k)
            return {"price": k[dmax], "name": None, "pct": None, "ts": dmax, "src": "em_kline"}
    except Exception:  # noqa: BLE001
        return None
    return None


def resolve_if_contract(d: str, if_price: float | None) -> str | None:
    """IF 主力合约名：读 vis/期指持仓_官方.csv 最近日期里成交量最大的 IF 合约。
    有现价时校验 |csv close − 现价|/现价 < 2.5%（盘中会偏离收盘，放宽），不符返回 None（不猜）。"""
    p = os.path.join(d, "vis", "期指持仓_官方.csv")
    if not os.path.exists(p) or not if_price:
        return None
    rows = []
    try:
        with open(p, encoding="utf-8-sig", newline="") as fh:
            for r in csv.DictReader(fh):
                if (r.get("product") or "").upper() == "IF" and r.get("contract"):
                    rows.append(r)
    except OSError:
        return None
    if not rows:
        return None
    last = max(r.get("date") or "" for r in rows)
    same = [r for r in rows if (r.get("date") or "") == last]
    top = max(same, key=lambda r: f(r.get("volume")) or 0)
    c = f(top.get("close"))
    if c and abs(c - if_price) / if_price > 0.025:
        return None
    return (top.get("contract") or "").strip() or None


def build(d: str) -> dict:
    s = sina()
    sh = shibor()
    mg = margin()
    res: dict = {"generated": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                 "missing": [], "raw": {}}

    def put(key, code, idx, label):
        arr = s.get(code) or []
        v = f(arr[idx]) if len(arr) > idx else None
        res["raw"][key] = v
        if v is None:
            res["missing"].append(label)

    put("usdcny", "fx_susdcny", 1, "USDCNY 在岸")
    put("usdcnh", "fx_susdcnh", 1, "USDCNH 离岸")
    put("dxy", "DINIW", 1, "美元指数")
    put("dji", "int_dji", 1, "道指")
    put("ixic", "gb_$ixic", 1, "纳指")
    put("nikkei", "int_nikkei", 1, "日经")
    put("hsi", "int_hangseng", 1, "恒生")
    if res["raw"].get("hsi") is None:
        put("hsi", "rt_hkHSI", 6, "恒生(兜底)")
    put("hs300", "s_sh000300", 1, "沪深300")
    for k, code in (("if", "nf_IF0"), ("ih", "nf_IH0"),
                    ("ic", "nf_IC0"), ("im", "nf_IM0")):
        put(k, code, 3, f"{code} 价格")
        arr = s.get(code) or []
        res["raw"][f"{k}_oi"] = f(arr[6]) if len(arr) > 6 else None
        res["raw"][f"{k}_vol"] = f(arr[4]) if len(arr) > 4 else None

    res["shibor"] = sh
    res["margin"] = mg

    # ---- 海外指数防冻结（2026-12-21）：新浪 int_dji/int_nikkei 冻结在 46247.29 / 44946.64 ----
    oc_src: dict = {}
    oc_stale: dict = {}
    for k, secid in EM_INDEX.items():
        e = em_quote(secid)
        s_v = res["raw"].get(k)
        if e:
            diff = abs(s_v - e["price"]) / e["price"] if s_v else 1.0
            if s_v is None or diff > 0.005:
                res["raw"][k] = e["price"]
                oc_src[k] = e.get("src", "em")
                if s_v is not None:
                    oc_stale[k] = True
                if EM_LABEL[k] in res["missing"]:
                    res["missing"].remove(EM_LABEL[k])
            else:
                oc_src[k] = "sina"
        else:
            oc_src[k] = "sina_fallback"
    res["overseas_src"] = oc_src
    res["overseas_stale"] = oc_stale

    # ---- 派生指标 ----
    der: dict = {}
    cny, cnh = res["raw"].get("usdcny"), res["raw"].get("usdcnh")
    if cny and cnh:
        der["cnh_cny_spread_pips"] = round((cnh - cny) * 10000, 1)
        der["cnh_cny_spread_note"] = "正=离岸更弱（贬值预期）；负=离岸更紧"

    spot = res["raw"].get("hs300")
    for k, name in (("if", "IF"), ("ih", "IH"), ("ic", "IC"), ("im", "IM")):
        fut = res["raw"].get(k)
        if fut and spot and k == "if":
            der["if_basis"] = round(fut - spot, 1)
            der["if_basis_pct"] = round((fut - spot) / spot * 100, 3)
        if fut:
            der[f"{k}_price"] = fut
    if "if_basis_pct" in der:
        c = resolve_if_contract(d, res["raw"].get("if"))
        der["if_contract"] = c
        der["if_basis_spot"] = "hs300"
        der["if_basis_note"] = (
            f"基差={c or 'IF0(未核)'} 主力合约 − 沪深300 现货；负=贴水（对冲/看空需求强）；"
            "> -0.5% 视为贴水收敛")
    der["margin_balance"] = mg.get("rzrq_ye")
    der["margin_rzjme"] = mg.get("rzjme")
    der["margin_date"] = mg.get("date")
    der["overseas_src"] = oc_src
    der["overseas_stale"] = oc_stale

    on, m3 = sh.get("on"), sh.get("m3")
    if on is not None and m3 is not None:
        der["shibor_3m_on_spread"] = round(m3 - on, 4)
        der["shibor_note"] = "利差扩大=资金趋紧/预期偏紧"
    res["derived"] = der
    return res


def save(res: dict, d: str) -> str:
    os.makedirs(d, exist_ok=True)
    jp = os.path.join(d, "宏观观测_日快照.json")
    with open(jp, "w", encoding="utf-8") as fh:
        json.dump(res, fh, ensure_ascii=False, indent=1)
    cp = os.path.join(d, "宏观观测_日快照.csv")
    row = {"date": datetime.now().strftime("%Y-%m-%d"),
           **{k: res["raw"].get(k) for k in
              ("usdcny", "usdcnh", "dxy", "dji", "ixic", "nikkei", "hsi", "hs300",
               "if", "ih", "ic", "im")},
           "if_basis_pct": res["derived"].get("if_basis_pct"),
           "cnh_cny_pips": res["derived"].get("cnh_cny_spread_pips"),
           "shibor_on": res["shibor"].get("on"),
           "shibor_3m": res["shibor"].get("m3")}
    # 2026-12-21：同日重跑必须覆盖当行而不是 append（原 append 产生重复日期，后续 upsert_csv 会拒绝写入）
    if os.path.exists(cp):
        try:
            upsert_csv(cp, [row], overwrite=True)
            return jp
        except Exception:  # noqa: BLE001  (缺字段等极少数情况回退旧 append 行为)
            pass
    exists = os.path.exists(cp)
    with open(cp, "a", newline="", encoding="utf-8-sig") as fh:
        w = csv.DictWriter(fh, fieldnames=list(row.keys()))
        if not exists:
            w.writeheader()
        w.writerow(row)
    return jp


# ---------------- 历史回补（--backfill；数据源选型说明 §7，2026-12-15） ----------------
# 口径（tdx 选型 §7.3）：usdcny/usdcnh/dxy/hs300/if/ih/ic/im/shibor_on/shibor_3m 取 D 当日；
# nikkei/hsi 取 ≤D 最近一条；dji/ixic 取 D 之前最近一个美股交易日（严格 < D）；
# if_basis_pct、cnh_cny_pips 用同行值现算。任一字段缺失 → 该行不写，记入 missing，绝不兜底。
BACKFILL_COLUMNS = [
    "date", "usdcny", "usdcnh", "dxy", "dji", "ixic", "nikkei", "hsi",
    "hs300", "if", "ih", "ic", "im", "if_basis_pct", "cnh_cny_pips",
    "shibor_on", "shibor_3m",
]

SINA_FX_URL = ("https://vip.stock.finance.sina.com.cn/forex/api/jsonp.php/"
               "var%20_{sym}=/NewForexService.getDayKLine?symbol={sym}")
SINA_FUT_URL = ("https://stock.finance.sina.com.cn/futures/api/jsonp.php/"
                "var%20_{sym}=/InnerFuturesNewService.getDailyKLine?symbol={sym}")
SINA_IDX_URL = ("https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/"
                "CN_MarketData.getKLineData?symbol={sym}&scale=240&ma=no&datalen={n}")
SHIBOR_URL = ("https://www.chinamoney.com.cn/ags/ms/cm-u-bk-shibor/ShiborHis"
              "?lang=CN&startDate={start}&endDate={end}")
YAHOO_URL = ("https://query1.finance.yahoo.com/v8/finance/chart/{sym}"
             "?period1={p1}&period2={p2}&interval=1d")


def _http_get(url: str, params: dict | None = None, referer: str | None = None,
              retries: int = 2) -> str:
    """GET 文本；失败重试（含 429/5xx），仍失败抛 RuntimeError（由调用方记 missing）。"""
    headers = dict(UA)
    if referer:
        headers["Referer"] = referer
    last = None
    for i in range(retries + 1):
        try:
            r = requests.get(url, params=params, headers=headers, timeout=12)
            r.raise_for_status()
            return r.text
        except Exception as e:  # noqa: BLE001
            last = e
            if i < retries:
                time.sleep(0.6 * (i + 1))
    raise RuntimeError(str(last))


def sina_fx_daily(symbol: str) -> dict[str, dict]:
    """新浪外汇/美元指数日线。行格式 date,open,low,high,close —— 不是 OHLC，close 在最后。"""
    t = _http_get(SINA_FX_URL.format(sym=symbol), referer="https://finance.sina.com.cn")
    m = re.search(r'=\(?"(.*?)"\);?', t, re.S)
    out: dict[str, dict] = {}
    for line in (m.group(1) if m else "").split("|"):
        p = line.strip().split(",")
        if len(p) >= 5 and len(p[0]) == 10 and p[0][:2] == "20":
            try:
                out[p[0]] = {"open": float(p[1]), "low": float(p[2]),
                             "high": float(p[3]), "close": float(p[4])}
            except ValueError:
                continue
    if not out:
        raise RuntimeError(f"{symbol}: 解析为空")
    return out


def sina_fut_daily(symbol: str) -> dict[str, dict]:
    """新浪股指期货主力连续日线（IF0/IH0/IC0/IM0）。"""
    t = _http_get(SINA_FUT_URL.format(sym=symbol), referer="https://finance.sina.com.cn")
    m = re.search(r'=\((\[.*\])\)', t, re.S)
    arr = json.loads(m.group(1)) if m else []
    out = {x["d"]: {"open": float(x["o"]), "high": float(x["h"]),
                    "low": float(x["l"]), "close": float(x["c"])} for x in arr}
    if not out:
        raise RuntimeError(f"{symbol}: 解析为空")
    return out


def sina_index_daily(symbol: str = "sh000300", n: int = 30) -> dict[str, dict]:
    """新浪指数日线（也用作 A 股交易日历）。"""
    t = _http_get(SINA_IDX_URL.format(sym=symbol, n=int(n)),
                  referer="https://finance.sina.com.cn")
    arr = json.loads(t)
    out = {x["day"]: {"open": float(x["open"]), "high": float(x["high"]),
                      "low": float(x["low"]), "close": float(x["close"])} for x in arr}
    if not out:
        raise RuntimeError(f"{symbol}: 解析为空")
    return out


def shibor_by_date(start: str, end: str) -> dict[str, dict]:
    """中国货币网 SHIBOR 历史：按 showDateCN 建索引（回补必须按日期取，不能用 records[0]）。"""
    t = _http_get(SHIBOR_URL.format(start=start, end=end))
    j = json.loads(t)
    out = {}
    for r in (j.get("records") or []):
        d = r.get("showDateCN")
        on, m3 = f(r.get("ON")), f(r.get("3M"))
        if d and on is not None and m3 is not None:
            out[d] = {"on": on, "m3": m3}
    if not out:
        raise RuntimeError("SHIBOR: 窗口内无记录")
    return out


def yahoo_daily(symbol: str, start: str, end: str) -> dict[str, float]:
    """Yahoo chart API 日线 close（^DJI/^IXIC/^N225/^HSI），按交易所时区归日。"""
    p1 = calendar.timegm(datetime.strptime(start, "%Y-%m-%d").timetuple())
    p2 = calendar.timegm(datetime.strptime(end, "%Y-%m-%d").timetuple())
    t = _http_get(YAHOO_URL.format(sym=requests.utils.quote(symbol, safe=""),
                                   p1=p1, p2=p2))
    j = json.loads(t)
    res = (j.get("chart", {}).get("result") or [None])[0]
    if not res:
        raise RuntimeError(f"{symbol}: chart.result 为空")
    tz = ZoneInfo(res["meta"]["exchangeTimezoneName"])
    ts = res.get("timestamp") or []
    cl = ((res.get("indicators", {}).get("quote") or [{}])[0].get("close") or [])
    out = {}
    for tt, c in zip(ts, cl):
        if c is not None:
            out[datetime.fromtimestamp(tt, tz).strftime("%Y-%m-%d")] = float(c)
    if not out:
        raise RuntimeError(f"{symbol}: 无收盘数据")
    return out


def _last_le(m: dict, d: str) -> str | None:
    """同日口径：≤d 的最近日期。"""
    ks = [k for k in m if k <= d]
    return max(ks) if ks else None


def _last_lt(m: dict, d: str) -> str | None:
    """美股口径：<d 的最近日期。"""
    ks = [k for k in m if k < d]
    return max(ks) if ks else None


def _fmt(v: float, nd: int) -> str:
    return f"{float(v):.{nd}f}"


def _fmt_trim4(v: float) -> str:
    """SHIBOR：最多 4 位小数、末尾 0 不补（与现有 12-14 行 1.255 一致）。"""
    s = f"{float(v):.4f}".rstrip("0").rstrip(".")
    return s if s else "0"


def _format_backfill_row(r: dict) -> str:
    vals = [
        r["date"],
        _fmt(r["usdcny"], 4), _fmt(r["usdcnh"], 4), _fmt(r["dxy"], 4),
        _fmt(r["dji"], 2), _fmt(r["ixic"], 4), _fmt(r["nikkei"], 2), _fmt(r["hsi"], 2),
        _fmt(r["hs300"], 4), _fmt(r["if"], 1), _fmt(r["ih"], 1), _fmt(r["ic"], 1), _fmt(r["im"], 1),
        _fmt(r["if_basis_pct"], 3), _fmt(r["cnh_cny_pips"], 1),
        _fmt_trim4(r["shibor_on"]), _fmt_trim4(r["shibor_3m"]),
    ]
    return ",".join(vals)


def _read_csv_lines(path: str) -> list[str]:
    with open(path, "rb") as fh:
        text = fh.read().decode("utf-8-sig")
    return [ln for ln in text.splitlines() if ln.strip()]


def upsert_csv(path: str, rows: list[dict], overwrite: bool = False) -> dict:
    """按 date 升序插入/替换行；已有行原文逐字保留；写前备份 + 原子替换。

    返回 {"added": [date], "replaced": [date], "skipped": [date], "backup": path|None}。
    """
    lines = _read_csv_lines(path)
    header = next(csv.reader([lines[0]]))
    if header != BACKFILL_COLUMNS:
        raise RuntimeError(f"表头不符（现有 {len(header)} 列 = {header}），拒绝写入以免破坏口径")
    existing: dict[str, str] = {}
    for ln in lines[1:]:
        d = ln.split(",", 1)[0]
        if d in existing:
            raise RuntimeError(f"现有 CSV 有重复日期 {d}，拒绝写入")
        existing[d] = ln
    added, replaced, skipped = [], [], []
    for r in sorted(rows, key=lambda x: x["date"]):
        d = r["date"]
        nl = _format_backfill_row(r)
        if d in existing:
            if overwrite:
                existing[d] = nl
                replaced.append(d)
            else:
                skipped.append(d)
        else:
            existing[d] = nl
            added.append(d)
    res = {"added": added, "replaced": replaced, "skipped": skipped, "backup": None}
    if not added and not replaced:
        return res
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    bak = f"{path}.bak_{stamp}"
    i = 1
    while os.path.exists(bak):
        bak = f"{path}.bak_{stamp}_{i}"
        i += 1
    shutil.copy2(path, bak)
    new_lines = [lines[0]] + [existing[d] for d in sorted(existing)]
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8-sig", newline="") as fh:
        fh.write("\r\n".join(new_lines) + "\r\n")
    os.replace(tmp, path)
    res["backup"] = bak
    return res


def build_backfill_rows(dates: list[str]) -> tuple[list[dict], list[str], dict, list[str]]:
    """按 §7 口径取数构造行。任一必需字段缺失 → 该 date 整行不输出并记 missing。"""
    dates = sorted(dates)
    start, end = dates[0], dates[-1]
    span = (date.fromisoformat(end) - date.fromisoformat(start)).days + 1
    idx_n = max(30, span + 20)
    y_start = (date.fromisoformat(start) - timedelta(days=16)).isoformat()
    y_end = (date.fromisoformat(end) + timedelta(days=3)).isoformat()

    sources: dict[str, dict] = {}
    missing: list[str] = []
    notes: list[str] = []

    def pull(name, fn):
        try:
            m = fn()
            sources[name] = {"ok": True, "rows": len(m),
                             "latest": max(m) if m else None}
            return m
        except Exception as e:  # noqa: BLE001
            sources[name] = {"ok": False, "error": str(e)}
            return {}

    fx = {s: pull(s, lambda s=s: sina_fx_daily(s))
          for s in ("fx_susdcny", "fx_susdcnh", "DINIW")}
    fut = {s: pull(s, lambda s=s: sina_fut_daily(s))
           for s in ("IF0", "IH0", "IC0", "IM0")}
    idx = pull("sh000300", lambda: sina_index_daily("sh000300", idx_n))
    sh = pull("shibor", lambda: shibor_by_date(start, end))
    # 2026-12-21：Yahoo 回补源实测滞到 12-09/12-10，改用东财 push2his 日线
    yh = {s: pull(s, lambda s=s: em_kline_daily(s, y_start, y_end))
          for s in ("100.DJIA", "100.NDX", "100.N225", "100.HSI")}

    rows: list[dict] = []
    bad_dates: set[str] = set()

    def need(d: str, field: str, value, origin: str):
        if value is None:
            missing.append(f"{d}:{field} ({origin})")
            bad_dates.add(d)
        return value

    for d in dates:
        row: dict = {"date": d}
        for fld, sym, nd in (("usdcny", "fx_susdcny", 4), ("usdcnh", "fx_susdcnh", 4),
                             ("dxy", "DINIW", 4)):
            rec = fx.get(sym, {}).get(d)
            v = need(d, fld, rec["close"] if rec else None, f"{sym} 无 {d} 数据/源失败")
            if v is not None:
                row[fld] = round(v, nd)
        for fld, sym in (("dji", "100.DJIA"), ("ixic", "100.NDX")):
            m = yh.get(sym, {})
            k = _last_lt(m, d)
            v = need(d, fld, m.get(k) if k else None,
                     f"{sym} 无 <{d} 的美股交易日数据/源失败")
            if v is not None:
                row[fld] = round(v, 2 if fld == "dji" else 4)
        for fld, sym, nd in (("nikkei", "100.N225", 2), ("hsi", "100.HSI", 2)):
            m = yh.get(sym, {})
            k = _last_le(m, d)
            v = need(d, fld, m.get(k) if k else None,
                     f"{sym} 无 <={d} 数据/源失败")
            if v is not None:
                row[fld] = round(v, nd)
                if k != d:
                    notes.append(f"{d}:{fld} 用 {k} 收盘（≤{d} 最近一条）")
        rec = idx.get(d)
        v = need(d, "hs300", rec["close"] if rec else None, f"sh000300 无 {d} 数据/源失败")
        if v is not None:
            row["hs300"] = round(v, 4)
        for fld, sym in (("if", "IF0"), ("ih", "IH0"), ("ic", "IC0"), ("im", "IM0")):
            rec = fut.get(sym, {}).get(d)
            v = need(d, fld, rec["close"] if rec else None, f"{sym} 无 {d} 数据/源失败")
            if v is not None:
                row[fld] = round(v, 1)
        rec = sh.get(d)
        v = need(d, "shibor_on", rec["on"] if rec else None, f"SHIBOR 无 {d} 的 ON/源失败")
        if v is not None:
            row["shibor_on"] = round(v, 4)
        v = need(d, "shibor_3m", rec["m3"] if rec else None, f"SHIBOR 无 {d} 的 3M/源失败")
        if v is not None:
            row["shibor_3m"] = round(v, 4)
        if "if" in row and "hs300" in row:
            row["if_basis_pct"] = round(
                (row["if"] - row["hs300"]) / row["hs300"] * 100, 3)
        else:
            need(d, "if_basis_pct", None, "缺 if/hs300 无法派生")
        if "usdcnh" in row and "usdcny" in row:
            row["cnh_cny_pips"] = round((row["usdcnh"] - row["usdcny"]) * 10000, 1)
        else:
            need(d, "cnh_cny_pips", None, "缺 usdcnh/usdcny 无法派生")
        if d not in bad_dates and all(c in row for c in BACKFILL_COLUMNS):
            rows.append(row)
        else:
            bad_dates.add(d)
            if not any(m.startswith(d + ":") for m in missing):
                missing.append(f"{d}:row (16 列不全，整行不写)")
    return rows, missing, sources, notes


def run_backfill(spec: str, dir_: str, dry_run: bool = False,
                 overwrite: bool = False, as_json: bool = False) -> int:
    """--backfill 入口。spec = N（最近 N 个交易日）或 START:END（日期区间）。"""
    spec = str(spec).strip()
    csv_path = os.path.join(dir_, "宏观观测_日快照.csv")
    if not os.path.exists(csv_path):
        print(f"[backfill] 找不到 {csv_path}", file=sys.stderr)
        return 2
    if ":" in spec:
        try:
            start, end = spec.split(":", 1)
            if date.fromisoformat(start) > date.fromisoformat(end):
                raise ValueError("start > end")
        except Exception as e:  # noqa: BLE001
            print(f"[backfill] 参数应为 N 或 START:END（如 2026-12-09:2026-12-11）：{e}",
                  file=sys.stderr)
            return 2
        span = (date.fromisoformat(end) - date.fromisoformat(start)).days
        idx_n = max(30, span + 20)
    else:
        try:
            n = int(spec)
            if n <= 0:
                raise ValueError("N 必须 > 0")
        except Exception as e:  # noqa: BLE001
            print(f"[backfill] 参数应为 N 或 START:END：{e}", file=sys.stderr)
            return 2
        start = end = None
        idx_n = max(30, n + 15)
    try:
        cal = sorted(sina_index_daily("sh000300", idx_n))
    except Exception as e:  # noqa: BLE001
        print(f"[backfill] 交易日历（新浪 sh000300）取数失败：{e}", file=sys.stderr)
        return 2
    if start is not None:
        cal_dates = [d for d in cal if start <= d <= end]
        if not cal_dates:
            print(f"[backfill] {start}..{end} 内没有交易日（sh000300 最新 {cal[-1]}），不写",
                  file=sys.stderr)
            return 2
        cal_dates = cal_dates[:]  # 区间内交易日
    else:
        cal_dates = cal[-n:]
    lines = _read_csv_lines(csv_path)
    existing = {ln.split(",", 1)[0] for ln in lines[1:]}
    targets = cal_dates if overwrite else [d for d in cal_dates if d not in existing]
    skipped_existing = [d for d in cal_dates if d in existing and not overwrite]

    result = {"mode": "backfill", "spec": spec, "calendar_dates": cal_dates,
              "target_dates": targets, "added": [], "replaced": [],
              "skipped": skipped_existing, "missing": [], "notes": [],
              "sources": {}, "backup": None, "path": csv_path, "dry_run": dry_run}
    if not targets:
        result["skipped"] = cal_dates
        if as_json:
            print(json.dumps(result, ensure_ascii=False, indent=1))
        else:
            print(f"[backfill] {cal_dates[0]}..{cal_dates[-1]} 共 {len(cal_dates)} 个交易日，"
                  f"全部已存在，无需回补（added=0 skipped={len(cal_dates)}）")
        return 0

    rows, missing, sources, notes = build_backfill_rows(targets)
    result["missing"], result["notes"], result["sources"] = missing, notes, sources
    result["preview"] = {r["date"]: _format_backfill_row(r) for r in rows}
    if dry_run:
        result["added"] = [r["date"] for r in rows]
        result["skipped"] = skipped_existing + [d for d in targets
                                                if d not in result["added"]]
    else:
        up = upsert_csv(csv_path, rows, overwrite=overwrite)
        result["added"], result["replaced"] = up["added"], up["replaced"]
        result["skipped"] = skipped_existing + up["skipped"]
        result["backup"] = up["backup"]

    if as_json:
        print(json.dumps(result, ensure_ascii=False, indent=1))
    else:
        print(f"[backfill] 交易日历 {cal_dates[0]}..{cal_dates[-1]}（{len(cal_dates)} 天），"
              f"待补 {len(targets)} 天：{targets}")
        for k, v in sources.items():
            if v["ok"]:
                print(f"  源 {k}: ok rows={v['rows']} latest={v['latest']}")
            else:
                print(f"  源 {k}: FAIL {v['error']}")
        for n_ in notes:
            print(f"  注 {n_}")
        for m in missing:
            print(f"  缺 {m}")
        tag = "（dry-run，未写入）" if dry_run else ""
        print(f"[backfill] added={len(result['added'])} {result['added']} "
              f"replaced={len(result['replaced'])} skipped={len(result['skipped'])} "
              f"missing={len(missing)} backup={result['backup']} {tag}")
        print(f"  CSV {csv_path}")
    return 1 if missing else 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", default=os.environ.get("VIS_DATA_DIR", DEFAULT_DIR))
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--save", action="store_true")
    ap.add_argument("--backfill", nargs="?", const="5", default=None, metavar="N|START:END",
                    help="回补历史快照：N=最近 N 个交易日（默认 5），或 START:END 区间；"
                         "已存在的日期默认跳过")
    ap.add_argument("--dry-run", action="store_true", help="回补只算不写")
    ap.add_argument("--overwrite", action="store_true",
                    help="回补时覆盖已存在日期（默认关闭，保护已有行）")
    a = ap.parse_args()

    if a.backfill is not None:
        if a.save:
            print("[backfill] 回补模式不调用实时 build/--save", file=sys.stderr)
        return run_backfill(a.backfill, a.dir, dry_run=a.dry_run,
                            overwrite=a.overwrite, as_json=a.json)

    res = build(a.dir)
    if a.save:
        p = save(res, a.dir)
        res["saved"] = p
    if a.json:
        print(json.dumps(res, ensure_ascii=False, indent=1))
        return 0

    r, dv = res["raw"], res["derived"]
    print(f"宏观观测 {res['generated']}")
    print(f"  美元指数 {r.get('dxy')}   在岸 {r.get('usdcny')}  离岸 {r.get('usdcnh')}"
          f"  价差 {dv.get('cnh_cny_spread_pips')} pips")
    print(f"  道指 {r.get('dji')}  纳指 {r.get('ixic')}  日经 {r.get('nikkei')}  恒生 {r.get('hsi')}")
    print(f"  沪深300 {r.get('hs300')}  IF {r.get('if')} 基差 {dv.get('if_basis_pct')}%"
          f"  IC {r.get('ic')}  IM {r.get('im')}")
    sh = res["shibor"]
    print(f"  SHIBOR ON {sh.get('on')}  1W {sh.get('w1')}  3M {sh.get('m3')}"
          f"  3M-ON {dv.get('shibor_3m_on_spread')}")
    mg = res["margin"]
    print(f"  两融 {mg.get('date')} 余额 {mg.get('rzrq_ye')} 亿"
          f"（融资 {mg.get('rze')} + 融券 {mg.get('rqye')}）净买入 {mg.get('rzjme')} 亿"
          f" ({mg.get('_note', mg.get('_error'))})")
    print(f"  海外源 {res.get('overseas_src')}  stale={res.get('overseas_stale')}"
          f"  IF合约 {dv.get('if_contract')}")
    if res["missing"]:
        print("  缺：", "、".join(res["missing"]))
    if a.save:
        print("  已写", res["saved"])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
