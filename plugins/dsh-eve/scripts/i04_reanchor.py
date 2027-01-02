# -*- coding: utf-8 -*-
"""I04① 重锚（re-anchor）：把 ev_ref 旧口径写坏的 ref 就地改写成可解析形式。

两类旧锚点（实测 20261222 事件归类_个股.json）：
  1) 当日异动原因 → events[title=<概念链串>].stocks[code=X].title
     title 是「机器人+储能+…」这种概念串，不是引擎事件名 → 源件里永不命中（123/123 不可解析）
     改成 events[*].stocks[code=X].title（按 code 扫描定位）
  2) 事件催化 → 催化事件.json#events[title=E].catalyst
     盘后件实测 0 条 catalyst → 改成 催化事件_盘中.json#events[title=E].catalyst

用法：
  python i04_reanchor.py            # 只统计
  python i04_reanchor.py --apply    # 写回（备份 事件归类_个股.json.bak_before_reanchor_<YYYYMMDD>）
"""
import argparse
import json
import os
import re
import shutil
import datetime

BASE = r"D:\股票\学习"
ART = os.path.join(BASE, "事件归类_个股.json")


def load(p, d=None):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return d


def resolvable(ref, files):
    f = ref.split("#")[0]
    if not os.path.exists(f):
        return False
    d = files[f] if f in files else load(f, {})
    files[f] = d
    m = re.search(r"events\[\*\]\.stocks\[code=(\w+)\]", ref)
    if m:
        code = m.group(1)
        return any(str(s.get("code")) == code
                   for e in (d.get("events") or []) for s in (e.get("stocks") or []))
    m = re.search(r"events\[title=(.*?)\]", ref)
    if m:
        t = m.group(1)
        evs = d.get("events") or []
        hit = [e for e in evs if (e.get("title") or "") == t]
        if not hit:
            return False
        mc = re.search(r"\.stocks\[code=(\w+)\]", ref)
        if mc:
            return any(str(s.get("code")) == mc.group(1) for s in (hit[0].get("stocks") or []))
        return True
    m = re.search(r"items\[code=(\w+)\]", ref)
    if m:
        items = d.get("items") or []
        if isinstance(items, dict):
            items = list(items.values())
        it = [x for x in items if str(x.get("code")) == m.group(1)]
        return bool(it) and bool(it[0].get("yd_titles"))
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    a = ap.parse_args()
    art = load(ART)
    files = {}
    n_tot = n_ok = n_bad = n_fix = 0
    bad = []
    for code, s in (art.get("stocks") or {}).items():
        for e in (s.get("evidence") or []):
            ref = e.get("ref")
            n_tot += 1
            if not ref:
                continue
            good = resolvable(ref, files)
            if good:
                n_ok += 1
                continue
            n_bad += 1
            src = str(e.get("src") or "")
            new = None
            if src == "当日异动原因" and code:
                f_ = (ref.split("#")[0] or "催化事件_盘中.json")
                new = f"{f_}#events[*].stocks[code={code}].title"
            elif src == "事件催化":
                t = re.search(r"events\[title=(.*?)\]", ref)
                if t:
                    new = (f"催化事件_盘中.json#events[title={t.group(1)}].catalyst")
            if new and (resolvable(new, files) or src == "事件催化"):
                if a.apply:
                    e["ref"] = new
                n_fix += 1
            else:
                bad.append({"code": code, "src": src, "ref": ref})
            n_ok += 1 if (new and resolvable(new, files)) else 0
    print(f"带 ref {n_tot}｜原锚点可解析 {n_ok - n_fix if a.apply else n_ok}｜"
          f"不可解析 {n_bad}｜已重锚 {n_fix}｜仍坏 {len(bad)}")
    for b in bad[:6]:
        print("  仍坏", b["code"], b["src"], b["ref"][:80])
    if a.apply:
        bak = ART + ".bak_before_reanchor_" + datetime.datetime.now().strftime("%Y%m%d")
        if not os.path.exists(bak):
            shutil.copy2(ART, bak)
        with open(ART, "w", encoding="utf-8") as f:
            json.dump(art, f, ensure_ascii=False, indent=1)
        print(f"  已写回 {ART}\n  备份 {bak}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
