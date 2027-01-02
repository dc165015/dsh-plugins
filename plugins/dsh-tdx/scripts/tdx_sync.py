# -*- coding: utf-8 -*-
"""tdx_sync — 自己做数据下载/涨停/基本面/标注（对标 TDX数据工具 v2.63）

数据源优先级：TQ（客户端 MCP 端口 17709 优先 / 17710 兜底，见 mcp_probe）→ 本地文件。
输出目录：D:\股票\学习\tdx\sync\
  zt_YYYYMMDD.json / 序列_YYYYMMDD.txt   涨停序列（含首封/开板/封成比/原因位）
  fund_YYYYMMDD.csv                      基本面快照
  snap_HHMM.json                         全市场快照
  day_YYYYMMDD.json                      日线缓存（不写 vipdoc）

子命令：
  zt [--date]          涨停序列（全市场，get_zdt_data 分批）
  fund [--limit N]     基本面快照（get_stock_info 分批）
  snap                 全市场快照（get_market_snapshot_batch）
  day [--days 5]       日线缓存（默认读原始 .day；--from-tq 显式回退 get_market_data 1d）
  codes                列出本地 A 股代码数量
"""
from __future__ import annotations

import csv
import json
import struct
import subprocess
import tempfile
import os
import sys
import time
import traceback
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime

BASE = r"D:\股票\学习"
OUTDIR = os.path.join(BASE, "tdx", "sync")
TDX = r"D:\通达信\通达信AI测试版v7.82_20261127"
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mcp_probe as _mcp                       # noqa: E402  端口 17709 优先 / 17710 兜底
URL = None                                     # 惰性：请求时走 _mcp.url()；探不到抛 McpUnavailable
BATCH = 200

def _rpc(method, params=None, timeout=60, retry=2):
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
        except Exception as e:      # noqa: BLE001
            last = str(e)[:120]
            _mcp.reset()            # 请求异常 → 清端口缓存，下轮重探一次
        time.sleep(0.4)
    return {"ERR": last}

def _suffix(c: str) -> str:
    c = str(c).zfill(6)
    # 北交所 920xxx 必须以 9 开头胜过沪市 B 股 900 判断：先判 43/83/87/92 → .BJ（2026-12-25 修：920xxx 误判 .SH 导致 362 只北交所缺快照）
    if c.startswith(("43", "83", "87", "92")):
        return c + ".BJ"
    return c + (".SH" if c.startswith(("6", "9")) else ".SZ" if c.startswith(("0", "3")) else ".BJ")

def syms() -> list[str]:
    """按市场枚举本地 A 股：sh=60/68，sz=00/30，bj=43/83/87/92（排除指数/基金/B股）。"""
    rules = {"sh": ("60", "68"), "sz": ("00", "30"), "bj": ("43", "83", "87", "92")}
    out = []
    for sub, pres in rules.items():
        d = os.path.join(TDX, "vipdoc", sub, "lday")
        if not os.path.isdir(d):
            continue
        for fn in os.listdir(d):
            if not fn.endswith(".day") or len(fn) < 11:
                continue
            c = fn[-10:-4]
            if c.isdigit() and c.startswith(pres):
                out.append(c + "." + sub.upper())
    return sorted(set(out))

def codes() -> list[str]:
    return [s.split(".")[0] for s in syms()]

def _ensure() -> str:
    os.makedirs(OUTDIR, exist_ok=True)
    return OUTDIR

def _stamp() -> str:
    return datetime.now().strftime("%Y%m%d")

def cmd_codes(args):
    cs = codes()
    print(f"本地 A 股代码 {len(cs)} 只（{cs[:3]} …）")

def _boards(code: str, name: str = "", asof=None) -> int:
    """连板数：以 .day 收盘价对前一交易日的涨幅判涨停，向前连数（今日若已进 .day 由调用方不再 +1）。"""
    c = str(code).zfill(6)
    if c.startswith(("43", "83", "87", "92")):
        sub = "bj"
    elif c.startswith(("60", "68", "90")):
        sub = "sh"
    elif c.startswith(("00", "30")):
        sub = "sz"
    else:
        sub = "bj"
    p = os.path.join(TDX, "vipdoc", sub, "lday", f"{sub}{c}.day")
    try:
        raw = open(p, "rb").read()
    except OSError:
        return 0
    n = len(raw) // 32
    if n < 2:
        return 0
    import struct
    recs = [struct.unpack("<IIIIIfII", raw[i*32:(i+1)*32]) for i in range(n)]
    if asof:
        recs = [r for r in recs if r[0] <= int(asof)]
        if len(recs) < 2:
            return 0
    closes = [r[4] / 100.0 for r in recs]
    lp = _limit_pct(c, name)
    lim = lp - (0.5 if lp >= 20 else 0.2)
    cnt = 0
    for i in range(len(closes) - 1, 0, -1):
        prev = closes[i-1]
        if prev <= 0:
            break
        pct = (closes[i] / prev - 1) * 100
        if pct >= lim:
            cnt += 1
        else:
            break
    return cnt


def _fmt_time(v) -> str:
    s = str(v or "0").strip()
    if s in ("", "0"):
        return "0"
    if s.isdigit() and len(s) <= 4:
        s = s.zfill(4)
        return f"{s[:2]}:{s[2:]}"
    if s.isdigit() and len(s) == 6:
        return f"{s[:2]}:{s[2:4]}:{s[4:]}"
    return s

def _limit_pct(code: str, name: str = "") -> float:
    """限幅：主板 10 / 创业·科创 20 / 北交 30；ST 与普通股同幅（用户 2026-12-14 定，不用 5%）。"""
    c = str(code).zfill(6)
    if c.startswith(("30", "68")):
        return 20.0
    if c.startswith(("43", "83", "87", "92")):
        return 30.0
    return 10.0


def _names() -> dict:
    import glob, csv
    fs = sorted(glob.glob(os.path.join(OUTDIR, "fund_*.csv")))
    if not fs:
        return {}
    m = {}
    try:
        with open(fs[-1], encoding="utf-8-sig") as fh:
            for row in csv.DictReader(fh):
                m[row.get("code", "")] = row.get("Name", "")
    except Exception:      # noqa: BLE001
        return {}
    return m


def _seal_info(sym: str, lim: float, day: str):
    r = _rpc("get_market_data", {"stock_list": [sym], "period": "1M", "count": 242}, timeout=90)
    v = ((r or {}).get("Value") or {}).get(sym) or {}
    ds, ts_, hi, cl = v.get("Date") or [], v.get("Time") or [], v.get("High") or [], v.get("Close") or []
    first = last = ""
    opens = 0
    sealed = False
    for i in range(len(ds)):
        if ds[i] != day:
            continue
        try:
            h = float(hi[i]); c = float(cl[i])
        except (TypeError, ValueError, IndexError):
            continue
        t = str(ts_[i]).zfill(6)
        hhmm = t[:2] + ":" + t[2:4]
        if h >= lim - 0.005:
            if not first:
                first = hhmm
            sealed = True
            last = hhmm
        elif sealed and c < lim - 0.005:
            opens += 1
            sealed = False
    return first, last, opens


def _snap_one(sym: str):
    """单只实时快照：(Open, High, Low, Now, LastClose, Amount万元, Volume手)。"""
    r = _rpc("get_market_snapshot", {"stock_code": sym}, timeout=20)
    if not isinstance(r, dict) or str(r.get("ErrorId")) != "0":
        return None
    try:
        return (float(r.get("Open") or 0), float(r.get("Max") or 0), float(r.get("Min") or 0),
                float(r.get("Now") or 0), float(r.get("LastClose") or 0),
                float(r.get("Amount") or 0), float(r.get("Volume") or 0))
    except (TypeError, ValueError):
        return None


def _snap_many(syms_: list, workers: int = 8) -> dict:
    """全市场快照。17710 支持 get_market_snapshot_batch（分块 BATCH 拉全量；缺失=退市/停牌，不逐只重试）；
    17709 对批量返回 -32601 → 逐只 get_market_snapshot 兜底。"""
    out = {}

    def _tuple(v):
        try:
            return (float(v.get("Open") or 0), float(v.get("Max") or 0), float(v.get("Min") or 0),
                    float(v.get("Now") or 0), float(v.get("LastClose") or 0),
                    float(v.get("Amount") or 0), float(v.get("Volume") or 0))
        except (TypeError, ValueError):
            return None

    def _batch(chunk):
        r = _rpc("get_market_snapshot_batch", {"stock_list": chunk}, timeout=30, retry=1)
        val = (r or {}).get("Value") if isinstance(r, dict) else None
        return val if isinstance(val, dict) and val else None

    first = _batch(syms_[:BATCH])
    if first:
        for i in range(0, len(syms_), BATCH):
            v = first if i == 0 else _batch(syms_[i:i + BATCH])
            if not v:
                continue
            for sym, sv in v.items():
                t = _tuple(sv) if isinstance(sv, dict) else None
                if t:
                    out[sym] = t
        return out

    def one(s):
        return s, _snap_one(s)

    with ThreadPoolExecutor(max_workers=workers) as ex:
        for s, v in ex.map(one, syms_):
            if v:
                out[s] = v
    return out


def _day_recs(path: str, n: int = 2) -> list:
    """读 .day 最后 n 条记录（date, o, h, l, c, amount元, vol股, 保留）。"""
    try:
        raw = open(path, "rb").read()
    except OSError:
        return []
    start = max(0, len(raw) - 32 * n)
    return [struct.unpack("<IIIIIfII", raw[i:i + 32]) for i in range(start, len(raw), 32)]


def _lday_recs(path: str, date: int | None = None, need: int = 5) -> list:
    """读 .day 里 date（含）之前的最后 need 条；先扫尾部 400 根，未命中再全量（长期停牌兜底）。"""
    try:
        size = os.path.getsize(path)
    except OSError:
        return []
    for span in (32 * 400, size):
        start = max(0, size - span)
        start -= start % 32
        try:
            with open(path, "rb") as f:
                f.seek(start)
                raw = f.read()
        except OSError:
            return []
        recs = [struct.unpack("<IIIIIfII", raw[i:i + 32]) for i in range(0, len(raw) - 31, 32)]
        if date is not None:
            recs = [r for r in recs if r[0] <= date]
        if recs or start == 0:
            return recs[-need:] if need else recs
    return []


CONCEPT_DAT = os.path.join(TDX, "T0002", "hq_cache", "infoharbor_block.dat")


_BLOCK_BLACKLIST = (
    "昨日涨停", "昨日首板", "昨日上榜", "昨日跌停", "昨日连板", "昨日断板",
    "微盘股", "含可转债", "次新股", "预计转亏", "连续亏损", "破净", "高送转",
    "社保重仓", "基金重仓", "QFII", "券商重仓", "险资重仓", "信托重仓",
    "融资融券", "转融券", "标的", "成份股", "成分股", "新股", "退市",
    "专项贷款", "历史新低", "历史新高", "百元股", "低价股", "高股息",
    "大盘股", "中盘股", "小盘股", "绩优股", "亏损股", "预盈预增", "预亏预减",
    "最近情绪", "最近多板", "最近异动", "最近复牌", "最近闪崩", "最近闪跌",
    "近期新低", "近期新高", "昨日", "今日", "涨停", "跌停", "连板", "首板",
    "高换手", "低换手", "量比", "换手率", "龙虎榜", "大宗交易", "解禁",
    "高贝塔", "低贝塔", "新进成份", "新进成分", "科创次新", "大基金", "股权激励",
    "参股", "持股", "重仓", "指数", "ETF", "转债", "债券", "基金",
    "近期强势", "昨日强势", "昨日较弱", "昨成交", "高质押", "低质押",
    "活跃", "热门", "波动", "振幅", "涨幅", "跌幅", "成交额", "成交量",
)


def _concept_blocks():
    """通达信板块成员（infoharbor_block.dat 全部 88xxxx 块：概念 #GN_、风格 #FG_ …），
    与 板块轮动.parse_blocks()/is_real_theme 同口径（黑名单剔除指数/成份/龙虎榜等非题材块）。
    返回 {code6: [(block_code, block_name, n_members), ...]}。"""
    out = {}
    try:
        txt = open(CONCEPT_DAT, "rb").read().decode("gbk", "replace")
    except OSError:
        return out
    lines = txt.splitlines()
    blocks = {}
    i = 0
    while i < len(lines):
        ln = lines[i].strip()
        if not ln:
            i += 1
            continue
        if not ln.startswith("#"):
            i += 1
            continue
        parts = ln[1:].split(",")
        head = parts[0]
        code = None
        for pp in parts[1:]:
            pp = pp.strip()
            if pp.startswith("88") and len(pp) == 6:
                code = pp
                break
        name = head.split("_", 1)[1] if "_" in head else head
        i += 1
        members = []
        while i < len(lines) and lines[i].strip() and not lines[i].startswith("#"):
            for tok in lines[i].strip().split(","):
                tok = tok.strip()
                if "#" in tok:
                    tok = tok.split("#")[-1]
                if len(tok) == 6 and tok.isdigit():
                    members.append(tok)
            i += 1
        if not code or any(k in name for k in _BLOCK_BLACKLIST):
            continue
        members = list(dict.fromkeys(members))
        if members:
            blocks.setdefault(code, (name, len(members), members))
    for code, (name, n, members) in blocks.items():
        for m in members:
            out.setdefault(m, []).append((code, name, n))
    return out


def _fund_map():
    """最新 fund_*.csv → {code6: {name, active}}（ActiveCapital 流通股本，万股）。"""
    import glob, csv
    fs = sorted(glob.glob(os.path.join(OUTDIR, "fund_*.csv")))
    if not fs:
        return {}
    m = {}
    try:
        with open(fs[-1], encoding="utf-8-sig") as fh:
            for row in csv.DictReader(fh):
                c = row.get("code", "")
                if not c:
                    continue
                try:
                    ac = float(row.get("ActiveCapital") or 0)
                except ValueError:
                    ac = 0.0
                m[c] = {"name": row.get("Name", ""), "active": ac}
    except Exception:      # noqa: BLE001
        return {}
    return m


def _snap_bids(cs, chunk=150):
    """候选股收盘买一量（手）：17710 get_market_snapshot_batch → {code6: (buyv_hands, buyp)}。"""
    out = {}
    for i in range(0, len(cs), chunk):
        part = [_suffix(c) for c in cs[i:i + chunk]]
        body = json.dumps({"id": 1, "method": "get_market_snapshot_batch",
                           "params": {"stock_list": part}}).encode("utf-8")
        try:
            req = urllib.request.Request("http://127.0.0.1:17710/", data=body,
                                         headers={"Content-Type": "application/json"})
            d = json.loads(urllib.request.urlopen(req, timeout=30).read().decode("utf-8", "replace"))
        except Exception:      # noqa: BLE001
            continue
        val = (d.get("result") or {}).get("Value") or {}
        if not isinstance(val, dict):
            continue
        for sym, v in val.items():
            if not isinstance(v, dict):
                continue
            bv = v.get("Buyv"); bp = v.get("Buyp")
            try:
                hands = float((bv or [0])[0]); price = float((bp or [0])[0])
            except (TypeError, ValueError, IndexError):
                continue
            out[str(sym).split(".")[0]] = (hands, price)
    return out


def _open_amount(cs, chunk=300):
    """集合竞价成交额（元）= DYNAINFO(15)（开盘金额）；formula_by_src 临时公式，不保存。
    仅当日有效；返回 {code6: yuan}。
    2026-12-25 修：formula_by_src 只有 AI 版(17710) 支持，专业版(17709) 回 -32601；
    而 mcp_probe 的赢家按端口顺序取 17709 → 双开时 auction_amt_pct 全 null。
    这里直连 17710（与 _snap_bids 一致），失败才回退 _rpc；下面打印告警便于日志发现。"""
    out = {}
    src = "KKA:DYNAINFO(15);"
    miss = 0
    for i in range(0, len(cs), chunk):
        part = [_suffix(c) for c in cs[i:i + chunk]]
        params = {"formula_src": src, "stock_list": part, "stock_period": "1d", "count": 1}
        r = None
        try:
            body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "formula_by_src",
                               "params": params}, ensure_ascii=False).encode("utf-8")
            req = urllib.request.Request("http://127.0.0.1:17710/", data=body,
                                         headers={"Content-Type": "application/json"})
            d = json.loads(urllib.request.urlopen(req, timeout=60).read().decode("utf-8", "replace"))
            if isinstance(d, dict) and not d.get("error"):
                r = d.get("result")
        except Exception:      # noqa: BLE001
            r = None
        if not isinstance(r, dict) or "ERR" in r:
            try:
                r = _rpc("formula_by_src", params, timeout=60)
            except Exception:      # noqa: BLE001
                r = None
        if not isinstance(r, dict) or "ERR" in r:
            miss += 1
            continue
        for sym, v in r.items():
            if not isinstance(v, dict):
                continue
            arr = v.get("KKA") or []
            try:
                out[str(sym).split(".")[0]] = float(arr[0])
            except (TypeError, ValueError, IndexError):
                continue
    if miss:
        print("[open_amount] WARN formula_by_src 17710 失败 %d/%d 块" % (miss, (len(cs) + chunk - 1) // chunk), file=sys.stderr)
    return out
def _zt_stamps(js, now_s):
    """zt 顶层首版时刻：first_generated 首版不动，enriched_at 重写时刻（首版为空）。"""
    try:
        old = json.load(open(js, encoding="utf-8"))
    except Exception:      # noqa: BLE001
        old = None
    if isinstance(old, dict):
        first = old.get("first_generated") or old.get("generated") or now_s
        return first, now_s
    return now_s, ""

def cmd_zt(args):
    _ensure()
    date = args.date or _stamp()
    names = _names()
    syms_ = syms()
    today = _stamp()
    # 盘中/当日：有快照用快照；历史日（--date 非今天）快照对不上，直接走 .day
    quotes = _snap_many(syms_) if date == today else {}
    cand = []
    n_miss = 0
    for sym in syms_:
        code, sub = sym.split(".")
        sub = sub.lower()
        lp = _limit_pct(code, names.get(code, ""))
        recs = _day_recs(os.path.join(TDX, "vipdoc", sub, "lday", f"{sub}{code}.day"), 10)
        idx = next((i for i in range(len(recs) - 1, -1, -1) if recs[i][0] == int(date)), -1)
        prev = recs[idx - 1][4] / 100.0 if idx > 0 else 0.0
        close = high = amt_yuan = 0.0
        ob = 0.0
        src = ""
        q = quotes.get(sym)
        if q:
            o, hi, lo, now, lc, amt_wan, vol = q
            # .day 未含今日（idx<0）时，前收取快照 LastClose，避免 lim=close 把全市场当涨停
            if prev <= 0 and lc > 0:
                prev = lc
            # 快照前收必须等于 .day 前收，否则快照不是目标日 → 弃用
            if now > 0 and lc > 0 and amt_wan > 0 and (prev <= 0 or abs(lc - prev) <= 0.005):
                close, high, amt_yuan, src = now, hi, amt_wan * 10000.0, "snap"
                ob = o
        if not src:
            if idx >= 0 and recs[idx][5] > 0 and prev > 0:
                close = recs[idx][4] / 100.0
                high = recs[idx][2] / 100.0
                amt_yuan = recs[idx][5]
                ob = recs[idx][1] / 100.0
                src = "day"
            else:
                n_miss += 1
                continue
        prev_amt = recs[idx - 1][5] if idx > 0 else 0.0
        lim = round(prev * (1 + lp / 100) + 1e-9, 2) if prev else round(close, 2)
        pct = (close / prev - 1) * 100 if prev else 0.0
        if src == "snap":
            ok = close >= lim - 0.005
        else:
            # 口径 v1（2026-12-21）：收盘=当日最高 且 |收盘−涨停价|≤0.0051
            # 涨停价 lim = round(前收×(1+限幅/100)+1e-9, 2)；全A含ST含北交，ST 同幅
            ok = abs(close - high) < 0.005 and abs(close - lim) <= 0.0051
        if not ok:
            continue
        has_real = idx >= 0 and recs[idx][5] > 0
        cand.append((sym, code, close, prev, amt_yuan, lp, pct, src, has_real, ob, prev_amt))
    cand.sort(key=lambda x: -x[6])
    # ---- 补产 v1（2026-12-24 人类定 / P3）：name・板块・龙头・形态・封单・竞价 ----
    fmap = _fund_map()
    blocks = _concept_blocks()
    zt_codes = [x[1] for x in cand[: args.max_codes]]
    pop = set()
    if quotes:
        for sym_ in quotes:
            qv = quotes[sym_]
            try:
                _o, _h, _l, _now, _lc, _amt, _vol = qv
            except (TypeError, ValueError):
                continue
            if _lc > 0 and _now > 0 and (_now / _lc - 1) * 100 >= 5:
                pop.add(str(sym_).split(".")[0])
    else:
        pop = set(zt_codes)
    cnt_pop = {}
    for c_ in pop:
        for bcode_, _bn, _bsz in blocks.get(c_, []):
            cnt_pop[bcode_] = cnt_pop.get(bcode_, 0) + 1

    def _main_block(c_):
        lst_ = blocks.get(c_) or []
        if not lst_:
            return ""
        return max(lst_, key=lambda x: (cnt_pop.get(x[0], 0), -x[2]))[1]

    live_ok = (date == today)
    bid_map = _snap_bids(zt_codes) if live_ok else {}
    oa_map = _open_amount(zt_codes) if live_ok else {}
    rows = []
    n_snap = n_day = 0
    for sym, code, close, prev, amt_yuan, lp, pct, src, has_real, ob, prev_amt in cand[: args.max_codes]:
        lim = round(prev * (1 + lp / 100) + 1e-9, 2) if prev else round(close, 2)
        first, last, opens = _seal_info(sym, lim, date)
        n_snap += 1 if src == "snap" else 0
        n_day += 1 if src == "day" else 0
        nm = names.get(code, "")
        active = (fmap.get(code) or {}).get("active") or 0.0
        # 封单（收盘买一量，仅当日快照可得）
        bv, _bpx = (bid_map.get(code) or (0.0, 0.0))
        seal_vol = int(bv) if (bv and close >= lim - 0.005) else None
        seal_amt = int(round(seal_vol * 100 * close)) if seal_vol else None
        seal_pct = round(seal_amt / (active * 10000.0 * close) * 100, 2) if (seal_amt and active > 0) else None
        # 形态（分钟级口径：竞价涨停=open>=lim−0.005）
        if not first:
            stype = ""
        elif ob >= lim - 0.005:
            stype = "一字板" if opens == 0 else "T字板"
        else:
            stype = "厂字板" if opens == 0 else "烂板回封"
        # 竞价
        auc_chg = round((ob / prev - 1) * 100, 2) if (prev > 0 and ob > 0) else None
        oa = oa_map.get(code)
        auc_amt = round(oa / prev_amt * 100, 2) if (oa and prev_amt > 0) else None
        bname = _main_block(code)
        rows.append({
            "code": code, "sym": sym, "name": nm,
            "boards": _boards(code, names.get(code, ""), int(date)) if has_real
            else _boards(code, names.get(code, "")) + 1,
            "first_zt": first or "0", "last_zt": last or first or "0",
            "open_times": opens, "vol_zt": seal_vol, "fd_vol_max_zt": None,
            "seal_amt_yuan": seal_amt, "seal_pct_float": seal_pct, "seal_type": stype,
            "auction_chg_pct": auc_chg, "auction_amt_pct": auc_amt,
            "bname": bname, "leader": "", "leader_name": "",
            "status_ori": "1", "status_now": "1", "first_dt": "0",
            "limit_price": lim, "pct": round(pct, 2), "amount_wan": round(amt_yuan / 10000.0, 2),
            "src": src,
        })
    # 龙头：同 bname 板块内首封最早者（并列取代码小）
    grp = {}
    for r in rows:
        if r.get("bname"):
            grp.setdefault(r["bname"], []).append(r)
    for _b, lst in grp.items():
        ok_ = [r for r in lst if r.get("first_zt") not in ("0", "")]
        if not ok_:
            continue
        lead = min(ok_, key=lambda r: (r["first_zt"], r["code"]))
        for r in lst:
            r["leader"] = lead["code"]
            r["leader_name"] = lead.get("name") or ""
    if getattr(args, "reasons", False):
        try:
            cache = json.load(open(os.path.join(r"D:\\股票\\AI工作区\\tdx", "异动解析缓存.json"), encoding="utf-8"))
            cmap = cache.get("data") or {}
        except Exception:      # noqa: BLE001
            cmap = {}
        for r in rows:
            info = cmap.get(r["code"]) or {}
            r["reason"] = info.get("title") or ""
            r["expound"] = (info.get("expound") or "")[:300]
    rows.sort(key=lambda x: (x["first_zt"] == "0", x["first_zt"]))
    js = os.path.join(OUTDIR, f"zt_{date}.json")
    now_s = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    first_gen, enr_at = _zt_stamps(js, now_s)
    json.dump({"date": date, "generated": now_s,
               "first_generated": first_gen, "enriched_at": enr_at,
               "src": f"快照 {n_snap} 只 + 本地日线 {n_day} 只（无快照回退 day：收盘=当日最高 且 |收盘−涨停价|≤0.0051，涨停价=round(前收×(1+限幅/100)+1e-9,2)；全A含ST含北交，ST 同幅）",
               "caliber": "zt_strict v1 (2026-12-21) + 补产v1 (2026-12-24: name；seal_type 按分钟级 open>=lim−0.005 判竞价涨停；seal_amt_yuan/vol_zt=收盘买一量×100×收盘价，seal_pct_float=封单额÷(流通股本万股×1e4×收盘)×100；auction_chg_pct=开盘/昨收−1；auction_amt_pct=DYNAINFO(15)÷前一交易日成交额×100；bname=通达信概念板块(infoharbor_block #GN_) 当日涨幅≥5% 家数最多、并列取板块成员少；leader=同 bname 首封最早、并列取代码小；历史日 seal_*/auction_amt_pct=null；fd_vol_max_zt=null 未采日内峰值)",
               "count": len(rows), "zt_strict": len(rows), "items": rows},
              open(js, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    tx = os.path.join(OUTDIR, f"序列_{date}.txt")
    with open(tx, "w", encoding="utf-8") as f:
        for r in rows:
            parts = [
                "涨停原因：" + (("首板+" if (r.get("boards") or 0) <= 1 else f"{r.get('boards')}板+") + (r.get("reason") or "")).strip("+"),
                f"首封时间：{r['first_zt']}",
                f"最后封板：{r['last_zt']}",
                "几天几板：",
                f"开板次数：{r['open_times']}",
                f"封成比：",
                "最新解禁：",
                "业绩状况：",
                f"详细：{r.get('expound') or ''}",
            ]
            f.write(f"0|{r['code']}|{'&'.join(parts)}|0000\n")
    print(f"涨停 {len(rows)} 只（快照 {n_snap} / 日线 {n_day} / 无数据 {n_miss}） → {js}")
    print(f"补产：封单 {sum(1 for r in rows if r.get('seal_amt_yuan') is not None)} / 形态 {sum(1 for r in rows if r.get('seal_type'))} / 竞价额 {sum(1 for r in rows if r.get('auction_amt_pct') is not None)} / 板块 {sum(1 for r in rows if r.get('bname'))} / 龙头 {sum(1 for r in rows if r.get('leader'))}")
    print(f"序列同格式 → {tx}")


FUND_FIELDS = ["Name", "J_zgb", "ActiveCapital", "J_zzc", "J_jzc", "J_gdrs", "J_gdqyb",
               "rs_hyname", "tdx_dyname", "IPO_Price", "DYRatio"]

def cmd_fund(args):
    _ensure()
    date = _stamp()
    cs = codes()[: args.limit] if args.limit else codes()
    rows = []

    def one(code):
        sym = _suffix(code) if "." not in code else code
        v = _rpc("get_stock_info", {"stock_code": sym, "field_list": []}, timeout=30)
        if not isinstance(v, dict) or str(v.get("ErrorId")) != "0":
            return None
        row = {"code": sym.split(".")[0], "sym": sym}
        for k in FUND_FIELDS:
            row[k] = v.get(k, "")
        return row

    with ThreadPoolExecutor(max_workers=8) as ex:
        for row in ex.map(one, cs):
            if row:
                rows.append(row)
    out = os.path.join(OUTDIR, f"fund_{date}.csv")
    keys = ["code", "sym"] + FUND_FIELDS
    with open(out, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=keys)
        w.writeheader()
        w.writerows(rows)
    print(f"基本面 {len(rows)} 只 → {out}")

def cmd_minute(args):
    _ensure()
    date = getattr(args, "date", None) or _stamp()
    count = int(getattr(args, "count", 0) or 1210)
    cs = list(args.codes or [])
    if not cs and os.path.exists(os.path.join(OUTDIR, f"zt_{date}.json")):
        d = json.load(open(os.path.join(OUTDIR, f"zt_{date}.json"), encoding="utf-8"))
        cs = [x["code"] for x in d.get("items", [])]
    if args.limit:
        cs = cs[: args.limit]
    if not cs:
        print("没有代码（--codes 或先跑 zt）")
        return
    rows = {}
    per_bars = {}
    def _pull(part):
        r = _rpc("get_market_data", {"stock_list": part, "period": "1M", "count": count}, timeout=180)
        val = (r or {}).get("Value") or {}
        for sym, v in val.items():
            ds = list(v.get("Date") or []); ts = list(v.get("Time") or []); am = list(v.get("Amount") or [])
            keep = [j for j, dv in enumerate(ds) if str(dv) <= date]        # 只留目标日（含）之前的 bar
            rows[sym] = {"Date": [ds[j] for j in keep], "Time": [ts[j] for j in keep],
                         "Amount": [am[j] for j in keep]}
            per_bars[sym] = sum(1 for j in keep if str(ds[j]) == date)
    for i in range(0, len(cs), 20):
        _pull([(_suffix(c) if "." not in c else c) for c in cs[i:i + 20]])
    for c in cs:                                        # 兜底：批量偶发漏票 → 逐只补拉
        sym = _suffix(c) if "." not in c else c
        if sym not in rows:
            _pull([sym])
    n_ok = sum(1 for n in per_bars.values() if n > 0)
    if rows and n_ok == 0:
        print(f"分钟缺：MCP 1M 窗口内没有 {date} 的 bar（{len(rows)} 只全不含该日），不落盘")
        return
    first = min((v["Date"][0] for v in rows.values() if v["Date"]), default="")
    last = max((v["Date"][-1] for v in rows.values() if v["Date"]), default="")
    out = os.path.join(OUTDIR, f"minute_{date}.json")
    json.dump({"generated": datetime.now().strftime("%Y-%m-%d %H:%M:%S"), "date": date, "count": len(rows),
               "codes_with_date": n_ok, "bars_per_day_max": max(per_bars.values(), default=0),
               "window": {"first": first, "last": last}, "items": rows},
              open(out, "w", encoding="utf-8"), ensure_ascii=False)
    print(f"分钟 {len(rows)} 只（含 {date} bar 的 {n_ok} 只，窗口 {first}→{last}）→ {out}")


MARK = os.path.join(TDX, "T0002", "mark.dat")
MARK_TARGETS = [
    MARK,
    r"D:\通达信\通达信专业研究版7.73x64(2026-08-04)\T0002\mark.dat",
    r"D:\通达信\TdxMPV V1.24++羽搧灵动版\T0002\mark.dat",
    r"D:\通达信\通达信金融终端(开心果整合版)V2026X64\T0002\mark.dat",
]


def _mark_key(code: str) -> str:
    c = str(code).zfill(6)
    pre = "00" if c.startswith(("0", "3")) else ("02" if c.startswith(("43", "83", "87", "92")) else ("01" if c.startswith("6") else "02"))
    # 北交 920xxx → 02；沪 900 等 9 开头（非 92）→ 01 仍按 SH
    if pre == "02" and c.startswith("9") and not c.startswith("92"):
        pre = "01"
    return pre + c


def _read_mark(path: str):
    raw = open(path, "rb").read().decode("gbk", "replace")
    lines = raw.splitlines()
    sec = None
    data = {}          # sec -> list[(k, v)] 保序
    order = []
    for ln in lines:
        s = ln.strip()
        if s.startswith("[") and s.endswith("]"):
            sec = s
            data.setdefault(sec, [])
            order.append(sec)
            continue
        if "=" in ln and sec:
            k, v = ln.split("=", 1)
            data[sec].append((k, v))
    return data, order


def _write_mark(path: str, data, order):
    buf = []
    for sec in order or list(data):
        buf.append(sec)
        for k, v in data.get(sec, []):
            buf.append(f"{k}={v}")
        buf.append("")
    open(path, "wb").write("\r\n".join(buf).encode("gbk", "replace"))


def cmd_status(args):
    _ensure()
    import glob
    today = _stamp()
    def newest(pat):
        fs = glob.glob(os.path.join(OUTDIR, pat))
        return max(fs, key=os.path.getmtime) if fs else None
    checks = [
        ("fund", f"fund_{today}.csv"), ("zt", f"zt_{today}.json"),
        ("序列", f"序列_{today}.txt"), ("minute", f"minute_{today}.json"),
        ("day", f"day_{today}.json"), ("snap", "snap_*.json"),
    ]
    ok = True
    for name, pat in checks:
        p = newest(pat)
        if not p:
            print(f"[缺] {name:6s} {pat}"); ok = False; continue
        age = (datetime.now() - datetime.fromtimestamp(os.path.getmtime(p))).total_seconds() / 3600
        flag = "ok" if age < 20 else "OLD"
        if age >= 20: ok = False
        print(f"[{flag:3s}] {name:6s} {os.path.basename(p)}  {age:5.1f}h  {os.path.getsize(p)//1024}KB")
    # 标注新鲜度：mark.dat 的 [TIME] 是否含今日
    try:
        data, _ = _read_mark(MARK)
        tm = dict(data.get("[TIME]", []))
        n_today = sum(1 for v in tm.values() if v == today)
        # 判据 =「[TIME] 含今日」+「mark.dat mtime 今日 ≥15:00」：后者挡午间 mark --allow-empty
        # 也会把 TIME 写成当日、但收盘后必须重打（dev D63 同口径，2026-12-16 对齐）
        mt = os.path.getmtime(MARK)
        close_t = datetime.now().replace(hour=15, minute=0, second=0, microsecond=0).timestamp()
        fresh = mt >= close_t
        hit = n_today > 0 and fresh
        print(f"[{'ok' if hit else 'OLD':3s}] mark   今日标注 {n_today} 条（mtime {datetime.fromtimestamp(mt).strftime('%H:%M')}，"
              f"{'收盘后' if fresh else '尚未到 15:00 或仅午间写过'}）")
        ok = ok and hit
    except Exception as e:      # noqa: BLE001
        print("[ERR] mark", str(e)[:80]); ok = False
    print("结论:", "数据齐全" if ok else "有缺失/过期，需要补跑")


def cmd_mark(args):
    _ensure()
    date = args.date or _stamp()
    zt = os.path.join(OUTDIR, f"zt_{date}.json")
    if not os.path.exists(zt):
        print(f"缺 {zt}，先跑 zt --reasons")
        return
    items = json.load(open(zt, encoding="utf-8")).get("items", [])
    if not items:
        print("今日涨停 0 只，无标注可写")
        return
    targets = [getattr(args, "file", None)] if getattr(args, "file", None) else MARK_TARGETS
    targets = [t for t in targets if os.path.exists(t)]
    # 本机 4 套安装的 T0002\mark.dat 是同一个真实文件（专业研究版/MPV/开心果都是指向 AI 测试版的符号链接，
    # 见 references/数据结构.md §5.1）→ 按 realpath 去重：只写一次、只留一份「写前」备份；
    # 否则第 2/3 个 target 的备份会把「已经写过的内容」当成写前快照。
    seen, uniq = set(), []
    for t in targets:
        rp = os.path.realpath(t)
        if rp in seen:
            print(f"  同真实文件（符号链接，已跳过）：{t}")
            continue
        seen.add(rp)
        uniq.append(t)
    targets = uniq
    planned = []
    for r in items:
        key = _mark_key(r["code"])
        reason = (r.get("reason") or "").strip()
        if not reason and not args.allow_empty:
            continue
        nb = int(r.get("boards") or 0)
        prefix = "首板" if nb <= 1 else f"{nb}板"
        short = (prefix + "+" + reason).strip("+") if reason else prefix
        block = f"{date} 涨停 原因：{short}"
        if r.get("expound"):
            block += " 详情：" + str(r["expound"])[:220]
        planned.append((key, short, block, date, args.color))
    print(f"计划标注 {len(planned)} 只 → {len(targets)} 个 mark.dat")
    for p in planned[:3]:
        print("  ", p[0], p[1])
    if args.dry_run:
        print("dry-run：未写文件")
        return
    if args.kill_client:
        import subprocess
        for exe in ("tdxw.exe",):
            subprocess.run(["taskkill", "/F", "/IM", exe], capture_output=True)
    import shutil
    for target in targets:
        try:
            data, order = _read_mark(target)
            mark = dict(data.get("[MARK]", []))
            tipword = dict(data.get("[TIPWORD]", []))
            tip = dict(data.get("[TIP]", []))
            tm = dict(data.get("[TIME]", []))
            tipcolor = dict(data.get("[TIPCOLOR]", []))
            for key, short, block, d, color in planned:
                mark[key] = "7"
                tipword[key] = short
                old = tip.get(key, "")
                if d not in old:
                    tip[key] = (block + " #$ " + old) if old else block
                tm[key] = d
                tipcolor[key] = color
            bak = target + ".bak_" + datetime.now().strftime("%Y%m%d_%H%M%S")
            shutil.copy2(target, bak)
            data["[MARK]"] = list(mark.items())
            data["[TIPWORD]"] = list(tipword.items())
            data["[TIP]"] = list(tip.items())
            data["[TIME]"] = list(tm.items())
            data["[TIPCOLOR]"] = list(tipcolor.items())
            _write_mark(target, data, order)
            print(f"已写 {target}（备份 {os.path.basename(bak)}）")
        except Exception as e:
            print(f"写失败 {target}: {type(e).__name__} {str(e)[:80]}")


def cmd_download(args):
    _ensure()
    ok = 0
    for dt in args.types:
        r = _rpc("download_file", {"down_type": int(dt)}, timeout=300)
        msg = json.dumps(r, ensure_ascii=False)[:160]
        good = isinstance(r, dict) and str(r.get("ErrorId")) == "0"
        ok += 1 if good else 0
        print(f"down_type={dt} -> {msg}")
    print(f"完成 {ok}/{len(args.types)}")


def _snap_lb(cs, vol_hands, today):
    """量比 = 当日成交量 ÷ (前5日日均每分钟成交量 × 当日已开市分钟数)。
    vol_hands: {code: 快照 Volume(手)}；.day 的 vol 是股，×100 对齐。缺 5 日历史/未开盘 → None（不补 0）。"""
    elapsed = _elapsed_minutes()
    out = {}
    if elapsed <= 0:
        return out
    d = int(today)
    for c in cs:
        vh = vol_hands.get(c)
        if not vh:
            continue
        sym = _suffix(c); sub = sym.split(".")[1].lower()
        path = os.path.join(TDX, "vipdoc", sub, "lday", f"{sub}{c}.day")
        recs = [r for r in _lday_recs(path, None, need=12) if r[0] < d and r[6] > 0]
        if len(recs) < 5:
            continue
        avg = sum(r[6] for r in recs[-5:]) / 5.0
        exp = avg / 240.0 * elapsed
        shares = vh * 100.0
        if exp > 0 and shares > 0:
            out[c] = round(shares / exp, 2)
    return out


def _snap_main_net(cs, chunk=800):
    """主力净额（元）= 主力主买额 − 主力主卖额；走「主买卖额」公式 L2_AMO(0/1,2/3)。
    与 exday 主力净额同口径（TQ接口.md 实测对照）；取不到 → 不填（None）。"""
    out = {}
    for i in range(0, len(cs), chunk):
        part = cs[i:i + chunk]
        try:
            r = _rpc("formula_process_mul_zb",
                     {"formula_name": "主买卖额", "stock_list": [_suffix(c) for c in part],
                      "stock_period": "1d", "count": 1}, timeout=90)
        except Exception:      # noqa: BLE001
            continue
        if not isinstance(r, dict):
            continue
        res = r.get("result") if isinstance(r.get("result"), dict) else r
        if not isinstance(res, dict):
            continue
        for key, v in res.items():
            if not isinstance(v, dict):
                continue
            code = str(key).split(".")[0]
            try:
                mb = float((v.get("主力主买额") or [None])[0])
                ms = float((v.get("主力主卖额") or [None])[0])
            except (TypeError, ValueError, IndexError):
                continue
            out[code] = round(mb - ms)
    return out


def _snap_item(v):
    try:
        now = float(v.get("Now") or 0); pc = float(v.get("LastClose") or 0)
    except (TypeError, ValueError):
        return None
    if pc <= 0 or now <= 0:
        return None
    return {"now": now, "pct": round((now / pc - 1) * 100, 2),
            "amount_wan": float(v.get("Amount") or 0),
            "inside": float(v.get("Inside") or 0), "outside": float(v.get("Outside") or 0),
            "min": float(v.get("Min") or 0)}, float(v.get("Volume") or 0)


def _snap_batch_17710(cs, chunk=150, timeout=8.0, retries=1):
    """17710（AI 版）支持 get_market_snapshot_batch（17709 返回 -32601）；全市场 ~4 s。
    每块 timeout + 重试 retries 次（失败 sleep 0.3 s）：单块挂住最多拖 ~8 s 而不是 30 s；
    仍失败抛 RuntimeError，由调用方决定降级（snap）或整轮跳过（pools，不阻断后续轮）。
    返回 {code6: raw}；一轮来自同一端口/同一时刻，口径自洽。"""
    out = {}
    n_chunk = (len(cs) + chunk - 1) // chunk
    for i in range(0, len(cs), chunk):
        part = [_suffix(c) for c in cs[i:i + chunk]]
        body = json.dumps({"id": 1, "method": "get_market_snapshot_batch",
                           "params": {"stock_list": part}}).encode("utf-8")
        val = None
        last = None
        for att in range(retries + 1):
            try:
                req = urllib.request.Request("http://127.0.0.1:17710/", data=body,
                                             headers={"Content-Type": "application/json"})
                d = json.loads(urllib.request.urlopen(req, timeout=timeout).read().decode("utf-8"))
                val = (d.get("result") or {}).get("Value") or {}
                if not isinstance(val, dict):
                    raise ValueError("result.Value not dict")
                break
            except Exception as e:   # noqa: BLE001  timeout / HTTP / JSON 都算本块失败
                last = e
                if att < retries:
                    time.sleep(0.3)
        if val is None:
            raise RuntimeError("batch17710 chunk %d/%d failed: %r" % (i // chunk + 1, n_chunk, last))
        for sym, v in val.items():
            if isinstance(v, dict):
                out[str(sym).split(".")[0]] = v
    return out


def _snap_lock(stale=180):
    """进程级文件锁（O_CREAT|O_EXCL）：同一时刻只允许一个 snap 实例；陈旧锁（>stale 秒，异常退出残留）自动夺取。
    返回锁文件路径；拿不到返回 None。"""
    lock = os.path.join(OUTDIR, "snap.lock")
    for _ in range(2):
        try:
            fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            os.write(fd, ("%d %s" % (os.getpid(), datetime.now().strftime("%Y-%m-%d %H:%M:%S"))).encode("utf-8"))
            os.close(fd)
            return lock
        except FileExistsError:
            try:
                age = time.time() - os.path.getmtime(lock)
            except OSError:
                age = 0
            if age < stale:
                return None
            try:
                os.remove(lock)
            except OSError:
                return None
        except OSError:
            return None
    return None


def cmd_snap(args):
    _ensure()
    lock = _snap_lock()
    if not lock:
        print("snap 跳过：已有实例在跑（snap.lock 新鲜）")
        return
    try:
        _snap_run()
    finally:
        try:
            os.remove(lock)
        except OSError:
            pass


def _snap_run():
    cs = codes()
    t0 = time.time()
    rows = {}; vols = {}
    src = "batch17710"
    batch = {}
    try:
        batch = _snap_batch_17710(cs)
    except Exception:          # noqa: BLE001
        batch = {}
    if len(batch) >= int(len(cs) * 0.8):      # 全市场约 88% 有快照（停牌/无成交不进）
        for c, v in batch.items():
            it = _snap_item(v)
            if it:
                rows[c] = it[0]; vols[c] = it[1]
    else:
        src = "perstock17709"
        def one(code):
            sym = _suffix(code) if "." not in code else code
            v = _rpc("get_market_snapshot", {"stock_code": sym}, timeout=30)
            if not isinstance(v, dict) or str(v.get("ErrorId")) != "0":
                return None
            it = _snap_item(v)
            if not it:
                return None
            return (sym.split(".")[0], it[0], it[1])
        with ThreadPoolExecutor(max_workers=8) as ex:
            for item in ex.map(one, cs):
                if item:
                    rows[item[0]] = item[1]; vols[item[0]] = item[2]
    lb = _snap_lb(list(rows), vols, _stamp())
    mn = _snap_main_net(list(rows))
    for c, it in rows.items():
        it["lb"] = lb.get(c)
        it["main_net"] = mn.get(c)
    name = f"snap_{datetime.now().strftime('%H%M')}.json"
    out = os.path.join(OUTDIR, name)
    payload = {"generated": datetime.now().strftime("%Y-%m-%d %H:%M:%S"), "count": len(rows),
               "source": src, "took_s": round(time.time() - t0, 1),
               "lb_n": sum(1 for x in rows.values() if x.get("lb") is not None),
               "main_net_n": sum(1 for x in rows.values() if x.get("main_net") is not None),
               "file": name, "items": rows}
    for path_ in (out, os.path.join(OUTDIR, "snap_latest.json")):
        tmp = path_ + ".tmp.%d" % os.getpid()
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, ensure_ascii=False)
        os.replace(tmp, path_)
    print(f"快照 {len(rows)} 只 → {out}（{src} {round(time.time() - t0, 1)}s；量比 {sum(1 for x in rows.values() if x.get('lb') is not None)} / 主力净额 {sum(1 for x in rows.values() if x.get('main_net') is not None)}）")

SECTOR_CFG = os.path.join(TDX, "T0002", "hq_cache", "tdxzs.cfg")


def _sectors():
    """tdxzs.cfg：名称|代码|类型|… ；取 880/881 板块与行业指数。"""
    out = []
    try:
        raw = open(SECTOR_CFG, "rb").read().decode("gbk", "replace")
    except OSError:
        return out
    for ln in raw.splitlines():
        p = ln.split("|")
        if len(p) < 2 or not p[1].isdigit():
            continue
        code = p[1]
        if code.startswith(("880", "881")):
            out.append((code, p[0].strip(), p[2] if len(p) > 2 else ""))
    return out


def _elapsed_minutes(now=None) -> float:
    now = now or datetime.now()
    hm = now.hour * 60 + now.minute + now.second / 60
    spans = [(570, 690), (780, 900)]   # 09:30-11:30, 13:00-15:00
    mins = 0.0
    for a, b in spans:
        if hm > a:
            mins += min(hm, b) - a
    return mins


LIVE = os.path.join(OUTDIR, "minute_live.json")


def _load_live():
    try:
        return json.load(open(LIVE, encoding="utf-8"))
    except (OSError, ValueError):
        return {"date": _stamp(), "minute": {}, "stocks": {}}


def _save_live(st):
    tmp = LIVE + ".tmp"
    json.dump(st, open(tmp, "w", encoding="utf-8"), ensure_ascii=False)
    os.replace(tmp, LIVE)


def _seal_type(bars, lim, lc):
    """bars: [[hhmm,o,h,l,c], ...] 当日分钟；返回 (类型, 首封, 开板次数)。"""
    first = ""
    opened = 0
    sealed = False
    for hhmm, o, h, l, c in bars:
        touch = h >= lim - 0.005
        if touch and not first:
            first = hhmm
        if touch:
            sealed = True
        elif sealed and c < lim - 0.005:
            opened += 1
            sealed = False
    if not first:
        return "", "", 0
    b0 = bars[0]
    one_word = b0[1] >= lim - 0.005 and b0[2] <= lim + 0.005 and b0[3] >= lim - 0.005
    if one_word and opened == 0:
        return "一字板", first, 0
    if opened == 0:
        return "厂字板", first, 0
    return "烂板/T字", first, opened


def _day_last(path):
    try:
        raw = open(path, "rb").read()
    except OSError:
        return None
    if len(raw) < 32:
        return None
    return struct.unpack("<I", raw[-32:-28])[0]


def _lc1_last(path):
    try:
        raw = open(path, "rb").read()
    except OSError:
        return None
    if len(raw) < 32:
        return None
    dt, tm = struct.unpack("<HH", raw[-32:-28])
    return dt, tm


def _enc_date(d: str):
    y, m, dd = int(d[:4]), int(d[4:6]), int(d[6:8])
    return (y - 2004) * 2048 + m * 100 + dd


def _day_sanity(date) -> dict:
    """当日 .day 健康度：amount>0 的 bar 数 / 成交额合计（亿元）。

    盘后日线下载不全时，多数票会留成「date=当日、amount=0」的空 bar，fillday 只看日期就会假绿；
    这里按「amount>0 个数 <5500」或「当日成交额 <12000 亿」判 suspect（不阻断，只报警）。
    """
    d = int(date)
    n = 0
    amt = 0.0
    for sym in syms():
        code, sub = sym.split(".")
        sub = sub.lower()
        recs = _day_recs(os.path.join(TDX, "vipdoc", sub, "lday", f"{sub}{code}.day"), 1)
        if not recs or recs[-1][0] != d:
            continue
        if recs[-1][5] > 0:
            n += 1
            amt += recs[-1][5]
    yi = round(amt / 1e8, 1)
    suspect = n < 5500 or yi < 12000
    return {"date": str(d), "day_bars": n, "day_amount_yi": yi, "day_suspect": bool(suspect),
            "day_suspect_reason": "" if not suspect
            else f"amount>0 bar {n}<5500 或 成交额 {yi} 亿<12000（空 bar/盘后下载不全）"}


LOCK_NAME = "data_ready.lock"
LOCK_WAIT_SEC = 10.0
LOCK_STALE_SEC = 120.0
WRITERS = ("windows-chk", "dsh-18", "manual", "manual-force")


def _ready_path():
    return os.path.join(OUTDIR, "data_ready.json")


def _ready_first(prev, date_val, now_s):
    """data_ready 首版时刻：同日沿用旧 first_generated（或旧 generated），跨日/无值→now_s。"""
    if isinstance(prev, dict) and str(prev.get("date") or "") == str(date_val or ""):
        v = prev.get("first_generated") or prev.get("generated")
        if v:
            return v
    return now_s


def _atomic_write_json(path, obj):
    """同目录临时文件 + os.replace：读者不再可能读到半截 JSON。"""
    d = os.path.dirname(path) or "."
    fd, tmp = tempfile.mkstemp(dir=d, prefix=".tmp_ready_", suffix=".json")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(obj, fh, ensure_ascii=False)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _writer_of(args):
    """writer 只认调用方显式传的值；--force/--skip-batch 一律归 manual-force。"""
    if getattr(args, "force", False) or getattr(args, "skip_batch", False):
        return "manual-force"
    w = getattr(args, "writer", None)
    return w if w in WRITERS else "manual"


class _ready_lock:
    """data_ready.json 写入互斥：O_CREAT|O_EXCL 建锁，等 10s 放弃只告警，>120s 判陈旧夺取。"""

    def __init__(self, timeout=LOCK_WAIT_SEC, stale=LOCK_STALE_SEC):
        self.path = os.path.join(OUTDIR, LOCK_NAME)
        self.timeout = timeout
        self.stale = stale
        self.acquired = False

    def __enter__(self):
        t0 = time.time()
        while True:
            try:
                fd = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                os.write(fd, str(os.getpid()).encode())
                os.close(fd)
                self.acquired = True
                return self
            except FileExistsError:
                try:
                    age = time.time() - os.path.getmtime(self.path)
                except OSError:
                    age = 0.0
                if age > self.stale:
                    print("[LOCK] 陈旧锁 %.0fs（>%ds），夺取" % (age, int(self.stale)))
                    try:
                        os.unlink(self.path)
                    except OSError:
                        pass
                    continue
                if time.time() - t0 >= self.timeout:
                    print("[LOCK] 等锁 %.0fs 未拿到，本次不覆盖标志（只告警）" % self.timeout)
                    return self
                time.sleep(0.2)
            except OSError as e:
                print("[LOCK] 建锁失败 %s，本次不覆盖标志（只告警）" % e)
                return self

    def __exit__(self, *exc):
        if self.acquired:
            try:
                os.unlink(self.path)
            except OSError:
                pass
        return False


def _patch_ready(extra: dict, writer: str = "manual"):
    """把健康度字段并进 data_ready.json（保留现有键；不阻断，只报警）。"""
    p = os.path.join(OUTDIR, "data_ready.json")
    try:
        cur = json.load(open(p, encoding="utf-8"))
        if not isinstance(cur, dict):
            raise ValueError
    except (OSError, ValueError):
        cur = {"date": _stamp(), "expected_date": _stamp(), "ok": True,
               "day_ok": True, "lc1_ok": True}
    _old = {"date": cur.get("date"), "first_generated": cur.get("first_generated"), "generated": cur.get("generated")}
    cur.update(extra)
    cur["writer"] = writer
    cur.setdefault("scope", "data_only")
    cur.setdefault("note", "ok 仅表示原始数据齐，不代表下游已刷新（下游见 盘后链路_已触发.json）")
    _now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    cur["first_generated"] = _ready_first(_old, cur.get("date"), _now)
    cur["updated_at"] = _now
    cur["updated"] = _now
    _atomic_write_json(p, cur)


def cmd_fillday(args):
    """用 TQ 日线补齐本地 .day（只追加缺失日期，原文件长度回滚校验）。"""
    _ensure()
    syms_ = syms() + ["000001.SH", "399001.SZ", "399006.SZ"] + [c + ".SH" for c, _, _ in _sectors()]
    added = 0
    for i in range(0, len(syms_), 100):
        part = syms_[i:i + 100]
        r = _rpc("get_market_data", {"stock_list": part, "period": "1d", "count": 6}, timeout=180)
        val = (r or {}).get("Value") or {}
        for sym, v in val.items():
            ds = v.get("Date") or []
            if not ds:
                continue
            sub = "sh" if sym.endswith(".SH") else ("sz" if sym.endswith(".SZ") else "bj")
            p = os.path.join(TDX, "vipdoc", sub, "lday", f"{sub}{sym.split('.')[0]}.day")
            last = _day_last(p)
            recs = []
            for j, d in enumerate(ds):
                try:
                    di = int(d)
                    if last and di <= last:
                        continue
                    o = int(round(float(v["Open"][j]) * 100)); h = int(round(float(v["High"][j]) * 100))
                    l = int(round(float(v["Low"][j]) * 100)); c = int(round(float(v["Close"][j]) * 100))
                    amo = float(v["Amount"][j]) * 10000.0
                    vol = int(float(v.get("Volume", [0] * len(ds))[j] or 0))
                except (KeyError, ValueError, IndexError, TypeError):
                    continue
                recs.append(struct.pack("<IIIIIfII", di, o, h, l, c, amo, vol, 0))
            if not recs:
                continue
            old = os.path.getsize(p) if os.path.exists(p) else 0
            with open(p, "ab") as fh:
                fh.write(b"".join(recs))
            if _day_last(p) != int(ds[-1]):
                with open(p, "r+b") as fh:
                    fh.truncate(old)
                continue
            added += len(recs)
    print(f"日线追加 {added} 条")
    day = _stamp()
    st = _day_sanity(day)
    _patch_ready(st, writer=_writer_of(args))
    print(f"当日健康度 {day}: amount>0 {st['day_bars']} 只 / {st['day_amount_yi']} 亿 → "
          f"day_suspect={st['day_suspect']}" + (f"（{st['day_suspect_reason']}）" if st["day_suspect"] else ""))


def cmd_fixday(args):
    """把某日 amount=0 的最后一根 .day bar 用实时快照回写（只改这一根，留回滚清单）。

    背景（2026-12-16）：通达信盘后下载只回写了部分市场，未下载到的票被写成「昨收价、成交额 0」的空 bar；
    fillday 见「日期已存在」就跳过，空 bar 永远补不上。本命令只针对「date==目标日 且 amount==0」的
    最后一根记录，逐只取 MCP 快照回写 OHLC/成交额/成交量，不动历史；取不到就保留空 bar（不伪造）。
    """
    _ensure()
    date = int(args.date or _stamp())
    dry = getattr(args, "dry_run", False)
    stats = {"sh": [0, 0, 0, 0], "sz": [0, 0, 0, 0], "bj": [0, 0, 0, 0]}   # 已有效/待补/回写/无 bar
    targets = []
    for sym in syms():
        code, sub = sym.split(".")
        sub = sub.lower()
        p = os.path.join(TDX, "vipdoc", sub, "lday", f"{sub}{code}.day")
        recs = _day_recs(p, 2)
        if not recs or recs[-1][0] != date:
            stats[sub][3] += 1
            continue
        if recs[-1][5] > 0:
            stats[sub][0] += 1
            continue
        targets.append((sym, sub, p, recs))
    for sub in stats:
        stats[sub][1] = sum(1 for t in targets if t[1] == sub)
    print(f"{date} 待补 {len(targets)} 只（sh {stats['sh'][1]} / sz {stats['sz'][1]} / bj {stats['bj'][1]}）")
    qs = _snap_many([t[0] for t in targets]) if targets else {}
    rollback = []
    for sym, sub, p, recs in targets:
        q = qs.get(sym)
        prev = recs[-2][4] / 100.0 if len(recs) >= 2 else 0.0
        if not q:
            continue
        o, hi, lo, now, lc, amt_wan, vol = q
        if o <= 0 or now <= 0 or amt_wan <= 0:
            continue                        # 真停牌/无成交：空 bar 是正确的，不写
        if prev > 0 and abs(lc - prev) > 0.005:
            continue                        # 快照前收对不上 = 不是目标日
        old = list(recs[-1])
        rec = (date, int(round(o * 100)), int(round(hi * 100)), int(round(lo * 100)),
               int(round(now * 100)), amt_wan * 10000.0, int(round(vol * 100)), 0)
        if not dry:
            with open(p, "r+b") as fh:
                fh.seek(-32, os.SEEK_END)
                fh.write(struct.pack("<IIIIIfII", *rec))
            back = _day_recs(p, 1)[-1]
            if back[:5] != rec[:5] or back[5] <= 0:
                with open(p, "r+b") as fh:   # 回读不符 → 回滚这一根
                    fh.seek(-32, os.SEEK_END)
                    fh.write(struct.pack("<IIIIIfII", *old))
                continue
        rollback.append({"path": p, "old": old, "new": list(rec)})
        stats[sub][2] += 1
    out = os.path.join(OUTDIR, f"fixday_{date}{'_dryrun' if dry else ''}.json")
    json.dump({"date": str(date), "generated": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
               "dry_run": dry,
               "counts": {k: {"valid": v[0], "touched": v[1], "written": v[2], "no_bar": v[3]}
                          for k, v in stats.items()},
               "rollback": rollback}, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("回写 sh {0} / sz {1} / bj {2}（已有效 sh {3} / sz {4} / bj {5}；无 bar sh {6} / sz {7} / bj {8}）→ {9}".format(
        stats["sh"][2], stats["sz"][2], stats["bj"][2],
        stats["sh"][0], stats["sz"][0], stats["bj"][0],
        stats["sh"][3], stats["sz"][3], stats["bj"][3], out))


def cmd_fillmin(args):
    """用 TQ 分钟线补齐本地 .lc1（只追加缺失分钟，原长度回滚校验）。"""
    _ensure()
    syms_ = syms()
    added = 0
    for i in range(0, len(syms_), 20):
        part = syms_[i:i + 20]
        r = _rpc("get_market_data", {"stock_list": part, "period": "1M", "count": 1210}, timeout=240)
        val = (r or {}).get("Value") or {}
        for sym, v in val.items():
            ds = v.get("Date") or []
            if not ds:
                continue
            sub = "sh" if sym.endswith(".SH") else ("sz" if sym.endswith(".SZ") else "bj")
            p = os.path.join(TDX, "vipdoc", sub, "minline", f"{sub}{sym.split('.')[0]}.lc1")
            last = _lc1_last(p)
            recs = []
            for j, d in enumerate(ds):
                try:
                    di = _enc_date(d)
                    tm = str(v["Time"][j]).zfill(6)
                    mins = int(tm[:2]) * 60 + int(tm[2:4])
                    if last and (di < last[0] or (di == last[0] and mins <= last[1])):
                        continue
                    o = float(v["Open"][j]); h = float(v["High"][j])
                    l = float(v["Low"][j]); c = float(v["Close"][j])
                    amo = float(v["Amount"][j]) * 10000.0
                    vol = int(float(v.get("Volume", [0] * len(ds))[j] or 0))
                except (KeyError, ValueError, IndexError, TypeError):
                    continue
                recs.append(struct.pack("<HHfffffII", di, mins, o, h, l, c, amo, vol, 0))
            if not recs:
                continue
            old = os.path.getsize(p) if os.path.exists(p) else 0
            with open(p, "ab") as fh:
                fh.write(b"".join(recs))
            dt, tm = _lc1_last(p) or (0, 0)
            if dt != _enc_date(ds[-1]):
                with open(p, "r+b") as fh:
                    fh.truncate(old)
                continue
            added += len(recs)
    print(f"分钟追加 {added} 条")


def cmd_verify(args):
    """盘后校验：指数 .day 与样本 .lc1 是否含当日。"""
    wr = _writer_of(args)
    today = getattr(args, "date", None)
    if not today:
        r = _rpc("get_market_data", {"stock_list": ["000001.SH"], "period": "1d", "count": 3}, timeout=60)
        ds = (((r or {}).get("Value") or {}).get("000001.SH") or {}).get("Date") or []
        today = ds[-1] if ds else _stamp()
    checks = [("sh", "lday", "sh000001.day"), ("sz", "lday", "sz399001.day"),
              ("sh", "minline", "sh600000.lc1"), ("sz", "minline", "sz000001.lc1")]
    ok = True
    day_ok = lc1_ok = True
    for sub, kind, fn in checks:
        p = os.path.join(TDX, "vipdoc", sub, kind, fn)
        if not os.path.exists(p):
            print(f"[缺] {fn}"); ok = False; continue
        if kind == "lday":
            last = str(_day_last(p))
        else:
            dt, tm = _lc1_last(p) or (0, 0)
            y = dt // 2048 + 2004; m = (dt % 2048) // 100; d = (dt % 2048) % 100
            last = f"{y:04d}{m:02d}{d:02d}"
        good = last == today
        ok = ok and good
        if kind == "lday":
            day_ok = day_ok and good
        else:
            lc1_ok = lc1_ok and good
        print(f"[{'ok' if good else 'OLD'}] {fn} 最后 {last}（期望 {today}）")
    # 个股覆盖率（防止「补一半也报绿」）
    ss = syms()
    # 只统计「活跃」代码：最近 8 个自然日内有 .day 记录（停牌/退市不算缺失）
    try:
        cutoff = str(int(today) - 8) if today.isdigit() else "00000000"
    except Exception:      # noqa: BLE001
        cutoff = "00000000"
    active = 0
    d_ok = l_ok = 0
    for sym in ss:
        sub = "sh" if sym.endswith(".SH") else ("sz" if sym.endswith(".SZ") else "bj")
        c6 = sym.split(".")[0]
        dp = os.path.join(TDX, "vipdoc", sub, "lday", f"{sub}{c6}.day")
        lp = os.path.join(TDX, "vipdoc", sub, "minline", f"{sub}{c6}.lc1")
        dl = str(_day_last(dp)) if os.path.exists(dp) else "0"
        if dl >= cutoff:
            active += 1
        if dl == today:
            d_ok += 1
        if os.path.exists(lp):
            dt, tm = _lc1_last(lp) or (0, 0)
            y = dt // 2048 + 2004; m = (dt % 2048) // 100; d = (dt % 2048) % 100
            if f"{y:04d}{m:02d}{d:02d}" == today:
                l_ok += 1
    base_ = max(active, 1)
    dn = d_ok / base_; ln = l_ok / base_
    print(f"[{'ok' if dn >= 0.95 else 'LOW'}] 活跃个股 .day 覆盖 {d_ok}/{active}（{dn:.1%}）")
    print(f"[{'ok' if ln >= 0.95 else 'LOW'}] 活跃个股 lc1 覆盖 {l_ok}/{active}（{ln:.1%}）")
    ok = ok and dn >= 0.95 and ln >= 0.95
    day_ok = day_ok and dn >= 0.95
    lc1_ok = lc1_ok and ln >= 0.95
    print("结论:", "当日已补齐" if ok else "覆盖不足/缺当日，需要重跑下载")
    try:
        st = _day_sanity(today)
        if st["day_suspect"]:
            print(f"[SUSPECT] 当日 .day 健康度异常，不阻断但需报警：{st['day_suspect_reason']}")
        now_s = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        try:
            _prev = json.load(open(_ready_path(), encoding="utf-8"))
        except (OSError, ValueError):
            _prev = None
        payload = {"date": today, "expected_date": today, "ok": ok,
                   "scope": "data_only",
                   "note": "ok 仅表示原始数据齐，不代表下游已刷新（下游见 盘后链路_已触发.json）",
                   "day_ok": day_ok, "lc1_ok": lc1_ok,
                   "day_bars": st["day_bars"], "day_amount_yi": st["day_amount_yi"],
                   "day_suspect": st["day_suspect"], "day_suspect_reason": st["day_suspect_reason"],
                   "generated": now_s,
                   "first_generated": _ready_first(_prev, today, now_s),
                   "updated_at": now_s,
                   "writer": wr}
        with _ready_lock() as lk:
            if lk.acquired:
                _atomic_write_json(_ready_path(), payload)
    except (OSError, ValueError, TypeError) as e:
        print("[WARN] 写 data_ready.json 失败：%s" % e)
    return 0 if ok else 1


def cmd_sector(args):
    _ensure()
    secs = _sectors()
    if not secs:
        print("缺 tdxzs.cfg")
        return
    codes_ = [c + ".SH" for c, _, _ in secs]
    # 批量 get_market_snapshot_batch 在本客户端实例返回 -32601（12-16 起）：走 _snap_many（批量探测失败即逐只）
    sm = _snap_many(codes_, workers=8)
    snap = {sym: (v[5], v[3], v[4]) for sym, v in sm.items()}   # (Amount, Now, LastClose)
    today = _stamp(); hist = {}
    for i in range(0, len(codes_), 100):
        r = _rpc("get_market_data", {"stock_list": codes_[i:i + 100], "period": "1d", "count": 7}, timeout=180)
        for sym, v in ((r or {}).get("Value") or {}).items():
            ds = v.get("Date") or []; am = v.get("Amount") or []
            prev = []
            for j in range(len(ds)):
                if ds[j] == today:
                    continue
                try:
                    prev.append(float(am[j]))
                except (TypeError, ValueError, IndexError):
                    pass
            hist[sym] = prev[-5:]
    prog = max(_elapsed_minutes() / 240.0, 0.0015)
    rows = []
    for code, name, typ in secs:
        sym = code + ".SH"
        amt, now, lc = snap.get(sym, (0.0, 0.0, 0.0))
        prev = hist.get(sym) or []
        if not prev or amt <= 0:
            continue
        base = sum(prev) / len(prev)
        ratio = amt / (base * prog) if base > 0 else None
        rows.append({"code": code, "name": name, "type": typ, "pct": round((now / lc - 1) * 100, 2) if lc else None,
                     "amt": amt, "base5": base, "ratio": round(ratio, 2) if ratio else None})
    rows.sort(key=lambda x: -(x["ratio"] or 0))
    out = os.path.join(OUTDIR, f"sector_{datetime.now().strftime('%Y%m%d_%H%M')}.json")
    json.dump({"generated": datetime.now().strftime("%Y-%m-%d %H:%M:%S"), "progress": round(prog, 3),
               "count": len(rows), "items": rows}, open(out, "w", encoding="utf-8"), ensure_ascii=False)
    print(f"板块 {len(rows)} 个 → {out}（时间进度 {prog:.0%}）")
    for r in rows[:args.top]:
        print(f"  {r['ratio']:6.2f}  {r['pct']:6.2f}%  {r['name']}")


def cmd_live(args):
    _ensure()
    st = _load_live(); today = _stamp()
    if st.get("date") != today:
        st = {"date": today, "minute": {}, "stocks": {}}
    syms_ = syms(); rounds = 0
    while True:
        rounds += 1
        now_hm = datetime.now().strftime("%H:%M")
        for i in range(0, len(syms_), BATCH):
            r = _rpc("get_market_snapshot_batch", {"stock_list": syms_[i:i + BATCH]}, timeout=90)
            for sym, v in ((r or {}).get("Value") or {}).items():
                try:
                    now = float(v.get("Now") or 0); lc = float(v.get("LastClose") or 0)
                except (TypeError, ValueError):
                    continue
                if now <= 0 or lc <= 0:
                    continue
                code = sym.split(".")[0]
                lp = _limit_pct(code, ""); pct = (now / lc - 1) * 100
                mx = float(v.get("Max") or 0); lim = round(lc * (1 + lp / 100) + 1e-9, 2)
                if pct >= lp - 1.0 or mx >= lim - 0.005:
                    st["stocks"][code] = {"lc": lc, "lp": lp}
                    bar = st["minute"].setdefault(code, {}).setdefault(now_hm, [now, now, now, now])
                    bar[0] = min(bar[0], now); bar[1] = max(bar[1], now); bar[2] = now
        seal = {}
        for code, mins in st["minute"].items():
            bars = [[k, v[0], v[1], v[0], v[2]] for k, v in sorted(mins.items())]
            if not bars:
                continue
            info = st["stocks"].get(code) or {}
            lc = float(info.get("lc") or 0); lp = float(info.get("lp") or 10.0)
            lim = round(lc * (1 + lp / 100) + 1e-9, 2) if lc else round(max(b[2] for b in bars), 2)
            typ, first, opened = _seal_type(bars, lim, lc)
            seal[code] = {"type": typ, "first": first, "opens": opened, "last": bars[-1][0], "last_price": bars[-1][3]}
        st["seal"] = seal
        st["updated"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        _save_live(st)
        print(f"[{st['updated']}] 跟踪 {len(st['minute'])} 只 / 触板 {len(seal)} / 轮 {rounds}")
        if args.once:
            return
        if datetime.now().strftime("%H%M") >= args.until:
            print("到达停止时间"); return
        time.sleep(max(20, args.every))


def _lday_asof() -> str:
    """上证指数 .day 的末 bar 日期 = 本机 lday 已落盘的最新交易日。"""
    for d, code in (("sh", "000001"), ("sz", "399001")):
        recs = _lday_recs(os.path.join(TDX, "vipdoc", d, "lday", f"{d}{code}.day"), None, 1)
        if recs:
            return str(recs[-1][0])
    return ""


def _day_rows_lday(date, days, limit=0):
    """原始 .day 取日线（权威源，无 TQ 1d 缓存污染；I148 2026-12-23）。"""
    rows, amt = {}, 0.0
    for sym in syms()[: limit or None]:
        code, sub = sym.split(".")
        sub = sub.lower()
        p = os.path.join(TDX, "vipdoc", sub, "lday", f"{sub}{code}.day")
        recs = _lday_recs(p, int(date), days)
        if not recs or str(recs[-1][0]) != date:
            continue                                   # 无目标日 bar（停牌/退市/未下载）如实不收
        rows[sym] = {
            "Date": [str(r[0]) for r in recs],
            "Open": [f"{r[1] / 100:.2f}" for r in recs],
            "High": [f"{r[2] / 100:.2f}" for r in recs],
            "Low": [f"{r[3] / 100:.2f}" for r in recs],
            "Close": [f"{r[4] / 100:.2f}" for r in recs],
            "Amount": [f"{r[5] / 1e4:.2f}" for r in recs],   # 元 → 万元，与 MCP day_*.json 同口径
        }
        amt += recs[-1][5]
    return rows, amt


def cmd_day(args):
    _ensure()
    date = getattr(args, "date", None) or _stamp()
    if not getattr(args, "from_tq", False):
        # 默认读原始 .day：TQ get_market_data 1d 是缓存快照，12-21/12-22 曾回未定格的
        # 盘中值（603696 前收 12.49 vs .day 12.51，532 只同批偏低）→ 涨停/跌停价算错（I148）。
        # 请求日尚未落盘 bar 时（07:xx 盘前）退到 lday 最新交易日，与旧 TQ 分支语义一致，
        # 不写空件（否则 day_<当日>.json 会被 count=0 覆盖）。
        asof = _lday_asof()
        target = date if (not asof or date <= asof) else asof
        rows, amt = _day_rows_lday(target, args.days, args.limit)
        if target != date:
            print(f"提示：请求日 {date} 尚无 lday bar，按最新交易日 {target} 取数（文件名仍为 day_{date}.json）")
        if not rows:
            print(f"日线(lday) 0 只：{target} 无任何 bar，不写 {date}.json")
            return 1
        out = os.path.join(OUTDIR, f"day_{date}.json")
        json.dump({"generated": datetime.now().strftime("%Y-%m-%d %H:%M:%S"), "source": "lday",
                   "date": date, "bar_asof": target, "days": args.days, "count": len(rows),
                   "amount_yi": round(amt / 1e8, 2), "items": rows},
                  open(out, "w", encoding="utf-8"), ensure_ascii=False)
        print(f"日线(lday) {len(rows)} 只 × ≤{args.days} 日 截至 {target} → {out}（当日成交额 {amt / 1e8:.2f} 亿）")
        return
    print("警告：--from-tq 走 TQ 1d 缓存（I148 已证 12-21/22 前收脏值 532 只），仅作排查回退用")
    cs = codes(); rows = {}
    for i in range(0, len(cs), 100):
        part = [(_suffix(c) if "." not in c else c) for c in cs[i:i + 100]]
        r = _rpc("get_market_data", {"stock_list": part, "period": "1d", "count": args.days}, timeout=180)
        val = (r or {}).get("Value") or {}
        for sym, v in val.items():
            rows[sym] = {k: v.get(k) for k in ("Date", "Open", "High", "Low", "Close", "Amount")}
    out = os.path.join(OUTDIR, f"day_{date}.json")
    json.dump({"generated": datetime.now().strftime("%Y-%m-%d %H:%M:%S"), "source": "tq_1d_cache",
               "date": date, "count": len(rows), "items": rows},
              open(out, "w", encoding="utf-8"), ensure_ascii=False)
    print(f"日线 {len(rows)} 只 × {args.days} 日 → {out}")


def _is_limit_up(code, pct):
    try:
        return float(pct) >= _limit_pct(code) - 0.011
    except (TypeError, ValueError):
        return False


# ===== S13 四池实时快照（2026-12-24）：涨停封板 / 炸板 / 5%+ / 急拉 =====
POOL_DIR = os.path.join(OUTDIR, "pools")
POOL_KEEP_JSONL_DAYS = 30
POOL_KEEP_CLOSE_DAYS = 90


def _pool_gate(dt) -> bool:
    """交易时段闸门：交易日 09:30–11:30、13:00–15:00（节假日由交易日总闸拦截）"""
    try:
        from trading_gate import is_open
        if not is_open(dt):
            return False
    except Exception:
        return False
    hm = dt.hour * 60 + dt.minute
    return (570 <= hm <= 690) or (780 <= hm <= 900)


def _pool_thr(day: str):
    """急拉阈值 (thr, src, p90)：当日 09:35 起首份 speed_<day>_HHMM.json 的 summary.p90_nz；分档 1.0/1.5/2.0"""
    prefix = "speed_%s_" % day
    best = ""
    try:
        for fn in sorted(os.listdir(OUTDIR)):
            if fn.startswith(prefix) and fn.endswith(".json"):
                hh = fn[len(prefix):-5]
                if len(hh) == 4 and hh.isdigit() and int(hh) >= 935:
                    best = os.path.join(OUTDIR, fn)
                    break
    except OSError:
        return 1.0, "default", None
    if not best:
        return 1.0, "default", None
    try:
        with open(best, encoding="utf-8") as fh:
            summ = (json.load(fh) or {}).get("summary") or {}
        if summ.get("after_hours") is True:
            return 1.0, "default", None
        p = summ.get("p90_nz")
        if not isinstance(p, (int, float)) or isinstance(p, bool):
            p = summ.get("p90")
        if not isinstance(p, (int, float)) or isinstance(p, bool):
            return 1.0, "default", None
        p = round(float(p), 2)
    except (OSError, ValueError, TypeError, AttributeError):
        return 1.0, "default", None
    thr = 1.0 if p <= 1.0 else (1.5 if p < 1.8 else 2.0)
    return thr, "speed", p


def _pool_prev_boards(day: str) -> dict:
    """早于 day 的最近一份 zt_<D>.json → {code: boards}（盘中连板 = 昨日+1）"""
    try:
        names = sorted(fn for fn in os.listdir(OUTDIR) if fn.startswith("zt_") and fn.endswith(".json"))
    except OSError:
        return {}
    prev = [fn for fn in names if fn[3:11] < day and fn[3:11].isdigit()]
    if not prev:
        return {}
    try:
        with open(os.path.join(OUTDIR, prev[-1]), encoding="utf-8") as fh:
            d = json.load(fh)
    except (OSError, ValueError):
        return {}
    out = {}
    for r in (d.get("items") or []):
        try:
            out[str(r.get("code")).zfill(6)] = int(r.get("boards") or 1)
        except (TypeError, ValueError):
            continue
    return out


def _pools_round(dt=None):
    """一轮四池快照：全市场 17710 batch（只含核心字段，不跑 lb/main_net）"""
    dt = dt or datetime.now()
    cs = codes()
    fm = _fund_map()
    raw = _snap_batch_17710(cs)
    day = dt.strftime("%Y%m%d")
    thr, thr_src, p90 = _pool_thr(day)
    gate = _pool_gate(dt)
    jl_gate = gate and (dt.hour * 60 + dt.minute >= 575)  # 急拉要 5 分钟窗口：09:35 起（下午 13:00 已在 575 之后）
    prev_boards = _pool_prev_boards(day)
    zt, zb, five, jl = [], [], [], []
    for c, v in raw.items():
        if not isinstance(v, dict):
            continue
        try:
            now = float(v.get("Now") or 0); lc = float(v.get("LastClose") or 0)
            mx = float(v.get("Max") or 0); b5 = float(v.get("Before5MinNow") or 0)
            amt = float(v.get("Amount") or 0)
        except (TypeError, ValueError):
            continue
        if lc <= 0 or now <= 0:
            continue
        info = fm.get(c) or {}
        name = info.get("name") or ""
        lim_px = round(lc * (1 + _limit_pct(c, name) / 100.0) + 1e-9, 2)
        pct = round((now / lc - 1) * 100, 2)
        is_zt = now >= lim_px - 0.005
        is_zb = (mx >= lim_px - 0.005) and (not is_zt)
        if is_zt:
            bv = v.get("Buyv") or []
            try:
                hands = float(bv[0]) if bv else 0.0
            except (TypeError, ValueError):
                hands = 0.0
            seal_yuan = int(round(hands * 100.0 * now))
            active = info.get("active") or 0.0
            pct_float = round(seal_yuan / (active * 10000.0 * now) * 100, 2) if (active > 0 and seal_yuan) else None
            row = {"code": c, "name": name, "pct": pct, "now": now, "limit_price": lim_px,
                   "amount_wan": round(amt, 1), "max": mx, "seal_hands": int(round(hands)),
                   "seal_amt_yuan": seal_yuan, "seal_pct_float": pct_float}
            if prev_boards:
                row["boards"] = prev_boards.get(c, 0) + 1
            else:
                row["boards"] = None
            zt.append(row)
        if is_zb:
            zb.append({"code": c, "name": name, "pct": pct, "now": now, "max": mx,
                       "pct_max": round((mx / lc - 1) * 100, 2), "limit_price": lim_px,
                       "amount_wan": round(amt, 1)})
        if pct >= 5.0:
            five.append({"code": c, "name": name, "pct": pct, "now": now,
                         "amount_wan": round(amt, 1), "zt": is_zt})
        if jl_gate and (not is_zt) and b5 > 0 and pct >= 5.0:
            rise5 = round((now / b5 - 1) * 100, 2)
            if rise5 >= thr:
                jl.append({"code": c, "name": name, "pct": pct, "now": now, "rise5": rise5, "thr": thr})
    return {"date": day, "generated": dt.strftime("%Y-%m-%d %H:%M:%S"), "gate": gate,
            "thr": thr, "thr_src": thr_src, "p90_nz": p90, "total": len(raw),
            "counts": {"zt": len(zt), "zb": len(zb), "five": len(five), "jl": len(jl)},
            "pools": {"zt": zt, "zb": zb, "five": five, "jl": jl}}


def _pool_atomic_write(path: str, obj) -> None:
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(obj, fh, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, path)


def _pool_state_load(day: str) -> dict:
    p = os.path.join(POOL_DIR, "pools_%s_state.json" % day)
    try:
        with open(p, encoding="utf-8") as fh:
            d = json.load(fh)
        if isinstance(d, dict) and d.get("date") == day:
            return d
    except (OSError, ValueError):
        pass
    return {"date": day, "zt_first": {}, "zt_open": {}, "last_zt": []}


def _pool_state_update(st: dict, dt, zt_codes) -> dict:
    t = dt.strftime("%H:%M:%S")
    cur = set(zt_codes)
    last = set(st.get("last_zt") or [])
    first = st.setdefault("zt_first", {})
    opens = st.setdefault("zt_open", {})
    for c in cur:
        first.setdefault(c, t)
    for c in (last - cur):
        opens[c] = int(opens.get(c, 0)) + 1
    st["last_zt"] = sorted(cur)
    st["last_t"] = t
    return st


def _pool_prune(day: str) -> None:
    """滚动清理：pools_<D>.jsonl / state 保留 30 天；pools_<D>_close.json 保留 90 天"""
    import re as _re
    try:
        today = datetime.strptime(day, "%Y%m%d")
    except ValueError:
        return
    for fn in os.listdir(POOL_DIR):
        m = _re.match(r"^pools_(\d{8})(?:_close)?\.(jsonl|json)$", fn)
        if not m:
            continue
        try:
            fd = datetime.strptime(m.group(1), "%Y%m%d")
        except ValueError:
            continue
        keep = POOL_KEEP_CLOSE_DAYS if m.group(2) == "json" else POOL_KEEP_JSONL_DAYS
        if (today - fd).days > keep:
            try:
                os.remove(os.path.join(POOL_DIR, fn))
            except OSError:
                pass


_SPEED_SPAWN = {"day": "", "t": 0.0, "tries": 0}


def _pool_ensure_speed(day, dt):
    """09:35 后当日无 speed_<day>_HHMM.json（hh>=0935）→ 后台跑一次 tdx_sync.py speed --sample 350 --once-day。
    为什么要它：今天（12-25）盘中 speed_ 文件 0 份 → _pool_thr 全天 thr_src=default(1.0)；
    dev 侧星空实时不再触发 speed，S13 急拉归 tdx 后由 pools 自己补。
    防重：当日已有文件不再触发；同一进程 60 s 内不重复拉起；子进程 --once-day 自带当日去重。
    触发记录追加 tdx/syncspeed_触发.log。"""
    hm = dt.hour * 60 + dt.minute
    if hm < 9 * 60 + 35:
        return
    try:
        for fn in os.listdir(OUTDIR):
            if fn.startswith("speed_%s_" % day) and fn.endswith(".json"):
                hh = fn[:-5].rsplit("_", 1)[-1]
                if len(hh) == 4 and hh.isdigit() and hh >= "0935":
                    return
    except OSError:
        pass
    last = _SPEED_SPAWN
    if last["day"] == day and time.time() - last["t"] < 60:
        return
    last["day"] = day
    last["t"] = time.time()
    last["tries"] += 1
    try:
        log = os.path.join(OUTDIR, "speed_触发.log")
        with open(log, "a", encoding="utf-8") as fh:
            fh.write("[%s] pools 触发 speed（第 %d 次，sample 350）\n" % (dt.strftime("%H:%M:%S"), last["tries"]))
            fh.flush()
            subprocess.Popen([sys.executable, os.path.abspath(__file__), "speed", "--sample", "350", "--once-day"],
                             cwd=os.path.dirname(os.path.abspath(__file__)), stdout=fh, stderr=subprocess.STDOUT,
                             creationflags=0x08000000)
    except Exception as e:   # noqa: BLE001
        print("[pools %s] speed spawn failed: %r" % (dt.strftime("%H:%M:%S"), e), flush=True)


def cmd_pools(args):
    """S13 四池实时快照：zt 涨停封板 / zb 炸板 / five 5%+ / jl 急拉（30 秒网格）。
    单轮异常（超时/写盘）只记 ERROR 不退出循环：不更新 latest/jsonl，~5 s 后补跑一轮；
    成功轮对齐 :00/:30 网格（sleep interval - now%interval）。
    --loop 由 pools_guard.py 看门狗托管：进程意外退出 3 s 内重拉，15:05 后停。"""
    _ensure()
    os.makedirs(POOL_DIR, exist_ok=True)
    interval = max(10, int(getattr(args, "interval", 30) or 30))
    while True:
        dt = datetime.now()
        gate = _pool_gate(dt)
        if gate:
            _pool_ensure_speed(dt.strftime("%Y%m%d"), dt)
        _t0 = time.time()
        ok = True
        try:
            rnd = _pools_round(dt)
            _took = time.time() - _t0
            day = rnd["date"]
            st = _pool_state_load(day)
            if gate:
                st = _pool_state_update(st, dt, [x["code"] for x in rnd["pools"]["zt"]])
                _pool_atomic_write(os.path.join(POOL_DIR, "pools_%s_state.json" % day), st)
            for it in rnd["pools"]["zt"]:
                it["first_seen"] = st.get("zt_first", {}).get(it["code"]) if gate else None
                it["open_times"] = st.get("zt_open", {}).get(it["code"], 0) if gate else None
            _pool_atomic_write(os.path.join(POOL_DIR, "pools_latest.json"), rnd)
            line = {"t": dt.strftime("%H:%M:%S"), "gate": gate, "thr": rnd["thr"], "thr_src": rnd["thr_src"],
                    "counts": rnd["counts"], "zt": [x["code"] for x in rnd["pools"]["zt"]],
                    "zb": [x["code"] for x in rnd["pools"]["zb"]], "five": [x["code"] for x in rnd["pools"]["five"]],
                    "jl": [x["code"] for x in rnd["pools"]["jl"]]}
            with open(os.path.join(POOL_DIR, "pools_%s.jsonl" % day), "a", encoding="utf-8") as fh:
                fh.write(json.dumps(line, ensure_ascii=False, separators=(",", ":")) + "\n")
            if gate and dt.strftime("%H%M") >= "1500":
                _pool_atomic_write(os.path.join(POOL_DIR, "pools_%s_close.json" % day), rnd)
            _pool_prune(day)
            print("[pools %s] gate=%s total=%d zt=%d zb=%d five=%d jl=%d thr=%s(%s) %.1fs" % (
                dt.strftime("%H:%M:%S"), gate, rnd["total"], rnd["counts"]["zt"], rnd["counts"]["zb"],
                rnd["counts"]["five"], rnd["counts"]["jl"], rnd["thr"], rnd["thr_src"],
                _took), flush=True)
        except Exception as e:   # noqa: BLE001  单轮失败不得终止盘中循环
            ok = False
            print("[pools %s] ERROR round failed after %.1fs: %r（不更新 latest；下轮重试）" % (
                dt.strftime("%H:%M:%S"), time.time() - _t0, e), flush=True)
            traceback.print_exc()
        if not getattr(args, "loop", False):
            break
        hm = dt.hour * 60 + dt.minute
        if hm >= 905:
            break
        now = time.time()
        if not ok:
            time.sleep(5.0)      # 失败后快速补一轮；成功轮再对齐网格
            continue
        time.sleep(max(1.0, interval - (now % interval)))

def cmd_speed(args):
    """Intraday 5-min rise speed (Zangsu) sampling and distribution summary (p90_nz excludes limit-up)."""
    _ensure()
    if getattr(args, "once_day", False):
        today = datetime.now().strftime("%Y%m%d")
        for fn in sorted(os.listdir(OUTDIR)):
            if fn.startswith("speed_%s_" % today) and fn.endswith(".json"):
                hhmm = fn[:-5].rsplit("_", 1)[-1]
                if hhmm >= "0935":
                    print("speed once-day: 当日已有 %s，跳过" % fn)
                    return
    hh = datetime.now().hour
    after = hh >= 15 or hh < 9
    cs = codes()
    if getattr(args, "codes", None):
        sel = [str(c).zfill(6) for c in args.codes]
    elif args.sample and args.sample > 0 and len(cs) > args.sample:
        step = max(1, len(cs) // args.sample)
        sel = cs[::step][: args.sample]
    else:
        sel = cs

    def one(code):
        sym = _suffix(code) if "." not in code else code
        v = _rpc("get_market_snapshot", {"stock_code": sym}, timeout=30)
        if not isinstance(v, dict) or str(v.get("ErrorId")) != "0":
            return None
        try:
            now = float(v.get("Now") or 0)
            b5 = float(v.get("Before5MinNow") or 0)
            lc = float(v.get("LastClose") or 0)
            zs = float(v.get("Zangsu") or 0)
        except (TypeError, ValueError):
            return None
        if now <= 0 or b5 <= 0:
            return None
        return (sym.split(".")[0], {
            "now": now, "b5": b5, "zs": round(zs, 2),
            "rise5": round((now / b5 - 1) * 100, 2),
            "pct": round((now / lc - 1) * 100, 2) if lc else None,
        })

    rows = {}
    with ThreadPoolExecutor(max_workers=8) as ex:
        for item in ex.map(one, sel):
            if item:
                rows[item[0]] = item[1]
    vals = sorted(r["zs"] for r in rows.values())
    n = len(vals)
    nz_vals = sorted(r["zs"] for c, r in rows.items() if not _is_limit_up(c, r.get("pct")))
    nz = len(nz_vals)
    p90_nz = round(nz_vals[int(nz * 0.90)], 2) if nz else None
    threshold = round(max(1.0, p90_nz), 2) if p90_nz is not None else 1.0
    tiers = (0.5, 1.0, 1.5, 2.0, 3.0)
    dist = {"%.1f" % t: sum(1 for x in vals if x >= t) for t in tiers}
    summary = {
        "count": n, "sample": len(sel), "after_hours": after,
        "median": round(vals[n // 2], 2) if n else None,
        "p75": round(vals[int(n * 0.75)], 2) if n else None,
        "p90": round(vals[int(n * 0.90)], 2) if n else None,
        "max": round(vals[-1], 2) if n else None,
        "tiers": dist,
        "n_nz": nz, "n_limitup": n - nz, "p90_nz": p90_nz, "threshold": threshold,
    }
    out = os.path.join(OUTDIR, "speed_%s.json" % datetime.now().strftime("%Y%m%d_%H%M"))
    if getattr(args, "dry", False):
        out = "(dry)"
    else:
        json.dump({"generated": datetime.now().strftime("%Y-%m-%d %H:%M:%S"), "summary": summary, "items": rows},
                  open(out, "w", encoding="utf-8"), ensure_ascii=False)
    print("speed %d/%d median=%s p90=%s p90_nz=%s threshold=%s tiers=%s -> %s" % (
        n, len(sel), summary["median"], summary["p90"], summary["p90_nz"], summary["threshold"], dist, out))

def main():
    import argparse
    p = argparse.ArgumentParser(prog="tdx_sync.py")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("codes").set_defaults(func=cmd_codes)
    sub.add_parser("status").set_defaults(func=cmd_status)
    z = sub.add_parser("zt"); z.add_argument("--date"); z.add_argument("--reasons", action="store_true")
    z.add_argument("--max-codes", type=int, default=300); z.set_defaults(func=cmd_zt)
    fu = sub.add_parser("fund"); fu.add_argument("--limit", type=int, default=0); fu.set_defaults(func=cmd_fund)
    s = sub.add_parser("snap"); s.set_defaults(func=cmd_snap)
    sd = sub.add_parser("speed"); sd.add_argument("--codes", nargs="*"); sd.add_argument("--sample", type=int, default=350)
    sd.add_argument("--dry", action="store_true", help="只打印不写文件")
    sd.add_argument("--once-day", action="store_true", help="当日 09:35 后已有 speed 文件则跳过")
    sd.set_defaults(func=cmd_speed)
    pp = sub.add_parser("pools"); pp.add_argument("--loop", action="store_true")
    pp.add_argument("--interval", type=int, default=30)
    pp.set_defaults(func=cmd_pools)

    m = sub.add_parser("minute"); m.add_argument("--codes", nargs="*"); m.add_argument("--limit", type=int, default=0)
    m.add_argument("--date"); m.add_argument("--count", type=int, default=1210)
    m.set_defaults(func=cmd_minute)
    mk = sub.add_parser("mark"); mk.add_argument("--date"); mk.add_argument("--dry-run", action="store_true")
    mk.add_argument("--allow-empty", action="store_true"); mk.add_argument("--kill-client", action="store_true")
    mk.add_argument("--color", default="16744448"); mk.add_argument("--file", default="")
    mk.set_defaults(func=cmd_mark)
    dl = sub.add_parser("download"); dl.add_argument("--types", nargs="+", default=["3", "4"])
    dl.set_defaults(func=cmd_download)
    fd = sub.add_parser("fillday"); fd.add_argument("--writer", default="manual", choices=list(WRITERS)); fd.set_defaults(func=cmd_fillday)
    fxd = sub.add_parser("fixday"); fxd.add_argument("--date"); fxd.add_argument("--dry-run", action="store_true")
    fxd.set_defaults(func=cmd_fixday)
    fm = sub.add_parser("fillmin"); fm.set_defaults(func=cmd_fillmin)
    vf = sub.add_parser("verify"); vf.add_argument("--date")
    vf.add_argument("--writer", default="manual", choices=list(WRITERS))
    vf.add_argument("--force", action="store_true"); vf.set_defaults(func=cmd_verify)
    sc = sub.add_parser("sector"); sc.add_argument("--top", type=int, default=20); sc.set_defaults(func=cmd_sector)
    lv = sub.add_parser("live"); lv.add_argument("--every", type=int, default=60); lv.add_argument("--until", default="1500")
    lv.add_argument("--once", action="store_true"); lv.set_defaults(func=cmd_live)
    d = sub.add_parser("day"); d.add_argument("--days", type=int, default=5); d.add_argument("--limit", type=int, default=0)
    d.add_argument("--date")
    d.add_argument("--from-lday", action="store_true", help="已为默认（保留兼容）")
    d.add_argument("--from-tq", action="store_true",
                   help="显式回退：走 TQ get_market_data 1d 缓存（脏源，仅排查用）")
    d.set_defaults(func=cmd_day)
    a = p.parse_args()
    return a.func(a) or 0


if __name__ == "__main__":
    raise SystemExit(main())
