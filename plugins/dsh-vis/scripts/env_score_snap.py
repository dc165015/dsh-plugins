#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""vis 环境分快照 + 「较昨日同刻」对比（2026-12-23 用户定：快照留 5 天、置顶条加箭头）

每拍（盘中环境.json 的 generated 变了）落一行：
    D:\\股票\\学习\\vis\\环境分快照\\环境分快照_YYYYMMDD.jsonl
    一行一拍：ts/generated/date/minute/state/zt/dt/up_ratio/amount/amount_ratio/
    prev_zt/cont/height/ma20_ratio/index{sh,sz,cyb}/auto_score/auto_den/auto[]
同时写对比产物：
    D:\\股票\\学习\\vis\\环境分快照\\对比_最新.json
    {date,generated,minute,base_date,base_minute,base_ts,base_source,values{...}}

保留：本目录只留最新 KEEP_DAYS=5 个日文件（用户定「保留 5 天历史」），更早的 os.remove。
      只删 环境分快照_*.jsonl；分钟数据\\环境时点_*.jsonl 是另一份规格（长期保留、禁止 prune），
      本模块只读它，不碰。

「昨日同一时间」口径：
    - 基准日 = 今天之前最近一个有数据的交易日；
    - 基准时刻 = 当前交易分钟向下取到 15 分钟网格（13:35 -> 150=13:30；<15 无基准、不出箭头）；
    - 昨日快照若恰有同一分钟的行就用它（明天起就是精确同刻）；否则用 环境时点 网格行，
      再补 prev_zt（环境读数_历史.csv 基准日行的 prev_zt）与 index pct（lc1 分钟线算基准日网格钟点）。
命令：
    python env_score_snap.py capture [--data D:\\股票\\学习]
    python env_score_snap.py stat
"""
from __future__ import annotations

import argparse
import csv
import glob
import json
import os
import struct
import sys
from datetime import datetime

BASE = r"D:\股票\学习"
KEEP_DAYS = 5
GRID = list(range(15, 241, 15))
METRICS = ("zt", "dt", "up_ratio", "amount", "amount_ratio", "prev_zt", "cont", "height", "ma20_ratio")
INDEX_LINES = (("sh", "sh", "sh000001"), ("sz", "sz", "sz399001"), ("cyb", "sz", "sz399006"))


# ---------------------------------------------------------------- 路径
def paths(base=None):
    b = base or BASE
    vis = os.path.join(b, "vis")
    snap = os.path.join(vis, "环境分快照")
    return {
        "base": b,
        "env": os.path.join(b, "盘中环境.json"),
        "timepoint_dir": os.path.join(b, "分钟数据"),
        "daily_csv": os.path.join(b, "环境读数_历史.csv"),
        "snap_dir": snap,
        "cmp": os.path.join(snap, "对比_最新.json"),
        "tdx": r"D:\通达信\通达信AI测试版v7.82_20261127",
    }


# ---------------------------------------------------------------- 时间口径（同 环境时点.py）
def minute_of(dt):
    """钟表 -> 当日第几分钟（1 = 09:31；120 = 11:30；121 = 13:01；240 = 15:00）；非交易时段 None"""
    hm = dt.hour * 60 + dt.minute
    if 9 * 60 + 31 <= hm <= 11 * 60 + 30:
        return hm - (9 * 60 + 30)
    if 13 * 60 + 1 <= hm <= 15 * 60:
        return 120 + (hm - 13 * 60)
    return None


def clock_of(minute):
    mm = (9 * 60 + 30 + minute) if minute <= 120 else (13 * 60 + (minute - 120))
    return "%02d:%02d" % (mm // 60, mm % 60)


def parse_local(s):
    if not isinstance(s, str):
        return None
    try:
        return datetime.strptime(s.strip()[:19].replace("T", " "), "%Y-%m-%d %H:%M:%S")
    except ValueError:
        try:
            return datetime.strptime(s.strip()[:16].replace("T", " "), "%Y-%m-%d %H:%M")
        except ValueError:
            return None


def _num(v):
    if v is None or v == "":
        return None
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return x


# ---------------------------------------------------------------- 造行 / 读写
def row_from_env(doc, now=None):
    gen = str(doc.get("generated") or "")
    gdt = parse_local(gen) or now or datetime.now()
    m = doc.get("metrics") or {}
    sw = m.get("same_window") or {}
    amr = _num(m.get("amount_ratio"))
    if amr is None:
        amr = _num(sw.get("r20"))
        if amr is None:
            amr = _num(sw.get("ratio"))
    ixr = m.get("index") if isinstance(m.get("index"), dict) else {}
    index = {}
    for k in ("sh", "sz", "cyb"):
        r = ixr.get(k)
        index[k] = _num(r.get("pct")) if isinstance(r, dict) else None
    auto = []
    for x in doc.get("auto") or []:
        if isinstance(x, dict):
            auto.append({"name": str(x.get("name") or ""), "score": _num(x.get("score"))})
    return {
        "ts": gen or gdt.strftime("%Y-%m-%d %H:%M:%S"),
        "generated": gen or None,
        "date": str(doc.get("date") or gdt.strftime("%Y%m%d")),
        "minute": minute_of(gdt),
        "state": doc.get("state") or None,
        "state_base": doc.get("state_base") or None,
        "state_note": doc.get("state_note") or None,
        "zt": _num(m.get("zt")),
        "dt": _num(m.get("dt")),
        "up_ratio": _num(m.get("up_ratio")),
        "amount": _num(m.get("amount")),
        "amount_ratio": amr,
        "prev_zt": _num(m.get("prev_zt")),
        "cont": _num(m.get("cont")),
        "height": _num(m.get("height")),
        "ma20_ratio": _num(m.get("ma20_ratio")),
        "index": index,
        "auto_score": _num(doc.get("auto_score")),
        "auto_den": _num(doc.get("auto_den")),
        "auto": auto,
    }


def snap_file(snap_dir, day):
    return os.path.join(snap_dir, "环境分快照_%s.jsonl" % day)


def load_jsonl(fp):
    out = []
    try:
        with open(fp, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    r = json.loads(line)
                except ValueError:
                    continue
                if isinstance(r, dict):
                    out.append(r)
    except OSError:
        pass
    return out


def _all_days(directory, prefix, suffix=".jsonl"):
    out = []
    for fp in glob.glob(os.path.join(directory, prefix + "_*" + suffix)):
        nm = os.path.basename(fp)
        d = nm[len(prefix) + 1: -len(suffix)]
        if len(d) == 8 and d.isdigit():
            out.append(int(d))
    return sorted(out)


def prune(snap_dir=None, keep=KEEP_DAYS):
    """只留最新 keep 个日文件；返回被删的文件名列表"""
    snap_dir = snap_dir or paths()["snap_dir"]
    days = _all_days(snap_dir, "环境分快照", ".jsonl")
    removed = []
    for d in days[:-keep] if len(days) > keep else []:
        fp = snap_file(snap_dir, "%08d" % d)
        try:
            os.remove(fp)
            removed.append(os.path.basename(fp))
        except OSError:
            pass
    return removed


def write_json_atomic(fp, obj):
    tmp = fp + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(json.dumps(obj, ensure_ascii=False, separators=(",", ":")))
    os.replace(tmp, fp)


# ---------------------------------------------------------------- 对比（昨日同刻）
def _lc1_days(tdx):
    """{(key): {day: {t: close}}}；文件缺 → 该 key 无"""
    out = {}
    for key, sub, code in INDEX_LINES:
        fp = os.path.join(tdx, "vipdoc", sub, "minline", code + ".lc1")
        per = {}
        try:
            with open(fp, "rb") as f:
                raw = f.read()
        except OSError:
            out[key] = None
            continue
        for i in range(len(raw) // 32):
            dl, t, _o, _h, _l, c, _amo, _v, _r = struct.unpack("<HHfffffII", raw[i * 32:(i + 1) * 32])
            y = 2004 + (dl >> 11)
            m = (dl % 2048) // 100
            d = (dl % 2048) % 100
            day = y * 10000 + m * 100 + d
            per.setdefault(day, {})[t] = c
        out[key] = per
    return out


def idx_pct_at(lc, day, hhmm):
    """基准日 day 的 hhmm（HH*60+MM）或之前最近一分钟 close ÷ 前收 − 1（%）"""
    res = {}
    for key, _sub, _code in INDEX_LINES:
        per = lc.get(key)
        if not per or day not in per:
            res[key] = None
            continue
        earlier = [d for d in per if d < day]
        if not earlier:
            res[key] = None
            continue
        prevday = max(earlier)
        prev_close = per[prevday][max(per[prevday])]
        ts = [t for t in per[day] if t <= hhmm]
        if not ts or not prev_close:
            res[key] = None
            continue
        c = per[day][max(ts)]
        res[key] = round((c / prev_close - 1.0) * 100.0, 2)
    return res


def _daily_prev_zt(csv_path, day):
    try:
        with open(csv_path, encoding="utf-8-sig", newline="") as f:
            for r in csv.DictReader(f):
                if str(r.get("date") or "").strip() == str(day):
                    return _num(r.get("prev_zt"))
    except OSError:
        pass
    return None


def compare(row, base=None, snap_dir=None):
    """造对比产物（dict）；找不到基准日时 values=None"""
    p = paths(base)
    snap_dir = snap_dir or p["snap_dir"]
    today = int(row["date"])
    minute = row.get("minute")
    out = {"date": row["date"], "generated": row.get("generated"), "minute": minute,
           "base_date": None, "base_minute": None, "base_ts": None,
           "base_source": None, "values": None}
    if not minute or minute < 15:
        return out

    days_snap = _all_days(snap_dir, "环境分快照", ".jsonl")
    days_tp = _all_days(p["timepoint_dir"], "环境时点", ".jsonl")
    cand = [d for d in (set(days_snap) | set(days_tp)) if d < today]
    if not cand:
        return out
    base_day = max(cand)

    # 1) 昨日快照同一分钟（精确同刻）
    hit = None
    for r in load_jsonl(snap_file(snap_dir, "%08d" % base_day)):
        if r.get("minute") == minute:
            hit = r
            break
    if hit and any(hit.get(k) is not None for k in METRICS):
        vals = {k: hit.get(k) for k in METRICS}
        return _finish_compare(out, base_day, minute, "%s %s" % (_dash(base_day), clock_of(minute)),
                               "snapshot", vals, hit, p)

    # 2) 环境时点 15 分钟网格行
    g = (minute // 15) * 15
    if g < 15:
        return out
    tp = None
    for r in load_jsonl(os.path.join(p["timepoint_dir"], "环境时点_%08d.jsonl" % base_day)):
        if r.get("minute") == g:
            tp = r
            break
    if tp is None:
        return out
    vals = {
        "zt": _num(tp.get("zt")), "dt": _num(tp.get("dt")), "up_ratio": _num(tp.get("up_ratio")),
        "amount": _num(tp.get("amount")), "amount_ratio": _num(tp.get("r20")),
        "cont": _num(tp.get("cont")), "height": _num(tp.get("height")),
        "ma20_ratio": _num(tp.get("ma20_ratio")),
    }
    vals["prev_zt"] = _daily_prev_zt(p["daily_csv"], base_day)
    hhmm = int(clock_of(g)[:2]) * 60 + int(clock_of(g)[3:])
    lc = _lc1_days(p["tdx"])
    vals["index"] = idx_pct_at(lc, base_day, hhmm)
    return _finish_compare(out, base_day, g, "%s %s:00" % (_dash(base_day), clock_of(g)),
                           "时点+csv+lc1", vals, None, p)


def _dash(day):
    s = "%08d" % day
    return "%s-%s-%s" % (s[:4], s[4:6], s[6:8])


def _finish_compare(out, base_day, base_minute, base_ts, source, vals, snap_row, p):
    if snap_row is not None:
        vals = dict(vals)
        vals["index"] = snap_row.get("index") or {}
    out.update({"base_date": "%08d" % base_day, "base_minute": base_minute, "base_ts": base_ts,
                "base_source": source, "values": vals})
    return out


# ---------------------------------------------------------------- 入口
def capture(doc=None, now=None, base=None):
    p = paths(base)
    now = now or datetime.now()
    if doc is None:
        try:
            with open(p["env"], encoding="utf-8") as f:
                doc = json.loads(f.read().replace("\ufeff", ""))
        except (OSError, ValueError) as e:
            return {"ok": False, "skipped": "盘中环境读取失败：%s" % type(e).__name__}
    if not isinstance(doc, dict):
        return {"ok": False, "skipped": "盘中环境不是对象"}
    if str(doc.get("date") or "") != now.strftime("%Y%m%d"):
        return {"ok": False, "skipped": "盘中环境不是今天（%s）" % doc.get("date")}

    row = row_from_env(doc, now)
    snap_dir = p["snap_dir"]
    os.makedirs(snap_dir, exist_ok=True)
    fp = snap_file(snap_dir, row["date"])
    existing = load_jsonl(fp)
    gen = row.get("generated")
    seen = any(r.get("generated") == gen and gen for r in existing)
    written = False
    if not seen:
        with open(fp, "a", encoding="utf-8") as f:
            f.write(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n")
        written = True
        existing.append(row)

    removed = prune(snap_dir)
    cmp = compare(row, base, snap_dir)
    write_json_atomic(p["cmp"], cmp)
    return {"ok": True, "written": written, "rows": len(existing), "file": os.path.basename(fp),
            "removed": removed, "base_date": cmp.get("base_date"), "base_ts": cmp.get("base_ts")}


def stat(base=None):
    p = paths(base)
    days = _all_days(p["snap_dir"], "环境分快照", ".jsonl")
    return {"ok": True, "dir": p["snap_dir"], "days": days,
            "rows": {("%08d" % d): len(load_jsonl(snap_file(p["snap_dir"], "%08d" % d))) for d in days}}


def main(argv=None):
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    ap = argparse.ArgumentParser(description="vis 环境分快照 + 较昨日同刻对比")
    ap.add_argument("cmd", nargs="?", default="capture", choices=["capture", "stat"])
    ap.add_argument("--data", default=BASE)
    args = ap.parse_args(argv)
    if args.cmd == "stat":
        print(json.dumps(stat(args.data), ensure_ascii=False))
        return 0
    res = capture(base=args.data)
    print(json.dumps(res, ensure_ascii=False))
    return 0 if res.get("ok") or res.get("skipped") else 1


if __name__ == "__main__":
    sys.exit(main())
