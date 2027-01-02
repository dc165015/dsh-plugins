# -*- coding: utf-8 -*-
"""vis · 宏观数据发布日历（S4；人类 2026-12-24 批：宏观数据发布日历归 vis 产出）

产出：<data>/财经日历_YYYYMMDD.json   （YYYYMMDD = 窗口起始日）
  schema  vis.econ_calendar/1
顶层：date / generated / window{start,end,days} / sources / counts / items / note
每条 item 必带三字段： date（日期）/ event（事件）/ impact（影响：高|中|低|未评）
  另带： time / importance / effect / prev / forecast / actual / status / country / period / src / title（=event，兼容旧读者）/ kind="data"

源：
  1) 东财财经日历 RPT_CPH_FECALENDAR（STD_TYPE_CODE=2 经济数据），窗口 [date, date+days-1]
  2) 金十日历 金十日历_YYYYMMDD.json（若存在；macro 行带星星/前值/预测/公布/影响）
     与东财条目按标题归一化配对，补上星星与三值；未配对的金十宏观行也列入（src=jin10cal）

影响（impact）口径：
  · 金十星星有 → ≥4★ 高 / 2-3★ 中 / 1★ 低（effect 原样保留为「影响方向」）
  · 无星 → 关键词定级：CPI/PPI/非农/GDP/社融/信贷/PMI/利率决议/LPR/MLF/工业增加值/
    社会消费品零售/失业率/贸易帐 → 高；库存/价格/开工/销量/其他 → 中；其余 → 未评
用法：
  python econ_calendar.py                     # 今天起 5 天
  python econ_calendar.py --date 20261224 --days 5
  python econ_calendar.py --quiet             # 只落盘（盘前补齐用）
  python econ_calendar.py --data D:\\股票\\学习 --out <path>
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.parse
import urllib.request
from datetime import date as _date, datetime, timedelta

DEFAULT_DATA = r"D:\股票\学习"
SCHEMA = "vis.econ_calendar/1"
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/120.0 Safari/537.36"}
EM_COLUMNS = "START_DATE,END_DATE,FE_CODE,FE_NAME,FE_TYPE,CONTENT,STD_TYPE_CODE,SPONSOR_NAME,CITY"

HIGH_KW = ("CPI", "PPI", "非农", "GDP", "社融", "信贷", "PMI", "利率决议", "LPR", "MLF",
           "工业增加值", "社会消费品零售", "零售销售", "失业率", "贸易帐", "外汇储备",
           "新增贷款", "M2", "M1", "核心通胀", "就业", "美联储", "央行利率",
           "贸易差额", "汇率")
MID_KW = ("库存", "价格", "开工", "销量", "信心指数", "申请失业金", "初请", "产能", "利润",
          "产量", "出口", "进口", "关税", "预算", "财政", "引申需求", "M3")


def _utf8():
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:  # noqa: BLE001
        pass


def _norm(s):
    return re.sub(r"[\s:：()（）（）,，、\-—]", "", str(s or "")).upper()


def _impact_by_kw(event):
    t = str(event or "")
    if any(k.upper() in t.upper() for k in HIGH_KW):
        return "高", "high", "kw_high"
    if any(k.upper() in t.upper() for k in MID_KW):
        return "中", "med", "kw_mid"
    return "未评", "", "kw_unrated"


def _impact_by_stars(stars):
    try:
        st = int(stars or 0)
    except Exception:  # noqa: BLE001
        st = 0
    if st >= 4:
        return "高", "high", st
    if st >= 2:
        return "中", "med", st
    if st == 1:
        return "低", "low", st
    return None


def fetch_em(start_iso, end_iso):
    """东财财经日历窗口 → 原始行列表（只留 STD_TYPE_CODE=2 经济数据）。"""
    rows = []
    page = 1
    while page <= 10:
        p = {"reportName": "RPT_CPH_FECALENDAR", "pageNumber": str(page), "pageSize": "200",
             "sortColumns": "START_DATE", "sortTypes": "1", "source": "WEB", "client": "WEB",
             "columns": EM_COLUMNS,
             "filter": "(END_DATE>='%s')(START_DATE<'%s')" % (start_iso, end_iso)}
        url = "https://datacenter-web.eastmoney.com/api/data/v1/get?" + urllib.parse.urlencode(p)
        hdr = dict(UA); hdr["Referer"] = "https://data.eastmoney.com/cjrl/"
        try:
            d = json.loads(urllib.request.urlopen(urllib.request.Request(url, headers=hdr),
                                                  timeout=20).read().decode("utf-8"))
        except Exception:  # noqa: BLE001
            break
        if not d.get("success"):
            break
        data = (d.get("result") or {}).get("data") or []
        if not data:
            break
        for it in data:
            if str(it.get("STD_TYPE_CODE") or "") != "2":
                continue
            name = str(it.get("FE_NAME") or "").strip()
            s = str(it.get("START_DATE") or "")
            if not name or len(s) < 10:
                continue
            tm = s[11:16] if len(s) >= 16 and s[11:16] != "00:00" else ""
            rows.append({"date": s[:10], "time": tm, "event": name,
                         "country": str(it.get("CITY") or "").strip(),
                         "period": _period_of(name), "src": "em",
                         "note": str(it.get("CONTENT") or "")[:120],
                         "end_date": str(it.get("END_DATE") or "")[:10]})
        if len(data) < 200:
            break
        page += 1
    return rows


def _period_of(name):
    m = re.search(r"报告期[:：]([^()（）]+)", str(name or ""))
    return m.group(1).strip() if m else ""


def _slots(start_iso, end_iso):
    """窗口内的交易日列表（YYYY-MM-DD）。交易日.py 不可用则退日历日。"""
    a = _date.fromisoformat(start_iso); b = _date.fromisoformat(end_iso)
    out = []
    try:
        import sys as _sys
        _sys.path.insert(0, DEFAULT_DATA)
        import 交易日 as _cal
        out = ["%s-%s-%s" % (x[:4], x[4:6], x[6:8]) for x in _cal.trading_days(start_iso.replace("-", ""), end_iso.replace("-", ""))]
    except Exception:
        pass
    if not out:
        d = a
        while d <= b:
            out.append(d.isoformat()); d += timedelta(days=1)
    return out


def read_jin10cal(data_dir, day_iso):
    fn = os.path.join(data_dir, "金十日历_" + day_iso.replace("-", "") + ".json")
    if not os.path.exists(fn):
        return []
    try:
        with open(fn, encoding="utf-8") as f:
            d = json.load(f) or {}
    except Exception:  # noqa: BLE001
        return []
    out = []
    for m in (d.get("macro") or []):
        out.append({"date": day_iso, "time": str(m.get("time") or ""),
                    "event": str(m.get("title") or "").strip(),
                    "stars": m.get("stars"), "prev": m.get("prev") or "",
                    "forecast": m.get("forecast") or "", "actual": m.get("actual") or "",
                    "effect": m.get("effect") or "", "src": "jin10cal"})
    return out


def _window_end(start_iso, days):
    """窗口终点：T+days 交易日（eve 口径 12-24：window 覆盖 T+1..T+5 交易日）。
    交易日.py 不可用/未覆盖时回退日历日并标注。"""
    ymd = start_iso.replace("-", "")
    try:
        import sys as _sys
        _sys.path.insert(0, DEFAULT_DATA)
        import 交易日 as _cal
        e = _cal.next_trading_day(ymd, days)
        if e:
            return "%s-%s-%s" % (e[:4], e[4:6], e[6:8]), "trading_days"
    except Exception:
        pass
    return (_date.fromisoformat(start_iso) + timedelta(days=days - 1)).isoformat(), "calendar_days"


def build_rows(data_dir, start_iso, end_iso):
    em = fetch_em(start_iso, (_date.fromisoformat(end_iso) + timedelta(days=1)).isoformat())
    j10 = []
    d = _date.fromisoformat(start_iso)
    e = _date.fromisoformat(end_iso)
    while d <= e:
        j10 += read_jin10cal(data_dir, d.isoformat())
        d += timedelta(days=1)
    by = {}
    for r in em:
        k = _norm(r["event"])
        cur = by.get(k)
        if cur is None:
            by[k] = dict(r)
    for r in j10:
        k = _norm(r["event"])
        cur = by.get(k)
        if cur is not None:
            if r.get("stars") is not None:
                cur["stars"] = r.get("stars")
            for f in ("prev", "forecast", "actual", "effect"):
                if r.get(f):
                    cur[f] = r[f]
            if not cur.get("time") and r.get("time"):
                cur["time"] = r["time"]
        else:
            by[k] = {"date": r["date"], "time": r.get("time", ""), "event": r["event"],
                     "src": "jin10cal", "stars": r.get("stars"),
                     "prev": r.get("prev") or "", "forecast": r.get("forecast") or "",
                     "actual": r.get("actual") or "", "effect": r.get("effect") or "",
                     "country": "", "period": _period_of(r["event"]), "note": ""}
    items = []
    for r in by.values():
        hit = _impact_by_stars(r.get("stars"))
        if hit:
            impact, imp_en, basis = hit
        else:
            impact, imp_en, basis = _impact_by_kw(r.get("event"))
        it = {"date": r.get("date"), "time": r.get("time") or "",
              "event": r["event"], "title": r["event"],
              "impact": impact, "importance": imp_en, "impact_basis": basis,
              "kind": "data", "src": r.get("src") or "em",
              "country": r.get("country") or "", "period": r.get("period") or "",
              "prev": r.get("prev") or "", "forecast": r.get("forecast") or "",
              "actual": r.get("actual") or "", "effect": r.get("effect") or "",
              "note": r.get("note") or ""}
        items.append(it)
    items.sort(key=lambda x: (x["date"], x["time"] or "00:00", x["event"]))
    return items, {"em": len(em), "jin10cal": len(j10)}


def main(argv=None):
    _utf8()
    ap = argparse.ArgumentParser(description="vis 宏观数据发布日历（S4）")
    ap.add_argument("--data", default=DEFAULT_DATA)
    ap.add_argument("--date", default=None, help="窗口起始日 YYYYMMDD 或 YYYY-MM-DD（缺省今天）")
    ap.add_argument("--days", type=int, default=5, help="T+N 交易日（eve S4 口径）")
    ap.add_argument("--out", default=None, help="缺省 <data>/财经日历_YYYYMMDD.json")
    ap.add_argument("--quiet", action="store_true")
    a = ap.parse_args(argv)
    ds = (a.date or datetime.now().strftime("%Y-%m-%d")).replace("-", "")
    start_iso = "%s-%s-%s" % (ds[:4], ds[4:6], ds[6:8])
    end_iso, wbasis = _window_end(start_iso, a.days)
    items, got = build_rows(a.data, start_iso, end_iso)
    cnt = {"total": len(items), "高": 0, "中": 0, "低": 0, "未评": 0}
    for it in items:
        cnt[it["impact"]] = cnt.get(it["impact"], 0) + 1
    doc = {"schema": SCHEMA, "date": start_iso,
           "generated": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
           "window": {"start": start_iso, "end": end_iso, "days": a.days, "basis": wbasis,
                       "slots": _slots(start_iso, end_iso)},
           "sources": got, "counts": cnt, "items": items,
           "note": "宏观数据发布日历（vis 产出；S4）。每条 items 带 date/event/impact；"
                   "impact=高|中|低|未评（金十星星优先，无星按指标关键词）；effect 为源给的方向文本；"
                   "与 eve 未来催化.json 分工：本件只放宏观数据发布，不放事件类催化。"}
    out = a.out or os.path.join(a.data, "财经日历_%s.json" % ds)
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    tmp = out + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1)
    os.replace(tmp, out)
    if not a.quiet:
        print("== 宏观数据发布日历 %s .. %s ==" % (start_iso, end_iso))
        print("  源：%s  条数：%s" % (got, cnt))
        for it in items[:30]:
            print("  %s %s [%s] %s" % (it["date"][5:], it["time"] or "全天", it["impact"], it["event"][:60]))
        print("  -> %s" % out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
