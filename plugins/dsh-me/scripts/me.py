#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""me.py —— 交易替身 me 的本地台账工具

数据目录：D:\\股票\\学习\\me\\
    账户.json       总资金/可用/净值/回撤/目标进度
    持仓.json       代码/名称/成本/数量/止损/目标/买入依据
    决策日志.jsonl   一行一笔
    计划/            计划_YYYY-MM-DD.md
    复盘/            复盘_YYYY-MM-DD.md
    题材池.md / 规则库.md

命令：
    python me.py init
    python me.py status
    python me.py plan [--date YYYY-MM-DD]
    python me.py log --code 301077 --side buy --price 20.4 --qty 2000 --stop 18.8 [--target 23.5 --reason "..." --evidence "..."]
    python me.py pos
    python me.py account --capital 100000 --cash 40000
    python me.py review [--date YYYY-MM-DD]
    python me.py check
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import date, datetime
from pathlib import Path

BASE = Path(r"D:\股票\学习\me")
ACC = BASE / "账户.json"
POS = BASE / "持仓.json"
LOG = BASE / "决策日志.jsonl"
PLAN_DIR = BASE / "计划"
REV_DIR = BASE / "复盘"
POOL = BASE / "题材池.md"
RULES = BASE / "规则库.md"

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8")
    except Exception:  # noqa: BLE001
        pass


def now() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def today() -> str:
    return date.today().isoformat()


def load(p: Path, default=None):
    if not p.exists():
        return default
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except ValueError:
        return default


def save(p: Path, obj) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(p.suffix + ".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(p)


def cmd_init(_a) -> int:
    if not ACC.exists():
        save(ACC, {"schema": "me-account/1", "capital": 100000, "cash": 100000,
                   "updated": today(), "nav": [], "target": {"week_pct": 2, "month_pct": 6}})
    if not POS.exists():
        save(POS, {"schema": "me-positions/1", "updated": today(), "items": []})
    LOG.parent.mkdir(parents=True, exist_ok=True)
    LOG.touch(exist_ok=True)
    PLAN_DIR.mkdir(parents=True, exist_ok=True)
    REV_DIR.mkdir(parents=True, exist_ok=True)
    if not POOL.exists():
        POOL.write_text("# 题材池\n\n## 主线\n- \n\n## 次线\n- \n\n## 观察池\n- \n\n## 退潮信号\n- \n", encoding="utf-8")
    if not RULES.exists():
        RULES.write_text("# 规则库\n\n> 有证据（≥3 样本 / ≥2 次独立验证）才写进来；证伪 2 次移除。\n\n", encoding="utf-8")
    print(f"me 台账已就绪：{BASE}")
    return 0


def _positions() -> list[dict]:
    return (load(POS) or {}).get("items") or []


def cmd_status(_a) -> int:
    acc = load(ACC) or {}
    items = _positions()
    print(f"me 状态 · {now()}")
    print(f"  总资金 {acc.get('capital')}  可用 {acc.get('cash')}  目标 周+{acc.get('target',{}).get('week_pct')}% / 月+{acc.get('target',{}).get('month_pct')}%")
    print(f"  持仓 {len(items)} 只：")
    cost_total = 0.0
    risk_total = 0.0
    for p in items:
        cost = float(p.get("cost") or 0)
        qty = float(p.get("qty") or 0)
        stop = float(p.get("stop") or 0)
        mv = cost * qty
        risk = (cost - stop) * qty if stop and cost > stop else 0.0
        cost_total += mv
        risk_total += risk
        print(f"   - {p.get('code')} {p.get('name','')} 成本 {cost} × {qty:.0f} = {mv:.0f} 元；止损 {stop or '缺'}；目标 {p.get('target') or '-'}；风险 {risk:.0f} 元")
    cap = float(acc.get("capital") or 0)
    pct = (cost_total / cap * 100) if cap else 0
    print(f"  持仓成本合计 {cost_total:.0f} 元（{pct:.1f}% 本金）；在险金额 {risk_total:.0f} 元（{risk_total/cap*100 if cap else 0:.2f}% 本金）")
    pf = PLAN_DIR / f"计划_{today()}.md"
    print(f"  今日计划：{'有 ' + str(pf) if pf.exists() else '无（跑 me.py plan）'}")
    n = len(LOG.read_text(encoding="utf-8").splitlines()) if LOG.exists() else 0
    print(f"  决策日志：{n} 笔")
    return 0


def cmd_plan(a) -> int:
    d = a.date or today()
    acc = load(ACC) or {}
    items = _positions()
    path = PLAN_DIR / f"计划_{d}.md"
    if path.exists() and not a.force:
        print(f"计划已存在：{path}（--force 覆盖）")
        return 0
    body = f"""# 交易计划 · {d}

> 环境（vis）：可做 / 不可做；仓位上限 ____；参与率 ____
> 主线（ind）：____；中军 ____；是否已定价 ____
> 催化（eve）：____（可交易/观察/不构成）
> 账户：总资金 {acc.get('capital')}，可用 {acc.get('cash')}，当前持仓 {len(items)} 只

## 今日做不做
- 结论：做 / 轻做 / 只看不做
- 理由（指向证据文件）：
- 红线（今日绝不做的事）：

## 候选（最多 3 笔）
| 代码/名称 | 题材/层级 | 买点 | 止损 | 目标 | 单笔风险 | 介入条件 | 证据指针 |
| --- | --- | --- | --- | --- | --- | --- | --- |
|  |  |  |  |  |  |  |  |

## 持仓处理
| 代码 | 成本 | 止损 | 今日动作（持/减/走） | 触发条件 |
| --- | --- | --- | --- | --- |

## 盘后要核对的
- 盈亏、执行偏差、明日三情景
"""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(body, encoding="utf-8")
    print(f"计划模板已生成：{path}")
    return 0


def cmd_log(a) -> int:
    acc = load(ACC) or {}
    pos = load(POS) or {"schema": "me-positions/1", "items": []}
    item = {"ts": now(), "date": today(), "code": a.code, "name": a.name or "",
            "side": a.side, "price": a.price, "qty": a.qty,
            "stop": a.stop, "target": a.target, "reason": a.reason or "", "evidence": a.evidence or ""}
    with LOG.open("a", encoding="utf-8") as f:
        f.write(json.dumps(item, ensure_ascii=False) + "\n")

    items = pos.get("items") or []
    cur = next((p for p in items if p.get("code") == a.code), None)
    if a.side == "buy":
        if cur:
            total_cost = cur["cost"] * cur["qty"] + a.price * a.qty
            cur["qty"] += a.qty
            cur["cost"] = round(total_cost / cur["qty"], 3)
            cur["stop"] = a.stop or cur.get("stop")
            cur["target"] = a.target or cur.get("target")
        else:
            items.append({"code": a.code, "name": a.name or "", "cost": a.price, "qty": a.qty,
                          "stop": a.stop, "target": a.target, "basis": a.reason or "", "opened": today()})
        acc["cash"] = float(acc.get("cash") or 0) - a.price * a.qty
    else:
        if not cur:
            print(f"警告：{a.code} 无持仓，卖出记录只入日志")
        else:
            cur["qty"] -= a.qty
            if cur["qty"] <= 0.0001:
                items = [p for p in items if p.get("code") != a.code]
        acc["cash"] = float(acc.get("cash") or 0) + a.price * a.qty
    pos["items"] = items
    pos["updated"] = today()
    acc["updated"] = today()
    save(POS, pos)
    save(ACC, acc)
    print(f"已记录：{a.side} {a.code} {a.price} × {a.qty}")
    return 0


def cmd_pos(_a) -> int:
    for p in _positions():
        print(f"{p.get('code')} {p.get('name','')} 成本 {p.get('cost')} 数量 {p.get('qty')} 止损 {p.get('stop') or '缺'} 目标 {p.get('target') or '-'}")
    if not _positions():
        print("空仓")
    return 0


def cmd_account(a) -> int:
    acc = load(ACC) or {}
    if a.capital is not None:
        acc["capital"] = a.capital
    if a.cash is not None:
        acc["cash"] = a.cash
    acc["updated"] = today()
    save(ACC, acc)
    print(f"账户已更新：总资金 {acc.get('capital')} 可用 {acc.get('cash')}")
    return 0


def cmd_review(a) -> int:
    d = a.date or today()
    p = REV_DIR / f"复盘_{d}.md"
    if p.exists() and not a.force:
        print(f"复盘已存在：{p}（--force 覆盖）")
        return 0
    body = f"""# 复盘 · {d}

## 账户
- 总资产 / 净值 / 当日盈亏 / 回撤 / 目标进度

## 持仓
| 代码 | 成本 | 现价 | 盈亏 | 仓位 | 止损 | 今日动作 |
| --- | --- | --- | --- | --- | --- | --- |

## 逐笔对照计划
- 做了：
- 没做（原因）：
- 做错（执行/择时/仓位/题材）：

## 明日三情景
- 延续：
- 分歧：
- 退潮：
- 对应动作：

## 规则候选（有证据才写进 规则库）
- 
"""
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(body, encoding="utf-8")
    print(f"复盘模板已生成：{p}")
    return 0


def cmd_sync(_a) -> int:
    """从交易系统同步真实账户与持仓：优先 持仓_TQ.json，回退 8898 /api/status。"""
    src = Path(r"D:\股票\学习\持仓_TQ.json")
    data = load(src) or {}
    if data.get("cash") or data.get("positions"):
        c = data.get("cash") or {}
        acc = {"schema": "me-account/1",
               "total_asset": c.get("total"), "cash": c.get("available"),
               "market_value": c.get("market_value"),
               "capital": c.get("total"), "updated": today(),
               "source": "持仓_TQ.json", "nav": [], "target": {"week_pct": 2, "month_pct": 6}}
        save(ACC, acc)
        items = []
        for p in data.get("positions") or []:
            items.append({"code": str(p.get("code")), "name": p.get("name"),
                          "cost": p.get("cost"), "qty": p.get("qty"),
                          "stop": p.get("stop"), "target": p.get("target") or None,
                          "basis": "TQ 同步", "opened": p.get("open_date")})
        # 用 8898 面板补止损/目标（TQ 文件里可能没有）
        try:
            import urllib.request
            raw = urllib.request.urlopen("http://127.0.0.1:8898/api/status", timeout=3).read().decode("utf-8")
            live = json.loads(raw).get("positions") or []
            by = {str(x.get("code")): x for x in live}
            for it in items:
                x = by.get(it["code"]) or {}
                it["stop"] = it.get("stop") or x.get("stop")
                it["target"] = it.get("target") or x.get("target") or None
        except Exception:
            pass
        save(POS, {"schema": "me-positions/1", "updated": today(), "items": items})
        print(f"已同步：总资产 {acc['total_asset']}，可用 {acc['cash']}，持仓 {len(items)} 只（来源 持仓_TQ.json）")
        return 0
    print("未找到 持仓_TQ.json 或为空；请确认 TQ 同步在跑", file=sys.stderr)
    return 1


def cmd_check(_a) -> int:
    errs = 0
    acc = load(ACC) or {}
    cap = float(acc.get("capital") or 0)
    for p in _positions():
        if not p.get("stop"):
            print(f"[缺止损] {p.get('code')} 未设止损（违反铁律 1）")
            errs += 1
        cost, qty = float(p.get("cost") or 0), float(p.get("qty") or 0)
        if cost * qty > cap * 0.20:
            print(f"[超单票上限] {p.get('code')} 占本金 {cost*qty/cap*100:.1f}% > 20%")
            errs += 1
    print(f"检查完成：{errs} 项问题")
    return 0 if errs == 0 else 2


def main() -> int:
    ap = argparse.ArgumentParser(prog="me.py", description="me 交易台账")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("init").set_defaults(func=cmd_init)
    sub.add_parser("status").set_defaults(func=cmd_status)
    p = sub.add_parser("plan")
    p.add_argument("--date")
    p.add_argument("--force", action="store_true")
    p.set_defaults(func=cmd_plan)
    p = sub.add_parser("log")
    p.add_argument("--code", required=True)
    p.add_argument("--name", default="")
    p.add_argument("--side", required=True, choices=["buy", "sell"])
    p.add_argument("--price", type=float, required=True)
    p.add_argument("--qty", type=float, required=True)
    p.add_argument("--stop", type=float)
    p.add_argument("--target", type=float)
    p.add_argument("--reason", default="")
    p.add_argument("--evidence", default="")
    p.set_defaults(func=cmd_log)
    sub.add_parser("pos").set_defaults(func=cmd_pos)
    p = sub.add_parser("account")
    p.add_argument("--capital", type=float)
    p.add_argument("--cash", type=float)
    p.set_defaults(func=cmd_account)
    p = sub.add_parser("review")
    p.add_argument("--date")
    p.add_argument("--force", action="store_true")
    p.set_defaults(func=cmd_review)
    sub.add_parser("sync").set_defaults(func=cmd_sync)
    sub.add_parser("check").set_defaults(func=cmd_check)
    args = ap.parse_args()
    BASE.mkdir(parents=True, exist_ok=True)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
