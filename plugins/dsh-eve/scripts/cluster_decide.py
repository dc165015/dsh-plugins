# -*- coding: utf-8 -*-
"""P20261221-01/02 终态裁决（不等 due，凭现有证据给 confirmed/blocked）。

写：事件聚类_待确认.json（clusters 状态与裁决）+ 事件归类_个股.json（events 层级/状态）
台账：事件聚类_决策台账.jsonl 追加
只读校验：pending_audit.py 生成 事件聚类_审计.json
用法: python cluster_decide.py [--apply]   （默认 dry）
"""
import json
import os
import shutil
import sys
import datetime

BASE = r"D:\股票\学习"
CLU = os.path.join(BASE, "事件聚类_待确认.json")
ART = os.path.join(BASE, "事件归类_个股.json")
LEDGER = os.path.join(BASE, "事件聚类_决策台账.jsonl")

DECISIONS = {
    "P20261221-01": {
        "decision": "confirmed",
        "event": "周边命运共同体",
        "event_patch": {"level": "个股事件", "status": "active", "pending_since": "",
                        "level_weight": 0.4},
        "basis": [
            "证据类型：政策类宏观表述（周边命运共同体/周边外交）+ 单票异动（301061 匠心家居 12-21 涨停）；"
            "现有 evidence 仅 1 条引擎聚类自证（src=引擎聚类），无第二个独立信源",
            "盘中可观察：政策文本与个股封板均可盘中观察；但「该票因子=该政策」这一因果链盘中不可证伪（无公告/互动易/新闻）",
            "证伪条件：12-23 前 301061 仍只有 clustering 自证、无第二条独立信源，或次日竞价/首小时不能延续（高开低走、破板）"
            "→ 降 not_catalyst 并回 unmapped",
        ],
        "verdict_note": "不构成题材级（≤1 成员且无成分板块可挂）→ 终态 confirmed 但降级为个股事件；不进题材 solo 分母口径的语义门执法（仅 3.4% 观察）",
        "owner": "eve",
    },
    "P20261221-02": {
        "decision": "confirmed",
        "event": "深圳国资",
        "event_patch": {"kind": "风格", "level": "单板块", "status": "active",
                        "pending_since": "", "level_weight": 0.6},
        "basis": [
            "证据类型：地方国资风格线（深圳国资/国企改革），002482 广田集团 3 条 evidence 含 12-16 异动原因（intraday）+ 12-21 当日异动原因，history_hits=2 跨日命中",
            "盘中可观察：异动原因与封板强度盘中可见（12-16 起两日连续），属可观察类而非盘后事后归因（post_hoc=0）",
            "证伪条件：后续 3 交易日无第二只深圳国资票跟随（风格层需 ≥2 成员成群），或 002482 破板回落且无新增同城国资催化 → 降 pending/剔除",
        ],
        "verdict_note": "确认但改判为风格事件（地方国资风格，非题材）→ 不进题材 solo 分母",
        "owner": "eve",
    },
}


def load(p, d=None):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return d


def main(argv=None):
    argv = argv or sys.argv[1:]
    apply = "--apply" in argv
    mat = "--materialize" in argv
    cl = load(CLU, {}) or {}
    art = load(ART, {}) or {}
    clusters = cl.get("clusters") or {}

    def _kind_of(e):
        src = str(e.get("src") or "")
        if src in ("异动原因", "当日异动原因"):
            return "intraday_observable"
        if src in ("事件催化", "公告"):
            return "pre_hoc"
        if src == "概念归属":
            return "unavailable"
        return str(e.get("kind") or "unavailable")

    if mat:
        stamp0 = datetime.datetime.now()
        n = 0
        for cid, c in clusters.items():
            if c.get("status") not in ("confirmed", "blocked"):
                continue
            if c.get("evidence"):
                continue
            ev = []
            for m in (c.get("members") or []):
                code = str((m or {}).get("code") if isinstance(m, dict) else m)
                if not code:
                    continue
                s = (art.get("stocks") or {}).get(str(code)) or {}
                for e in (s.get("evidence") or []):
                    ev.append({"date": e.get("date") or "", "src": e.get("src") or "",
                               "text": e.get("text") or "", "kind": _kind_of(e),
                               "via": f"stocks[{code}].evidence"})
            if not ev:
                continue
            # 去重（date+text）
            seen, uniq = set(), []
            for e in ev:
                k = (e["date"], e["text"])
                if k in seen:
                    continue
                seen.add(k)
                uniq.append(e)
            c["evidence"] = uniq[:6]
            c["evidence_materialized_at"] = stamp0.strftime("%Y-%m-%d %H:%M:%S")
            n += 1
            print(f"[MAT] {cid} {c.get('event')}: evidence {len(uniq)} 条 "
                  f"({'/'.join(sorted({e['kind'] for e in uniq}))})")
        if n:
            with open(CLU, "w", encoding="utf-8") as f:
                json.dump(cl, f, ensure_ascii=False, indent=1)
            print(f"[OK] 已materialize {n} 个集群证据 → {CLU}")
        else:
            print("[OK] 无集群需 materialize")
        return 0
    todo = []
    for cid, dec in DECISIONS.items():
        c = clusters.get(cid)
        if not c:
            print(f"[WARN] 集群 {cid} 不存在，跳过")
            continue
        if c.get("status") == dec["decision"] and c.get("decided_by"):
            print(f"[SKIP] {cid} 已是 {dec['decision']}")
            continue
        todo.append((cid, c, dec))
    if not todo:
        print("[OK] 无待改")
        return 0
    for cid, c, dec in todo:
        ev = dec["event"]
        print(f"[PLAN] {cid} {ev}: {c.get('status')} → {dec['decision']}")
        for b in dec["basis"]:
            print("       - " + b[:96])
    if not apply:
        print("[DRY] 加 --apply 落盘")
        return 0
    stamp = datetime.datetime.now()
    for p in (CLU, ART):
        shutil.copy2(p, p + stamp.strftime(".bak_%Y%m%d_%H%M"))
    for cid, c, dec in todo:
        ev = dec["event"]
        c["status"] = dec["decision"]
        c["decided_at"] = stamp.strftime("%Y-%m-%d %H:%M:%S")
        c["decided_by"] = dec["owner"]
        c["decision_basis"] = dec["basis"]
        c["verdict_note"] = dec["verdict_note"]
        c["due"] = ""
        c.pop("pending_reason", None)
        c.pop("pending_since", None)
        e = (art.get("events") or {}).get(ev)
        if e:
            for k, v in dec["event_patch"].items():
                if v is not None:
                    e[k] = v
            e["decided_at"] = c["decided_at"]
            e["decision_basis"] = dec["basis"]
        print(f"[WRITE] {cid} → {dec['decision']}；events[{ev}] 已打补丁")
    cl["updated"] = stamp.strftime("%Y-%m-%d %H:%M:%S")
    art["generated"] = art.get("generated") or stamp.strftime("%Y-%m-%d %H:%M:%S")
    art["generated_by"] = (art.get("generated_by") or "event_map.py") + "+cluster_decide"
    with open(CLU, "w", encoding="utf-8") as f:
        json.dump(cl, f, ensure_ascii=False, indent=1)
    with open(ART, "w", encoding="utf-8") as f:
        json.dump(art, f, ensure_ascii=False, indent=1)
    with open(LEDGER, "a", encoding="utf-8") as f:
        for cid, c, dec in todo:
            f.write(json.dumps({
                "at": stamp.strftime("%Y-%m-%d %H:%M:%S"), "cluster": cid,
                "event": dec["event"], "decision": dec["decision"],
                "by": dec["owner"], "basis": dec["basis"],
                "note": dec["verdict_note"], "wait_due": False,
            }, ensure_ascii=False) + "\n")
    print(f"[OK] 已写 {CLU} / {ART} / 台账 {os.path.basename(LEDGER)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
