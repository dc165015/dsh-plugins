#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""sec —— 团队秘书（secretary）命令行工具。

职责：队伍名册 / 派单 / 交付登记 / 冲突与待拍板 / 自学习 / 三向对账。
数据在 D:\\股票\\学习\\sec\\：名册.json（分工）、交接簿.json（派单/交付/问题/自学习）、
学习/自学习_YYYY-MM-DD.md（每日记录）。人读交接文档是 D:\\股票\\学习\\交接_系统概览.md §2。

用法（在 D:\\股票\\学习 下）：
    python sec/sec.py status
    python sec/sec.py roster
    python sec/sec.py member eve
    python sec/sec.py matrix
    python sec/sec.py search 关键词
    python sec/sec.py dispatch --to eve --task "..." --input "..." --accept "verdict.json" --due 今日盘后
    python sec/sec.py handoff --member ind --what "盘前底稿" --path "ind/日报/盘前_2026-12-10.md" [--verified] [--registered]
    python sec/sec.py issue --kind conflict --text "..." [--blocking eve]
    python sec/sec.py learn [--date YYYY-MM-DD]        # 跑一轮自学习，写学习记录
    python sec/sec.py validate                          # 名册↔交接簿↔交接文档 三向对账
    python sec/sec.py errata-add --title "症状" --symptom "..." --cause "..." --rule "..."
    python sec/sec.py rotate [--days 90]
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from datetime import date, datetime, timedelta
from pathlib import Path

# Windows 控制台默认 GBK，中文输出会乱码；统一改 UTF-8（失败则忽略，不影响写盘）
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8")
    except Exception:  # noqa: BLE001
        pass

BASE = Path(__file__).resolve().parent          # .../学习/sec
# 数据根：优先环境变量 SEC_ROOT；否则「脚本父目录含 交接_系统概览.md」才认，
# 否则回落到固定 D:\\股票\\学习——防止脚本被复制/从包内 scripts 目录误跑时写进副本
# （2026-12-16：dev 从 dsh-sec/scripts 跑 handoff，写进了包内副本 交接簿.json）
_here_parent = BASE.parent
_root_ok = (_here_parent / "交接_系统概览.md").exists()
ROOT = Path(os.environ.get("SEC_ROOT") or (_here_parent if _root_ok else r"D:\\股票\\学习"))
# 2026-12-16：BASE 一律锚到「数据根/ sec」，脚本从包内 scripts 目录被误跑时也不会写副本
BASE = ROOT / "sec"
ROSTER = BASE / "名册.json"
LEDGER = BASE / "交接簿.json"
LEARN_DIR = BASE / "学习"
ARCHIVE = BASE / "归档"
HANDOFF_DOC = ROOT / "交接_系统概览.md"
_sec_pkg_root = Path(__file__).resolve().parent.parent
if not (_sec_pkg_root / "SKILL.md").exists():
    _sec_pkg_root = Path(os.environ.get("DSH_PROFILE_DIR") or r"C:\Users\PC\.dsh\profiles\desktop") \
        / "node_modules" / "@dc165015" / "dsh-sec"
SKILL_DIR = Path(os.environ.get("SEC_SKILL_DIR") or _sec_pkg_root)
SKILL_ROOT = Path(os.environ.get("DSH_WORKSPACE")
                  or r"C:\Users\PC\Documents\deepseek-harness\default-workspace")
ERRATA = SKILL_DIR / "references" / "错题本.md"
TODAY = date.today().isoformat()


# ------------------------------------------------------------------ 基础 IO

def load_json(path: Path, default):
    if not path.exists():
        return default
    try:
        with open_mode(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception as e:  # noqa: BLE001
        print(f"[warn] 读取失败 {path}: {e}", file=sys.stderr)
        return default


def open_mode(path: Path, mode: str, encoding: str = "utf-8"):
    # 抽象出来便于测试；保持标准 open
    return path.open(mode, encoding=encoding)


def save_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    os.replace(tmp, path)


def now_str() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M")


def rel(path: str) -> str:
    """把绝对路径转成相对 学习 的路径；不在其下则原样返回。"""
    try:
        p = Path(path)
        return str(p.relative_to(ROOT))
    except Exception:  # noqa: BLE001
        return path


# ------------------------------------------------------------------ 名册 / 交接簿

MEMBER_ORDER = ["me", "vis", "ind", "eve", "rev", "dev", "tdx", "sec"]


def load_roster() -> dict:
    return load_json(ROSTER, {})


def load_ledger() -> dict:
    led = load_json(LEDGER, {})
    led.setdefault("schema", "sec-ledger/1")
    led.setdefault("updated", None)
    led.setdefault("members", {})
    led.setdefault("dispatch", [])
    led.setdefault("handoff", [])
    led.setdefault("issues", [])
    led.setdefault("evolve", [])
    return led


def next_id(items, prefix: str) -> str:
    n = 0
    for it in items:
        m = re.search(rf"{prefix}(\d+)", str(it.get("id", "")))
        if m:
            n = max(n, int(m.group(1)))
    return f"{prefix}{n + 1}"


def members_from_roster(roster: dict) -> dict:
    """把名册转成交接簿里的成员结构（保留已有交付记录）。"""
    out = {}
    for m in roster.get("members", []):
        name = m["name"]
        out[name] = {
            "name": name,
            "title": m.get("title", ""),
            "role": m.get("role", ""),
            "domain": m.get("domain", ""),
            "boundaries": m.get("boundaries", []),
            "skills": m.get("skills", []),
            "skill_version": m.get("skill_version", ""),
            "handoff_section": m.get("handoff_section", ""),
            "artifacts": m.get("artifacts", []),
            "outputs": m.get("outputs", []),
            "status": m.get("status", "active"),
        }
    return out


def sync_ledger_members(led: dict, roster: dict) -> list[str]:
    """把名册并进交接簿：新成员加入、已有成员更新职责，保留其交付记录。"""
    synced = []
    fresh = members_from_roster(roster)
    for name, info in fresh.items():
        old = led["members"].get(name, {})
        # 保留运行时字段
        for k in ("last_delivery", "deliveries"):
            if k in old:
                info[k] = old[k]
        led["members"][name] = info
        synced.append(name)
    # 名册里删掉的成员标记 retired 而不是直接删
    for name in list(led["members"].keys()):
        if name not in fresh:
            led["members"][name]["status"] = "retired"
    led["updated"] = now_str()
    return synced


def cmd_init(_args) -> int:
    roster = load_roster()
    if not roster:
        print("名册.json 不存在或为空，先创建名册", file=sys.stderr)
        return 1
    led = load_ledger()
    names = sync_ledger_members(led, roster)
    save_json(LEDGER, led)
    print(f"交接簿已初始化/同步：{', '.join(names)}")
    print(f"路径：{rel(str(LEDGER))}")
    return 0


# ------------------------------------------------------------------ 展示

def fmt_member_line(m: dict) -> str:
    ver = m.get("skill_version", "")
    return f"{m['name']:<4} {m.get('title','')}  [{ver}]  → {m.get('handoff_section','')}"


def cmd_status(_args) -> int:
    roster = load_roster()
    led = load_ledger()
    print(f"sec 状态 · {now_str()}")
    print(f"  名册：{rel(str(ROSTER))}  {'OK' if roster else '缺失'}")
    print(f"  交接簿：{rel(str(LEDGER))}  schema={led.get('schema')} updated={led.get('updated')}")
    active = [m for m in led["members"].values() if m.get("status") != "retired"]
    active_names = sorted((m.get("name", "") for m in active),
                          key=lambda n: MEMBER_ORDER.index(n) if n in MEMBER_ORDER else 99)
    print(f"  成员：{len(active)} 名 → {', '.join(active_names)}")
    # 派单
    disp = led["dispatch"]
    open_d = [d for d in disp if d.get("status") in ("open", "waiting")]
    overdue = [d for d in open_d if d.get("due") and d["due"] < TODAY]
    print(f"  派单：{len(disp)} 条，未结 {len(open_d)}，超期 {len(overdue)}")
    # 交付
    unverified = [h for h in led["handoff"] if not h.get("verified")]
    unregistered = [h for h in led["handoff"] if not h.get("registered_in_doc") and not h.get("duplicate_of")]
    print(f"  交付：{len(led['handoff'])} 条，未核对 {len(unverified)}，未登记交接文档 {len(unregistered)}")
    # 问题
    issues = [i for i in led["issues"] if i.get("status", "open") == "open"]
    print(f"  问题：未解 {len(issues)} 条（冲突 {sum(1 for i in issues if i.get('kind')=='conflict')} / 阻塞 {sum(1 for i in issues if i.get('kind')=='blocker')} / 待拍板 {sum(1 for i in issues if i.get('kind')=='decision')}）")
    # 自学习
    ev = led["evolve"]
    if ev:
        last = ev[-1]
        print(f"  自学习：最近 {last.get('date')}（{len(last.get('findings', []))} 项发现，{len(last.get('proposals', []))} 项提案）")
    else:
        print("  自学习：尚未跑过（python sec/sec.py learn）")
    if overdue:
        print("\n  超期派单：")
        for d in overdue:
            print(f"    {d['id']} → {d.get('to')}  {d.get('task')}  (due {d.get('due')})")
    if issues:
        print("\n  未解问题：")
        for i in issues[:10]:
            print(f"    {i['id']} [{i.get('kind')}] {i.get('text')}" + (f"  卡住 {i['blocking']}" if i.get("blocking") else ""))
    return 0


def cmd_roster(_args) -> int:
    roster = load_roster()
    if not roster:
        print("名册缺失", file=sys.stderr)
        return 1
    print(f"# 队伍名册（{roster.get('version','')} · {roster.get('updated','')}）\n")
    print("| 成员 | 职责 | 主产出 | 数据落点 | 交接文档 |")
    print("| --- | --- | --- | --- | --- |")
    for name in MEMBER_ORDER:
        m = next((x for x in roster["members"] if x["name"] == name), None)
        if not m:
            continue
        outs = "；".join(m.get("outputs", [])[:3]) or m.get("domain", "")
        arts = "、".join(f"`{a['path']}`" for a in m.get("artifacts", [])[:3]) or "—"
        print(f"| **{name}** | {m.get('role','')} | {outs} | {arts} | {m.get('handoff_section','')} |")
    return 0


def cmd_member(args) -> int:
    roster = load_roster()
    led = load_ledger()
    name = args.name.lower()
    m = next((x for x in roster.get("members", []) if x["name"] == name), None)
    if not m:
        print(f"名册里没有成员 {name}；可用：{', '.join(x['name'] for x in roster.get('members', []))}", file=sys.stderr)
        return 1
    lm = led["members"].get(name, {})
    print(f"# {name} · {m.get('title','')}\n")
    print(f"版本：{m.get('skill_version','')}    交接小节：{m.get('handoff_section','')}")
    print(f"领域：{m.get('domain','')}")
    print(f"职责：{m.get('role','')}")
    print("\n**不做（边界）**")
    for b in m.get("boundaries", []):
        print(f"- {b}")
    print("\n**产出物 / 数据落点**")
    for a in m.get("artifacts", []):
        exists = (ROOT / a["path"]).exists() if not Path(a["path"]).is_absolute() else Path(a["path"]).exists()
        mark = "OK" if exists else "缺失" if a.get("kind") == "file" else "目录"
        print(f"- [{a.get('kind','')}] `{a['path']}`  {a.get('freq','')}  ({mark})")
    dels = [h for h in led["handoff"] if h.get("member") == name]
    print(f"\n**最近交付**：{len(dels)} 条")
    for h in dels[-5:]:
        print(f"- {h.get('date')} {h.get('what')} → `{h.get('path','')}` 核对={'Y' if h.get('verified') else 'N'}")
    unv = [h for h in dels if not h.get("verified")]
    if unv:
        print(f"**未核对**：{len(unv)} 条需要补核对")
    return 0


def cmd_matrix(_args) -> int:
    roster = load_roster()
    mx = roster.get("matrix", [])
    if not mx:
        print("名册没有 matrix", file=sys.stderr)
        return 1
    print("| 问题类型 | 派给 | 先要的输入 | 验收 |")
    print("| --- | --- | --- | --- |")
    for row in mx:
        print(f"| {row['ask']} | **{row['to']}** | {row.get('input','')} | {row.get('accept','')} |")
    return 0


def cmd_search(args) -> int:
    q = args.query.lower()
    roster = load_roster()
    led = load_ledger()
    hits = 0
    ledger_blob = json.dumps(led, ensure_ascii=False)
    if q in ledger_blob.lower():
        print("[交接簿] 命中")
        for sec_name in ("dispatch", "handoff", "issues", "evolve"):
            for item in led.get(sec_name, []):
                blob = json.dumps(item, ensure_ascii=False).lower()
                if q in blob:
                    print(f"  {item.get('id')} [{sec_name}] {json.dumps(item, ensure_ascii=False)[:160]}")
                    hits += 1
    for m in roster.get("members", []):
        blob = json.dumps(m, ensure_ascii=False).lower()
        if q in blob:
            print(f"[名册] {m['name']} {m.get('title','')}")
            hits += 1
    if not hits:
        print(f"没找到「{args.query}」")
    return 0


# ------------------------------------------------------------------ 记录

def cmd_dispatch(args) -> int:
    led = load_ledger()
    did = next_id(led["dispatch"], "D")
    item = {
        "id": did,
        "date": TODAY,
        "to": args.to,
        "task": args.task,
        "input": args.input or "",
        "acceptance": args.accept or "",
        "due": args.due or "",
        "status": "open",
        "result": "",
    }
    led["dispatch"].append(item)
    led["updated"] = now_str()
    save_json(LEDGER, led)
    print(f"已派单 {did} → {args.to}：{args.task}")
    return 0


def cmd_handoff(args) -> int:
    led = load_ledger()
    hid = next_id(led["handoff"], "H")
    path = args.path or ""
    item = {
        "id": hid,
        "date": TODAY,
        "member": args.member,
        "what": args.what,
        "path": rel(path) if path else "",
        "verified": bool(args.verified),
        "registered_in_doc": bool(args.registered),
        "note": args.note or "",
    }
    led["handoff"].append(item)
    lm = led["members"].setdefault(args.member, {"name": args.member})
    lm["last_delivery"] = {"date": TODAY, "what": args.what, "path": item["path"]}
    # 结单：只结「明确指定」或「任务文本与本次交付对得上」的那条 open 派单
    # （2026-12-16 修正：旧逻辑会误关该成员最早的任意一条 open 派单）
    target = getattr(args, "dispatch", None)
    closed = None
    for d in led["dispatch"]:
        if d.get("status") != "open" or d.get("to") != args.member:
            continue
        if target:
            if d["id"] == target:
                closed = d
                break
            continue
        # 无显式 id 时，只认任务文本里的派单号或与交付强相关（同号/同物）
        tid = d["id"]
        if tid in (args.what or "") or tid in (args.note or ""):
            closed = d
            break
    if closed is not None:
        closed["status"] = "done"
        closed["result"] = f"{hid} {args.what}"
        print(f"  已结单 {closed['id']}（{closed.get('to')}）→ done")
    elif target:
        print(f"  提醒：{target} 不是 {args.member} 的 open 派单，未结单")
    led["updated"] = now_str()
    save_json(LEDGER, led)
    print(f"已登记交付 {hid}：{args.member} · {args.what}")
    if not args.verified:
        print("  提醒：还没核对落盘，补 `--verified` 再登记一次（或改本条）")
    if not args.registered:
        print("  提醒：还没登记交接文档 §1B / §2x，补 `--registered`")
    return 0


def cmd_issue(args) -> int:
    led = load_ledger()
    iid = next_id(led["issues"], "I")
    item = {
        "id": iid,
        "date": TODAY,
        "kind": args.kind,
        "text": args.text,
        "blocking": args.blocking or "",
        "status": "open",
        "resolution": "",
    }
    led["issues"].append(item)
    led["updated"] = now_str()
    save_json(LEDGER, led)
    print(f"已登记问题 {iid} [{args.kind}]：{args.text}")
    return 0


# ------------------------------------------------------------------ 版本对账（package.json 为真相源）

_PKG_DIR_ALIAS = {"eve": "dsh-catalyst-eval", "rev": "dsh-rev"}


def _member_pkg(m: dict) -> dict:
    """读成员的 package.json 版本与 SKILL.md 首行版本；目录取名册 package_dir，缺省按别名猜。"""
    d = m.get("package_dir") or _PKG_DIR_ALIAS.get(m["name"], f"dsh-{m['name']}")
    base = SKILL_ROOT / d
    pv = sv = None
    try:
        pv = json.loads((base / "package.json").read_text(encoding="utf-8")).get("version")
    except Exception:  # noqa: BLE001
        pass
    try:
        for line in (base / "SKILL.md").read_text(encoding="utf-8").splitlines()[:8]:
            mm = re.search(r"v(\d+\.\d+\.\d+)", line)
            if mm:
                sv = mm.group(1)
                break
    except Exception:  # noqa: BLE001
        pass
    return {"dir": d, "pkg": pv, "skill": sv}


def _ver_forms(pv: str) -> set:
    """可接受的版本写法：0.2.11 与技能显示版 2.11 视为同一版本（去掉前导 0.）。"""
    out = {pv}
    if pv.startswith("0."):
        out.add(pv[2:])
    return out


def version_findings(roster: dict, doc: str) -> list[tuple[str, str]]:
    """三重版本对账：package.json（真相源）→ 名册 / SKILL 首行 / 交接_系统概览 §2x。"""
    out = []
    for m in roster.get("members", []):
        name = m["name"]
        info = _member_pkg(m)
        pv, sv, rv = info["pkg"], info["skill"], m.get("skill_version")
        if not pv:
            out.append(("package.json 缺失", f"{name}：{info['dir']}/package.json 读不到版本"))
            continue
        forms = _ver_forms(pv)
        if rv and rv not in forms:
            out.append(("名册过期", f"{name}：名册 {rv} ≠ package.json {pv}（名册.json → skill_version 改 {pv}）"))
        if sv and sv not in forms:
            out.append(("SKILL 首行滞后", f"{name}：SKILL.md 首行 v{sv} ≠ package.json {pv}"))
        if doc and not any(f in doc for f in forms):
            out.append(("交接文档未回写", f"{name}：package.json {pv} 未出现在 交接_系统概览 §2x"))
    return out


# ------------------------------------------------------------------ 自学习

def scan_anomalies(roster: dict, led: dict) -> list[dict]:
    """扫描交接簿与名册，返回异常发现（finding）。"""
    findings: list[dict] = []

    # 1) 超期未交付
    for d in led["dispatch"]:
        if d.get("status") in ("open", "waiting") and d.get("due") and d["due"] < TODAY:
            findings.append({
                "kind": "派单超期",
                "detail": f"{d['id']} → {d.get('to')} 代 {d.get('task')}，due {d.get('due')}",
                "advice": "问该成员卡在哪；仍未开工就拆小或换人",
            })
    # 2) 交付未核对 / 未登记
    for h in led["handoff"]:
        if not h.get("verified"):
            findings.append({"kind": "交付未核对", "detail": f"{h['id']} {h.get('member')} {h.get('what')}", "advice": "核对该产物是否落盘并改 verified"})
        if not h.get("registered_in_doc") and not h.get("duplicate_of"):
            findings.append({"kind": "交付未登记交接", "detail": f"{h['id']} {h.get('member')} {h.get('what')}", "advice": "登记交接 §1B 文档地图或 §2x 小节"})
    # 3) 名册路径失效（通配/pending_generation 的产物不查，首次运行才生成）
    for a in (a for m in roster.get("members", []) for a in m.get("artifacts", [])):
        if a.get("pending_generation") or "*" in a["path"]:
            continue
        p = Path(a["path"]) if Path(a["path"]).is_absolute() else ROOT / a["path"]
        if a.get("kind") == "file" and not p.exists():
            findings.append({"kind": "产出路径失效", "detail": f"{a['path']}", "advice": "确认产出是否改名/迁移，同步名册与交接 §1B"})
    # 4) 版本漂移：package.json 为真相源，对 名册 / SKILL 首行 / 交接 §2x 三处
    doc = HANDOFF_DOC.read_text(encoding="utf-8") if HANDOFF_DOC.exists() else ""
    for kind, detail in version_findings(roster, doc):
        findings.append({"kind": kind, "detail": detail,
                         "advice": "以 package.json 为准刷新名册；成员回写 §2x / SKILL 首行"})
    # 5) 未解问题
    for i in led["issues"]:
        if i.get("status", "open") == "open" and i.get("kind") == "conflict":
            findings.append({"kind": "冲突未解", "detail": f"{i['id']} {i.get('text')}", "advice": "点名裁决或请第三线复核"})
    return findings


def cmd_learn(args) -> int:
    roster = load_roster()
    if not roster:
        print("名册缺失，先 init", file=sys.stderr)
        return 1
    led = load_ledger()
    sync_ledger_members(led, roster)
    findings = scan_anomalies(roster, led)
    # 归类计数：同 kind ≥2 次 → 立升级提案（对应 §5.2 第 3 步）
    counts: dict[str, int] = {}
    for f in findings:
        counts[f["kind"]] = counts.get(f["kind"], 0) + 1
    proposals = []
    for kind, n in counts.items():
        if n >= 2:
            proposals.append({
                "target": "SKILL.md",
                "reason": f"「{kind}」本日出现 {n} 次，同类累计 ≥2 次达到改规程门槛（§5.2）",
                "change": f"强化「{kind}」对应的派单/核对/回写规程小节",
            })
    day = args.date or TODAY
    LEARN_DIR.mkdir(parents=True, exist_ok=True)
    out = LEARN_DIR / f"自学习_{day}.md"
    lines = [f"# sec 自学习 · {day}", "", f"> 生成：{now_str()}｜扫描对象：名册 + 交接簿", "", "## 发现", ""]
    if findings:
        for f in findings:
            lines.append(f"- **{f['kind']}**：{f['detail']} → {f['advice']}")
    else:
        lines.append("- 无异常：派单/交付/登记/名册路径/版本/冲突均一致。")
    lines += ["", "## 升级提案", ""]
    if proposals:
        for p in proposals:
            lines.append(f"- `{p['target']}`：{p['reason']}；建议：{p['change']}")
    else:
        lines.append("- 无（未达同类 ≥2 次门槛，或异常不属于秘书规程）。")
    lines += ["", "## 处置（本轮人工确认）", "", "- 待确认：升格为提示词修改 / 登记 TODO / 关闭。", ""]
    out.write_text("\n".join(lines), encoding="utf-8")

    led["evolve"].append({"date": day, "findings": findings, "proposals": proposals, "report": rel(str(out))})
    led["updated"] = now_str()
    save_json(LEDGER, led)
    print(f"自学习完成：{len(findings)} 项发现，{len(proposals)} 项提案")
    print(f"  记录：{rel(str(out))}")
    for f in findings[:8]:
        print(f"  - [{f['kind']}] {f['detail']}")
    return 0


# ------------------------------------------------------------------ 对账

def cmd_validate(_args) -> int:
    roster = load_roster()
    led = load_ledger()
    errs, warns = [], []
    if not roster:
        errs.append("名册.json 缺失")
    if not led:
        errs.append("交接簿.json 缺失")
    if errs:
        print("【FAIL】\n  " + "\n  ".join(errs))
        return 1
    doc = HANDOFF_DOC.read_text(encoding="utf-8") if HANDOFF_DOC.exists() else ""
    if not doc:
        errs.append("交接_系统概览.md 缺失")
    # 名册成员 vs 交接簿成员
    roster_names = {m["name"] for m in roster.get("members", [])}
    ledger_names = {n for n, m in led["members"].items() if m.get("status") != "retired"}
    if roster_names - ledger_names:
        errs.append(f"名册有、交接簿无：{roster_names - ledger_names}")
    if ledger_names - roster_names:
        warns.append(f"交接簿有、名册无：{ledger_names - roster_names}")
    # 每个成员在交接文档里有小节
    for m in roster.get("members", []):
        sec = m.get("handoff_section", "")
        if sec and sec.lstrip("§# ") not in doc:
            errs.append(f"{m['name']} 交接小节 {sec} 不在交接文档")
    # 产出路径（通配/pending_generation 不查）
    for m in roster.get("members", []):
        for a in m.get("artifacts", []):
            if a.get("pending_generation") or "*" in a["path"]:
                continue
            p = Path(a["path"]) if Path(a["path"]).is_absolute() else ROOT / a["path"]
            if a.get("kind") == "file" and not p.exists():
                warns.append(f"{m['name']} 产出缺失：{a['path']}")
    # approvals：字段完整性（v2.10 §1.7.3）+ approval_required → approval_id 指向
    apps = led.get("approvals", [])
    app_ids = set()
    for a in apps:
        miss = [k for k in ("id", "line", "kind", "title", "card_ts", "outcome", "source") if not a.get(k)]
        if miss:
            warns.append(f"approvals 字段不完整：{a.get('id', '?')} 缺 {miss}")
        if a.get("id"):
            app_ids.add(a["id"])
    for key in ("rulings", "assignments"):
        for it in led.get(key, []):
            if isinstance(it, dict) and it.get("approval_required") and it.get("approval_id") not in app_ids:
                warns.append(f"{key} {it.get('id', '?')} 标 approval_required 但无对应 approvals 行")
    # 未登记交付
    unreg = [h for h in led["handoff"] if not h.get("registered_in_doc") and not h.get("duplicate_of")]
    if unreg:
        warns.append(f"{len(unreg)} 条交付未登记交接文档")
    # 版本漂移：package.json 为真相源（名册 / SKILL 首行 / 交接 §2x 三处核对）
    for kind, detail in version_findings(roster, doc):
        warns.append(f"版本漂移·{kind}：{detail}")
    print("【名册↔交接簿↔交接文档】三向对账")
    for w in warns:
        print(f"  [WARN] {w}")
    for e in errs:
        print(f"  [FAIL] {e}")
    if not errs:
        print("  结果：FAIL 0；" + (f"WARN {len(warns)}" if warns else "无告警"))
    return 0 if not errs else 1


def cmd_errata_add(args) -> int:
    ERRATA.parent.mkdir(parents=True, exist_ok=True)
    existing = ERRATA.read_text(encoding="utf-8") if ERRATA.exists() else "# sec 错题本\n\n"
    ids = re.findall(r"^### (S\d+)", existing, flags=re.M)
    n = max((int(i[1:]) for i in ids), default=0) + 1
    eid = f"S{n:02d}"
    block = (
        f"\n### {eid} · {args.title}\n"
        f"- **症状**：{args.symptom}\n"
        f"- **根因**：{args.cause}\n"
        f"- **规程**：{args.rule}\n"
        f"- 记录：{now_str()}\n"
    )
    ERRATA.write_text(existing.rstrip() + "\n" + block, encoding="utf-8")
    print(f"已追加错题 {eid}：{args.title} → {rel(str(ERRATA))}")
    return 0


def cmd_rotate(args) -> int:
    led = load_ledger()
    cutoff = (date.today() - timedelta(days=args.days)).isoformat()
    moved = {"dispatch": [], "handoff": [], "issues": []}
    for key in list(moved):
        keep = []
        for item in led.get(key, []):
            if item.get("date", TODAY) < cutoff and item.get("status", "done") in ("done", "closed", "resolved"):
                moved[key].append(item)
            else:
                keep.append(item)
        led[key] = keep
    total = sum(len(v) for v in moved.values())
    if total:
        ARCHIVE.mkdir(parents=True, exist_ok=True)
        af = ARCHIVE / f"交接簿_归档_{TODAY}.json"
        save_json(af, {"cutoff": cutoff, **moved})
        print(f"已归档 {total} 条（{cutoff} 之前且已结）→ {rel(str(af))}")
    else:
        print(f"没有可归档的（{cutoff} 之前且已结的条目为 0）")
    led["updated"] = now_str()
    save_json(LEDGER, led)
    return 0


# ------------------------------------------------------------------ CLI

def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="sec.py", description="sec 团队秘书命令行")
    sub = p.add_subparsers(dest="cmd", required=True)

    sub.add_parser("init", help="初始化/同步交接簿（从名册）").set_defaults(func=cmd_init)
    sub.add_parser("status", help="名册/交接簿/待办/冲突/自学习").set_defaults(func=cmd_status)
    sub.add_parser("roster", help="7 人分工表").set_defaults(func=cmd_roster)
    sub.add_parser("matrix", help="路由决策表").set_defaults(func=cmd_matrix)

    m = sub.add_parser("member", help="某成员详情")
    m.add_argument("name")
    m.set_defaults(func=cmd_member)

    s = sub.add_parser("search", help="在交接簿与名册里查")
    s.add_argument("query")
    s.set_defaults(func=cmd_search)

    d = sub.add_parser("dispatch", help="派单")
    d.add_argument("--to", required=True)
    d.add_argument("--task", required=True)
    d.add_argument("--input", default="")
    d.add_argument("--accept", default="")
    d.add_argument("--due", default="")
    d.set_defaults(func=cmd_dispatch)

    h = sub.add_parser("handoff", help="登记交付")
    h.add_argument("--member", required=True)
    h.add_argument("--what", required=True)
    h.add_argument("--path", default="")
    h.add_argument("--verified", action="store_true")
    h.add_argument("--registered", action="store_true")
    h.add_argument("--note", default="")
    h.add_argument("--dispatch", default="", help="同时结掉这条 open 派单（如 D53）；不给则只在任务号出现在 what/note 时才结单")
    h.set_defaults(func=cmd_handoff)

    iss = sub.add_parser("issue", help="登记冲突/阻塞/待拍板")
    iss.add_argument("--kind", choices=["conflict", "blocker", "decision", "note"], default="note")
    iss.add_argument("--text", required=True)
    iss.add_argument("--blocking", default="")
    iss.set_defaults(func=cmd_issue)

    lr = sub.add_parser("learn", help="跑一轮自学习")
    lr.add_argument("--date", default="")
    lr.set_defaults(func=cmd_learn)

    sub.add_parser("validate", help="三向对账").set_defaults(func=cmd_validate)

    ea = sub.add_parser("errata-add", help="追加错题")
    ea.add_argument("--title", required=True)
    ea.add_argument("--symptom", required=True)
    ea.add_argument("--cause", required=True)
    ea.add_argument("--rule", required=True)
    ea.set_defaults(func=cmd_errata_add)

    ro = sub.add_parser("rotate", help="归档旧条目")
    ro.add_argument("--days", type=int, default=90)
    ro.set_defaults(func=cmd_rotate)
    return p


def main(argv=None) -> int:
    args = build_parser().parse_args(argv)
    try:
        return args.func(args)
    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":
    sys.exit(main())
