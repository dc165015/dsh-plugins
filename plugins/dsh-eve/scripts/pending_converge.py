#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""pending 次日收敛执行器（v1.3，2026-12-21 · 签字单_集群收敛_2026-12-21 + 派单 D-C 集群成员继承）。

规则：
  - candidate 的 valid_next_trade_date = 首个可验证交易日；到该日 09:10 仍未补齐证据 → 超时。
  - **判据两侧同一式**：`vnext < today`（trade_cal.expired）。TTL 当天不判、只进 due_grace_today。
    禁用「上一交易日」字面写法（12-21 的上一交易日=12-18，`12-19 <= 12-18` 为假会漏判）。
  - **TTL 顺延**：vnext 不在 交易日.json（周末/节假日）或为空 → 顺延到其后的首个交易日，
    记 `ttl_fixed`（写侧同时回写候选并追加 `ttl_fixed` 留痕；v1.2 旧键 `tl_fixed` 读时兼容）。
  - **日历闸**：today 不在 交易日.json（日历滞后）→ 只 warn、不写盘（宁可晚判，不早判）。
  - 超时默认只列出，交 eve 人工判定；`--close-expired` 才自动写 blocked，理由写进 note，
    并写 `blocked_reason`：note 命中 `pending(...)` → `upstream_no_reply`，否则 `event_absent`。
  - **只读/写分离**：09:10 不带 `--close-expired`（只打印）；16:05 带 `--close-expired` 才落盘。
  - **成员继承（v1.3，方案 C）**：cluster_scope 缺省=inherited，members 自动取父事件
    （集群 event 字段）在 事件归类_个股.json 里的**当日 active** 成员（剔除 candidate/blocked）；
    picked 集群保持原 members 且必须写 picked_reason。dropped 墓碑不动。
  - **gap 语义改为「继承缺失诊断」**：inherited 集群成员=事件 active 子集，gap 结构性为 0；
    只有 picked 集群的成员与事件成员背离（extra/missing 或量级差）才出行，并标 diagnostic_only=true。
用法：python pending_converge.py [--close-expired] [--json] [--dry-run] [--cluster P] [--art P] [--days P]
      （09:10 只读巡检用 --brief：一行 BRIEF 键值行 + 有 due 时带明细，见 render_brief）
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
from datetime import datetime

import trade_cal
import cluster_inherit

BASE = r"D:\股票\学习"
CLUSTER = os.path.join(BASE, "事件聚类_待确认.json")
ART = os.path.join(BASE, "事件归类_个股.json")
DAYS = os.path.join(BASE, "交易日.json")

CONVERGE_NOTE = "｜次日 09:10 前未补齐首证/次日表现（自动超时）"
GAP_MIN = 10            # 未用：gap_rows 已收窄为只报 extra（2026-12-28 A 方案）
RATIO_MIN = 3.0         # 未用：同上
SCHEMA = "stock-event-clusters-converge/1.4"
STALE_TRADES = 3          # A7：candidate 到期 → stale，再 3 个交易日 → archived_insufficient
ABSORB_RATIO = 0.5        # A7：被其他 active 事件吸收 ≥50%
ABSORB_MIN = 2            # A7：且 ≥2 只


def load(p, default=None):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:      # noqa: BLE001
        return default if default is not None else {}


def dump(p, obj):
    with open(p, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)


def brief_signature(due_pairs, grace_pairs, gap_warn, cal_gap):
    """只读巡检签名：只覆盖「可行动项」+ gap 事件集，不含 today/members_sync/ttl_fixed（避免每日漂移）。"""
    payload = {
        "due": sorted([[str(a), str(b)] for a, b in due_pairs]),
        "grace": sorted([[str(a), str(b)] for a, b in grace_pairs]),
        "gap_events": sorted({str((g or {}).get("event") or "") for g in (gap_warn or [])}),
        "gap_rows": len(gap_warn or []),
        "cal_gap": int(cal_gap),
    }
    raw = json.dumps(payload, ensure_ascii=False, sort_keys=True).encode("utf-8")
    return hashlib.sha1(raw).hexdigest()[:8]


def render_brief(today, due, grace, gap_warn, ttl_eff, cls, ttl_fixed, members_sync,
                 cal_gap, cal_src, cal_last, weekday=None):
    """09:10 只读巡检的一行式报告（纯函数，不落盘）。返回要 print 的行列表。"""
    if weekday is None:
        weekday = datetime.now().weekday()
    if weekday >= 5:
        return ["SKIP weekend"]
    sig = brief_signature([(cid, ttl_eff.get(cid) or "") for cid in due],
                          [(cid, ttl_eff.get(cid) or "") for cid in grace],
                          gap_warn, cal_gap)
    gap_events = len({str((g or {}).get("event") or "") for g in (gap_warn or [])})
    warn = 1 if cal_gap >= 2 else 0
    lines = [f"BRIEF v1 today={today} due={len(due)} grace={len(grace)} "
             f"gap_rows={len(gap_warn)} gap_events={gap_events} "
             f"ttl_fixed={len(ttl_fixed)} msync={len(members_sync)} "
             f"cal_gap={cal_gap} cal_src={cal_src} warn={warn} sig={sig}"]
    for cid in due + grace:
        v = cls.get(cid) or {}
        lines.append(f"  - {cid} {v.get('event')} 成员 {len(v.get('members') or [])} "
                     f"TTL {ttl_eff.get(cid) or v.get('valid_next_trade_date')}"
                     + ("［当天宽限］" if cid in grace else ""))
    if cal_gap >= 2:
        lines.append(f"  [WARN] 交易日日历落后 {cal_gap} 个工作日"
                     f"（末位 {cal_last}，今日 {today}）：请检查盘后下载/日历刷新")
    return lines


def event_members(stocks: dict, ev_name: str) -> int:
    """事件归类_个股.json 里 `event` 精确等于 ev_name 的 code 数。"""
    if not ev_name:
        return 0
    return sum(1 for s in stocks.values() if str((s or {}).get("event") or "").strip() == ev_name)


def trade_add(day: str, n: int) -> str:
    """交易日顺延 n 个交易日（周末/节假日不落非法日；日历无更后日期时按工作日兜底）。"""
    d = str(day or "")
    if not d or n <= 0:
        return d
    days = trade_cal.load_days_fresh(True)[0]
    for _ in range(n):
        nxt = trade_cal.next_trade_after(d, days) if days else ""
        if not nxt:
            break
        d = nxt
    return d


def absorbed_by(cl: dict, stocks: dict, events: dict) -> dict:
    """A7 硬 block：被其他 active 事件吸收（交集 ≥2 且占本集群成员 ≥50%）。

    → {} 或 {event, overlap, ratio, members}；仅认 events[ev].status == 'active'。
    """
    mem = [cluster_inherit.code_of(m) for m in (cl.get("members") or [])]
    mem = [c for c in mem if c]
    if len(mem) < ABSORB_MIN:
        return {}
    mine = set(mem)
    own = str(cl.get("event") or "").strip()
    best = {}
    for ev, meta in (events or {}).items():
        if ev == own or not isinstance(meta, dict):
            continue
        if str(meta.get("status") or "") != "active":
            continue
        hit = {c for c, s in (stocks or {}).items()
               if str((s or {}).get("event") or "").strip() == ev} & mine
        if len(hit) < ABSORB_MIN:
            continue
        ratio = len(hit) / len(mine)
        if ratio >= ABSORB_RATIO and ratio > best.get("ratio", 0):
            best = {"event": ev, "overlap": len(hit), "ratio": round(ratio, 3),
                    "members": sorted(hit)}
    return best


def main(argv=None):
    ap = argparse.ArgumentParser(description="pending 次日收敛执行器 v1.4（A7 两段回收）")
    ap.add_argument("--close-expired", action="store_true", help="自动把超时 candidate 置 blocked")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--brief", action="store_true",
                    help="09:10 只读巡检：一行 BRIEF（含 sig），有 due 时带明细；不可与 --close-expired 同用")
    ap.add_argument("--dry-run", action="store_true", help="强制只读（覆盖 --close-expired）")
    ap.add_argument("--cluster", default=CLUSTER)
    ap.add_argument("--art", default=ART)
    ap.add_argument("--days", default=DAYS,
                    help="日历回落文件（默认 交易日.json；sh000001.day 可读时不使用）")
    args = ap.parse_args(argv)
    if args.brief and args.close_expired:
        ap.error("--brief 是只读报告，不能与 --close-expired 同时使用")

    today = datetime.now().strftime("%Y-%m-%d")
    days, cal_src = trade_cal.load_days_fresh(True)      # 任何调用方式都现读 sh000001.day（rev 提示：日历滞后）
    if cal_src != "day_file" and args.days and args.days != DAYS:
        days, cal_src = trade_cal.load_days(args.days), "json_arg"   # 仅 .day 不可读时按显式路径回落
    today_in_cal = trade_cal.is_trade_day(today, days)
    cal_last = trade_cal.last_day(days)
    cal_gap = trade_cal.biz_gap(cal_last, today)          # 工作日差：1=正常隔夜，>=2=日历停更

    c = load(args.cluster, {"meta": {}, "clusters": {}})
    cls = c.setdefault("clusters", {})
    art = load(args.art, {})
    stocks = art.get("stocks") or {}
    if not stocks:
        print("[WARN] 事件库缺失或无 stocks，gap 字段记 0")

    # v1.3（派单 D-C）：先按 scope 同步成员（内存内），gap 诊断基于同步后的结果
    sync_rows = cluster_inherit.sync_all(cls, art, today)
    members_sync = [r for r in sync_rows if r["changed"]]
    meta_schema_now = (c.get("meta") or {}).get("schema") or ""

    due, grace, closed, ttl_fixed, gap_warn, blocked_reason = [], [], [], [], [], {}
    ttl_eff = {}
    for cid, v in cls.items():
        if not isinstance(v, dict) or v.get("status") != "candidate":
            continue
        stored = v.get("valid_next_trade_date") or ""
        eff, reason = trade_cal.fix_ttl(stored, days, v.get("valid_from") or "")
        if eff:
            ttl_eff[cid] = eff
        if reason:
            ttl_fixed.append({"id": cid, "from": stored, "to": eff, "reason": reason})
        if not eff:
            continue                     # 无法判定 TTL：留待人工
        if trade_cal.expired(eff, today):
            due.append(cid)
        elif eff == today:
            grace.append(cid)

    gap_warn = cluster_inherit.gap_rows(cls, art)

    will_write = args.close_expired and not args.dry_run and today_in_cal
    if cal_gap >= 2 and not args.brief:
        print(f"[WARN] 交易日日历落后 {cal_gap} 个工作日（末位 {cal_last}，今日 {today}）："
              f"检查盘后下载/日历刷新（来源 {cal_src}）")
    if args.close_expired and not today_in_cal:
        print(f"[WARN] 今日 {today} 未入册（日历末位 {cal_last}），本次只读不写（宁可晚判）")
    if args.close_expired and args.dry_run:
        print("[WARN] --dry-run：只读，不写盘")

    if will_write:
        for item in ttl_fixed:
            v = cls.get(item["id"]) or {}
            if item["to"] and v.get("valid_next_trade_date") != item["to"]:
                v["valid_next_trade_date"] = item["to"]
                if "ttl_fixed" not in v and v.get("tl_fixed"):   # 旧键兼容（v1.2 落盘名）
                    v["ttl_fixed"] = list(v.pop("tl_fixed") or [])
                v.setdefault("ttl_fixed", []).append(
                    {"from": item["from"], "to": item["to"], "reason": item["reason"],
                     "at": today})
        # A7（人类 2026-12-21 22:55 签发）：到期 candidate 不再一律 blocked
        #   ① 被其他 active 事件吸收（交集≥2 且 ≥50%）→ blocked / absorbed_elsewhere（硬 block，不等 N）
        #   ② 否则 → stale（stale_from=今日，stale_due=顺延 STALE_TRADES 个交易日）
        #   ③ stale 且 stale_due < today → archived_insufficient（墓碑，reason=insufficient）
        events = art.get("events") or {}
        for cid in due:
            v = cls.get(cid) or {}
            note = str(v.get("note") or "")
            ab = absorbed_by(v, stocks, events)
            if ab:
                v["status"] = "blocked"
                v["blocked_reason"] = "absorbed_elsewhere"
                v["absorbed_into"] = ab["event"]
                v["absorbed_overlap"] = ab["overlap"]
                v["absorbed_ratio"] = ab["ratio"]
                v["note"] = note + f"｜被 active 事件「{ab['event']}」吸收 " \
                                   f"{ab['overlap']} 只（{ab['ratio']:.0%}）"
                v["blocked_at"] = today
                blocked_reason[cid] = "absorbed_elsewhere"
            else:
                v["status"] = "stale"
                v["stale_from"] = today
                v["stale_due"] = trade_add(today, STALE_TRADES)
                v["note"] = note + f"｜到期未补齐，转 stale（{v['stale_due']} 前仍无 ≥2 首封则归档）"
                blocked_reason[cid] = ""
            closed.append(cid)
        for cid, v in cls.items():
            if not isinstance(v, dict) or v.get("status") != "stale":
                continue
            sd = str(v.get("stale_due") or "")
            if sd and trade_cal.expired(sd, today):
                v["status"] = "archived_insufficient"
                v["archived_at"] = today
                v["archived_reason"] = "insufficient"
                v["blocked_reason"] = "insufficient"
                closed.append(cid)
        if closed or ttl_fixed or members_sync or meta_schema_now != cluster_inherit.CLUSTER_SCHEMA:
            ts = datetime.now().strftime("%Y%m%d_%H%M")
            bak = f"{args.cluster}.bak_{ts}"
            try:
                shutil.copyfile(args.cluster, bak)
            except OSError as exc:
                print(f"[WARN] 备份失败（继续写）：{exc}")
            _mt = c.setdefault("meta", {})
            _mt["schema"] = cluster_inherit.CLUSTER_SCHEMA      # 1.1 → 1.2（cluster_scope/inherited_from）
            _mt["generated"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            dump(args.cluster, c)

    sig = brief_signature([(cid, ttl_eff.get(cid) or "") for cid in due],
                          [(cid, ttl_eff.get(cid) or "") for cid in grace],
                          gap_warn, cal_gap)
    out = {"schema": SCHEMA, "today": today, "today_in_calendar": today_in_cal,
           "calendar_last": cal_last, "calendar_src": cal_src,
           "calendar_gap_days": cal_gap, "due": due, "due_grace_today": grace,
           "ttl_fixed": ttl_fixed, "closed": closed, "blocked_reason": blocked_reason,
           "cluster_scope": {k: cluster_inherit.scope_of(v) for k, v in cls.items()
                             if isinstance(v, dict)},
          "members_sync": members_sync, "gap_warn": gap_warn, "gap_warn_n": len(gap_warn),
          "brief_signature": sig,
          "note": "due=TTL 已过；due_grace_today=TTL 当天（不关闭）；"
                  "ttl_fixed=周末/缺省 TTL 的顺延留痕；members_sync=本次按 scope 继承/改写的集群；"
                  "gap_warn=继承缺失诊断（仅 picked 集群，diagnostic_only）；"
                  "calendar_src=day_file(现读 sh000001.day)/json(回落缓存)"}
    if args.json:
        print(json.dumps(out, ensure_ascii=False, indent=2))
    elif args.brief:
        for _line in render_brief(today, due, grace, gap_warn, ttl_eff, cls,
                                  ttl_fixed, members_sync, cal_gap, cal_src, cal_last):
            print(_line)
    else:
        print(f"到期待收敛 candidate：{len(due)}（TTL 当天 {len(grace)} 个只告警）"
              + (f"（已自动 blocked {len(closed)}）" if closed else "（未关闭，需人工判定）"))
        for cid in due + grace:
            v = cls.get(cid) or {}
            print(f"  - {cid} {v.get('event')} 成员 {len(v.get('members') or [])} "
                  f"TTL {v.get('valid_next_trade_date')}"
                  + ("［当天宽限］" if cid in grace else ""))
        for item in ttl_fixed:
            print(f"  TTL 顺延 {item['id']} {item['from'] or '(空)'}→{item['to']} {item['reason']}")
        for row in members_sync:
            print(f"  成员继承 {row['id']} ({row['scope']}) {row['before']}→{row['after']} "
                  f"事件 {row['event']}")
        for row in gap_warn:
            print(f"  extra 诊断(picked) {row['event']} 集群 {row['cluster_members_n']} vs "
                  f"事件 {row['event_members_n']}（active {row['event_active_n']}）"
                  f"extra {row['extra_n']} missing {row['missing_n']}")
        if not today_in_cal:
            print(f"  [WARN] 今日未入册（末位 {cal_last}，来源 {cal_src}）：只读")
        if cal_gap >= 2:
            print(f"  [WARN] 交易日日历落后 {cal_gap} 个工作日（末位 {cal_last}，今日 {today}）："
                  f"请检查盘后下载/日历刷新")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
