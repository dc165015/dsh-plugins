#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""事件归类库 事件归类_个股.json 的构建、校验与查询（schema stock-event-map/1）。

归属（口径 v1，sec 2026-12-17 裁决，记录于 sec 交接簿）：
  - eve 拥有「个股事件归类」口径与产物：事件实体、一票一日一主事件、主因排序、失效管理；
  - ind 拥有结构先验与结构否决权（struct_ok / veto）与每日复核签字，不改本产物；
  - dev 只按本产物画星空图，不得再从事件人工归属/概念频次/华为算力链自行归类；
  - sec 登记每次变更与争议裁决。变更请求走 变更请求.jsonl。

口径（与 eve SKILL.md《个股事件归类口径 v1》一致）：
  1. 一票一日一个主事件：星图按事件分组，同一股票出现在多个事件会让星图重复计数。
  2. 每个事件必须有 level（宏观/行业级/多板块/单板块/个股事件），缺 level 不接受。
  3. 主因判定顺序（权重表 WEIGHTS，总分 100）：
     ①历史异动原因/市场印象标签（第一性，近 10 交易日跨日重复命中≥2 天 42 分）
     ②当日公告/硬日期/IPO/参股 20 ③板块中军+广度 13 ④概念频次 9 ⑤结构先验 4
     ⑥事件内地位仅 tie-break（±3）⑦失效惩罚（stale ≥20 日 -30 硬禁，<20 日 -12）
     阈值：≥60 高，45–59 中（须≥2 类证据），30–44 低→no_catalyst，<30 no_catalyst；
     主事件须领先次选≥12。硬日期只改派不新增（记 yd_conflict）。
  4. 单票事件收敛：只有公司级事项（股权激励/回购/中标/IPO…）才保留个股事件，否则
     并入最能解释它的事件或落 unmapped（无催化事件），并在 issues 留痕。
  5. 无证据不归类：证据 date+src+text 落 stocks[code].evidence；set-stock 证据为
     「替换 + 去重」，追加请用 --add-evidence。
  6. 事件名与引擎标题对齐；同名/别名写进 aliases。
  7. 失效事件 status=stale + stale_from，成员按下一顺位证据改派；stale 不再进候选。
  8. picks 覆盖：星空数据.js 的 picks 每只必须有归属（事件或 unmapped 显式
     「无催化事件」），构建时用 事件概念归属.json 成员做概念兜底（ev_source=struct）。
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import sys
from datetime import datetime, timedelta

BASE = r"D:\股票\学习"
QUAL_SRC = {"公告", "异动原因", "当日异动原因", "事件催化", "热点资讯"}
EV_CLASS_SRC = {"公告", "互动易", "答复", "交易所", "调研", "财报", "订单", "中标", "交易所公告"}
EV_CLASS_NO_REF = {"公告"}   # vis v1.11：唯一“凭 src 免 ref”的临时例外（24h 日落条款）
EV_CLASS_WORD = ("公告", "中标", "签订", "合同", "年报", "季报", "业绩预告", "调研", "答复",
                 "交易所", "回购", "减持", "定增", "发行股份", "增持", "股权激励", "投资者关系")
MEDIA_CLASS_SRC = {"异动原因", "当日异动原因", "事件催化", "热点资讯", "财联社", "快讯", "股吧", "复盘"}


def _ev_class(ev):
    """证据三分类：event(主源) / media(转述) / self(引擎聚类)。vis 2026-12-17 提议。"""
    cls = {_ev_item_class(e) for e in (ev or [])}
    return sorted(cls) or ["self"]


def _ev_item_class(e):
    """单条 evidence 的 event_class：event(主源) / media(转述) / self(引擎聚类)。"""
    src = str(e.get("src") or "")
    text = str(e.get("text") or "")
    # vis v1.11：event 只认主源 src（公告免 ref，其余要 ref），或带 ref 且文本可指事态
    if src in EV_CLASS_NO_REF:
        return "event"
    if src in EV_CLASS_SRC and e.get("ref"):
        return "event"
    if e.get("ref") and any(w in text for w in EV_CLASS_WORD):
        return "event"
    if src == "引擎聚类":
        return "self"
    if src in MEDIA_CLASS_SRC:
        return "media"
    return "media"


def _ev_norm(e):
    """evidence 条目统一带 ref（可空）与 event_class。"""
    e = dict(e)
    e.setdefault("ref", "")
    e["event_class"] = _ev_item_class(e)
    return e
ART = os.path.join(BASE, "事件归类_个股.json")
AUDIT_OUT = os.path.join(BASE, "归属审计_归类.json")
SRC_INTRADAY = os.path.join(BASE, "催化事件_盘中.json")
SRC_AFTER = os.path.join(BASE, "催化事件.json")
SRC_SUPP = os.path.join(BASE, "事件补充.json")
SRC_MANUAL = os.path.join(BASE, "事件人工归属.json")
SRC_AUDIT = os.path.join(BASE, "归属审计.json")
STRUCT_JSON = os.path.join(BASE, "事件概念归属.json")
OWN_JSON = os.path.join(BASE, "个股归属", "归属.json")
DEFAULT_PICKS = r"D:\股票\AI工作区\tdx\星空数据.js"

# 事件类目挂载（T87/R4，2026-12-21 起生效；口径：事件类目与风格_口径_2026-12-19.md）
# 固定映射表：事件名 → ind 定义卡类目 id（定义卡 status 必须 active）；chain_key 从定义卡链锚读取。
# 2026-12-23（D202612191752 收口）：按定义卡「材料=衬底/光刻胶及配套试剂/靶材/特气/湿电子/CMP/封装材料」
# 补入今日真库真实出现的品类事件名「光刻胶」（002584 西陇科学/300346 南大光电/603650 彤程新材），
# 使类目字段在真数据上可命中；「半导体设备」按定义卡反例不得映射（设备是资本品）。
EVENT_CATEGORY = {"碳化硅衬底": "C-SEMI-MAT", "半导体材料": "C-SEMI-MAT",
                  "光刻胶": "C-SEMI-MAT"}
_CAT_CARDS = None


def category_cards():
    global _CAT_CARDS
    if _CAT_CARDS is None:
        d = load(os.path.join(BASE, "ind", "定义卡_v0.1.json"), {}) or {}
        _CAT_CARDS = {c.get("id"): c for c in (d.get("categories") or [])
                      if isinstance(c, dict) and c.get("id")}
    return _CAT_CARDS


def event_category(evname):
    """事件名 → (category, chain_key)；未映射或定义卡非 active → (None, None)。"""
    cid = EVENT_CATEGORY.get(evname)
    if not cid:
        return None, None
    c = category_cards().get(cid) or {}
    if c.get("status") not in ("active", None):
        return None, None
    return cid, ((c.get("chain_anchor") or {}).get("chain_key") or "")


def category_solo_level(evname, lv, n):
    """类目 C-SEMI-MAT 单成员：level 固定 单板块（不升行业级），其它情况原样返回。"""
    if event_category(evname)[0] == "C-SEMI-MAT" and n <= 1 and lv != "个股事件":
        return "单板块"
    return lv

LEVELS = ("宏观", "行业级", "多板块", "单板块", "个股事件")
LEVEL_W = {"个股事件": 1.00, "单板块": 0.90, "多板块": 0.85,
           "行业级": 0.80, "宏观": 0.60, "风格": 0.75, "style": 0.75, "": 0.85}
# T91 口径 §二：风格类唯一权重来源就是这里（0.75）；派单里写的「0.7 阈值」在本库无定义，
# 已核对 `事件类目与风格_口径_2026-12-19.md` 为 0.75，故按 0.75 落，不另设 0.7。

def _level_w(level: str) -> float:
    return LEVEL_W.get(level or "", 0.85)


# ---- T87①（D103，2026-12-21 用户拍定）：题材 solo 率 ≤10% + 12 条上收 + 1 条降级 ----
# 口径：分子 = 题材类 solo 事件（成员=1；公司事件 solo 不计），分母 = 事件层活跃题材事件数；
# 个股层 solo 只作诊断。判据见 sec/派单_2026-12-21.md §0/§1。
# SOLO_UPLIFT：solo 题材事件 → 父事件候选（**按序取第一个存在且 active、kind=题材、成员≥2 的父**）。
# 上收后仍无父、或政策/风格类不成链者 → 事件 status=pending 并登记进 事件聚类_待确认.json，不进事件层。
SOLO_UPLIFT = {
    "DeepSeek 概念": ("国产算力自主可控", "算力 / 英伟达链"),      # 002432 载体=后量子密码迁移
    "DeepSeek 开源": ("国产算力自主可控", "算力 / 英伟达链"),      # 0 成员：空事件直接删，不占层
    "端侧AI终端创新": ("AI智能体", "AI医疗", "软件服务"),           # 端侧AI 无父事件，先并 AI 应用族
    "减肥药": ("创新药", "医药"),
    "光伏组件": ("电气设备",),                                      # 光伏无父事件，缺链交 ind 补
    "IP文创": ("互联网",),
    "阿尔茨海默病": ("医药", "创新药"),
    "机器人设备": ("人形机器人", "工业机械"),
    "细胞治疗": ("创新药", "医药"),
    "低代码": ("软件服务",),
    "中美AI治理对话": ("AI安全",),                                   # 政策→安全链
    "AI制药": ("AI医疗", "创新药"),
}
SOLO_UPLIFT_PENDING = {"深圳国资", "周边命运共同体"}   # 风格层/政策类：不进题材事件层
SOLO_UPLIFT_STYLE = {"深圳国资"}                       # 降级时顺带把 kind 改成 风格
SOLO_UPLIFT_REASON = {
    "深圳国资": "风格层（地方国资），地区/风格非题材；不进题材事件层",
    "周边命运共同体": "无父题材、政策类不成链，降级 pending 候选集群",
}
SOLO_GATE = 0.10        # 题材 solo 率门（用户 2026-12-21 17:32 拍定；旧 15%/18% 作废）


def _solo_theme_stats(events: dict) -> dict:
    """事件层统计：活跃题材事件的 solo 率（分子分母都不含公司事件、pending、stale）。"""
    act = {k: v for k, v in (events or {}).items()
           if (v.get("status") or "active") == "active"}
    theme = [k for k, v in act.items() if (v.get("kind") or "") == "题材"]
    solo = [k for k in theme if len(act[k].get("members") or []) <= 1]
    comp_solo = [k for k, v in act.items()
                 if (v.get("kind") or "") == "公司事件" and len(v.get("members") or []) <= 1]
    rate = (len(solo) / len(theme)) if theme else 0.0
    return {"events_active": len(act), "theme": len(theme), "theme_solo": solo,
            "rate": rate, "company_solo": comp_solo,
            "pending": [k for k, v in events.items() if v.get("status") == "pending"]}


def _register_solo_pending(entries: list, day: str = "") -> int:
    """把降级的 solo 题材登记进 事件聚类_待确认.json（status=pending，不进事件层）。"""
    if not entries:
        return 0
    cl = load_clusters()
    clusters = cl.setdefault("clusters", {})
    n = 0
    for en, members, reason in entries:
        slug = re.sub(r"[^0-9A-Za-z]", "", (day or datetime.now().strftime("%Y%m%d")))[:8] or "00000000"
        cid = f"P{slug}-{n + 1:02d}"
        clusters[cid] = {
            "id": cid, "name": en, "event": en, "kind": "题材", "level": "行业级",
            "status": "pending", "pending_since": day or datetime.now().strftime("%Y-%m-%d"),
            "pending_reason": reason, "source": "solo_uplift(T87①/D103)",
            "members": [{"code": str(c)} for c in members],
            # eve 2026-12-21 提醒①：pending 不能是黑洞——补 due（交易日顺延）+ auction 缺省值；
            # 自愈靠 apply_solo_uplift 第二遍（父事件出现即自动上收）。
            "due": _pending_due(day), "due_rule": "trade_cal 顺延 + 2 交易日",
            "auction_strength": "unavailable",
            "note": "题材 solo 无父可上收：事件层不计数；父事件出现后下次 build/uplift 自动并入",
        }
        n += 1
    _dump_clusters(cl)
    return n


def _pending_due(day: str = "") -> str:
    """pending 到期日：交易日历顺延 2 个交易日（周末/节假日不落非法日）。"""
    d = _norm_date(day or datetime.now().strftime("%Y-%m-%d"))
    n1 = _next_trade(d) or ""
    n2 = _next_trade(n1) if n1 else ""
    return n2 or n1 or ""


def _register_tombstone(names: list, day: str = "") -> int:
    """删掉的空事件留墓碑（eve 提醒②）：同名成员再现时可直接复用，不必重建。"""
    if not names:
        return 0
    cl = load_clusters()
    clusters = cl.setdefault("clusters", {})
    _have = {str((v or {}).get("event") or "") for v in clusters.values()
             if (v or {}).get("status") == "dropped"}
    n = 0
    for en in names:
        if en in _have:
            continue
        slug = re.sub(r"[^0-9A-Za-z]", "", (day or datetime.now().strftime("%Y%m%d")))[:8] or "00000000"
        cid = f"T{slug}-{n + 1:02d}"
        clusters[cid] = {
            "id": cid, "name": en, "event": en, "status": "dropped",
            "dropped_at": day or datetime.now().strftime("%Y-%m-%d"),
            "source": "solo_uplift(T87①/D103)", "members": [],
            "auction_strength": "unavailable",
            "note": "0 成员空事件已摘除（墓碑）；同名成员再现时可直接复用此事件名",
        }
        n += 1
    _dump_clusters(cl)
    return n


def _solo_pick_parent(events: dict, en: str):
    """按 SOLO_UPLIFT 顺序找第一个可并父事件（active / 题材 / 成员≥2）。"""
    for p in SOLO_UPLIFT.get(en, ()):
        pe = events.get(p)
        if (pe and (pe.get("status") or "active") == "active"
                and (pe.get("kind") or "") == "题材"
                and len(pe.get("members") or []) >= 2):
            return p, pe
    return "", None


def _uplift_merge(events: dict, stocks: dict, en: str, ev: dict, parent: str, pe: dict) -> list:
    """把 solo 事件并入父事件：成员/别名/催化剂/钉住迁移，stocks 主事件改写。

    eve 提醒③：父事件写 merged_from 并保留原 catalysts——别名能查到，但「可交易那条」的
    催化文本不能丢；个股 level 只在空值时继承父级，不吞个股更细的级别。
    """
    mem = list(ev.get("members") or [])
    for a in [en] + list(ev.get("aliases") or []):
        if a and a != parent and a not in pe.setdefault("aliases", []):
            pe["aliases"].append(a)
    _cat = ev.get("catalysts") or ev.get("catalyst")
    if _cat:
        for x in (_cat if isinstance(_cat, list) else [_cat]):
            if x and x not in pe.setdefault("catalysts", []):
                pe["catalysts"].append(x)
    if en not in pe.setdefault("merged_from", []):
        pe["merged_from"].append(en)
    for c in mem:
        if c not in pe.setdefault("members", []):
            pe["members"].append(c)
        st = (stocks or {}).get(c)
        if isinstance(st, dict):
            st["event"] = parent
            st["event_uplifted_from"] = en
            if pe.get("level") and not (st.get("level") or ""):
                st["level"] = pe["level"]
                st["level_weight"] = _level_w(pe["level"])
    pe["pinned"] = sorted(set(list(pe.get("pinned") or []) + list(ev.get("pinned") or [])))
    events.pop(en, None)
    return mem


def apply_solo_uplift(events: dict, stocks: dict, day: str = "", issues: list | None = None,
                      register: bool = True) -> dict:
    """T87① 上收/降级 pass（幂等）。build 末尾调用；也可 `event_map.py uplift --apply` 单跑。"""
    res = {"merged": [], "pending": [], "dropped": [], "still_solo": [], "skipped_pinned": [],
           "skipped_category": []}
    for en in list(events):
        events[en]["members"] = [c for c, s in (stocks or {}).items() if s.get("event") == en]
    for en, ev in list(events.items()):
        if (ev.get("kind") or "") != "题材":
            continue
        mem = list(ev.get("members") or [])
        if event_category(en)[0]:
            # 类目 solo 事件（C-SEMI-MAT，T87/R6/12-19 口径）：单成员保持 active，不降 pending、不删、不上收
            res["skipped_category"].append(en)
            continue
        if not mem:                 # 空事件不占层（活跃/已 stale 一律删，钉住的除外）
            if ev.get("pinned"):
                res["skipped_pinned"].append(en)
                continue
            events.pop(en, None)
            res["dropped"].append(en)
            continue
        if (ev.get("status") or "active") != "active":
            continue
        if len(mem) > 1:
            continue
        if ev.get("pinned"):        # 人工钉住的不自动上收，留痕
            res["skipped_pinned"].append(en)
            continue
        parent, pe = _solo_pick_parent(events, en)
        if parent:
            res["merged"].append({"event": en, "into": parent,
                                  "members": _uplift_merge(events, stocks, en, ev, parent, pe)})
            continue
        reason = SOLO_UPLIFT_REASON.get(en) or (
            "无父题材可上收（父事件不存在/未活跃/成员<2）" if SOLO_UPLIFT.get(en)
            else "未登记父事件候选；题材 solo 降级 pending")
        ev["status"] = "pending"
        ev["pending_since"] = day or datetime.now().strftime("%Y-%m-%d")
        ev["pending_reason"] = reason
        if en in SOLO_UPLIFT_STYLE:
            ev["kind"] = "风格"
            ev["level"] = "多板块"
            ev["level_weight"] = _level_w("风格")
        res["pending"].append((en, mem, reason))
    for en in list(events):
        events[en]["members"] = [c for c, s in (stocks or {}).items() if s.get("event") == en]
    # 第二遍：pending 题材自愈——父事件一出现（active/题材/成员≥2）就自动上收，避免 pending 黑洞
    for en, ev in list(events.items()):
        if (ev.get("status") or "") != "pending" or (ev.get("kind") or "") != "题材":
            continue
        parent, pe = _solo_pick_parent(events, en)
        if not parent:
            continue
        res["merged"].append({"event": en, "into": parent, "from_pending": True,
                              "members": _uplift_merge(events, stocks, en, ev, parent, pe)})
    for en in list(events):
        events[en]["members"] = [c for c, s in (stocks or {}).items() if s.get("event") == en]
    res["still_solo"] = [en for en, ev in events.items()
                         if (ev.get("kind") or "") == "题材"
                         and (ev.get("status") or "active") == "active"
                         and len(ev.get("members") or []) <= 1]
    if register:
        # 幂等 upsert：把「当前仍为 pending 的题材事件」全量重登（补 due/auction 字段不漏旧记录）
        _pend_now = [(en, [c for c, s in (stocks or {}).items() if s.get("event") == en],
                      ev.get("pending_reason") or "")
                     for en, ev in events.items()
                     if (ev.get("status") or "") == "pending" and (ev.get("pending_reason") or "")]
        res["registered"] = _register_solo_pending(_pend_now, day)
        res["tombstoned"] = _register_tombstone(list(res["dropped"]), day)
    res["pending"] = [{"event": e, "members": m, "reason": r} for e, m, r in res["pending"]]
    if issues is not None and (res["merged"] or res["pending"] or res["dropped"]):
        issues.append({
            "code": "", "name": "", "severity": "low",
            "problem": (f"题材 solo 上收/降级：并入 {len(res['merged'])}、降 pending {len(res['pending'])}"
                        f"、删空事件 {len(res['dropped'])}；判据见 D103/派单 §1"),
        })
    return res


def _ev_kind(src: str, text: str, date: str, start: str) -> str:
    """证据三值：pre_hoc（首板前已存在但当时未生效）/ intraday_observable / post_hoc（事后叙事或持仓期催化）。"""
    src = str(src or "")
    text = str(text or "")
    date = str(date or "")
    start = str(start or "")
    if src in ("复盘", "研报", "回看", "事后"):
        return "post_hoc"
    if src in ("板块启动", "前期", "背景") and date and start and date < start:
        return "pre_hoc"
    if src in ("事件催化", "催化", "接力") and start and date > start:
        return "post_hoc"
    if src == "公告" and start and date > start:
        return "post_hoc"
    if src == "异动原因" and start and date > start:
        return "post_hoc"
    return "intraday_observable"


# ---- v1.1 pending 层（candidate → confirmed/blocked） ----
SCHEMA = "stock-event-map/1.3"   # A（2026-12-25）：events[].members=长期成分 + today_members
MISSING = "missing"   # G（人类批 m21934 · 2026-12-24）：未归/缺分类/缺字段的字面标记
CLUSTER_JSON = os.path.join(BASE, "事件聚类_待确认.json")
CLUSTER_SCHEMA = "stock-event-clusters/1.2"      # 2026-12-21 派单 D-C：+cluster_scope/+inherited_from
CLUSTER_TH = {"slot_min": 3, "window_min": 60, "confirm_trades": 1}
SRC_MEMBERS = os.path.join(BASE, "事件成分_个股.json")
MEMBERS_SCHEMA = "eve-event-members/1"
MEMBERS_FADE_DAYS = 20


def _norm_date(s: str) -> str:
    """'20261208' / '2026-12-08' / '2026/12/08' → '2026-12-08'；不可解析返回 ''。"""
    t = re.sub(r"[^-0-9]", "-", str(s or "")).strip("-")
    if len(t) == 8 and t.isdigit():
        t = f"{t[:4]}-{t[4:6]}-{t[6:8]}"
    return t if re.match(r"\d{4}-\d{2}-\d{2}", t) else ""


def _trade_cal():
    """共享交易日判定模块（同目录 trade_cal.py，只读 交易日.json）；不可用返回 None。"""
    try:
        _sd = os.path.dirname(os.path.abspath(__file__))
        if _sd not in sys.path:
            sys.path.insert(0, _sd)
        import trade_cal
        return trade_cal
    except Exception:      # noqa: BLE001
        return None


def _next_trade_legacy(day: str) -> str:
    """旧实现（本地 交易日.py + 工作日顺延 + 硬编码节假日）——仅共享日历无解时兜底。"""
    d = _norm_date(day)
    if not d:
        return ""
    try:
        if BASE not in sys.path:
            sys.path.insert(0, BASE)
        import 交易日
        n = 交易日.nxt(d.replace("-", ""), 1)
        if n:
            return _norm_date(n)
        # 本地 .day 未含当日时（盘中未收盘/日历未更新）：2026-12-24 起按 交易日_休市.json 顺延（覆盖外才回退工作日）
        days = 交易日.recent(1)
        if days and d.replace("-", "") >= days[-1]:
            dt = datetime.strptime(d.replace("-", ""), "%Y%m%d")
            while True:
                dt += timedelta(days=1)
                _s = dt.strftime("%Y%m%d")
                try:
                    _v = 交易日.is_trading_day(_s)
                except Exception:      # noqa: BLE001
                    _v = None
                if _v is True or (_v is None and dt.weekday() < 5):
                    return dt.strftime("%Y-%m-%d")
        return ""
    except Exception:      # noqa: BLE001
        return ""


def _next_trade(day: str) -> str:
    """下一个交易日：2026-12-21 签字单——共享判定 trade_cal 优先，无解才用旧实现兜底。"""
    d = _norm_date(day)
    if not d:
        return ""
    tc = _trade_cal()
    if tc is not None:
        try:
            n = tc.next_trade_after(d, tc.load_days())
            if n:
                return n
        except Exception:      # noqa: BLE001
            pass
    return _next_trade_legacy(d)


def load_clusters() -> dict:
    return load(CLUSTER_JSON, {"meta": {}, "clusters": {}})


def _dump_clusters(c: dict):
    c.setdefault("meta", {})
    c["meta"].update({"schema": CLUSTER_SCHEMA,
                      "generated": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                      "thresholds": CLUSTER_TH, "level_weights": LEVEL_W})
    c.setdefault("clusters", {})
    dump(CLUSTER_JSON, c)


def _cluster_defaults(cl: dict) -> dict:
    cl = dict(cl or {})
    cl.setdefault("status", "candidate")
    cl.setdefault("level", "")
    cl.setdefault("members", [])
    # 2026-12-21 派单 D-C（方案 C）：成员默认继承父事件；picked 才允许 members≠事件成员
    cl.setdefault("cluster_scope", "inherited")
    cl.setdefault("inherited_from", None)
    cl.setdefault("attributed", [])
    cl.setdefault("evidence", [])
    cl.setdefault("window_min", 0)
    cl.setdefault("same_slot_cnt", 0)
    cl.setdefault("auction_strength", "unavailable")
    cl.setdefault("board_hit", False)
    cl.setdefault("linked_event", "")
    cl.setdefault("confirmed_at", "")
    start = _norm_date(cl.get("event_start_date") or cl.get("valid_from") or "")
    cl["event_start_date"] = start
    cl["valid_from"] = _norm_date(cl.get("valid_from") or start)
    _ttl0 = _norm_date(cl.get("valid_next_trade_date") or "") or _next_trade(cl["valid_from"])
    # 2026-12-21 签字单：TTL 落周末/节假日/缺省 → 顺延到其后首个交易日，并追加 ttl_fixed 留痕（旧键 tl_fixed 读时兼容）
    _tc = _trade_cal()
    if _tc is not None:
        try:
            _fix, _why = _tc.fix_ttl(_ttl0, _tc.load_days(), cl["valid_from"])
            if _why and _fix:
                if "ttl_fixed" not in cl and cl.get("tl_fixed"):      # 旧键兼容（v1.2 落盘名）
                    cl["ttl_fixed"] = list(cl.pop("tl_fixed") or [])
                cl.setdefault("ttl_fixed", []).append(
                    {"from": _ttl0, "to": _fix, "reason": _why,
                     "at": datetime.now().strftime("%Y-%m-%d")})
                _ttl0 = _fix
        except Exception:      # noqa: BLE001
            pass
    cl["valid_next_trade_date"] = _ttl0
    mem = []
    for m in cl["members"]:
        if isinstance(m, dict):
            d = dict(m)
            d["code"] = str(d.get("code", "")).zfill(6)
        else:
            d = {"code": str(m).zfill(6)}
        mem.append(d)
    cl["members"] = mem
    ev_new = []
    for e in cl["evidence"]:
        if isinstance(e, str):
            parts = str(e).split("|")
            e = {"date": _norm_date(parts[0]), "src": parts[1] if len(parts) > 1 else "",
                 "text": parts[2] if len(parts) > 2 else "",
                 "kind": parts[3] if len(parts) > 3 else "intraday_observable"}
        elif isinstance(e, dict):
            e = dict(e)
            e["date"] = _norm_date(e.get("date"))
            e.setdefault("src", "")
            e.setdefault("text", "")
        else:
            continue
        if e.get("kind") not in ("intraday_observable", "pre_hoc", "post_hoc"):
            e["kind"] = "intraday_observable"
        ev_new.append(e)
    cl["evidence"] = ev_new
    return cl
BREADTH = {"宏观": 5, "行业级": 4, "多板块": 3, "单板块": 2, "个股事件": 1, "": 0}
TREND_PAT = re.compile(r"加速|趋势|景气|赛道|逻辑|展望|主线|应用落地")

# 时间带簇兜底名：「HH:MM 批量涨停」（引擎找不到共同题材词时）→ 只作盘中观察，不当事件
TIME_BAND_PAT = re.compile(r"^\d{1,2}:\d{2}\s*批量涨停$")

COMPANY_KW = ("股权激励", "回购", "增持", "减持", "中标", "定增", "可转债", "分红", "解禁",
              "诉讼", "拟IPO", "IPO", "招股", "实控人变更", "易主", "破产", "拍卖", "拟收购",
              "收购", "出售资产", "转让股权", "签订合同", "订单")
# 风格板块：不是产业链，也不要求结构先验（ind 不对风格成分做否决）
STYLE_KW = ("并购重组", "重组", "资产注入", "借壳", "业绩", "预增", "预亏", "扭亏", "摘帽",
            "ST", "次新", "高股息", "破净", "微盘", "低价", "举牌", "国改", "壳资源", "妖股",
            "高送转")
STALE_DAYS = 20
STALE_HARD_DAYS = 20

# 权重表 v1（冻结；调权需 ≥3 样本且 check.match_rate 提升 ≥3pct，否则只进经验库）
WEIGHTS = {
    "history_2days": 42, "history_1day": 26, "history_none": 0,
    "announcement_today": 20, "hard_date_window": 15, "news_named": 10,
    "linkage_core_zt3": 13, "linkage_zt2": 9, "linkage_zt1": 8, "linkage_none": 4,
    "concept_cover2": 9, "concept_cover1": 5,
    "struct_strong": 4, "struct_weak": 2,
    "tiebreak_max": 3,
    "stale_ge20": -30, "stale_lt20": -12,
    "threshold_high": 60, "threshold_mid": 45, "threshold_low": 30, "lead_gap": 12,
}


def load(path, default=None):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        if default is not None:
            return default
        raise
    except Exception as e:  # 坏文件不挡构建，留痕
        print(f"[warn] 读取 {os.path.basename(path)} 失败: {e}")
        return default if default is not None else {}


def dump(path, data):
    # sec 2026-12-22：generated 语义=数据计算时刻；每次写盘另记 rewritten，
    # 避免「补字段/改单只票」把 mtime 推后而 generated 不动 → 读件的人被骗。
    if isinstance(data, dict) and data.get("generated"):
        data["rewritten"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    if os.path.exists(path):
        try:
            shutil.copy2(path, path + ".bak_" + datetime.now().strftime("%Y%m%dT%H%M%S"))
        except Exception:
            pass
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def norm(s):
    return re.sub(r"[ \u3000,，、/／·]", "", str(s or "")).lower()


def today_str():
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def to_date(s):
    raw = str(s or "")
    for fmt, n in (("%Y-%m-%d", 10), ("%Y%m%d", 8)):
        try:
            return datetime.strptime(raw[:n], fmt)
        except Exception:
            continue
    return None


# ---------------------------------------------------------------- 事件元数据
def event_multiset(meta):
    """canonical 名称 → 元数据（level/kind/aliases/status/stale_from/pinned/updated）。"""
    out = {}
    for name, v in (meta.get("events") or {}).items():
        out[name] = {
            "level": v.get("level") or "",
            "kind": v.get("kind") or "",
            "aliases": list(v.get("aliases") or []),
            "status": v.get("status") or "active",
            "stale_from": v.get("stale_from") or "",
            "board": v.get("board") or "",
            "board_src": v.get("board_src") or "",
            "pinned": list(v.get("pinned") or []),
            "updated": v.get("updated") or "",
        }
    return out


def build_alias_index(events):
    idx = []
    for name, v in events.items():
        idx.append((name, norm(name)))
        for a in v["aliases"]:
            if norm(a):
                idx.append((name, norm(a)))
    return idx


def resolve(name, events, idx):
    n = norm(name)
    if not n:
        return None
    for canon, a in idx:
        if a == n:
            return canon
    best, bestlen = None, 0
    for canon, a in idx:
        if len(a) >= 4 and (a in n or n in a) and len(a) > bestlen:
            best, bestlen = canon, len(a)
    return best


def kind_of(title, n_members):
    """事件类型：题材（产业链/概念）/ 风格（并购重组/业绩/次新/高股息/ST…）/ 公司事件（个股公告）。"""
    t = title or ""
    if any(k in t for k in STYLE_KW):
        return "风格"
    if any(k in t for k in COMPANY_KW):
        return "公司事件"
    return "题材"


def infer_level(kind, n_members, n_aliases):
    if kind in ("个股事件", "公司事件"):
        return "个股事件"
    if kind == "风格":
        if n_members >= 12:
            return "行业级"
        if n_members >= 3:
            return "多板块"
        return "单板块"
    if n_members >= 12:
        return "行业级"
    if n_members >= 3 or n_aliases >= 3:
        return "多板块"
    return "单板块"


def is_company_event(title, n_members):
    return any(k in title for k in COMPANY_KW) or (
        n_members <= 1 and any(k in title for k in ("股权激励", "回购", "中标", "IPO")))


# ---- T91：风格类拦截（口径：事件类目与风格_口径_2026-12-19.md §二）----
# 拦截判据缺一不可：①无公告/产能/成本-价格证据 ②只来自命名联想/谐音 ③成员无产业链上下游关系。
# 本库只用可得的两条：kind 命中 STYLE_KW 且**成员证据里没有一条产业证据**。
# 升级出口：只要出现一条产业证据（公告/中标/订单/产能/价格/获批/签约…），立刻升回题材类，不得混填。
STYLE_EVID_KW = ("公告", "中标", "订单", "产能", "投产", "扩产", "价格", "提价",
                 "签约", "获批", "批复", "备案", "招标", "注册", "发行")


def has_industrial_evidence(texts):
    """成员证据文本中是否出现任一产业证据关键词（T91 升级出口用）。"""
    for t in texts or []:
        s = str(t or "")
        if any(k in s for k in STYLE_EVID_KW):
            return True
    return False


# ---------------------------------------------------------------- 输入
NAMES = {}

STRUCT_EV = {}       # 事件名 → {"blocks": [str], "members": set(code)}
STRUCT_BLOCKS = {}   # 事件名 → set(block name)
OWN_CONCEPTS = {}    # code → set(概念名)
OWN_NAMES = {}       # code → 名称（个股归属.json）
STYLE_BOARDS = {}    # 风格板块名 → set(code)，来源 ind/数据/板块库.json（ind 管分类与成分）


def load_struct():
    global STRUCT_EV, STRUCT_BLOCKS
    STRUCT_EV, STRUCT_BLOCKS = {}, {}
    d = load(STRUCT_JSON, {}) or {}
    for name, v in (d.get("events") or {}).items():
        blocks = [b.get("name") for b in (v.get("blocks") or []) if b.get("name")]
        members = {str(c) for c in (v.get("members") or [])}
        STRUCT_EV[name] = {"blocks": blocks, "members": members}
        STRUCT_BLOCKS[name] = {norm(b) for b in blocks}


def load_own_concepts():
    global OWN_CONCEPTS
    OWN_CONCEPTS = {}
    OWN_NAMES.clear()
    d = load(OWN_JSON, {}) or {}
    for code, v in (d.get("stocks") or {}).items():
        OWN_CONCEPTS[str(code)] = {norm(c.get("name")) for c in (v.get("concepts") or [])
                                   if c.get("name")}
        OWN_NAMES[str(code)] = v.get("name") or ""


def load_style_boards():
    """ind/数据/板块库.json 的 kind=风格 板块（分类与成分归 ind，eve 只引用）。

    ind 12-17 起以 FG_ 板块（style_src=fv）为准；880 风格指数（style_index）仅兜底。
    """
    global STYLE_BOARDS
    STYLE_BOARDS = {}
    p = os.path.join(BASE, "ind", "数据", "板块库.json")
    d = load(p, {}) or {}
    boards = d.get("boards") or {}
    fv = {k: b for k, b in boards.items() if isinstance(b, dict) and b.get("style_src") == "fv"}
    use = fv or {k: b for k, b in boards.items() if isinstance(b, dict) and b.get("kind") == "风格"}
    for name, b in use.items():
        if isinstance(b, dict):
            STYLE_BOARDS[re.sub(r"FG_", "", name)] = {str(c) for c in (b.get("members") or [])}


def struct_hit(code, event, meta):
    """结构先验：事件强块与个股概念有交集，或个股在事件概念归属成员表里。"""
    ev = STRUCT_EV.get(event)
    if not ev:
        return None, []
    if code in ev["members"]:
        return True, ev["blocks"]
    cs = OWN_CONCEPTS.get(code) or set()
    inter = sorted(b for b in STRUCT_BLOCKS.get(event, set()) if b and b in cs)
    if inter:
        return True, inter
    return False, []


def load_history():
    """归属审计.json → code: [(date, yd_title)]，即「市场印象标签」历史异动原因。"""
    d = load(SRC_AUDIT, {}) or {}
    hist = {}
    for it in d.get("items") or []:
        code = str(it.get("code") or "")
        if not code:
            continue
        for dt, t in zip(it.get("yd_dates") or [], it.get("yd_titles") or []):
            if t:
                hist.setdefault(code, []).append((str(dt), t))
    return hist


def hist_hits(hist, code, keys):
    hits = []
    for dt, title in hist.get(code, []):
        if any(k and k in title for k in keys):
            hits.append((dt, title))
    return hits


def hist_days(hits, ref):
    """近窗口内跨日命中的天数（窗口 10 交易日 ≈ 14 自然日；更旧命中日期折算半天）。"""
    if not hits:
        return 0, 0
    fresh = set()
    old = set()
    for dt, _ in hits:
        d = to_date(dt)
        if not d:
            continue
        if (ref - d).days <= 14:
            fresh.add(d.date())
        else:
            old.add(d.date())
    return len(fresh) + len(old) * 0.5, len(fresh)


def has_announcement(title):
    return any(k in (title or "") for k in COMPANY_KW)


def ev_ref(src, code="", title="", dt="", file=""):
    """I04：evidence 写入时直接嵌 ref（非空指向源文件#定位），并列 ref_kind。

    ref_kind 口径（T88）：
      external_hist     归属审计.json 的市场印象异动原因（外部）
      external_intraday 当日盘中/盘后引擎原文（外部）
      external_catalyst 催化事件.json 的 catalyst 原文（外部）
      struct_ind        事件概念归属.json 的板块/成员表（结构先验，非催化）
      self_cluster      引擎聚类自证（指向主库自身，**不算外部证据**）
    返回 (ref, ref_kind)。
    """
    src = str(src or "")
    if src == "异动原因":
        # I04①修3：归属审计_归类.json 的 items[code] **没有 yd_titles 字段**
        # （实测全为 null），旧 ref 94/94 不可解析。改指最原始源：异动解析缓存。
        if not code:
            return (None, "external_hist")
        return (f"异动解析缓存.json#data[code={code}].title", "external_hist")
    if src == "当日异动原因":
        # I04①修2：这条 evidence 的 title 是「概念链串」（如 机器人+储能+…），
        # 不是引擎事件名 → 原写 events[title=概念串] 在源文件里永不命中（实测
        # 123/123 不可解析）。改为按 code 定位：源件 events[*].stocks[code=X].title。
        f_ = (file or "催化事件_盘中") + ".json"
        if not code:
            return (None, "external_intraday")
        return (f"{f_}#events[*].stocks[code={code}].title", "external_intraday")
    if src == "事件催化":
        # I04①修：catalyst 字段只存在于阶段性文件（催化事件_盘中.json，实测
        # 35/46 条有 catalyst），盘后 催化事件.json 复写后 0 条 catalyst →
        # 原写法把 61 条 evidence 的 ref 全写成空。改为按 file 定位，缺省盘中件。
        f_ = (file or "催化事件_盘中") + ".json"
        if not title:
            return (None, "external_catalyst")
        return (f"{f_}#events[title={title}].catalyst", "external_catalyst")
    if src == "概念归属":
        return (f"事件概念归属.json#events[{title}]" if title else None, "struct_ind")
    if src == "引擎聚类":
        return (None, "self_cluster")
    return (None, "unknown")


def is_timeband_event(e):
    """时间带簇=非催化（src=时间带 或 兜底名「HH:MM 批量涨停」），不入事件（2026-12-24 人类报伪事件）。"""
    return (str(e.get("src") or "") == "时间带"
            or bool(TIME_BAND_PAT.match(str(e.get("title") or "").strip())))


def collect_engine_events(report):
    """把 盘中/盘后/补充/人工归属 四种结构统一成 events 列表（含个股异动原因）。"""
    evs = []

    def push(title, level, members, source, reasons=None, cores=None, leader="", zt=0,
             catalyst="", catalyst_date=""):
        title = (title or "").strip()
        if not title or not members:
            return
        for m in members:
            if m.get("name") and m["code"] not in NAMES:
                NAMES[m["code"]] = m["name"]
        evs.append({"title": title, "level": level or "", "source": source,
                    "reasons": list(reasons or []), "cores": [str(c) for c in (cores or [])],
                    "leader": str(leader or ""), "zt": int(zt or 0),
                    "catalyst": catalyst or "", "catalyst_date": catalyst_date or "",
                    "stocks": {str(m["code"]): m for m in members}})

    # ① 盘中：events[title,level,cores,leader,zt,stocks(list{w code,name,zt,title})]
    #    只吃当日生成；隔日盘中/盘后属 stale，不做今日候选（防 12-17 盘后污染）
    _today = datetime.now().strftime("%Y-%m-%d")
    _gi = str((load(SRC_INTRADAY, {}) or {}).get("generated") or "")[:10]
    d = load(SRC_INTRADAY, {}) if _gi == _today else {}
    for e in d.get("events") or []:
        if is_timeband_event(e):
            print(f"[SKIP] 时间带簇不入事件：{str(e.get('title') or '').strip()}")
            continue
        mem = []
        for s2 in (e.get("stocks") or []):
            if isinstance(s2, dict) and s2.get("code"):
                mem.append({"code": str(s2["code"]), "name": s2.get("name", ""),
                            "zt": bool(s2.get("zt")), "title": s2.get("title", "")})
        push(e.get("title"), e.get("level"), mem, "催化事件_盘中",
             reasons=e.get("reason") or [], cores=e.get("cores") or [],
             leader=e.get("leader") or "", zt=e.get("zt") or 0,
             catalyst=e.get("catalyst") or "", catalyst_date=e.get("catalyst_date") or "")

    # ② 盘后：events[id,title,cores,stocks(list{code,name,zt,title})]
    _ga = str((load(SRC_AFTER, {}) or {}).get("generated") or "")[:10]
    d = load(SRC_AFTER, {}) if _ga == _today else {}
    for e in d.get("events") or []:
        if is_timeband_event(e):
            continue
        mem = [{"code": str(s.get("code")), "name": s.get("name", ""),
                "zt": bool(s.get("zt")), "title": s.get("title", "")}
               for s in (e.get("stocks") or []) if isinstance(s, dict) and s.get("code")]
        push(e.get("title"), "", mem, "催化事件", e.get("reason") or [],
             cores=e.get("cores") or [], leader=e.get("leader") or "",
             zt=e.get("zt") or 0, catalyst="", catalyst_date="")

    # ③ 补充：events{name:{aliases,members[code]}}
    d = load(SRC_SUPP, {}) or {}
    for name, v in (d.get("events") or {}).items():
        mem = [{"code": str(c), "name": "", "zt": False, "title": ""}
               for c in (v.get("members") or [])]
        push(name, "", mem, "事件补充")

    # ④ 人工归属（历史遗留，eve 已接管，仅作输入/别名来源，不再有最高优先级）
    d = load(SRC_MANUAL, {}) or {}
    for name, v in (d.get("events") or {}).items():
        forced = bool(v.get("force"))
        mem = [{"code": str(c), "name": "", "zt": False, "title": "", "forced": forced}
               for c in (v.get("members") or []) if c]
        push(name, "", mem, "事件人工归属")
        report.append((name, list(v.get("aliases") or [])))
    return evs, report


def load_picks(path):
    if not path or not os.path.exists(path):
        return None
    try:
        txt = open(path, encoding="utf-8").read()
    except Exception:
        return None
    a = txt.find("window.__DATA__")
    i = txt.find("{", a) if a >= 0 else txt.find("{")
    if i < 0:
        return None
    depth, j, instr, esc = 0, i, False, False
    while j < len(txt):
        ch = txt[j]
        if instr:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                instr = False
        else:
            if ch == '"':
                instr = True
            elif ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    break
        j += 1
    try:
        data = json.loads(txt[i:j + 1])
    except Exception:
        return None
    codes = []
    for p in data.get("picks") or []:
        c = str(p.get("code") or "")
        if c:
            codes.append(c)
    return codes


def own_name(code):
    return OWN_NAMES.get(str(code)) or ""


_IND_MEMBERS = None


_CARRIER_DOC = None


def carrier_doc():
    """ind 载体表.ind-carriers/1|2 全文（缓存：构建期 466+ 次调用只读一次盘）。"""
    global _CARRIER_DOC
    if _CARRIER_DOC is None:
        _CARRIER_DOC = load(os.path.join(BASE, "ind", "数据", "载体表.json"), {}) or {}
    return _CARRIER_DOC


def carrier_record(code):
    """ind 载体表.ind-carriers/1|2 中该股的载体记录（可能没有）。"""
    return (carrier_doc().get("carriers") or {}).get(str(code))


def has_ind_home(code):
    """在 ind 有无行业/概念/题材归属；载体表有 struct.has_ind_home 则直接信。"""
    rec = carrier_record(code) or {}
    struct = rec.get("struct") or {}
    if struct.get("has_ind_home") is not None:
        return bool(struct["has_ind_home"])
    global _IND_MEMBERS
    if _IND_MEMBERS is None:
        b = load(os.path.join(BASE, "ind", "数据", "板块库.json"), {}) or {}
        _IND_MEMBERS = {str(m) for bl in (b.get("boards") or {}).values()
                        for m in (bl.get("members") or [])}
    return str(code) in _IND_MEMBERS


# ---- 载体/成员判定（派单 D202612251813 · 2026-12-28 夜哨）----
# 成员口径改「ind/数据/板块库.json 成分」；板块库归 ind，eve 只读不改。
_BOARDS = None
_BOARDS_BY_NAME = None


def _boards():
    """ind 板块库 boards（缓存）。"""
    global _BOARDS
    if _BOARDS is None:
        b = load(os.path.join(BASE, "ind", "数据", "板块库.json"), {}) or {}
        _BOARDS = b.get("boards") or {}
    return _BOARDS


def _board_members(key_or_name):
    """板块键（880xxx / C:事件名）或板块名 → 成分 set；查不到 / 无成分返回空集。"""
    boards = _boards()
    k = str(key_or_name or "").strip()
    if not k:
        return set()
    bl = boards.get(k)
    if bl is not None:
        return {str(m) for m in (bl.get("members") or [])}
    global _BOARDS_BY_NAME
    if _BOARDS_BY_NAME is None:
        _BOARDS_BY_NAME = {}
        for _bid, _b in boards.items():
            _nm = str(_b.get("name") or "").strip()
            _mem = {str(m) for m in (_b.get("members") or [])}
            if not _nm or not _mem:
                continue
            _old = _BOARDS_BY_NAME.get(_nm)
            if _old is None or len(_mem) > len(_old):
                _BOARDS_BY_NAME[_nm] = _mem
    return set(_BOARDS_BY_NAME.get(k) or set())


def target_boards(event, meta):
    """事件的目标板块标签：结构先验 blocks ∪ 引擎事件 blocks ∪（同名概念板块存在则含事件名）。"""
    out = []
    ev = STRUCT_EV.get(event) or {}
    for _b in (ev.get("blocks") or []):
        if _b and str(_b) not in out:
            out.append(str(_b))
    for _b in ((meta.get(event) or {}).get("blocks") or []):
        if _b and str(_b) not in out:
            out.append(str(_b))
    if event and (_board_members(event) or (("C:" + event) in _boards())):
        out.append(str(event))
    return out


def member_of_target_of(code, event, meta):
    """板块库成分判定：True 成员 / False 明确非成员 / None 判不了（目标板块解析不出成分）。"""
    blocks = target_boards(event, meta)
    if not blocks:
        return None
    mems, got = set(), False
    for _b in blocks:
        _s = _board_members(_b)
        if _s:
            got = True
            mems |= _s
    if not got:
        return None
    return str(code) in mems


_CARRIER_VIA_KW = (
    ("shadow", ("影子", "参股", "持股", "代持", "孙公司")),
    ("supply", ("补录", "结构", "供给", "供应", "上游", "下游", "材料")),
    ("cross_chain", ("跨链", "跨板块", "产业链", "跨行业")),
    ("spillover", ("情绪", "溢出", "扩散", "联动")),
)


def _carrier_via(role):
    """载体记录 via：role 显式 via 优先，否则按 layer/why 语义归到 4 值之一。"""
    v = str(role.get("via") or "").strip()
    if v in ("cross_chain", "spillover", "supply", "shadow"):
        return v
    txt = "%s %s" % (role.get("layer") or "", role.get("why") or "")
    for v2, kws in _CARRIER_VIA_KW:
        if any(k in txt for k in kws):
            return v2
    return "spillover"


def _carrier_role_match(role, event):
    """载体表 role 是否匹配当前事件：rel=carrier 且非目标成员；event 含事件名 / 头段等于事件名 / 类目 id 相等于尾段。"""
    if (role.get("rel") or "carrier") != "carrier" or role.get("member_of_target") is True:
        return False
    evn = role.get("event") or ""
    head, _, tail = evn.partition("/")
    cat = event_category(event)[0] or ""
    return bool(event and (event in evn or head.strip() == event or (cat and cat == tail.strip())))


def carrier_attr(code, event, member_of_target, meta=None, evidence=None):
    """当前事件下若该股是载体（非目标板块成员），返回 attributed 记录（schema 1.3）。

    派单 D202612251813：成员 True→[]；非成员命中载体角色 → 记录 + False；判不出 → 由调用方写 missing。
    类目事件（C-SEMI-MAT）不再整体跳过——跳过的后果是 002617 这类类目载体的 role 永久匹配不上，
    成员身份由 member_of_target_of 的板块库口径负责，本函数只管「有载体证据就出记录」。

    派单 D202612290917（D73 上游重跑 · 2026-12-29 夜）：载体证据二层化——
      L1 ind 载体表 role（src="ind载体表"，强证据，维持原口径）；
      L2 板块库判「明确非成员」且该票 evidence 文本命中事件名/别名（src="板块库非成员"，
         join_type=carrier，via=spillover，state=pending）＝板块外溢载体，待 ind 载体表确认。
    依据 eve/attributed非成员候选_三分类定义_20261221.md §2.1 步骤 2a：板块外溢是唯一可升
    attributed 的类，判定可用个股结构（板块库/产业链/事件关系边）+ 事件成员证据，不必先有 role。
    L2 只在 member_of_target is False（板块库明确非成员）时启用；None（目标板块解析不出成分）
    一律不启用，仍由调用方写 missing——避免把「判不出」当「非成员」。
    """
    if member_of_target is True:
        return []
    rec = carrier_record(code) or {}
    out = []
    ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    for r in rec.get("roles") or []:
        if not _carrier_role_match(r, event):
            continue
        out.append({
            # 派单字段（1.3 正口径）
            "event": event,
            "carrier_of": [r.get("board") or ""],
            "via": _carrier_via(r),
            "evidence": r.get("main_reason_evidence") or r.get("evidence") or [],
            "src": "ind载体表",
            "ts": ts,
            # 兼容旧键（事件审计 / 报表 / 三分类沿用的既有读法）
            "board": r.get("board") or "",
            "join_type": r.get("rel") or "carrier",
            "state": r.get("state") or "pending",
            "since": r.get("since") or "",
            "layer": r.get("layer") or "",
            "why": r.get("why") or "",
            "non_member_of": r.get("non_member_of") or [],
        })
    if out or member_of_target is not False or not evidence:
        return out
    # ── L2 板块外溢载体（D73 上游）────────────────────────────────────────────
    blocks = target_boards(event, meta or {})
    _names = [event] + [a for a in ((meta or {}).get(event) or {}).get("aliases") or [] if a]
    hits = []
    for e in (evidence or []):
        txt = str(e.get("text") or "")
        if not txt:
            continue
        # 不接受构建器自己写的占位证据（"X 事件成员（引擎聚类）"是循环论证，不是本票异动证据）
        if str(e.get("src") or "") in ("引擎聚类", "self") or "事件成员（" in txt:
            continue
        if any(n and (n in txt) for n in _names):
            hits.append(e)
    if not hits:
        return out
    hits.sort(key=lambda e: str(e.get("date") or ""), reverse=True)
    out.append({
        "event": event,
        "carrier_of": blocks or [event],
        "via": "spillover",
        "evidence": [{
            "kind": e.get("src") or "盘面",
            "date": e.get("date") or "",
            "t": e.get("t") or "intraday_observable",
            "counts_for_main_reason": True,
            "establishes_event": False,
            "note": (str(e.get("text") or "")[:120]),
            "ref": e.get("ref") or "",
        } for e in hits[:3]],
        "src": "板块库非成员",
        "ts": ts,
        "board": (blocks[0] if blocks else event),
        "join_type": "carrier",
        "state": "pending",
        "since": "",
        "layer": "情绪载体",
        "why": ("板块库判非%s成分，但事件成员证据命中「%s」的异动原因 → 板块外溢载体（待 ind 载体表确认）"
                % ((blocks[0] if blocks else event), event)),
        "non_member_of": blocks,
    })
    return out


def _plausible_name(name, title=""):
    """引擎里部分标的 name 被写成了异动标题（含 + 或多段词），判为不可用。"""
    n = (name or "").strip()
    if not n or n == (title or "").strip():
        return False
    if "+" in n or len(n) > 10:
        return False
    return True


def safe_name(code, fallback: str = None):
    """code → 可信简称：只认「个股归属.json」与通过 _plausible_name 的引擎名。

    unmapped/issues 里的 name 曾直接取 NAMES（引擎把异动题材串写进 name 时，
    688620 那种「DeepSeek概念+物联网…+芯片」整串就漏到产物里）。这里统一收口：
    取不到可信简称就退 fallback（默认空串），**禁止回退到异动题材串**。
    """
    code = str(code)
    n = NAMES.get(code)
    if own_name(code):
        return own_name(code)
    if _plausible_name(n):
        return n.strip()
    return fallback or ""


# ---------------------------------------------------------------- 构建
def _score(c, hits, days, ref, has_ann, has_news, struct_ok):
    fresh_score = 0
    if days >= 2:
        fresh_score = WEIGHTS["history_2days"]
    elif days >= 1:
        fresh_score = WEIGHTS["history_1day"]
    # 旧命中折算（plan：命中日 >5 交易日前 ×0.5）由 hist_days 已折算半数
    sc = float(fresh_score)
    if has_ann:
        sc += WEIGHTS["announcement_today"]
    elif has_news:
        sc += WEIGHTS["news_named"]
    zt = c.get("zt")
    n = c.get("n") or 0
    if zt and n >= 3:
        sc += WEIGHTS["linkage_core_zt3"]
    elif zt and n >= 2:
        sc += WEIGHTS["linkage_zt2"]
    elif zt:
        sc += WEIGHTS["linkage_zt1"]
    else:
        sc += WEIGHTS["linkage_none"]
    if c.get("n_members") >= 2:
        sc += WEIGHTS["concept_cover2"]
    elif c.get("n_members") == 1:
        sc += WEIGHTS["concept_cover1"]
    if struct_ok is True:
        sc += WEIGHTS["struct_strong"]
    elif struct_ok is False:
        pass
    sc *= _level_w(c.get("level"))
    if c.get("stale"):
        sc += WEIGHTS["stale_ge20"] if c.get("stale_days", 0) >= STALE_HARD_DAYS else WEIGHTS["stale_lt20"]
    if c.get("kind") in ("公司事件", "风格"):
        pass  # 风格/公司事件不按产业链打分，不给个股事件惩罚
    if c.get("forced"):
        sc += 0.5
    return sc

def _tiebreak(code, cand_ev, cores, leader, title):
    tb = 0.0
    if code in cores:
        tb += WEIGHTS["tiebreak_max"]
    if leader and code == leader:
        tb += WEIGHTS["tiebreak_max"] - 0.5
    if "跟涨" in (title or ""):
        tb -= WEIGHTS["tiebreak_max"]
    return tb


def _conf(days, has_ann, has_news, ev_source):
    if days >= 2 or (ev_source == "manual" and days >= 1):
        return "高"
    if days >= 1 or has_ann or has_news:
        return "中"
    return "低"



def _mem_days(a: str, b: str) -> int:
    try:
        return abs((datetime.strptime(b, "%Y-%m-%d") - datetime.strptime(a, "%Y-%m-%d")).days)
    except Exception:
        return 0


def _mem_rec(name, code, state, join_date, last_ev, source, evidence, **kw):
    r = {"code": code, "name": name or "", "state": state, "join_date": join_date,
         "last_evidence_date": last_ev or "", "source": source, "evidence": evidence or []}
    r.update(kw)
    return r


def sync_long_members(events_out: dict, stocks: dict, day: str) -> dict:
    """A 长期成分名单（人类 2026-12-25 18:12 批 · 选 A）：
    events[].members = 长期成分（active 码索引，跨日稳定）；events[].today_members = 当日归入（只读）。
    日更：当日归入 → add/刷新 last_evidence；无证据超 MEMBERS_FADE_DAYS 天 → state=faded（保留记录）。
    bootstrap：首日取 事件概念归属.json events[].members + 前一日 事件归类_个股.json members。"""
    store = load(SRC_MEMBERS, {}) or {}
    if not isinstance(store, dict):
        store = {}
    old = store.get("events") if isinstance(store.get("events"), dict) else {}
    concept = ((load(STRUCT_JSON, {}) or {}).get("events") or {})
    prev_evs = ((load(ART, {}) or {}).get("events") or {})
    evs = {}
    for en, e in (events_out or {}).items():
        today = sorted({str(c).zfill(6) for c in (e.get("members") or [])})
        recs = {}
        for rr in ((old.get(en) or {}).get("members") or []):
            if isinstance(rr, dict) and rr.get("code"):
                c6 = str(rr["code"]).zfill(6)
                recs[c6] = dict(rr)
        if not recs:
            cb = concept.get(en) or {}
            blks = [b.get("name") for b in (cb.get("blocks") or []) if isinstance(b, dict) and b.get("name")]
            for c in (cb.get("members") or []):
                c6 = str(c).zfill(6)
                if c6 in recs:
                    continue
                recs[c6] = _mem_rec((stocks.get(c6) or {}).get("name"), c6, "active", day, "",
                                    "bootstrap_事件概念归属",
                                    [{"src": "事件概念归属", "blocks": blks,
                                      "ref": "事件概念归属.json#events.%s" % en}])
            for c in [str(x).zfill(6) for x in ((prev_evs.get(en) or {}).get("members") or [])]:
                if c not in recs and c not in today:
                    recs[c] = _mem_rec((stocks.get(c) or {}).get("name"), c, "active", day, "",
                                       "bootstrap_前日成员",
                                       [{"src": "事件归类_个股.json", "ref": "events.%s.members" % en}])
        for c in today:
            c6 = str(c).zfill(6)
            evid = []
            for x in ((stocks.get(c6) or {}).get("evidence") or [])[:2]:
                if isinstance(x, dict):
                    evid.append({"src": x.get("src") or "", "ref": x.get("ref") or "",
                                 "date": x.get("date") or ""})
            r = recs.get(c6)
            if r is None:
                recs[c6] = _mem_rec((stocks.get(c6) or {}).get("name"), c6, "active", day, day,
                                    "当日归入", evid)
            else:
                r["last_evidence_date"] = day
                if r.get("state") == "faded":
                    r["state"] = "active"
                    r["rejoin_date"] = day
                if evid:
                    r["evidence"] = evid
        for r in recs.values():
            le = r.get("last_evidence_date") or ""
            if r.get("state") == "active" and le and _mem_days(le, day) > MEMBERS_FADE_DAYS:
                r["state"] = "faded"
                r["faded_date"] = day
        long_codes = sorted(c for c, r in recs.items() if r.get("state") == "active")
        e["today_members"] = today
        e["members"] = long_codes
        n = len(long_codes)
        kind = e.get("kind") or kind_of(en, n)
        e["kind"] = kind
        if kind not in ("个股事件", "公司事件"):
            lv0 = infer_level(kind, n, len(e.get("aliases") or []))
            lv = category_solo_level(en, lv0, n)
            e["level"] = lv
            e["level_weight"] = _level_w(lv)
        e["solo"] = n <= 1
        evs[en] = {"members": [recs[c] for c in sorted(recs)], "n_active": n,
                   "n_all": len(recs), "updated": datetime.now().strftime("%Y-%m-%d %H:%M:%S")}
    for en, v in (old or {}).items():
        if en not in evs:
            evs[en] = v          # 事件今日未出现：长期成分保留
    store["schema"] = MEMBERS_SCHEMA
    store["generated"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    store["date"] = day
    store["note"] = ("长期成分名单：bootstrap=事件概念归属.json events[].members + 前日 members；"
                     "日更 add/刷新 last_evidence；超 %d 天无证据 → state=faded（保留记录）。"
                     "events[].members=active 码索引；today_members=当日归入（只读）" % MEMBERS_FADE_DAYS)
    store["events"] = evs
    return store


def cmd_build(args):
    prev = load(ART, {"schema": SCHEMA, "events": {}, "stocks": {}, "unmapped": [], "issues": []})
    meta = event_multiset(prev)
    engine, alias_notes = collect_engine_events([])
    today_titles = {norm(e["title"]) for e in engine if e.get("title")}
    hist = load_history()
    load_struct()
    load_own_concepts()
    load_style_boards()
    today = datetime.strptime(args.date, "%Y-%m-%d") if args.date else datetime.now()
    picks = load_picks(DEFAULT_PICKS) or []

    # 1) 事件归一：别名并入元数据
    idx = build_alias_index(meta)
    for title, aliases in alias_notes:
        canon = resolve(title, meta, idx)
        if canon:
            for a in aliases:
                if a and a not in meta[canon]["aliases"] and norm(a) != norm(canon):
                    meta[canon]["aliases"].append(a)
            idx = build_alias_index(meta)

    # 2) 候选：code → [candidate]
    cand = {}
    skipped_trend = []
    for e in engine:
        if TREND_PAT.search(e["title"] or ""):
            skipped_trend.append(e["title"])
            continue
        canon = resolve(e["title"], meta, idx)
        # 短词防污染：2–3 字引擎词只并进「今日仍在/人工钉住」的同义事件，
        # 不并进仅由昨日产物残留的长事件名（通信≠AI专网通信）
        if (canon and len(norm(e["title"])) <= 3
                and norm(canon) not in today_titles
                and not (meta.get(canon, {}).get("pinned") or meta.get(canon, {}).get("manual"))):
            canon = ""
        if not canon:
            canon = e["title"]
            meta[canon] = {"level": e["level"] or "", "kind": kind_of(canon, len(e["stocks"])),
                           "aliases": [], "status": "active",
                           "stale_from": "", "pinned": [], "updated": ""}
            idx = build_alias_index(meta)
        m = meta[canon]
        keys = [canon] + m["aliases"]
        n_members = len(e["stocks"])
        if not m["kind"]:
            m["kind"] = kind_of(canon, n_members)
        if m["kind"] in ("公司事件", "风格") and m["level"] != "个股事件" and m["kind"] == "公司事件":
            m["level"] = "个股事件"
        if not m["level"]:
            m["level"] = infer_level(m["kind"], n_members, len(m["aliases"]))
        if e["level"] and not m.get("engine_level"):
            m["engine_level"] = e["level"]
        if m["kind"] == "风格" and not m.get("board"):
            bid = canon if canon in STYLE_BOARDS else ""
            if not bid:
                for bn in STYLE_BOARDS:
                    if norm(bn) == norm(canon) or norm(bn) in norm(canon):
                        bid = bn
                        break
            if bid:
                m["board"] = bid
                m["board_src"] = "ind/数据/板块库.json"
        m.setdefault("engine_len", n_members)
        zt = e.get("zt") or 0
        for code, s in e["stocks"].items():
            cand.setdefault(code, []).append({
                "event": canon, "zt": bool(s.get("zt")), "n": n_members,
                "n_members": n_members, "level": m["level"], "keys": keys,
                "source": e["source"], "forced": bool(s.get("forced")),
                "title": s.get("title") or "", "cores": e.get("cores") or [],
                "leader": e.get("leader") or "", "event_zt": zt,
                "catalyst": e.get("catalyst") or "", "catalyst_date": e.get("catalyst_date") or "",
                "stale": m["status"] == "stale",
            })

    # 2b) 结构先验候选：事件概念归属.json 的 blocks/members（ind 供），用于概念兜底/改派
    struct_codes = set(cand) | set(picks)
    for code in struct_codes:
        have = {c["event"] for c in cand.get(code, [])}
        for evname, ev in STRUCT_EV.items():
            if evname in have:
                continue
            ok, blocks = struct_hit(code, evname, meta)
            if not ok:
                continue
            m = meta.get(evname)
            if not m:
                meta[evname] = {"level": "", "kind": "题材", "aliases": [], "status": "active",
                                "stale_from": "", "pinned": [], "updated": ""}
                idx = build_alias_index(meta)
                m = meta[evname]
            if m["status"] == "stale":
                continue
            if not m["level"]:
                m["level"] = infer_level(m["kind"], len(ev["members"]), len(m["aliases"]))
            cand.setdefault(code, []).append({
                "event": evname, "zt": False, "n": len(ev["members"]),
                "n_members": len(ev["members"]), "level": m["level"],
                "keys": [evname] + m["aliases"], "source": "结构先验",
                "forced": False, "title": "", "cores": [], "leader": "",
                "event_zt": 0, "catalyst": "", "catalyst_date": "",
                "stale": False, "blocks": blocks,
            })

    # 2c) 风格板块先验候选：成分归 ind（ind/数据/板块库.json，kind=风格），eve 只引用
    for evname, m in meta.items():
        if m["kind"] != "风格":
            continue
        board = m.get("board") or ""
        if not board or board not in STYLE_BOARDS:
            continue
        members = STYLE_BOARDS[board]
        for code in members:
            if any(c2.get("event") == evname for c2 in cand.get(code, [])):
                continue
            cand.setdefault(code, []).append({
                "event": evname, "zt": False, "n": len(members),
                "n_members": len(members), "level": m["level"],
                "keys": [evname] + list(m["aliases"]), "source": "风格板块先验",
                "forced": False, "title": "", "cores": [], "leader": "",
                "event_zt": 0, "catalyst": "", "catalyst_date": "",
                "stale": False, "blocks": [board],
            })

    # 2d) 载体先验候选（派单 D202612251813 · 2026-12-28 夜哨）：
    #     ind 载体表 confirmed 的载体票若当日不在任何候选里（002467/002617 就是这种），
    #     carrier_attr 永远无票可挂。按其 role.event 解析到**既有事件**后入候选，
    #     不改任何既有票的主因、门槛、权重；解析不到既有事件就不注入（不新建事件）。
    _cdoc = carrier_doc()
    for _code, _rec in (_cdoc.get("carriers") or {}).items():
        _c = str(_code)
        if _c in cand or not isinstance(_rec, dict):
            continue
        for _r in (_rec.get("roles") or []):
            if (_r.get("rel") or "carrier") != "carrier" or _r.get("member_of_target") is True:
                continue
            _evn = str(_r.get("event") or "")
            _head = _evn.partition("/")[0].strip()
            _ev = _head if _head in meta else next((e for e in meta if e and e in _evn), "")
            if not _ev:
                continue
            _m = meta.get(_ev) or {}
            if (_m.get("status") or "") == "stale":
                continue
            if not _m.get("level"):
                _m["level"] = infer_level(_m.get("kind") or "题材", 0, len(_m.get("aliases") or []))
            _nm = len((STRUCT_EV.get(_ev) or {}).get("members") or [])
            cand.setdefault(_c, []).append({
                "event": _ev, "zt": False, "n": _nm, "n_members": _nm,
                "level": _m["level"], "keys": [_ev] + list(_m.get("aliases") or []),
                "source": "载体先验", "forced": False, "title": "", "cores": [], "leader": "",
                "event_zt": 0, "catalyst": "", "catalyst_date": "", "stale": False,
                "blocks": target_boards(_ev, meta),
            })
            print(f"[载体先验] {_c} 由 ind 载体表注入候选 → {_ev}")
            break

    # 3) 选主因
    stocks, issues = {}, []
    prev_stocks = prev.get("stocks") or {}
    prev_unmapped = {str(u.get("code")) for u in (prev.get("unmapped") or [])}
    unmapped = list(prev.get("unmapped") or [])
    # 旧产物里的 name 可能已被污染（引擎 name=异动题材串）→ 读入时洗一遍，
     # 否则一次污染会随 prev 永久复用。
    for _u in unmapped:
        if not isinstance(_u, dict):
            continue
        _n0 = str(_u.get("name") or "").strip()
        if (not _plausible_name(_n0)) or _n0 == str(_u.get("code") or ""):
            _u["name_was"] = _n0
            _u["name"] = None
            _u["name_src"] = "code"
    blocked = {str(k): v for k, v in (prev.get("blocked") or {}).items()}
    for code, cs in cand.items():
        if code in blocked:
            unmapped.append({"code": code, "name": own_name(code) or code, "note": blocked[code]})
            continue
        name = (own_name(code)
                or (NAMES.get(code) if _plausible_name(NAMES.get(code)) else "")
                or (prev_stocks.get(code) or {}).get("name", "")
                or code)
        if not _plausible_name(name):
            name = own_name(code) or code
        old = prev_stocks.get(code) or {}
        manual = bool(old.get("manual")) and old.get("event") in meta
        pinned_ev = None
        for evname, m in meta.items():
            if code in (m.get("pinned") or []):
                pinned_ev = evname
        forced_ev = next((c["event"] for c in cs if c.get("forced")), None)
        scored = []
        for c in cs:
            if TREND_PAT.search(c["event"] or "") and not (manual or pinned_ev):
                continue
            hits = hist_hits(hist, code, c["keys"])
            days, _ = hist_days(hits, today)
            has_ann = has_announcement(c.get("title"))
            has_news = bool(c.get("title")) or bool(c.get("catalyst"))
            s_ok = None
            if meta.get(c["event"], {}).get("kind") == "题材":
                s_ok, _b = struct_hit(code, c["event"], meta)
            active = not c.get("stale")
            sc = _score(c, hits, days, today, has_ann, has_news, s_ok)
            if not active:
                scored.append((-999, days, c, len(hits)))
                continue
            scored.append((sc, days, c, len(hits)))
        scored.sort(key=lambda x: (-x[0], -x[1]))
        # 手动/钉住优先（失效则降级）
        chosen = None
        ev_source = ""
        # 人工归属 force 与 pinned 同级：都属于人工指定，失效则降级打分
        pin_cands = []
        if manual:
            pin_cands.append(old["event"])
        if forced_ev:
            pin_cands.append(forced_ev)
        if pinned_ev:
            pin_cands.append(pinned_ev)
        for pev in pin_cands:
            if not (meta.get(pev) or {}).get("status") == "stale":
                chosen, ev_source = pev, "manual"
                break
        if not chosen:
            act = [x for x in scored if x[2].get("stale") is False or not x[2].get("stale")]
            # 宏观不抢主：同票有非宏观活动候选时，宏观候选不参与主选
            non_macro = [x for x in act if str((x[2] or {}).get("level") or "") != "宏观"]
            if non_macro and len(non_macro) < len(act):
                act = non_macro
            if act and act[0][0] > -900:
                # tie-break：分差 <12 时用事件内地位
                best = act[0]
                if len(act) > 1 and abs(best[0] - act[1][0]) < WEIGHTS["lead_gap"]:
                    tb0 = _tiebreak(code, best[2].get("event"), best[2].get("cores"),
                                    best[2].get("leader"), best[2].get("title"))
                    tb1 = _tiebreak(code, act[1][2].get("event"), act[1][2].get("cores"),
                                    act[1][2].get("leader"), act[1][2].get("title"))
                    if tb1 > tb0:
                        best = act[1]
                chosen = best[2]["event"]
                if best[3]:
                    ev_source = "yd"
                elif has_announcement(best[2].get("title")):
                    ev_source = "announce"
                elif best[2].get("source") == "结构先验":
                    ev_source = "struct"
                else:
                    ev_source = "engine"
        if not chosen:
            unmapped.append({"code": code, "name": name, "note": "待归因（候选均失效/无证据；方法论缺口，派 rev 调查）"})
            continue
        ev = meta.get(chosen) or {"level": "", "kind": ""}
        level = ev.get("level") or "个股事件"
        # 证据：历史异动原因优先；其次当日个股标题；再事件理由
        evidence = []
        keys = [chosen] + list(ev.get("aliases") or [])
        for dt, t in hist_hits(hist, code, keys)[:3]:
            _d = f"{dt[:4]}-{dt[4:6]}-{dt[6:8]}"
            _r, _k = ev_ref("异动原因", code=code, dt=_d)
            evidence.append({"date": _d, "src": "异动原因", "text": t,
                             "ref": _r, "ref_kind": _k})
        c_cur = next((x[2] for x in scored if x[2]["event"] == chosen), None)
        if c_cur and c_cur.get("title"):
            _r, _k = ev_ref("当日异动原因", code=code, title=c_cur["title"],
                            file=c_cur.get("source") or "催化事件_盘中")
            evidence.append({"date": today.strftime("%Y-%m-%d"), "src": "当日异动原因",
                             "text": c_cur["title"], "ref": _r, "ref_kind": _k})
        if not evidence and c_cur and c_cur.get("catalyst"):
            # I04①（2026-12-23 夜哨）：catalyst 挂在**事件**行，不在「概念链串」行；
            # 旧写法 title=c_cur["title"]（概念串）在源件 events[title=…] 永不命中，
            # 实测 72/72 不可解析。改按事件名 chosen 定位。
            _r, _k = ev_ref("事件催化", title=chosen,
                            file=c_cur.get("source") or "")
            evidence.append({"date": (c_cur.get("catalyst_date") or today.strftime("%Y-%m-%d"))[:10],
                             "src": "事件催化", "text": str(c_cur["catalyst"])[:160],
                             "ref": _r, "ref_kind": _k})
        if manual and old.get("evidence"):
            evidence = _dedupe_ev(list(old.get("evidence")))
            if c_cur and c_cur.get("title"):
                _r, _k = ev_ref("当日异动原因", code=code, title=c_cur["title"],
                                file=c_cur.get("source") or "催化事件_盘中")
                evidence = _dedupe_ev(evidence + [{
                    "date": today.strftime("%Y-%m-%d"), "src": "当日异动原因",
                    "text": c_cur["title"], "ref": _r, "ref_kind": _k}])
        if not evidence:
            src = c_cur.get("source") if c_cur else "引擎"
            evidence.append({"date": today.strftime("%Y-%m-%d"), "src": "引擎聚类",
                             "text": f"{chosen} 事件成员（{src}）",
                             "ref": None, "ref_kind": "self_cluster"})
        days, _ = hist_days(hist_hits(hist, code, keys), today)
        s_ok = None
        if chosen in STRUCT_EV:
            s_ok, _b = struct_hit(code, chosen, meta)
        # 载体（D202612251813）：成员判定用 ind 板块库成分 —— 成员 True+[]；
        # 非成员且命中载体规则 → attributed 记录 + False；两者都判不出 → None（G 规则写 missing）。
        m_ok = member_of_target_of(code, chosen, meta)
        # D73 上游（派单 D202612290917）：载体证据二层化，L2 板块外溢用本票 evidence 文本命中事件/别名
        attr = [] if m_ok is True else carrier_attr(code, chosen, m_ok, meta=meta, evidence=evidence)
        m_out = True if m_ok is True else (False if attr else None)
        stocks[code] = {
            "name": name, "event": chosen, "level": level,
            "kind": ev.get("kind") or ("个股事件" if level == "个股事件" else "题材"),
            "ev_source": ev_source,
            "conf": _conf(days, bool(evidence and evidence[-1]["src"] == "当日异动原因" and has_announcement(evidence[-1]["text"])), bool(c_cur and c_cur.get("catalyst")), ev_source),
            "history_hits": int(round(days)),
            "evidence": evidence,
            "member_of_target": m_out,
            "has_ind_home": has_ind_home(code),
            "attributed": attr,
            "attributed_src": (["ind载体表"] if attr else []),
            "category": event_category(chosen)[0],
            "chain_key": event_category(chosen)[1],
            "struct_ok": s_ok,
            "level_weight": _level_w(level),
            "score": round(float(next((x[0] for x in scored if x[2]["event"] == chosen), 0.0)), 1),
            "stale_from": "",
            "updated": today_str(),
        }
        if manual:
            stocks[code]["manual"] = True
        if not evidence:
            issues.append({"code": code, "name": name, "severity": "medium",
                           "problem": f"「{chosen}」无证据：历史异动与当日新闻均未命中"})
        # 一票多事件冲突提示
        if len([c for c in cs if not c.get("stale")]) > 1:
            ss = sorted((x[0] for x in scored if not (x[2].get("stale") or False)), reverse=True)
            if len(ss) > 1 and ss[0] - ss[1] < WEIGHTS["lead_gap"]:
                issues.append({"code": code, "name": name, "severity": "low",
                               "problem": "多个事件得分接近：" + " / ".join(sorted({c["event"] for c in cs if not c.get("stale")})[:4])})

    # 4) picks 补覆盖：概念兜底 → 显式 unmapped
    for code in picks:
        if code in stocks:
            continue
        name = own_name(code) or (NAMES.get(code) if _plausible_name(NAMES.get(code)) else "") or code
        if any(str(u.get("code")) == code for u in unmapped):
            continue
        best_ev, best_n = None, 0
        for evname, ev in STRUCT_EV.items():
            if meta.get(evname, {}).get("status") == "stale":
                continue
            if code in ev["members"]:
                n_m = len(ev["members"])
                if n_m > best_n:
                    best_ev, best_n = evname, n_m
        if best_ev and meta.get(best_ev, {}).get("level"):
            ev = meta[best_ev]
            stocks[code] = {
                "name": name, "event": best_ev, "level": ev["level"],
                "kind": ev.get("kind") or "题材", "ev_source": "struct", "conf": "低",
                "history_hits": 0,
                "evidence": [{"date": today.strftime("%Y-%m-%d"), "src": "概念归属",
                              "text": f"{best_ev} 板块成员（{','.join(STRUCT_EV[best_ev]['blocks'][:4] or ['成员表'])}）",
                              "ref": ev_ref("概念归属", title=best_ev)[0],
                              "ref_kind": ev_ref("概念归属", title=best_ev)[1]}],
                "member_of_target": True, "has_ind_home": has_ind_home(code), "attributed": [],
                "category": event_category(best_ev)[0], "chain_key": event_category(best_ev)[1],
                "struct_ok": True, "level_weight": _level_w(ev["level"]), "score": 0.0,
                "stale_from": "", "updated": today_str(),
            }
        else:
            unmapped.append({"code": code, "name": name, "note": "待归因（无事件源/概念归属；方法论缺口，派 rev 调查）"})
            prev_unmapped.add(code)

    # 4e) T91 style 拦截（口径 §二）：kind=风格 且无任何产业证据 →
    #     ① 不进 events（主表）② 成员不进个股归因（回 unmapped 留痕）③ 只进 env_style 环境项
    #     有产业证据者走升级出口：kind 改回「题材」，照常进主表，不得既 style 又产业类。
    env_style = []
    style_events = set()
    for _en, _m in meta.items():
        if (_m.get("kind") or "") != "风格":
            continue
        _texts = [str(_e.get("text") or "")
                  for _c, _s in stocks.items() if _s.get("event") == _en
                  for _e in (_s.get("evidence") or [])]
        if has_industrial_evidence(_texts):
            _m["kind"] = "题材"
            for _c, _s in stocks.items():
                if _s.get("event") == _en:
                    _s["kind"] = "题材"
            continue
        style_events.add(_en)
        env_style.append({
            "event": _en, "kind": "style", "level_weight": LEVEL_W["style"],
            "level": _m.get("level") or "", "status": _m.get("status") or "",
            "members": [c for c, s in stocks.items() if s.get("event") == _en],
            "reason": "无公告/产能/价格证据，驱动仅命名联想或情绪（T91 判据）",
        })
    if style_events:
        for _c in [c for c, s in stocks.items() if s.get("event") in style_events]:
            unmapped.append({"code": _c, "name": stocks[_c].get("name") or _c,
                             "note": "待归因（T91 style 拦截：风格类事件只进环境项，不挂个股归因）"})
            prev_unmapped.add(_c)
            del stocks[_c]
        print(f"[STYLE] 拦截 {len(style_events)} 个风格事件 → env_style："
              + "、".join(sorted(style_events)))

    # 5) 事件汇总：成员已失效或无成员的 stale 事件保留记录但不占分组键
    events_out = {}
    member_count = {}
    for code, s in stocks.items():
        member_count[s["event"]] = member_count.get(s["event"], 0) + 1
    for evname, m in meta.items():
        if evname in style_events:
            continue
        members = [c for c, s in stocks.items() if s["event"] == evname
                   and not (s.get("attributed") and s.get("member_of_target") is False)]
        kind = m["kind"] or kind_of(evname, len(members))
        lv = "个股事件" if kind in ("公司事件", "个股事件") else (m["level"] or infer_level(kind, len(members), len(m["aliases"])))
        _cat, _ck = event_category(evname)
        lv = category_solo_level(evname, lv, len(members))
        if _cat == "C-SEMI-MAT" and lv == "单板块":
            # 类目 solo 事件：成员个股行同步 单板块/0.9（不再沿用引擎给的 行业级/0.8）
            for _c in members:
                if not (stocks[_c].get("attributed") and stocks[_c].get("member_of_target") is False):
                    stocks[_c]["level"] = lv
                    stocks[_c]["level_weight"] = _level_w(lv)
        if not members and m["status"] != "stale":
            continue
        events_out[evname] = {
            "level": lv, "kind": kind, "level_weight": _level_w(lv),
            "aliases": m["aliases"], "status": m["status"],
            "stale_from": m["stale_from"] if m["status"] == "stale" else "",
            "pinned": m["pinned"], "members": members, "updated": m["updated"] or today_str(),
            "category": _cat, "chain_key": _ck, "solo": bool(len(members) <= 1),
        }

    # 6) 单票事件收敛提示（仅提示，不自动改）
    for evname, v in events_out.items():
        if len(v["members"]) == 1 and v["level"] != "个股事件" and v["status"] == "active":
            c = v["members"][0]
            if not is_company_event(evname, 1):
                issues.append({"code": c, "name": stocks[c]["name"], "severity": "low",
                               "problem": f"单票事件「{evname}」不是公司级事项：建议并入相关事件或落 unmapped"})

    # 7) 引擎里出现但未入 stocks 的 code 记录
    for code in cand:
        if code not in stocks and not any(str(u.get("code")) == code for u in unmapped):
            unmapped.append({"code": code, "name": None, "name_src": "code",
                             "note": "未归类（build 未选主因）"})
    # 7b) 名称槽断言（S-T91③ / H209）：**两层同规则**（unmapped 与 stocks）。
    #     name 只认可信简称；含「+」/长度过阈/等于 code 一律判污染：
    #     污染串迁 event_proxy（保留溯源），name=None + name_src="code"。
    _polluted = []

    def _clean_name(item, layer):
        code = str(item.get("code") or "")
        n = str(item.get("name") or "").strip()
        if not n:
            item["name"] = None
            item.setdefault("name_src", "code")
            return
        if _plausible_name(n) and n != code:
            item["name_src"] = item.get("name_src") or "dict"
            return
        _polluted.append((code, layer))
        item["name_was"] = n
        if layer == "unmapped" and not item.get("event_proxy"):
            item["event_proxy"] = n
        item["name"] = None
        item["name_src"] = "code"

    for _u in unmapped:
        if isinstance(_u, dict):
            _clean_name(_u, "unmapped")
    for _c, _s in stocks.items():
        if isinstance(_s, dict):
            _s.setdefault("code", str(_c))
            _clean_name(_s, "stocks")
    if _polluted:
        issues.append({"code": _polluted[0][0], "name": _polluted[0][0], "severity": "low",
                       "problem": f"name 污染 {len(_polluted)} 处（层={','.join(sorted({l for _, l in _polluted}))}）"
                                  f"已改 null+name_src=code，污染源=引擎 name 写异动题材串"})
    # unmapped 去重
    seen = set()
    un2 = []
    for u in unmapped:
        c = str(u.get("code"))
        if c in seen:
            continue
        seen.add(c)
        un2.append(u)

    # 7b) schema v1.1：状态 / 首板日 / 证据分类（缺字段自愈；候选/停牌不发布）
    prev_st0 = prev.get("stocks") or {}
    for code, s_ in stocks.items():
        ps = prev_st0.get(code) or {}
        ds = [str(e.get("date") or "") for e in (s_.get("evidence") or []) if e.get("date")]
        if s_.get("manual") and ps.get("event_start_date"):
            start = ps["event_start_date"]
        elif s_.get("manual") and s_.get("event_start_date"):
            start = s_["event_start_date"]
        else:
            start = min(ds) if ds else (args.date or today.strftime("%Y-%m-%d"))
        s_["event_start_date"] = start
        s_["status"] = ps.get("status") or s_.get("status") or "confirmed"
        s_["valid_next_trade_date"] = ps.get("valid_next_trade_date") or ""
        ev_new = []
        for e in (s_.get("evidence") or []):
            e = dict(e)
            e["kind"] = _ev_kind(e.get("src"), e.get("text"), str(e.get("date") or ""), start)
            ev_new.append(e)
        s_["evidence"] = ev_new
        _kinds = {e.get("kind") for e in ev_new if e.get("kind")}
        s_["evidence_kind"] = (_kinds.pop() if len(_kinds) == 1 else ("mixed" if _kinds else "unavailable"))

    # 7c) 候选/作废集群成员不发布（避免盘中 cluster add 与夜间 build 冲突）
    # 2026-12-21 派单 D-C：inherited 集群的成员是父事件的派生物、不是独立约束，
    # 若并入 _hold 会把父事件自己的成员剔出主库（自噬）→ 此类集群不参与剔除。
    _clj = load_clusters()
    _hold = set()
    for _k, _v in (_clj.get("clusters") or {}).items():
        if (_v or {}).get("status") in ("candidate", "blocked") \
                and str((_v or {}).get("cluster_scope") or "").strip().lower() != "picked":
            for _m in (_v.get("members") or []):
                _c = str((_m or {}).get("code") or "").zfill(6) if isinstance(_m, dict) else str(_m).zfill(6)
                if _c:
                    _hold.add(_c)
    if _hold:
        for _c in list(stocks):
            if _c in _hold:
                unmapped.append({"code": _c, "name": stocks[_c].get("name") or _c,
                                 "note": "候选/作废集群成员，不发布"})
                del stocks[_c]
        picks[:] = [c for c in picks if c not in _hold]
        for _en, _e in events_out.items():
            _e["members"] = [cc for cc, ss in stocks.items() if ss.get("event") == _en]
        un2 = [u for u in un2 if str(u.get("code")) not in _hold] + [u for u in unmapped if str(u.get("code")) in _hold]
        un2 = un2[:] if un2 else un2
    for _u in un2:
        if "无催化" in (_u.get("note") or ""):
            _u["note"] = "待归因（候选均失效/无证据；方法论缺口，派 rev 调查）"

    # D89：stocks 定型后与 unmapped 硬去重——同一代码只能出现在一处
    _seen_u = set()
    _dd = []
    for _u in un2:
        _c = str(_u.get("code"))
        if _c in stocks or _c in _seen_u:
            continue
        _seen_u.add(_c)
        _dd.append(_u)
    un2 = _dd
    # v1.9（vis 裁定）：保留侧必须有 evidence；空证据一律回 unmapped（当前 0 只，纯防御）
    for _c in list(stocks):
        if not (stocks[_c].get("evidence") or []):
            un2.append({"code": _c, "name": stocks[_c].get("name") or _c,
                        "note": "待归因（无任何证据，按 D89 保留侧规则回退）"})
            del stocks[_c]

    # 7d) T87①（D103）：题材 solo 上收/降级 pass（12 条映射 + 无父降 pending），必须在 counts 之前
    _ul = apply_solo_uplift(events_out, stocks, args.date or today.strftime("%Y-%m-%d"), issues)
    if _ul["merged"] or _ul["pending"] or _ul["dropped"]:
        print(f"[UPLIFT] 并入 {len(_ul['merged'])} / 降 pending {len(_ul['pending'])}"
              f" / 删空 {len(_ul['dropped'])} / 仍 solo {len(_ul['still_solo'])}")
        for m in _ul["merged"]:
            print(f"  ↗ {m['event']} → {m['into']}（{','.join(m['members'])}）")
        for m in _ul["pending"]:
            print(f"  ↓ {m['event']} → pending（{m['reason']}）")

    # T128/C：人工归属（set-stock）在重算中必须保活——否则每次 build 都会冲掉人工修复
    # 只恢复 prev 件里标记 manual=true 的票与它们所在事件；命中引擎事件的票以引擎为准
    _pst = prev.get("stocks") or {}
    _pev = prev.get("events") or {}
    _kept = {}
    for _c, _s in _pst.items():
        if isinstance(_s, dict) and _s.get("manual"):
            _kept[str(_c)] = str(_s.get("event") or "")
    if _kept:
        for _name in sorted({n for n in _kept.values() if n}):
            _here = [c for c, n in _kept.items() if n == _name]
            if _name in events_out:
                _eo = events_out[_name]
                _mem = [str(m) for m in (_eo.get("members") or [])]
                for c in _here:
                    if c not in _mem:
                        _mem.append(c)
                _eo["members"] = _mem
                _pin = [str(x) for x in (_eo.get("pinned") or [])]
                for c in _here:
                    if c not in _pin:
                        _pin.append(c)
                _eo["pinned"] = _pin
            else:
                _old = _pev.get(_name) or {}
                _eo = {"level": _old.get("level") or "",
                       "kind": _old.get("kind") or "",
                       "aliases": _old.get("aliases") or [],
                       "status": "active", "pinned": list(_here),
                       "members": list(_here),
                       "updated": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                       "kept_manual": True}
                events_out[_name] = _eo
            for c in _here:
                if c in stocks:
                    if str((stocks[c] or {}).get("event") or "") != _name:
                        stocks[c]["event"] = _name
                        stocks[c]["manual"] = True
                        stocks[c]["ev_source"] = "manual"
                        stocks[c]["source"] = "manual"
                else:
                    _o = dict(_pst.get(c) or {})
                    _o["event"] = _name
                    _o["manual"] = True
                    _o["ev_source"] = "manual"
                    _o["source"] = "manual"
                    stocks[c] = _o
        print(f"[MANUAL] 保活人工归属事件 {len(set(_kept.values()))} 个 / 票 {len(_kept)} 只")

    # A（人类 2026-12-25 18:12 批 · 选 A）：长期成分名单 → events[].members；当日归入 → today_members
    dump(SRC_MEMBERS, sync_long_members(events_out, stocks, args.date or today.strftime("%Y-%m-%d")))

    # I04① 兜底回填（2026-12-23 夜哨）：历史保留 evidence（manual/跨日）里
    # src=异动原因 但 ref 空、ref_kind=unresolved 的 3 条，按 code 重指原始源。
    for _c, _s in stocks.items():
        for _e in (_s.get("evidence") or []):
            if not _e.get("ref") and str(_e.get("src")) == "异动原因":
                _e["ref"], _e["ref_kind"] = ev_ref("异动原因", code=_c)

    # G（人类批 m21934 · 2026-12-24）：未归/缺分类/缺字段显式写 missing，不用 null / 0 占位
    _miss_fields = ("category", "chain_key", "member_of_target", "struct_ok", "score")
    _miss_cnt = {f: 0 for f in _miss_fields}
    for _s in stocks.values():
        _ml = []
        for _f in _miss_fields:
            _v = _s.get(_f, None)
            if _v is None or (_f == "score" and _v == 0 and _s.get("ev_source") == "struct"):
                _s[_f] = MISSING
                _ml.append(_f)
                _miss_cnt[_f] += 1
        _s["missing"] = _ml
    for _u in un2:
        _u["missing"] = True
        _u["missing_fields"] = ["event", "category", "chain_key"]

    # D73 上游（派单 D202612290917）：载体证据分层计数（L1 ind载体表 / L2 板块库非成员）
    _by_src = {}
    for _s in stocks.values():
        for _r in (_s.get("attributed") or []):
            _k = str(_r.get("src") or "")
            _by_src[_k] = _by_src.get(_k, 0) + 1
    _by_src = dict(sorted(_by_src.items(), key=lambda kv: -kv[1]))

    art = {
        "schema": SCHEMA,
        "generated": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "generated_by": "event_map.py",
        "date": args.date or today.strftime("%Y-%m-%d"),
        # A6（人类 2026-12-21 22:55 签发）：data_date 回写照准产物数据日（yyyymmdd）
        "data_date": (args.date or today.strftime("%Y-%m-%d")).replace("-", ""),
        "owner": "eve",
        "weights": WEIGHTS,
        "level_weights": LEVEL_W,
        "sources": [os.path.basename(p) for p in (SRC_INTRADAY, SRC_AFTER, SRC_SUPP, SRC_MANUAL, SRC_AUDIT, STRUCT_JSON)],
        "counts": {"events": len(events_out), "stocks": len(stocks),
                   "unmapped": len(un2), "issues": len(issues), "picks": len(picks),
                   "missing_stocks": sum(1 for _s in stocks.values() if _s.get("missing")),
                   "missing_unmapped": sum(1 for _u in un2 if _u.get("missing") is True),
                   "missing_fields": dict(_miss_cnt)},
        "missing_rules": {"marker": MISSING, "fields": list(_miss_fields),
                          "unmapped_fields": ["event", "category", "chain_key"],
                          "rule": "未归/缺分类/缺字段显式写 missing；不写 null/0 占位（人类批 m21934 · 2026-12-24）"},
        "blocked": blocked,
        # 派单 D202612251813（schema 1.3）：载体补值来源与三分类计数
        "attributed_src": {
            "schema": str(_cdoc.get("schema") or "ind-carriers"),
            "path": "ind/数据/载体表.json",
            "generated": str(_cdoc.get("generated") or ""),
            "rule": ("carrier_attr(code,event,member,meta,evidence)：成员→True+[]；"
                     "非成员命中 L1 ind载体表角色→attributed+False；"
                     "非成员（板块库明确 False）且本票证据文本命中事件/别名→L2 板块外溢载体（src=板块库非成员,state=pending）+False；"
                     "判不出（member None）→missing"),
            "tiers": {
                "L1": {"src": "ind载体表", "path": "ind/数据/载体表.json",
                       "state": "confirmed/pending 以表内为准", "strength": "强（ind 签字）"},
                "L2": {"src": "板块库非成员", "basis": "ind/数据/板块库.json 判非成员 + 本票 evidence 文本命中事件名/别名",
                       "via": "spillover", "join_type": "carrier", "state": "pending",
                       "strength": "弱（板块外溢待 ind 确认）",
                       "ref_doc": "eve/attributed非成员候选_三分类定义_20261221.md §2.1 步骤 2a"},
            },
            "via_values": ["cross_chain", "spillover", "supply", "shadow"],
        },
        "carrier_stats": {
            "carriers": sum(1 for _s in stocks.values() if _s.get("attributed")),
            "non_members": sum(1 for _s in stocks.values() if _s.get("member_of_target") is False),
            "missing": sum(1 for _s in stocks.values() if _s.get("member_of_target") == MISSING),
            "members": sum(1 for _s in stocks.values() if _s.get("member_of_target") is True),
            "by_src": _by_src,
        },
        "events": events_out,
        "stocks": stocks,
        "unmapped": un2,
        "env_style": env_style,
        "attribution_queue": [{"code": str(u.get("code")),
                               "name": (own_name(str(u.get("code"))) if ("+" in (u.get("name") or "") or len(u.get("name") or "") > 14) else (u.get("name") or "")) or u.get("name") or "",
                               "note": u.get("note") or "", "status": "pending_rev",
                               "date": args.date or today.strftime("%Y-%m-%d")} for u in un2],
        "issues": issues,
        "picks": sorted(picks),
    }
    # G 自检：5 字段无 null；unmapped 每条 missing=true
    _bad = [f"{c}:{f}" for c, _s in stocks.items() for f in _miss_fields if _s.get(f) is None]
    if _bad:
        print(f"[missing] 自检失败：{len(_bad)} 个字段仍为 null 例 {_bad[:3]}")
        return 1
    if any(_u.get("missing") is not True for _u in un2):
        print("[missing] 自检失败：unmapped 存在未标 missing=true 的条目")
        return 1

    # T129：--verify 只读模式——内存重算与盘上件比对，不写任何文件
    if getattr(args, "verify", False):
        import json as _json
        if not os.path.exists(ART):
            print(_json.dumps({"ok": False, "reason": "file_missing", "artifact": ART},
                              ensure_ascii=False))
            return 1
        old = load(ART, {}) or {}
        o_ev, n_ev = old.get("events") or {}, art["events"]
        o_st, n_st = old.get("stocks") or {}, art["stocks"]
        gone = sorted(set(o_ev) - set(n_ev))
        new = sorted(set(n_ev) - set(o_ev))
        changed = {c: {"was": (o_st.get(c) or {}).get("event"),
                       "now": (n_st.get(c) or {}).get("event")}
                   for c in sorted(set(o_st) | set(n_st))
                   if (o_st.get(c) or {}).get("event") != (n_st.get(c) or {}).get("event")}
        diff = {"events_gone": gone, "events_new": new,
                "stocks_changed": changed, "n_stocks_changed": len(changed),
                "counts_old": old.get("counts"), "counts_new": art["counts"]}
        ok = not (gone or new or changed)
        print(_json.dumps({"ok": ok, "date": art["date"], "diff": diff,
                           "artifact_generated": old.get("generated")}, ensure_ascii=False))
        return 0 if ok else 1
    dump(ART, art)
    dump(os.path.join(BASE, "异动待归因.json"),
         {"schema": "event-attribution-queue/1", "generated": art["generated"],
          "note": "异动必有催化；未定位=方法论缺口，派 rev 调股吧/异动原因，不当作“无事件”",
          "items": art["attribution_queue"]})
    # 归类审计（只写本库：逐票"上日→今日事件"与来源变更、手动改派、unmapped）
    # D89：summary 必须由 items/unmapped 集合同源现算，queue 与本库同进程同刻
    items, changed = [], 0
    prev_st = (prev.get("stocks") or {})
    _cls_map = {c: _ev_class(s_.get("evidence") or []) for c, s_ in stocks.items()}
    for code, s_ in stocks.items():
        _cls = _cls_map[code]
        _primary = "event" if "event" in _cls else ("media" if "media" in _cls else "self")
        _evd = [_ev_norm(e) for e in (s_.get("evidence") or [])]
        _event_evd = [e for e in _evd if e.get("event_class") == "event"]
        _ref_ok = [e for e in _event_evd if e.get("ref") or str(e.get("src")) == "公告"]
        _refs = [e.get("ref") for e in _event_evd if e.get("ref")]
        _ref_missing = [e for e in _event_evd if not e.get("ref")
                        and str(e.get("src")) != "公告"]
        pe = (prev_st.get(code) or {}).get("event") or ""
        ch = bool(pe and pe != s_["event"])
        if ch:
            changed += 1
        items.append({"code": code, "name": s_.get("name"), "event": s_.get("event"),
                      "level": s_.get("level"), "level_weight": s_.get("level_weight"),
                      "score_after": s_.get("score"),
                      "ev_source": s_.get("ev_source"), "manual": bool(s_.get("manual")),
                      "prev_event": pe, "changed": ch,
                      "evidence": _evd,
                      "evidence_src": sorted({str(e.get("src")) for e in (s_.get("evidence") or [])}),
                      "evidence_class": _cls,
                      "evidence_primary_class": _primary,
                      "media_only": "event" not in _cls,
                      "event_class": _primary,
                      "evidence_refs": _refs,
                      "ref_missing": len(_ref_missing),
                      "evidence_qualified": bool(_ref_ok)})
    audit_unmapped = [{"code": str(u.get("code")), "name": u.get("name"),
                       "note": u.get("note") or ""} for u in un2]
    # v1.6 A1：class_only（类别归因成立、但无可事件化证据）不进缺口分母。
    # 类别来源＝回填件 bucket=class_only（C-CAPITAL/C-PRICE/量价等），无则空集。
    _class_codes = set()
    try:
        _fb = load(os.path.join(BASE, "事件归因_未归因_回填.json"), {}) or {}
        for _it in (_fb.get("items") or []):
            if str(_it.get("bucket") or "") == "class_only":
                _class_codes.add(str(_it.get("code") or "").lstrip("0") or "0")
    except Exception:
        _class_codes = set()

    def _in_class(code):
        c = str(code)
        return c.lstrip("0") in _class_codes or c in _class_codes

    _gap_un = [u for u in audit_unmapped if not _in_class(u["code"])]
    _den_gap = len(items) + len(_gap_un)
    _qualified = sum(1 for x in items if x.get("evidence_qualified"))
    _ev_n = sum(1 for x in items if "event" in (x.get("evidence_class") or []))
    _media_only = sum(1 for x in items if x.get("media_only"))
    _self_only = sum(1 for x in items if (x.get("evidence_class") or []) == ["self"])
    _non_event = len(items) - _ev_n
    _promoted_n = sum(1 for x in items
                      if "event" not in (x.get("evidence_class") or [])
                      and any(str(e.get("src")) == "事件催化" for e in (x.get("evidence") or [])))
    _refs_n = sum(len(x.get("evidence_refs") or []) for x in items)
    _ref_missing_n = sum(int(x.get("ref_missing") or 0) for x in items)
    _ann_deadline = (datetime.now().replace(hour=15, minute=25, second=0, microsecond=0)
                     + timedelta(days=1)).strftime("%Y-%m-%dT%H:%M")
    _strict_n = len(audit_unmapped) + (len(items) - _qualified)
    _den = len(items) + len(audit_unmapped)
    prev_codes = set(prev_st)
    cur_codes = set(stocks)
    _un_codes = {u["code"] for u in audit_unmapped}
    _left = sorted(prev_codes - cur_codes)
    _enter = sorted(cur_codes - prev_codes)
    _dropped = [c for c in _left if c not in _un_codes]
    zt_sources = []
    try:
        _bt = os.path.join(BASE, "ind", "数据", f"breadth_zt_{art['date'].replace('-', '')}.json")
        _bd = load(_bt, {}) or {}
        _zn = _bd.get("zt") or _bd.get("zt_total") or (_bd.get("breadth") or {}).get("zt")
        if _zn is not None:
            zt_sources.append({"source": "ind/breadth_zt", "n": _zn,
                               "ts": _bd.get("generated") or _bd.get("time") or ""})
    except Exception:
        pass
    try:
        _it = load(SRC_INTRADAY, {}) or {}
        zt_sources.append({"source": "催化事件_盘中", "n": _it.get("zt_total"),
                           "ts": _it.get("generated") or ""})
    except Exception:
        pass
    dump(AUDIT_OUT, {"schema": "stock-event-map/1", "generated": art["generated"],
                     "date": art["date"], "owner": "eve",
                     "summary": {"stocks": len(items), "changed": changed,
                                 "manual": sum(1 for x in items if x["manual"]),
                                 "unmapped": len(audit_unmapped),
                                 "denominator": len(items) + len(audit_unmapped),
                                 "queue_items": len(art["attribution_queue"]),
                                 "picks": len(picks),
                                 "carrier": sum(1 for s in stocks.values() if s.get("attributed")),
                                 "no_ind_home": sum(1 for s in stocks.values()
                                                    if s.get("has_ind_home") is False)},
                     "coverage_strict": {"n": _strict_n, "denominator": _den,
                                         "rate": round(_strict_n / _den, 4) if _den else 0,
                                         "diagnostic_only": True,
                                         "note": "回退 self 后；对照，不入主门"},
                     "evidence_class_dist": {"event": _ev_n, "media_only": _media_only,
                                             "self_only": _self_only},
                     "unexplained_rate": {
                         "n": len(audit_unmapped) + _non_event, "denominator": _den,
                         "rate": round((len(audit_unmapped) + _non_event) / _den, 4) if _den else 0,
                         "primary": True,
                         "note": "vis v1.11 主口径：media_only 与 self_only 都进分子；"
                                 "公告凭 src 免 ref（24h 后须补 auto_ref）"},
                     "unexplained_loose": {
                         "n": len(audit_unmapped), "denominator": _den,
                         "rate": round(len(audit_unmapped) / _den, 4) if _den else 0,
                         "note": "只计 unmapped；对照"},
                     "mapping_gap": {
                         "n": len(_gap_un), "denominator": _den_gap,
                         "rate": round(len(_gap_un) / _den_gap, 4) if _den_gap else 0,
                         "primary_v16": True,
                         "class_only_n": len(audit_unmapped) - len(_gap_un),
                         "class_only_codes": sorted(u["code"] for u in audit_unmapped
                                                    if _in_class(u["code"])),
                         "note": "v1.6 A1：class_only 只进类目分布、不进缺口分母；"
                                 "类别来源=回填件 bucket=class_only"},
                     "coverage_if_promoted": {
                         "n": len(audit_unmapped) + _non_event - _promoted_n, "denominator": _den,
                         "rate": round((len(audit_unmapped) + _non_event - _promoted_n) / _den, 4) if _den else 0,
                         "note": "若把 事件催化 当 event 的上限参考，不入主门"},
                     "evidence_refs": {"event_stocks": _ev_n, "refs": _refs_n,
                                       "ref_missing": _ref_missing_n},
                     "announcement_ref_deadline": [{"code": x["code"], "src": "公告",
                                                    "due": _ann_deadline, "fallback": "media"}
                                                   for x in items if any(
                                                       str(e.get("src")) == "公告" for e in (x.get("evidence") or []))],
                     "universe_diff": {"left_to_unmapped": _left,
                                       "entered_from_picks": _enter,
                                       "dropped_universe": [{"code": c, "reason": "no_longer_in_picks"} for c in _dropped]},
                     "queue_same_process": True,
                     "zt_sources": zt_sources,
                     "carriers": [{"code": c, "event": s.get("event"), "attributed": s.get("attributed")}
                                  for c, s in stocks.items() if s.get("attributed")],
                     "no_ind_home": [c for c, s in stocks.items() if s.get("has_ind_home") is False],
                     "unmapped": audit_unmapped,
                     "items": items})
    cov = sum(1 for c in picks if c in stocks or any(str(u.get("code")) == c for u in un2))
    print(f"[OK] {ART} 生成：事件 {len(events_out)} / 个股 {len(stocks)} / unmapped {len(un2)} / "
          f"issues {len(issues)} / picks 覆盖 {cov}/{len(picks)}")
    for it in issues[:8]:
        print(f"   - [{it['severity']}] {it['code']} {it.get('name','')} {it['problem']}")
    return 0


# ---------------------------------------------------------------- 校验
def _write_manual_sample(stocks, events, n):
    """按层级比例抽 n 只，写 人工归属_审计_待标注.json（label 留空，待人工填）。"""
    order = ("单板块", "多板块", "行业级", "个股事件")
    buckets = {lv: [] for lv in order}
    for c, s in stocks.items():
        buckets.setdefault(s.get("level") or "个股事件", []).append(c)
    total_n = n
    picks = []
    # 每层先保底 2 只（个股级 3 只也要进 2），剩余按层大小比例分
    for lv in order:
        arr = buckets.get(lv) or []
        picks += arr[:min(2, len(arr))] if arr else []
    total = sum(len(arr) for arr in buckets.values()) or 1
    rem = total_n - len(picks)
    for lv in order:
        arr = buckets.get(lv) or []
        if not arr or rem <= 0:
            continue
        k = max(1, int(round(rem * len(arr) / total)))
        picks += [c for c in arr if c not in picks][:k]
    picks = picks[:total_n]
    out = {"schema": "manual-attribution-audit/1",
           "generated": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
           "note": "label 填 一致/不一致/skip；≥30 条后 check 用 M3 判 85% 门",
           "entries": [{"code": c, "name": stocks[c].get("name"),
                        "event": stocks[c].get("event"), "level": stocks[c].get("level"),
                        "evidence": (stocks[c].get("evidence") or [])[:1],
                        "label": "", "by": "", "date": ""} for c in picks]}
    dump(os.path.join(BASE, "人工归属_审计_待标注.json"), out)
    print(f"[OK] 抽样 {len(picks)} 只 → 人工归属_审计_待标注.json（{dict((lv, len(buckets.get(lv) or [])) for lv in order)}）")


def cmd_check(args):
    SEMDICT = os.path.join(BASE, "事件语义词典.json")
    semdict = (load(SEMDICT, {}) or {}).get("events") or {}
    def _bigrams(x):
        x = re.sub(r"[0-9A-Za-z]+", "", x or "")
        return {x[i:i + 2] for i in range(len(x) - 1)}

    def _sem_match(ev, titles, evmeta):
        lex = set()
        for t in re.split(r"[/、+·\s]+", ev or ""):
            if len(t.strip()) >= 2:
                lex.add(t.strip())
        for b in (evmeta.get(ev, {}).get("blocks") or []):
            if b.get("name") and len(b["name"]) >= 2:
                lex.add(b["name"])
        lex.update(evmeta.get(ev, {}).get("aliases") or [])
        lex.update(semdict.get(ev) or [])
        joined = " ".join(titles)
        for x in lex:
            if x and x in joined:
                return True
        for t in titles:
            for seg in re.split(r"[+/>\-、,，；; ]+", t):
                if len(seg) < 2:
                    continue
                for x in lex:
                    a, b = _bigrams(seg), _bigrams(x)
                    if a and b and len(a & b) / min(len(a), len(b)) >= 0.6:
                        return True
        return False
    art = load(ART, {})
    stocks = art.get("stocks") or {}
    events = art.get("events") or {}
    unmapped = art.get("unmapped") or {}
    fails = []
    # T86：check 分母取产物 picks（build 时点），避免 star 晚于 build 的竞态误报；
    # 实时 star 与产物差 → universe_diff_live（信息性，不判 FAIL）。
    art_picks = [str(c) for c in (art.get("picks") or [])]
    explicit = getattr(args, "picks", None)
    picks = read_picks(explicit) if explicit else (art_picks or read_picks(DEFAULT_PICKS))
    if (not explicit) and art_picks:
        live = read_picks(DEFAULT_PICKS)
        _add = sorted(set(live) - set(art_picks)) if live else []
        _rem = sorted(set(art_picks) - set(live)) if live else []
        if _add or _rem:
            print(f"产vs星 picks diff（竞态信息）: +{len(_add)}/-{len(_rem)} " + ",".join((_add + _rem)[:8]))
    if picks:
        un_codes = {str(u.get("code")) for u in unmapped}
        miss = [c for c in picks if c not in stocks and c not in un_codes]
        cov = f"{len(picks)-len(miss)}/{len(picks)}"
        print(f"覆盖 picks: {cov}")
        if miss:
            fails.append(f"未归类 picks {len(miss)} 只：" + ",".join(miss[:12]))
    else:
        print("覆盖 picks: 跳过（星空数据.js 不存在或无 picks）")
    blocked = {str(k): v for k, v in (art.get("blocked") or {}).items()}
    bad_blocked = [c for c in blocked if c in stocks]
    print(f"blocked: {len(blocked)}（误归类 {len(bad_blocked)}）")
    if bad_blocked:
        fails.append("blocked 标的被归类：" + ",".join(bad_blocked[:8]))
    un_codes_all = {str(u.get("code")) for u in (art.get("unmapped") or [])}
    lost_blocked = [c for c in blocked if c not in un_codes_all]
    if lost_blocked:
        fails.append("blocked 未写 unmapped：" + ",".join(lost_blocked[:8]))
    nolevel = [c for c, s in stocks.items() if not s.get("level")]
    print(f"level 缺失: {len(nolevel)}")
    if nolevel:
        fails.append("level 缺失：" + ",".join(nolevel[:12]))
    trend_in_use = sorted({v["event"] for v in stocks.values() if TREND_PAT.search(v.get("event") or "")})
    print(f"趋势名事件在用: {len(trend_in_use)}")
    if trend_in_use:
        fails.append("趋势名事件仍需换成具体催化：" + ",".join(trend_in_use[:6]))
    noev = [c for c, s in stocks.items() if not s.get("evidence")]
    print(f"无证据: {len(noev)}")
    if noev:
        fails.append("无证据：" + ",".join(noev[:12]))
    # T87①（D103，2026-12-21 用户拍定）：主门改成**题材 solo 率 ≤10%**
    # 分子=题材类 solo 事件（成员=1，公司事件 solo 不计）；分母=事件层活跃题材事件数；
    # pending/stale 不进分母；个股层 solo 只作诊断（旧 15%/18% 口径作废，勿再判 FAIL）。
    _st = _solo_theme_stats(events)
    print(f"题材 solo 率: {_st['rate']:.1%} ({len(_st['theme_solo'])}/{_st['theme']}) 门 ≤{SOLO_GATE:.0%}")
    if _st["theme_solo"]:
        print("  solo 题材：" + ",".join(_st["theme_solo"][:12]))
    if _st["rate"] > SOLO_GATE:
        fails.append(f"题材 solo 率 {_st['rate']:.1%} > {SOLO_GATE:.0%}（"
                     + ",".join(_st["theme_solo"][:8]) + "）")
    _solo = [c for c, s in stocks.items()
             if len(events.get(s["event"], {}).get("members") or []) <= 1
             and s.get("level") != "个股事件"]
    _ratio = (len(_solo) / len(stocks)) if stocks else 0
    print(f"[诊断] 个股层 solo {_ratio:.1%} ({len(_solo)}/{len(stocks)})；"
          f"事件层 solo(含公司) {len(_st['theme_solo']) + len(_st['company_solo'])}"
          f"/{_st['events_active']}，公司事件 solo {len(_st['company_solo'])}（不计入主门）"
          f"{'；pending ' + str(len(_st['pending'])) + ' 个' if _st['pending'] else ''}")
    stale_in_use = sorted({s["event"] for s in stocks.values()
                           if events.get(s["event"], {}).get("status") == "stale"})
    if stale_in_use:
        print(f"失效事件仍在归类中: {len(stale_in_use)}：" + ",".join(stale_in_use[:6]))
        fails.append("失效事件在用：" + ",".join(stale_in_use[:6]))
    hist = load_history()
    matched = [c for c, s in stocks.items() if c in hist and s.get("history_hits", 0) > 0]
    withhist = [c for c in stocks if c in hist and any(t for _, t in hist.get(c) or [])]
    rate = (len(matched) / len(withhist)) if withhist else 0
    sem_matched = []
    for c in withhist:
        st = stocks[c]
        ok = st.get("history_hits", 0) > 0
        if not ok:
            titles = [t for _, t in (hist.get(c) or []) if t]
            ok = _sem_match(st.get("event"), titles, events)
        if ok:
            sem_matched.append(c)
    sem_rate = (len(sem_matched) / len(withhist)) if withhist else 0
    print(f"历史归因一致率: {rate:.1%} ({len(matched)}/{len(withhist)})  语义一致率: {sem_rate:.1%} ({len(sem_matched)}/{len(withhist)})")
    # A3（人类 2026-12-21 22:55 签发）：66% 冻结至周一（随 T87 复核），不再追 70%
    SEM_FLOOR = 0.66
    if withhist and sem_rate < SEM_FLOOR:
        fails.append(f"语义历史一致率 {sem_rate:.1%} < {SEM_FLOOR:.0%}（冻结线，A3）")
    # M2 板块 id 归一化语义率（只算 单板块/多板块 题材；不可比出分母）
    bmap = (load(os.path.join(BASE, "ind", "数据", "事件板块映射.json"), {}) or {}).get("map") or {}
    banlib = (load(os.path.join(BASE, "ind", "数据", "板块库.json"), {}) or {}).get("boards") or {}
    concept_boards = [v for v in banlib.values()
                      if v.get("kind") in ("概念", "行业", "题材") and v.get("name")]
    style_events = {ev for ev, arr in bmap.items()
                    if any((x.get("kind") == "风格") for x in (arr or []))}

    def _ev_boards(evname):
        """事件→概念/行业/题材板名；风格/地区/行业旧/自建一律不算板 id，也不拿事件名当板词。"""
        out = set()
        ev = str(evname or "")
        for v in concept_boards:
            nm = str(v["name"])
            if len(nm) < 2:
                continue
            if nm in ev or ev in nm:
                out.add(nm)
                continue
            a, b = _bigrams(nm), _bigrams(ev)
            if a and b and len(a & b) / min(len(a), len(b)) >= 0.8:
                out.add(nm)
        for b in (STRUCT_EV.get(evname) or {}).get("blocks") or []:
            out.add(b.get("name") if isinstance(b, dict) else str(b))
        return {x for x in out if x}

    def _hit_boards(titles, ids):
        for t in titles:
            for seg in re.split(r"[+/>\-、,，；; ]+", t):
                if len(seg) < 2:
                    continue
                for x in ids:
                    if x in seg or seg in x:
                        return True
                    a, b = _bigrams(seg), _bigrams(x)
                    if a and b and len(a & b) / min(len(a), len(b)) >= 0.6:
                        return True
        return False

    m2_den, m2_num, incomparable, style_diag = 0, 0, [], {"den": 0, "num": 0}
    m2b_den, m2b_num, m2b_list = 0, 0, []
    for c, s in stocks.items():
        lv = s.get("level")
        ev = s.get("event")
        if ev in style_events:
            titles = [t for _, t in (hist.get(c) or []) if t]
            ids = {str(x.get("name") or x.get("board")) for x in (bmap.get(ev) or []) if x}
            if ids and titles:
                style_diag["den"] += 1
                if _hit_boards(titles, ids):
                    style_diag["num"] += 1
            continue
        ids = _ev_boards(ev)
        if lv in ("单板块", "多板块"):
            if not ids:
                incomparable.append({"code": c, "event": ev, "why": "无概念/行业 board id"})
                continue
            titles = [t for _, t in (hist.get(c) or []) if t]
            if not titles:
                incomparable.append({"code": c, "event": ev, "why": "无历史标题"})
                continue
            m2_den += 1
            if s.get("history_hits", 0) > 0 or _hit_boards(titles, ids):
                m2_num += 1
            continue
        if lv == "个股事件":
            titles = [t for _, t in (hist.get(c) or []) if t]
            if not titles:
                m2b_list.append({"code": c, "event": ev, "why": "无历史标题"})
                continue
            m2b_den += 1
            if s.get("history_hits", 0) > 0 or (ids and _hit_boards(titles, ids)):
                m2b_num += 1
    m2_rate = (m2_num / m2_den) if m2_den else 0
    bridge_den = m2_den + len(incomparable)
    bridge_cov = (m2_den / bridge_den) if bridge_den else 0.0
    if bridge_den == 0:
        print("M2a 概念/行业板块id语义率: unavailable（bridge_coverage=0，无事件↔概念板桥接）")
    else:
        print(f"M2a 概念/行业板块id语义率: {m2_rate:.1%} ({m2_num}/{m2_den})")
        print(f"bridge_coverage: {bridge_cov:.1%} ({m2_den}/{bridge_den})"
              f"（不可比 {len(incomparable)}：事件↔概念板未桥接，不是判错）")
    if m2_den < 30 and m2_den > 0:
        print(f"  M2a 样本不足 {m2_den}/30 → NA（不判 FAIL）")
    elif bridge_den and m2_rate < 0.70:
        fails.append(f"M2a 概念/行业板块id语义率 {m2_rate:.1%} < 70%")
    sd = (style_diag["num"] / style_diag["den"]) if style_diag["den"] else 0
    print(f"style_diag(不计入 M2a): {sd:.1%} ({style_diag['num']}/{style_diag['den']})")
    m2b = (m2b_num / m2b_den) if m2b_den else 0
    print(f"M2b 个股级语义率: {m2b:.1%} ({m2b_num}/{m2b_den})" +
          ("  → NA（有效样本 <20，个股级样本本身少）" if m2b_den < 20 else "") +
          ("  → FAIL <80%" if m2b_den >= 20 and m2b < 0.80 else ""))
    if m2b_den >= 20 and m2b < 0.80:
        fails.append(f"M2b 个股级语义率 {m2b:.1%} < 80%")
    manual_p = os.path.join(BASE, "人工归属_审计.json")
    man = load(manual_p, {}) or {}
    LMAP = {"一致": "same_event", "不一致": "diff",
            "same_event": "same_event", "same_block_diff_event": "same_block_diff_event",
            "diff": "diff"}
    entries = [x for x in (man.get("entries") or [])
               if LMAP.get(x.get("label") or "", "skip") != "skip"]
    same = [x for x in entries if LMAP.get(x.get("label"), "") == "same_event"]
    half = [x for x in entries if LMAP.get(x.get("label"), "") == "same_block_diff_event"]
    m3_rate = (len(same) / len(entries)) if entries else 0
    h3_rate = (len(half) / len(entries)) if entries else 0
    if entries:
        print(f"M3 人工一致率: {m3_rate:.1%} ({len(same)}/{len(entries)})；同板不同事件单列 {h3_rate:.1%} ({len(half)})")
    else:
        print("M3 人工一致率: NA（无样本，先跑 check --sample 40）")
    if entries and len(entries) >= 30 and m3_rate < 0.85:
        fails.append(f"M3 人工一致率 {m3_rate:.1%} < 85%")
    unq = art.get("unmapped") or []
    total = len(stocks) + len(unq)
    unratio = (len(unq) / total) if total else 0
    print(f"unexplained 覆盖率: {unratio:.1%} ({len(unq)}/{total})（公式 unmapped/(stocks+unmapped)；交集 0）" +
          ("  [WARN] >30% 提示催化库覆盖不足（诊断，不 FAIL）" if unratio > 0.30 else ""))
    _bi = "健康" if unratio < 0.30 else ("观察" if unratio <= 0.45 else "库覆盖不足")
    _bc = "健康" if unratio < 0.15 else ("观察" if unratio <= 0.30 else "库覆盖不足")
    print(f"band_intraday: {_bi}（<30 健康 / 30–45 观察 / >45 库覆盖不足）；"
          f"band_close: {_bc}（<15 健康 / 15–30 观察 / >30 库覆盖不足）；两档必须并列，不得单列")
    # D89：审计 summary 必须与集合同源，且 queue 与本库同进程
    _queue = (load(os.path.join(BASE, "异动待归因.json"), {}) or {}).get("items") or []
    _aud = load(AUDIT_OUT, {}) or {}
    _as = _aud.get("summary") or {}
    _au = _aud.get("unmapped") or []
    _g = []
    if _as.get("unmapped") != len(_au):
        _g.append(f"审计 summary.unmapped {_as.get('unmapped')} ≠ len(unmapped) {len(_au)}")
    if len(_au) != len(unq):
        _g.append(f"审计 unmapped {len(_au)} ≠ 主库 {len(unq)}")
    if len(_queue) != len(unq):
        _g.append(f"异动待归因 {len(_queue)} ≠ 主库 {len(unq)}")
    if set(stocks) & {str(u.get("code")) for u in _au}:
        _g.append(f"stocks∩unmapped 非空 {len(set(stocks) & {str(u.get('code')) for u in _au})}")
    if _as.get("stocks") != len(_aud.get("items") or []):
        _g.append(f"审计 summary.stocks {_as.get('stocks')} ≠ len(items) {len(_aud.get('items') or [])}")
    print(f"D89 同源分母: stocks {len(stocks)} + unmapped {len(unq)} = {total}"
          f"（审计 denominator={_as.get('denominator')}，queue {len(_queue)}）")
    _cs = _aud.get("coverage_strict") or {}
    if _cs:
        print(f"coverage_strict(诊断): {_cs.get('rate')} ({_cs.get('n')}/{_cs.get('denominator')})"
              "（引擎聚类不计合格证据；diagnostic_only，不改主口径）")
    _ec = _aud.get("evidence_class_dist") or {}
    _ur = _aud.get("unexplained_rate") or {}
    _ul = _aud.get("unexplained_loose") or {}
    _cp = _aud.get("coverage_if_promoted") or {}
    _er = _aud.get("evidence_refs") or {}
    if _ec:
        print(f"evidence_class: event {_ec.get('event')} / media_only {_ec.get('media_only')} "
              f"/ self_only {_ec.get('self_only')}")
    if _ur:
        print(f"unexplained_rate(主口径): {_ur.get('rate')} ({_ur.get('n')}/{_ur.get('denominator')})"
              "（media_only+self_only 进分子；99.7%=event 主源未入库）")
    if _ul:
        print(f"unexplained_loose(对照): {_ul.get('rate')} ({_ul.get('n')}/{_ul.get('denominator')})")
    if _cp:
        print(f"coverage_if_promoted(上限参考): {_cp.get('rate')} ({_cp.get('n')}/{_cp.get('denominator')})"
              "（事件催化升格后的上限）")
    if _er:
        print(f"evidence_refs: refs {_er.get('refs')} / ref_missing {_er.get('ref_missing')} "
              f"/ event_stocks {_er.get('event_stocks')}")
    if _g:
        fails.append("D89 " + "；".join(_g[:4]))
    # v1.8 颗粒度/层级诊断（只计数，不判 FAIL）
    _lv = {}
    for s in stocks.values():
        k = s.get("level") or "未标"
        _lv[k] = _lv.get(k, 0) + 1
    _n = len(stocks) or 1
    _lt = " / ".join(f"{k} {v/_n*100:.1f}%" for k, v in sorted(_lv.items(), key=lambda x: -x[1]))
    print("层级分布占比: " + _lt)
    _mem = {}
    for s in stocks.values():
        e = s.get("event") or ""
        _mem[e] = _mem.get(e, 0) + 1
    _avg = (len(stocks) / len(events)) if events else 0
    _big = [(e, k) for e, k in _mem.items() if k > 20]
    print(f"avg_members_per_event: {_avg:.1f}")
    print(f"no_discrimination(>20只): {len(_big)}" + ((" → " + " / ".join(f"{e} {k}" for e, k in _big[:5])) if _big else ""))
    _single = [e for e, k in _mem.items() if k <= 1]
    print(f"single_member_events: {len(_single)}" + ((" → " + " / ".join(_single[:5])) if _single else ""))
    _ind = [(c, s.get("event")) for c, s in stocks.items() if s.get("level") == "个股事件"]
    print(f"个股事件样本: {len(_ind)}" + ((" → " + " / ".join(f"{c} {e}" for c, e in _ind[:6])) if _ind else ""))
    if getattr(args, "sample", 0):
        _write_manual_sample(stocks, events, int(args.sample))
    # A（2026-12-25）：一票多事件只看当日归入（today_members）；长期成分允许跨事件重叠
    dedupe = [c for c in stocks if sum(1 for e in events.values() if c in (e.get("today_members") if e.get("today_members") is not None else (e.get("members") or []))) > 1]
    if dedupe:
        fails.append(f"一票多事件：{','.join(dedupe[:8])}")
    miss_fields = [c for c, s in stocks.items()
                   if "member_of_target" not in s or "has_ind_home" not in s]
    print(f"字段缺失(member_of_target/has_ind_home): {len(miss_fields)}")
    if miss_fields:
        fails.append("字段缺失：" + ",".join(miss_fields[:8]))
    bad_carrier = [c for c, s in stocks.items()
                   if (s.get("attributed") or []) and s.get("member_of_target") is not False]
    if bad_carrier:
        fails.append("载体但 member_of_target 非 false：" + ",".join(bad_carrier[:8]))
    carrier_in_members = [c for c, s in stocks.items() if (s.get("attributed") or [])
                          and any(c in (e.get("members") or []) for e in events.values())]
    print(f"carrier 误入事件 members: {len(carrier_in_members)}")
    if carrier_in_members:
        fails.append("carrier 误入事件成员：" + ",".join(carrier_in_members[:8]))
    no_home = [c for c, s in stocks.items()
               if s.get("has_ind_home") is False and s.get("kind") == "题材"]
    if no_home:
        print(f"无中观归属(题材): {len(no_home)}：" + ",".join(no_home[:8]))

    # v1.1 门禁：证据分类 / 集群状态 / TTL / 首证
    if art.get("schema") != SCHEMA:
        fails.append(f"主库 schema 非 {SCHEMA}：{art.get('schema')}")
    nostatus = [c for c, s in stocks.items() if s.get("status") not in ("confirmed", "candidate", "blocked")]
    print(f"status 缺失: {len(nostatus)}")
    if nostatus:
        fails.append("status 缺失：" + ",".join(nostatus[:8]))
    bad_kind = []
    for c, s_ in stocks.items():
        st = str(s_.get("event_start_date") or "")
        for e in (s_.get("evidence") or []):
            if e.get("kind") == "post_hoc" and st and str(e.get("date") or "") <= st:
                bad_kind.append(c)
                break
    print(f"首板前标 post_hoc: {len(bad_kind)}")
    if bad_kind:
        fails.append("首板前证据被标 post_hoc：" + ",".join(bad_kind[:8]))
    clj = load_clusters()
    cls = clj.get("clusters") or {}
    cand = [k for k, v in cls.items() if (v or {}).get("status") == "candidate"]
    today_s = datetime.now().strftime("%Y-%m-%d")
    # 2026-12-21 签字单：判据与 pending_converge 统一（trade_cal.expired = vnext < today；
    # TTL 当天只宽限不判过期）。日历滞后（today 未入册）→ 降级为 WARN，不计 fails。
    _tc = _trade_cal()
    _days, _lag = {}, False
    if _tc is not None:
        try:
            _days, _src = _tc.load_days_fresh(True)   # 现读 .day：缓存当天不刷新（rev 提示 2）
            _lag = _tc.calendar_lag(today_s, _days)
            if _tc.biz_gap(_tc.last_day(_days), today_s) >= 2:
                print(f"[WARN] 交易日日历落后（来源 {_src}）：收敛将一直无法关闭，检查盘后下载")
        except Exception:      # noqa: BLE001
            _days, _lag = {}, False
    if _days:
        expired = []
        for k in cand:
            # 与 pending_converge/pending_audit 同口径：先 fix_ttl（周末/节假日顺延）再判 expired
            _v = _norm_date(cls[k].get("valid_next_trade_date") or "")
            _eff = _tc.fix_ttl(_v, _days, cls[k].get("valid_from") or "")[0] or _v
            if _tc.expired(_eff, today_s):
                expired.append(k)
    else:
        expired = [k for k in cand
                   if (cls[k].get("valid_next_trade_date") or "")
                   and cls[k]["valid_next_trade_date"] < today_s]
    _pend = [k for k, v in cls.items() if (v or {}).get("status") == "pending"]
    _drop = [k for k, v in cls.items() if (v or {}).get("status") == "dropped"]
    # A7（人类 2026-12-21 22:55 签发）：生命周期分两段记账，红项拆两个数
    #   ① stale/insufficient 数 = 过期未收敛 + stale 超期 + 已归档 insufficient
    #   ② absorbed 数 = 被其他 active 事件吸收而硬 block 的条数（合规产物，不计红）
    _stale = [k for k, v in cls.items() if (v or {}).get("status") == "stale"]
    _arch = [k for k, v in cls.items() if (v or {}).get("status") == "archived_insufficient"]
    _abs = [k for k, v in cls.items()
            if (v or {}).get("status") == "blocked"
            and (v or {}).get("blocked_reason") == "absorbed_elsewhere"]
    _stale_over = [k for k in _stale
                   if str((cls[k] or {}).get("stale_due") or "")
                   and str((cls[k] or {}).get("stale_due")) < today_s]
    red_stale = (0 if _lag else len(expired)) + len(_stale_over) + len(_arch)
    red_abs = len(_abs)
    print(f"待确认集群: {len(cand)}（过期未收敛 {len(expired)}；stale {len(_stale)}"
          f"（超期 {len(_stale_over)}）；archived_insufficient {len(_arch)}；"
          f"absorbed_elsewhere {red_abs}；pending {len(_pend)}；墓碑 {len(_drop)}）")
    print(f"红项拆账: stale/insufficient={red_stale}；absorbed={red_abs}")
    if _pend:
        print("  pending 待归父：" + ",".join(str((cls[k] or {}).get("name") or k) for k in _pend[:8])
              + f"（due {','.join(str((cls[k] or {}).get('due') or '-') for k in _pend[:8])}）")
    if _lag:
        try:
            _tail = _tc.last_day(_days)
        except Exception:      # noqa: BLE001
            _tail = ""
        print(f"[WARN] 交易日日历滞后（{today_s} 未入册，末位 {_tail}）：过期判定降级为告警")
    if expired and not _lag:
        fails.append("待确认集群过期未收敛：" + ",".join(expired[:8]))
    misuse = []
    for k, v in cls.items():
        if v.get("status") not in ("candidate", "blocked"):
            continue
        # A2（人类 2026-12-21 22:55 签发）：按首封日重建的候选，成员就是同名事件的 active 成员，
        #   这不再是「候选占着主库」，放行；其余候选/作废仍按原判。
        ev = str(v.get("event") or "").strip()
        for m in (v.get("members") or []):
            code = str(m.get("code") if isinstance(m, dict) else m).zfill(6)
            s = stocks.get(code) or {}
            if code in stocks and str(s.get("event") or "").strip() != ev:
                misuse.append(k)
                break
    if misuse:
        fails.append("候选/作废集群成员仍在主库：" + ",".join(misuse[:6]))
    cand_post = []
    for k, v in cls.items():
        if v.get("status") != "candidate":
            continue
        if any(e.get("kind") == "post_hoc" for e in (v.get("evidence") or [])):
            cand_post.append(k)
    print(f"候选集群带 post_hoc: {len(cand_post)}")
    if cand_post:
        fails.append("候选集群首证含 post_hoc：" + ",".join(cand_post[:6]))
    # archived_insufficient 是归档件，不要求 auction 字段（A7 两段回收的终态）
    au_empty = [k for k, v in cls.items()
                if not v.get("auction_strength")
                and v.get("status") not in ("archived_insufficient", "dropped")]
    print(f"auction_strength 空值: {len(au_empty)}")
    if au_empty:
        fails.append("auction_strength 空值（应 unavailable）：" + ",".join(au_empty[:8]))
    for k, v in cls.items():
        if v.get("status") != "confirmed":
            continue
        ev = v.get("evidence") or []
        if not any(e.get("kind") == "intraday_observable" for e in ev):
            fails.append(f"confirmed 集群 {k} 无盘中证据")
        bad = [e for e in ev if e.get("kind") == "post_hoc"
               and str(e.get("date") or "") and str(e.get("date")) <= str(v.get("valid_from") or "")]
        if bad:
            fails.append(f"confirmed 集群 {k} 首日证据含 post_hoc")
    blocked_no_reason = [str(k) for k, v in blocked.items()
                         if not ((v.get("reason") or v.get("note")) if isinstance(v, dict)
                                 else str(v or "").strip())]
    print(f"blocked 无理由: {len(blocked_no_reason)}")
    if blocked_no_reason:
        fails.append("blocked 无理由：" + ",".join(blocked_no_reason[:8]))

    lv_cnt = {}
    for s_ in stocks.values():
        lv_cnt[s_.get("level") or ""] = lv_cnt.get(s_.get("level") or "", 0) + 1
    print("层级分布: " + " ".join(f"{k or '空'}×{v}" for k, v in sorted(lv_cnt.items())))
    for en, ev in events.items():
        if ev.get("level") == "宏观" and float(ev.get("level_weight", -1)) != 0.60:
            fails.append(f"宏观事件 {en} 层级系数非 0.60")
    print(f"unmapped: {len(unmapped)}（待归因 {sum(1 for u in unmapped if '待归因' in (u.get('note') or ''))}；已派 rev 队列）")
    print(f"issues: {len(art.get('issues') or [])}")
    if fails:
        print("\n[FAIL] check 未通过")
        for f in fails:
            print("     x " + f)
        return 1
    print("\n[OK] check 全绿")
    return 0


def read_picks(path):
    return load_picks(path)


# ---------------------------------------------------------------- 查询/编辑
def cmd_report(args):
    art = load(ART, {})
    target = args.target
    s = (art.get("stocks") or {}).get(target)
    if s:
        print(f"{target} {s['name']} → {s['event']}（{s['level']}/{s.get('kind')}，"
              f"来源 {s.get('ev_source') or s.get('source')}，conf {s.get('conf')}）")
        print(f"  历史命中 {s.get('history_hits', 0)} 次；struct_ok={s.get('struct_ok')}")
        for e in s.get("evidence") or []:
            print(f"  - {e.get('date')} [{e.get('src')}] {e.get('text')}")
        return 0
    ev = (art.get("events") or {}).get(target)
    if ev:
        print(f"{target}（{ev['level']}/{ev.get('kind')}，{ev.get('status')}）"
              f"成员 {len(ev.get('members') or [])}：")
        for c in ev.get("members") or []:
            print(f"  - {c} {(art.get('stocks') or {}).get(c, {}).get('name','')}")
        return 0
    un = next((u for u in (art.get("unmapped") or []) if u.get("code") == target), None)
    if un:
        print(f"{target} {un.get('name','')} → unmapped：{un.get('note','')}")
        return 0
    print(f"未找到 {target}")
    return 1


def _dedupe_ev(evd):
    out, seen = [], set()
    for e in evd:
        e = _ev_norm(e)
        k = (e.get("date"), e.get("text") or (e.get("src") or ""))
        if k in seen:
            continue
        d, t = e.get("date"), e.get("text") or ""
        if t:
            dup = next((o for o in out if o.get("date") == d and len(t) >= 10
                        and ((o.get("text") or "") in t or t in (o.get("text") or ""))), None)
            if dup:
                if len(t) > len(dup.get("text") or ""):
                    out[out.index(dup)] = _ev_norm(e)
                continue
        seen.add(k)
        out.append(e)
    return out


def cmd_set_stock(args):
    art = load(ART, {"schema": SCHEMA, "events": {}, "stocks": {}, "unmapped": [], "issues": []})
    events = art.setdefault("events", {})
    ev = events.get(args.event)
    if not ev:
        ev = {"level": args.level or "", "kind": args.kind or "", "aliases": [], "status": "active",
              "pinned": [], "members": [], "updated": today_str()}
        events[args.event] = ev
    if args.level:
        ev["level"] = args.level
    if args.kind:
        ev["kind"] = args.kind
    ev.setdefault("pinned", [])
    if args.code not in ev["pinned"]:
        ev["pinned"].append(args.code)
    s = art.setdefault("stocks", {}).get(args.code) or {}
    s.update({"event": args.event, "level": ev.get("level") or args.level or "",
              "kind": ev.get("kind") or args.kind or "",
              "ev_source": "manual", "source": "manual", "manual": True,
              "updated": today_str()})
    if args.evidence:
        s["evidence"] = _dedupe_ev([{"date": p[0], "src": p[1], "text": p[2]}
                                    for p in (x.split("|", 2) for x in args.evidence) if len(p) == 3])
    if getattr(args, "add_evidence", None):
        s["evidence"] = _dedupe_ev(list(s.get("evidence") or []) +
                                   [{"date": p[0], "src": p[1], "text": p[2]}
                                    for p in (x.split("|", 2) for x in args.add_evidence) if len(p) == 3])
    evd = s.get("evidence") or []
    hist = load_history()
    keys = [args.event] + list(ev.get("aliases") or [])
    s["history_hits"] = len(hist_hits(hist, args.code, keys))
    if not evd:
        for dt, t in hist_hits(hist, args.code, keys)[:3]:
            evd.append({"date": f"{dt[:4]}-{dt[4:6]}-{dt[6:8]}", "src": "异动原因", "text": t})
    s["evidence"] = _dedupe_ev(evd)
    s["conf"] = _conf(s.get("history_hits", 0), False, False, "manual")
    s.setdefault("struct_ok", True)
    art["stocks"][args.code] = s
    ev.setdefault("members", [])
    if args.code not in ev["members"]:
        ev["members"].append(args.code)
    art["unmapped"] = [u for u in art.get("unmapped") or [] if str(u.get("code")) != args.code]
    dump(ART, art)
    print(f"[OK] {args.code} → {args.event}（{ev.get('level')}，manual，证据 {len(s['evidence'])} 条）已写入")
    return 0


def cmd_set_event(args):
    art = load(ART, {"schema": SCHEMA, "events": {}, "stocks": {}, "unmapped": [], "issues": []})
    ev = art.setdefault("events", {}).setdefault(args.event, {
        "level": "", "kind": "", "aliases": [], "status": "active", "stale_from": "",
        "pinned": [], "members": [], "updated": ""})
    if args.level:
        ev["level"] = args.level
    if args.kind:
        ev["kind"] = args.kind
    if args.stale:
        ev["status"] = "stale"
        ev["stale_from"] = ev.get("stale_from") or today_str()
    if args.active:
        ev["status"] = "active"
        ev["stale_from"] = ""
    for a in args.alias or []:
        if a not in ev.setdefault("aliases", []):
            ev["aliases"].append(a)
    ev["updated"] = today_str()
    dump(ART, art)
    print(f"[OK] 事件 {args.event} 更新：level={ev.get('level')} status={ev.get('status')} "
          f"aliases={ev.get('aliases')}")
    return 0


def cmd_set_veto(args):
    art = load(ART, {"schema": SCHEMA, "events": {}, "stocks": {}, "unmapped": [], "issues": []})
    s = (art.get("stocks") or {}).get(args.code)
    if not s:
        print(f"[FAIL] {args.code} 不在 stocks")
        return 1
    s["struct_ok"] = not args.ok
    s.setdefault("evidence", [])
    if not args.ok:
        s["evidence"] = _dedupe_ev(s["evidence"] + [{"date": today_str()[:10], "src": "结构否决",
                                                     "text": args.note or "ind 复核：结构零交集/覆盖率不足"}])
    dump(ART, art)
    print(f"[OK] {args.code} struct_ok={s['struct_ok']}（{args.note or '-'}）")
    return 0


def cmd_merge(args):
    art = load(ART, {"schema": SCHEMA, "events": {}, "stocks": {}, "unmapped": [], "issues": []})
    events = art.get("events") or {}
    src, dst = events.get(args.old), events.get(args.new)
    if not src or not dst:
        print(f"[FAIL] 事件不存在：old={bool(src)} new={bool(dst)}")
        return 1
    for a in src.get("aliases") or []:
        if a not in dst.setdefault("aliases", []):
            dst["aliases"].append(a)
    for c in src.get("members") or []:
        if c not in dst.setdefault("members", []):
            dst["members"].append(c)
    dst.setdefault("pinned", []).extend(src.get("pinned") or [])
    for c, s in (art.get("stocks") or {}).items():
        if s.get("event") == args.old:
            s["event"] = args.new
            if args.keep_level and dst.get("level"):
                s["level"] = dst["level"]
    events.pop(args.old, None)
    dump(ART, art)
    print(f"[OK] 合并 {args.old} → {args.new}")
    return 0


def cmd_unmapped(args):
    art = load(ART, {"schema": SCHEMA, "events": {}, "stocks": {}, "unmapped": [], "issues": []})
    old = (art.get("stocks") or {}).pop(args.code, None)
    un = [u for u in art.get("unmapped") or [] if str(u.get("code")) != args.code]
    un.append({"code": args.code, "name": (old or {}).get("name", ""), "note": args.note or "无催化事件"})
    art["unmapped"] = un
    for e in (art.get("events") or {}).values():
        e["members"] = [c for c in (e.get("members") or []) if c != args.code]
    dump(ART, art)
    print(f"[OK] {args.code} 移入 unmapped")
    return 0


def cmd_block(args):
    if not (args.note or "").strip():
        print("[ERR] block 需要 --note 说明理由（首日证据不足/个股事件证据晚于首板…）")
        return 1
    art = load(ART, {"schema": SCHEMA, "events": {}, "stocks": {}, "unmapped": [], "issues": []})
    name = (art.get("stocks") or {}).get(args.code, {}).get("name") or ""
    art.setdefault("blocked", {})[args.code] = {
        "reason": args.note, "blocked_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S")}
    (art.get("stocks") or {}).pop(args.code, None)
    for e in (art.get("events") or {}).values():
        e["members"] = [c for c in (e.get("members") or []) if c != args.code]
    art["unmapped"] = [u for u in (art.get("unmapped") or []) if str(u.get("code")) != args.code]
    art["unmapped"].append({"code": args.code, "name": name, "note": args.note})
    dump(ART, art)
    print(f"[OK] {args.code} → blocked")
    return 0


def cmd_unblock(args):
    art = load(ART, {"schema": SCHEMA})
    if args.code in (art.get("blocked") or {}):
        del art["blocked"][args.code]
    art["unmapped"] = [u for u in (art.get("unmapped") or []) if str(u.get("code")) != args.code]
    dump(ART, art)
    print(f"[OK] {args.code} 已解除 blocked")
    return 0


def cmd_cluster(args):
    """pending 层：盘中只出 candidate；盘后按封板结构收敛；次日 09:10 前定 confirmed/blocked。"""
    c = load_clusters()
    cl = c.setdefault("clusters", {})
    act = args.action
    if act == "build":
        # 2026-12-21 派单 D-C：按 cluster_scope 重算成员（inherited=父事件当日 active 成员；
        # picked 保持原 members；dropped 墓碑不动），只写 事件聚类_待确认.json，不碰主库。
        import cluster_inherit
        at = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        art = load(ART, {})
        rows = cluster_inherit.sync_all(cl, art, at)
        print(f"[build] cluster build {at}（schema → {CLUSTER_SCHEMA}）")
        for r in rows:
            flag = "＊" if r.get("changed") else "  "
            tail = {"tombstone": "墓碑不动，跳过",
                    "event_absent": "父事件缺失/无 active 成员，保留原 members",
                    "picked": "picked：保持原 members"}.get(r.get("reason"), "继承")
            print(f" {flag}{r['id']:<14}scope={r['scope']:<10}members {r['before']}→{r['after']}  "
                  f"事件 {r['event']}（全量 {r['ev_all_n']} / active {r['ev_active_n']}） {tail}")
        for r in cluster_inherit.gap_rows(cl, art):
            print(f"  [extra 诊断/picked] {r['id']} {r['event']} 集群 {r['cluster_members_n']} vs 事件 "
                  f"{r['event_members_n']}（active {r['event_active_n']}）"
                  f"extra {r['extra_n']} missing {r['missing_n']} 理由 {r['picked_reason']}")
        _bak = f"{CLUSTER_JSON}.bak_{datetime.now().strftime('%Y%m%d_%H%M')}"
        try:
            shutil.copyfile(CLUSTER_JSON, _bak)
            c.setdefault("meta", {})["scope_applied"] = at      # 继承时点留痕（人类 2026-12-21 21:35 拍板）
            _dump_clusters(c)
            print(f"[OK] {CLUSTER_JSON}（备份 {os.path.basename(_bak)}）")
        except OSError as exc:      # noqa: BLE001
            print(f"[ERR] 写盘失败：{exc}")
            return 1
        return 0
    if act == "add":
        if not args.event:
            print("[ERR] cluster add 需要 --event")
            return 1
        cid = args.id or datetime.now().strftime("c%Y%m%d_%H%M%S")
        if cid in cl:
            print(f"[ERR] 集群 {cid} 已存在")
            return 1
        start = _norm_date(args.from_date) or datetime.now().strftime("%Y-%m-%d")
        members = [{"code": x.strip().zfill(6)}
                   for x in str(args.members or "").split(",") if x.strip()]
        window, slot, strength = args.window, args.slot, args.strength or "unavailable"
        if args.ledger:
            try:
                led = load(args.ledger, {}) or {}
                items = led.get("stocks") or led.get("items") or {}

                def _m(t):
                    p = str(t).split(":")
                    return int(p[0]) * 60 + int(p[1]) if len(p) >= 2 else None

                ts = [(_m(items.get(m["code"], {}).get("first_seal_time")), m["code"])
                      for m in members if _m(items.get(m["code"], {}).get("first_seal_time")) is not None]
                if ts:
                    window = window or (max(x[0] for x in ts) - min(x[0] for x in ts))
                    first = min(ts)[0]
                    slot = slot or len([v for v in items.values()
                                        if _m(v.get("first_seal_time")) is not None
                                        and abs(_m(v.get("first_seal_time")) - first) <= 5])
                    v0 = items.get(ts[0][1], {})
                    amt, seal = float(v0.get("auction_amt_pct") or 0), float(v0.get("seal_pct_float") or 0)
                    strength = "强" if (amt >= 4 and seal >= 15) else ("中" if (amt >= 2 and seal >= 10) else "弱")
            except Exception as e:  # noqa: BLE001
                print(f"[WARN] 台账读取失败，字段保留 unavailable/0：{type(e).__name__}: {e}")
        _new = _cluster_defaults({
            "id": cid, "name": args.name or args.event, "event": args.event,
            "level": args.level or "",
            "status": "candidate", "event_start_date": start, "valid_from": start,
            "members": members, "window_min": window, "same_slot_cnt": slot,
            "auction_strength": strength,
            "evidence": [{"date": _norm_date(e.split("|")[0]),
                          "src": e.split("|")[1] if "|" in e else "",
                          "text": e.split("|")[2] if e.count("|") >= 2 else "",
                          "kind": e.split("|")[3] if e.count("|") >= 3 else "intraday_observable"}
                         for e in (args.evidence or [])],
            "note": args.note or "",
        })
        # 2026-12-21 派单 D-C：scope 口径落地（缺省 inherited）
        _scope = str(getattr(args, "scope", "") or "").strip().lower()
        if _scope == "picked":
            _new["cluster_scope"] = "picked"
            _new["picked_reason"] = str(getattr(args, "picked_reason", "") or "").strip() \
                or "人工精选（理由待补）"
            if not members:
                print("[WARN] picked 集群 members 为空：请补 --members")
        else:
            import cluster_inherit
            _new["cluster_scope"] = "inherited"
            _row = cluster_inherit.sync_cluster(_new, load(ART, {}),
                                               datetime.now().strftime("%Y-%m-%d %H:%M:%S"))
            if members and len(members) != _row["after"]:
                print(f"[NOTE] inherited：members 已按父事件「{args.event}」当日 active 成员定为 "
                      f"{_row['after']} 只（--members 只作参考）")
        cl[cid] = _new
        _dump_clusters(c)
        print(f"[OK] 候选集群 {cid}（{cl[cid]['event']}，{cl[cid]['cluster_scope']}）"
              f"成员 {len(cl[cid]['members'])}；"
              f"TTL→{cl[cid]['valid_next_trade_date'] or '未知'}，盘后收敛")
        return 0
    if not args.id:
        print("[ERR] 需要 --id")
        return 1
    if args.id not in cl:
        print(f"[ERR] 无集群 {args.id}")
        return 1
    v = _cluster_defaults(cl[args.id])
    if act == "show":
        print(json.dumps(v, ensure_ascii=False, indent=2))
        return 0
    if act == "confirm":
        if any(e.get("kind") == "post_hoc" for e in (v.get("evidence") or [])):
            print("[ERR] 集群证据含 post_hoc（只能作持仓期催化），不能 confirm")
            return 1
        v["status"] = "confirmed"
        v["confirmed_at"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        if args.event:
            v["linked_event"] = args.event if args.event != v.get("event") else v.get("event")
            v["event"] = args.event or v.get("event")
        if args.apply:
            art = load(ART, {"schema": SCHEMA, "events": {}, "stocks": {}, "unmapped": [],
                             "issues": [], "blocked": {}})
            meta = event_multiset(art)
            stocks = art.setdefault("stocks", {})
            lv = v.get("level") or "行业级"
            for m in v["members"]:
                code = m["code"]
                if code in stocks:
                    continue
                stocks[code] = {
                    "name": (m.get("name") or NAMES.get(code) or own_name(code) or code),
                    "event": v["event"], "level": lv, "kind": "题材",
                    "ev_source": "cluster:" + args.id, "conf": "中",
                    "history_hits": 0, "score": 0.0,
                    "level_weight": _level_w(lv),
                    "struct_ok": None, "event_start_date": v.get("event_start_date"),
                    "evidence_kind": v.get("evidence_kind"),
                    "evidence": [dict(e) for e in (v.get("evidence") or [])],
                    "status": "confirmed", "stale_from": "",
                    "updated": datetime.now().strftime("%Y-%m-%d"), "manual": False,
                }
                if v["event"] not in meta:
                    meta[v["event"]] = {"level": lv, "kind": "题材", "aliases": [],
                                        "status": "active", "stale_from": "", "pinned": [],
                                        "updated": ""}
            art.setdefault("events", {})
            for en in meta:
                mem = [cc for cc, s in stocks.items() if s.get("event") == en]
                art["events"][en] = {
                    "level": meta[en].get("level") or lv, "kind": meta[en].get("kind") or "题材",
                    "level_weight": _level_w(meta[en].get("level") or lv),
                    "aliases": meta[en].get("aliases") or [], "status": meta[en].get("status"),
                    "stale_from": "", "pinned": [], "members": mem,
                    "updated": datetime.now().strftime("%Y-%m-%d")}
            art["unmapped"] = [u for u in (art.get("unmapped") or [])
                               if str(u.get("code")) not in {m["code"] for m in v["members"]}]
            art["schema"] = SCHEMA
            dump(ART, art)
            print(f"[OK] confirmed {args.id} 并写入主库 {len(v['members'])} 只")
        else:
            print(f"[OK] confirmed {args.id}（未写入主库；加 --apply 才合并）")
    elif act == "block":
        v["status"] = "blocked"
        v["note"] = (args.note or v.get("note") or "")
        if args.apply:
            art = load(ART, {"schema": SCHEMA, "stocks": {}, "unmapped": [], "events": {}})
            stocks = art.setdefault("stocks", {})
            for m in v["members"]:
                code = m["code"]
                if (stocks.get(code) or {}).get("ev_source") == "cluster:" + args.id:
                    del stocks[code]
            art["unmapped"] = [u for u in (art.get("unmapped") or [])
                               if str(u.get("code")) not in {m["code"] for m in v["members"]}]
            for en, e in (art.get("events") or {}).items():
                e["members"] = [cc for cc, ss in stocks.items() if ss.get("event") == en]
            dump(ART, art)
            print(f"[OK] blocked {args.id} 并移除主库成员")
        else:
            print(f"[OK] blocked {args.id}")
    else:
        v["status"] = "candidate"
        print(f"[OK] reopen candidate {args.id}")
    cl[args.id] = v
    _dump_clusters(c)
    return 0


def cmd_mapping(args):
    art = load(ART, {}) or {}
    code = str(args.code).zfill(6)
    if args.json:
        print(json.dumps({"code": code, "events": art.get("events") or {},
                          "stocks": {code: (art.get("stocks") or {}).get(code, {})}},
                         ensure_ascii=False, indent=2))
        return 0
    s = (art.get("stocks") or {}).get(code) or {}
    if not s:
        print(f"{code} 不在事件归类库（可能为 unmapped 或未入池）")
        return 1
    print(f"{code} {s.get('name')} → {s.get('event')}（{s.get('ev_source')}）"
          f" level={s.get('level')} weight={s.get('level_weight', 1.0)}")
    print(f"  status={s.get('status')} evidence_kind={s.get('evidence_kind')} "
          f"event_start={s.get('event_start_date')} valid_next={s.get('valid_next_trade_date') or '-'}")
    for w, v in (s.get("weight") or {}).items():
        print(f"  {w}: {v}")
    print(f"  score={s.get('score')} member_of_target={s.get('member_of_target')} "
          f"has_ind_home={s.get('has_ind_home')}")
    for a in s.get("attributed") or []:
        print(f"  carrier[{a.get('state')}] {a.get('board')} non_member_of={a.get('non_member_of')} why={a.get('why')}")
    for e in s.get("evidence") or []:
        print(f"  - {e}")
    return 0


def _uplift_selftest() -> int:
    """单测（D103 验收项）：solo 题材→父存在→并入；无父→pending；0 成员→删；风格降级；幂等。"""
    global SOLO_UPLIFT, SOLO_UPLIFT_PENDING, SOLO_UPLIFT_REASON, SOLO_UPLIFT_STYLE
    _orig = (dict(SOLO_UPLIFT), set(SOLO_UPLIFT_PENDING),
             dict(SOLO_UPLIFT_REASON), set(SOLO_UPLIFT_STYLE))
    fails = []

    def chk(cond, label, extra=""):
        print(f"  {'✓' if cond else '✗'} {label}" + (f" — {extra}" if extra and not cond else ""))
        if not cond:
            fails.append(label)

    try:
        SOLO_UPLIFT = {"子题材": ("父题材",), "孤儿题材": ()}
        SOLO_UPLIFT_PENDING, SOLO_UPLIFT_REASON, SOLO_UPLIFT_STYLE = set(), {}, set()
        ev = {"父题材": {"kind": "题材", "status": "active", "level": "行业级",
                       "members": ["600001", "600002"], "aliases": []},
              "子题材": {"kind": "题材", "status": "active", "level": "单板块",
                       "members": ["600003"], "aliases": []},
              "孤儿题材": {"kind": "题材", "status": "active", "level": "单板块",
                         "members": ["600004"]},
              "空题材": {"kind": "题材", "status": "stale", "members": []}}
        st = {"600001": {"event": "父题材", "level": "行业级"},
              "600002": {"event": "父题材"},
              "600003": {"event": "子题材", "level": "单板块"},
              "600004": {"event": "孤儿题材"}}
        res = apply_solo_uplift(ev, st, "2026-12-21", None, register=False)
        chk(any(m["event"] == "子题材" and m["into"] == "父题材" for m in res["merged"]),
            "①solo 题材并入父事件", str(res["merged"]))
        chk(st["600003"]["event"] == "父题材" and "600003" in ev["父题材"]["members"],
            "①成员迁父 + stocks.event 改写")
        chk("子题材" not in ev and "空题材" not in ev, "①子事件/0 成员事件已摘除",
            f"剩 {sorted(ev)}")
        chk(any(p["event"] == "孤儿题材" for p in res["pending"])
            and ev["孤儿题材"]["status"] == "pending", "②无父 → pending 且不计事件层")
        _s = _solo_theme_stats(ev)
        chk(len(_s["theme_solo"]) == 0 and _s["rate"] == 0.0, "②题材 solo 率归零",
            f"solo={_s['theme_solo']}")
        _ev2 = json.loads(json.dumps(ev, ensure_ascii=False))
        _st2 = json.loads(json.dumps(st, ensure_ascii=False))
        _r2 = apply_solo_uplift(_ev2, _st2, "2026-12-21", None, register=False)
        chk(not _r2["merged"] and not _r2["dropped"] and not _r2["pending"], "③幂等（二次运行零动作）",
            str(_r2))
        SOLO_UPLIFT = {"地方国资": ()}
        SOLO_UPLIFT_PENDING = {"地方国资"}
        SOLO_UPLIFT_STYLE = {"地方国资"}
        ev3 = {"地方国资": {"kind": "题材", "status": "active", "members": ["600005"]}}
        st3 = {"600005": {"event": "地方国资"}}
        apply_solo_uplift(ev3, st3, "2026-12-21", None, register=False)
        chk(ev3["地方国资"]["kind"] == "风格" and ev3["地方国资"]["status"] == "pending",
            "④风格类降级（kind→风格 + pending）", str(ev3["地方国资"]))
        chk(abs(SOLO_GATE - 0.10) < 1e-9, "⑤门 = ≤10%（非 18%）")
    finally:
        SOLO_UPLIFT, SOLO_UPLIFT_PENDING, SOLO_UPLIFT_REASON, SOLO_UPLIFT_STYLE = _orig
    print(f"[SELFTEST] {'PASS' if not fails else 'FAIL'} — 失败 {len(fails)} 项")
    return 0 if not fails else 1


def cmd_uplift(args):
    """T87① 上收/降级单跑：对既有产物幂等重跑（默认 dry，--apply 才写）。"""
    if getattr(args, "selftest", False):
        return _uplift_selftest()
    art = load(ART, {"schema": SCHEMA, "events": {}, "stocks": {}, "unmapped": [], "issues": []})
    events = art.get("events") or {}
    stocks = art.get("stocks") or {}
    before = _solo_theme_stats(events)
    print(f"执行前：题材 solo {before['rate']:.1%}（{len(before['theme_solo'])}/{before['theme']}，"
          f"活跃事件 {before['events_active']}，pending {len(before['pending'])}）")
    if args.dry:
        # eve 提醒④：dry 必须深拷贝——浅拷贝的 stocks 会被迁移写回内存引用
        _dry = json.loads(json.dumps(events, ensure_ascii=False))
        _stocks_dry = json.loads(json.dumps(stocks, ensure_ascii=False))
        res = apply_solo_uplift(_dry, _stocks_dry,
                                args.date or datetime.now().strftime("%Y-%m-%d"),
                                None, register=False)
    else:
        res = apply_solo_uplift(events, stocks, args.date or datetime.now().strftime("%Y-%m-%d"),
                                art.setdefault("issues", []), register=True)
        # 幂等：上一轮已删的空事件，重跑时也保证有墓碑（墓碑不重复建，_register_tombstone 自查）
        _prev = [d.get("event") if isinstance(d, dict) else str(d)
                 for d in ((art.get("uplift") or {}).get("dropped") or [])]
        if _prev:
            res["tombstoned"] = (res.get("tombstoned") or 0) + _register_tombstone(
                _prev, args.date or datetime.now().strftime("%Y-%m-%d"))
    for m in res["merged"]:
        print(f"  ↗ {m['event']} → {m['into']}（{','.join(m['members'])}）")
    for m in res["pending"]:
        print(f"  ↓ {m['event']} → pending（{m['reason']}）")
    for d in res["dropped"]:
        print(f"  ✗ {d}（0 成员空事件，删）")
    if res["skipped_pinned"]:
        print("  · 钉住未动：" + ",".join(res["skipped_pinned"]))
    after = _solo_theme_stats(events if not args.dry else _dry)
    after.update({k: after[k] for k in ("theme", "theme_solo")})
    print(f"执行后：题材 solo {after['rate']:.1%}（{len(after['theme_solo'])}/{after['theme']}）"
          f" → 门 ≤{SOLO_GATE:.0%} "
          f"{'PASS' if after['rate'] <= SOLO_GATE else 'FAIL'}")
    if res["still_solo"]:
        print("  仍 solo（需人工/交 ind 补链）：" + ",".join(res["still_solo"][:12]))
    if args.dry:
        print("[DRY] 未写盘（加 --apply 才落）")
        return 0
    art["uplift"] = {"at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"), "by": "event_map.py uplift",
                     "before": {"rate": round(before["rate"], 4), "solo": len(before["theme_solo"]),
                                "theme": before["theme"]},
                     "after": {"rate": round(after["rate"], 4), "solo": len(after["theme_solo"]),
                               "theme": after["theme"]},
                     "merged": res["merged"], "pending": res["pending"], "dropped": res["dropped"]}
    art["counts"] = art.get("counts") or {}
    art["counts"]["events"] = len(events)
    # 落盘即刷新新鲜度：uplift 改动了 events/stocks，generated 若停在 build 时刻会「假新鲜」
    art["generated"] = art["uplift"]["at"]
    art["generated_by"] = (art.get("generated_by") or "event_map.py") + "+uplift"
    dump(ART, art)
    # 审计留痕：每次 apply 追加一行（art["uplift"] 只保留最近一次，历史靠这个 log 回溯）
    try:
        with open(os.path.join(BASE, "事件归类_uplift日志.jsonl"), "a", encoding="utf-8") as f:
            f.write(json.dumps(art["uplift"], ensure_ascii=False) + "\n")
    except Exception as e:  # noqa: BLE001
        print(f"[WARN] uplift 日志写入失败（不阻断落盘）：{e}")
    print(f"[OK] 已写 {ART}（含 uplift 记录）")
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description="事件归类库构建/校验/查询（stock-event-map/1）")
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build")
    b.add_argument("--date", default="")
    b.add_argument("--verify", action="store_true",
                   help="T129：只读重算并与盘上件比对，不写文件；一致 exit 0，有差异 exit 1")
    b.set_defaults(func=cmd_build)
    c = sub.add_parser("check")
    c.add_argument("--sample", type=int, default=0, help="生成人工抽样待标注文件（数量）")
    c.add_argument("--picks", default="")
    c.set_defaults(func=cmd_check)
    r = sub.add_parser("report")
    r.add_argument("target")
    r.set_defaults(func=cmd_report)
    st = sub.add_parser("set-stock")
    st.add_argument("code")
    st.add_argument("event")
    st.add_argument("--level", default="")
    st.add_argument("--kind", default="")
    st.add_argument("--evidence", action="append", default=[])
    st.add_argument("--add-evidence", action="append", default=[])
    st.set_defaults(func=cmd_set_stock)
    se = sub.add_parser("set-event")
    se.add_argument("event")
    se.add_argument("--level", default="")
    se.add_argument("--kind", default="")
    se.add_argument("--alias", action="append", default=[])
    se.add_argument("--stale", action="store_true")
    se.add_argument("--active", action="store_true")
    se.set_defaults(func=cmd_set_event)
    sv = sub.add_parser("set-veto")
    sv.add_argument("code")
    sv.add_argument("--ok", action="store_true", help="解除否决（恢复 struct_ok=True）")
    sv.add_argument("--note", default="")
    sv.set_defaults(func=cmd_set_veto)
    mg = sub.add_parser("merge")
    mg.add_argument("old")
    mg.add_argument("new")
    mg.add_argument("--keep-level", action="store_true")
    mg.set_defaults(func=cmd_merge)
    um = sub.add_parser("unmapped")
    um.add_argument("code")
    um.add_argument("--note", default="")
    um.set_defaults(func=cmd_unmapped)
    bk = sub.add_parser("block")
    bk.add_argument("code")
    bk.add_argument("--note", default="")
    bk.set_defaults(func=cmd_block)
    ub = sub.add_parser("unblock")
    ub.add_argument("code")
    ub.set_defaults(func=cmd_unblock)
    cl = sub.add_parser("cluster", help="pending 候选集群（candidate→confirmed/blocked）")
    cl.add_argument("action", choices=["add", "build", "show", "confirm", "block", "reopen"])
    cl.add_argument("--id", default="")
    cl.add_argument("--name", default="")
    cl.add_argument("--event", default="")
    cl.add_argument("--level", default="")
    cl.add_argument("--members", default="")
    cl.add_argument("--scope", choices=["", "inherited", "picked"], default="",
                    help="cluster_scope；缺省/空=inherited（成员继承父事件），picked=人工精选")
    cl.add_argument("--picked-reason", dest="picked_reason", default="",
                    help="picked 时必填：为什么成员不等于事件成员")
    cl.add_argument("--from", dest="from_date", default="")
    cl.add_argument("--window", type=int, default=0)
    cl.add_argument("--slot", type=int, default=0)
    cl.add_argument("--strength", default="")
    cl.add_argument("--ledger", default="", help="封板台账_实时.json；存在时自动读 window_min/same_slot_cnt/auction_strength")
    cl.add_argument("--evidence", action="append", default=[])
    cl.add_argument("--note", default="")
    cl.add_argument("--apply", action="store_true", help="confirm/block 时合并主库")
    cl.set_defaults(func=cmd_cluster)
    mp = sub.add_parser("mapping", help="个股当前归类（默认入口）")
    mp.add_argument("code")
    mp.add_argument("--json", action="store_true")
    mp.set_defaults(func=cmd_mapping)
    up = sub.add_parser("uplift", help="T87① 题材 solo 上收/降级（默认 dry，--apply 写盘）")
    up.add_argument("--apply", dest="dry", action="store_false", default=True)
    up.add_argument("--selftest", action="store_true")
    up.add_argument("--date", default="")
    up.set_defaults(func=cmd_uplift)
    args = ap.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    sys.exit(main())
