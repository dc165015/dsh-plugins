# -*- coding: utf-8 -*-
"""vis · 券商晨会（近5日）：抓最新 + 留档 + 近5日机构策略汇总

用法：
  python broker_morning.py latest                       # 抓今日最新一期；同日已归档 → no-op
  python broker_morning.py backfill --dates 2026-12-21 2026-12-22
  python broker_morning.py summary --window 5 [--date YYYY-MM-DD]
  python broker_morning.py status

归档目录：D:\\股票\\学习\\vis\\晨会
  · 券商晨会_YYYY-MM-DD.md      每日原文留档（HTML 剥标签 + 文首元信息）
  · 券商晨会_索引.json          去重键=日期；同日已存在 → 不再抓
  · 近5日机构策略_YYYY-MM-DD.json/.md   按机构分组的提炼（缓存；次日只读它、不重读旧全文）

来源：短线侠 API getHotNewsByType(type=jiuyan) → 公社热帖
  https://www.jiuyangongshe.com/a/<id>（作者「干就得了」系列：券商晨会观点）
规则：每日只抓最新一期；旧档不重读；缺日一次性回补（作者页按日期匹配）。
"""
from __future__ import annotations

import argparse
import datetime as _dt
import hashlib
import html as _html
import json
import os
import re
import sys
import urllib.error
import urllib.request

BASE = r"D:\股票\学习"
VIS = os.path.join(BASE, "vis")
ARCH = os.path.join(VIS, "晨会")
IDX = os.path.join(ARCH, "券商晨会_索引.json")

API = "https://api.duanxianxia.com/req/getHotNewsByType"
JIUYAN = "https://www.jiuyangongshe.com"
AUTHOR_ID = "a7466b3bc9b94724986bf1a157a4f5d9"   # 干就得了（券商晨会观点系列）
AUTHOR_PAGE = f"{JIUYAN}/u/{AUTHOR_ID}"
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/122.0 Safari/537.36"}
TITLE_RE = re.compile(r"券商晨会|晨会观点|晨会总结")
PREFER_RE = re.compile(r"券商晨会|券商晨会观点|晨会观点摘要")
HDR_RE = re.compile(r"^[一二三四五六七八九十]+、")
BROKR_PAREN = re.compile(r"^【([^】]{1,20})】\s*(.*)$")
BROKR_COLON = re.compile(r"^([\u4e00-\u9fa5A-Za-z]{2,10}(?:证券|公司|资管|研究院|研究中心))[：:]\s*(.*)$")
BROKR_NAKED = re.compile(r"^(中信建投|中金公司|国泰海通|申万宏源|中银证券|华源证券|开源证券|高盛|瑞银|摩根士丹利|摩根大通)[：:]\s*(.*)$")
TRADE_CACHE = os.path.join(BASE, "交易日.json")


# ----------------------------------------------------------------- 基础 IO
def _now() -> str:
    return _dt.datetime.now().strftime("%Y-%m-%dT%H:%M:%S")


def _today() -> str:
    return _dt.date.today().isoformat()


def _get(url: str, timeout: int = 25) -> str:
    req = urllib.request.Request(url, headers=UA)
    return urllib.request.urlopen(req, timeout=timeout).read().decode("utf-8", "replace")


def _post_jiuyan() -> list[dict]:
    hdr = dict(UA)
    hdr.update({"Content-Type": "application/x-www-form-urlencoded",
                "Referer": "https://test.duanxianxia.com/",
                "Origin": "https://test.duanxianxia.com"})
    raw = urllib.request.urlopen(urllib.request.Request(
        API, data=b"type=jiuyan", headers=hdr), timeout=20).read()
    j = json.loads(raw.decode("utf-8", "replace"))
    d = j.get("data")
    if isinstance(d, str):
        d = json.loads(d)
    if isinstance(d, dict):
        d = d.get("data") if isinstance(d.get("data"), list) else []
    return [x for x in (d or []) if isinstance(x, dict)]


def _load_idx() -> dict:
    if os.path.exists(IDX):
        try:
            with open(IDX, encoding="utf-8") as f:
                d = json.load(f)
            if isinstance(d, dict):
                d.setdefault("items", {})
                return d
        except Exception:  # noqa: BLE001
            pass
    return {"updated_at": "", "author_id": AUTHOR_ID, "last_fetch_date": "", "items": {}}


def _save_idx(d: dict) -> None:
    os.makedirs(ARCH, exist_ok=True)
    d["updated_at"] = _now()
    with open(IDX, "w", encoding="utf-8") as f:
        json.dump(d, f, ensure_ascii=False, indent=1)


# ----------------------------------------------------------------- 取数与解析
def _nuxt_content(page: str) -> str:
    """从 window.__NUXT__ 里抠出 content 字段并还原 unicode 转义 + 剥标签"""
    m = re.search(r'content:"(.*?)",\s*[a-zA-Z_]+:', page, re.S)
    if not m:
        return ""
    raw = m.group(1)
    raw = re.sub(r"\\u([0-9a-fA-F]{4})", lambda x: chr(int(x.group(1), 16)), raw)
    raw = raw.replace('\\"', '"').replace("\\n", "\n").replace("\\/", "/")
    return raw


def _page_text(page: str) -> str:
    body = re.sub(r"<script.*?</script>|<style.*?</style>", " ", page, flags=re.S)
    body = _html.unescape(re.sub(r"<[^>]+>", " ", body))
    return re.sub(r"\s+", " ", body)


def _date_of(publish: str, title: str) -> str:
    m = re.search(r"(20\d\d-\d\d-\d\d)", publish or "")
    if m:
        return m.group(1)
    m = re.search(r"(20\d\d-\d\d-\d\d)", title or "")
    if m:
        return m.group(1)
    m = re.search(r"(\d{1,2})月(\d{1,2})日", title or "")
    if m:
        y = _dt.date.today().year
        return f"{y:04d}-{int(m.group(1)):02d}-{int(m.group(2)):02d}"
    return ""


def parse_article(url: str, page: str | None = None) -> dict:
    if page is None:
        page = _get(url)
    ti = re.search(r"<title>([^<]*)</title>", page)
    title = _html.unescape(ti.group(1)).replace("-韭研公社", "").strip() if ti else ""
    txt = _page_text(page)
    pm = re.search(r"(20\d\d-\d\d-\d\d \d\d:\d\d:\d\d)", txt)
    pub = pm.group(1) if pm else ""
    raw_html = _nuxt_content(page)
    lines = content_lines(raw_html)
    return {"url": url, "title": title, "publish_time": pub, "date": _date_of(pub, title),
            "html": raw_html, "lines": lines}


def content_lines(raw_html: str) -> list[str]:
    s = re.sub(r"</p\s*>|</div\s*>|<br\s*/?>|</li\s*>", "\n", raw_html or "")
    s = _html.unescape(re.sub(r"<[^>]+>", "", s))
    out = []
    for l in s.split("\n"):
        l = re.sub(r"\s+", " ", l).strip()
        if l:
            out.append(l)
    return out


def split_brokers(lines: list[str]) -> list[dict]:
    """把行里的券商观点切成 [{section, broker, text}]；续行并入上一家"""
    out: list[dict] = []
    section = ""
    for l in lines:
        if l.startswith(("风险提示", "免责声明", "声明")):
            break
        if HDR_RE.match(l) and len(l) <= 60:
            section = l
            continue
        m = BROKR_PAREN.match(l)
        name = text = None
        if m:
            name, text = m.group(1).strip(), m.group(2).strip()
        else:
            m2 = BROKR_COLON.match(l) or BROKR_NAKED.match(l)
            if m2:
                name, text = m2.group(1).strip(), m2.group(2).strip()
        if name:
            out.append({"section": section, "broker": name, "text": text})
        elif out:
            out[-1]["text"] += ("" if out[-1]["text"].endswith(("。", "；", "：")) else " ") + l
    return out


def _head(text: str, n: int = 110) -> str:
    t = re.sub(r"\s+", "", text or "")
    if len(t) <= n:
        return t
    m = re.search(r"[。；;]", t[:n + 30])
    if m:
        return t[:m.end()]
    return t[:n] + "…"


# ----------------------------------------------------------------- 留档
def archive_article(art: dict, source: str = "公社热帖") -> bool:
    """按日期留档；同日已存在 → 不覆盖（返回 False）"""
    date = art.get("date")
    if not date:
        raise ValueError("无法确定日期: " + str(art.get("title")))
    os.makedirs(ARCH, exist_ok=True)
    idx = _load_idx()
    if date in idx["items"] and os.path.exists(os.path.join(ARCH, f"券商晨会_{date}.md")):
        return False
    md = os.path.join(ARCH, f"券商晨会_{date}.md")
    sha = hashlib.sha256((art["html"] or "").encode("utf-8")).hexdigest()[:12]
    lines = [
        f"# 券商晨会 · {date}", "",
        f"- 日期: {date}",
        f"- 标题: {art.get('title', '')}",
        f"- 来源: {source} {art.get('url', '')}",
        f"- 作者: 干就得了",
        f"- 发布时间: {art.get('publish_time', '')}",
        f"- 抓取时间: {_now()}",
        f"- sha256: {sha}",
        f"- 档位: 原文留档（HTML 剥标签）", "",
        "## 正文", "",
    ] + art.get("lines", []) + [""]
    with open(md, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))
    idx["items"][date] = {
        "title": art.get("title", ""), "url": art.get("url", ""),
        "publish_time": art.get("publish_time", ""), "fetched_at": _now(),
        "sha256": sha, "source": source, "md": md,
    }
    idx["last_fetch_date"] = date
    idx["author_id"] = AUTHOR_ID
    _save_idx(idx)
    return True


def cmd_latest(args) -> int:
    target = args.date or _today()
    idx = _load_idx()
    if target in idx["items"]:
        print(f"[no-op] {target} 已归档（{idx['items'][target].get('title')}），不重复抓取")
        return 0
    items = _post_jiuyan()
    cand = [x for x in items if TITLE_RE.search(str(x.get("title") or ""))
            and str(x.get("updateTime") or "").startswith(target)]
    if not cand:
        print(f"[未发布] {target} 暂无券商晨会帖（API 无匹配）；稍后再试")
        return 2
    cand.sort(key=lambda x: str(x.get("updateTime") or ""), reverse=True)
    cand.sort(key=lambda x: 0 if PREFER_RE.search(str(x.get("title") or "")) else 1)
    art = parse_article(cand[0]["url"])
    if not art["date"]:
        art["date"] = target
    ok = archive_article(art)
    print(f"[{'archived' if ok else 'no-op'}] {art['date']} {art['title']} | {art['url']} | 正文行 {len(art['lines'])}")
    return 0


def cmd_backfill(args) -> int:
    dates = args.dates or []
    if not dates:
        print("用法: backfill --dates 2026-12-21 2026-12-22")
        return 1
    idx = _load_idx()
    todo = [d for d in dates if d not in idx["items"]]
    if not todo:
        print(f"[no-op] 全部已归档: {', '.join(dates)}")
        return 0
    page = _get(AUTHOR_PAGE)
    links = []
    for m in re.finditer(r"/a/([0-9a-z]+)", page):
        a = m.group(1)
        if a not in links:
            links.append(a)
    found = {}
    for aid in links:                 # 作者页最近 ~15 篇，已覆盖近5个交易日
        try:
            art = parse_article(f"{JIUYAN}/a/{aid}")
        except Exception as e:        # noqa: BLE001
            print("  skip", aid, e)
            continue
        if art["date"] in todo and TITLE_RE.search(art["title"] or ""):
            if art["date"] in found and not PREFER_RE.search(art["title"] or ""):
                continue
            found[art["date"]] = art
    for d in todo:
        if d in found:
            ok = archive_article(found[d], source="公社热帖(作者页)")
            print(f"  [{'archived' if ok else 'no-op'}] {d} {found[d]['title']} | {found[d]['url']}")
        else:
            print(f"  [缺失] {d} 作者页未找到对应晨会帖（可外搜一次补档）")
    return 0


# ----------------------------------------------------------------- 交易日与窗口
def _trading_days() -> list[str]:
    try:
        with open(TRADE_CACHE, encoding="utf-8") as f:
            days = json.load(f).get("days") or []
        return [str(x).replace("-", "") for x in days]
    except Exception:  # noqa: BLE001
        return []


def _window_dates(end: str, n: int) -> list[str]:
    """截至 end（含）的最近 n 个交易日；交易日缓存不够时退化为工作日回退"""
    end_c = end.replace("-", "")
    days = sorted(set(d.replace("-", "") for d in _trading_days() if d.replace("-", "") <= end_c))
    # 交易日缓存常滞后到上一交易日；end 为工作日且不在缓存里时，按当日计入
    if end_c not in days and _dt.date.fromisoformat(end).weekday() < 5:
        days.append(end_c)
    iso = [f"{d[:4]}-{d[4:6]}-{d[6:]}" for d in sorted(set(days))]
    if len(iso) >= n:
        return iso[-n:]
    d = _dt.date.fromisoformat(end)
    while len(iso) < n:
        if d.weekday() < 5 and d.isoformat() not in iso:
            iso.append(d.isoformat())
        d -= _dt.timedelta(days=1)
    return sorted(set(iso))[-n:]


# ----------------------------------------------------------------- 汇总
def build_digest(arts: dict) -> dict:
    """arts: date -> {title,url,lines} → 按日、按机构提炼"""
    days = {}
    for date in sorted(arts):
        a = arts[date]
        pts = split_brokers(a.get("lines") or [])
        # 同一券商多段：保留第一段 + 后续只记「续」
        seen, keep = set(), []
        for p in pts:
            b = p["broker"]
            if b in seen:
                keep[-1]["text"] += " / " + p["text"] if len(keep[-1]["text"]) < 800 else ""
                continue
            seen.add(b)
            keep.append({"broker": b, "section": p["section"], "text": p["text"]})
        days[date] = {"title": a.get("title", ""), "url": a.get("url", ""),
                      "brokers": [{"broker": x["broker"], "head": _head(x["text"]),
                                   "section": x["section"]} for x in keep],
                      "n_chars": sum(len(x["text"]) for x in pts)}
    return days


def cmd_summary(args) -> int:
    end = args.date or _today()
    n = args.window or 5
    win = _window_dates(end, n)
    idx = _load_idx()
    have = {d: idx["items"][d] for d in win if d in idx["items"]}
    missing = [d for d in win if d not in have]
    arts = {}
    for d, meta in have.items():
        md = os.path.join(ARCH, f"券商晨会_{d}.md")
        if not os.path.exists(md):
            continue
        with open(md, encoding="utf-8") as f:
            txt = f.read()
        i = txt.find("## 正文")
        lines = [l.strip() for l in txt[i:].splitlines()[2:] if l.strip()] if i >= 0 else []
        arts[d] = {"title": meta.get("title", ""), "url": meta.get("url", ""), "lines": lines}
    days = build_digest(arts)
    digest = {"window_end": end, "window": win, "generated_at": _now(),
              "missing": missing, "days": days,
              "source": "韭研公社·券商晨会观点（留档原文提炼）"}
    os.makedirs(ARCH, exist_ok=True)
    jp = os.path.join(ARCH, f"近5日机构策略_{end}.json")
    with open(jp, "w", encoding="utf-8") as f:
        json.dump(digest, f, ensure_ascii=False, indent=1)
    # markdown 汇总
    md_out = [f"# 近5日券商晨会机构策略（{win[0]} ~ {win[-1]}）", "",
              f"- 生成时间: {digest['generated_at']}",
              f"- 覆盖交易日: {len(win)} 个（缺: {', '.join(missing) or '无'}）",
              f"- 口径: 每日只取最新一期券商晨会，原文留档后机械提炼；每机构取首段不超过 ~110 字",
              "- 用法: 机构策略=本文件；vis 评判写到当日《环境结论》对应小节（不判个股）", ""]
    for d in win:
        if d in days:
            md_out.append(f"## {d} · {days[d]['title']}")
            md_out.append(f"- 源: {days[d]['url']}")
            for b in days[d]["brokers"]:
                md_out.append(f"- {b['broker']}：{b['head']}")
            md_out.append("")
        else:
            md_out.append(f"## {d} · [缺失]\n- 未归档（需一次性回补后重跑 summary）\n")
    mp = os.path.join(ARCH, f"近5日机构策略_{end}.md")
    with open(mp, "w", encoding="utf-8") as f:
        f.write("\n".join(md_out))
    n_b = sum(len(v["brokers"]) for v in days.values())
    print(f"[summary] {end} 窗口 {win[0]}~{win[-1]} | 有 {len(days)}/{len(win)} 天 | 机构点 {n_b} | 缺 {missing}")
    print(f"  -> {mp}")
    return 0


def cmd_status(args) -> int:
    idx = _load_idx()
    print(f"归档: {ARCH}")
    _dates = sorted(idx["items"])
    print(f"索引: {IDX} | 已归档 {len(_dates)} 天 | 最新已归档 {_dates[-1] if _dates else '—'}")
    for d in sorted(idx["items"])[-8:]:
        m = idx["items"][d]
        print(f"  {d} {m.get('title', '')} | {m.get('publish_time', '')} | sha {m.get('sha256', '')}")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(prog="broker_morning.py", description="券商晨会 latest/backfill/summary/status")
    sub = ap.add_subparsers(dest="cmd")

    p = sub.add_parser("latest", help="抓今日最新一期（同日已归档→no-op）")
    p.add_argument("--date", default="", help="目标日期 YYYY-MM-DD（默认今天）")
    p.set_defaults(func=cmd_latest)

    p = sub.add_parser("backfill", help="补档指定日期（作者页按日期匹配）")
    p.add_argument("--dates", nargs="*", default=[], help="YYYY-MM-DD ...")
    p.set_defaults(func=cmd_backfill)

    p = sub.add_parser("summary", help="生成近N日机构策略汇总")
    p.add_argument("--window", type=int, default=5)
    p.add_argument("--date", default="", help="窗口截止日 YYYY-MM-DD（默认今天）")
    p.set_defaults(func=cmd_summary)

    p = sub.add_parser("status", help="查看归档状态")
    p.set_defaults(func=cmd_status)

    a = ap.parse_args()
    if not getattr(a, "func", None):
        ap.print_help()
        return 1
    return a.func(a)


if __name__ == "__main__":
    sys.exit(main())
