# -*- coding: utf-8 -*-
"""I04① 锚点归一：给每条 evidence 找一个「真的能解析」的 ref。

20261222 实测旧锚点三处失真（合计 278 条非空 ref 里 123+94 条不可解析）：
  a) 当日异动原因 → events[title=<概念链串>]：title 是「机器人+储能+…」不是事件名 → 永不命中
  b) 异动原因   → 归属审计.json#items[code].yd_titles[date]：审计文件里 **没有 yd_titles 字段**
                 （实测 items[code].yd_titles 全为 null），且文件名是 归属审计_归类.json
  c) 事件催化   → 催化事件.json 的 catalyst：盘后件 0 条 catalyst（已在 ev_ref 修）

本脚本按优先级逐个候选「现场验证存在性」再落：
  异动原因      1) 异动解析缓存.json#data[code=C].title   （缓存还在 → 最原始源）
                2) 归属审计_归类.json#items[code=C].evidence[text=T]
  当日异动原因  1) 催化事件_盘中.json#events[*].stocks[code=C].title
                2) 催化事件.json#events[*].stocks[code=C].title
                3) 异动解析缓存.json#data[code=C].title
  事件催化      1) 催化事件_盘中.json#events[title=E].catalyst（E 由 catalyst 原文命中）
  全部落空 → ref=None, ref_kind=unresolved

用法： python i04_anchor_all.py [--apply]
"""
import argparse
import json
import os
import re
import shutil
import datetime
from collections import Counter

BASE = r"D:\股票\学习"
ART = os.path.join(BASE, "事件归类_个股.json")
F_INTR = "催化事件_盘中.json"
F_AFTER = "催化事件.json"
F_CACHE = "异动解析缓存.json"
F_AUDIT = "归属审计_归类.json"
CACHE_PATH = r"D:\股票\AI工作区\tdx\异动解析缓存.json"

_FS = {}


def loadf(name):
    if name in _FS:
        return _FS[name]
    p = CACHE_PATH if name == F_CACHE else os.path.join(BASE, name)
    try:
        with open(p, encoding="utf-8") as f:
            _FS[name] = json.load(f)
    except (OSError, ValueError):
        _FS[name] = {}
    return _FS[name]


def npm(s):
    return re.sub(r"[\s\u3000“”\"'’‘()（）\[\]【】，,。：:；;！!？?、…—-]", "", str(s or ""))


def stock_in(name, code):
    for e in (loadf(name).get("events") or []):
        for s in (e.get("stocks") or []):
            if str(s.get("code")) == code:
                return s
    return None


def cache_has(code):
    return str(code) in ((loadf(F_CACHE).get("data") or {}))


def audit_has(code, text):
    items = loadf(F_AUDIT).get("items") or []
    if isinstance(items, dict):
        items = list(items.values())
    for it in items:
        if str(it.get("code")) != code:
            continue
        for e in (it.get("evidence") or []):
            if isinstance(e, dict) and npm(text) and npm(text)[:24] == npm(e.get("text") or "")[:24]:
                return True
        return False
    return False


def catalyst_event(text):
    for name in (F_INTR, F_AFTER):
        for e in (loadf(name).get("events") or []):
            c = (e.get("catalyst") or "").strip()
            if not c or not (e.get("title") or "").strip():
                continue
            nc = npm(c)
            if nc and (nc == npm(text) or nc.startswith(npm(text)) or npm(text).startswith(nc[:60])):
                return e["title"], name
    return None


def resolve(code, src, text):
    if src == "事件催化":
        hit = catalyst_event(text)
        if hit:
            return (f"{hit[1]}#events[title={hit[0]}].catalyst", "external_catalyst")
        return None, "unresolved"
    if src == "当日异动原因":
        for name in (F_INTR, F_AFTER):
            if stock_in(name, str(code)):
                return (f"{name}#events[*].stocks[code={code}].title", "external_intraday")
        if cache_has(str(code)):
            return (f"{F_CACHE}#data[code={code}].title", "external_hist")
        return None, "unresolved"
    if src == "异动原因":
        if cache_has(str(code)):
            return (f"{F_CACHE}#data[code={code}].title", "external_hist")
        if audit_has(str(code), text):
            return (f"{F_AUDIT}#items[code={code}].evidence[text={text[:24]}]", "external_hist")
        return None, "unresolved"
    if src == "引擎聚类":
        return None, "self_cluster"
    return None, "unresolved"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    a = ap.parse_args()
    art = json.load(open(ART, encoding="utf-8"))
    tot = nonnull = fixed = 0
    kinds = Counter()
    live = []
    for code, s in (art.get("stocks") or {}).items():
        for e in (s.get("evidence") or []):
            tot += 1
            r, k = resolve(str(code), str(e.get("src") or ""), str(e.get("text") or ""))
            kinds[k] += 1
            if r:
                nonnull += 1
                if r != e.get("ref"):
                    fixed += 1
                if a.apply:
                    e["ref"], e["ref_kind"] = r, k
            else:
                if a.apply:
                    e["ref"], e["ref_kind"] = None, k
                live.append((code, s.get("name"), e.get("src"), str(e.get("text"))[:34]))
    ext_cap = tot - kinds.get("self_cluster", 0)
    print(f"evidence {tot}｜非空 ref {nonnull} = {nonnull/tot*100:.1f}%｜"
          f"可指源 {nonnull}/{ext_cap} = {nonnull/max(ext_cap,1)*100:.1f}%（自证型 {kinds.get('self_cluster',0)} 除外）"
          f"｜本次改锚 {fixed}")
    print("  kind " + json.dumps(dict(kinds), ensure_ascii=False))
    for x in live[:6]:
        print("  未指源", x[0], x[1], x[2], x[3])
    if a.apply:
        bak = ART + ".bak_before_anchor_" + datetime.datetime.now().strftime("%Y%m%d")
        if not os.path.exists(bak):
            shutil.copy2(ART, bak)
        with open(ART, "w", encoding="utf-8") as f:
            json.dump(art, f, ensure_ascii=False, indent=1)
        print(f"  已写回 {ART}\n  备份 {bak}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
