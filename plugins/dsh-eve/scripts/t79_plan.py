# -*- coding: utf-8 -*-
"""T79 unmapped 217 名单 → 可执行归因清单（三类：归入事件 / 降 pending / 剔除）。

只读主库 + 板块库 + 个股归属，输出 md 报告；不写主库。
用法: python t79_plan.py [--out D:\\股票\\学习\\异动待归因_名单_20261221.md]
"""
import json
import os
import re
import sys
import datetime

BASE = r"D:\股票\学习"
ART = os.path.join(BASE, "事件归类_个股.json")
QUEUE = os.path.join(BASE, "异动待归因.json")
BAN = os.path.join(BASE, "ind", "数据", "板块库.json")
OWN = os.path.join(BASE, "个股归属", "归属.json")
STRUCT = os.path.join(BASE, "事件概念归属.json")

# 结构性/风格层：不进题材事件，直接剔除（保留 unmapped 记录，不计事件分母）
STYLE_KW = ["ST", "次新", "回购", "减持", "增持", "送转", "解禁", "股权激励",
            "举牌", "破净", "高股息", "壳", "海南自贸", "新零售", "低价", "涨停"]
STYLE_EVENTS = {"并购重组", "次新股"}
# 人工核定：名称/主营与事件催化直接对应（强于板块噪声，eve 本人签字的一类）
MANUAL = {
    "688017": ("绿的谐波", "人形机器人", "谐波减速器核心供应商，机器人关节件"),
    "688795": ("摩尔线程-U", "国产算力自主可控", "国产 GPU/算力芯片主线标的"),
    "300253": ("卫宁健康", "AI医疗", "医疗 IT+AI 医疗信息化主线"),
    "300363": ("博腾股份", "创新药", "CXO 中间体，创新药链条"),
    "300558": ("贝达药业", "创新药", "创新药研发主线"),
    "688212": ("澳华内镜", "AI医疗", "软镜+AI 辅助诊断"),
    "002467": ("二六三", "后量子密码迁移", "集群 C20261217-Q 成员，作废集群成员不发布"),
}


def load(p, default=None):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def norm(s):
    return re.sub(r"[\s\-_/·・（）()]+", "", s or "")


def main(argv=None):
    argv = argv or sys.argv[1:]
    out = os.path.join(BASE, "异动待归因_名单_20261221.md")
    if "--out" in argv:
        out = argv[argv.index("--out") + 1]
    art = load(ART, {})
    events = art.get("events") or {}
    unmapped = art.get("unmapped") or []
    ban = (load(BAN, {}) or {}).get("boards") or {}
    by_code = (load(BAN, {}) or {}).get("by_code") or {}
    own = (load(OWN, {}) or {}).get("stocks") or {}
    struct = (load(STRUCT, {}) or {}).get("events") or {}

    ev_tok = {}
    for name, ev in events.items():
        toks = set()
        for seg in re.split(r"[/、+·\s]+", name):
            if len(seg) >= 2:
                toks.add(norm(seg))
        for a in (ev.get("aliases") or []):
            if len(norm(a)) >= 2:
                toks.add(norm(a))
        st = struct.get(name) or {}
        for b in (st.get("blocks") or []):
            if b.get("name") and len(norm(b["name"])) >= 2:
                toks.add(norm(b["name"]))
        ev_tok[name] = {"toks": toks, "members": {str(c) for c in (st.get("members") or [])},
                        "blocks": {norm(b["name"]) for b in (st.get("blocks") or []) if b.get("name")},
                        "level": ev.get("level"), "kind": ev.get("kind"),
                        "status": ev.get("status", "active"),
                        "n": len(ev.get("members") or [])}

    def code_tokens(code):
        toks = set()
        b = by_code.get(code) or {}
        for key in ("ind1", "ind2", "ind3"):
            bc = (ban.get(str(b.get(key))) or {}) if b.get(key) else {}
            if bc.get("name"):
                toks.add(norm(bc["name"]))
            if bc.get("xcode"):
                toks.add(norm(bc["xcode"]))
        for c in (b.get("concepts") or []):
            toks.add(norm(c))
        for s in (b.get("styles") or []):
            toks.add(norm(s))
        o = own.get(code) or {}
        for c in (o.get("concepts") or []):
            if c.get("name"):
                toks.add(norm(c["name"]))
        toks.discard("")
        return toks

    rows = []
    for u in unmapped:
        code = str(u.get("code"))
        name = u.get("name") or ""
        tier = u.get("attribution_tier") or "unknown"
        proxy = u.get("event_proxy") or ""
        note = (u.get("note") or "")[:40]
        toks = code_tokens(code)
        strong = []
        weak = []
        for ev, meta in ev_tok.items():
            if meta["status"] != "active":
                continue
            if code in meta["members"]:
                strong.append(ev)
                continue
            sb = meta.get("blocks") or set()
            if sb and (sb & toks):
                strong.append(ev)
                continue
            for t in meta["toks"]:
                if t and t in toks:
                    weak.append(ev)
                    break
        strong = sorted(set(strong), key=lambda e: (ev_tok[e]["n"], -len(ev_tok[e]["toks"])))
        weak = [e for e in sorted(set(weak), key=lambda e: (ev_tok[e]["n"], -len(ev_tok[e]["toks"]))) if e not in strong]
        hits = strong or weak
        theme_hits = [e for e in hits if e not in STYLE_EVENTS]
        style_hits = [e for e in hits if e in STYLE_EVENTS]
        proxy_style = any(k in proxy for k in ("风格·", "结构·"))
        nameless = not name or name == code or re.fullmatch(r"\d{6}", name)
        st_shell = bool(re.search(r"(?:\*?ST)", name or ""))
        man = MANUAL.get(code)
        if man and not (st_shell or proxy_style):
            rows.append((code, man[0], proxy or note, "归入事件", man[1], "人工核定：" + man[2]))
        elif st_shell and not strong:
            rows.append((code, name or "-", proxy or note, "剔除", "ST/壳（风格层）",
                         "壳资源不建题材事件；如需跟踪走并购重组风格事件"))
        elif proxy_style and not strong:
            if style_hits:
                rows.append((code, name or "-", proxy or note, "归入事件", style_hits[0], "风格事件，按 ind 板块成分直接并入"))
            else:
                rows.append((code, name or "-", proxy or note, "剔除", "风格/结构层（不建题材事件）",
                             "保留 unmapped 记录作证据留痕，不进事件分母"))
        elif strong and [e for e in strong if e not in STYLE_EVENTS]:
            theme_hits = [e for e in strong if e not in STYLE_EVENTS]
            alt = "｜备选 " + ",".join(theme_hits[1:3]) if len(theme_hits) > 1 else ""
            rows.append((code, name or "-", proxy or note, "归入事件", theme_hits[0],
                         f"强命中(事件概念归属){alt}" if alt else "强命中(事件概念归属)"))
        elif strong and style_hits:
            rows.append((code, name or "-", proxy or note, "归入事件", style_hits[0], "风格事件命中"))
        elif weak:
            rows.append((code, name or "-", proxy or note, "降 pending", weak[0],
                         "@rev 验当日异动原因后并入（弱命中：仅概念板名相等，含噪声概念）"
                         + ("｜备选 " + ",".join(weak[1:3]) if len(weak) > 1 else "")))
        elif nameless:
            rows.append((code, name or "-", proxy or note, "降 pending", "无名称+无板块归属",
                         "@tdx 补 920 名称与板块库成分，补齐后重跑 build"))
        else:
            rows.append((code, name or "-", proxy or note, "降 pending", "无事件源",
                         "@rev 调查当日异动原因（地震前兆），有源再并事件"))

    n_in = sum(1 for r in rows if r[3] == "归入事件")
    n_pd = sum(1 for r in rows if r[3] == "降 pending")
    n_rm = sum(1 for r in rows if r[3] == "剔除")
    n_pd_tgt = sum(1 for r in rows if r[3] == "降 pending" and r[4] not in ("无事件源", "无名称+无板块归属"))
    n_pd_rev = sum(1 for r in rows if r[3] == "降 pending" and r[4] == "无事件源")
    n_pd_tdx = sum(1 for r in rows if r[3] == "降 pending" and r[4] == "无名称+无板块归属")
    q = (load(QUEUE, {}) or {}).get("items") or []
    qmap = {str(i.get("code")): i for i in q}
    lines = []
    lines.append("# 异动待归因名单 · 217 只（T79 / D202612191749）\n")
    lines.append(f"- 生成：{datetime.datetime.now():%Y-%m-%d %H:%M:%S}（`scripts/t79_plan.py`，只读主库）")
    lines.append(f"- 数据源：`事件归类_个股.json` unmapped {len(unmapped)} / `异动待归因.json` items {len(q)}"
                 f" / `ind/数据/板块库.json` by_code {len(by_code)} / `个股归属/归属.json` {len(own)}")
    lines.append(f"- 合计：归入事件 **{n_in}** ｜ 降 pending **{n_pd}** ｜ 剔除 **{n_rm}**")
    lines.append(f"- 降 pending 细分：已有弱命中目标 {n_pd_tgt}（rev 只需核证 1 条当日异动原因即并入）"
                 f"｜无事件源待查 {n_pd_rev}｜920 无名待补 {n_pd_tdx}")
    lines.append("- 口径：命中=事件名/aliases ∪ 事件概念归属 blocks ∩（个股 ind1-3/概念/风格板块名 ∪ 归属概念）；"
                 "风格类（ST/次新/回购/减持…）不进题材事件，按风格事件或剔除处理。\n")
    for kind in ("归入事件", "降 pending", "剔除"):
        sub = [r for r in rows if r[3] == kind]
        lines.append(f"## {kind}（{len(sub)}）\n")
        lines.append("| 代码 | 名称 | 现 proxy/备注 | 建议目标 | 依据/next |")
        lines.append("| --- | --- | --- | --- | --- |")
        for code, name, proxy, _, tgt, why in sub:
            inq = "·Q" if code in qmap else ""
            lines.append(f"| {code} | {name} | {proxy}{inq} | {tgt} | {why} |")
        lines.append("")
    # 归入事件的分组统计
    lines.append("## 归入事件分组统计\n")
    lines.append("| 事件 | 只数 | 层级 |")
    lines.append("| --- | --- | --- |")
    cnt = {}
    for r in rows:
        if r[3] == "归入事件":
            cnt[r[4]] = cnt.get(r[4], 0) + 1
    for ev, c in sorted(cnt.items(), key=lambda x: -x[1]):
        lines.append(f"| {ev} | {c} | {ev_tok.get(ev, {}).get('level', '-')} |")
    lines.append("")
    with open(out, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    print(f"[OK] {out}")
    print(f"[SUM] 归入事件 {n_in} / 降 pending {n_pd} / 剔除 {n_rm} / 总 {len(rows)}")
    for ev, c in sorted(cnt.items(), key=lambda x: -x[1])[:12]:
        print(f"   → {ev}: {c}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
