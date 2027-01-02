#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""vis 盘中实时改判（I17）· 只读判定脚本

规则：D:/股票/学习/vis/盘中改判规则.md  v1.0
默认只打印判定 JSON（dry-run）；--write 只在触发且当日尚未锁定（vis/盘中改判.json）时落盘：
  vis/日报/盘中改判_YYYY-MM-DD.md   人读
  vis/盘中改判.json                 机读 schema=vis.intraday_override/1
不写 盘中环境.json / 环境数据.json / 分钟数据 jsonl / 报告 / sec/交接簿.json。
"""
import argparse
import json
import os
import re
import sys
from datetime import datetime, timedelta
from pathlib import Path

try:
    from cal_vis import trading_state
except ImportError:  # 以绝对路径/importlib 加载时
    import importlib.util as _ilu
    _spec = _ilu.spec_from_file_location("cal_vis", str(Path(__file__).resolve().parent / "cal_vis.py"))
    _m = _ilu.module_from_spec(_spec); _spec.loader.exec_module(_m)
    trading_state = _m.trading_state

RULE_VERSION = "I17/v1.0"
SCHEMA = "vis.intraday_override/1"
SCORE_SCHEMA = "vis.env_score/1"
SCORE_VERSION = "1.0"

# 默认 I17 阈值
ZT_TRIGGER = 60            # zt > 60（严格）
AMT_TOTAL = 12500.0        # metrics.amount >= 12500 亿 直通
PROJ_REF = 12500.0         # 1.25 万亿
PROJ_BUFFER = 1.05         # 同段外推缓冲 5%
PROJ_TRIGGER = PROJ_REF * PROJ_BUFFER  # 13125 亿
MIN_MINUTE = 60            # same_window.minute >= 60 （10:30 后）
MIN_DAYS = 10              # 同段基线样本下限
FRESH_SEC = 900            # 快照新鲜度上限（秒；S10 2026-12-24 600→900 = 15 分钟）
TP_WINDOW_SEC = 600        # 时点交叉验证窗口（秒；仅与距快照 <=10 分钟的时点行比对）
R20_MAX = 1.6              # r20 合理上限（12-21 10:15 glitch = 2.03）
AMT_MAX = 30000.0          # 会时段内成交额上限（亿）
ZT_MAX = 400

ALLOWED_FIELDS = ["zt", "dt", "cont", "up_ratio", "ma20_ratio", "height",
                  "amount", "proj_amount", "proj_linear", "r20", "r5", "r1",
                  "minute", "elapsed"]


def parse_ts(s):
    return datetime.strptime(str(s).strip(), "%Y-%m-%d %H:%M:%S")


def trading_minute(ts):
    """交易分钟（09:30=0；11:30=120；13:00-13:00 夹在 120；15:00=240）"""
    m = ts.hour * 60 + ts.minute
    if m < 9 * 60 + 30:
        return -1
    if m <= 11 * 60 + 30:
        return m - (9 * 60 + 30)
    if m < 13 * 60:
        return 120
    if m >= 15 * 60:
        return 240
    return 120 + (m - 13 * 60)


def _f(v, default=None):
    try:
        if v is None or v == "":
            return default
        return float(v)
    except (TypeError, ValueError):
        return default


# --------------------------------------------------------------------------- 解析
def parse_report_override(report_text):
    """从盘前报告找 ```intraday_override JSON 块。返回 (block|None, error|None)。"""
    if not report_text:
        return None, None
    m = re.search(r"```intraday_override\s*\n(.*?)```", report_text, re.S)
    if not m:
        return None, None
    try:
        block = json.loads(m.group(1))
        if not isinstance(block, dict):
            return None, "override block is not an object"
        return block, None
    except Exception as e:  # noqa: BLE001
        return None, f"{type(e).__name__}: {e}"


def parse_before(report_text):
    """解析 环境结论 报告 §3.2 表：参与率 / 仓位上限（取行内第一个百分数）。"""
    before = {"participation": None, "position_cap": None}
    if not report_text:
        return before
    for line in report_text.splitlines():
        s = line.strip()
        if not s.startswith("|"):
            continue
        cells = [c.strip() for c in s.strip("|").split("|")]
        if len(cells) < 2:
            continue
        key = re.sub(r"[*`\s]", "", cells[0])
        if key in ("参与率", "仓位上限"):
            field = "participation" if key == "参与率" else "position_cap"
            m = re.search(r"(\d+(?:\.\d+)?)\s*%", s)
            if m and before[field] is None:
                v = float(m.group(1))
                before[field] = int(v) if v.is_integer() else v
    return before


def read_timepoint_rows(path, date_str):
    rows = []
    p = Path(path)
    if not p.exists():
        return rows
    for line in p.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            r = json.loads(line)
        except Exception:  # noqa: BLE001
            continue
        if str(r.get("date", date_str)) != date_str and not r.get("ts"):
            continue
        if r.get("src") not in ("live", "replay", None):
            continue
        if r.get("src") == "replay":
            continue
        rows.append(r)
    return rows


def latest_live_row(rows, generated):
    """ts <= generated 的最后一条有效时点行。"""
    best = None
    for r in rows:
        try:
            ts = parse_ts(r["ts"])
        except Exception:  # noqa: BLE001
            continue
        if ts <= generated and (best is None or ts >= best[0]):
            best = (ts, r)
    return best


# --------------------------------------------------------------------------- 判定
def evaluate(doc, avg20_daily, now, timepoint_rows=None, report_text=None):
    """纯函数判定。doc = 盘中环境.json 内容；返回结果 dict。"""
    res = {
        "schema": SCHEMA, "rule_version": RULE_VERSION, "checked_at": now.strftime("%Y-%m-%d %H:%M:%S"),
        "triggered": False, "reason": "", "notes": [],
        "readings": {}, "conditions": {}, "guards": {}, "before": {}, "after": {},
        "override": None,
    }
    notes = res["notes"]
    conditions = res["conditions"]
    guards = res["guards"]
    today = now.strftime("%Y%m%d")

    # ---------- 基础字段
    gen_s = str(doc.get("generated") or "")
    try:
        gen = parse_ts(gen_s)
    except Exception:  # noqa: BLE001
        gen = None
    met = doc.get("metrics") or {}
    sw = met.get("same_window") or {}
    zt = _f(met.get("zt"))
    dt = _f(met.get("dt"))
    amount = _f(met.get("amount"))
    up_ratio = _f(met.get("up_ratio"))
    ma20_ratio = _f(met.get("ma20_ratio"))
    cont = _f(met.get("cont"))
    height = _f(met.get("height"))
    elapsed = _f(doc.get("elapsed"))
    state = str(doc.get("state") or "")
    state_note = str(doc.get("state_note") or "")
    provisional = doc.get("provisional") is True
    r20 = _f(sw.get("r20"))
    if r20 is None:
        r20 = _f(sw.get("ratio"))
    r5 = _f(sw.get("r5"))
    r1 = _f(sw.get("r1"))
    base20 = _f(sw.get("base20"))
    minute = _f(sw.get("minute"))
    days = _f(sw.get("days"))
    avg20 = _f(avg20_daily)

    f = (elapsed / 100.0) if elapsed is not None else None
    proj_amount = (avg20 * r20) if (avg20 and r20 is not None) else None
    proj_linear = (amount / f) if (amount is not None and f and f > 0) else None
    vp = (doc.get("volprice") or {})

    readings = {
        "generated": gen_s, "date": str(doc.get("date")), "elapsed": elapsed,
        "fraction_of_day": round(f, 4) if f is not None else None,
        "minute": minute, "minute_over_240": round(minute / 240.0, 4) if minute is not None else None,
        "zt": zt, "dt": dt, "amount": amount, "r20": r20, "r5": r5, "r1": r1,
        "base20": base20, "days": days, "avg20_daily": avg20,
        "proj_amount": round(proj_amount, 1) if proj_amount is not None else None,
        "proj_linear": round(proj_linear, 1) if proj_linear is not None else None,
        "up_ratio": up_ratio, "ma20_ratio": ma20_ratio, "cont": cont, "height": height,
        "state": state, "state_base": doc.get("state_base"), "state_note": state_note,
        "provisional": provisional, "volprice": vp,
        "amount_ratio": _f(met.get("amount_ratio")), "ratio_mode": met.get("ratio_mode"),
    }
    res["readings"] = readings

    def fail(code, detail=""):
        res["triggered"] = False
        res["reason"] = code
        if detail:
            notes.append(detail)
        return res

    # ---------- 护栏
    # G1 日期
    g1 = str(doc.get("date", "")) == today
    guards["G1_date"] = {"pass": g1, "detail": f"date={doc.get('date')} today={today}"}

    # G2 新鲜度
    age = None
    if gen is not None:
        age = (now - gen).total_seconds()
    g2 = (age is not None) and (0 <= age <= FRESH_SEC)
    guards["G2_fresh"] = {"pass": g2, "detail": f"age_sec={age}"}

    # G3 状态自洽
    low_state = ("冰点" in state or "冰点" in state_note)
    g3 = (not provisional) and not (low_state and (zt is not None and zt <= 31))
    guards["G3_state_consistent"] = {
        "pass": g3, "detail": f"provisional={provisional} state={state} zt={zt} low_state={low_state}"}

    # G4 时标一致
    exp_min = trading_minute(gen) if gen is not None else None
    g4 = (minute is not None) and (exp_min is not None) and (exp_min >= 0) and abs(minute - exp_min) <= 5
    guards["G4_clock"] = {"pass": g4, "detail": f"same_window.minute={minute} expected={exp_min}"}

    # G5/G6 时点交叉验证与单调性
    g5, g6 = True, True
    d5, d6 = "timepoint_missing (skip)", "timepoint_missing (skip)"
    if gen is not None and timepoint_rows:
        lr = latest_live_row(timepoint_rows, gen)
        if lr is None:
            d5 = d6 = "no live row <= generated (skip)"
        else:
            ts_row, row = lr
            row_age = (gen - ts_row).total_seconds()
            if row_age > TP_WINDOW_SEC:
                d5 = d6 = f"last live row {ts_row:%H:%M:%S} older than {TP_WINDOW_SEC}s (skip)"
            else:
                tp_zt = _f(row.get("zt"))
                tp_amt = _f(row.get("amount"))
                if tp_zt is not None and zt is not None:
                    tol = max(10.0, 0.2 * zt)
                    g5 = abs(zt - tp_zt) <= tol
                    d5 = f"zt={zt} tp.zt={tp_zt} tol={tol:.1f} tp.ts={ts_row:%H:%M:%S}"
                else:
                    d5 = "tp.zt missing (skip)"
                if tp_amt is not None and amount is not None:
                    g6 = amount >= 0.95 * tp_amt
                    d6 = f"amount={amount} tp.amount={tp_amt} floor={0.95 * tp_amt:.1f}"
                else:
                    d6 = "tp.amount missing (skip)"
    guards["G5_timepoint_zt"] = {"pass": g5, "detail": d5}
    guards["G6_monotonic_amount"] = {"pass": g6, "detail": d6}

    # G7 范围 sanity
    g7 = True
    g7d = []
    if amount is None or not (0 < amount <= AMT_MAX):
        g7 = False; g7d.append(f"amount={amount} out of (0,{AMT_MAX}]")
    if zt is None or not (0 <= zt <= ZT_MAX):
        g7 = False; g7d.append(f"zt={zt} out of [0,{ZT_MAX}]")
    if up_ratio is not None and not (0 <= up_ratio <= 1):
        g7 = False; g7d.append(f"up_ratio={up_ratio} out of [0,1]")
    if r20 is not None and not (0 < r20 <= R20_MAX):
        g7 = False; g7d.append(f"r20={r20} out of (0,{R20_MAX}]")
    guards["G7_range"] = {"pass": g7, "detail": "; ".join(g7d) or "ok"}

    # G8 自定义块
    block, berr = parse_report_override(report_text)
    res["override"] = block if block is not None else ({"parse_error": berr} if berr else None)
    g8 = True
    g8d = "no override block"
    if berr:
        g8 = False; g8d = f"parse_error={berr}"
    elif block is not None:
        if block.get("enabled") is False:
            g8 = False; g8d = "override.enabled=false"
        else:
            g8d = "override block enabled"
    if report_text and ("停用盘中改判" in report_text):
        g8 = False; g8d += "; report contains '停用盘中改判'"
    guards["G8_override"] = {"pass": g8, "detail": g8d}

    # ---------- 触发条件
    # T4 时间窗
    t4 = False
    if gen is not None:
        hms = gen.strftime("%H:%M:%S")
        t4 = ("09:31:00" <= hms <= "14:59:59")
    conditions["T4_window"] = {"pass": t4, "detail": f"generated={gen_s} window=09:31:00..14:59:59"}

    # T3 分钟
    t3 = (minute is not None) and (minute >= MIN_MINUTE)
    conditions["T3_minute"] = {"pass": t3, "detail": f"minute={minute} >= {MIN_MINUTE}"}

    # T5 基线
    t5 = (days is not None and days >= MIN_DAYS) and (base20 is not None and base20 > 0) and (r20 is not None)
    conditions["T5_baseline"] = {"pass": t5, "detail": f"days={days} base20={base20} r20={r20}"}

    # T1 涨停
    t1 = (zt is not None) and (zt > ZT_TRIGGER)
    conditions["T1_zt"] = {"pass": t1, "detail": f"zt={zt} > {ZT_TRIGGER}"}

    # T2 成交额：同段外推或累计直通
    t2_proj = (proj_amount is not None) and (proj_amount >= PROJ_TRIGGER)
    t2_total = (amount is not None) and (amount >= AMT_TOTAL)
    t2 = t2_proj or t2_total
    conditions["T2_amount"] = {
        "pass": t2,
        "detail": (f"proj_amount={None if proj_amount is None else round(proj_amount, 1)} (avg20={avg20} x r20={r20}) "
                   f">= {PROJ_TRIGGER:.0f} -> {t2_proj}; amount={amount} >= {AMT_TOTAL:.0f} -> {t2_total}; "
                   f"proj_linear={None if proj_linear is None else round(proj_linear, 1)} (仅参考)"),
    }

    # 自定义条件块（默认 I17 的话 all 为空）
    custom_ok, custom_detail = True, []
    if isinstance(block, dict) and block.get("enabled", True) is not False and not berr:
        allc = block.get("all") or []
        if not isinstance(allc, list):
            custom_ok = False; custom_detail.append("all is not a list")
        else:
            for c in allc:
                field = c.get("field"); op = c.get("op"); val = _f(c.get("value"))
                if field not in ALLOWED_FIELDS:
                    custom_ok = False; custom_detail.append(f"unknown field {field}"); continue
                lv = readings.get(field)
                ok = False
                if lv is not None and val is not None:
                    try:
                        lv = float(lv)
                        ok = {">": lv > val, ">=": lv >= val, "<": lv < val, "<=": lv <= val, "==": lv == val}[op]
                    except KeyError:
                        custom_ok = False; custom_detail.append(f"unknown op {op}"); continue
                else:
                    custom_detail.append(f"{field} missing")
                custom_detail.append(f"{field}={lv} {op} {val} -> {ok}")
                if not ok:
                    custom_ok = False
    conditions["T6_override_all"] = {"pass": custom_ok, "detail": "; ".join(custom_detail) or "default I17"}

    # ---------- 汇总（顺序即优先级）
    order = [("G1_date", None), ("G2_fresh", None), ("G3_state_consistent", None),
             ("G4_clock", None), ("G5_timepoint_zt", None), ("G6_monotonic_amount", None),
             ("G7_range", None), ("G8_override", None),
             ("T4_window", None), ("T3_minute", "minute_lt_60"), ("T5_baseline", "baseline_insufficient"),
             ("T6_override_all", "override_conditions_not_met"),
             ("T1_zt", "zt_le_60"), ("T2_amount", "amount_below_threshold")]
    all_ok = True
    first_fail = None
    for name, code in order:
        src = guards if name.startswith("G") else conditions
        if src[name]["pass"]:
            continue
        all_ok = False
        if first_fail is None:
            first_fail = code if code else name
    if all_ok:
        res["triggered"] = True
        res["reason"] = "triggered"
    else:
        res["triggered"] = False
        res["reason"] = first_fail
    res["all_pass"] = all_ok

    # ---------- 改前 / 改后
    before = parse_before(report_text)
    res["before"] = before
    label = "反弹首日"
    part_after = 50
    cap_after = 40
    allow_downgrade = False
    if isinstance(block, dict) and block.get("enabled", True) is not False and not berr:
        label = str(block.get("label") or label)
        part_after = _f(block.get("participation"), part_after)
        cap_after = _f(block.get("position_cap"), cap_after)
        allow_downgrade = block.get("allow_downgrade") is True
    part_after = int(part_after) if float(part_after).is_integer() else part_after
    cap_after = int(cap_after) if float(cap_after).is_integer() else cap_after
    if not allow_downgrade:
        if isinstance(before.get("participation"), (int, float)):
            part_after = max(part_after, before["participation"])
        if isinstance(before.get("position_cap"), (int, float)):
            cap_after = max(cap_after, before["position_cap"])
    res["after"] = {"label": label, "participation": part_after, "position_cap": cap_after,
                    "allow_downgrade": allow_downgrade}
    return res


# --------------------------------------------------------------------------- 渲染
def _fmt(v, nd=1):
    if v is None:
        return "—"
    if isinstance(v, float):
        return f"{v:.{nd}f}"
    return str(v)


def render_md(res, today_iso, source_env_file):
    r = res["readings"]; b = res["before"]; a = res["after"]
    lines = []
    L = lines.append
    L(f"# 盘中实时改判 · {today_iso}（I17）")
    L("")
    L(f"- 改判时刻（判定）：{res['checked_at']}")
    L(f"- 快照时刻（generated）：{r.get('generated')}")
    L(f"- 规则：`vis/盘中改判规则.md` {RULE_VERSION}；判定源：`{source_env_file}`")
    L(f"- 状态：active（日内锁定；同日不再重复改判）")
    L("")
    L("## 一、改前 → 改后")
    L("")
    L("| 项 | 改前 | 改后 |")
    L("| --- | --- | --- |")
    L(f"| 档位 | 盘前报告（见 环境结论_{today_iso}.md） | **{a.get('label')}** |")
    L(f"| 参与率 | {_fmt(b.get('participation')) + '%' if b.get('participation') is not None else '未解析'} | **{_fmt(a.get('participation'))}%** |")
    L(f"| 仓位上限 | {_fmt(b.get('position_cap')) + '%' if b.get('position_cap') is not None else '未解析'} | **{_fmt(a.get('position_cap'))}%** |")
    L("")
    L("## 二、触发读数")
    L("")
    L("| 读数 | 值 |")
    L("| --- | --- |")
    L(f"| 涨停 zt | {_fmt(r.get('zt'), 0)} |")
    L(f"| 跌停 dt | {_fmt(r.get('dt'), 0)} |")
    L(f"| 累计成交额 amount（亿） | {_fmt(r.get('amount'))} |")
    L(f"| 交易分钟 minute | {_fmt(r.get('minute'), 0)} / 240（{_fmt(r.get('minute_over_240'), 3)}） |")
    L(f"| 时间进度 elapsed | {_fmt(r.get('elapsed'))}%（f={_fmt(r.get('fraction_of_day'), 3)}） |")
    L(f"| 同段量比 r20 | {_fmt(r.get('r20'), 3)} |")
    L(f"| base20（亿） | {_fmt(r.get('base20'))} |")
    L(f"| 20 日全天均额 avg20_daily（亿） | {_fmt(r.get('avg20_daily'))} |")
    L(f"| 同段外推全天额 proj_amount（亿） | **{_fmt(r.get('proj_amount'))}**（= avg20_daily × r20） |")
    L(f"| 线性外推 proj_linear（亿，仅参考） | {_fmt(r.get('proj_linear'))} |")
    L(f"| 上涨家数比 up_ratio | {_fmt(r.get('up_ratio'), 3)} |")
    L(f"| 20 日线上比 ma20_ratio | {_fmt(r.get('ma20_ratio'), 3)} |")
    L(f"| 连板高度 height / 续板率 cont | {_fmt(r.get('height'), 0)} / {_fmt(r.get('cont'), 2)} |")
    L(f"| 状态 state | {r.get('state')}（base={r.get('state_base')}；note={r.get('state_note')}） |")
    L(f"| 量价 volprice | {r.get('volprice')} |")
    L("")
    L("## 三、条件逐条")
    L("")
    L("| 编号 | 条件 | 读数 | 结果 |")
    L("| --- | --- | --- | --- |")
    labels = {"T4_window": "T4 generated ∈ 09:31:00–14:59:59", "T3_minute": "T3 same_window.minute ≥ 60",
              "T5_baseline": "T5 days ≥ 10 且 base20>0 且 r20 非空", "T1_zt": "T1 zt > 60",
              "T2_amount": "T2 proj_amount ≥ 13125 亿 或 amount ≥ 12500 亿",
              "T6_override_all": "T6 盘前 intraday_override 条件（默认空）"}
    for k in ["T1_zt", "T2_amount", "T3_minute", "T4_window", "T5_baseline", "T6_override_all"]:
        c = res["conditions"].get(k, {})
        L(f"| {k} | {labels[k]} | {c.get('detail', '')} | {'通过' if c.get('pass') else '未通过'} |")
    L("")
    L("## 四、护栏")
    L("")
    L("| 编号 | 说明 | 结果 |")
    L("| --- | --- | --- |")
    for k, v in res["guards"].items():
        L(f"| {k} | {v.get('detail', '')} | {'通过' if v.get('pass') else '未通过'} |")
    L("")
    L("## 五、触发依据")
    L("")
    L(f"- 涨停 {_fmt(r.get('zt'), 0)} > 60；同段外推全天额 {_fmt(r.get('proj_amount'))} 亿（= {_fmt(r.get('avg20_daily'))} × {_fmt(r.get('r20'), 3)}）≥ 13125 亿；"
      f"累计额 {_fmt(r.get('amount'))} 亿；交易分钟 {_fmt(r.get('minute'), 0)} ≥ 60。")
    L(f"- 改判为「{a.get('label')}」：参与率 {_fmt(b.get('participation'))}% → {_fmt(a.get('participation'))}%，仓位上限 {_fmt(b.get('position_cap'))}% → {_fmt(a.get('position_cap'))}%。")
    if res.get("notes"):
        L(f"- 备注：{'; '.join(res['notes'])}")
    if res.get("override") is not None:
        L(f"- 盘前自定义块：`{json.dumps(res['override'], ensure_ascii=False)}`")
    L("")
    L("## 六、交接簿 handoff（交 lead/sec 登记；vis 不直接写 sec/交接簿.json）")
    L("")
    h = res.get("handoff") or {}
    L(f"- from=vis → to=me；{h.get('act', '')}；path=`{h.get('path', '')}`；status=active；registered=false")
    L("")
    L("## 七、触发后跟踪（后续快照追加）")
    L("")
    L("| 时刻 | zt | amount（亿） | proj_amount（亿） | 状态 |")
    L("| --- | --- | --- | --- | --- |")
    L("| （触发时刻见上） | | | | |")
    L("")
    L("## 八、失效与复核")
    L("")
    L("- 触发即锁定，日内不因读数回落撤销；若后续快照跌破 zt≤60 或 proj<13125，在 `vis/盘中改判.json` 记 `weakening`。")
    L("- 收盘终值 amount < 12500 且 zt ≤ 60 → 次日盘前报告作废并记错题本。")
    L("- 次日该 json 视为 historical，不得作为当日参与率依据。")
    return "\n".join(lines) + "\n"


# --------------------------------------------------------------------------- IO
def _read_json(p):
    return json.loads(Path(p).read_text(encoding="utf-8"))


def _archive_prev_score(score_out):
    """按旧件 data_ts 归档到 环境分_历史/环境分_实时_<YYYYMMDD>.json（不存在才写、原子写）。"""
    try:
        score_out = Path(score_out)
        if not score_out.exists():
            return None
        old = _read_json(score_out) or {}
        dts = str(old.get("data_ts") or old.get("checked_at") or "")
        day = dts[:10].replace("-", "")
        if len(day) != 8 or not day.isdigit():
            day = str(old.get("date") or "").replace("-", "")
        if len(day) != 8 or not day.isdigit():
            return None
        arch = score_out.parent / "环境分_历史" / f"环境分_实时_{day}.json"
        if arch.exists():
            return str(arch)
        arch.parent.mkdir(parents=True, exist_ok=True)
        tmp = arch.with_name(arch.name + ".tmp")
        tmp.write_text(json.dumps(old, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.replace(str(tmp), str(arch))
        return str(arch)
    except Exception:  # noqa: BLE001
        return None


def _read_text(p):
    try:
        return Path(p).read_text(encoding="utf-8", errors="ignore")
    except Exception:  # noqa: BLE001
        return ""


def _avg20_from_csv(csv_p, date_str):
    try:
        lines = Path(csv_p).read_text(encoding="utf-8", errors="ignore").splitlines()
        for r in reversed(lines[1:]):
            c = r.split(",")
            c[0] = c[0].lstrip("\ufeff").strip()
            if len(c) > 2 and c[0].replace("-", "") == date_str.replace("-", "") and _f(c[2]) is not None:
                return _f(c[2])
    except Exception:  # noqa: BLE001
        pass
    return None


def _replay_doc(data, date_str, replay_ts):
    """由 环境时点_YYYYMMDD.jsonl 构造一个同构 doc（用于回放验证；--write 禁用）。"""
    tp_p = Path(data) / "分钟数据" / f"环境时点_{date_str}.jsonl"
    rows = []
    if tp_p.exists():
        for line in tp_p.read_text(encoding="utf-8", errors="ignore").splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                r = json.loads(line)
            except Exception:  # noqa: BLE001
                continue
            if r.get("invalid") is True:
                continue
            rows.append(r)
    target = None
    for r in rows:
        if r.get("ts") == replay_ts:
            target = r
            break
    if target is None:
        for r in sorted(rows, key=lambda x: str(x.get("ts", ""))):
            if str(r.get("ts", "")) <= replay_ts:
                target = r
    if target is None:
        return None, rows
    amt = _f(target.get("amount"))
    r20 = _f(target.get("r20"))
    base20 = (amt / r20) if (amt and r20) else None
    minute = _f(target.get("minute"))
    doc = {
        "generated": target.get("ts"), "date": int(date_str),
        "elapsed": round((minute or 0) / 240 * 100, 2), "provisional": False,
        "state": target.get("state") or "", "state_base": "", "state_note": "", "volprice": {},
        "replay": True,
        "metrics": {
            "zt": _f(target.get("zt")), "dt": _f(target.get("dt")),
            "up_ratio": _f(target.get("up_ratio")), "amount": amt,
            "cont": _f(target.get("cont")), "height": _f(target.get("height")),
            "ma20_ratio": _f(target.get("ma20_ratio")), "amount_ratio": r20,
            "same_window": {"minute": minute, "days": 20, "r20": r20, "r5": _f(target.get("r5")),
                            "r1": _f(target.get("r1")), "base20": base20, "ratio": r20},
        },
    }
    return doc, rows


# --------------------------------------------------------------------------- 实时环境分（对外只读接口）
def _latest_report(out_dir, today_iso):
    """今日盘前报告 环境结论_<today>.md；没有则取日报目录里最近一份（标 date，不假装是今日）。"""
    out_dir = Path(out_dir)
    p = out_dir / f"环境结论_{today_iso}.md"
    if p.exists():
        return p, today_iso
    cands = sorted(out_dir.glob("环境结论_*.md"))
    if not cands:
        return None, None
    p = cands[-1]
    m = re.search(r"(\d{4}-\d{2}-\d{2})", p.name)
    return p, (m.group(1) if m else None)


def _in_decision_window(now):
    ok, _why = trading_state(now)
    return ok and "09:31:00" <= now.strftime("%H:%M:%S") <= "14:59:59"


def compute_score(data=None, now=None, env_file=None, out_dir=None, json_out=None):
    """现算当前环境分（只读，任何时刻可调）→ dict（schema=vis.env_score/1）。

    与 --write 同一条判定逻辑（evaluate）：
      - 当日 vis/盘中改判.json 已锁定（date=今日, triggered=true, status=active）→ 已改判，用 after；
      - 此刻 evaluate 触发（未落盘）→ 已触发，用 after；
      - 否则 → 未触发，用盘前报告 环境结论_<date>.md 的 参与率/仓位上限。
    """
    data = Path(data) if data else Path("D:\\股票\\学习")
    if isinstance(now, str):
        now = parse_ts(now)
    now = now or datetime.now().replace(microsecond=0)
    env_file = Path(env_file) if env_file else data / "盘中环境.json"
    vis_dir = data / "vis"
    out_dir = Path(out_dir) if out_dir else vis_dir / "日报"
    json_out = Path(json_out) if json_out else vis_dir / "盘中改判.json"
    date_str = now.strftime("%Y%m%d")
    today_iso = now.strftime("%Y-%m-%d")
    notes = []

    daily = {}
    try:
        if (data / "环境数据.json").exists():
            daily = _read_json(data / "环境数据.json")
    except Exception as e:  # noqa: BLE001
        notes.append(f"环境数据.json 读取失败: {type(e).__name__}: {e}")

    # 盘中快照
    doc, env_err = None, None
    if env_file.exists():
        try:
            d = _read_json(env_file)
            doc = d if isinstance(d, dict) else None
            if doc is None:
                env_err = "env_not_object"
        except Exception as e:  # noqa: BLE001
            env_err = f"{type(e).__name__}: {e}"
    else:
        env_err = "env_file_missing"
    if env_err:
        notes.append(f"盘中环境.json: {env_err}")

    # 盘前报告（今日优先，缺则最近一份）
    report_p, report_date = _latest_report(out_dir, today_iso)
    report_text = _read_text(report_p) if report_p else None
    report_is_today = bool(report_date == today_iso)
    before = parse_before(report_text) if report_text else {"participation": None, "position_cap": None}

    # avg20（与 main live 路径同序）
    avg20 = (daily.get("last") or {}).get("amount_avg20")
    if avg20 is None:
        lg = daily.get("intraday_guard") or {}
        avg20 = lg.get("avg20_daily") or lg.get("avg20")
    if avg20 is None:
        avg20 = (_avg20_from_csv(data / "环境读数_历史.csv", date_str)
                 or _avg20_from_csv(vis_dir / "环境读数_历史.csv", date_str))

    tp_p = data / "分钟数据" / f"环境时点_{date_str}.jsonl"
    tp_rows = read_timepoint_rows(tp_p, date_str)

    res = None
    if doc is not None:
        try:
            res = evaluate(doc, avg20, now, timepoint_rows=tp_rows, report_text=report_text)
        except Exception as e:  # noqa: BLE001
            notes.append(f"evaluate 失败: {type(e).__name__}: {e}")
            res = None
    readings = (res or {}).get("readings") or {}

    # 当日锁定改判
    locked, locked_note = None, None
    if json_out.exists():
        try:
            lj = _read_json(json_out)
            if lj.get("date") == date_str and lj.get("triggered") is True and lj.get("status") == "active":
                locked = lj
            elif lj.get("date") and str(lj.get("date")) != date_str:
                locked_note = f"historical_lock_ignored:{lj.get('date')}"
        except Exception as e:  # noqa: BLE001
            locked_note = f"lock_read_error:{type(e).__name__}"

    if locked is not None:
        la = locked.get("after") or {}
        participation = la.get("participation")
        cap = la.get("position_cap")
        label = la.get("label")
        status_code, status_text = "overridden", "已改判"
        reason = "already_triggered"
        basis_readings = locked.get("readings") or readings
        status_since = locked.get("checked_at")
        weakening = bool(locked.get("weakening"))
        closing_check = locked.get("closing_check")
    elif res is not None and res.get("triggered"):
        a = res.get("after") or {}
        participation, cap, label = a.get("participation"), a.get("position_cap"), a.get("label")
        status_code, status_text = "triggered", "已触发"
        reason = "triggered"
        basis_readings = readings
        status_since = res.get("checked_at")
        weakening = False
        closing_check = None
    else:
        participation = before.get("participation")
        cap = before.get("position_cap")
        label = "盘前结论（未改判）"
        status_code, status_text = "not_triggered", "未触发"
        reason = (res or {}).get("reason") or (env_err or "env_missing")
        basis_readings = readings
        status_since = None
        weakening = False
        closing_check = None

    # 数据时间戳与新鲜度
    data_ts = doc.get("generated") if doc else None
    gen = None
    try:
        gen = parse_ts(data_ts) if data_ts else None
    except Exception:  # noqa: BLE001
        gen = None
    age_sec = int((now - gen).total_seconds()) if gen is not None else None
    same_date = bool(doc and str(doc.get("date", "")) == date_str)
    fresh_ok = age_sec is not None and 0 <= age_sec <= FRESH_SEC
    stale = not (fresh_ok and same_date)
    stale_reasons = []
    if doc is None:
        stale_reasons.append(f"env_unavailable:{env_err}")
    else:
        if gen is None:
            stale_reasons.append("generated_unparseable")
        elif age_sec < 0:
            stale_reasons.append("generated_in_future")
        elif age_sec > FRESH_SEC:
            stale_reasons.append(f"age_gt_{FRESH_SEC}s")
        if not same_date:
            stale_reasons.append("date_mismatch")
    if not report_is_today:
        stale_reasons.append(f"report_not_today:{report_date or 'none'}")

    zt = basis_readings.get("zt")
    amount = basis_readings.get("amount")
    proj = basis_readings.get("proj_amount")
    r20 = basis_readings.get("r20")
    avg20v = basis_readings.get("avg20_daily")
    minute = basis_readings.get("minute")
    basis = {
        "zt": zt, "zt_threshold": ZT_TRIGGER, "zt_ok": (zt is not None and zt > ZT_TRIGGER),
        "amount": amount, "amount_threshold": AMT_TOTAL,
        "amount_ok": (amount is not None and amount >= AMT_TOTAL),
        "proj_amount": proj, "proj_threshold": PROJ_TRIGGER,
        "proj_ok": (proj is not None and proj >= PROJ_TRIGGER),
        "proj_formula": "avg20_daily * r20",
        "avg20_daily": avg20v, "r20": r20,
        "minute": minute, "minute_threshold": MIN_MINUTE,
        "window": "09:31:00-14:59:59",
        "last_reason": reason,
    }
    td_ok, td_why = trading_state(now)
    in_window = td_ok and "09:31:00" <= now.strftime("%H:%M:%S") <= "14:59:59"
    if "回退" in str(td_why):
        notes.append(f"交易日历回退：{td_why}")
    stale_label = "[过期]" if stale else ""
    if stale and status_code == "not_triggered":
        status_code = "stale"
    if stale:
        notes.append("数据过期：标[过期]，参与率/仓位沿用上次值（未重算）")
    text = (f"{status_text}：参与率 {participation}% / 仓位上限 {cap}%"
            f" | zt={zt} amount={amount} proj_amount={proj} r20={r20} (reason={reason})"
            f" | 数据 {data_ts} age={age_sec}s stale={stale}"
            f" | 规则 {RULE_VERSION}")
    if stale:
        text = stale_label + " " + text
    out = {
        "schema": SCORE_SCHEMA, "score_version": SCORE_VERSION, "rule_version": RULE_VERSION,
        "date": today_iso, "checked_at": now.strftime("%Y-%m-%d %H:%M:%S"),
        "data_ts": data_ts, "data_age_sec": age_sec,
        "data_stale": stale, "data_stale_reason": "; ".join(stale_reasons),
        "fresh_within_min": FRESH_SEC // 60,
        "stale_label": stale_label,
        "recomputed": (not stale),
        "calendar": {"is_trading_day": td_ok, "why": td_why},
        "in_decision_window": in_window,
        "override_status": status_text, "override_status_code": status_code,
        "override_since": status_since,
        "participation_pct": participation, "position_cap_pct": cap, "label": label,
        "before": {"participation_pct": before.get("participation"),
                   "position_cap_pct": before.get("position_cap")},
        "weakening": weakening, "closing_check": closing_check,
        "trigger_basis": basis,
        "base_report": {"path": str(report_p) if report_p else None, "date": report_date,
                        "is_today": report_is_today},
        "locked_file": {"path": str(json_out), "exists": json_out.exists(),
                        "used": locked is not None, "note": locked_note},
        "notes": notes, "text": text,
        "sources": {"env": str(env_file), "daily_env": str(data / "环境数据.json"),
                    "timepoint": str(tp_p), "report": str(report_p) if report_p else None,
                    "lock": str(json_out)},
    }
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description="vis I17 盘中实时改判判定（只读）")
    ap.add_argument("--data", default="D:\\股票\\学习", help="数据根目录")
    ap.add_argument("--env-file", default=None, help="盘中环境.json 路径")
    ap.add_argument("--now", default=None, help='"YYYY-MM-DD HH:MM:SS"；缺省取本机当前时刻')
    ap.add_argument("--replay-time", default=None,
                    help='回放：用 环境时点 该时刻(strict match 否则 <=) 构造 doc；now=该时刻+30s；禁止 --write')
    ap.add_argument("--write", action="store_true", help="触发且未锁定时落盘 md + json")
    ap.add_argument("--out-dir", default=None, help="默认 <data>/vis/日报")
    ap.add_argument("--json-out", default=None, help="默认 <data>/vis/盘中改判.json")
    ap.add_argument("--self-test", action="store_true", help="内置夹具自检（不读写真实数据）")
    ap.add_argument("--score", action="store_true",
                    help="实时环境分（对外只读接口，schema=vis.env_score/1）；只打印，不写盘中改判.json")
    ap.add_argument("--compact", action="store_true", help="--score 时单行 JSON 输出")
    ap.add_argument("--score-out", default=None,
                    help="--score --write 时落盘路径，默认 <data>/vis/环境分_实时.json（原子替换）")
    args = ap.parse_args(argv)

    if args.self_test:
        return selftest()

    if args.score:
        data = Path(args.data)
        now = parse_ts(args.now) if args.now else datetime.now().replace(microsecond=0)
        sc = compute_score(data=data, now=now, env_file=args.env_file,
                           out_dir=args.out_dir, json_out=args.json_out)
        if args.write:
            score_out = Path(args.score_out) if args.score_out else data / "vis" / "环境分_实时.json"
            score_out.parent.mkdir(parents=True, exist_ok=True)
            _archive_prev_score(score_out)
            tmp = score_out.with_name(score_out.name + ".tmp")
            tmp.write_text(json.dumps(sc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            os.replace(str(tmp), str(score_out))
            sc["score_file"] = str(score_out)
        if args.compact:
            print(json.dumps(sc, ensure_ascii=False, default=str))
        else:
            print(json.dumps(sc, ensure_ascii=False, indent=2, default=str))
        return 0

    data = Path(args.data)
    env_file = Path(args.env_file) if args.env_file else data / "盘中环境.json"
    vis_dir = data / "vis"
    out_dir = Path(args.out_dir) if args.out_dir else vis_dir / "日报"
    json_out = Path(args.json_out) if args.json_out else vis_dir / "盘中改判.json"

    daily = _read_json(data / "环境数据.json") if (data / "环境数据.json").exists() else {}
    replay = bool(args.replay_time)
    if replay and args.write:
        print(json.dumps({"schema": SCHEMA, "triggered": False, "reason": "replay_write_forbidden",
                          "detail": "--replay-time 只读回放，禁止 --write"}, ensure_ascii=False, indent=2))
        return 3

    if replay:
        rts = parse_ts(args.replay_time)
        date_str = rts.strftime("%Y%m%d")
        today_iso = rts.strftime("%Y-%m-%d")
        now = rts + timedelta(seconds=30)
        doc, all_rows = _replay_doc(data, date_str, args.replay_time)
        if doc is None:
            print(json.dumps({"schema": SCHEMA, "triggered": False, "reason": "timepoint_missing",
                              "detail": f"分钟数据/环境时点_{date_str}.jsonl 无 <= {args.replay_time} 的行"},
                             ensure_ascii=False, indent=2))
            return 2
        tp_p = data / "分钟数据" / f"环境时点_{date_str}.jsonl"
        tp_rows = [r for r in all_rows if str(r.get("ts", "")) < str(doc.get("generated", ""))]
        avg20 = _avg20_from_csv(data / "环境读数_历史.csv", date_str)
        if avg20 is None:
            avg20 = _avg20_from_csv(vis_dir / "环境读数_历史.csv", date_str)
        if avg20 is None:
            avg20 = (daily.get("last") or {}).get("amount_avg20")
        report_p = out_dir / f"环境结论_{today_iso}.md"
        report_text = _read_text(report_p) if report_p.exists() else None
        source_env = f"replay:{tp_p}"
    else:
        now = parse_ts(args.now) if args.now else datetime.now().replace(microsecond=0)
        date_str = now.strftime("%Y%m%d")
        today_iso = now.strftime("%Y-%m-%d")
        if not env_file.exists():
            print(json.dumps({"schema": SCHEMA, "checked_at": now.strftime("%Y-%m-%d %H:%M:%S"),
                              "triggered": False, "reason": "env_file_missing",
                              "detail": str(env_file)}, ensure_ascii=False, indent=2))
            return 2
        doc = _read_json(env_file)
        avg20 = (daily.get("last") or {}).get("amount_avg20")
        if avg20 is None:
            lg = daily.get("intraday_guard") or {}
            avg20 = lg.get("avg20_daily") or lg.get("avg20")
        if avg20 is None:
            avg20 = _avg20_from_csv(data / "环境读数_历史.csv", date_str) or _avg20_from_csv(vis_dir / "环境读数_历史.csv", date_str)
        report_p = out_dir / f"环境结论_{today_iso}.md"
        report_text = _read_text(report_p) if report_p.exists() else None
        tp_p = data / "分钟数据" / f"环境时点_{date_str}.jsonl"
        tp_rows = read_timepoint_rows(tp_p, date_str)
        source_env = str(env_file)

    res = evaluate(doc, avg20, now, timepoint_rows=tp_rows, report_text=report_text)
    res["replay"] = replay
    res["source_files"] = {
        "env": source_env, "daily_env": str(data / "环境数据.json"),
        "timepoint": str(tp_p), "report": str(report_p),
    }
    md_path = out_dir / f"盘中改判_{today_iso}.md"
    gen_txt = str(res["readings"].get("generated") or "")
    hhmm = gen_txt[11:16] if len(gen_txt) >= 16 else gen_txt
    res["handoff"] = {
        "from": "vis", "to": "me",
        "act": (f"I17盘中实时改判触发（{today_iso} {hhmm}）："
                f"涨停 {_fmt(res['readings'].get('zt'), 0)}>60 且 同段外推全天额 {_fmt(res['readings'].get('proj_amount'))} 亿≥13125"
                f"（累计 {_fmt(res['readings'].get('amount'))} 亿）→ 判「{res['after'].get('label')}」；"
                f"参与率 {_fmt(res['before'].get('participation'))}%→{_fmt(res['after'].get('participation'))}%，"
                f"仓位上限 {_fmt(res['before'].get('position_cap'))}%→{_fmt(res['after'].get('position_cap'))}%"),
        "path": f"vis\\日报\\盘中改判_{today_iso}.md",
        "status": "active", "registered": False,
    }

    # 幂等：同日已锁定（回放不读锁）
    already = False
    if not replay and json_out.exists():
        try:
            old = _read_json(json_out)
            already = (old.get("date") == date_str and old.get("triggered") is True
                       and old.get("status") == "active")
        except Exception:  # noqa: BLE001
            already = False
    if already:
        res["triggered"] = False
        res["reason"] = "already_triggered"
        res["notes"].append(f"locked json exists: {json_out}")

    # 已锁定后的跟踪：--write 幂等追加 md 跟踪行 + json.tracking / weakening / closing_check
    if args.write and already and not replay:
        old = _read_json(json_out)
        now_s = now.strftime("%Y-%m-%d %H:%M:%S")
        rt = res["readings"]
        entry = {"at": now_s, "generated": rt.get("generated"), "zt": rt.get("zt"),
                 "amount": rt.get("amount"), "proj_amount": rt.get("proj_amount"),
                 "r20": rt.get("r20"), "minute": rt.get("minute"), "state": rt.get("state")}
        hist = old.get("tracking") or []
        track_added = not any(h.get("generated") == entry["generated"] for h in hist)
        if track_added:
            hist.append(entry)
        old["tracking"] = hist
        weak = ((rt.get("zt") is not None and rt["zt"] <= ZT_TRIGGER)
                or (rt.get("proj_amount") is not None and rt["proj_amount"] < PROJ_TRIGGER))
        if weak:
            old["weakening"] = True
            old.setdefault("weakening_since", now_s)
        if now.strftime("%H:%M:%S") >= "15:00:00":
            final_ok = bool(rt.get("zt") is not None and rt.get("amount") is not None
                            and rt["zt"] > ZT_TRIGGER and rt["amount"] >= AMT_TOTAL)
            old["closing_check"] = {
                "at": now_s, "generated": rt.get("generated"), "zt": rt.get("zt"),
                "amount": rt.get("amount"), "proj_amount": rt.get("proj_amount"), "pass": final_ok,
                "note": "收盘终值复核：zt>60 且 amount>=12500 亿为通过；否则次日盘前作废并记错题本"}
        json_out.write_text(json.dumps(old, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        if md_path.exists() and track_added:
            txt = md_path.read_text(encoding="utf-8")
            row = (f"| {now_s} | {_fmt(rt.get('zt'), 0)} | {_fmt(rt.get('amount'))} | "
                   f"{_fmt(rt.get('proj_amount'))} | {rt.get('state')} |")
            marker = "| （触发时刻见上） | | | | |"
            if marker in txt:
                txt = txt.replace(marker, marker + "\n" + row, 1)
            else:
                txt = txt.rstrip("\n") + "\n" + row + "\n"
            md_path.write_text(txt, encoding="utf-8")
        res["tracking_appended"] = track_added
        res["weakening"] = weak

    written = False
    if args.write and res["triggered"] and not already and not replay:
        out_dir.mkdir(parents=True, exist_ok=True)
        res["status"] = "active"
        res["date"] = date_str
        res["checked_at"] = now.strftime("%Y-%m-%d %H:%M:%S")
        md_path.write_text(render_md(res, today_iso, source_env), encoding="utf-8")
        json_out.parent.mkdir(parents=True, exist_ok=True)
        json_out.write_text(json.dumps(res, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        written = True
    res["written"] = written
    res["md_path"] = str(md_path)

    print(json.dumps(res, ensure_ascii=False, indent=2, default=str))
    if written:
        h = res["handoff"]
        print(f"HANDOFF vis→me: {h['act']} | path={h['path']} | status={h['status']}", file=sys.stderr)
    return 0


# --------------------------------------------------------------------------- 自检
def _fixture(date, gen, zt, amount, r20, minute, state="混沌", elapsed=None, days=20, base20=16238.8,
             up_ratio=0.62, ma20_ratio=0.8, cont=0.2, height=3, provisional=False, note=""):
    if elapsed is None:
        hh, mm = int(gen[11:13]), int(gen[14:16])
        used = (hh * 60 + mm - 570) if hh < 12 else 120 + (hh * 60 + mm - 780)
        elapsed = round(used / 240 * 100, 2)
    return {
        "generated": gen, "date": int(date), "elapsed": elapsed, "provisional": provisional,
        "state": state, "state_base": "震荡", "state_note": note, "volprice": {"score": 1, "label": "放量涨"},
        "metrics": {"zt": zt, "dt": 10, "up_ratio": up_ratio, "amount": amount, "cont": cont, "height": height,
                    "ma20_ratio": ma20_ratio, "amount_ratio": r20,
                    "same_window": {"minute": minute, "days": days, "r20": r20, "r5": r20, "r1": r20,
                                    "base20": base20, "base5": base20 / 5, "ratio": r20}},
    }


def selftest():
    AVG20_1211 = 16369.8
    AVG20_1221 = 16341.6
    REPORT_BEAR = "| **参与率** | **30%** | — |\n| **仓位上限** | **20%** | 较昨日 20% 降一档 |\n"
    REPORT_60 = "| **参与率** | **60%** | x |\n| **仓位上限** | **30%** | 较昨日 30% |\n"
    cases = []

    def run(name, doc, avg20, now_s, tp=None, report=None, want_trig=False, want_reason=None,
            want_after=None, want_before=None):
        now = parse_ts(now_s)
        r = evaluate(doc, avg20, now, timepoint_rows=tp, report_text=report)
        ok = (r["triggered"] == want_trig)
        if want_reason and not want_trig:
            ok = ok and r["reason"] == want_reason
        if want_after:
            ok = ok and all(r["after"][k] == v for k, v in want_after.items())
        if want_before:
            ok = ok and all(r["before"][k] == v for k, v in want_before.items())
        cases.append((name, ok, r["triggered"], r["reason"], r["after"], r["before"]))
        return r

    # 1) 12-11 10:00（minute 30）→ 不触发（分钟护栏）
    run("12-11 10:00 太早",
        _fixture("20261211", "2026-12-11 10:00:00", 67, 4801.1, 0.966, 30),
        AVG20_1211, "2026-12-11 10:00:30", report=REPORT_BEAR, want_trig=False, want_reason="minute_lt_60")

    # 2) 12-11 13:45 → 触发（proj=16369.8*0.993=16255.2）
    run("12-11 13:45 触发",
        _fixture("20261211", "2026-12-11 13:45:00", 67, 12316.5, 0.993, 165),
        AVG20_1211, "2026-12-11 13:45:30", report=REPORT_BEAR, want_trig=True,
        want_after={"label": "反弹首日", "participation": 50, "position_cap": 40},
        want_before={"participation": 30, "position_cap": 20})

    # 3) 改前更高（60/30）→ 参与率不降级、仓位补到 40
    run("12-11 改前 60/30 max()",
        _fixture("20261211", "2026-12-11 13:45:00", 67, 12316.5, 0.993, 165),
        AVG20_1211, "2026-12-11 13:45:30", report=REPORT_60, want_trig=True,
        want_after={"participation": 60, "position_cap": 40})

    # 4) 12-21 10:15 glitch（zt=0/冰点/r20=2.03）→ 不触发
    run("12-21 10:15 glitch",
        _fixture("20261221", "2026-12-21 10:15:00", 0, 12616.2, 2.03, 45, state="冰点", note="数据异常"),
        AVG20_1221, "2026-12-21 10:15:30", report=REPORT_BEAR, want_trig=False)

    # 5) 12-21 10:30 zt=55 → 不触发
    run("12-21 10:30 zt55",
        _fixture("20261221", "2026-12-21 10:30:00", 55, 6087.9, 0.855, 60),
        AVG20_1221, "2026-12-21 10:30:30", report=REPORT_BEAR, want_trig=False, want_reason="zt_le_60")

    # 6) 12-21 11:00（zt62, r20 .877, avg20 16341.6 → proj 14332.6）→ 触发
    run("12-21 11:00 触发",
        _fixture("20261221", "2026-12-21 11:00:00", 62, 7625.2, 0.877, 90),
        AVG20_1221, "2026-12-21 11:00:30", report=REPORT_BEAR, want_trig=True,
        want_after={"label": "反弹首日", "participation": 50, "position_cap": 40})

    # 7) 过期快照（now 晚 20 分钟）→ 不触发
    run("12-21 11:20 读 11:00 旧拍",
        _fixture("20261221", "2026-12-21 11:00:00", 62, 7625.2, 0.877, 90),
        AVG20_1221, "2026-12-21 11:20:30", report=REPORT_BEAR, want_trig=False, want_reason="G2_fresh")

    # 8) 日期错（次日读旧拍）→ 不触发
    run("次日读旧拍",
        _fixture("20261221", "2026-12-21 11:00:00", 62, 7625.2, 0.877, 90),
        AVG20_1221, "2026-12-22 11:00:30", report=REPORT_BEAR, want_trig=False, want_reason="G1_date")

    # 9) 15:00 收盘快照 → 不触发（T4 时间窗外）
    run("12-21 15:00 收盘",
        _fixture("20261221", "2026-12-21 15:00:00", 90, 13674.2, 0.842, 240),
        AVG20_1221, "2026-12-21 15:00:05", report=REPORT_BEAR, want_trig=False, want_reason="T4_window")

    # 10) 时点交叉验证不一致 → 不触发
    tp_bad = [{"ts": "2026-12-21 10:55:00", "zt": 20, "amount": 7625.2, "src": "live"}]
    run("时点 zt 不一致",
        _fixture("20261221", "2026-12-21 11:00:00", 62, 7625.2, 0.877, 90),
        AVG20_1221, "2026-12-21 11:00:30", tp=tp_bad, report=REPORT_BEAR, want_trig=False,
        want_reason="G5_timepoint_zt")

    # 11) 累计额回落 >5% → 不触发
    tp_back = [{"ts": "2026-12-21 10:55:00", "zt": 61, "amount": 9000.0, "src": "live"}]
    run("amount 回落",
        _fixture("20261221", "2026-12-21 11:00:00", 62, 7625.2, 0.877, 90),
        AVG20_1221, "2026-12-21 11:00:30", tp=tp_back, report=REPORT_BEAR, want_trig=False,
        want_reason="G6_monotonic_amount")

    # 12) 时点一致 → 触发
    tp_ok = [{"ts": "2026-12-21 10:55:00", "zt": 60, "amount": 7500.0, "src": "live"}]
    run("时点一致触发",
        _fixture("20261221", "2026-12-21 11:00:00", 62, 7625.2, 0.877, 90),
        AVG20_1221, "2026-12-21 11:00:30", tp=tp_ok, report=REPORT_BEAR, want_trig=True)

    # 13) 自定义块 disabled → 不触发
    rep_dis = REPORT_BEAR + "\n```intraday_override\n{\"enabled\": false}\n```\n"
    run("override disabled",
        _fixture("20261221", "2026-12-21 11:00:00", 62, 7625.2, 0.877, 90),
        AVG20_1221, "2026-12-21 11:00:30", report=rep_dis, want_trig=False, want_reason="G8_override")

    # 14) 自定义块 JSON 坏 → 不触发
    rep_bad = REPORT_BEAR + "\n```intraday_override\n{bad json}\n```\n"
    run("override parse error",
        _fixture("20261221", "2026-12-21 11:00:00", 62, 7625.2, 0.877, 90),
        AVG20_1221, "2026-12-21 11:00:30", report=rep_bad, want_trig=False, want_reason="G8_override")

    # 15) 自定义块更严（zt>63）→ 不触发
    rep_strict = REPORT_BEAR + ('\n```intraday_override\n{"enabled": true, "label": "乐观", "all": '
                                '[{"field": "zt", "op": ">", "value": 63}], "participation": 55, "position_cap": 35}\n```\n')
    run("override 更严 zt>63",
        _fixture("20261221", "2026-12-21 11:00:00", 62, 7625.2, 0.877, 90),
        AVG20_1221, "2026-12-21 11:00:30", report=rep_strict, want_trig=False,
        want_reason="override_conditions_not_met")

    # 16) 自定义块达标（zt>60）→ 触发，动作取块内 55/35
    rep_ok = REPORT_BEAR + ('\n```intraday_override\n{"enabled": true, "label": "乐观", "all": '
                            '[{"field": "zt", "op": ">", "value": 60}, {"field": "proj_amount", "op": ">=", "value": 13200}], '
                            '"participation": 55, "position_cap": 35}\n```\n')
    run("override 达标 55/35",
        _fixture("20261221", "2026-12-21 11:00:00", 62, 7625.2, 0.877, 90),
        AVG20_1221, "2026-12-21 11:00:30", report=rep_ok, want_trig=True,
        want_after={"label": "乐观", "participation": 55, "position_cap": 35})

    # 17) 累计额直通（amount >= 12500）
    run("amount 直通",
        _fixture("20261221", "2026-12-21 14:30:00", 70, 12600.0, 0.70, 210),
        AVG20_1221, "2026-12-21 14:30:30", report=REPORT_BEAR, want_trig=True)

    # 18) 交易分钟折算
    assert trading_minute(parse_ts("2026-12-21 09:30:00")) == 0
    assert trading_minute(parse_ts("2026-12-21 10:30:00")) == 60
    assert trading_minute(parse_ts("2026-12-21 11:00:00")) == 90
    assert trading_minute(parse_ts("2026-12-21 12:00:00")) == 120
    assert trading_minute(parse_ts("2026-12-21 13:15:00")) == 135
    assert trading_minute(parse_ts("2026-12-21 15:00:00")) == 240

    ok_all = True
    for name, ok, trig, reason, after, before in cases:
        print(("PASS " if ok else "FAIL ") + f"{name}: triggered={trig} reason={reason} "
              f"after={after} before={before}")
        ok_all = ok_all and ok
    print(("SELFTEST OK " if ok_all else "SELFTEST FAILED ") + f"({len(cases)} cases)")
    return 0 if ok_all else 1


if __name__ == "__main__":
    sys.exit(main())
