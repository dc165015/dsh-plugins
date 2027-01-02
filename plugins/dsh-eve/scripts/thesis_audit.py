# -*- coding: utf-8 -*-
"""eve 命题方法·能力边界审计（thesis audit）：覆盖审计 + 漏报台账 + 方法迭代日志。

用法：
  python thesis_audit.py audit [--date YYYY-MM-DD] [--write]
  python thesis_audit.py miss --event "…" --board "…" --why "…" [--fix "…"] [--date YYYY-MM-DD]
  python thesis_audit.py log --version v1.2 --change "…" --reason "…"

读：盘中环境.json（blocks 热板块）、催化事件_盘中.json（events）、thesis/机制链库.json、
    thesis/能力边界/漏报.jsonl、方法迭代日志.jsonl、thesis/candidates/_scan_*.json
写：thesis/能力边界/能力边界审计_<date>.md（--write）；漏报.jsonl / 方法迭代日志.jsonl（append）
边界：只审计「方法能否帮 eve 看见」，不写命题卡、不改链库、不改判定。
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime

BASE = r"D:\股票\学习"
THESIS = os.path.join(BASE, "thesis")
CHAIN_LIB = os.path.join(THESIS, "机制链库.json")
ENV_JSON = os.path.join(BASE, "盘中环境.json")
EVENTS_JSON = os.path.join(BASE, "催化事件_盘中.json")
CAND_DIR = os.path.join(THESIS, "candidates")
BDIR = os.path.join(THESIS, "能力边界")
MISS = os.path.join(BDIR, "漏报.jsonl")
LOG = os.path.join(BDIR, "方法迭代日志.jsonl")
VERSION = "v1.2"


def _utf8():
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:  # noqa: BLE001
        pass


def _read_jsonl(p):
    out = []
    if os.path.exists(p):
        for l in open(p, encoding="utf-8"):
            l = l.strip()
            if l:
                try:
                    out.append(json.loads(l))
                except Exception:  # noqa: BLE001
                    pass
    return out


def _append_jsonl(p, row):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "a", encoding="utf-8") as f:
        f.write(json.dumps(row, ensure_ascii=False) + "\n")


def _covered(name: str, chains: list) -> str:
    """板块/事件名是否被某条机制链覆盖（boards 精确/包含 或 keyword 包含）。"""
    n = str(name or "")
    if not n:
        return ""
    for ch in chains:
        for b in ch.get("boards") or []:
            if b and (b == n or b in n or n in b):
                return ch["id"]
        for k in ch.get("keywords") or []:
            if k and (k in n or n in k):
                return ch["id"]
        if n in (ch.get("name") or ""):
            return ch["id"]
    return ""


def audit(date: str) -> dict:
    lib = json.load(open(CHAIN_LIB, encoding="utf-8"))
    chains = lib.get("chains") or []
    env = json.load(open(ENV_JSON, encoding="utf-8"))
    blocks = env.get("blocks") or []
    NON_THEME = ("连续亏损", "最近情绪", "昨日涨停", "昨日连板", "昨日首板", "破净", "ST", "次新", "高送转", "预盈预增", "预亏")
    blocks = [b for b in blocks if isinstance(b, dict) and not any(k in str(b.get("name", "")) for k in NON_THEME)]
    blocks = sorted(blocks, key=lambda x: (-(x.get("zt") or 0), -(x.get("pct1") or 0)))[:15]
    bcov, buncov = [], []
    for b in blocks:
        nm = b.get("name", "")
        cid = _covered(nm, chains)
        row = {"name": nm, "zt": b.get("zt"), "pct1": b.get("pct1"), "n": b.get("n")}
        if cid:
            row["chain"] = cid
            bcov.append(row)
        else:
            buncov.append(row)
    ev = []
    if os.path.exists(EVENTS_JSON):
        evd = json.load(open(EVENTS_JSON, encoding="utf-8"))
        for e in evd.get("events") or []:
            nm = e.get("title", "")
            cid = _covered(nm, chains)
            ev.append({"title": nm, "zt": e.get("zt"), "n": e.get("n"), "chain": cid,
                       "blocks": [b.get("name") for b in (e.get("blocks") or [])][:4]})
    ev_uncov = [e for e in ev if not e["chain"] and (e.get("zt") or 0) >= 1]
    ev_uncov.sort(key=lambda x: (-(x.get("zt") or 0), -(x.get("n") or 0)))
    # candidate scan stats
    scans = sorted([f for f in os.listdir(CAND_DIR) if f.startswith("_scan_")]) if os.path.isdir(CAND_DIR) else []
    last_scan = None
    if scans:
        try:
            last_scan = json.load(open(os.path.join(CAND_DIR, scans[-1]), encoding="utf-8"))
        except Exception:  # noqa: BLE001
            last_scan = None
    miss = _read_jsonl(MISS)
    logs = _read_jsonl(LOG)
    return {"date": date, "generated": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "version": VERSION, "blocks_cov": bcov, "blocks_uncov": buncov,
            "events": ev, "events_uncov": ev_uncov, "last_scan": last_scan,
            "miss": miss, "logs": logs}


def to_md(r: dict) -> str:
    L = [f"# 能力边界审计 {r['date']}", ""]
    L.append(f"> 生成于 {r['generated']}｜方法版本 {r['version']}｜`thesis_audit.py audit --write`。**只审计「方法能否帮 eve 看见」，不写卡、不改链库、不改判定。**")
    L.append("")
    last = r["logs"][-1] if r["logs"] else None
    L.append("## 一、方法版本")
    L.append("")
    if last:
        L.append(f"- 当前 {last.get('version')}（{last.get('date')}）：{last.get('change')}")
    L.append(f"- 迭代日志：{len(r['logs'])} 条（`thesis/能力边界/方法迭代日志.jsonl`）")
    L.append("")
    L.append("## 二、覆盖审计：今日热板块 × 机制链库")
    L.append("")
    L.append("| 热板块 | 涨停 | 涨幅 | 覆盖链 |")
    L.append("| --- | --- | --- | --- |")
    for b in r["blocks_cov"]:
        L.append(f"| {b['name']} | {b.get('zt')} | {b.get('pct1')} | {b['chain']} |")
    for b in r["blocks_uncov"]:
        L.append(f"| {b['name']} | {b.get('zt')} | {b.get('pct1')} | **未覆盖** |")
    L.append("")
    if r["blocks_uncov"]:
        L.append("**未覆盖热板块（盲区候选）**：" + "、".join(f"{b['name']}(zt{b.get('zt')})" for b in r["blocks_uncov"]))
        L.append("")
        L.append("> 处理：连续 2 个交易日出现在未覆盖前列 → 周五评审提「加链/扩词」提案（eve 改链库，ind 确认环节，用户批）。单日出现先观察，不急着加链。")
        L.append("")
    L.append("## 三、覆盖审计：今日催化事件 × 机制链库")
    L.append("")
    L.append("| 事件 | zt | n | 覆盖链 | 关联板块 |")
    L.append("| --- | --- | --- | --- | --- |")
    for e in r["events"]:
        L.append(f"| {e['title']} | {e.get('zt')} | {e.get('n')} | {e['chain'] or '**未覆盖**'} | {','.join(e.get('blocks') or [])} |")
    L.append("")
    if r["events_uncov"]:
        L.append("**强但未覆盖的事件**（zt≥1）：" + "、".join(f"{e['title']}(zt{e.get('zt')})" for e in r["events_uncov"][:10]))
        L.append("")
    L.append("## 四、扫描口径回看（最近一次 thesis_watch）")
    L.append("")
    sc = r.get("last_scan")
    if sc:
        hot = [c for c in sc.get("chains") or [] if c.get("verdict") in ("新冒头", "加速")]
        L.append(f"- {sc.get('date')} 扫描：窗口 {sc['window'][0]}~{sc['window'][1]}，强候选/加速 {len(hot)} 条：" +
                 ("、".join(f"{c['id']} {c['name']}({c['n']} vs {c['n_prev']})" for c in hot) or "无"))
        L.append("- 自问：这些链上次让 eve 写卡了吗？没写卡的原因属于「核源失败 / 认知边界答不上 / 名额限制 / 漏做」哪一类？漏做或答不上 → 记入漏报台账并改方法。")
    else:
        L.append("- 无扫描记录")
    L.append("")
    L.append("## 五、漏报台账（人点「没想到」的事件）")
    L.append("")
    if r["miss"]:
        L.append("| 日期 | 事件 | 板块 | 为什么没看见 | 修复动作 |")
        L.append("| --- | --- | --- | --- | --- |")
        for m in r["miss"][-15:]:
            L.append(f"| {m.get('date')} | {m.get('event')} | {m.get('board','')} | {m.get('why','')} | {m.get('fix','')} |")
    else:
        L.append("- 暂无记录（记法：`python thesis_audit.py miss --event … --board … --why … --fix …`）")
    L.append("")
    L.append("## 六、本周方法升级提案（eve 填，周五评审交用户）")
    L.append("")
    L.append("1. 新增/修改机制链：……（依据：覆盖审计未覆盖 X 日；漏报 Y 条）")
    L.append("2. 扫描口径：……（阈值/词表/窗口）")
    L.append("3. SKILL §19 条款：……")
    L.append("")
    L.append("> 规则：**能力边界不是命中率**。漏报（深远影响但没想到）优先于误报（提了但证伪）——漏报改方法，误报改认知边界；每次改方法在 `方法迭代日志.jsonl` 记一行（版本号/改什么/为什么/谁批），可回滚。")
    L.append("")
    return "\n".join(L)


def main(argv=None) -> int:
    _utf8()
    os.makedirs(BDIR, exist_ok=True)
    ap = argparse.ArgumentParser(description="命题方法·能力边界审计")
    sub = ap.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("audit")
    a.add_argument("--date", default=datetime.now().strftime("%Y-%m-%d"))
    a.add_argument("--write", action="store_true")
    m = sub.add_parser("miss")
    m.add_argument("--date", default=datetime.now().strftime("%Y-%m-%d"))
    m.add_argument("--event", required=True)
    m.add_argument("--board", default="")
    m.add_argument("--why", required=True)
    m.add_argument("--fix", default="")
    g = sub.add_parser("log")
    g.add_argument("--version", required=True)
    g.add_argument("--change", required=True)
    g.add_argument("--reason", required=True)
    args = ap.parse_args(argv)
    if args.cmd == "miss":
        _append_jsonl(MISS, {"date": args.date, "event": args.event, "board": args.board,
                             "why": args.why, "fix": args.fix})
        print("漏报已记入 漏报.jsonl")
        return 0
    if args.cmd == "log":
        _append_jsonl(LOG, {"date": datetime.now().strftime("%Y-%m-%d"), "version": args.version,
                            "change": args.change, "reason": args.reason})
        print("方法迭代日志已记")
        return 0
    r = audit(args.date)
    md = to_md(r)
    print(f"覆盖审计：热板块 {len(r['blocks_cov'])}/{len(r['blocks_cov'])+len(r['blocks_uncov'])} 覆盖；"
          f"未覆盖板块 {len(r['blocks_uncov'])}；事件未覆盖 {len(r['events_uncov'])}；漏报台账 {len(r['miss'])} 条")
    if r["blocks_uncov"]:
        print("盲区候选：" + "、".join(f"{b['name']}(zt{b.get('zt')})" for b in r["blocks_uncov"]))
    if args.write:
        p = os.path.join(BDIR, f"能力边界审计_{args.date}.md")
        open(p, "w", encoding="utf-8").write(md)
        print("已写：" + p)
    return 0


if __name__ == "__main__":
    sys.exit(main())
