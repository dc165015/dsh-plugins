#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""未来催化.json 滚动刷新器（T63, 2026-12-21 新建）。

用途：把 D:\\股票\\学习\\未来催化.json（schema future-catalyst/1，写入权归 eve）
的 generated 刷到今日、horizon 滚到 [今日, 今日+29 天]，补齐未来交易日留白条目，
结算已发生条目（--settle ID=短结论|全文），并做与 交易面板服务.py:_fc_audit 同口径的自检。

用法：
  python future_watch.py --dry-run        # 只校验并打印将发生的变化，不写盘
  python future_watch.py --roll           # 滚动窗口 + 备份 + 生成今日版
  python future_watch.py --roll --settle "lpr-20261221=1Y 3.00%、5Y+ 3.50% 均不变（连续19个月）|已验：……"
  python future_watch.py --check          # 只做结构 + 覆盖校验（不写盘）

口径：
  - 备份：未来催化.json.bak_前_<yyyymmdd>；同日重跑不覆盖首次备份（保留改前原件）。
  - generated 用本机时区时间（+08:00）。
  - horizon.start=今日；horizon.end=今日+29 天；horizon.days=30。
  - 未来交易日 = 工作日 − 休市日（2026-12-24 起读 交易日_休市.json，官方年度休市安排；覆盖期外退回工作日）。
  - 每个未来交易日至少 1 条（含带窗口的条目）；无已知排期的交易日补「留白」条目。
  - 过去条目（date < horizon.start）只留痕不回改，规则文本自动重算。
"""
from __future__ import annotations

import argparse
import copy
import json
import os
import re
import shutil
import sys
from collections import Counter
from datetime import date, datetime, timedelta

BASE = r"D:\股票\学习"
JSON_PATH = os.path.join(BASE, "未来催化.json")
SCHEMA = "future-catalyst/1"
CERT = {"确定", "惯例", "待定"}
DIR = {"利好", "利空", "双向", "中性"}
LEVELS = {"个股", "行业", "板块", "风格", "全部"}
IMPORTANCE = range(1, 6)


def _now_iso():
    return datetime.now().astimezone().isoformat(timespec="seconds")


def _load(path=JSON_PATH):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def _trade_cal():
    """同目录 trade_cal（前瞻交易日读 交易日_休市.json）。拿不到返回 None。"""
    try:
        if os.path.dirname(os.path.abspath(__file__)) not in sys.path:
            sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import trade_cal  # noqa: PLC0415
        return trade_cal
    except Exception:      # noqa: BLE001
        return None


def trading_days(start: str, end: str):
    """[start, end] 内的 A 股交易日（休市表优先，覆盖外才退回工作日）。"""
    d0 = date.fromisoformat(start)
    d1 = date.fromisoformat(end)
    tc = _trade_cal()
    out = []
    d = d0
    while d <= d1:
        s = d.isoformat()
        ok = tc.trading_day(s, []) if tc is not None else None
        if ok is None:
            ok = d.weekday() < 5
        if ok:
            out.append(s)
        d += timedelta(days=1)
    return out


def audit(doc, *, check_coverage=True):
    """与 交易面板服务.py:_fc_audit 同口径 + 未来交易日覆盖 + id 唯一性。"""
    warn = []
    if not isinstance(doc, dict):
        return ["顶层不是对象"]
    if doc.get("schema") != SCHEMA:
        warn.append("schema 不是 %s（实际 %r）" % (SCHEMA, doc.get("schema")))
    if not isinstance(doc.get("items"), list):
        return warn + ["items 不是数组"]
    items = doc["items"]
    ids = [str(it.get("id")) for it in items if isinstance(it, dict)]
    dup = [k for k, v in Counter(ids).items() if v > 1]
    if dup:
        warn.append("id 重复: %s" % dup)
    for i, it in enumerate(items):
        tag = "items[%d]" % i
        if not isinstance(it, dict):
            warn.append(tag + " 不是对象")
            continue
        for k in ("id", "date", "title", "importance", "status"):
            if not it.get(k):
                warn.append("%s 缺 %s" % (tag, k))
        if it.get("certainty") not in CERT:
            warn.append("%s certainty=%r 不在 %s" % (tag, it.get("certainty"), sorted(CERT)))
        if it.get("direction") not in DIR:
            warn.append("%s direction=%r 不在 %s" % (tag, it.get("direction"), sorted(DIR)))
        try:
            if int(it.get("importance")) not in IMPORTANCE:
                warn.append(tag + " importance 越界（1–5）")
        except (TypeError, ValueError):
            warn.append(tag + " importance 不是整数")
        if not isinstance(it.get("layers"), list) or not it.get("layers"):
            warn.append(tag + " layers 缺失")
        for ly in (it.get("layers") or []):
            if not isinstance(ly, dict) or ly.get("level") not in LEVELS:
                warn.append("%s layers.level=%r 不在五层" % (tag, (ly or {}).get("level")))
        try:
            date.fromisoformat(str(it.get("date")))
        except (TypeError, ValueError):
            warn.append("%s date=%r 不可解析" % (tag, it.get("date")))
    if check_coverage:
        hz = doc.get("horizon") or {}
        s, e = hz.get("start"), hz.get("end")
        if s and e:
            have = {str(it.get("date")) for it in items if isinstance(it, dict)}
            for d in trading_days(s, e):
                if d not in have:
                    warn.append("未来交易日 %s 无条目（覆盖缺口）" % d)
    return warn


def _blank_item(day: str):
    ymd = day.replace("-", "")
    return {
        "id": "no-schedule-%s" % ymd,
        "date": day,
        "time": "全天（留白）",
        "certainty": "待定",
        "title": "暂无已知重大日程（滚动窗口留白，待补）",
        "type": "日程",
        "direction": "中性",
        "importance": 1,
        "source": "eve future_watch.py：%s 复核窗口内无已知排期（官方日历未发布时仅作留白，有排期须替换）" % day,
        "layers": [{
            "level": "全部",
            "targets": ["A股指数"],
            "logic": "无已知催化时保留逐日覆盖，避免漏项；临时会议/公告按盘前新闻池另补",
        }],
        "watch": ["临时会议", "临时公告", "官方日历发布"],
        "falsifier": "若出现临时排期，替换本条",
        "status": "待验",
        "actual": "",
    }


def _settle(items, spec: str):
    """spec: ID=短结论|全文（可只给短结论）。"""
    if "=" not in spec:
        raise SystemExit("--settle 需要 ID=短结论|全文")
    iid, rest = spec.split("=", 1)
    rest = rest.strip()
    short, full = (rest.split("|", 1) + [rest])[:2] if "|" in rest else (rest, "已验：" + rest)
    if not full.startswith("已验") and not full.startswith("未回填") and not full.startswith("进行中"):
        full = "已验：" + full
    if not short.startswith("已验") and not short.startswith("未回填") and not short.startswith("进行中"):
        short = "已验：" + short
    hit = 0
    for it in items:
        if it.get("id") == iid:
            it["status"] = short
            it["actual"] = full
            hit += 1
    if hit != 1:
        raise SystemExit("--settle 未命中唯一条目: %s（命中 %d）" % (iid, hit))


def _rules_expired(doc):
    hz = doc["horizon"]
    s = hz["start"]
    past = [it for it in doc["items"] if str(it.get("date")) < s]
    c = Counter(it.get("status", "")[:3].rstrip("：:") for it in past)
    return (
        "2026-12-10～%s 之前（date < horizon.start=%s）的 %d 条为已结算留痕，不参与未来窗口："
        "已验 %d 条；未回填 %d 条；持续观察/进行中 %d 条。已验条目保留 actual；未回填条目写明原因，下轮有据可补。"
        % (s, s, len(past), c.get("已验", 0), c.get("未回填", 0),
           len(past) - c.get("已验", 0) - c.get("未回填", 0))
    )


def roll(doc, today: str, now: str):
    doc = copy.deepcopy(doc)
    items = doc.setdefault("items", [])
    hz = doc.setdefault("horizon", {})
    old_start = hz.get("start", "")
    end = (date.today() + timedelta(days=29)).isoformat()
    hz["start"] = today
    hz["end"] = end
    hz["days"] = 30
    doc["generated"] = now

    have = {str(it.get("date")) for it in items}
    added = []
    for d in trading_days(today, end):
        if d not in have:
            items.append(_blank_item(d))
            added.append(d)
    items.sort(key=lambda x: (str(x.get("date") or ""), str(x.get("time") or "")))
    rules = doc.setdefault("rules", {})
    rules["过期条目"] = _rules_expired(doc)
    rules["维护"] = (
        "eve 唯一写入；盘后由 eve 盘后批处理调用 future_watch.py --roll 滚动（generated/horizon/留白/过期条目文案），"
        "结算用 --settle；旧版先备份到 未来催化.json.bak_前_<yyyymmdd>；面板只读校验。"
    )
    return doc, {"old_start": old_start, "added": added}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--roll", action="store_true")
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--settle", action="append", default=[])
    ap.add_argument("--path", default=JSON_PATH)
    a = ap.parse_args()

    today = date.today().isoformat()
    now = _now_iso()
    doc = _load(a.path)
    before = copy.deepcopy(doc)

    info = {}
    for s in a.settle:
        _settle(doc["items"], s)
    if a.roll:
        doc, info = roll(doc, today, now)

    warns = audit(doc)
    changed = (json.dumps(before, ensure_ascii=False, sort_keys=True)
               != json.dumps(doc, ensure_ascii=False, sort_keys=True))
    print(json.dumps({
        "ok": not warns, "today": today, "changed": changed,
        "old_generated": before.get("generated"), "new_generated": doc.get("generated"),
        "old_horizon": before.get("horizon"), "new_horizon": doc.get("horizon"),
        "items_before": len(before.get("items", [])), "items_after": len(doc.get("items", [])),
        "added": info.get("added", []), "settled": a.settle, "warnings": warns,
    }, ensure_ascii=False))

    if warns:
        sys.exit(2)
    if a.dry_run or a.check or not changed:
        return
    bak = a.path + ".bak_前_" + today.replace("-", "")
    if not os.path.exists(bak):
        shutil.copy2(a.path, bak)
        print("[backup] %s" % bak)
    tmp = a.path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1)
        f.write("\n")
    os.replace(tmp, a.path)
    print("[written] %s generated=%s items=%d" % (a.path, doc.get("generated"), len(doc.get("items", []))))


if __name__ == "__main__":
    main()
