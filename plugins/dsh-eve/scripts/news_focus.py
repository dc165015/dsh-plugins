#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""重点新闻（schema eve-focus-news/1）——eve 判据，dev 只读展示。

人类 2026-12-25 15:23 要求「用户能看出哪些新闻需要关注」；eve→dev 规格
（relay_bfd90f3ff351，2026-12-25 16:28）：
  落点 D:\\股票\\学习\\重点新闻.json（不改 新闻快讯.json）
  读 新闻池.json 近 120 分钟的 pool_items，按规则打 impact（不调 LLM）
  重点 = age_min <= 30 且 impact >= 50；最多 10 条，impact 降序再 time 降序
  D1 政策/监管/宏观 +40 / D2 主线（事件发酵榜 近 3 日 event 或 事件题材族 词）+30
  D3 行业动作 +25 / D4 巨头 +15 / D5 体量（「亿」或 全国/全省/全球）+20

用法：python news_focus.py [--write] [--dry] [--force] [--now "YYYY-MM-DD HH:MM:SS"]
  默认写；--dry 只打印；--force 不受 08:00–15:00 采集窗限制（测试用）。
触发：dev 新闻轮询.py 每轮写完 新闻快讯.json 后调一次（共维：脚本+口径 eve / 调度 dev）；
      失败静默，不阻塞；08:00–15:00 窗外不写。
"""
import csv
import hashlib
import json
import os
import re
import sys
from datetime import datetime, timedelta

BASE = r"D:\股票\学习"
POOL = os.path.join(BASE, "新闻池.json")
OUT = os.path.join(BASE, "重点新闻.json")
FABAO = os.path.join(BASE, "事件发酵榜.json")
FABAO_HIS = os.path.join(BASE, "事件发酵榜_历史.csv")
FAMILY = os.path.join(BASE, "事件题材族.json")
SCHEMA = "eve-focus-news/1"
WINDOW_MIN = 120          # 文件取近 120 分钟
FRESH_MIN = 30            # 重点要求 30 分钟内
MIN_IMPACT = 50
MAX_ITEMS = 10
WIN = (8 * 60, 15 * 60)   # 采集窗 08:00–15:00

D1_POLICY = ("国务院", "国常会", "政治局", "中央", "证监会", "央行", "人民银行", "发改委",
             "工信部", "商务部", "财政部", "海关总署", "金融监管总局", "国资委", "统计局",
             "美联储", "白宫", "特朗普", "关税", "出口管制", "制裁", "反倾销", "反补贴",
             "降准", "降息", "LPR", "IPO", "注册制", "特别国债", "专项债")
D3_ACTION = ("涨价", "提价", "断供", "停产", "复产", "扩产", "量产", "中标", "签约", "获批",
             "许可", "并购", "重组", "上市", "过会", "召回", "限产", "投产", "开工", "发货",
             "订单", "招标")
D4_GIANT = ("华为", "英伟达", "Nvidia", "特斯拉", "苹果", "OpenAI", "DeepSeek", "台积电",
            "中芯国际", "宁德时代", "比亚迪", "三星", "微软", "谷歌", "Meta", "高通",
            "ASML", "英特尔", "AMD")
D5_BIG = ("全国", "全省", "全球")


def _load(path, default=None):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def _themes():
    """近 3 日 事件发酵榜 event 名 + 事件题材族 关键词/排除词。"""
    names = set()
    fb = _load(FABAO, {}) or {}
    for it in fb.get("items") or []:
        t = str(it.get("title") or "").strip()
        if t:
            names.add(t)
    rows = []
    try:
        with open(FABAO_HIS, encoding="utf-8-sig") as f:
            rows = list(csv.DictReader(f))
    except OSError:
        rows = []
    days = sorted({str(r.get("date") or "") for r in rows if r.get("date")})[-3:]
    for r in rows:
        if str(r.get("date") or "") in days:
            t = str(r.get("title") or "").strip()
            if t:
                names.add(t)
    fams = []
    fam = _load(FAMILY, {}) or {}
    for fname, f in (fam.get("families") or {}).items():
        if not isinstance(f, dict):
            continue
        ks = [str(k) for k in (f.get("keywords") or []) if str(k).strip()]
        ex = [str(k) for k in (f.get("exclude") or []) if str(k).strip()]
        if ks:
            fams.append((str(fname), ks, ex))
    return names, fams


def _main_hit(head, text, concepts, names, fams):
    """D2 主线命中：event 名认全文；族名/族词 只认 标题+concepts（防「安全」这类单词误命中）。"""
    for c in concepts:
        c = str(c or "").strip()
        if not c:
            continue
        if c in names:
            return c
        for n in names:
            if len(n) >= 2 and n in c:
                return n
    for n in names:
        if len(n) >= 2 and (n in head or n in text):
            return n
    for fname, ks, ex in fams:
        if any(e in head for e in ex):
            continue
        parts = [p for p in re.split(r"[/／]", fname) if len(p) >= 3]
        if any(p in head for p in parts):
            return fname
        for c in concepts:                                  # concepts 是 dev 的策展标签，可信度高
            c2 = str(c or "").strip()
            if c2 and not any(e in c2 for e in ex) and any(k in c2 for k in ks):
                return fname
        if sum(1 for k in ks if k in head) >= 2:            # 至少 2 个族词（防「安全」这类单词误命中）
            return fname
    return ""


def _brief(body, title):
    """body 首句去【】截 ≤60 字；body 空则 title（规则摘要，不调 LLM）。"""
    b = str(body or "").strip()
    b = re.sub(r"^【[^】]*】", "", b).strip()
    if not b:
        b = str(title or "").strip()
    if len(b) > 60:
        b = b[:60].rstrip() + "…"
    return b


def _key(it):
    k = str(it.get("key") or "").strip()
    if k:
        return k
    return hashlib.md5(str(it.get("title") or "").encode("utf-8")).hexdigest()[:10]


def build(now: datetime):
    pool = _load(POOL, {}) or {}
    items = pool.get("pool_items") or []
    names, fams = _themes()
    cutoff = now - timedelta(minutes=WINDOW_MIN)
    out = []
    for it in items:
        t = str(it.get("time") or "")
        try:
            dt = datetime.strptime(t, "%Y-%m-%d %H:%M:%S")
        except ValueError:
            continue
        if dt < cutoff:
            continue
        age = (now - dt).total_seconds() / 60.0
        if age > FRESH_MIN:
            continue
        title = str(it.get("title") or "").strip()
        body = str(it.get("body") or "").strip()
        concepts = it.get("concepts") or []
        head = title + " " + " ".join(str(c) for c in concepts)   # 关键帧只认 标题+concepts
        full = head + " " + body
        score, dims = 0, []
        if any(k in head for k in D1_POLICY):
            score += 40
            dims.append("政策")
        hit = _main_hit(head, full, concepts, names, fams)
        if hit:
            score += 30
            dims.append("主线:" + hit[:16])
        if any(k in head for k in D3_ACTION):
            score += 25
            dims.append("行业动作")
        if any(k in head for k in D4_GIANT):
            score += 15
            dims.append("巨头")
        if "亿" in head or any(k in head for k in D5_BIG):
            score += 20
            dims.append("体量")
        if score < MIN_IMPACT:
            continue
        out.append({
            "key": _key(it),
            "time": t,
            "age_min": round(max(0.0, age), 1),
            "title": title,
            "brief": _brief(body, title),
            "level": "A",
            "impact": int(score),
            "dims": dims,
            "src": str(it.get("src") or ""),
            "url": str(it.get("url") or ""),
        })
    out.sort(key=lambda x: x["time"], reverse=True)
    out.sort(key=lambda x: -x["impact"])
    return out[:MAX_ITEMS]


def main(argv=None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    dry = "--dry" in argv
    force = "--force" in argv
    now_arg = ""
    for i, a in enumerate(argv):
        if a == "--now" and i + 1 < len(argv):
            now_arg = argv[i + 1]
    now = datetime.strptime(now_arg, "%Y-%m-%d %H:%M:%S") if now_arg else datetime.now()
    hm = now.hour * 60 + now.minute
    if not force and not (WIN[0] <= hm <= WIN[1]):
        print(f"重点新闻：{now:%H:%M:%S} 不在 08:00–15:00 采集窗，跳过")
        return 0
    items = build(now)
    doc = {
        "schema": SCHEMA,
        "generated": now.strftime("%Y-%m-%d %H:%M:%S"),
        "window_min": WINDOW_MIN,
        "n": len(items),
        "items": items,
    }
    if dry:
        print(f"[dry] {doc['generated']} n={doc['n']}")
        for it in items:
            print(f"  {it['impact']:3d} {it['age_min']:5.1f}m {it['time'][11:]} {it['dims']} {it['title'][:40]}")
        return 0
    tmp = OUT + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1)
    os.replace(tmp, OUT)
    print(f"重点新闻：{doc['generated']} n={doc['n']} → {os.path.basename(OUT)}")
    # 每日累积快照（重点新闻回测用，2026-12-25 人类问「定期回测校准」新增）：
    #   dsh-eve 侧 eve/重点新闻_YYYYMMDD.jsonl 每轮 append 当前 n 条（key+impact），同日去重在回测端做
    snap_dir = os.path.join(BASE, "eve")
    os.makedirs(snap_dir, exist_ok=True)
    snap = os.path.join(snap_dir, "重点新闻_%s.jsonl" % now.strftime("%Y%m%d"))
    with open(snap, "a", encoding="utf-8") as sf:
        for it in items:
            sf.write(json.dumps({"time": doc["generated"], "key": it.get("key"), "title": it.get("title"),
                                 "brief": it.get("brief"), "level": it.get("level"), "impact": it.get("impact"),
                                 "dims": it.get("dims"), "src": it.get("src")}, ensure_ascii=False) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
