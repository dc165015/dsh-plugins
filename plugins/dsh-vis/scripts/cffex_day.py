#!/usr/bin/env python
"""中金所官方日行情 → 期指持仓 + 股指期权链（自动落盘，供 intraday_macro / option_chain 校验）
数据源：http://www.cffex.com.cn/sj/hqsj/rtj/YYYYMM/DD/index.xml （792 条日行情，含 IF/IH/IC/IM 与 IO/HO/MO 期权）
只写官方值，不做推断；抓不到就 missing_source，不补 0。
"""
from __future__ import annotations
import argparse, csv, io, json, os, re, urllib.request
from datetime import datetime, date as date_cls

HEAD = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120"}
VIS = r"D:\股票\学习\vis"
PROD_INDEX = {"IO": "000300", "HO": "000016", "MO": "000852"}  # 期权标的指数
SINA_INDEX = {"000300": "s_sh000300", "000016": "s_sh000016", "000852": "s_sh000852"}


def fetch_xml(date: str) -> bytes | None:
    u = f"http://www.cffex.com.cn/sj/hqsj/rtj/{date[:4]}{date[5:7]}/{date[8:10]}/index.xml"
    try:
        r = urllib.request.Request(u, headers={**HEAD, "Referer": "http://www.cffex.com.cn/"})
        with urllib.request.urlopen(r, timeout=30) as x:
            return x.read()
    except Exception as e:
        return None


def parse(b: bytes) -> list[dict]:
    t = b.decode("utf-8", "ignore")
    out = []
    for blk in re.findall(r"<dailydata>(.*?)</dailydata>", t, re.S):
        kv = dict(re.findall(r"<(\w+)>([^<]*)</\w+>", blk))
        if kv.get("instrumentid"):
            out.append(kv)
    return out


def num(s):
    try:
        return float(s)
    except Exception:
        return None


def index_close(code: str) -> float | None:
    try:
        u = "https://hq.sinajs.cn/list=" + SINA_INDEX[code]
        r = urllib.request.Request(u, headers={**HEAD, "Referer": "https://finance.sina.com.cn/"})
        with urllib.request.urlopen(r, timeout=10) as x:
            raw = x.read().decode("gbk", "ignore")
        f = raw.split('"')[1].split(",")
        return float(f[1])          # s_ 简版： [0]名称 [1]最新 [2]涨跌 [3]涨跌幅 [4]量 [5]额
    except Exception:
        return None


def third_friday(y: int, m: int) -> str:
    """股指期权到期日 = 合约月第三个周五（CFFEX 规则）"""
    from calendar import monthrange
    first = date_cls(y, m, 1)
    off = (4 - first.weekday()) % 7          # 周五 = 4
    d = 1 + off + 14
    if d > monthrange(y, m)[1]:
        d -= 7
    return f"{y}-{m:02d}-{d:02d}"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--date", default=datetime.now().strftime("%Y-%m-%d"))
    ap.add_argument("--out", default=VIS)
    a = ap.parse_args()
    b = fetch_xml(a.date)
    if not b:
        print(json.dumps({"status": "missing_source", "date": a.date,
                          "hint": "CFFEX hqsj XML 取不到（非交易日/改版）"}, ensure_ascii=False))
        return 2
    rows = parse(b)
    fut = [r for r in rows if re.fullmatch(r"(IF|IH|IC|IM)\d{4}", r["instrumentid"])]
    opt = [r for r in rows if re.fullmatch(r"(IO|HO|MO)\d{4}-[CP]-\d+", r["instrumentid"])]
    # 主力 = 当日成交量最大
    oi_rows = []
    for p in ("IF", "IH", "IC", "IM"):
        cand = [r for r in fut if r["instrumentid"].startswith(p)]
        if not cand:
            continue
        m = max(cand, key=lambda r: num(r.get("volume")) or 0)
        oi_rows.append({"date": a.date, "product": p, "contract": m["instrumentid"],
                        "volume": num(m.get("volume")), "oi": num(m.get("openinterest")),
                        "prev_oi": num(m.get("preopeninterest")), "close": num(m.get("closeprice")),
                        "settle": num(m.get("settlementprice"), ), "source": "cffex_hqsj"})
    if not oi_rows:
        print(json.dumps({"status": "no_data", "date": a.date,
              "reason": "CFFEX 当日日行情尚未发布（rtj 一般 15:00 后生成，盘中为 404 页）"},
              ensure_ascii=False))
        return 2
    os.makedirs(a.out, exist_ok=True)
    p1 = os.path.join(a.out, "期指持仓_官方.csv")
    with io.open(p1, "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=list(oi_rows[0].keys()))
        w.writeheader()
        for r in oi_rows:
            w.writeheader() if False else w.writerow(r)
    # 期权链
    chain_dir = os.path.join(a.out, "期权链")
    os.makedirs(chain_dir, exist_ok=True)
    und = {p: index_close(c) for p, c in PROD_INDEX.items()}
    p2 = os.path.join(chain_dir, "cffex_options_%s.csv" % a.date.replace("-", ""))
    with io.open(p2, "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=["product", "type", "strike", "expiry", "close", "settle", "volume", "oi", "underlying"])
        w.writeheader()
        for r in opt:
            prod = r["instrumentid"][:2]
            cp = "call" if r["instrumentid"].split("-")[1] == "C" else "put"
            ed = (r.get("expiredate") or "").replace("-", "")
            if len(ed) == 8:
                exp = f"{ed[:4]}-{ed[4:6]}-{ed[6:8]}"
            else:
                mm = r["instrumentid"][2:6]
                exp = third_friday(2000 + int(mm[:2]), int(mm[2:4]))
            w.writerow({"product": prod, "type": cp, "strike": r["instrumentid"].split("-")[2],
                        "expiry": exp, "close": num(r.get("closeprice")), "settle": num(r.get("settlementprice")),
                        "volume": num(r.get("volume")), "oi": num(r.get("openinterest")),
                        "underlying": und.get(prod)})
    print(json.dumps({"status": "ok", "date": a.date, "futures": len(fut), "options": len(opt),
                      "oi_csv": p1, "chain_csv": p2, "underlying": und,
                      "main_if": [x for x in oi_rows if x["product"] == "IF"]}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
