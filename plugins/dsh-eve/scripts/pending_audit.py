#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""pending（候选集群）审计（v1.1）。

口径：
  - 盘中只出 candidate；盘后 16:00 按封板结构收敛；次日 09:10 前 confirmed/blocked。
  - TTL = 交易日历下一交易日（valid_next_trade_date），过期 candidate 即“被拖延的识别”。
  - 首日证据只允许 intraday_observable；post_hoc 不得早于 valid_from。
输出：控制台 + D:\\股票\\学习\\事件聚类_审计.json（周会/校准用）。

用法：python pending_audit.py [--json]
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime

BASE = r"D:\股票\学习"
ART = os.path.join(BASE, "事件归类_个股.json")
CLUSTER = os.path.join(BASE, "事件聚类_待确认.json")
OUT = os.path.join(BASE, "事件聚类_审计.json")


def load(p, default=None):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:      # noqa: BLE001
        return default if default is not None else {}


def _trade_cal():
    """共享交易日判定模块（同目录 trade_cal.py，只读）；不可用返回 None。"""
    try:
        _sd = os.path.dirname(os.path.abspath(__file__))
        if _sd not in sys.path:
            sys.path.insert(0, _sd)
        import trade_cal
        return trade_cal
    except Exception:      # noqa: BLE001
        return None


def main(argv=None):
    ap = argparse.ArgumentParser(description="pending 候选集群审计（v1.2，判据与 pending_converge 统一）")
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args(argv)
    today = datetime.now().strftime("%Y-%m-%d")
    art = load(ART, {})
    clusters = (load(CLUSTER, {}) or {}).get("clusters") or {}
    stocks = art.get("stocks") or {}
    by = {"candidate": 0, "confirmed": 0, "blocked": 0}
    for v in clusters.values():
        by[v.get("status") or "candidate"] = by.get(v.get("status") or "candidate", 0) + 1
    # 2026-12-21 签字单：判据统一 trade_cal.expired（vnext < today，TTL 当天只宽限）
    _tc = _trade_cal()
    cal_lag = False
    cal_gap = -1
    cal_src = "none"
    if _tc is not None:
        try:
            # 2026-12-21 修（rev 提示 2）：现读 sh000001.day —— 交易日.json 当天只在 09:xx 写一次，
            # 当日 bar 收盘后 15:05 才落盘，读缓存会让 today_in_calendar 恒 false。
            _days, cal_src = _tc.load_days_fresh(True)
        except Exception:      # noqa: BLE001
            _days, cal_src = _tc.load_days(), "json"
        try:
            cal_lag = _tc.calendar_lag(today, _days)
            cal_gap = _tc.biz_gap(_tc.last_day(_days), today)
        except Exception:      # noqa: BLE001
            cal_lag = False
    else:
        _days = []

    def _eff_ttl(v: dict) -> str:
        """有效 TTL：存的是周末/节假日 → 顺延后的交易日（与 pending_converge 一致）。"""
        t = (v or {}).get("valid_next_trade_date") or ""
        if _tc is None:
            return t
        try:
            return _tc.fix_ttl(t, _days, (v or {}).get("valid_from") or "")[0] or t
        except Exception:      # noqa: BLE001
            return t

    expired = [k for k, v in clusters.items()
               if v.get("status") == "candidate"
               and (_tc.expired(_eff_ttl(v), today)
                    if _tc is not None
                    else bool(v.get("valid_next_trade_date") or "")
                    and v["valid_next_trade_date"] < today)]
    bad_first = []
    for k, v in clusters.items():
        if v.get("status") != "confirmed":
            continue
        for e in v.get("evidence") or []:
            if e.get("kind") == "post_hoc" and (e.get("date") or "") <= (v.get("valid_from") or ""):
                bad_first.append(k)
                break
    no_intraday = [k for k, v in clusters.items()
                   if v.get("status") == "confirmed"
                   and not any(e.get("kind") == "intraday_observable" for e in (v.get("evidence") or []))]
    ev_kind = {"intraday_observable": 0, "pre_hoc": 0, "post_hoc": 0, "unavailable": 0}
    for s in stocks.values():
        for e in s.get("evidence") or []:
            ev_kind[e.get("kind") or "intraday_observable"] = ev_kind.get(e.get("kind") or "intraday_observable", 0) + 1
    cand_post = [k for k, v in clusters.items()
                 if v.get("status") == "candidate"
                 and any(e.get("kind") == "post_hoc" for e in (v.get("evidence") or []))]
    au_unavail = [k for k, v in clusters.items()
                  if not v.get("auction_strength")
                  and v.get("status") not in ("archived_insufficient", "dropped", "stale")]
    intra = load(os.path.join(BASE, "催化事件_盘中.json"), {})
    carriers = (load(os.path.join(BASE, "ind", "数据", "载体表.json"), {}) or {}).get("carriers") or {}
    carrier_days = {}
    for code, cv in carriers.items():
        ds = set()
        for role in (cv.get("roles") or []):
            for e in (role.get("evidence") or []):
                if e.get("date"):
                    ds.add(str(e["date"])[:10])
        if ds:
            carrier_days[str(code)] = ds
    streak_conf = []
    ndays_cnt = 0
    for e in (intra.get("events") or []):
        for c in (e.get("cores") or []):
            if c.get("ndays"):
                ndays_cnt += 1
            span = None
            m = __import__("re").search(r"(\d+)天", str(c.get("ndays") or ""))
            if m:
                span = int(m.group(1))
            st = c.get("streak")
            if span and isinstance(st, int) and st == 1 and span > 2:
                streak_conf.append({"event": e.get("title"), "code": c.get("code"),
                                    "ndays": c.get("ndays"), "streak": st,
                                    "source": "盘中.streak"})
            if span and str(c.get("code")) in carrier_days:
                win = sorted(d for d in carrier_days[str(c.get("code"))] if d >= str(c.get("first_date") or "2000-01-01"))
                if len(win) < span:
                    streak_conf.append({"event": e.get("title"), "code": c.get("code"),
                                        "ndays": c.get("ndays"), "carrier_days": win,
                                        "source": "ind.carrier_streak"})
    ndays_avail = ndays_cnt > 0 or bool(carrier_days)
    # v1.3（2026-12-21）：dropped 是「事件已摘除」的墓碑，不进收敛分母，
    # 否则每留一个墓碑就把收敛率稀释一次（T20261221-02 曾导致 2/4 而非 2/3）。
    _dead = by.get("dropped", 0)
    total = sum(by.values())
    live = total - _dead
    conv = (by["confirmed"] + by["blocked"]) / live if live else 0.0
    out = {
        "schema": "stock-event-clusters-audit/1.3",
        "generated": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "today": today,
        "clusters": live,
        "clusters_all_incl_tombstone": total,
        "tombstones": _dead,
        "by_status": by,
        "convergence": round(conv, 3),
        "decisions": [{"cluster": k, "event": (v or {}).get("event") or (v or {}).get("name"),
                       "decision": (v or {}).get("status"), "at": (v or {}).get("decided_at"),
                       "by": (v or {}).get("decided_by")}
                      for k, v in (clusters or {}).items()
                      if (v or {}).get("decided_at")],
        "expired_candidates": expired,
        # A2/A7（人类 2026-12-21 22:55 签发）：审计显式记 block 理由与生命周期两段
        "blocked_reasons": {k: (v or {}).get("blocked_reason")
                            for k, v in (clusters or {}).items()
                            if (v or {}).get("status") == "blocked"},
        "absorbed_elsewhere": [k for k, v in (clusters or {}).items()
                               if (v or {}).get("status") == "blocked"
                               and (v or {}).get("blocked_reason") == "absorbed_elsewhere"],
        "stale": [k for k, v in (clusters or {}).items() if (v or {}).get("status") == "stale"],
        "archived_insufficient": [k for k, v in (clusters or {}).items()
                                  if (v or {}).get("status") == "archived_insufficient"],
        "data_date": today.replace("-", ""),
        "calendar_lag": cal_lag,
        "calendar_src": cal_src,
        "calendar_gap_days": cal_gap,
        "confirmed_bad_first_evidence": bad_first,
        "confirmed_no_intraday": no_intraday,
        "stock_evidence_kind": ev_kind,
        "candidate_post_hoc": cand_post,
        "auction_unavailable": au_unavail,
        "streak_ndays_available": ndays_avail,
        "streak_ndays_count": ndays_cnt,
        "streak_ndays_conflicts": streak_conf if ndays_avail else [],
        "note": "收敛率在 <20 个集群样本前只记录不下结论；阈值校准用且仅用 after-20 的样本",
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    if args.json:
        print(json.dumps(out, ensure_ascii=False, indent=2))
    else:
        print(f"pending 集群 {live}（墓碑 {_dead} 不计）：candidate {by['candidate']} / confirmed {by['confirmed']}"
              f" / blocked {by['blocked']}；收敛率 {conv:.0%}")
        print(f"过期 candidate {len(expired)}；首日 post_hoc 违规 {len(bad_first)}；confirmed 无盘中证据 {len(no_intraday)}")
        if cal_lag:
            print("[WARN] 交易日日历未含今日：过期判定可能偏紧，需人工复核")
        if cal_gap >= 2:
            print(f"[WARN] 交易日日历落后 {cal_gap} 个工作日（来源 {cal_src}）：检查盘后下载/日历刷新，"
                  "否则收敛将一直无法关闭")
        print(f"主库证据分型：{ev_kind}；候选带 post_hoc {len(cand_post)}；auction 空值 {len(au_unavail)}；"
              f"streak/ndays {'不可用(SKIP, ndays 缺失)' if not ndays_avail else '冲突 ' + str(len(streak_conf))}")
        print(f"[OK] {OUT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
