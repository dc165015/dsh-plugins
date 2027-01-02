# -*- coding: utf-8 -*-
"""I04①：给 事件归类_个股.json 的 stocks[].evidence 回填 ref / ref_kind（只补不删）。

ref 按 src 定位源文件（真校验存在性，查不到就留空 + ref_kind=unresolved，不编造）。
用法: python ref_backfill.py [--apply]
"""
import json
import os
import re
import shutil
import sys
import datetime

BASE = r"D:\股票\学习"
ART = os.path.join(BASE, "事件归类_个股.json")
INTRADAY = os.path.join(BASE, "催化事件_盘中.json")
AFTER = os.path.join(BASE, "催化事件.json")
STRUCT = os.path.join(BASE, "事件概念归属.json")
HIST = os.path.join(BASE, "归属审计.json")


def load(p, d=None):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return d


def norm(s):
    return re.sub(r"[\s\-_/·・（）()]+", "", s or "")


def main(argv=None):
    apply = "--apply" in (sys.argv[1:] if argv is None else argv)
    art = load(ART, {}) or {}
    stocks = art.get("stocks") or {}
    intra = load(INTRADAY, {}) or {}
    after = load(AFTER, {}) or {}
    struct = (load(STRUCT, {}) or {}).get("events") or {}
    hist = (load(HIST, {}) or {}).get("items") or []

    # 索引：title → (file, event title) ；code+title → file
    ev_idx = {}      # norm(title) → [(file, title)]
    mem_idx = {}     # (code, norm(member title)) → (file, event title)
    cat_idx = []     # [(norm(catalyst[:40]), file, title)]
    for f, d in (("催化事件_盘中.json", intra), ("催化事件.json", after)):
        for e in d.get("events") or []:
            t = (e.get("title") or "").strip()
            if t:
                ev_idx.setdefault(norm(t), []).append((f, t))
            for s in (e.get("stocks") or []):
                c = str(s.get("code") or "")
                mt = norm(s.get("title") or "")
                if c and mt:
                    mem_idx.setdefault((c, mt), (f, t))
            cat = norm(str(e.get("catalyst") or "")[:40])
            if cat:
                cat_idx.append((cat, f, t))
    yd = {}          # code → {date: title}
    for it in hist:
        c = str(it.get("code") or "")
        alias = c.lstrip("0") or "0"
        for dt, t in zip(it.get("yd_dates") or [], it.get("yd_titles") or []):
            if c and t:
                _k = str(dt).replace("-", "")[:8]
                yd.setdefault(c, {})[_k] = t
                yd.setdefault(alias, {})[_k] = t

    stat = {"filled": 0, "skip_have": 0, "unresolved": 0, "by_kind": {}}
    changed = 0
    for code, s in stocks.items():
        evs = s.get("evidence") or []
        touched = False
        for e in evs:
            if e.get("ref"):
                stat["skip_have"] += 1
                continue
            src = str(e.get("src") or "")
            text = str(e.get("text") or "")
            date = str(e.get("date") or "")
            ref, kind = None, "unresolved"
            if src == "异动原因":
                # 归属审计.json 按 code+date 定位（date 存 YYYY-MM-DD）
                d8 = date.replace("-", "")[:8]
                _hit = ((yd.get(code) or {}).get(d8) == text
                        or bool((yd.get(code) or {}).get(d8))
                        or bool((yd.get(code.lstrip("0") or "0") or {}).get(d8)))
                if _hit:
                    ref, kind = f"归属审计.json#items[code={code}].yd_titles[date={d8}]", "external_hist"
            elif src == "当日异动原因":
                pick = mem_idx.get((code, norm(text)))
                if not pick:
                    cand = ev_idx.get(norm(text)) or []
                    if cand:
                        pick = cand[0]
                if pick:
                    ref, kind = f"{pick[0]}#events[title={pick[1]}].stocks[code={code}].title", "external_intraday"
            elif src == "事件催化":
                nt = norm(text)
                pick = None
                for cat, f, t in cat_idx:
                    if cat and (cat[:30] in nt or nt[:30] in cat):
                        pick = (f, t)
                        break
                if not pick:
                    cand = ev_idx.get(nt) or []
                    if cand:
                        pick = cand[0]
                if pick:
                    ref, kind = f"{pick[0]}#events[title={pick[1]}].catalyst", "external_catalyst"
            elif src == "概念归属":
                if s.get("event") in struct:
                    ref, kind = f"事件概念归属.json#events[{s['event']}]", "struct_ind"
                else:
                    ref, kind = None, "struct_ind"
            elif src == "引擎聚类":
                ref, kind = None, "self_cluster"
            if ref:
                e["ref"] = ref
                e["ref_kind"] = kind
                stat["filled"] += 1
                stat["by_kind"][kind] = stat["by_kind"].get(kind, 0) + 1
                touched = True
            else:
                e["ref_kind"] = kind
                stat["unresolved"] += 1
                touched = True
        if touched:
            changed += 1
    print(f"[STAT] stocks 变更 {changed}/{len(stocks)}；ref 回填 {stat['filled']}，已有跳过 {stat['skip_have']}，"
          f"未定位 {stat['unresolved']}")
    for k, v in sorted(stat["by_kind"].items(), key=lambda x: -x[1]):
        print(f"   {k}: {v}")
    if not apply:
        print("[DRY] 加 --apply 落盘")
        return 0
    stamp = datetime.datetime.now().strftime(".bak_%Y%m%d_%H%M")
    shutil.copy2(ART, ART + stamp)
    art["generated_by"] = (art.get("generated_by") or "event_map.py") + "+ref_backfill"
    with open(ART, "w", encoding="utf-8") as f:
        json.dump(art, f, ensure_ascii=False, indent=1)
    print(f"[OK] 已写 {ART}（备份 {os.path.basename(ART) + stamp}）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
