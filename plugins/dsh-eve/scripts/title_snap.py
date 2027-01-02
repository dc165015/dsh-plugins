# -*- coding: utf-8 -*-
"""I04②：当日 `_title` 快照留 3 版。

背景：事件归类_个股.json 的「当日异动原因」evidence 只存 title 文本，而源文件
（催化事件_盘中.json / 催化事件.json）每天被覆盖重写 → 次日无法回溯 = T88 报
「当日异动原因 ref 缺 27 条 / 事件催化缺 67 条」的根因。本脚本把当日 title 集合
按时间版本落盘，同日最多保留 3 版（超出滚动淘汰最旧）。

用法:
  python title_snap.py                    # 从 催化事件_盘中.json 取一版
  python title_snap.py --from=after       # 从 催化事件.json（盘后）
  python title_snap.py --from=art         # 从 事件归类_个股.json（主库落地态）
  python title_snap.py --list
写: D:\\股票\\学习\\_title快照\\YYYYMMDD\\vN_HHMMSS_<from>.json
"""
import hashlib
import json
import os
import sys
import datetime

BASE = r"D:\股票\学习"
SNAP_DIR = os.path.join(BASE, "_title快照")
SRC = {
    "after": (os.path.join(BASE, "催化事件.json"), "events"),
    "intraday": (os.path.join(BASE, "催化事件_盘中.json"), "events"),
    "art": (os.path.join(BASE, "事件归类_个股.json"), "stocks"),
}
KEEP = 3


def load(p, d=None):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return d


def build_index(kind="intraday", today=None):
    today = today or datetime.datetime.now()
    day = today.strftime("%Y-%m-%d")
    p, key = SRC[kind]
    d = load(p, {}) or {}
    idx = {"from": kind, "src_file": os.path.basename(p),
           "src_generated": d.get("generated") or d.get("updated") or "",
           "date": d.get("date") or day,
           "built_at": today.strftime("%Y-%m-%d %H:%M:%S"), "events": {}}
    if kind == "art":
        for code, s in (d.get("stocks") or {}).items():
            for e in (s.get("evidence") or []):
                if str(e.get("src")) != "当日异动原因":
                    continue
                if str(e.get("date") or "")[:10] != day:
                    continue
                ev = s.get("event") or ""
                idx["events"].setdefault(ev, []).append(
                    {"code": code, "name": s.get("name") or "", "title": e.get("text") or ""})
    else:
        for e in d.get(key) or []:
            t = (e.get("title") or "").strip()
            if not t:
                continue
            mem = [{"code": str(s.get("code")), "name": s.get("name") or "",
                    "title": s.get("title") or ""} for s in (e.get("stocks") or [])]
            idx["events"][t] = mem
    idx["n_events"] = len(idx["events"])
    idx["n_titles"] = sum(len(v) for v in idx["events"].values())
    idx["sha8"] = hashlib.sha256(
        json.dumps(idx["events"], ensure_ascii=False, sort_keys=True).encode("utf-8")
    ).hexdigest()[:8]
    return idx


def snap(kind="intraday"):
    idx = build_index(kind)
    day = idx["built_at"][:10].replace("-", "")
    d = os.path.join(SNAP_DIR, day)
    os.makedirs(d, exist_ok=True)
    have = sorted(f for f in os.listdir(d) if f.endswith(".json"))
    # 去重：同 sha8 在当日已有 → 不重复写
    for f in have:
        try:
            if (load(os.path.join(d, f), {}) or {}).get("sha8") == idx["sha8"]:
                print(f"[SKIP] 当日已有同内容快照 {f}（sha8 {idx['sha8']}）")
                return os.path.join(d, f)
        except Exception:
            pass
    name = f"v{len(have) + 1}_{idx['built_at'][11:].replace(':', '')}_{kind}.json"
    p = os.path.join(d, name)
    with open(p, "w", encoding="utf-8") as f:
        json.dump(idx, f, ensure_ascii=False, indent=1)
    print(f"[SNAP] {p}（{idx['n_events']} 事件 / {idx['n_titles']} 条 title，sha8 {idx['sha8']}）")
    # 滚动淘汰：同期保留最新 KEEP 版
    files = sorted(f for f in os.listdir(d) if f.endswith(".json"))
    while len(files) > KEEP:
        old = os.path.join(d, files.pop(0))
        os.remove(old)
        print(f"[ROTATE] 淘汰最旧 {os.path.basename(old)}")
    return p


def listing():
    if not os.path.isdir(SNAP_DIR):
        print("[EMPTY] 无快照目录")
        return
    for day in sorted(os.listdir(SNAP_DIR)):
        d = os.path.join(SNAP_DIR, day)
        if not os.path.isdir(d):
            continue
        fs = sorted(f for f in os.listdir(d) if f.endswith(".json"))
        print(f"{day}: {len(fs)} 版")
        for f in fs:
            m = load(os.path.join(d, f), {}) or {}
            print(f"   {f}  events {m.get('n_events')} titles {m.get('n_titles')} "
                  f"src {m.get('src_file')}@{m.get('src_generated')}")


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if "--list" in argv:
        listing()
        return 0
    kind = "intraday"
    for a in argv:
        if a.startswith("--from="):
            kind = a.split("=", 1)[1] or "intraday"
    if kind not in SRC:
        print(f"[ERR] --from 只支持 {list(SRC)}")
        return 2
    snap(kind)
    return 0


if __name__ == "__main__":
    sys.exit(main())
