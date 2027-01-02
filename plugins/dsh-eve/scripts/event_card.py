#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""event_card.py — 事件卡库（event-card/1）落库：schema 固化 + 校验 + 从 事件归类_个股 导入 + 人读展示。

T67（派单 D202612211821）：把《事件定位_分析框架_v1.0.md》§2 十维属性卡 + §7.5 冻结落成代码与库文件。
口径来源：§2 表 + 《事件卡库_schema_草案.md》§1/§1A/§2/§3 + vis《事件卡字段字典_v1.json》(event-card-dict/1.5)。

硬规矩（草案 §1，不新增必填）：
  · 缺数据一律 unavailable / pending / unknown，**禁 0 与默认 1**，不进 score；
  · phase 只用 stage_obs 判（阈值归 vis，本脚本不判）；
  · root_id 同 root 只取最具体层级一张卡，余记 derived_of；
  · impact.elasticity / impact.lag **键必须存在**，未知写 unknown / pending；
  · confidence 只排序不乘值；无 ref → level 最高「中」；股吧单源 → 「低」；
  · subjects.targets 只认五前缀 board:/chain:/style:/stock:/event:，不硬编 id；
  · relations 有向边落独立边库 ind/数据/事件关系边.json（ind-event-edge/1），卡片只引用 edge_id。

命令：
  python scripts/event_card.py selftest            # 3 张正例卡 + 5 个反例，校验器自证
  python scripts/event_card.py validate [--file F]  # 校验单卡文件或整个库
  python scripts/event_card.py import [--apply]     # 从 事件归类_个股.json 生成卡片骨架
  python scripts/event_card.py list [--kind K] [--status S]
  python scripts/event_card.py show <event_id> [--json]
  python scripts/event_card.py stats
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from datetime import datetime

BASE = "D:/股票/学习"
LIB = os.path.join(BASE, "事件卡库.json")
GEN = os.path.join(BASE, "事件卡_谱系.json")
MAP = os.path.join(BASE, "事件归类_个股.json")
EDGE = os.path.join(BASE, "ind", "数据", "事件关系边.json")
BOARDS = os.path.join(BASE, "ind", "数据", "板块库.json")
CHAINS = os.path.join(BASE, "ind", "数据", "产业链库.json")

SCHEMA = "event-card/1"
LIB_SCHEMA = "event-card-lib/1"
GEN_SCHEMA = "event-card-lineage/1"

KIND = {"题材", "风格", "公司事件"}
LEVEL = {"宏观", "行业级", "单板块", "多板块", "个股事件"}
PHASE = {"萌芽", "发酵", "高潮", "退潮", "二波", "过期"}
STATUS = {"active", "stale", "expired"}
SCOPE = {"industry", "chain", "board", "stock"}          # 不含 style（草案 §1 实测段）
DIRECTION = {"+1", "-1", "0", "unknown"}
ELASTICITY = {"high", "mid", "low", "unknown"}
LAG = {"即时", "当周", "当季", "pending", "unknown"}
TIDE = {"萌芽", "发酵", "高潮", "退潮", "二波", "过期", "未知"}
EDGE_TYPES = {"caused_by", "triggers", "competes_with"}
BASIS_ORDER = ["公告", "互动易", "研报", "快讯", "股吧"]   # 只作排序序数，不做乘值
CONF_LEVEL = {"高", "中", "低"}
PREFIXES = ("board:", "chain:", "style:", "stock:", "event:")
REQ = ["schema", "event_id", "name", "kind", "level", "subjects", "impact",
       "direction", "confidence", "evidence", "status", "updated"]
FORBID_NUMERIC_IN = ("impact", "subjects", "confidence")   # 禁把描述层写成 0/1 数值


def load(p, default=None):
    try:
        with open(p, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:  # noqa: BLE001
        return {} if default is None else default


def dump(p, obj):
    os.makedirs(os.path.dirname(p) or ".", exist_ok=True)
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
    os.replace(tmp, p)


def _is_num_zero_or_one(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and v in (0, 1, 0.0, 1.0)


def validate_card(card, ctx=None):
    """返回 (errors[], warns[])。errors 为硬错（库不可用），warns 为可带病上线但需复核。"""
    er, wa = [], []
    ctx = ctx or {}
    ids = ctx.get("ids") or set()
    edge_ids = ctx.get("edge_ids")
    board_ids = ctx.get("board_ids")
    chain_ids = ctx.get("chain_ids")

    if not isinstance(card, dict):
        return ["卡片不是 JSON 对象"], wa
    if card.get("schema") != SCHEMA:
        er.append(f"schema 必须为 {SCHEMA}（实际 {card.get('schema')!r}）")
    for k in REQ:
        if k not in card:
            er.append(f"缺必填字段 {k}")
    if er:
        return er, wa

    eid = card.get("event_id")
    if not isinstance(eid, str) or not eid.strip():
        er.append("event_id 必须是非空字符串")
    if card.get("kind") not in KIND:
        er.append(f"kind 非法：{card.get('kind')!r}（只 {sorted(KIND)}）")
    if card.get("level") not in LEVEL:
        er.append(f"level 非法：{card.get('level')!r}（只 {sorted(LEVEL)}）")
    if card.get("direction") not in DIRECTION:
        er.append(f"direction 非法：{card.get('direction')!r}（只 {sorted(DIRECTION)}）")
    if card.get("status") not in STATUS:
        er.append(f"status 非法：{card.get('status')!r}（只 {sorted(STATUS)}）")
    if card.get("status") == "stale" and not card.get("stale_from"):
        wa.append("status=stale 但缺 stale_from（陈化起点不可回溯）")

    # impact：键必须存在（草案 §1 硬规矩）
    imp = card.get("impact")
    if not isinstance(imp, dict):
        er.append("impact 必须是对象")
    else:
        for k in ("elasticity", "lag"):
            if k not in imp:
                er.append(f"impact.{k} 键缺失（未知写 unknown/pending，不得省略）")
        if imp.get("elasticity") not in ELASTICITY:
            er.append(f"impact.elasticity 非法：{imp.get('elasticity')!r}")
        if imp.get("lag") not in LAG:
            er.append(f"impact.lag 非法：{imp.get('lag')!r}")
        for k, v in imp.items():
            if _is_num_zero_or_one(v):
                er.append(f"impact.{k}={v!r} 是 0/1 数值（禁把描述层写真值，写 unknown/pending）")

    # subjects：五前缀 targets + scope_kind 4 值
    subs = card.get("subjects")
    if not isinstance(subs, list):
        er.append("subjects 必须是数组")
        subs = []
    for i, s in enumerate(subs):
        if not isinstance(s, dict):
            er.append(f"subjects[{i}] 必须是对象")
            continue
        sk = s.get("scope_kind")
        if sk not in SCOPE:
            er.append(f"subjects[{i}].scope_kind 非法：{sk!r}（只 {sorted(SCOPE)}，不含 style）")
        tg = s.get("targets")
        if tg is not None and not isinstance(tg, list):
            er.append(f"subjects[{i}].targets 必须是数组（跨环节给数组）")
            continue
        for t in (tg or []):
            if not isinstance(t, str) or not t.startswith(PREFIXES):
                er.append(f"subjects[{i}].targets 元素 {t!r} 不是五前缀引用（board:/chain:/style:/stock:/event:）")
                continue
            if t.startswith("board:") and board_ids:
                bid = t.split(":", 1)[1]
                if bid and bid not in board_ids and not bid.startswith("C:"):
                    wa.append(f"board id 未在板块库：{bid}（自建板块应写 board:C:<事件名>）")
            if t.startswith("chain:") and chain_ids:
                cid = t.split(":", 1)[1]
                if cid and cid not in chain_ids and "/" not in cid:
                    wa.append(f"chain 引用应为 canonical 链id/环节id：{cid}")
        if s.get("elasticity") is not None and s.get("elasticity") not in ELASTICITY:
            er.append(f"subjects[{i}].elasticity 非法：{s.get('elasticity')!r}")
        if s.get("lag") is not None and s.get("lag") not in LAG:
            er.append(f"subjects[{i}].lag 非法：{s.get('lag')!r}")
        if s.get("direction") is not None and s.get("direction") not in DIRECTION:
            er.append(f"subjects[{i}].direction 非法：{s.get('direction')!r}")

    # confidence：只排序不乘值；无 ref → 最高「中」
    conf = card.get("confidence")
    if not isinstance(conf, dict):
        er.append("confidence 必须是对象")
    else:
        lv = conf.get("level")
        if lv not in CONF_LEVEL:
            er.append(f"confidence.level 非法：{lv!r}（只 高/中/低）")
        if conf.get("basis") and conf["basis"] not in BASIS_ORDER and conf["basis"] != "unknown":
            er.append(f"confidence.basis 非法：{conf.get('basis')!r}（只 {BASIS_ORDER} + unknown）")
        for k, v in conf.items():
            if _is_num_zero_or_one(v) or isinstance(v, float):
                er.append(f"confidence.{k} 写成数值 {v!r}（只排序序数，禁止乘值/数值档）")

    # evidence：每条要有 date/src/text；ref 缺失 → conv 最高「中」；股吧单源 → 「低」
    ev = card.get("evidence")
    if not isinstance(ev, list):
        er.append("evidence 必须是数组")
        ev = []
    no_ref = 0
    srcs = set()
    for i, e in enumerate(ev):
        if not isinstance(e, dict):
            er.append(f"evidence[{i}] 必须是对象")
            continue
        for k in ("date", "src", "text"):
            if not e.get(k):
                er.append(f"evidence[{i}] 缺 {k}")
        if e.get("src"):
            srcs.add(e["src"])
        if not e.get("ref"):
            no_ref += 1
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", str(e.get("date") or "")):
            wa.append(f"evidence[{i}].date 不是 YYYY-MM-DD：{e.get('date')!r}")
    if no_ref and conf and conf.get("level") == "高":
        er.append("有证据缺 ref，confidence.level 不得为「高」（无 ref 最高「中」）")
    if srcs and srcs <= {"股吧", "传闻"} and conf and conf.get("level") != "低":
        er.append("股吧/传闻单源 → confidence.level 必须是「低」并进 F4 队列")

    # relations：只引用边库 id
    rel = card.get("relations") or []
    if not isinstance(rel, list):
        er.append("relations 必须是数组")
        rel = []
    for i, r in enumerate(rel):
        if not isinstance(r, dict):
            er.append(f"relations[{i}] 必须是对象")
            continue
        if r.get("edge") not in EDGE_TYPES:
            er.append(f"relations[{i}].edge 非法：{r.get('edge')!r}（只 {sorted(EDGE_TYPES)}）")
        if not r.get("edge_id"):
            er.append(f"relations[{i}] 缺 edge_id（卡片只引用边库 id）")
        elif edge_ids is not None and r["edge_id"] not in edge_ids:
            wa.append(f"relations[{i}].edge_id 未在边库：{r['edge_id']}")
        if r.get("to") and ids and r["to"] not in ids:
            wa.append(f"relations[{i}].to 未在卡库：{r['to']}")
        if "chain" in (r.get("store") or ""):
            wa.append(f"relations[{i}] 不得落产业链库（会污染环节传播）")

    # root / 谱系 / 陈化
    for k in ("root_id", "derived_of", "superseded_by"):
        v = card.get(k)
        if v is not None and v != "":
            if not isinstance(v, str):
                er.append(f"{k} 必须是字符串 id")
            elif ids and k != "root_id" and v not in ids and v != eid:
                wa.append(f"{k} 指向不存在的卡：{v}")
    if card.get("derived_of") and card.get("root_id") and card.get("derived_of") == card.get("root_id"):
        wa.append("derived_of 与 root_id 相同（同 root 只取最具体一张，其余 derived_of 指父卡）")

    # 可选块（§1A）：不设必填，但出现就校验
    line = card.get("line")
    if isinstance(line, dict):
        if line.get("tier") and line["tier"] not in {"核心主线", "主线早期", "卫星", "边缘", "非主线"}:
            wa.append(f"line.tier 非约定取值：{line.get('tier')!r}")
        b = line.get("basis") or {}
        for k, allowed in (("strength", {"strong", "mid", "weak", "unknown"}),
                           ("anchor", {"verified", "pending", "none"}),
                           ("catalyst", {"policy", "industry", "expectation", "none"}),
                           ("structure", {"converged", "spread", "none"}),
                           ("resilience", {"2+", "1", "0"})):
            if b.get(k) is not None and b[k] not in allowed:
                wa.append(f"line.basis.{k} 非约定取值：{b.get(k)!r}")
    sup = card.get("support")
    if isinstance(sup, dict):
        if sup.get("state") not in (None, "support", "neutral", "withdraw", "unknown"):
            wa.append(f"support.state 非约定取值：{sup.get('state')!r}")
        base = sup.get("base_subject") or ""
        if base and not base.startswith(("board:", "chain:")):
            er.append(f"support.base_subject 必须 board:/chain: 引用：{base!r}")
    ov = card.get("overlap")
    if isinstance(ov, dict) and ov.get("dup_ratio") is not None:
        if not isinstance(ov["dup_ratio"], (int, float)) or not (0 <= ov["dup_ratio"] <= 1):
            er.append(f"overlap.dup_ratio 必须在 [0,1]：{ov.get('dup_ratio')!r}")

    # phase / tide_stage 只由 stage_obs 解释（本脚本不判阈值，只查枚举）
    if card.get("phase") is not None and card["phase"] not in PHASE:
        er.append(f"phase 非法：{card['phase']!r}（只 {sorted(PHASE)}）")
    if card.get("tide_stage") is not None and card["tide_stage"] not in TIDE:
        wa.append(f"tide_stage 非约定取值：{card['tide_stage']!r}")
    obs = card.get("stage_obs")
    if isinstance(obs, dict) and obs.get("unavailable") is True:
        if card.get("phase"):
            wa.append("stage_obs.unavailable=true 却给了 phase（阶段应由观测量判，禁形容词）")

    # 全卡通用：禁在 score 类字段里写 0/1 数值
    for k in FORBID_NUMERIC_IN:
        v = card.get(k)
        if _is_num_zero_or_one(v):
            er.append(f"{k} 写成 0/1 数值（缺数据写 unknown/pending/unavailable）")
    if card.get("updated") and not re.match(r"^\d{4}-\d{2}-\d{2}", str(card["updated"])):
        wa.append(f"updated 不是 YYYY-MM-DD：{card['updated']!r}")
    return er, wa


def _ctx():
    edge = load(EDGE, {})
    boards = load(BOARDS, {}).get("boards") or {}
    chains = load(CHAINS, {})
    cids = set()
    # ind-chains/1：chains 是**数组**（每链 segments=环节），不是 dict
    for v in (chains.get("chains") or []):
        if not isinstance(v, dict):
            continue
        if v.get("id"):
            cids.add(v["id"])
            cids.add(f"{v['id']}/{v['id']}")     # 容错：裸链 id 也认
        for seg in (v.get("segments") or []):
            if isinstance(seg, dict) and seg.get("id"):
                cids.add(f"{v['id']}/{seg['id']}")
    return {"edge_ids": set((edge.get("edges") or {}).keys()) if edge else None,
            "board_ids": set(boards.keys()) if boards else None,
            "chain_ids": cids or None}


# ---------- 导入：事件归类_个股.json → 卡片骨架（草案 §2 映射表） ----------
def _board_id_by_name(name, boards):
    if not name or not boards:
        return None
    for bid, b in boards.items():
        if (b or {}).get("name") == name:
            return bid
    return None


def _chain_refs(board_name, chains):
    """板块名 → chain:<链id>/<环节id>（ind-chains/1：chains 数组、segments.boards 是板块名数组）。"""
    out = []
    for ch in (chains.get("chains") or []):
        if not isinstance(ch, dict):
            continue
        for seg in (ch.get("segments") or []):
            if isinstance(seg, dict) and board_name in (seg.get("boards") or []):
                out.append(f"chain:{ch.get('id')}/{seg.get('id')}")
    return out


def _resolve_subjects(ev, boards, chains):
    """把事件名/别名 映射成五前缀 targets（板块优先，其次产业链环节），不硬编 id。"""
    names = [ev.get("name")] + list(ev.get("aliases") or []) + list(ev.get("merged_from") or [])
    board_hits, chain_hits, miss = [], [], []
    for nm in [x for x in names if x]:
        bid = _board_id_by_name(nm, boards)
        if bid:
            board_hits.append((nm, bid))
            chain_hits.extend((nm, r) for r in _chain_refs(nm, chains))
        elif nm == ev.get("name"):
            miss.append(nm)
    subs = []
    for nm, bid in board_hits[:4]:
        subs.append({"scope_kind": "board", "targets": [f"board:{bid}"],
                     "direction": "unknown", "elasticity": "unknown", "lag": "pending"})
    seen = set()
    for nm, ref in chain_hits:
        if ref in seen:
            continue
        seen.add(ref)
        subs.append({"scope_kind": "chain", "targets": [ref],
                     "direction": "unknown", "elasticity": "unknown", "lag": "pending"})
        if len(subs) >= 6:
            break
    if not subs:
        subs = [{"scope_kind": "board", "targets": [], "pending_target": miss or None,
                 "direction": "unknown", "elasticity": "unknown", "lag": "pending"}]
    return subs


def build_cards_from_map(day=""):
    art = load(MAP, {})
    events = art.get("events") or {}
    if not events:
        return {}, ["事件归类_个股.json 无 events（先跑 event_map.py build）"]
    boards = load(BOARDS, {}).get("boards") or {}
    chains = load(CHAINS, {}) or {}
    urls = art.get("generated") or ""
    cards, issues = {}, []
    for eid, ev in events.items():
        ev = ev or {}
        # 事件名/别名 → 板块 id / 产业链环节（contact 草案 §2：有合适板块必须落板块 id）
        subs = _resolve_subjects({"name": eid, "aliases": ev.get("aliases") or [],
                                  "merged_from": ev.get("merged_from") or []}, boards, chains)
        if subs and subs[0].get("pending_target"):
            issues.append(f"{eid}: 无同名板块可落 id → pending_target={subs[0]['pending_target']}")
        cards[eid] = {
            "schema": SCHEMA, "event_id": eid, "name": ev.get("name") or eid,
            "aliases": list(ev.get("aliases") or []) + list(ev.get("merged_from") or []),
            "kind": ev.get("kind") or ("风格" if ev.get("style") else "题材"),
            "level": ev.get("level") or "行业级",
            "level_weight": ev.get("level_weight"),
            "subjects": subs,
            "impact": {"direction": "unknown", "elasticity": "unknown", "lag": "pending"},
            "direction": "unknown",
            "confidence": {"basis": "unknown", "level": "低", "ref_required": True},
            "evidence": [{"date": (urls or day or "")[:10], "src": "事件归类_个股.json",
                          "text": f"{eid} 成员 {len(ev.get('members') or [])} 只（导入骨架，无 ref）"}],
            "relations": [], "root_id": eid, "derived_of": None, "superseded_by": None,
            "status": ev.get("status") if ev.get("status") in STATUS else "active",
            "updated": (art.get("generated") or day or "")[:10] or datetime.now().strftime("%Y-%m-%d"),
            "imported_from": MAP,
        }
        if ev.get("status") == "stale":
            cards[eid]["stale_from"] = (art.get("generated") or "")[:10]
    return cards, issues


def cmd_import(args):
    cards, issues = build_cards_from_map(args.date or "")
    if issues:
        for i in issues:
            print(f"[WARN] {i}")
    print(f"导入 {len(cards)} 张卡骨架（from 事件归类_个股.json）")
    if args.apply:
        lib = load(LIB, {}) or {}
        old = lib.get("cards") or {}
        merged = dict(old)
        for k, v in cards.items():
            if k in old and isinstance(old[k], dict):
                # 已有卡保留人工填过的字段，只补骨架缺失键
                for kk, vv in v.items():
                    old[k].setdefault(kk, vv)
                merged[k] = old[k]
            else:
                merged[k] = v
        dump(LIB, {"schema": LIB_SCHEMA, "generated": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                   "generated_by": "event_card.py import", "dict": "vis/事件卡字段字典_v1.json",
                   "source": MAP, "cards": merged})
        print(f"[OK] 已写 {LIB}（库里 {len(merged)} 张）")
    else:
        print("[DRY] 未写盘（加 --apply 才落）")
    return 0


def cmd_validate(args):
    f = args.file or LIB
    obj = load(f, None)
    if obj is None:
        print(f"[FAIL] 读不到 {f}")
        return 1
    ctx = _ctx()
    if "cards" in obj:
        cards = obj["cards"]; ids = set(cards)
        ctx["ids"] = ids
        bad = 0
        for eid, c in cards.items():
            er, wa = validate_card(c, ctx)
            if er:
                bad += 1
                print(f"[FAIL] {eid}: " + "；".join(er[:6]))
            for w in wa[:3]:
                print(f"  [warn] {eid}: {w}")
        print(f"校验 {len(cards)} 张卡：{len(cards) - bad} 过 / {bad} 错")
        return 0 if not bad else 1
    er, wa = validate_card(obj, ctx)
    for w in wa:
        print(f"[warn] {w}")
    if er:
        print("[FAIL] " + "；".join(er))
        return 1
    print(f"[OK] 单卡校验通过：{obj.get('event_id')}")
    return 0


def cmd_list(args):
    lib = load(LIB, {}) or {}
    cards = lib.get("cards") or {}
    if not cards:
        print("[WARN] 卡库为空（先 event_card.py import --apply）")
        return 0
    rows = [(k, v.get("kind"), v.get("level"), v.get("status"), len((v.get("subjects") or [])))
            for k, v in cards.items()]
    if args.kind:
        rows = [r for r in rows if r[1] == args.kind]
    if args.status:
        rows = [r for r in rows if r[3] == args.status]
    print(f"{'event_id':22s} {'kind':8s} {'level':8s} {'status':7s} subs")
    for r in sorted(rows, key=lambda x: (x[1], x[0])):
        print(f"{r[0][:22]:22s} {str(r[1]):8s} {str(r[2]):8s} {str(r[3]):7s} {r[4]}")
    print(f"共 {len(rows)} 张（库 {len(cards)}）· generated {lib.get('generated')}")
    return 0


def _card_md(c):
    def g(*ks, d="—"):
        cur = c
        for k in ks:
            if not isinstance(cur, dict):
                return d
            cur = cur.get(k)
        return d if cur in (None, "", []) else cur

    imp = c.get("impact") or {}
    conf = c.get("confidence") or {}
    subs = c.get("subjects") or []
    tg = "；".join(",".join(s.get("targets") or []) or f"pending({s.get('pending_target')})" for s in subs)
    ln = [
        f"## {c.get('name')}（`{c.get('event_id')}`）",
        f"- 类型/层级：{c.get('kind')} / {c.get('level')}（w={c.get('level_weight')}）｜状态 {c.get('status')}",
        f"- 影响面 targets：{tg or '—'}",
        f"- 强度 impact：方向 {imp.get('direction','—')} · 弹性 {imp.get('elasticity','—')} · 时滞 {imp.get('lag','—')}",
        f"- 阶段：phase {c.get('phase','—')} · tide_stage {c.get('tide_stage','—')} · 观测量 {json.dumps(c.get('stage_obs') or {}, ensure_ascii=False)}",
        f"- 置信：{conf.get('level','—')}（basis {conf.get('basis','—')}，ref 见证据）｜方向 {c.get('direction')}",
        f"- 根链 root_id：{c.get('root_id','—')}｜derived_of {c.get('derived_of')}｜superseded_by {c.get('superseded_by')}",
        f"- 证据 {len(c.get('evidence') or [])} 条｜关系边 {len(c.get('relations') or [])} 条｜updated {c.get('updated')}",
    ]
    for e in (c.get("evidence") or [])[:3]:
        ln.append(f"    · {e.get('date')} {e.get('src')} {e.get('text')[:60]}（ref={e.get('ref') or '缺'}）")
    return "\n".join(ln)


def cmd_show(args):
    lib = load(LIB, {}) or {}
    c = (lib.get("cards") or {}).get(args.event_id)
    if not c:
        print(f"[FAIL] 卡库里没有 {args.event_id}")
        return 1
    if args.json:
        print(json.dumps(c, ensure_ascii=False, indent=1))
    else:
        print(_card_md(c))
    er, wa = validate_card(c, dict(_ctx(), ids=set(lib.get("cards") or {})))
    print(("\n[OK] 展示读取通过（校验 0 错）" if not er else "\n[FAIL] " + "；".join(er[:4])))
    for w in wa[:3]:
        print(f"  [warn] {w}")
    return 0 if not er else 1


def cmd_stats(args):
    lib = load(LIB, {}) or {}
    cards = lib.get("cards") or {}
    if not cards:
        print("[WARN] 卡库为空")
        return 0
    by_status, by_kind, by_level = {}, {}, {}
    for c in cards.values():
        by_status[c.get("status")] = by_status.get(c.get("status"), 0) + 1
        by_kind[c.get("kind")] = by_kind.get(c.get("kind"), 0) + 1
        by_level[c.get("level")] = by_level.get(c.get("level"), 0) + 1
    print(f"卡库 {len(cards)} 张 · generated {lib.get('generated')} · schema {lib.get('schema')}")
    print(f"status: {by_status}")
    print(f"kind: {by_kind}")
    print(f"level: {by_level}")
    pend = sum(1 for c in cards.values() for s in (c.get("subjects") or []) if s.get("pending_target"))
    print(f"targets 待落 id 的 subjects 条目: {pend}（应在 pending-subject-request/1 队列回填后补）")
    return 0


PAGE = os.path.join(BASE, "事件卡展示.html")


def cmd_page(args):
    """静态人读页（自包含：卡片 JSON 内嵌，双击即开，不依赖 8898 路由）。

    T67「页面级」验证今日只能走静态页：交易面板服务是 pyinstaller exe，
    加 /api/event_card 要改 交易面板服务.py + 重建 exe + 重启 8898（C 档需人类点头）→ 明日首件。
    """
    lib = load(LIB, {}) or {}
    cards = lib.get("cards") or {}
    if not cards:
        print("[FAIL] 卡库为空，先 import --apply")
        return 1
    rows = []
    for eid, c in sorted(cards.items(), key=lambda x: (x[1].get("kind") or "", x[0])):
        subs = c.get("subjects") or []
        tg = ", ".join(t for s in subs for t in (s.get("targets") or [])) or "pending"
        imp = c.get("impact") or {}
        rows.append(
            f"<tr><td><code>{eid}</code></td><td>{c.get('name') or ''}</td>"
            f"<td>{c.get('kind')}</td><td>{c.get('level')}</td><td>{c.get('status')}</td>"
            f"<td>{c.get('phase') or '—'}</td>"
            f"<td>{imp.get('direction')}/{imp.get('elasticity')}/{imp.get('lag')}</td>"
            f"<td>{(c.get('confidence') or {}).get('level')}</td>"
            f"<td class='tg'>{tg}</td></tr>")
    html = f"""<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>事件卡库（event-card/1）</title>
<style>
body{{font:14px/1.6 -apple-system,"Segoe UI",sans-serif;margin:24px;color:#1c1c1e}}
h1{{font-size:18px}} .meta{{color:#666;margin-bottom:12px}}
table{{border-collapse:collapse;width:100%}} th,td{{border:1px solid #ddd;padding:4px 6px;text-align:left;vertical-align:top}}
th{{background:#f5f5f7;position:sticky;top:0}} .tg{{font-size:12px;color:#333;max-width:420px}}
</style></head><body>
<h1>事件卡库 · event-card/1</h1>
<div class="meta">generated {lib.get('generated')} · schema {lib.get('schema')} · 卡片 {len(cards)} 张 ·
口径《事件定位_分析框架_v1.0.md》§2 / 字段字典 vis/事件卡字段字典_v1.json</div>
<table><thead><tr><th>event_id</th><th>规范名</th><th>kind</th><th>level</th><th>status</th>
<th>phase</th><th>impact 方向/弹性/时滞</th><th>置信</th><th>targets</th></tr></thead>
<tbody>{"".join(rows)}</tbody></table>
<!-- CARDS_JSON_BEGIN -->
<script id="cards-json" type="application/json">{json.dumps(cards, ensure_ascii=False)}</script>
<!-- CARDS_JSON_END -->
</body></html>"""
    with open(PAGE, "w", encoding="utf-8") as f:
        f.write(html)
    n = html.count("<tr><td><code>")
    print(f"[OK] 已写 {PAGE}（{n} 行 / 库 {len(cards)} 张，{len(html)}B）")
    if n != len(cards):
        print(f"[FAIL] 行数与卡数不符：{n} vs {len(cards)}")
        return 1
    return 0


# ---------- 自测：3 张正例卡过 validate，5 个反例必被拦 ----------
def _sample_cards():
    base_ok = {
        "schema": SCHEMA, "event_id": "ev_ai_sec_demo", "name": "AI安全（自测）",
        "aliases": ["AI安全"], "kind": "题材", "level": "单板块", "level_weight": 0.8,
        "stage_obs": {"zt_count": 3, "streak_days": 2, "segment_zt": 15, "unavailable": False},
        "phase": "发酵", "tide_stage": "发酵",
        "subjects": [{"scope_kind": "board", "targets": ["board:880xxx"], "direction": "+1",
                      "elasticity": "high", "lag": "即时", "pending_target": None}],
        "impact": {"direction": "+1", "elasticity": "high", "lag": "即时"},
        "direction": "+1",
        "confidence": {"basis": "公告", "level": "中", "ref_required": True},
        "evidence": [{"date": "2026-12-21", "src": "公告", "text": "自测证据", "kind": "direct", "ref": ""}],
        "heat": None,
        "timeline": {"publish_date": "2026-12-21", "duration_days": 5, "planned_window": ["2026-12-21", "2026-12-25"]},
        "relations": [], "root_id": "ev_ai_sec_demo", "derived_of": None, "superseded_by": None,
        "status": "active", "updated": "2026-12-21",
    }
    unknown_ok = {
        "schema": SCHEMA, "event_id": "ev_unknown_demo", "name": "缺数据题材（自测）",
        "aliases": [], "kind": "题材", "level": "行业级",
        "subjects": [{"scope_kind": "board", "targets": [], "pending_target": ["某板块"],
                      "direction": "unknown", "elasticity": "unknown", "lag": "pending"}],
        "impact": {"direction": "unknown", "elasticity": "unknown", "lag": "pending"},
        "direction": "unknown",
        "confidence": {"basis": "unknown", "level": "低", "ref_required": True},
        "evidence": [{"date": "2026-12-21", "src": "事件归类_个股.json", "text": "导入骨架", "ref": ""}],
        "relations": [], "root_id": "ev_unknown_demo", "status": "active", "updated": "2026-12-21",
    }
    style_ok = {
        "schema": SCHEMA, "event_id": "ev_style_demo", "name": "次新股（自测风格）",
        "aliases": ["次新股"], "kind": "风格", "level": "行业级",
        "subjects": [{"scope_kind": "board", "targets": ["style:次新股"], "direction": "unknown",
                      "elasticity": "unknown", "lag": "pending"}],
        "impact": {"direction": "unknown", "elasticity": "unknown", "lag": "pending"},
        "direction": "unknown",
        "confidence": {"basis": "快讯", "level": "低", "ref_required": False},
        "evidence": [{"date": "2026-12-21", "src": "快讯", "text": "自测", "ref": "news-1"}],
        "relations": [], "root_id": "ev_style_demo", "status": "stale", "stale_from": "2026-12-20",
        "updated": "2026-12-21",
    }
    return base_ok, unknown_ok, style_ok


def cmd_selftest(args):
    ok1, ok2, ok3 = _sample_cards()
    ctx = {"ids": {"ev_ai_sec_demo", "ev_unknown_demo", "ev_style_demo", "ev_parent"}, "edge_ids": set()}
    fails = []

    def chk(cond, name):
        print(("  ✓ " if cond else "  ✗ ") + name)
        if not cond:
            fails.append(name)

    for nm, c in (("① 完整题材卡过校验", ok1), ("② 缺数据卡（unknown/pending，无 0/1）过校验", ok2),
                  ("③ 风格卡（style: target）过校验", ok3)):
        er, wa = validate_card(c, dict(ctx, board_ids={"880xxx"}, chain_ids=set()))
        chk(not er, nm + ("" if not er else f" → {er[:2]}"))

    bad1 = dict(ok1); bad1.pop("impact")
    chk(bool(validate_card(bad1, dict(ctx, board_ids={"880xxx"}))[0]), "④ 缺 impact → 拦")
    bad2 = dict(ok1); bad2["impact"] = {"direction": "+1", "elasticity": "high"}   # 缺 lag
    chk(bool(validate_card(bad2, dict(ctx, board_ids={"880xxx"}))[0]), "⑤ impact 缺 lag → 拦")
    bad3 = dict(ok1); bad3["subjects"] = [{"scope_kind": "board", "targets": ["华为"], "direction": "unknown"}]
    chk(bool(validate_card(bad3, dict(ctx, board_ids={"880xxx"}))[0]), "⑥ targets 裸名（非五前缀）→ 拦")
    bad4 = dict(ok1); bad4["confidence"] = {"basis": "股吧", "level": "中", "ref_required": True}
    bad4["evidence"] = [{"date": "2026-12-21", "src": "股吧", "text": "传闻", "ref": "x"}]
    chk(bool(validate_card(bad4, dict(ctx, board_ids={"880xxx"}))[0]), "⑦ 股吧单源却给「中」→ 拦")
    bad5 = dict(ok1); bad5["evidence"] = [{"date": "2026-12-21", "src": "公告", "text": "无 ref"}]
    bad5["confidence"] = {"basis": "公告", "level": "高", "ref_required": True}
    chk(bool(validate_card(bad5, dict(ctx, board_ids={"880xxx"}))[0]), "⑧ 缺 ref 却给「高」→ 拦")
    print(f"[SELFTEST] {'PASS' if not fails else 'FAIL'} — 失败 {len(fails)} 项")
    return 0 if not fails else 1


def main(argv=None):
    ap = argparse.ArgumentParser(description="事件卡库（event-card/1）")
    sub = ap.add_subparsers(dest="cmd", required=True)

    s = sub.add_parser("selftest"); s.set_defaults(func=cmd_selftest)
    v = sub.add_parser("validate"); v.add_argument("--file", default=""); v.set_defaults(func=cmd_validate)
    i = sub.add_parser("import"); i.add_argument("--apply", action="store_true")
    i.add_argument("--date", default=""); i.set_defaults(func=cmd_import)
    l = sub.add_parser("list"); l.add_argument("--kind", default=""); l.add_argument("--status", default="")
    l.set_defaults(func=cmd_list)
    sh = sub.add_parser("show"); sh.add_argument("event_id"); sh.add_argument("--json", action="store_true")
    sh.set_defaults(func=cmd_show)
    st = sub.add_parser("stats"); st.set_defaults(func=cmd_stats)
    pg = sub.add_parser("page"); pg.set_defaults(func=cmd_page)

    args = ap.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
