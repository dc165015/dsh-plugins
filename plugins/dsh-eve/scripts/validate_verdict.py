# -*- coding: utf-8 -*-
"""catalyst-eval v3 输出校验器（纯标准库）

用途：模型给出 verdict JSON 后先跑本脚本，把「自相矛盾 / 算错账 / 违反自家规则」挡在人读之前。
本脚本只做机械校验，不判断市场对错——判断对错靠 ledger 校准（见 calibrate.py）。

用法：
    python validate_verdict.py result.json
    python validate_verdict.py result.json --ledger D:/股票/学习/TA台账_输入.csv
    python validate_verdict.py --demo            # 内置正例，用于自检脚本本身
    python validate_verdict.py result.json --strict   # 警告也当错误

返回码：0 通过；1 有错误；2 仅警告。
"""
from __future__ import annotations

import csv
import json
import math
import os
import sys

CAPITAL = 100000.0
VERDICTS = {"可交易", "观察但不入场", "不构成催化", "NOT_EVALUABLE"}
CONFIDENCES = {"高", "中", "低"}
REASON_CODES = {"STALE_NEWS", "NO_CATALYST", "DATA_MISSING", "MISMATCH",
                "MARKET_RISK", "NOT_TRADING_DAY"}
ACTION_MAP = {"可交易": "买入", "观察但不入场": "观望"}
DRIVERS = {"政策", "产业价格", "技术产品", "事件题材", "噪音"}
LAYERS = {"主线", "次级", "个股", "噪音"}
BIASES = {"正向", "已充分定价", "负向（利好出尽）"}
MATRICES = {"双高", "盘面热叙事冷", "有故事没钱", "双冷", "单高", "未知"}
STAGES = {"萌芽", "发酵", "主升", "分歧", "退潮", "混沌"}
ENTRY_PLANS = {"次日共振确认", "回踩不破", "不参与"}
STYLES = {"保守": (0.010, 0.15), "中性": (0.012, 0.20), "激进": (0.015, 0.25)}
HOLD_ACTIONS = {"继续持有", "减仓", "清仓", "不适用"}
TIER_RANK = {"个股": 1, "次级": 2, "主线级": 3}
L3_FIELDS = ("core", "zt_tier", "ladder_gap", "auction_tag")
BANNED = ["跌破均线", "注意风险", "控制仓位", "关注量能", "逢低", "适当",
          "大概", "左右", "谨慎", "估值合理"]

errors: list[str] = []
warnings: list[str] = []
THESIS_DIR = r"D:\股票\学习\thesis"


def err(msg: str) -> None:
    errors.append(msg)


def warn(msg: str) -> None:
    warnings.append(msg)


def _num(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool)


def check_schema(d: dict) -> None:
    v = d.get("verdict")
    if v not in VERDICTS:
        err(f"verdict 非法：{v!r}")
    if d.get("confidence") not in CONFIDENCES:
        err(f"confidence 非法：{d.get('confidence')!r}")
    if v == "NOT_EVALUABLE" and d.get("reason_code") not in REASON_CODES:
        err("NOT_EVALUABLE 必须给合法 reason_code")
    if v != "NOT_EVALUABLE" and d.get("reason_code"):
        warn("非 NOT_EVALUABLE 却给了 reason_code，确认是否有意")

    one = d.get("one_line") or ""
    if not one:
        err("one_line 不能为空")
    elif len(one) > 40:
        err(f"one_line {len(one)} 字，超过 40 字上限")

    need = ("gate", "missing", "warnings", "eval_hooks")
    if v != "NOT_EVALUABLE":
        need += ("l1_quality", "l2_expectation", "l3_tradability", "l4_decay", "l5_exit")
    for key in need:
        if key not in d:
            err(f"缺字段：{key}")

    gate = d.get("gate") or {}
    for g in ("time_ok", "fresh_ok", "market_ok", "liquidity_ok"):
        if not isinstance(gate.get(g), bool):
            err(f"gate.{g} 必须是 bool")


def check_thesis_ref(d: dict) -> None:
    """可选字段 thesis_ref：必须指向 thesis/cards 或 candidates 中真实存在的命题卡（2026-12-21 起校验）。"""
    ref = d.get("thesis_ref")
    if ref in (None, ""):
        return
    if not isinstance(ref, str) or not ref.startswith("TH-"):
        err(f"thesis_ref 非法：{ref!r}（应为 TH-… 字符串）")
        return
    cards = os.path.join(THESIS_DIR, "cards", f"{ref}.json")
    cands = os.path.join(THESIS_DIR, "candidates", f"{ref}.json")
    if not os.path.exists(cards) and not os.path.exists(cands):
        err(f"thesis_ref 指向不存在的命题卡：{ref}")
        return
    for pth in (cards, cands):
        if os.path.exists(pth):
            try:
                c = json.load(open(pth, encoding="utf-8"))
                st = c.get("status")
                if st in ("closed", "falsified", "rejected"):
                    warn(f"thesis_ref {ref} 状态为 {st}（命题已结束）")
            except Exception as e:  # noqa: BLE001
                warn(f"thesis_ref {ref} 命题卡读取失败：{e}")
            break


def check_gate(d: dict) -> None:
    gate = d.get("gate") or {}
    blocked = [k for k, val in gate.items() if val is False]
    if blocked and d.get("verdict") == "可交易":
        err(f"gate 有 false（{', '.join(blocked)}）却判定可交易")
    if gate.get("time_ok") is False and d.get("verdict") not in ("不构成催化", "NOT_EVALUABLE"):
        err("time_ok=false 必须输出 不构成催化 或 NOT_EVALUABLE")
    if gate.get("market_ok") is False and d.get("verdict") == "可交易":
        err("environment 门否决（market_ok=false）时只能观察，不得可交易")
    if gate.get("liquidity_ok") is False and d.get("verdict") == "可交易":
        err("流动性门否决（liquidity_ok=false）时不得可交易")


def check_l1(d: dict) -> None:
    l1 = d.get("l1_quality") or {}
    if l1.get("driver") not in DRIVERS:
        err(f"l1.driver 非法：{l1.get('driver')!r}")
    if l1.get("layer") not in LAYERS:
        err(f"l1.layer 非法：{l1.get('layer')!r}（主线/次级/个股/噪音）")
    per = l1.get("persistence") or ""
    if not any(per.startswith(x) for x in ("强", "中", "弱")):
        err(f"l1.persistence 必须以 强/中/弱 开头：{per!r}")
    if l1.get("grade") not in {"A", "B", "C"}:
        err(f"l1.grade 非法：{l1.get('grade')!r}")
    iss = l1.get("issuer_level")
    if iss is not None and iss not in ("G1", "G2", "G3", "G4", "G5"):
        err(f"l1.issuer_level 非法：{iss!r}（G1–G5，见 §5.5）")
    w = l1.get("weight")
    if w is not None and not (_num(w) and 0 <= float(w) <= 1):
        err(f"l1.weight 非法：{w!r}（0–1）")
    if l1.get("driver") == "噪音" and d.get("verdict") not in ("不构成催化", "NOT_EVALUABLE"):
        err("driver=噪音 必须输出「不构成催化」或 NOT_EVALUABLE")
    if l1.get("layer") == "噪音" and d.get("verdict") not in ("不构成催化", "NOT_EVALUABLE"):
        err("layer=噪音 必须输出「不构成催化」或 NOT_EVALUABLE")


def check_l2(d: dict) -> None:
    l2 = d.get("l2_expectation") or {}
    if l2.get("bias") not in BIASES:
        err(f"l2.bias 非法：{l2.get('bias')!r}")
    if l2.get("matrix") not in MATRICES:
        err(f"l2.matrix 非法：{l2.get('matrix')!r}")
    fs = l2.get("first_seen")
    if fs is not None and not isinstance(fs, bool):
        err("l2.first_seen 必须是 true/false/null")
    if fs is False and l2.get("bias") == "正向" and not l2.get("override"):
        warn("非首现（已发酵）却给「正向」，需要在 note 说明为何仍未被定价")

    ms, md = l2.get("market_score"), l2.get("media_score")
    m = l2.get("matrix")
    if _num(ms) and _num(md):
        if ms >= 0.7 and md >= 0.6:
            want = "双高"
        elif ms >= 0.7 and md < 0.2:
            want = "盘面热叙事冷"
        elif ms < 0.3 and md >= 0.6:
            want = "有故事没钱"
        elif ms < 0.3 and md < 0.2:
            want = "双冷"
        else:
            want = "单高"
        if m != want:
            err(f"广度矩阵与数值不符：market={ms} media={md} 应为「{want}」，实际「{m}」")
    elif m != "未知":
        err("market_score/media_score 缺失时 matrix 必须写「未知」")

    if l2.get("bias") == "负向（利好出尽）" and d.get("verdict") == "可交易":
        err("bias 为负向时不得判定可交易")


def check_l3(d: dict) -> None:
    l3 = d.get("l3_tradability") or {}
    tier = l3.get("zt_tier")
    if tier not in TIER_RANK:
        err(f"l3.zt_tier 非法：{tier!r}")
        return
    zt, ratio = l3.get("zt_today"), l3.get("zt_ratio")
    if _num(zt) and _num(ratio):
        # 「取低档」：家数够但占比不够，或占比够但家数不够，都只降一档，不倒扣到底。
        if zt >= 8 and ratio >= 0.08:
            allowed = 3
        elif zt >= 8 or (3 <= zt <= 7 and ratio >= 0.03):
            allowed = 2
        else:
            allowed = 1
        if TIER_RANK[tier] > allowed:
            err(f"涨停档取低档失败：zt={zt} 占比={ratio} 最高只能「"
                f"{[k for k, r in TIER_RANK.items() if r == allowed][0]}」，实际「{tier}」")

    role = l3.get("role")
    if role not in {"龙头", "中军", "跟风", "补涨", "无"}:
        err(f"l3.role 非法：{role!r}")
    layer = l3.get("buy_layer")
    if layer not in {"龙头", "中军", "补涨", "不参与"}:
        err(f"l3.buy_layer 非法：{layer!r}")

    tag = l3.get("auction_tag")
    au = d.get("_auction_used")
    if au is None:
        if tag not in ("无数据", "未知"):
            warn(f"输入没有 auction，却给了 auction_tag={tag!r}")
    elif tag == "抢筹":
        if not (au.get("mean_pct", -9) >= 3 and au.get("up_ratio", -1) >= 0.6
                and au.get("zt_gap", 99) <= 2):
            err(f"竞价标签「抢筹」与数值不符：{au}")
    elif tag == "低预期":
        if not (au.get("mean_pct", 9) < 0):
            err(f"竞价标签「低预期」要求 mean_pct<0，实际 {au.get('mean_pct')}")
    elif tag == "分化":
        if not (au.get("mean_pct", 0) >= 3 and au.get("up_ratio", 1) < 0.4):
            err(f"竞价标签「分化」要求 mean_pct≥3 且 up_ratio<0.4，实际 {au}")
    elif tag == "一字":
        if not (au.get("zt_gap", 0) >= 5):
            err(f"竞价标签「一字」要求 zt_gap≥5，实际 {au.get('zt_gap')}")
    elif tag not in {"强势", "平淡", "无数据", "未知"}:
        warn(f"auction_tag 未在文档枚举内：{tag!r}")

    gap = l3.get("ladder_gap")
    if gap not in ("无", "缺口", "无数据"):
        err(f"l3.ladder_gap 非法：{gap!r}")

    if layer == "中军" and not l3.get("core"):
        err("buy_layer=中军 但没有给出 core")
    if d.get("verdict") == "可交易" and layer == "不参与":
        err("buy_layer=不参与 与 verdict=可交易 矛盾")


def check_missing(d: dict) -> None:
    missing = d.get("missing") or []
    if not isinstance(missing, list):
        err("missing 必须是数组")
        return
    for m in missing:
        if not isinstance(m, str) or not m:
            err("missing 元素必须是非空字符串")
    l3 = d.get("l3_tradability") or {}
    l3_missing = [f for f in L3_FIELDS if l3.get(f) in (None, "", "未知", "无数据")]
    if len(missing) >= 3 and l3_missing and d.get("verdict") == "可交易":
        err(f"缺失 {len(missing)} 项且 L3 缺 {', '.join(l3_missing)}，不得可交易")
    if len(missing) >= 2 and d.get("confidence") == "高":
        err(f"缺失 {len(missing)} 项，confidence 不得为「高」（规则：每缺一项降一档）")
    if l3_missing and d.get("verdict") == "可交易":
        warn(f"L3 缺项：{', '.join(l3_missing)}")


def check_lert(d: dict) -> None:
    l4 = d.get("l4_decay") or {}
    if l4.get("stage") not in STAGES:
        err(f"l4.stage 非法：{l4.get('stage')!r}")
    if d.get("verdict") == "可交易" and l4.get("stage") == "退潮":
        err("阶段=退潮 时不得判定可交易")


def check_l5(d: dict) -> None:
    l5 = d.get("l5_exit") or {}
    plan = l5.get("entry_plan")
    if plan not in ENTRY_PLANS:
        err(f"l5.entry_plan 非法：{plan!r}")
    if l5.get("hold_action") not in HOLD_ACTIONS:
        err(f"l5.hold_action 非法：{l5.get('hold_action')!r}")

    scen = d.get("scenarios")
    if not isinstance(scen, list) or len(scen) != 3:
        err("scenarios 必须正好 3 条（强/中/弱）")
    else:
        for s in scen:
            for k in ("name", "trigger", "action"):
                if not s.get(k):
                    err(f"scenarios 缺 {k}：{s}")

    if d.get("verdict") != "可交易":
        return
    if plan == "不参与":
        err("entry_plan=不参与 却判定可交易")

    style = l5.get("style")
    if style not in STYLES:
        err(f"l5.style 非法：{style!r}（保守/中性/激进）")
        return
    try:
        entry = float(l5["entry_ref"])
        stop = float(l5["stop"])
        shares = int(l5["shares"])
        size = float(l5["size_yuan"])
        max_loss = float(l5["max_loss"])
        stop_pct = float(l5["stop_pct"])
    except (KeyError, TypeError, ValueError):
        err("可交易必须给出 entry_ref/stop/stop_pct/size_yuan/shares/max_loss")
        return

    if not l5.get("stop_anchor"):
        err("可交易必须给 stop_anchor（止损锚点：涨停价/启动日量下沿/竞价价等）")
    if entry <= 0 or stop <= 0:
        err("entry_ref / stop 必须为正数")
        return
    if stop >= entry:
        err(f"止损价 {stop} 不低于入场价 {entry}（多头口径）")
        return
    if shares <= 0 or shares % 100 != 0:
        err(f"股数必须为 100 的正整数倍，实际 {shares}")
    calc_shares = math.floor(size / entry / 100) * 100
    if calc_shares != shares:
        err(f"股数与仓位不符：floor({size}/{entry}/100)*100 = {calc_shares}，实际 {shares}")
    calc_loss = shares * (entry - stop)
    if abs(calc_loss - max_loss) > 1.0:
        err(f"最大亏损算错：{shares}×({entry}-{stop}) = {calc_loss:.0f}，实际 {max_loss:.0f}")
    calc_pct = (entry - stop) / entry * 100
    if abs(calc_pct - stop_pct) > 0.05:
        err(f"止损幅度算错：应为 {calc_pct:.2f}%，实际 {stop_pct}")

    risk, cap = STYLES[style]
    if size > CAPITAL * cap + 1e-6:
        err(f"单票仓位 {size:.0f} 超过 {style} 档上限 {CAPITAL * cap:.0f}")
    budget = CAPITAL * risk
    if max_loss > budget * 1.02:
        err(f"最大亏损 {max_loss:.0f} 超过 {style} 档风险预算 {budget:.0f}")

    ev = d.get("evidence") or []
    if len(ev) < 3:
        err(f"可交易至少需要 3 条 evidence，实际 {len(ev)}")
    for e in ev:
        if e.get("grade") not in {"A", "B", "C"}:
            err(f"evidence 等级非法：{e}")
        if e.get("grade") == "B" and not e.get("formula"):
            err(f"B 级证据必须写 formula：{e.get('claim')}")


def check_banned(d: dict) -> None:
    blobs = [("one_line", d.get("one_line"))]
    l1 = d.get("l1_quality") or {}
    l2 = d.get("l2_expectation") or {}
    l3 = d.get("l3_tradability") or {}
    l4 = d.get("l4_decay") or {}
    l5 = d.get("l5_exit") or {}
    blobs += [("l1.why", l1.get("why")), ("l2.note", l2.get("note")),
              ("l3.flow_note", l3.get("flow_note")), ("l4.aux_signal", l4.get("aux_signal")),
              ("l5.stop_anchor", l5.get("stop_anchor"))]
    for s in d.get("scenarios") or []:
        blobs += [("scenarios.trigger", s.get("trigger")), ("scenarios.action", s.get("action"))]
    for name, txt in blobs:
        if not isinstance(txt, str):
            continue
        for w in BANNED:
            if w in txt:
                err(f"{name} 含禁用模糊词「{w}」：{txt[:40]}")


def check_ledger(d: dict) -> None:
    row = d.get("ledger_row")
    if not row:
        if d.get("verdict") in ACTION_MAP:
            warn("可交易/观察 却没有 ledger_row")
        return
    expect = ACTION_MAP.get(d.get("verdict"))
    if expect and row.get("action") != expect:
        err(f"台账 action={row.get('action')!r} 与 verdict={d.get('verdict')!r} 不一致（应为 {expect}）")
    if d.get("verdict") in ("不构成催化", "NOT_EVALUABLE"):
        warn("不构成催化/NOT_EVALUABLE 不应写台账行")
    conf = row.get("confidence")
    if _num(conf) and not (0 <= conf <= 1):
        err(f"台账 confidence 必须是 0–1，实际 {conf}")
    if row.get("risk") not in {"低", "中", "高"}:
        err(f"台账 risk 非法：{row.get('risk')!r}")
    sp = (d.get("l5_exit") or {}).get("stop_pct")
    if d.get("verdict") == "可交易" and _num(sp):
        want = "低" if sp <= 5 else ("中" if sp <= 8 else "高")
        if row.get("risk") != want:
            err(f"台账 risk 与止损幅度不符：stop_pct={sp} → 应为「{want}」，实际「{row.get('risk')}」")
    base = {"高": 0.75, "中": 0.55, "低": 0.35}.get(d.get("confidence"))
    if base and _num(conf) and abs(conf - base) > 0.2:
        warn(f"台账 confidence={conf} 与档位基准 {base} 偏离过大")


def append_ledger(row: dict, path: str) -> None:
    fields = ["date", "code", "name", "action", "confidence", "risk", "state", "theme", "note"]
    exists = os.path.exists(path) and os.path.getsize(path) > 0
    with open(path, "a", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore")
        if not exists:
            w.writeheader()
        w.writerow({k: row.get(k, "") for k in fields})
    print(f"[ledger] 已追加到 {path}")


DEMO = {
    "verdict": "可交易", "reason_code": None, "confidence": "中",
    "one_line": "算力订单落地，中军放量，次日共振可跟",
    "gate": {"time_ok": True, "fresh_ok": True, "market_ok": True, "liquidity_ok": True},
    "l1_quality": {"driver": "技术产品", "persistence": "中（3–5日）",
                   "why": "公告订单 3.2 亿，占去年营收 12%，有交付节点", "grade": "C",
                   "layer": "次级"},
    "l2_expectation": {"first_seen": True, "media_score": 0.9, "market_score": 0.75,
                       "bias": "正向", "matrix": "双高", "note": "首现 + 双高，尚未充分定价"},
    "l3_tradability": {"core": "奥普光电", "core_amt3d_yi": 12.4, "core_rank": "前1/3（2/26）",
                       "zt_today": 9, "zt_ratio": 0.09, "zt_tier": "主线级",
                       "auction_tag": "抢筹", "ladder_gap": "无",
                       "role": "中军", "buy_layer": "中军", "flow_note": "全量净买 +6.1%，主力净额未取"},
    "l4_decay": {"stage": "发酵", "zt_trend": "增", "aux_signal": "无"},
    "l5_exit": {"entry_plan": "次日共振确认", "entry_ref": 22.00, "stop": 20.50,
                "stop_anchor": "启动日涨停价 20.48 上方一档", "stop_pct": 6.82,
                "size_yuan": 17600, "shares": 800, "max_loss": 1200,
                "style": "中性", "hold_action": "不适用",
                "t1_sell_rules": ["竞价 < 前收×0.98 → 开盘走",
                                  "开盘 30 分钟跌破开盘价且 15 分钟不收回 → 走",
                                  "第 3 日仍不创建仓日高点 → 减半"]},
    "scenarios": [
        {"name": "强", "trigger": "竞价 ≥ +5% 且中军高开不破", "action": "按计划买入 800 股"},
        {"name": "中", "trigger": "竞价 -2%~+2% 且开盘 30 分钟站上均价", "action": "只做回踩不破，半仓"},
        {"name": "弱", "trigger": "低开 > 3% 或中军放量下跌", "action": "不参与，撤单"},
    ],
    "evidence": [
        {"claim": "事件涨停占全市场比例", "grade": "B", "formula": "zt_today/market.zt = 9/100", "value": 0.09},
        {"claim": "中军 3 日成交额", "grade": "A", "formula": None, "value": 12.4},
        {"claim": "广度矩阵", "grade": "B", "formula": "0.6×0.75+0.4×0.9", "value": 0.81},
    ],
    "missing": ["sellside"], "warnings": [],
    "_auction_used": {"mean_pct": 4.2, "up_ratio": 0.7, "zt_gap": 1},
    "eval_hooks": {"t1_auction_pct": None, "t1_open30_dir": None, "t1_zt": None},
    "ledger_row": {"date": "2026-12-08", "code": "002338", "name": "奥普光电",
                   "action": "买入", "confidence": 0.55, "risk": "中",
                   "state": "发酵", "theme": "算力", "note": "示例行"},
}


def run_checks(d: dict, ledger: str | None, inp: dict | None = None) -> int:
    errors.clear()
    warnings.clear()
    d = dict(d)
    d.setdefault("_auction_used", None)
    if inp and isinstance(inp.get("auction"), dict):
        d["_auction_used"] = inp["auction"]
    check_schema(d)
    check_thesis_ref(d)
    check_gate(d)
    if d.get("verdict") != "NOT_EVALUABLE":
        check_l1(d)
        check_l2(d)
        check_l3(d)
        check_missing(d)
        check_lert(d)
        check_l5(d)
    else:
        check_missing(d)
    check_banned(d)
    check_ledger(d)
    for e in errors:
        print(f"[错误] {e}")
    for w in warnings:
        print(f"[警告] {w}")
    if ledger and d.get("ledger_row") and not errors:
        append_ledger(d["ledger_row"], ledger)
    if errors:
        print(f"\n未通过：{len(errors)} 个错误")
        return 1
    print("通过" + (f"（{len(warnings)} 个警告）" if warnings else ""))
    return 2 if warnings else 0


def main(argv: list[str]) -> int:
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:  # noqa: BLE001
        pass
    strict = "--strict" in argv
    argv = [a for a in argv if a != "--strict"]

    if "--demo" in argv:
        rc = run_checks(DEMO, None)
        return 1 if (strict and rc == 2) else rc

    if not argv:
        print(__doc__)
        return 2
    path = argv[0]
    ledger = None
    if "--ledger" in argv:
        ledger = argv[argv.index("--ledger") + 1]
    inp = None
    if "--input" in argv:
        ipath = argv[argv.index("--input") + 1]
        try:
            with open(ipath, encoding="utf-8") as f:
                inp = json.load(f)
            print(f"[input] 已读取 {ipath}")
        except Exception as e:  # noqa: BLE001
            print(f"[错误] 读取 input 失败：{e}")
            return 1
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except Exception as e:  # noqa: BLE001
        print(f"[错误] 读取 JSON 失败：{e}")
        return 1

    # 若 JSON 自带输入字段（pull_fields 产物 + 结论合并），把 auction 传进去
    if isinstance(data.get("auction"), dict):
        data["_auction_used"] = data["auction"]
    else:
        data.pop("_auction_used", None)
    rc = run_checks(data, ledger, inp)
    return 1 if (strict and rc == 2) else rc


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
