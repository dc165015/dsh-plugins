"""盘前纪要抓取（eve 侧，2026-12-24 S12/AUD3 自 学习/dev/code/盘前纪要.py 迁入）：韭研公社《X月X日盘前纪要》 + 韭研用户版《盘前》 + 豆包《A股早间内参》

盘前消息里通常已经列好「催化事件 + 相关标的」，开盘前先拿来做种子：
  - 热点事件 → themes（题材名 → 股票名）
  - 公告精选 → notices（公司 + 内容）
产物 盘前纪要.json，供 8898 面板/工作台展示，也可作为当日事件预置。

用法（eve 侧；`D:\股票\学习\dev\code\盘前纪要.py` 已改转发垫片，dev 兜底仍可调）：
  python premarket.py                      # 单次抓今天（写 学习/盘前纪要.json + 盘前事件.json）
  python premarket.py 2026-12-04           # 单次抓指定日
  python premarket.py --collect a          # A 窗 07:55–08:10（韭研+用户版，每 2 分缺谁补谁）
  python premarket.py --collect b          # B 窗 09:00–09:15（豆包）
  python premarket.py --collect auto       # 按当前时刻选窗；08:11–08:59 不采
  --interval 120  --date YYYY-MM-DD  --now HH:MM  --once
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import sys
import urllib.request
import time
from datetime import datetime

BASE = r"D:\股票\学习"
OUT = os.path.join(BASE, "盘前纪要.json")
USER_PAGE = "https://www.jiuyangongshe.com/u/4df747be1bf143a998171ef03559b517"
DOUBAO = "https://4kvh2r8chnv8r.doubao.link/app/app_17kh8fehf2n/{date}"
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/122.0 Safari/537.36"}


def get(url: str, timeout: int = 25) -> str:
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA),
                                  timeout=timeout).read().decode("utf-8", "replace")


def unescape_html(s: str) -> str:
    return (s.replace("\\u003C", "<").replace("\\u003E", ">").replace("\\u002F", "/")
             .replace("\\n", "\n").replace('\\"', '"').replace("\\u0026", "&")
             .replace("\\u003D", "=").replace("\\u0022", '"'))


def to_lines(html: str) -> list:
    txt = re.sub(r"<[^>]+>", "\n", unescape_html(html)).replace("&nbsp;", " ")
    out = [re.sub(r"\s+", " ", x).strip() for x in txt.split("\n")]
    return [x for x in out if x]


def find_jiuyan_article(date: str) -> tuple:
    """在作者主页找当天（或最近）的《X月X日盘前纪要》"""
    html = get(USER_PAGE)
    links = re.findall(r'href="(/a/[0-9a-z]+)"', html)
    md = datetime.strptime(date, "%Y-%m-%d")
    want = f"{md.month}月{md.day}日盘前纪要"
    seen = []
    for href in dict.fromkeys(links):
        try:
            page = get("https://www.jiuyangongshe.com" + href)
        except Exception:      # noqa: BLE001
            continue
        m = re.search(r"<title>([^<]*)</title>", page)
        title = (m.group(1) if m else "").replace("-韭研公社", "").strip()
        if "盘前纪要" not in title:
            continue
        seen.append(title)
        if title.startswith(want):
            return title, page, True
    # 没有当天的：返回最近一篇，但标记 matched=False，让上层继续重试
    fallback_page = ""
    if seen:
        idx = 0
        for href in dict.fromkeys(links):
            try:
                pg = get("https://www.jiuyangongshe.com" + href)
            except Exception:      # noqa: BLE001
                continue
            if "盘前纪要" in (re.search(r"<title>([^<]*)</title>", pg).group(1)
                              if re.search(r"<title>([^<]*)</title>", pg) else ""):
                fallback_page = pg
                break
            idx += 1
    return (seen[0] if seen else ""), fallback_page, False


STOCK_SPLIT = re.compile(r"[、，,]")


def looks_like_stocks(parts: list) -> bool:
    if not parts or len(parts) > 12:
        return False
    for p in parts:
        p = p.strip()
        if not p or len(p) > 8:
            return False
        if not re.match(r"^[\u4e00-\u9fa5A-Za-z0-9*]+$", p):
            return False
    return True


def _para_text(segs: list, cap: int = 300) -> str:
    """一节正文碎片 → 一段：去 "1"+"、" 这类序号碎片与 No.x；按句号截到 cap 字内。"""
    out, i, n = [], 0, len(segs)
    while i < n:
        s = str(segs[i]).strip()
        if not s:
            i += 1
            continue
        if (re.fullmatch(r"\d{1,2}", s) and i + 1 < n
                and str(segs[i + 1]).lstrip().startswith("、")):
            rest = str(segs[i + 1]).lstrip()[1:].strip()
            if rest:
                out.append(rest)
            i += 2
            continue
        if re.fullmatch(r"[、]+", s) or s.startswith("No."):
            i += 1
            continue
        out.append(s)
        i += 1
    txt = "".join(out).strip()
    if len(txt) > cap:
        cut = txt[:cap]
        k = max(cut.rfind(c) for c in "。！？；")
        txt = cut[:k + 1] if k >= 0 else cut
    return txt


def parse_jiuyan(lines: list) -> dict:
    """解析：盘前热点事件（主题：标的列表 + 本节正文 text） + 公告精选（公司：内容）"""
    hot, notice = [], []
    try:
        start = next(i for i, x in enumerate(lines) if "盘前热点" in x)
    except StopIteration:
        start = 0
    end = next((i for i, x in enumerate(lines) if "公告精选" in x), len(lines))

    section, segs, members = "", [], []

    def _close() -> None:
        t = _para_text(([section] if section else []) + segs) if segs else ""
        for it in members:
            it["text"] = t
        segs.clear()
        members.clear()

    for i in range(start, end):
        x = lines[i]
        m = re.match(r"^([一二三四五六七八九十]+)、(.{2,40})$", x)
        if m:
            _close()
            section = m.group(2).strip()
            continue
        if "：" in x or ":" in x:
            head, tail = re.split(r"[：:]", x, 1)
            parts = [p for p in STOCK_SPLIT.split(tail) if p.strip()]
            if head and len(head) <= 12 and looks_like_stocks(parts):
                it = {"section": section, "theme": head.strip(),
                      "stocks": [p.strip() for p in parts], "text": ""}
                hot.append(it)
                members.append(it)
                continue
        segs.append(x)
    _close()

    if end < len(lines):
        cur = ""
        for x in lines[end:end + 400]:
            m = re.match(r"^([一二三四五六七八九十]+)、(.{2,30})$", x)
            if m:
                cur = m.group(2).strip()
                continue
            if "：" in x or ":" in x:
                head, tail = re.split(r"[：:]", x, 1)
                if 2 <= len(head) <= 8 and len(tail) >= 8 and not tail.startswith("//"):
                    notice.append({"group": cur, "stock": head.strip(),
                                   "text": tail.strip()[:200]})
    return {"hot": hot, "notice": notice[:40]}


def parse_doubao(date: str) -> dict:
    try:
        html = get(DOUBAO.format(date=date))
    except Exception:      # noqa: BLE001
        return {"hot": [], "chain": [], "edition": "", "note": "豆包页取不到"}
    _h = hashlib.md5(html.encode("utf-8", "ignore")).hexdigest()[:12]
    lines = to_lines(html)
    # 豆包页面不是按日期区分的（同一 URL 总给最新一期），所以要自己识别是哪天的早参
    edition = ""
    # 新版页面标题是「A股早间内参 2026-12-08 开盘前版」，不再有「12月7日 ·」这种行
    for x in lines[:200]:
        mm = re.search(r"早间内参\s*(20\d{2})-(\d{1,2})-(\d{1,2})", x) \
            or re.search(r"数据基准\s*(20\d{2})-(\d{1,2})-(\d{1,2})", x)
        if mm:
            edition = f"{int(mm.group(2))}月{int(mm.group(3))}日"
            break
    if not edition:
        for x in lines[:400]:
            mm = re.search(r"(\d{1,2})月(\d{1,2})日", x)
            if mm:
                edition = f"{int(mm.group(1))}月{int(mm.group(2))}日"
                break
    chain = parse_doubao_chain(html)
    hot = []
    try:
        i = next(k for k, x in enumerate(lines) if "今日核心热点" in x)
    except StopIteration:
        return {"hot": [], "chain": chain, "edition": edition, "note": "没找到「今日核心热点」"}
    for x in lines[i:i + 60]:
        if re.match(r"^0[1-9]$", x):
            continue
        if len(x) >= 6 and not x.startswith("条 ·"):
            hot.append(x[:60])
        if len(hot) >= 5:
            break
    return {"hot": hot, "chain": chain, "edition": edition, "hash": _h, "note": ""}


def name_to_code() -> dict:
    """股票名 → 代码（通达信 infoharbor）"""
    fp = r"D:\通达信\通达信AI测试版v7.82_20261127\T0002\hq_cache\infoharbor_ex.code"
    out = {}
    try:
        txt = open(fp, "rb").read().decode("gbk", "replace")
    except OSError:
        return out
    for ln in txt.splitlines():
        p = ln.split("|")
        if len(p) >= 2 and len(p[0]) == 6 and p[0].isdigit():
            nm = p[1].strip().replace(" ", "")
            if nm:
                out.setdefault(nm, p[0])
    return out


# ============ 韭研用户《X.X盘前》汇总（板块催化 + 标的） ============
UP_USER = "https://www.jiuyangongshe.com/u/ea6d8b53d94e4653b574abc37a755506"


def _nuxt_content(page: str) -> str:
    """从 window.__NUXT__ 里抠出 content 字段并还原 unicode 转义"""
    m = re.search(r'content:"(.*?)",\s*[a-zA-Z_]+:', page, re.S)
    if not m:
        return ""
    raw = m.group(1)
    raw = re.sub(r"\\u([0-9a-fA-F]{4})", lambda x: chr(int(x.group(1), 16)), raw)
    return raw.replace('\\"', '"').replace("\\n", "\n")


def _lines_of(html: str) -> list:
    t = re.sub(r"<[^>]+>", "\n", html or "")
    t = t.replace("&nbsp;", " ").replace("&amp;", "&")
    return [x.strip() for x in t.split("\n") if x.strip()]


def _is_stock_line(l: str) -> bool:
    """标的行判定：按顿号/逗号/句号切开后，绝大多数是「短名字」

    文章里常出现「…等。北京人力、外服控股、…」这种跨句拼接，
    所以不能简单按「含句号就否掉」，要看名字占比。
    """
    toks = [x.strip() for x in re.split(r"[、，。；,]", l) if x.strip()]
    if len(toks) < 4:
        return False
    good = sum(1 for x in toks
               if 2 <= len(x) <= 9 and re.match(r"^[\u4e00-\u9fa5A-Za-z0-9*\-]+$", x))
    return good / len(toks) >= 0.7


def _stocks_of(l: str) -> list:
    out = []
    for x in re.split(r"[、，。；,]", l):
        x = re.sub(r"等[。.]?$", "", x.strip())
        if 2 <= len(x) <= 10 and re.match(r"^[\u4e00-\u9fa5A-Za-z0-9*\-]+$", x):
            out.append(x)
    return out


def parse_user_premarket(date: str) -> dict:
    """当天《X.X盘前:…核心概念梳理》：板块 → 催化 → 标的"""
    md = datetime.strptime(date, "%Y-%m-%d")
    tags = [f"{md.month}.{md.day}盘前", f"{md.month}-{md.day:02d}盘前",
            f"{md.month}月{md.day}日", f"{md.month}.{md.day}"]
    try:
        html = get(UP_USER)
    except Exception:      # noqa: BLE001
        return {"title": "", "matched": False, "sections": [], "note": "用户页取不到"}
    for href in list(dict.fromkeys(re.findall(r'href="(/a/[0-9a-z]+)"', html)))[:12]:
        try:
            page = get("https://www.jiuyangongshe.com" + href)
        except Exception:      # noqa: BLE001
            continue
        m = re.search(r"<title>([^<]*)</title>", page)
        title = (m.group(1) if m else "").replace("-韭研公社", "").strip()
        if "盘前" not in title or not any(t in title for t in tags):
            continue
        lines = _lines_of(_nuxt_content(page))
        sections, cur = [], None
        started = False
        for ln in lines:
            if "题材发酵事件" in ln:
                started = True
                continue
            if not started:
                continue
            if re.match(r"^二、|^二\.", ln):
                break
            if ln.startswith("▶") or ln.startswith("一、"):
                continue
            # 板块名：短、无标点、无顿号
            if (len(ln) <= 10 and "。" not in ln and "、" not in ln
                    and not ln.startswith("\u201c") and not ln.endswith("：")):
                cur = {"theme": ln, "catalyst": "", "stocks": []}
                sections.append(cur)
                continue
            if cur is None:
                continue
            if _is_stock_line(ln):
                for s0 in _stocks_of(ln):
                    if s0 not in cur["stocks"]:
                        cur["stocks"].append(s0)
            elif not cur["stocks"]:
                cur["catalyst"] += ln
        sections = [x for x in sections if x["stocks"]]
        for x in sections:
            x["catalyst"] = (x.get("catalyst") or "")[:300]
        return {"title": title, "url": "https://www.jiuyangongshe.com" + href,
                "matched": True, "sections": sections, "note": ""}
    return {"title": "", "matched": False, "sections": [], "note": "当日未发布"}


# 「驱动/逻辑」列里既有催化句，也有盘面反应描述（跌停/-18.96%/封板…）
_REACT_WORDS = ("涨停", "跌停", "封板", "炸板", "领涨", "领跌", "涨超", "跌超",
                "补跌", "补涨", "净卖", "净买", "机构净", "回撤", "换手", "量能", "缩量", "放量",
                "走强", "走弱", "大涨", "大跌", "涨幅", "跌幅", "回落", "反弹",
                "活跃", "异动", "拉升", "震荡", "收涨", "收跌", "连板", "首板")
_CAT_WORDS = ("政策", "法案", "规划", "发布", "落地", "获批", "中标", "订单",
              "涨价", "提价", "紧缺", "断供", "扩产", "量产", "签约", "合作",
              "立项", "试点", "新规", "补贴", "大会", "招标", "突破", "管制",
              "豁免", "限制", "出口", "进口", "标准", "投产", "并购", "重组")


def pick_event_title(logic: str, event: str, tag: str = "") -> str:
    """从「驱动/逻辑」里挑一句像催化的当事件标题

    原来的实现直接取第一句，遇到「盛剑科技跌停、茂莱光学-18.96%」这种
    盘面反应就会把反应写成催化标题。这里改成按词打分挑句。
    """
    clauses = [x.strip() for x in re.split(r"[，,。；;]", str(logic or "")) if x.strip()]
    best, best_sc = "", -99
    for c in clauses:
        sc = 0
        if any(k in c for k in _CAT_WORDS):
            sc += 3
        if any(k in c for k in _REACT_WORDS):
            sc -= 4
        if re.search(r"[+-]\d+(\.\d+)?%", c):
            sc -= 4                     # 「-18.96%」这种是行情，不是催化
        if len(c) >= 8:
            sc += 1
        if sc > best_sc:
            best, best_sc = c, sc
    if best and best_sc >= 3:          # 必须真的命中催化动作词
        return best[:24]
    # 没有一句像催化：直接用环节名，别把反应/标签拼进标题
    tg = str(tag or "")
    if tg and not any(k in tg for k in _REACT_WORDS) and not re.search(r"[+-]\d+(\.\d+)?%", tg):
        return f"{event}（{tg}）"[:24]
    return str(event)[:24]


def write_premarket_events(doc: dict) -> int:
    """盘前热点 → 股池事件（开盘前就能在星图/面板里看到这些票的归属）"""
    nm2c = name_to_code()
    events, miss = [], []
    for c0 in ((doc.get("doubao") or {}).get("chain") or []):
        codes = []
        for s0 in c0.get("stocks") or []:
            c = nm2c.get(s0.replace(" ", ""))
            if c:
                codes.append(c)
            else:
                miss.append(s0)
        # 催化事件标题在「驱动/逻辑」列，但那一列也可能是盘面反应 → 按词挑句
        _title = pick_event_title(c0.get("logic") or "", c0["event"], c0.get("tag", ""))
        if codes:
            events.append({"title": _title, "codes": codes,
                           "section": c0["event"], "tag": c0.get("tag", ""),
                           "logic": c0.get("logic", "")})
    for h in (doc.get("jiuyan") or {}).get("hot") or []:
        codes = []
        for s0 in h.get("stocks") or []:
            c = nm2c.get(s0.replace(" ", ""))
            if c:
                codes.append(c)
            else:
                miss.append(s0)
        if codes:
            events.append({"title": h["theme"], "codes": codes,
                           "section": h.get("section", "")})
    for sec in ((doc.get("user_pre") or {}).get("sections") or []):
        codes = []
        for s0 in sec.get("stocks") or []:
            c = nm2c.get(s0.replace(" ", ""))
            if c:
                codes.append(c)
            else:
                miss.append(s0)
        if codes:
            events.append({"title": sec["theme"], "codes": codes,
                           "section": "韭研用户盘前",
                           "logic": (sec.get("catalyst") or "")[:120]})
    out = os.path.join(BASE, "盘前事件.json")
    json.dump({"date": doc.get("date"), "generated": doc.get("generated"),
               "fetched_by": doc.get("fetched_by") or "eve",
               "events": events, "miss": miss[:20]},
              open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    return len(events)


def parse_doubao_chain(html: str) -> list:
    """解析「产业链与 A 股映射表」——它是一张 table.chain-tbl

    列：产业链环节 | 驱动/逻辑 | A股代表 | 观察标签 | 验证指标 | 风险 | 关联热点
    环节名就是精简过的催化事件标题，A 股代表就是标的
    （早期按文本行切会错位，因为单元格里有换行）
    """
    # 注意：直接搜 chain-tbl 会命中 <style> 里的 CSS 定义，要先用章节标题定位
    sec = html.find("产业链与")
    if sec < 0:
        sec = html.find("chain-tbl")
    t0 = html.find("<table", sec)
    if t0 < 0:
        return []
    seg = html[t0:html.find("</table>", t0) + 8]
    rows = []
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", seg, re.S):
        tds = re.findall(r"<td[^>]*>(.*?)</td>", tr, re.S)
        if len(tds) < 7:
            continue
        cells = []
        for c in tds:
            c = re.sub(r"<[^>]+>", "", c)
            c = re.sub(r"\s+", " ", c).strip()
            cells.append(c)
        event, logic, stocks, tag, watch, risk, hot = cells[:7]
        names = [y.strip() for y in re.split(r"[、，,]", stocks) if y.strip()]
        names = [y.replace("等", "").strip() for y in names if 0 < len(y.strip()) <= 8]
        if event and names:
            rows.append({"event": event, "logic": logic, "stocks": names,
                         "tag": tag, "watch": watch, "risk": risk, "hot": hot})
    return rows


def _arg_date() -> str:
    for a in sys.argv[1:]:
        if re.match(r"^\d{4}-\d{2}-\d{2}$", a):
            return a
    return datetime.now().strftime("%Y-%m-%d")


def main() -> int:
    date = _arg_date()
    title, page, jy_match = find_jiuyan_article(date)
    jy = parse_jiuyan(to_lines(page)) if page else {"hot": [], "notice": []}
    db = parse_doubao(date)
    up = parse_user_premarket(date)
    # 两个来源各自是否拿到内容：拿到才允许停止重试
    jy_ok = bool(jy_match and title and jy["hot"])
    _md = datetime.strptime(date, "%Y-%m-%d")
    _want = f"{_md.month}月{_md.day}日"
    _prev_hash = ""
    try:
        _prev_hash = str((json.load(open(OUT, encoding="utf-8")).get("doubao") or {})
                         .get("hash") or "")
    except (OSError, ValueError):
        _prev_hash = ""
    db_match = ((db.get("edition") or "") == _want
                or bool(_prev_hash and db.get("hash") and db["hash"] != _prev_hash))
    db_ok = bool(db.get("hot") or db.get("chain")) and db_match
    doc = {
        "date": date,
        "generated": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "fetched_by": "eve",
        "jiuyan_ok": jy_ok,
        "doubao_ok": db_ok,
        "user_ok": bool(up.get("matched")),
        "user_pre": up,
        "jiuyan": {"title": title, "matched": jy_match,
                   "hot": jy["hot"], "notice": jy["notice"]},
        "doubao": db,
        "themes": {},
    }
    for h in jy["hot"]:
        doc["themes"].setdefault(h["theme"], [])
        for s in h["stocks"]:
            if s not in doc["themes"][h["theme"]]:
                doc["themes"][h["theme"]].append(s)
    tmp = OUT + ".tmp"
    json.dump(doc, open(tmp, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    os.replace(tmp, OUT)
    print(f"韭研：{title or '（未发布）'}｜热点 {len(jy['hot'])} 组"
          f"｜公告 {len(jy['notice'])} 条｜{'OK' if jy_ok else '待重试'}")
    print(f"用户版盘前：{up.get('title') or '（未发布）'}｜板块 {len(up.get('sections') or [])} 个")
    print(f"豆包：核心热点 {len(db['hot'])} 条｜产业链 {len(db.get('chain') or [])} 行"
          f"｜版本 {db.get('edition') or '未知'}｜{'OK' if db_ok else '待重试'}")
    if jy_ok or db_ok or up.get("matched"):
        _n = write_premarket_events(doc)
        print(f"盘前事件：{_n} 条（写 盘前事件.json）")
    else:
        # 两个来源都还是旧的：不要拿昨天的纪要生成今天的事件
        print("盘前事件：两路都未发布今日版本，跳过生成（保留上一份）")
    for h in jy["hot"][:8]:
        print(f"  {h['theme']}：{'、'.join(h['stocks'][:6])}")
    return 0


STATE = os.path.join(BASE, "eve", "盘前采集状态.jsonl")
WIN_A = (7 * 60 + 55, 8 * 60 + 10)
WIN_B = (9 * 60, 9 * 60 + 15)


def _hm(now_arg: str = "") -> int:
    if now_arg:
        h, m = now_arg.split(":")
        return int(h) * 60 + int(m)
    t0 = datetime.now()
    return t0.hour * 60 + t0.minute


def _state(rec: dict) -> None:
    try:
        os.makedirs(os.path.dirname(STATE), exist_ok=True)
        with open(STATE, "a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")
    except OSError:
        pass


def _flags(date: str) -> tuple:
    """读回 盘前纪要.json 三源状态；date 不匹配 → 全 False。"""
    try:
        d = json.load(open(OUT, encoding="utf-8"))
    except (OSError, ValueError):
        return (False, False, False)
    if str(d.get("date")) != date:
        return (False, False, False)
    return (bool(d.get("jiuyan_ok")), bool(d.get("user_ok")), bool(d.get("doubao_ok")))


def collect(mode: str, date: str, interval: int = 120, now_arg: str = "",
            once: bool = False) -> int:
    """窗口采集：A 07:55–08:10 韭研+用户版 / B 09:00–09:15 豆包 / 08:11–08:59 不采。

    每轮先跑 main()（三源都抓一次），判窗内是否齐：a = jiuyan_ok 且 user_ok；b = doubao_ok。
    窗末仍不齐 → 打印状态、返回 0（不报错、旧文件留）；--now/--once 只跑一轮不循环。
    """
    n = 0
    while True:
        n += 1
        hm = _hm(now_arg)
        if mode == "auto":
            if WIN_A[1] <= hm < WIN_B[0]:
                print(f"盘前采集：{hm // 60:02d}:{hm % 60:02d} 在 08:11–08:59，按规则不采")
                return 0
            win = "a" if hm < WIN_B[0] else "b"
        else:
            win = mode
        lo, hi = WIN_A if win == "a" else WIN_B
        if hm >= hi:
            print(f"盘前采集：{hm // 60:02d}:{hm % 60:02d} 已过 {win} 窗末"
                  f"（{hi // 60:02d}:{hi % 60:02d}），不采")
            return 0
        if hm < lo:
            if once or now_arg:
                print(f"盘前采集：{hm // 60:02d}:{hm % 60:02d} 未到 {win} 窗起点"
                      f"（{lo // 60:02d}:{lo % 60:02d}），不采")
                return 0
            wait = max(1, (lo - hm) * 60 - datetime.now().second)
            print(f"[{datetime.now():%H:%M:%S}] 未到 {win} 窗起点，等 {wait}s")
            time.sleep(wait)
            continue
        print(f"[{datetime.now():%H:%M:%S}] 盘前采集 {win} 窗 第 {n} 次")
        try:
            main()
        except Exception as e:      # noqa: BLE001
            print(f"盘前采集：main() 异常 {e!r}（旧版保留）")
        jy, up, db = _flags(date)
        ok = (jy and up) if win == "a" else db
        _state({"ts": datetime.now().strftime("%Y-%m-%d %H:%M:%S"), "date": date,
                "mode": win, "attempt": n, "jiuyan_ok": jy, "user_ok": up,
                "doubao_ok": db, "ok": bool(ok)})
        if ok:
            print(f"盘前采集：{win} 窗齐 → 停")
            return 0
        if once or now_arg:
            print(f"盘前采集：{win} 窗未齐（--once/--now 只跑一轮）")
            return 0
        wait = max(1, min(interval, max(1, hi - hm)) * 60 - datetime.now().second)
        print(f"盘前采集：{win} 窗未齐，等 {wait}s 重试")
        time.sleep(wait)


def _cli() -> int:
    """无 --collect → 单次 main()；--collect a|b|auto → 窗口采集循环。"""
    argv = sys.argv[1:]
    if "--collect" not in argv:
        return main()
    mode, interval, now_arg, once, date0 = "auto", 120, "", False, ""
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == "--collect":
            if i + 1 < len(argv) and not argv[i + 1].startswith("--"):
                mode = argv[i + 1]
                i += 1
            i += 1
            continue
        if a in ("--interval", "--now", "--date") and i + 1 < len(argv):
            val = argv[i + 1]
            if a == "--interval":
                try:
                    interval = int(val)
                except ValueError:
                    interval = 120
            elif a == "--now":
                now_arg = val
            else:
                date0 = val
            i += 2
            continue
        if a == "--once":
            once = True
        i += 1
    if mode not in ("a", "b", "auto"):
        print(f"未知 --collect 模式 {mode!r}（a|b|auto）")
        return 2
    return collect(mode, date0 or _arg_date(), interval, now_arg, once)


if __name__ == "__main__":
    raise SystemExit(_cli())
