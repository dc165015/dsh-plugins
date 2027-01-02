#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""集群成员继承（v1.0，2026-12-21 · 方案 C · 派单 D202612212050 D-C）。

口径（人类 2026-12-21 21:35 拍板）：
  - 集群 `members` **默认继承父事件成员**（父事件 = 集群 `event` 字段在
    `事件归类_个股.json` 里的同名事件）；`cluster_scope` 缺省/空 = `inherited`。
  - 继承只取「当日 active」成员：`stocks[code].status` ∈ {candidate, blocked} 剔除，
    并剔除顶层 `blocked` / `unmapped` 名单里的 code。
  - `cluster_scope = picked` 时才允许 members ≠ 事件成员，且必须写 `picked_reason`；
    picked 保持原 members，不被本模块改写。
  - `inherited_from = {event, at, n}`：event=父事件名，at=继承时点（今日），n=继承条数。
  - `dropped` 是墓碑（事件已摘除），**不动**（members 保持空、不补字段）。
  - gap 语义从「报警」改为「继承缺失诊断」：inherited 集群继承后 gap 结构性为 0；
    只有 picked 集群的成员与事件成员背离才出 gap 行，并标 `diagnostic_only: true`。

本模块只做**内存内同步**，落盘由调用方负责（pending_converge.py / event_map.py）。

用法（自查）：
  python cluster_inherit.py --check      # 打印每个集群 scope/前后成员数，不改文件
"""
from __future__ import annotations

import argparse
import json
import os
from datetime import datetime

BASE = r"D:\股票\学习"
CLUSTER = os.path.join(BASE, "事件聚类_待确认.json")
ART = os.path.join(BASE, "事件归类_个股.json")

CLUSTER_SCHEMA = "stock-event-clusters/1.2"
SCOPE_INHERITED = "inherited"
SCOPE_PICKED = "picked"
DEAD_STATUS = ("candidate", "blocked")     # 事件库里非 active 的个股状态
TOMBSTONE = "dropped"
GAP_MIN = 10                                # 1.3 起仅信息参考，不再触发（2026-12-28 A 方案）
RATIO_MIN = 3.0                             # 1.3 起仅信息参考，不再触发（2026-12-28 A 方案）


def load(p, default=None):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:      # noqa: BLE001
        return default if default is not None else {}


def dump(p, obj):
    with open(p, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)


def code_of(m) -> str:
    """成员条目 {'code': '002467'} / '002467' → '002467'（6 位）。"""
    raw = m.get("code") if isinstance(m, dict) else m
    s = str(raw or "").strip()
    return s.zfill(6) if s.isdigit() else s


def scope_of(cl: dict) -> str:
    """cluster_scope 归一：缺省/空/inherited → inherited；picked → picked。"""
    s = str((cl or {}).get("cluster_scope") or "").strip().lower()
    return SCOPE_PICKED if s == SCOPE_PICKED else SCOPE_INHERITED


def event_name_of(cl: dict) -> str:
    return str((cl or {}).get("event") or (cl or {}).get("name") or "").strip()


def dead_codes(art: dict) -> set:
    """顶层 blocked / unmapped 名单里的 code（这些不进继承）。"""
    out = set()
    for key in ("blocked", "unmapped"):
        v = art.get(key)
        if isinstance(v, dict):
            out.update(str(k).zfill(6) for k in v.keys())
        elif isinstance(v, list):
            for it in v:
                c = code_of(it)
                if c:
                    out.add(c)
    return out


def event_members_all(art: dict, ev_name: str) -> list:
    """事件名下全部 code（含 candidate/blocked，仅用于对照展示）。"""
    if not ev_name:
        return []
    stocks = art.get("stocks") or {}
    return sorted(cc for cc, ss in stocks.items()
                  if isinstance(ss, dict) and str(ss.get("event") or "").strip() == ev_name)


def event_active_codes(art: dict, ev_name: str) -> list:
    """长期成分（active）：A（2026-12-25）起优先读 events[].members（长期成分名单）；
    旧产物无 members 时回退「当日 active」（stocks[].event）。"""
    if not ev_name:
        return []
    _ev = ((art.get("events") or {}).get(ev_name) or {})
    if isinstance(_ev, dict) and isinstance(_ev.get("members"), list) and _ev.get("members"):
        return sorted({str(c).zfill(6) for c in _ev.get("members") if c})
    stocks = art.get("stocks") or {}
    dead = dead_codes(art)
    out = []
    for cc, ss in stocks.items():
        if not isinstance(ss, dict):
            continue
        if str(ss.get("event") or "").strip() != ev_name:
            continue
        st = str(ss.get("status") or "active").strip().lower()
        if st in DEAD_STATUS:
            continue
        if str(cc).zfill(6) in dead:
            continue
        out.append(str(cc).zfill(6))
    return sorted(out)


def sync_cluster(cl: dict, art: dict, at: str, dry: bool = False) -> dict:
    """按 scope 同步一个集群的 members/inherited_from；返回对照信息（不改文件）。"""
    before = [code_of(m) for m in (cl.get("members") or [])]
    scope = scope_of(cl)
    ev = event_name_of(cl)
    info = {"id": "", "event": ev, "scope": scope, "before": len(before),
            "after": len(before), "changed": False, "ev_all_n": len(event_members_all(art, ev)),
            "ev_active_n": 0, "reason": ""}

    # A2/A7（人类 2026-12-21 22:55 签发）：终态集群不再继承成员
    _st = str(cl.get("status") or "")
    if _st in (TOMBSTONE, "blocked", "stale", "archived_insufficient"):
        info["reason"] = f"terminal({_st})"
        return info

    active = event_active_codes(art, ev)
    info["ev_active_n"] = len(active)

    if scope == SCOPE_PICKED:
        cl["cluster_scope"] = SCOPE_PICKED
        cl.setdefault("inherited_from", None)
        if not str(cl.get("picked_reason") or "").strip():
            cl["picked_reason"] = "人工精选（未填理由，待补）"
        info["after"] = len(before)
        info["reason"] = "picked"
        return info

    # inherited：父事件缺失或当日无 active 成员 → 不清空既有 members，只留痕待人工
    cl["cluster_scope"] = SCOPE_INHERITED
    if not ev or not active:
        cl["inherited_from"] = {"event": ev, "at": at, "n": 0}
        if not str(cl.get("inherit_note") or "").strip():
            cl["inherit_note"] = "父事件缺失或当日无 active 成员：保留既有 members，待人工复核"
        info["after"] = len(before)
        info["reason"] = "event_absent"
        return info

    members = [{"code": c} for c in active]
    cl["members"] = members
    cl["inherited_from"] = {"event": ev, "at": at, "n": len(members)}
    cl.pop("inherit_note", None)
    after = len(members)
    info["after"] = after
    info["changed"] = after != len(before) or sorted(before) != sorted(active)
    info["reason"] = "inherited"
    return info


def sync_all(clusters: dict, art: dict, at: str = "") -> list:
    """对 clusters dict 逐项同步（原地改），返回对照表。"""
    at = at or datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    rows = []
    for cid, cl in (clusters or {}).items():
        if not isinstance(cl, dict):
            continue
        row = sync_cluster(cl, art, at)
        row["id"] = cid
        rows.append(row)
    return rows


def gap_rows(clusters: dict, art: dict) -> list:
    """继承缺失诊断行：只在 picked 集群且成员与事件 active 成员背离时出。"""
    rows = []
    for cid, cl in (clusters or {}).items():
        if not isinstance(cl, dict) or str(cl.get("status") or "") == TOMBSTONE:
            continue
        scope = scope_of(cl)
        if scope != SCOPE_PICKED:
            continue                      # inherited：成员=事件 active 子集，gap 结构性为 0
        ev = event_name_of(cl)
        cl_codes = [code_of(m) for m in (cl.get("members") or [])]
        act = event_active_codes(art, ev)
        _evm = ((art.get("events") or {}).get(ev) or {})
        if isinstance(_evm, dict) and _evm.get("members") is not None:
            ev_n = len(_evm.get("members") or [])       # A（2026-12-25）：长期成分分母
        else:
            ev_n = len(event_members_all(art, ev))
        extra = sorted(set(cl_codes) - set(act))
        missing = sorted(set(act) - set(cl_codes))
        row = {"id": cid, "event": ev, "cluster_scope": scope,
               "event_members_n": ev_n, "event_active_n": len(act),
               "cluster_members_n": len(cl_codes),
               "gap": ev_n - len(cl_codes),
               "ratio": round(ev_n / len(cl_codes), 1) if cl_codes else None,
               "extra_n": len(extra), "missing_n": len(missing),
               "picked_reason": cl.get("picked_reason"),
               "diagnostic_only": True,
               "kind": "inheritance_diagnostic"}
        if extra:                                # 2026-12-28 A 方案：只报 extra（missing/gap/ratio 留作信息字段）
            rows.append(row)
    return rows


def check(cluster_path: str = CLUSTER, art_path: str = ART) -> int:
    c = load(cluster_path, {"meta": {}, "clusters": {}})
    art = load(art_path, {})
    rows = sync_all(c.get("clusters") or {}, art)
    print(f"schema {c.get('meta', {}).get('schema')} → {CLUSTER_SCHEMA}")
    for r in rows:
        mark = "＊" if r["changed"] else "  "
        print(f"{mark}{r['id']:<14} scope={r['scope']:<9} event={r['event'][:18]:<18} "
              f"members {r['before']}→{r['after']} 事件全量 {r['ev_all_n']} active {r['ev_active_n']} "
              f"{r['reason']}")
    for r in gap_rows(c.get("clusters") or {}, art):
        print(f"  [extra 诊断] {r['id']} {r['event']} 集群 {r['cluster_members_n']} vs 事件 {r['event_members_n']}"
              f"（active {r['event_active_n']}）extra {r['extra_n']} missing {r['missing_n']} 理由 {r['picked_reason']}")
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description="集群成员继承自查（只读）")
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--cluster", default=CLUSTER)
    ap.add_argument("--art", default=ART)
    args = ap.parse_args(argv)
    return check(args.cluster, args.art)


if __name__ == "__main__":
    raise SystemExit(main())
