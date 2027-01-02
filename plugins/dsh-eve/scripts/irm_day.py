# -*- coding: utf-8 -*-
"""S9-wire P1：eve 侧 沪深投资者互动问答日更独立源（试运行）。

每日 08:05 (preopen) / 15:20 (postclose) 对「窄池」抓 互动易(深市) 与 上证e互动(沪市) 问答，
写 D:\\股票\\学习\\irm_YYYYMMDD.json（schema eve-irm-day/1）。
引擎复用 tdx/qa_enum.py（沪深双路，qa-enum/1）；北交所无国民问答源 → missing(no_source_bj)。
只读 tdx 产物、不写 tdx/sync/；不动 事件归类_个股.json。

用法:
  python -X utf8 irm_day.py postclose            # 15:20 档：今日素材 + 今日问答
  python -X utf8 irm_day.py preopen              # 次日 08:05 档：补上一素材日（缺漏补抓）
  python -X utf8 irm_day.py backfill --date 20261223
  python -X utf8 irm_day.py postclose --dry-run
"""
import argparse
import json
import os
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime

BASE = r"D:\股票\学习"
TDX = os.path.join(BASE, "tdx")
sys.path.insert(0, TDX)
try:
    import qa_enum  # tdx/qa_enum.py · qa-enum/1（沪深双路统一 18 键）
except Exception as e:  # pragma: no cover
    print("[irm_day] ERR import qa_enum: %r" % (e,))
    qa_enum = None

SCHEMA = "eve-irm-day/1"
TEXT_MAX = 200
EV_PATH = os.path.join(BASE, "催化事件_盘中.json")
ZT_DIR = os.path.join(BASE, "tdx", "sync")
PICKS_DIR = os.path.join(BASE, "分钟数据")


# ------------------------------------------------------------------ 基础
def _load_json(p, default=None):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def _today():
    return datetime.now().strftime("%Y%m%d")


def _fmt(d8):
    d8 = str(d8)
    return "%s-%s-%s" % (d8[:4], d8[4:6], d8[6:8])


def _shift(d8, days):
    from datetime import timedelta
    dt = datetime.strptime(d8, "%Y%m%d") + timedelta(days=days)
    return dt.strftime("%Y%m%d")


def _tag(s):
    s = re.sub(r"<[^>]+>", "", str(s or ""))
    s = s.replace("&nbsp;", " ").replace("\u3000", " ").replace("\r", " ").replace("\n", " ")
    s = re.sub(r"\s+", " ", s).strip()
    return s[:TEXT_MAX]


def market_of(code):
    """6/9→sh；0/3→sz；920 与 4/8/2→bj（北交所无国民问答源）；其他 other。"""
    c = str(code).strip()
    if len(c) != 6 or not c.isdigit():
        return "other"
    if c.startswith("920"):
        return "bj"
    if c[0] in "69":
        return "sh"
    if c[0] in "03":
        return "sz"
    return "bj"


def _material_dates():
    """盘上素材(催化事件_盘中 / tdx/sync zt / picks)的日期集合。"""
    ds = set()
    ev = _load_json(EV_PATH, {}) or {}
    g = str(ev.get("generated") or ev.get("generated_at") or "")
    if len(g) >= 10:
        ds.add(g[:10].replace("-", ""))
    try:
        for fn in os.listdir(ZT_DIR):
            m = re.match(r"zt_(\d{8})\.json$", fn)
            if m:
                ds.add(m.group(1))
    except Exception:
        pass
    try:
        for fn in os.listdir(PICKS_DIR):
            m = re.match(r"picks_(\d{8})\.jsonl$", fn)
            if m:
                ds.add(m.group(1))
    except Exception:
        pass
    return ds


def latest_material_before(day):
    """08:05 盘前档：取最近一个 < day 的素材日。"""
    cand = sorted(d for d in _material_dates() if d < day)
    return cand[-1] if cand else ""


# ------------------------------------------------------------------ 窄池
def build_universe(date, max_codes):
    ev = _load_json(EV_PATH, {}) or {}
    g = str(ev.get("generated") or ev.get("generated_at") or "")
    ev_date = g[:10].replace("-", "")
    events = (ev.get("events") or []) if ev_date == date else []

    zt_codes, zt_src = [], "none"
    zt = _load_json(os.path.join(ZT_DIR, "zt_%s.json" % date), None)
    if isinstance(zt, dict) and isinstance(zt.get("items"), list):
        zt_codes = [str(x.get("code")) for x in zt["items"] if x.get("code")]
        zt_src = "tdx_zt"
    elif events:
        for e in events:
            for s in e.get("stocks") or []:
                if s.get("zt") and s.get("code"):
                    zt_codes.append(str(s.get("code")))
        zt_src = "events_zt"

    picks = []
    pf = os.path.join(PICKS_DIR, "picks_%s.jsonl" % date)
    if os.path.exists(pf):
        with open(pf, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    d = json.loads(line)
                except Exception:
                    continue
                c = d.get("c") or d.get("code")
                if c:
                    picks.append(str(c))

    ev_codes = []
    for e in sorted(events, key=lambda x: (-(int(x.get("zt") or 0)), int(x.get("n") or 0))):
        for s in e.get("stocks") or []:
            if s.get("code"):
                ev_codes.append(str(s.get("code")))

    order, seen = [], set()
    for c in zt_codes + picks + ev_codes:
        c = str(c).strip().zfill(6)
        if c in seen:
            continue
        seen.add(c)
        order.append(c)

    total = len(order)
    truncated = total > max_codes
    used = order[:max_codes]
    bm = {"sz": 0, "sh": 0, "bj": 0, "other": 0}
    for c in used:
        bm[market_of(c)] += 1
    uni = {
        "total": total, "used": len(used), "truncated": truncated, "cap": max_codes,
        "zt_src": zt_src,
        "from": {"events": len(ev_codes), "zt": len(zt_codes), "picks": len(picks)},
        "by_market": bm,
    }
    return uni, used


# ------------------------------------------------------------------ 抓取
def fetch_one(c, mk, sdate_sh, edate, sdate_sz):
    t0 = time.time()
    try:
        if mk == "sh":
            items = qa_enum.run("sh", [c], sdate_sh, edate, 6, 10, False)
        else:
            items = qa_enum.run("sz", [c], sdate_sz, edate, 1, 1000, False)
        it = items[0] if items else {"ok": False, "code": c, "error": "empty_result"}
    except Exception as e:  # 网络/解析异常 → 记 fail，不炸整批
        it = {"ok": False, "code": c, "market": mk, "error": "exc:%r" % (e,)}
    it["_mk"] = mk
    it["_elapsed"] = round(time.time() - t0, 2)
    return it


def _act_date(r):
    a = str(r.get("asked_at") or "")[:10].replace("-", "")
    b = str(r.get("answered_at") or "")[:10].replace("-", "")
    return {x for x in (a, b) if x}


def to_record(it, mk, target):
    rows = []
    for r in it.get("rows") or []:
        # 两市统一口径：只留「当日有活动」的问答（深市提问日=target 或 回复日=target；沪市服务端已按活动日过滤，再兜一层）
        if target not in _act_date(r):
            continue
        rows.append({
            "qa_id": str(r.get("qid") or ""),
            "question": _tag(r.get("question")),
            "answer": _tag(r.get("answer")),
            "answered": bool(r.get("answered")),
            "asked_at": r.get("asked_at"),
            "answered_at": r.get("answered_at"),
            "url": r.get("url"),
        })
    rec = {
        "market": mk,
        "name": it.get("name"),
        "org": (it.get("company_key") or {}).get("value"),
        "status": "ok" if it.get("ok") else "fail",
        "rows": rows,
    }
    if it.get("ok"):
        pg = it.get("page") or {}
        rec["fetch"] = {"total": pg.get("total"), "pages": pg.get("fetch_pages"),
                        "elapsed": it.get("_elapsed")}
    else:
        rec["error"] = str(it.get("error") or "")[:120]
    return rec


# ------------------------------------------------------------------ 合并
def _row_key(r):
    k = r.get("qa_id") or ""
    if k:
        return "q:" + k
    return "h:" + str(r.get("asked_at") or "") + "|" + str(r.get("question") or "")[:40]


def _better(new, old):
    a, b = (new.get("answer") or ""), (old.get("answer") or "")
    if len(a) != len(b):
        return len(a) > len(b)
    if bool(new.get("answered")) != bool(old.get("answered")):
        return bool(new.get("answered"))
    return str(new.get("answered_at") or "") > str(old.get("answered_at") or "")


def load_existing(date):
    p = os.path.join(BASE, "irm_%s.json" % date)
    d = _load_json(p, None)
    if isinstance(d, dict) and d.get("schema") == SCHEMA and d.get("date") == date:
        return d
    return None


def merge(old, date, run_meta, uni, got, new_missing):
    stocks = dict((old or {}).get("stocks") or {})
    runs = list((old or {}).get("runs") or [])
    missing = list((old or {}).get("missing") or [])

    for code, rec in got.items():
        cur = stocks.get(code)
        if cur is None:
            stocks[code] = rec
            continue
        if rec.get("status") == "fail" and cur.get("status") == "ok":
            continue  # 保留旧成功件
        merged = {_row_key(r): r for r in (cur.get("rows") or [])}
        for r in rec.get("rows") or []:
            k = _row_key(r)
            if k in merged and not _better(r, merged[k]):
                continue
            merged[k] = r
        rec2 = dict(cur)
        rec2.update(rec)
        rec2["rows"] = sorted(merged.values(), key=lambda x: (str(x.get("asked_at") or ""), _row_key(x)))
        rec2["status"] = "ok" if (rec.get("status") == "ok" or cur.get("status") == "ok") else "fail"
        if not rec2.get("name") and cur.get("name"):
            rec2["name"] = cur.get("name")
        if not rec2.get("org") and cur.get("org"):
            rec2["org"] = cur.get("org")
        stocks[code] = rec2

    have = set(stocks.keys())
    seen_m = {m.get("code") for m in missing if m.get("code")}
    for m in new_missing:
        if m.get("code") in have and stocks[m["code"]].get("status") == "ok":
            continue
        if m.get("code") in seen_m:
            continue
        missing.append(m)
        seen_m.add(m.get("code"))

    runs.append(run_meta)
    codes_ok = sum(1 for s in stocks.values() if s.get("status") == "ok")
    codes_empty = sum(1 for s in stocks.values() if s.get("status") == "ok" and not s.get("rows"))
    codes_fail = sum(1 for s in stocks.values() if s.get("status") == "fail")
    rows = sum(len(s.get("rows") or []) for s in stocks.values())
    answered = sum(1 for s in stocks.values() for r in (s.get("rows") or []) if r.get("answered"))
    payload = {
        "schema": SCHEMA,
        "date": date,
        "generated": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "sources": {"engine": "tdx/qa_enum.py", "schema_engine": getattr(qa_enum, "SCHEMA", ""),
                    "sz": "irm.cninfo.com.cn（深市互动易）",
                    "sh": "sns.sseinfo.com（上证e互动）",
                    "bj": "no_source"},
        "note": "eve 侧独立源（试运行）。tdx/sync/irm_YYYYMMDD.json 仍是主供；本件只做窄池兜底/互证。",
        "universe": uni,
        "counts": {"codes_ok": codes_ok, "codes_empty": codes_empty, "codes_fail": codes_fail,
                   "rows": rows, "answered": answered},
        "runs": runs,
        "stocks": stocks,
        "missing": missing,
    }
    return payload


# ------------------------------------------------------------------ 主流程
def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("phase", choices=["preopen", "postclose", "backfill"])
    ap.add_argument("--date", default="")
    ap.add_argument("--max-codes", type=int, default=500)
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args(argv)

    if qa_enum is None:
        return 2
    today = _today()
    if a.phase == "backfill":
        if not a.date:
            print("[irm_day] ERR backfill 需 --date YYYYMMDD")
            return 2
        target = a.date
    elif a.phase == "postclose":
        target = a.date or today
    else:  # preopen：补上一素材日
        target = a.date or latest_material_before(today)
        if not target:
            print("[irm_day] preopen: 无 < %s 的素材日，跳过" % today)
            return 0

    uni, codes = build_universe(target, a.max_codes)
    if not codes:
        print("[irm_day] %s %s: 窄池为空（无当日素材），跳过" % (a.phase, target))
        return 0

    sdate = edate = _fmt(target)
    sdate_sz = _fmt(_shift(target, -10))
    print("[irm_day] %s target=%s window sh=%s..%s sz=%s..%s  universe=%s used=%d %s" % (
        a.phase, target, sdate, edate, sdate_sz, edate, json.dumps(uni, ensure_ascii=False), uni["used"],
        "DRY-RUN" if a.dry_run else ""))

    t0 = time.time()
    got, missing = {}, []
    tasks = []
    with ThreadPoolExecutor(max_workers=max(1, a.workers)) as ex:
        for c in codes:
            mk = market_of(c)
            if mk == "sz" or mk == "sh":
                tasks.append(ex.submit(fetch_one, c, mk, sdate, edate, sdate_sz))
            elif mk == "bj":
                missing.append({"code": c, "reason": "no_source_bj"})
            else:
                missing.append({"code": c, "reason": "bad_code"})
        for fut in as_completed(tasks):
            try:
                it = fut.result()
            except Exception as e:  # pragma: no cover
                print("[irm_day] worker exc %r" % (e,))
                continue
            mk = it.get("_mk") or ""
            rec = to_record(it, mk, target)
            good = (rec["status"] == "ok")
            if good:
                got[str(it.get("code"))] = rec
            else:
                # 失败码：不放进 stocks？——放 missing，同时若 stocks 旧档有旧成功保留
                got[str(it.get("code"))] = rec
                missing.append({"code": str(it.get("code")), "reason": rec.get("error") or "fetch_fail"})

    elapsed = round(time.time() - t0, 1)
    old = load_existing(target)
    run_meta = {"phase": a.phase, "at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                "window": [sdate, edate], "target": target, "workers": a.workers,
                "elapsed": elapsed}
    payload = merge(old, target, run_meta, uni, got, missing)
    rows_now = sum(len(r.get("rows") or []) for r in got.values())
    run_meta["rows_this_run"] = rows_now
    run_meta["codes_this_run"] = len(got)
    payload["runs"][-1] = run_meta

    cnt = payload["counts"]
    print("[irm_day] done %s target=%s elapsed=%ss codes_ok=%d empty=%d fail=%d rows=%d answered=%d missing=%d" % (
        a.phase, target, elapsed, cnt["codes_ok"], cnt["codes_empty"], cnt["codes_fail"],
        cnt["rows"], cnt["answered"], len(payload["missing"])))

    out = os.path.join(BASE, "irm_%s.json" % target)
    if a.dry_run:
        print("[irm_day] DRY-RUN 未写盘")
        return 0

    if not got and not (old and old.get("stocks")):
        print("[irm_day] ERR 全部失败，不写文件")
        return 1
    tmp = out + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=1)
    os.replace(tmp, out)
    print("[irm_day] 写 %s (%d bytes)" % (out, os.path.getsize(out)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
