# -*- coding: utf-8 -*-
"""I04① 存量回填：把 事件归类_个股.json 里 ref 为空的 evidence 补上可解析 ref。

背景（T88）：evidence 只存文本，源文件（催化事件_盘中.json / 催化事件.json /
归属审计.json）天天被复写 → ref 指向不存在的锚点即不可回溯。ev_ref() 已修
「事件催化」分支（catalyst 只在盘中件里），本脚本负责把存量 61 条补上。

匹配策略（按 src 分派，全部只做「原文命中」，不做语义猜测）：
  事件催化     text 是 catalyst 原文 → 在 催化事件_盘中.json / 催化事件.json 的
              events[].catalyst 里找前缀命中 → ref = <file>#events[title=E].catalyst
  当日异动原因 text 是异动原因 title → 在 催化事件_盘中.json 的 events[].stocks[] 里
              找 title 命中 → ref = <file>#events[title=E].stocks[code=C].title
  异动原因     text 在 归属审计.json items[code].yd_titles 里命中 → ref = …yd_titles[date=D]
  以上都未命中 → 退 新闻池.json 同标题条目（有 url 时）ref_kind=external_news
  仍然未命中 → ref=None, ref_kind=unresolved（并记录原因）

用法：
  python i04_ref_fix.py            # 只读，打印改前/改后比例
  python i04_ref_fix.py --apply    # 就地写回（先备份 .bak_before_i04fix_<YYYYMMDD>）
"""
import argparse
import json
import os
import re
import shutil
import sys
import datetime

BASE = r"D:\股票\学习"
S = os.path.dirname(os.path.abspath(__file__))
if S not in sys.path:
    sys.path.insert(0, S)

ART = os.path.join(BASE, "事件归类_个股.json")
INTRA = os.path.join(BASE, "催化事件_盘中.json")
AFTER = os.path.join(BASE, "催化事件.json")
AUDIT = os.path.join(BASE, "归属审计_归类.json")
POOL = os.path.join(BASE, "新闻池.json")


def load(p, d=None):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return d


def norm(s):
    return re.sub(r"[\s\u3000“”\"'’‘()（）\[\]【】，,。：:；;！!？?、…—-]", "", str(s or ""))


def build_intra_index():
    """(catalyst→事件标题, (code,title)→事件标题)"""
    d = load(INTRA, {}) or {}
    cat, stk = [], {}
    for e in d.get("events") or []:
        t = (e.get("title") or "").strip()
        c = (e.get("catalyst") or "").strip()
        if t and c:
            cat.append((norm(c), norm(c)[:100], t, "催化事件_盘中"))
        for s in e.get("stocks") or []:
            code = str(s.get("code") or "")
            ti = (s.get("title") or "").strip()
            if code and ti:
                stk.setdefault((code, norm(ti)), (t, "催化事件_盘中"))
    # 盘后件也可能带 catalyst / stocks.title（目前实测 catalyst 0 条，仍兜底）
    d2 = load(AFTER, {}) or {}
    for e in d2.get("events") or []:
        t = (e.get("title") or "").strip()
        c = (e.get("catalyst") or "").strip()
        if t and c:
            cat.append((norm(c), norm(c)[:100], t, "催化事件"))
        for s in e.get("stocks") or []:
            code = str(s.get("code") or "")
            ti = (s.get("title") or "").strip()
            if code and ti:
                stk.setdefault((code, norm(ti)), (t, "催化事件"))
    return cat, stk


def build_hist_index():
    """归属于异动原因：code → {norm(title): date}"""
    d = load(AUDIT, {}) or {}
    items = d.get("items")
    if isinstance(items, dict):
        items = list(items.values())
    idx = {}
    for it in items or []:
        code = str(it.get("code") or "")
        dd = it.get("yd_titles") or it.get("yd_title") or {}
        if isinstance(dd, str):
            dd = {str(it.get("date") or ""): dd}
        if not isinstance(dd, dict):
            continue
        for dt, ti in dd.items():
            if isinstance(ti, list):
                ti = ti[0] if ti else ""
            if ti:
                idx.setdefault(code, {}).setdefault(norm(ti), str(dt)[:10])
    return idx


def build_pool_index():
    d = load(POOL, {}) or {}
    items = d.get("pool_items") or d.get("all") or []
    idx = {}
    for x in items:
        k = x.get("key") or ""
        n = norm(x.get("title") or "")
        if n:
            idx.setdefault(n, (k, x.get("url") or "", x.get("src") or ""))
    return idx


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    a = ap.parse_args()

    art = load(ART)
    if not art:
        print("事件归类_个股.json 读不到")
        return 2
    cat, stk = build_intra_index()
    hist = build_hist_index()
    pool = build_pool_index()

    tot = have = 0
    before = {"含ref": 0, "缺ref": 0}
    fixed = {"事件催化": 0, "当日异动原因": 0, "异动原因": 0, "新闻池": 0}
    stale = 0
    live = []
    for code, s in (art.get("stocks") or {}).items():
        name = s.get("name") or ""
        for e in (s.get("evidence") or []):
            tot += 1
            if e.get("ref"):
                before["含ref"] += 1
                continue
            before["缺ref"] += 1
            src = str(e.get("src") or "")
            text = str(e.get("text") or "")
            r = k = None
            nt = norm(text)
            if src in ("事件催化", "当日异动原因") and nt:
                # 1) catalyst 原文前缀命中
                best = None
                for nc, nc100, t, f in cat:
                    if nc == nt or (nc100 and nc100 in nt) or nt.startswith(nc100[:80]) or nc.startswith(nt[:80]):
                        best = (t, f)
                        break
                if best:
                    r, k = f"{best[1]}.json#events[title={best[0]}].catalyst", "external_catalyst"
                    fixed["事件催化"] += 1
                else:
                    hit = stk.get((str(code), nt))
                    if hit:
                        r, k = (f"{hit[1]}.json#events[title={hit[0]}]"
                                f".stocks[code={code}].title"), "external_intraday"
                        fixed["当日异动原因"] += 1
            if r is None and src == "异动原因" and nt:
                h = hist.get(str(code)) or {}
                dt = h.get(nt)
                if dt:
                    r, k = f"归属审计.json#items[code={code}].yd_titles[date={dt}]", "external_hist"
                    fixed["异动原因"] += 1
                else:
                    # 全局扫一遍（审计 items 只有现行宇宙，老票可能仍在）
                    for c2, m2 in hist.items():
                        if nt in m2:
                            dt = m2[nt]
                            r, k = (f"归属审计.json#items[code={c2}].yd_titles"
                                    f"[date={dt}]"), "external_hist"
                            fixed["异动原因"] += 1
                            break
            if r is None and nt:
                p = pool.get(nt)
                if p and p[1]:
                    fixed["新闻池"] += 1
                    r, k = f"新闻池.json#pool_items[key={p[0]}]({p[1]})", "external_news"
            if r is None:
                # 自证型（引擎聚类）本就是设计上无 ref，别把它改写成 unresolved
                k = ("self_cluster" if src == "引擎聚类"
                     else (e.get("ref_kind") if str(e.get("ref_kind")) == "unresolved" else "unresolved"))
                live.append({"code": code, "name": name, "src": src, "text": text[:40]})
            else:
                have += 1
            if a.apply:
                e["ref"], e["ref_kind"] = r, k
            else:
                pass

    after_ratio = (before["含ref"] + have) / float(tot) if tot else 0.0
    selfc = sum(1 for s in (art.get("stocks") or {}).values()
                for e in (s.get("evidence") or [])
                if str(e.get("ref_kind")) == "self_cluster")
    print(f"evidence 总数 {tot}｜改前含 ref {before['含ref']} = {before['含ref']/max(tot,1)*100:.1f}%"
          f"｜可回填 {have}｜改后 {before['含ref']+have} = {after_ratio*100:.1f}%"
          f"｜仍未指源 {len(live)}")
    print("  回填构成 " + json.dumps(fixed, ensure_ascii=False))
    print(f"  自证型(self_cluster) {selfc} 条 = {selfc/max(tot,1)*100:.1f}%（设计上无 ref，不计入外部证据）"
          f" → 可指源理论上限 {(tot-selfc)/max(tot,1)*100:.1f}%")
    for x in live[:12]:
        print(f"  未指源 {x['code']} {x['name']} src={x['src']} text={x['text']}")
    if a.apply:
        bak = ART + ".bak_before_i04fix_" + datetime.datetime.now().strftime("%Y%m%d")
        if not os.path.exists(bak):
            shutil.copy2(ART, bak)
        with open(ART, "w", encoding="utf-8") as f:
            json.dump(art, f, ensure_ascii=False, indent=1)
        print(f"  已写回 {ART}\n  备份 {bak}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
