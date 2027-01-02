# -*- coding: utf-8 -*-
"""eve.py —— Eve 的催化库运维台（纯标准库，只读引擎产物 + 写自己的 eve_*.json）

Eve = 催化事件评估智能体。这个脚本不重新造引擎，它只做四件事：
  1. status   巡检：哪些文件/进程过期、缺数、假活
  2. news     刷新并筛选新闻（盘前消息 + 快讯），把新消息挂到已有关联事件
  3. premarket 读盘前纪要 → 生成当日「待评估清单」（股票/板块/行业/竞价/昨日涨停/中军）
  4. assoc    任一事件或代码 → 股票 → 板块 → 行业 双向关联
  5. audit    库一致性审计（zt 与成员不符、名称污染、派生文件过期、覆盖缺失）

用法：
    python eve.py status
    python eve.py news --refresh --topic 机器人 --limit 10
    python eve.py premarket --limit 12
    python eve.py assoc 人形机器人
    python eve.py assoc 688322 --json
    python eve.py audit

约定：
  - 引擎产物（催化事件_盘中/事件影响/盘前事件/新闻池…）**只读**，不修改。
  - 本脚本只写 `eve_*.json`（清单/审计/新闻筛选结果），供技能与台账引用。
  - 退出码：0 正常；1 审计发现 FAIL；2 参数/环境问题。
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
import urllib.request
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
try:  # 同目录脚本，直接跑 eve.py 时可用
    import theme_lib  # noqa: E402
except Exception:  # noqa: BLE001
    theme_lib = None
try:
    import news_index  # noqa: E402
except Exception:  # noqa: BLE001
    news_index = None

BASE = r"D:\股票\学习"
SERVICE = "http://127.0.0.1:8898"

FILES = {
    "催化事件_盘中": "催化事件_盘中.json",
    "事件影响": "事件影响.json",
    "事件发酵榜": "事件发酵榜.json",
    "盘前事件": "盘前事件.json",
    "盘前评估": "盘前评估.json",
    "盘前纪要": "盘前纪要.json",
    "盘中环境": "盘中环境.json",
    "新闻池": "新闻池.json",
    "新闻快讯": "新闻快讯.json",
    "催化提醒": "催化提醒.json",
    "催化跟踪": "催化跟踪.json",
    "事件概念归属": "事件概念归属.json",
    "事件中军": "事件中军.json",
    "事件补充": "事件补充.json",
    "主题库缓存": "主题库缓存.json",
    "eve_事件别名": "eve_事件别名.json",
    "事件归类_个股": "事件归类_个股.json",
    "归属审计": "归属审计.json",
}

# 派生文件：需要每天重建，过期就要刷新
DERIVED = ["事件概念归属", "事件中军", "事件发酵榜", "事件影响", "盘前事件",
           "盘前评估", "催化提醒", "事件归类_个股", "归属审计"]
# 非日更文件：status 不按盘面日判过期（2026-12-21）
# 催化跟踪 = 长周期验证节点台账（eve 周维护）；eve_事件别名 = legacy，别名已迁至事件归类_个股 aliases
NOT_DAILY = {"催化跟踪", "eve_事件别名"}


def _utf8() -> None:
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:  # noqa: BLE001
        pass


def norm(s) -> str:
    return str(s or "").replace(" ", "").replace("　", "").strip()


def root(args) -> str:
    return args.root or BASE


def path_of(name: str, base: str) -> str:
    return os.path.join(base, FILES.get(name, name))


def load(name: str, base: str, default=None):
    p = path_of(name, base)
    if not os.path.exists(p):
        return default
    try:
        with open(p, encoding="utf-8-sig") as f:
            return json.load(f)
    except Exception as e:  # noqa: BLE001
        print(f"[警告] {name} 读取失败：{e}")
        return default


def write_out(base: str, name: str, doc: dict) -> str:
    doc = dict(doc)
    doc.setdefault("generated", datetime.now().strftime("%Y-%m-%d %H:%M:%S"))
    doc["by"] = "eve.py"
    p = os.path.join(base, name)
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1)
    os.replace(tmp, p)
    return p


def file_info(p: str) -> dict:
    if not os.path.exists(p):
        return {"exists": False}
    st = os.stat(p)
    return {"exists": True, "mtime": datetime.fromtimestamp(st.st_mtime).strftime("%m-%d %H:%M"),
            "bytes": st.st_size}


def gen_of(name: str, base: str) -> str:
    d = load(name, base, {}) or {}
    for k in ("generated", "updated", "date"):
        v = d.get(k)
        if v:
            return str(v)
    return ""


def day_of(s: str) -> str:
    """任意时间串 → YYYY-MM-DD"""
    s = str(s or "")
    digits = "".join(ch for ch in s[:10] if ch.isdigit())
    for fmt in ("%Y-%m-%d", "%Y%m%d", "%Y-%m-%d %H:%M:%S"):
        try:
            return datetime.strptime(s, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    if len(digits) >= 8:
        return f"{digits[0:4]}-{digits[4:6]}-{digits[6:8]}"
    return ""


def market_day(base: str) -> str:
    d = load("盘中环境", base, {}) or {}
    raw = d.get("date")
    if isinstance(raw, int):
        return f"{raw // 10000:04d}-{raw % 10000 // 100:02d}-{raw % 100:02d}"
    return day_of(str(raw or ""))


def today() -> str:
    return datetime.now().strftime("%Y-%m-%d")


def api(path: str, timeout: float = 8.0):
    try:
        with urllib.request.urlopen(SERVICE + path, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8", "replace"))
    except Exception as e:  # noqa: BLE001
        return {"_error": str(e)}


# ---------------------------------------------------------------- status
def cmd_status(args) -> int:
    base = root(args)
    md = market_day(base)
    td = today()
    print(f"Eve 巡检｜数据目录 {base}")
    print(f"今天 {td}（周{'一二三四五六日'[datetime.now().weekday()]}）｜"
          f"盘面数据日 {md or '未知'}｜{'同日' if md == td else '非同日（数据滞后）'}")

    st = api("/api/status", 3)
    alive = "_error" not in st
    print(f"服务 8898：{'在线' if alive else '离线（' + str(st.get('_error'))[:40] + '）'}")
    if alive:
        print(f"  持仓 {len(st.get('positions') or [])} 条")

    print(f"\n{'文件':<14}{'存在':<5}{'改动':<12}{'生成/日期':<20}{'条数':<6}")
    rows = []
    for name in FILES:
        p = path_of(name, base)
        fi = file_info(p)
        d = load(name, base, {}) or {}
        if isinstance(d, dict):
            n = len(d.get("events") or d.get("items") or d.get("pool_items") or []) or (1 if d else 0)
        elif isinstance(d, list):
            n = len(d)
        else:
            n = 0
        g = gen_of(name, base)
        flag = ""
        if (fi.get("exists") and md and g and day_of(g) and day_of(g) < md
                and name not in NOT_DAILY):
            flag = " ←过期"
        print(f"{name:<14}{'是' if fi.get('exists') else '否':<5}"
              f"{fi.get('mtime', '-'):<12}{g or '-':<20}{n:<6}{flag}")
        rows.append({"file": name, "exists": fi.get("exists"), "generated": g, "rows": n,
                     "stale": bool(flag)})

    pool = load("新闻池", base, {}) or {}
    items = pool.get("pool_items") or []
    newest = max((str(x.get("time") or "") for x in items), default="")
    print(f"\n新闻池：{len(items)} 条｜最新 {newest or '-'}｜池更新 {pool.get('updated') or '-'}")

    lib = theme_lib.load(os.path.join(base, "题材库.json")) if theme_lib else None
    if lib:
        d_left, gen = theme_lib.stale_days(lib)
        state = "有效" if d_left >= 0 else f"过期 {-d_left} 天"
        print(f"题材库：{lib['stats']['boards']} 板块 / {lib['stats']['codes']} 只 / "
              f"{lib['stats']['rows']} 条归属｜导出 {gen[:10]}｜{state}（剩 {d_left} 天）")
    else:
        print("题材库：缺失（跑 theme_lib.py build 建库）")

    ev = load("催化事件_盘中", base, {}) or {}
    events = ev.get("events") or []
    print(f"事件库：{len(events)} 条事件｜成员合计 {sum(len(e.get('stocks') or []) for e in events)} 只｜"
          f"涨停合计 {sum(int(e.get('zt') or 0) for e in events)}")
    stale = [r["file"] for r in rows if r["stale"]]
    if stale:
        print(f"\n需刷新（生成日早于盘面日）：{', '.join(stale)}")
    write_out(base, "eve_巡检.json", {"market_day": md, "today": td, "service_alive": alive,
                                      "files": rows, "events": len(events),
                                      "news": {"count": len(items), "newest": newest}})
    print("\n→ 写 eve_巡检.json")
    return 0


# ---------------------------------------------------------------- news
def refresh_news(base: str) -> bool:
    r = api("/api/news/refresh", 25)
    if "_error" not in r:
        print(f"[refresh] 服务刷新成功：新增 {r.get('new_count')} 条，池 {r.get('pool')} 条")
        return True
    print(f"[refresh] 服务不可用（{str(r.get('_error'))[:40]}），改为直接跑 新闻轮询.py")
    script = os.path.join(base, "新闻轮询.py")
    if not os.path.exists(script):
        return False
    try:
        p = subprocess.run([sys.executable, script], cwd=base, capture_output=True,
                           text=True, encoding="utf-8", errors="replace", timeout=120)
        print((p.stdout or "").strip()[:600] or "[refresh] 无输出")
        return p.returncode == 0
    except Exception as e:  # noqa: BLE001
        print(f"[refresh] 失败：{e}")
        return False


def event_index(base: str) -> list[dict]:
    """所有可挂靠的"事件名 → 关键词"索引"""
    idx = []
    ev = load("催化事件_盘中", base, {}) or {}
    for e in ev.get("events") or []:
        kws = [e.get("title")] + list(e.get("alias_from") or [])
        idx.append({"event": e.get("title"), "kind": "盘中事件", "kw": [norm(k) for k in kws if k],
                    "codes": {str(s.get("code")) for s in (e.get("stocks") or [])}})
    pm = load("盘前事件", base, {}) or {}
    for e in pm.get("events") or []:
        idx.append({"event": e.get("title"), "kind": "盘前题材", "kw": [norm(e.get("title"))],
                    "codes": {str(c) for c in (e.get("codes") or [])}})
    cg = load("事件概念归属", base, {}) or {}
    for t in (cg.get("events") or {}):
        idx.append({"event": t, "kind": "概念归属", "kw": [norm(t)], "codes": set()})
    return [x for x in idx if x["event"]]


def attach_event(item: dict, idx: list[dict], base: str) -> list[str]:
    """挂靠规则：长词（≥4 字）允许正文命中；短词（2–3 字，如「消费」）只认概念标签精确命中。

    实测教训：正文里出现「消费者」「消费电子」会把无关新闻挂到「消费」，短词必须收紧。
    """
    text = f"{item.get('title') or ''}{item.get('body') or ''}"
    concepts = {norm(c) for c in (item.get("concepts") or [])}
    hits = []
    for row in idx:
        ok = False
        for k in row["kw"]:
            if not k:
                continue
            if len(k) >= 4 and k in text:
                ok = True
                break
            if k in concepts:
                ok = True
                break
        if ok:
            hits.append(row["event"])
    return hits[:3]


def cmd_news(args) -> int:
    base = root(args)
    if args.refresh:
        now = datetime.now()
        after_close = (now.hour * 60 + now.minute) > 15 * 60 + 30
        if after_close and not args.force:
            print("[跳过刷新] 盘后不必由 Eve 采集新闻：盘前由 盘前纪要.py（09:00–09:15）、"
                  "盘中由 新闻轮询.py（每 3 分钟）负责。确需刷新加 --force。")
        else:
            refresh_news(base)
    pool = load("新闻池", base, {}) or {}
    items = list(pool.get("pool_items") or [])
    if not items:
        print("[错误] 新闻池为空，先 --refresh")
        return 2
    topic = norm(args.topic)
    if topic:
        kws = [k for k in topic.replace("，", ",").split(",") if k]
        items = [x for x in items
                 if any(k in str(x.get("title") or "") + str(x.get("body") or "")
                        or k in [norm(c) for c in (x.get("concepts") or [])] for k in kws)]
    items.sort(key=lambda x: str(x.get("time") or ""), reverse=True)
    items = items[: args.limit]
    idx = event_index(base)
    print(f"新闻筛选：池 {pool.get('updated')}｜命中 {len(items)} 条"
          f"{'｜主题 ' + topic if topic else ''}\n")
    out = []
    for x in items:
        hits = attach_event(x, idx, base)
        concepts = "/".join((x.get("concepts") or [])[:3])
        print(f"{x.get('time')} [{x.get('src')}] {str(x.get('title'))[:58]}")
        if concepts or hits:
            print(f"    概念 {concepts or '-'}｜可挂靠 {', '.join(hits) if hits else '（无，需新建事件）'}")
        out.append({"time": x.get("time"), "src": x.get("src"), "title": x.get("title"),
                    "concepts": x.get("concepts") or [], "attach": hits,
                    "scope": x.get("scope")})
    write_out(base, "eve_新闻筛选.json", {"topic": topic or "", "count": len(out), "items": out})
    print(f"\n→ 写 eve_新闻筛选.json（{len(out)} 条）")
    return 0


# ---------------------------------------------------------------- premarket
def blocks_of(title: str, base: str, codes=None) -> list[dict]:
    """板块归属：①同名概念归属 ②同名盘中事件 ③按成员代码命中 ≥50% 的概念归属（兜底）"""
    cg = load("事件概念归属", base, {}) or {}
    for t, v in (cg.get("events") or {}).items():
        if norm(t) == norm(title):
            return [{"name": b.get("name"), "n": b.get("n"), "src": "概念归属"}
                    for b in (v.get("blocks") or [])][:4]
    ev = load("催化事件_盘中", base, {}) or {}
    for e in ev.get("events") or []:
        if norm(e.get("title")) == norm(title):
            return [{"name": b.get("name"), "n": b.get("n"), "spec": b.get("spec"), "src": "盘中事件"}
                    for b in (e.get("blocks") or [])][:4]
    if codes:
        cs = {str(c) for c in codes}
        best, cov = None, 0.0
        for t, v in (cg.get("events") or {}).items():
            mem = {str(x) for x in (v.get("members") or [])}
            if not cs or not mem:
                continue
            r = len(cs & mem) / len(cs)
            if r > cov:
                best, cov = (t, v), r
        if best and cov >= 0.5:
            t, v = best
            return [{"name": b.get("name"), "n": b.get("n"), "src": f"概念归属·{t}({cov:.0%})"}
                    for b in (v.get("blocks") or [])][:4]
    return []


def find_event_like(items: list, title: str, key="title"):
    """先精确、再互相包含，避免盘前事件名与盘中事件名不完全一致时全变 '?'"""
    n = norm(title)
    for it in items:
        if norm(it.get(key)) == n:
            return it
    for it in items:
        a, b = norm(it.get(key)), n
        if a and b and (a in b or b in a):
            return it
    return None


def industries_of(title: str, base: str) -> list[dict]:
    im = load("事件影响", base, {}) or {}
    out = []
    for ind in im.get("industries") or []:
        for e in ind.get("events") or []:
            if norm(e.get("title")) == norm(title):
                out.append({"name": ind.get("name"), "n": e.get("n")})
    return sorted(out, key=lambda x: -(x.get("n") or 0))[:3]


def cmd_premarket(args) -> int:
    base = root(args)
    md = market_day(base)
    pm = load("盘前事件", base, {}) or {}
    events = pm.get("events") or []
    if not events:
        print("[错误] 盘前事件.json 为空：先跑 `python 盘前纪要.py` 生成纪要")
        return 2
    d = str(pm.get("date") or "")
    if md and d and d != md:
        print(f"[警告] 盘前事件日期 {d} 与盘面数据日 {md} 不一致，可能尚未刷新")

    au = load("盘前评估", base, {}) or {}
    au_items = au.get("items") or []
    ev = load("催化事件_盘中", base, {}) or {}
    zt_by_title = {norm(e.get("title")): int(e.get("zt") or 0) for e in (ev.get("events") or [])}
    cores = load("事件中军", base, {}) or {}
    core_by = {norm(e.get("title")): e for e in (cores.get("events") or [])}

    rows = []
    for e in events:
        title = e.get("title")
        codes = [str(c) for c in (e.get("codes") or [])]
        a = find_event_like(au_items, title)
        if not a and codes:
            best, hit = None, 0
            for x in au_items:
                h = len({str(c) for c in (x.get("codes") or [])} & set(codes))
                if h > hit:
                    best, hit = x, h
            a = best if hit >= 1 else None
        core_items = cores.get("events") or []
        core = find_event_like(core_items, title)
        top_core = (core.get("cores") or [{}])[0].get("name") if core else None
        ev_items = ev.get("events") or []
        ev_match = find_event_like(ev_items, title)
        zt = int(ev_match.get("zt") or 0) if ev_match else None
        rows.append({
            "event": title, "section": e.get("section"), "codes": codes, "n": len(codes),
            "logic": e.get("logic"), "tag": e.get("tag"),
            "auction": {k: (a or {}).get(k) for k in ("mean_pct", "up_ratio", "zt_gap", "verdict")} if a else None,
            "zt_prev": zt, "core": top_core,
            "blocks": blocks_of(title, base, codes), "industries": industries_of(title, base),
        })

    def score(r):
        s = 0.0
        a = r.get("auction") or {}
        if a.get("mean_pct") is not None:
            s += float(a["mean_pct"]) + (float(a.get("up_ratio") or 0)) * 3
        if r.get("zt_prev"):
            s += min(int(r["zt_prev"]), 10) * 0.6
        if r.get("core"):
            s += 1.0
        return s

    rows.sort(key=score, reverse=True)
    rows = rows[: args.limit]
    print(f"盘前待评估清单｜纪要 {d}｜{len(events)} 条→取前 {len(rows)} 条\n")
    for i, r in enumerate(rows, 1):
        a = r["auction"] or {}
        blk = "、".join(f"{b['name']}({b.get('n') or b.get('spec') or '-'})" for b in r["blocks"][:3]) or "—"
        ind = "、".join(f"{x['name']}({x['n']})" for x in r["industries"]) or "—"
        print(f"{i:>2}. {r['event']}｜{r['n']} 只｜昨日涨停 {r['zt_prev'] if r['zt_prev'] is not None else '?'}"
              f"｜竞价 {a.get('mean_pct') if a.get('mean_pct') is not None else '?'}%"
              f"（{a.get('verdict') or '未评估'}）｜中军 {r['core'] or '?'}")
        print(f"    板块 {blk}｜行业 {ind}")
        print(f"    逻辑 {str(r.get('logic') or r.get('tag') or '')[:60]}")
    write_out(base, "eve_盘前清单.json", {"date": d, "market_day": md, "items": rows})
    print("\n→ 写 eve_盘前清单.json。下一步：挑 1–3 条跑 `pull_fields.py -e <事件名>` 再出判定。")
    return 0


# ---------------------------------------------------------------- assoc
def cmd_assoc(args) -> int:
    base = root(args)
    t = str(args.target or "").strip()
    is_code = t.isdigit() and len(t) == 6
    ev = load("催化事件_盘中", base, {}) or {}
    events = ev.get("events") or []
    cg = load("事件概念归属", base, {}) or {}
    cores = load("事件中军", base, {}) or {}
    im = load("事件影响", base, {}) or {}
    pm = load("盘前事件", base, {}) or {}

    out: dict = {"target": t, "market_day": market_day(base)}

    if is_code:
        hits = []
        for e in events:
            for s in e.get("stocks") or []:
                if str(s.get("code")) == t:
                    hits.append({"event": e.get("title"), "name": s.get("name"),
                                 "zt": s.get("zt"), "streak": s.get("streak"),
                                 "amt": s.get("amt"), "blocks": [b.get("name") for b in (e.get("blocks") or [])][:3]})
        concepts = [k for k, v in (cg.get("events") or {}).items() if t in (v.get("members") or [])]
        core_hits = [{"event": e.get("title"), "stage": c.get("stage")}
                     for e in (cores.get("events") or []) for c in (e.get("cores") or [])
                     if str(c.get("code")) == t]
        pm_hits = [e.get("title") for e in (pm.get("events") or []) if t in [str(c) for c in (e.get("codes") or [])]]
        inds = []
        for e in events:
            if any(str(s.get("code")) == t for s in (e.get("stocks") or [])):
                inds += industries_of(e.get("title"), base)
        lib = theme_lib.load(os.path.join(base, "题材库.json")) if theme_lib else None
        tbs = (lib["by_code"].get(t) or [])[:5] if lib else []
        out.update({"kind": "code", "events": hits, "concepts": concepts,
                    "core_in": core_hits, "premarket": pm_hits,
                    "industries": sorted({x["name"] for x in inds}),
                    "theme_boards": tbs})
        if args.json:
            print(json.dumps(out, ensure_ascii=False, indent=1))
            return 0
        print(f"{t} 关联")
        print(f"  所属事件：{', '.join(h['event'] for h in hits) or '（未归入当日事件）'}")
        for h in hits:
            amt = f"｜成交 {h['amt']:.2f} 亿" if (h.get('amt') or 0) >= 0.01 else ""
            print(f"    - {h['event']}｜{h['name']}｜涨停 {int(bool(h['zt']))}｜{h['streak']} 板{amt}")
        print(f"  概念归属：{', '.join(concepts) or '—'}")
        print(f"  中军身份：{', '.join(c['event'] for c in core_hits) or '—'}")
        print(f"  盘前题材：{', '.join(pm_hits) or '—'}")
        print(f"  行业：{', '.join(out['industries']) or '—'}")
        if tbs:
            print("  题材库归属：")
            for r in tbs:
                print(f"    {r['board']}｜人气 {r['pop']}｜{r['cat1'] or '-'}")
                if r.get("logic"):
                    print(f"       {r['logic'][:70]}")
        if news_index is not None:
            try:
                idx = news_index.ensure()
                cnt = len(idx["by_code"].get(t, []))
                latest = news_index.query(idx, code=t, limit=2)
                line = f"  近期新闻 {cnt} 条"
                if latest:
                    line += "：" + "；".join(str(r.get("title"))[:26] for r in latest)
                print(line)
            except Exception:  # noqa: BLE001
                pass
        return 0

    # 事件名：先查人工别名表（跟踪事件≠引擎事件命名），再同名/包含/催化文本
    amap = ((load("eve_事件别名", base, {}) or {}).get("map") or {})
    alts = amap.get(t) or amap.get(norm(t)) or []
    if isinstance(alts, str):
        alts = [alts]
    # 2026-12-21：事件归类库的事件别名（alias→事件名）并入候选；eve_事件别名 退为 legacy fallback
    cls_alias = []
    for _evn, _meta in ((load("事件归类_个股", base, {}) or {}).get("events") or {}).items():
        if norm(t) == norm(_evn) or any(norm(t) == norm(a) for a in (_meta.get("aliases") or [])):
            cls_alias.append(_evn)
    cands = [t] + cls_alias + [a for a in alts if a]
    cands = list(dict.fromkeys(c for c in cands if c))
    ev_hit, alias_used = None, None
    for c in cands:
        h = find_event_like(events, c)
        if h:
            ev_hit, alias_used = h, (c if c != t else None)
            break
    if not ev_hit:
        for c in cands:
            h = next((e for e in events if norm(c) and norm(c) in norm(e.get("catalyst"))), None)
            if h:
                ev_hit, alias_used = h, (c if c != t else None)
                break
    # 2026-12-21：事件不必是当日——盘中 → 盘后 → 中军 → 事件归类库（跨日）逐级查
    title = ev_hit.get("title") if ev_hit else t
    members = []
    core_ev = None
    post_hit = None
    lib_hit = None
    source, source_date = ("盘中", ev.get("generated")) if ev_hit else ("未命中", None)
    if not ev_hit:
        post_ev = load("催化事件", base, {}) or {}
        for c in cands:
            post_hit = find_event_like(post_ev.get("events") or [], c)
            if not post_hit:
                post_hit = next((e for e in (post_ev.get("events") or [])
                                 if norm(c) and norm(c) in norm(e.get("catalyst"))), None)
            if post_hit:
                alias_used = c if c != t else None
                break
        if post_hit:
            title = post_hit.get("title") or title
            source, source_date = "盘后", post_ev.get("generated")
        else:
            # 跟踪类事件（催化跟踪.json）常不在当日盘中库：回退到「事件中军」的产业链候选
            for c in cands:
                core_ev = find_event_like(cores.get("events") or [], c)
                if core_ev:
                    title = core_ev.get("title") or title
                    source, source_date = "中军", cores.get("generated")
                    for x in core_ev.get("cores") or []:
                        members.append({"code": str(x.get("code")), "name": x.get("name"),
                                        "zt": None, "streak": None, "amt": x.get("amt")})
                    break
            if not core_ev:
                # 跨日：事件归类_个股.json 的事件库（key/别名 精确优先，再互含）
                lib_all = load("事件归类_个股", base, {}) or {}
                lib_events = lib_all.get("events") or {}
                lib_key = None
                for pass_no in (0, 1, 2):
                    for c in cands:
                        nc = norm(c)
                        if not nc:
                            continue
                        for k, meta in lib_events.items():
                            nk = norm(k)
                            if pass_no == 0 and nc == nk:
                                lib_key, lib_hit = k, meta
                            elif pass_no == 1 and any(nc == norm(a) for a in (meta.get("aliases") or [])):
                                lib_key, lib_hit = k, meta
                            elif pass_no == 2 and nk and (nc in nk or nk in nc):
                                lib_key, lib_hit = k, meta
                            if lib_hit:
                                break
                        if lib_hit:
                            alias_used = c if (c != t and norm(c) != norm(lib_key)) else None
                            if c != t and norm(c) == norm(lib_key):
                                alias_used = c  # 人工别名命中到库内事件名（如 半导体设备）
                            break
                    if lib_hit:
                        break
                if lib_hit and (lib_hit.get("members") or []):
                    title = lib_key
                    source, source_date = "事件归类库", (lib_hit.get("updated") or lib_all.get("generated"))
                    lstk = lib_all.get("stocks") or {}
                    for code in lib_hit.get("members") or []:
                        row = lstk.get(str(code)) or {}
                        members.append({"code": str(code), "name": row.get("name") or str(code),
                                        "zt": None, "streak": None, "amt": None})
                else:
                    lib_hit = None
    hit = ev_hit or post_hit
    if hit:
        for s in hit.get("stocks") or []:
            members.append({"code": str(s.get("code")), "name": s.get("name"),
                            "zt": s.get("zt"), "streak": s.get("streak"), "amt": s.get("amt")})
        members.sort(key=lambda x: (-int(bool(x["zt"])), -(x.get("amount") or x.get("amt") or 0)))
    blk = blocks_of(title, base)
    inds = industries_of(title, base)
    core = next((e for e in (cores.get("events") or []) if norm(e.get("title")) == norm(title)), None)
    fb = load("事件发酵榜", base, {}) or {}
    f_item = next((x for x in (fb.get("items") or []) if norm(x.get("title")) == norm(title)), None)
    evi = next((x for x in (im.get("events") or []) if norm(x.get("title")) == norm(title)), None)
    out.update({"kind": "event", "title": title, "matched": bool(ev_hit),
                "matched_daily": bool(ev_hit), "source": source, "source_date": source_date,
                "fallback": ("事件中军" if core_ev else ("事件归类库" if source == "事件归类库" else None)),
                "alias": alias_used,
                "members": members[: args.limit], "member_total": len(members),
                "blocks": blk, "industries": inds,
                "core": (core.get("cores") or [])[:3] if core else [],
                "engine": {"stage": (evi or {}).get("stage"),
                           "breadth": (evi or {}).get("breadth"),
                           "eval_verdict": (f_item or {}).get("eval_verdict"),
                           "signals": (f_item or {}).get("signals")}})
    if args.json:
        print(json.dumps(out, ensure_ascii=False, indent=1))
        return 0
    if ev_hit:
        head = "匹配成功"
    elif source == "盘后":
        head = f"匹配成功（来源：盘后库｜生成 {source_date or '—'}）"
    elif source == "中军":
        head = "匹配成功（来源：事件中军）"
    elif source == "事件归类库":
        head = f"匹配成功（来源：事件归类库｜非当日｜更新 {source_date or '—'}）"
    else:
        head = "未在事件库中命中（已查 盘中/盘后/中军/事件归类库）"
    print(f"事件 {title}（{head}）")
    if source == "事件归类库":
        st, sf = lib_hit.get("status") or "", lib_hit.get("stale_from") or ""
        if st != "active" or sf:
            print(f"  库内状态：status={st or '—'}｜stale_from={sf or '—'}")
        print(f"  成员 {len(members)} 只（库内成员：当日涨停/板数不适用）")
        for m in members[: args.limit]:
            print(f"    {m['code']} {m['name']}")
    else:
        print(f"  成员 {len(members)} 只，涨停 {sum(1 for m in members if m['zt'])} 只")
        for m in members[: args.limit]:
            amt = f"｜{m['amt']:.2f} 亿" if (m.get("amt") or 0) >= 0.01 else ""
            print(f"    {m['code']} {m['name']:<6} 涨停 {int(bool(m['zt']))}｜{m['streak']} 板{amt}")
    print(f"  板块：{'、'.join(f'{b['name']}({b.get('n') or b.get('spec')})' for b in blk) or '—'}")
    print(f"  行业：{'、'.join(f'{x['name']}({x['n']})' for x in inds) or '—'}")
    if core:
        print(f"  中军：{'、'.join(f'{c.get('name')}({c.get('stage')})' for c in (core.get('cores') or [])[:3]) or '—'}")
    lib = theme_lib.load(os.path.join(base, "题材库.json")) if theme_lib else None
    tmatch = theme_lib.match_boards(lib, title, 3) if lib else []
    if tmatch:
        out["theme_boards"] = [{"board": h["name"], "matched_by": h["matched_by"],
                                "zt": h["zt"], "members": [m["name"] for m in h["members"][:5]]}
                               for h in tmatch]
        print("  题材库相近板块：" + "、".join(
            "{}（{}，{}）".format(h["name"], h["matched_by"], str(h["zt"]) + " 涨停") for h in tmatch))
    e = out["engine"]
    print(f"  引擎：阶段 {e.get('stage') or '—'}｜广度 {e.get('breadth') or '—'}｜"
          f"评估 {e.get('eval_verdict') or '—'}")
    return 0


# ---------------------------------------------------------------- find
def cmd_find(args) -> int:
    """按实体查新闻：代码 / 板块 / 行业 / 关键词，走 新闻索引.json（落后于新闻池时自动重建）"""
    if news_index is None:
        print("[错误] 找不到 news_index.py")
        return 2
    doc = news_index.ensure()
    if not doc:
        print("[错误] 新闻池为空，无法建索引")
        return 2
    hits = news_index.query(doc, args.code, args.board, args.industry, args.kw,
                            args.days, args.limit)
    cond = " ".join(x for x in (
        f"code={args.code}" if args.code else "",
        f"board={args.board}" if args.board else "",
        f"industry={args.industry}" if args.industry else "",
        f"kw={args.kw}" if args.kw else "") if x)
    if not cond:
        print("用法：eve.py find --code 688322 | --board 人形机器人 | --industry 半导体 | --kw 算力")
        print(f"索引：{doc['stats']['items']} 条新闻｜代码 {doc['stats']['codes']}｜"
              f"板块 {doc['stats']['boards']}｜关键词 {doc['stats']['kws']}")
        return 0
    print(f"[{cond}] 命中 {len(hits)} 条（索引 {doc['generated']}）")
    for r in hits:
        tag = "/".join((r.get("names") or [])[:2] + (r.get("boards") or [])[:2])
        print(f"  {r.get('time')} [{r.get('src')}] {str(r.get('title'))[:62]}")
        if tag:
            print(f"     {tag}")
    return 0


# ---------------------------------------------------------------- audit
def freshness_level(now: datetime, newest: str, md: str | None = None):
    """新闻池新鲜度判定（口径 2026-12-12 / 2026-12-26 / 2027-01-02 人类批卡 c8026703）。

    盘中（当日 < 15:10）：最新消息超过 40 分钟未更新 → WARN（查 新闻轮询.py 与网络）。
    盘后（当日 ≥ 15:10）：当日 15:00 前有更新即 OK（采集窗口 08:00–15:00，盘后停采属正常），
    只有「最新消息不是当日、或当日 15:00 后仍停在 15:00 之前」才 WARN。
    返回 (level, detail)。
    """
    if not newest:
        return "WARN", "无新闻池数据"
    try:
        ts = datetime.strptime(newest, "%Y-%m-%d %H:%M:%S")
    except ValueError:
        return "WARN", f"最新时间不可解析：{newest}"
    age_min = (now - ts).total_seconds() / 60
    day = md or now.strftime("%Y-%m-%d")
    after_close = (now.hour * 60 + now.minute) >= 15 * 60 + 10
    same_day = ts.strftime("%Y-%m-%d") == day
    if after_close:
        if same_day and (ts.hour * 60 + ts.minute) <= 15 * 60:
            return "OK", f"{newest}（{age_min:.0f} 分钟前，盘后停采属正常）"
        return "WARN", f"{newest}（{age_min:.0f} 分钟前，当日 15:00 前无更新）"
    return ("OK" if age_min <= 40 else "WARN"), f"{newest}（{age_min:.0f} 分钟前）"


def cmd_audit(args) -> int:
    base = root(args)
    md = market_day(base)
    checks: list[dict] = []

    def add(level: str, name: str, detail: str) -> None:
        checks.append({"level": level, "check": name, "detail": detail})

    for name in FILES:
        p = path_of(name, base)
        add("OK" if os.path.exists(p) else "FAIL", f"文件存在·{name}",
            file_info(p).get("mtime", "缺失"))

    ev = load("催化事件_盘中", base, {}) or {}
    events = ev.get("events") or []
    add("OK" if events else "FAIL", "事件库非空", f"{len(events)} 条事件")
    if md and gen_of("催化事件_盘中", base):
        g = day_of(gen_of("催化事件_盘中", base))
        add("OK" if g == md else "WARN", "事件库生成日=盘面日", f"{g} vs {md}")

    titles = [norm(e.get("title")) for e in events]
    dup = sorted({t for t in titles if titles.count(t) > 1})
    add("WARN" if dup else "OK", "事件名不重复", "重复：" + "、".join(dup) if dup else "无重复")

    bad_zt, bad_n, dirty = [], [], []
    for e in events:
        st = e.get("stocks") or []
        zt_true = sum(1 for s in st if s.get("zt"))
        if int(e.get("zt") or 0) != zt_true:
            bad_zt.append(f"{e.get('title')}:{e.get('zt')}≠{zt_true}")
        if int(e.get("n") or 0) != len(st):
            bad_n.append(f"{e.get('title')}:{e.get('n')}≠{len(st)}")
        for s in st:
            nm = str(s.get("name") or "")
            if len(nm) > 8 or "+" in nm or "概念" in nm:
                dirty.append(f"{s.get('code')}:{nm}")
    add("FAIL" if bad_zt else "OK", "事件涨停数=成员涨停数", "；".join(bad_zt[:4]) or "一致")
    add("WARN" if bad_n else "OK", "事件成员数=n", "；".join(bad_n[:4]) or "一致")
    add("WARN" if dirty else "OK", "股票名未污染", "；".join(dirty[:5]) or "未见污染")

    im = load("事件影响", base, {}) or {}
    im_titles = {norm(e.get("title")) for e in (im.get("events") or [])}
    uncovered = [e.get("title") for e in events if norm(e.get("title")) not in im_titles]
    add("WARN" if uncovered else "OK", "事件影响覆盖",
        f"未覆盖 {len(uncovered)}/{len(events)}：" + "、".join(uncovered[:5]) if uncovered else "全覆盖")

    for name in DERIVED:
        g = gen_of(name, base)
        if not g:
            continue
        if md and day_of(g) and day_of(g) < md:
            add("WARN", f"派生文件过期·{name}", f"{day_of(g)} < {md}，建议重跑对应脚本")

    pm = load("盘前事件", base, {}) or {}
    if md:
        add("OK" if str(pm.get("date") or "") == md else "WARN", "盘前事件为当日",
            f"{pm.get('date')} vs {md}")

    pool = load("新闻池", base, {}) or {}
    items = pool.get("pool_items") or []
    newest = max((str(x.get("time") or "") for x in items), default="")
    age_min = 9999.0
    if newest:
        try:
            age_min = (datetime.now() - datetime.strptime(newest, "%Y-%m-%d %H:%M:%S")).total_seconds() / 60
        except ValueError:
            pass
    _flv, _fdet = freshness_level(datetime.now(), newest, md)
    add(_flv, "新闻池新鲜度", f"{len(items)} 条，最新 {_fdet}")
    oldest = min((str(x.get("time") or "") for x in items if x.get("time")), default="")
    if oldest:
        try:
            d_old = (datetime.now() - datetime.strptime(oldest, "%Y-%m-%d %H:%M:%S")).days
        except ValueError:
            d_old = -1
        add("OK" if 0 <= d_old <= 21 else "WARN", "新闻池保留 20 天",
            f"最旧 {oldest[:10]}（{d_old} 天前），共 {len(items)} 条（无条数上限）")

    lib = theme_lib.load(os.path.join(base, "题材库.json")) if theme_lib else None
    if not lib:
        add("WARN", "题材库存在", "缺 题材库.json，assoc 少一路板块归属")
    else:
        d_left, gen = theme_lib.stale_days(lib)
        add("OK" if d_left >= 0 else "WARN", "题材库有效性",
            f"导出 {gen[:10]}，剩 {d_left} 天" + ("，需重导 CSV" if d_left < 0 else ""))

    st = api("/api/status", 3)
    add("OK" if "_error" not in st else "WARN", "服务 8898",
        "在线" if "_error" not in st else str(st.get("_error"))[:40])

    fails = [c for c in checks if c["level"] == "FAIL"]
    warns = [c for c in checks if c["level"] == "WARN"]
    print(f"Eve 审计｜{base}｜盘面日 {md or '未知'}\n")
    for c in checks:
        mark = {"OK": "✓", "WARN": "!", "FAIL": "×"}[c["level"]]
        print(f" {mark} {c['check']:<24}{c['detail']}")
    print(f"\n结论：{len(fails)} 项失败｜{len(warns)} 项提醒｜{len(checks) - len(fails) - len(warns)} 项通过")
    write_out(base, "eve_审计.json", {"market_day": md, "checks": checks,
                                      "fails": len(fails), "warns": len(warns)})
    print("→ 写 eve_审计.json")
    # 按日留痕（2027-01-02 人类批卡 c8026703）：审计只保最新快照，周内重复项靠此件统计
    try:
        hist = os.path.join(base, "eve_审计_历史.jsonl")
        row = {"audited_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
               "market_day": md, "fails": len(fails), "warns": len(warns),
               "pass": len(checks) - len(fails) - len(warns),
               "fail_checks": [c["check"] for c in fails],
               "warn_checks": [c["check"] for c in warns]}
        with open(hist, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")
        print("→ 追写 eve_审计_历史.jsonl")
    except OSError as e:
        print(f"[WARN] 审计历史未写入：{e}")
    return 1 if fails else 0


EVENT_CMDS = ("mapping", "set-event", "set-stock", "set-veto", "build", "check",
              "merge", "unmapped", "report",
              "cluster")      # 2026-12-21 派单 D-C：`eve.py cluster build` 继承重算成员


def main(argv: list[str]) -> int:
    _utf8()
    if argv and argv[0] in EVENT_CMDS:
        import event_map          # 同目录脚本，事件归类唯一事实源
        return event_map.main(argv)
    ap = argparse.ArgumentParser(prog="eve", description="Eve 催化库运维台")
    ap.add_argument("--root", default=None, help=f"数据目录，默认 {BASE}")
    sub = ap.add_subparsers(dest="cmd", required=True)

    sub.add_parser("status", help="巡检文件/进程/新鲜度")

    p = sub.add_parser("news", help="筛选新闻（只读消费；默认不采集）")
    p.add_argument("--refresh", action="store_true",
                   help="强制刷新新闻池（仅盘前/盘中需要；盘后默认跳过，加 --force 才执行）")
    p.add_argument("--force", action="store_true", help="盘后也允许刷新")
    p.add_argument("--topic", default="", help="主题过滤，逗号分隔")
    p.add_argument("--limit", type=int, default=12)

    p = sub.add_parser("premarket", help="盘前纪要→待评估清单（含板块/行业/竞价/中军）")
    p.add_argument("--limit", type=int, default=12)

    p = sub.add_parser("find", help="实体索引查新闻（代码/板块/行业/关键词）")
    p.add_argument("--code", default="")
    p.add_argument("--board", default="")
    p.add_argument("--industry", default="")
    p.add_argument("--kw", default="")
    p.add_argument("--days", type=int, default=0)
    p.add_argument("--limit", type=int, default=10)

    p = sub.add_parser("assoc", help="事件或代码→股票/板块/行业")
    p.add_argument("target")
    p.add_argument("--limit", type=int, default=10)
    p.add_argument("--json", action="store_true")

    sub.add_parser("audit", help="库一致性审计")

    args = ap.parse_args(argv)
    return {"status": cmd_status, "news": cmd_news, "premarket": cmd_premarket,
            "assoc": cmd_assoc, "audit": cmd_audit, "find": cmd_find}[args.cmd](args)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
