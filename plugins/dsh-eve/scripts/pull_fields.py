# -*- coding: utf-8 -*-
"""catalyst-eval 取数器：把本地 JSON 映射成技能输入契约（纯标准库）

用法：
    python pull_fields.py --event "人形机器人"
    python pull_fields.py --event 固态电池 --root "D:/股票/学习" -o input.json
    python pull_fields.py --list                 # 列出当日可评估事件（含天数/涨停/阶段）
    python pull_fields.py --template             # 只输出空模板（无数据环境/异地使用）

设计原则：
  1. 只搬字段，不做判断；缺失就是 null，绝不用 0 冒充。
  2. 凡是「需要累加/多日聚合」但源数据没有的字段（如 amt3d_yi），一律 null 并在 _notes 说明。
  3. 同时附 _engine（系统自带评估器的信号）供交叉核对，但不作为判据。

输出：input.json —— 直接喂给 catalyst-eval 的 §1 输入契约。
"""
from __future__ import annotations

import argparse
import datetime as dt
import glob
import json
import os
import sys

DEFAULT_ROOT = r"D:/股票/学习"


def _force_utf8() -> None:
    """Windows 控制台默认 GBK，中文列会糊；能改则改。"""
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:  # noqa: BLE001
        pass

FILES = {
    "market": "盘中环境.json",
    "events": "催化事件_盘中.json",
    "impact": "事件影响.json",
    "auction": "盘前评估.json",
    "ferment": "事件发酵榜.json",
    "flow": "资金流趋势.json",
}


def load(root: str, key: str):
    path = os.path.join(root, FILES[key])
    if not os.path.exists(path):
        return None, None
    try:
        with open(path, encoding="utf-8-sig") as f:
            return json.load(f), path
    except Exception as e:  # noqa: BLE001
        print(f"[警告] 读取 {FILES[key]} 失败：{e}", file=sys.stderr)
        return None, path


def norm(s: str | None) -> str:
    return (s or "").replace(" ", "").replace("　", "").strip()


def to_date(s: str | None) -> str | None:
    """'2026-12-07 17:50:00' / '20261208' → 'YYYY-MM-DD'"""
    if not s:
        return None
    s = str(s).strip()
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d", "%Y%m%d", "%Y/%m/%d %H:%M:%S"):
        try:
            return dt.datetime.strptime(s, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    digits = "".join(ch for ch in s if ch.isdigit())
    if len(digits) >= 8:
        return f"{digits[0:4]}-{digits[4:6]}-{digits[6:8]}"
    return None


def match_event(events: list, needle: str) -> dict | None:
    n = norm(needle)
    if not n:
        return None
    # 1) 精确同名  2) 别名  3) 标题包含  4) 催化文本包含
    for e in events:
        if norm(e.get("title")) == n:
            return e
    for e in events:
        if any(norm(a) == n or n in norm(a) for a in (e.get("alias_from") or [])):
            return e
    for e in events:
        if n in norm(e.get("title")):
            return e
    for e in events:
        if n in norm(e.get("catalyst")) or n in norm(e.get("title") + "".join(e.get("reason") or [])):
            return e
    return None


def find_by_codes(items: list, codes: set[str], keys=("codes",)) -> dict | None:
    """只认「重叠 ≥2 只 且 覆盖对方成员 ≥50%」的匹配。

    竞价清单是按小样本主题聚的（常见 2 只票），只命中 1 只属于巧合，
    拿它当竞价结构会直接污染 L3 结论——宁可 null。
    """
    if not codes:
        return None
    best, best_key = None, (0, 0.0)
    for it in items:
        cand = set()
        for k in keys:
            v = it.get(k)
            if isinstance(v, list):
                cand |= {str(x) for x in v}
        if not cand:
            continue
        hit = len(codes & cand)
        cov = hit / len(cand)
        key = (hit, cov)
        if hit >= 2 and cov >= 0.5 and key > best_key:
            best, best_key = it, key
    return best


def build(ev: dict, root: str, args, events_generated=None) -> dict:
    market_raw, market_path = load(root, "market")
    impact_raw, _ = load(root, "impact")
    auction_raw, _ = load(root, "auction")
    ferment_raw, _ = load(root, "ferment")
    flow_raw, _ = load(root, "flow")

    notes: list[str] = []
    out: dict = {}

    # ---------- market ----------
    m = {}
    if market_raw:
        met = market_raw.get("metrics") or {}
        m = {
            "amount_yi": met.get("amount"),
            "zt": met.get("zt"),
            "dt": met.get("dt"),
            "state": market_raw.get("state"),
            "streak_max": met.get("height"),
            "generated": market_raw.get("generated"),
            "prev_zt": met.get("prev_zt"),
            "cont": met.get("cont"),
            "up_ratio": met.get("up_ratio"),
            "amount_ratio": met.get("amount_ratio"),
            "index_pct": {k: (v or {}).get("pct") for k, v in (met.get("index") or {}).items()},
            "state_note": market_raw.get("state_note"),
        }
    else:
        notes.append("缺 盘中环境.json → market 全空，必填项缺失将 NOT_EVALUABLE")
    out["market"] = m

    # ---------- event ----------
    stocks = ev.get("stocks") or []
    cores = ev.get("cores") or []
    zt_today = ev.get("zt")
    zt_prev = ev.get("prev_zt")

    ladder = {"n2": 0, "n3": 0, "n4": 0, "n_high": 0}
    for s in stocks:
        st = s.get("streak") or 0
        if st == 2:
            ladder["n2"] += 1
        elif st == 3:
            ladder["n3"] += 1
        elif st == 4:
            ladder["n4"] += 1
        elif st >= 5:
            ladder["n_high"] += 1
    ladder["total"] = len(stocks)

    core_codes = {str(c.get("code")) for c in cores if c.get("code")}
    member_codes = {str(s.get("code")) for s in stocks if s.get("code")}

    # ---------- auction ----------
    auction = None
    auction_items = (auction_raw or {}).get("items") or []
    a = find_by_codes(auction_items, member_codes)
    if a:
        auction = {
            "mean_pct": a.get("mean_pct"),
            "up_ratio": a.get("up_ratio"),
            "zt_gap": a.get("zt_gap"),
            "strong_ratio": a.get("strong_ratio"),
            "verdict": a.get("verdict"),
            "matched_title": a.get("title"),
            "generated": (auction_raw or {}).get("generated"),
            "stale": (auction_raw or {}).get("stale"),
        }
    else:
        notes.append("盘前评估.json 未匹配到该事件成员 → auction=null（竞价结构判据跳过）")

    # ---------- breadth ----------
    breadth = None
    impact_items = (impact_raw or {}).get("events") or []
    b = None
    for it in impact_items:
        if norm(it.get("title")) == norm(ev.get("title")):
            b = it
            break
    if b is None:
        b = find_by_codes([], set())  # 占位，保持下面逻辑简单
        b = None
    if b:
        breadth = {
            "market_score": b.get("market_score"),
            "media_score": b.get("media_score"),
            "media_hits": b.get("media_hits"),
            "media_srcs": b.get("media_srcs"),
            "stage_engine": b.get("stage"),
            "age_days": b.get("age_days"),
            "freshness": b.get("freshness"),
            "stale": b.get("stale"),
            "level": b.get("level"),
            "n": b.get("n"),
        }
    else:
        notes.append("事件影响.json 未匹配 → breadth=null（L2 只能用首现性文本判断）")

    # ---------- flow / engine signals ----------
    f_item = None
    for it in (ferment_raw or {}).get("items") or []:
        if norm(it.get("title")) == norm(ev.get("title")):
            f_item = it
            break
    flow = None
    if f_item:
        flow = {"full_net": f_item.get("za"), "main_net": f_item.get("main_za"), "verified": False}
        if flow["full_net"] is None and flow["main_net"] is None:
            notes.append("发酵榜 za/main_za 均为 null → flow=null（不得当 0）")
            flow = None
        if zt_prev is None:
            zt_prev = f_item.get("prev_zt")

    # 资金流趋势：取当日 15:00 收盘点；18:xx 的「全 0 重置快照」必须跳过，
    # 否则会把真实的 6% 主动净买读成 0（实测踩过）。
    if flow is None and flow_raw:
        pts = flow_raw.get("points") or []
        picked = None
        for p in reversed(pts):
            ts = str(p.get("ts") or "")
            if ts > "15:05":
                continue
            za = p.get("za") or {}
            if not za:
                continue
            if all((v or 0) == 0 for v in za.values()):
                notes.append(f"资金流 {ts} 为全 0 重置快照，已跳过")
                continue
            val = za.get(ev.get("title"))
            if val is None:
                continue
            picked = (p, val)
            break
        if picked:
            p, val = picked
            flow = {"full_net": val, "main_net": None, "verified": False,
                    "ts": p.get("ts")}

    # ---------- core ----------
    core = None
    if cores:
        c0 = cores[0]
        # 排名按「事件全体成员成交额」算（契约口径），不是按中军小集合内部比
        member_amts = sorted([s.get("amt") for s in stocks if isinstance(s.get("amt"), (int, float))],
                             reverse=True)
        rank = None
        if member_amts and isinstance(c0.get("amt"), (int, float)):
            n = len(member_amts)
            pos = sum(1 for v in member_amts if v > c0["amt"]) + 1
            third = max(1, n // 3)
            rank = "前1/3" if pos <= third else ("中1/3" if pos <= 2 * third else "后1/3")
            rank = f"{rank}（{pos}/{n}）"
        auction_pct = None
        if auction:
            for t in (a or {}).get("top") or []:
                if str(t.get("code")) == str(c0.get("code")):
                    auction_pct = t.get("open_pct")
        core = {
            "name": c0.get("name"),
            "code": str(c0.get("code")),
            "amt_today_yi": c0.get("amt"),
            "amt3d_yi": None,
            "pct1": c0.get("pct1"),
            "mv_yi": c0.get("mv"),
            "turn": c0.get("turn"),
            "pos60": c0.get("pos60"),
            "score": c0.get("score"),
            "auction_pct": auction_pct,
            "open30_dir": None,
            "rank": rank,
        }
        notes.append("amt3d_yi 需 3 日累计，单文件拿不到 → null；open30_dir 需分钟线，未取 → null")

    # ---------- assemble ----------
    event_text = (ev.get("title") or "") + "｜" + (ev.get("catalyst") or "")
    reasons = ev.get("reason") or []
    if reasons:
        event_text += "｜" + str(reasons[0])[:200]

    out.update({
        "event_text": event_text,
        "event_date": to_date(ev.get("catalyst_date")),
        "days_since_first": ev.get("day"),
        "first_seen_ever": (ev.get("first_seen") == str((market_raw or {}).get("date"))
                            if ev.get("first_seen") else None),
        "zt_today": zt_today,
        "zt_prev": zt_prev,
        "ladder": ladder,
        "ladder_total": len(stocks),
        "zt_ratio": (round(zt_today / m["zt"], 4) if isinstance(zt_today, (int, float)) and m.get("zt") else None),
        "core": core,
        "cores": [
            {"code": str(c.get("code")), "name": c.get("name"), "streak": c.get("streak"),
             "pct1": c.get("pct1"), "amt": c.get("amt"), "mv": c.get("mv"),
             "turn": c.get("turn"), "pos60": c.get("pos60"), "score": c.get("score")}
            for c in cores
        ],
        "breadth": breadth,
        "auction": auction,
        "flow": flow,
        "sellside": None,
        "_engine": {
            "title": ev.get("title"),
            "src": ev.get("src"),
            "level": ev.get("level"),
            "stage_engine": (b or {}).get("stage") or (f_item or {}).get("stage"),
            "eval_verdict": (f_item or {}).get("eval_verdict"),
            "signals": (f_item or {}).get("signals"),
            "intent": ev.get("intent"),
            "leader": ev.get("leader"),
            "max_streak": ev.get("max_streak"),
            "no_catalyst": (f_item or {}).get("no_catalyst"),
            "catalyst_stale": ev.get("catalyst_stale"),
            "divergence": (f_item or {}).get("diverge"),
        },
        "_sources": {
            "market": {"path": market_path, "generated": (market_raw or {}).get("generated")},
            "events": {"path": os.path.join(root, FILES["events"]),
                       "generated": events_generated},
            "impact": os.path.join(root, FILES["impact"]),
            "auction": os.path.join(root, FILES["auction"]),
            "ferment": os.path.join(root, FILES["ferment"]),
        },
        "_notes": notes,
    })
    return out


TEMPLATE = {
    "event_text": "<标题｜正文片段>",
    "event_date": "YYYY-MM-DD",
    "market": {"amount_yi": None, "zt": None, "dt": None, "state": None,
               "streak_max": None, "generated": None},
    "days_since_first": None,
    "first_seen_ever": None,
    "zt_today": None,
    "zt_prev": None,
    "ladder": {"n2": None, "n3": None, "n4": None},
    "core": {"name": None, "code": None, "amt3d_yi": None, "auction_pct": None, "open30_dir": None},
    "breadth": {"market_score": None, "media_score": None, "media_hits": None, "media_srcs": None},
    "auction": {"mean_pct": None, "up_ratio": None, "zt_gap": None},
    "flow": {"full_net": None, "main_net": None},
    "sellside": None,
}


def list_events(root: str) -> int:
    raw, _ = load(root, "events")
    if not raw:
        print(f"[错误] 找不到 {os.path.join(root, FILES['events'])}")
        return 1
    imp, _ = load(root, "impact")
    stage = {norm(e.get("title")): e for e in (imp or {}).get("events") or []}
    print(f"日期 {raw.get('date')}｜生成 {raw.get('generated')}｜全市场涨停 {raw.get('zt_total')}")
    print("事件\t天\t涨停\t成员\t引擎阶段\t层级\t催化")
    for e in raw.get("events") or []:
        t = e.get("title")
        st = (stage.get(norm(t)) or {}).get("stage") or "-"
        print(f"{t}\t{e.get('day')}\t{e.get('zt')}\t{e.get('n')}\t{st}\t"
              f"{e.get('level')}\t{(e.get('catalyst') or '')[:40]}")
    return 0


def main(argv: list[str]) -> int:
    _force_utf8()
    ap = argparse.ArgumentParser(add_help=True)
    ap.add_argument("--event", "-e", help="事件名（题材词/标题，可模糊）")
    ap.add_argument("--root", default=DEFAULT_ROOT, help=f"数据目录，默认 {DEFAULT_ROOT}")
    ap.add_argument("--out", "-o", default="input.json")
    ap.add_argument("--list", action="store_true", help="列出当日事件")
    ap.add_argument("--template", action="store_true", help="输出空输入模板")
    args = ap.parse_args(argv)

    if args.template:
        print(json.dumps(TEMPLATE, ensure_ascii=False, indent=2))
        return 0
    if args.list:
        return list_events(args.root)
    if not args.event:
        ap.print_help()
        return 2

    raw, _ = load(args.root, "events")
    if not raw:
        print(f"[错误] 找不到 {os.path.join(args.root, FILES['events'])}；"
              f"异地无本地数据时改用 --template 手填。")
        return 1
    ev = match_event(raw.get("events") or [], args.event)
    if not ev:
        print(f"[错误] 未匹配到事件 {args.event!r}，可用 --list 查看当日事件名")
        return 1

    data = build(ev, args.root, args, raw.get("generated"))
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)

    print(f"[ok] 事件 {ev.get('title')} → {args.out}")
    print(f"     event_date={data['event_date']} 第{data['days_since_first']}天 "
          f"涨停{data['zt_today']}/{data['zt_prev']} 占比{data['zt_ratio']} "
          f"梯队2/3/4={data['ladder'].get('n2')}/{data['ladder'].get('n3')}/{data['ladder'].get('n4')}")
    if data["core"]:
        print(f"     中军 {data['core']['name']}({data['core']['code']}) "
              f"amt={data['core']['amt_today_yi']}亿 pct1={data['core']['pct1']} 排名={data['core']['rank']}")
    if data["auction"]:
        print(f"     竞价 {data['auction']['mean_pct']}% up={data['auction']['up_ratio']} "
              f"zt_gap={data['auction']['zt_gap']} → {data['auction']['verdict']}")
    for n in data["_notes"]:
        print(f"     [note] {n}")
    eng = data["_engine"]
    if eng.get("eval_verdict"):
        print(f"     [引擎] 阶段={eng.get('stage_engine')} 评估={eng.get('eval_verdict')} "
              f"信号={json.dumps(eng.get('signals') or {}, ensure_ascii=False)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
