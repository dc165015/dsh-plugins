# -*- coding: utf-8 -*-
"""I04③：新闻池补 url。源为滚动快讯（新浪7x24/财联社/公社热帖），条目级链接不提供，
只能给「频道级回溯 url + key」；不编造条目 URL。

用法: python news_pool_url.py [--apply]
写：新闻池.json（pool_items 每条补 url / url_kind / link_level）
口径：url_kind=channel（频道页，不是该条正文页）；link_level=channel；
     无法识别的源 → url=""、url_kind="unresolved"（计入缺口，不猜）
"""
import json
import os
import shutil
import sys
import datetime
from collections import Counter

BASE = r"D:\股票\学习"
POOL = os.path.join(BASE, "新闻池.json")

# 频道级回溯地址（人工核对过的站内入口，非条目页）
CHANNEL = {
    "新浪7x24": "https://finance.sina.com.cn/7x24/",
    "财联社": "https://www.cls.cn/telegraph",
    "公社热帖": "https://www.jiuyangongshe.com/",
    "热点资讯": "https://finance.sina.com.cn/7x24/",
    "热搜日历": "",
}


def channel_url(src):
    return CHANNEL.get((src or "").strip(), "")


def main(argv=None):
    apply = "--apply" in (sys.argv[1:] if argv is None else argv)
    d = json.load(open(POOL, encoding="utf-8"))
    items = d.get("pool_items") or []
    c = Counter()
    filled = 0
    for it in items:
        if it.get("url"):
            c["had_url"] += 1
            continue
        u = channel_url(it.get("src"))
        if u:
            it["url"] = u
            it["url_kind"] = "channel"
            it["link_level"] = "channel"
            c["filled_channel"] += 1
            filled += 1
        else:
            it["url"] = ""
            it["url_kind"] = "unresolved"
            it["link_level"] = "none"
            c["unresolved"] += 1
        if it.get("key"):
            it["pool_key"] = it["key"]
    total = len(items)
    print(f"[STAT] pool_items {total}；本条已填频道 url {filled}；未识别源 {c['unresolved']}；"
          f"已存在 url {c['had_url']}")
    print(f"       url 非空率 {(filled + c['had_url']) / total * 100 if total else 0:.1f}%"
          "（全部为频道级，条目级链接源站不提供）")
    # 回归验证：url 指向的 host 与 src 是否匹配（只做计数，不联网）
    bad = [it for it in items if it.get("url") and channel_url(it.get("src")) != it["url"]]
    print(f"       host 匹配校验异常 {len(bad)} 条")
    if not apply:
        print("[DRY] 加 --apply 落盘")
        return 0
    stamp = datetime.datetime.now().strftime(".bak_%Y%m%d_%H%M")
    shutil.copy2(POOL, POOL + stamp)
    d["updated"] = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    d["url_policy"] = {"level": "channel", "by": "news_pool_url.py",
                       "note": "源为滚动快讯，无条目级永久链接；url 为频道回溯入口，正文以 key 定位"}
    with open(POOL, "w", encoding="utf-8") as f:
        json.dump(d, f, ensure_ascii=False)
    print(f"[OK] 已写 {POOL}（备份 {os.path.basename(POOL) + stamp}）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
