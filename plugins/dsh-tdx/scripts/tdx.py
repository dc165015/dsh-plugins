# -*- coding: utf-8 -*-
"""tdx — 通达信接口与指标开发 CLI（DSH 技能 tdx 的脚本层）。

子命令：
  env                     环境体检：安装目录 / 板块库 / 指标库 / TQ / 客户端
  block list/show/create/add/remove   自定义板块（文件直写，不需客户端）
  formula list/get/put    公式（需客户端 + TQ）
  formula stage           只生成「公式源 + 界面操作卡」，不动客户端
  tq ping                 TQ 连通性诊断
  data quote              用 TQ 取快照（需客户端）
  day FILE                解析通达信 .day 日线文件
  blk FILE                解析 .blk 板块文件

所有写入都会先备份；板块写入要求客户端已退出（客户端退出时会用内存覆盖 cfg）。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import struct
import subprocess
import sys
import time

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

MARKET = {"SH": 1, "SZ": 0, "BJ": 2}
SUFFIX = {1: "SH", 0: "SZ", 2: "BJ"}
REC_SIZE = 120
NAME_SIZE = 50
DEFAULT_CFG = "blocknew.cfg"
FENCE = chr(96) * 3

KNOWN_HOMES = [
    r"D:\通达信\通达信AI测试版v7.82_20261127",
    r"D:\通达信\TdxMPV V1.24++羽搧灵动版",
    r"D:\通达信\通达信专业研究版7.73x64(2026-08-04)",
    r"D:\通达信\通达信金融终端(开心果整合版)V2026X64",
]


def die(msg: str, code: int = 2) -> None:
    print("✗ " + msg)
    raise SystemExit(code)


def ok(msg: str) -> None:
    print("✓ " + msg)


def list_homes() -> list[str]:
    homes = []
    env = os.environ.get("TDX_HOME")
    if env:
        homes.append(env)
    for h in KNOWN_HOMES:
        if os.path.isdir(h):
            homes.append(h)
    root = r"D:\通达信"
    if os.path.isdir(root):
        for name in os.listdir(root):
            p = os.path.join(root, name)
            if os.path.isdir(p) and os.path.isdir(os.path.join(p, "T0002")) and p not in homes:
                homes.append(p)
    return [h for h in homes if os.path.isdir(os.path.join(h, "T0002"))]


def pick_home(name: str | None) -> str:
    homes = list_homes()
    if not homes:
        die("没找到通达信安装目录（可设 TDX_HOME 或 --home）")
    if name:
        for h in homes:
            if name.lower() in os.path.basename(h).lower():
                return h
        die("没有匹配的安装目录：" + name)
    for h in homes:
        if os.path.isdir(os.path.join(h, "T0002", "blocknew")):
            return h
    return homes[0]


def blocknew_dir(home: str) -> str:
    return os.path.join(home, "T0002", "blocknew")


def backup(path: str) -> str | None:
    if not os.path.exists(path):
        return None
    dst = path + ".bak_" + time.strftime("%Y%m%d_%H%M%S")
    shutil.copy2(path, dst)
    return dst


def read_cfg(home: str):
    p = os.path.join(blocknew_dir(home), DEFAULT_CFG)
    if not os.path.exists(p):
        return [], p
    data = open(p, "rb").read()
    recs = [data[i:i + REC_SIZE] for i in range(0, len(data) - len(data) % REC_SIZE, REC_SIZE)]
    out = []
    for r in recs:
        name = r[:NAME_SIZE].split(b"\x00")[0].decode("gbk", "replace").strip()
        bid = r[NAME_SIZE:].split(b"\x00")[0].decode("latin1", "replace").strip()
        if not name and not bid:
            continue
        out.append({"name": name, "id": bid, "raw": r})
    return out, p


def make_cfg_record(name: str, bid: str) -> bytes:
    nb = name.encode("gbk")
    ib = bid.encode("latin1")
    if len(nb) > NAME_SIZE:
        die("板块名过长（GBK 超过 %d 字节）：%s" % (NAME_SIZE, name))
    if len(ib) > REC_SIZE - NAME_SIZE:
        die("板块 ID 过长：%s" % bid)
    return nb + b"\x00" * (NAME_SIZE - len(nb)) + ib + b"\x00" * (REC_SIZE - NAME_SIZE - len(ib))


def parse_code(tok: str):
    t = str(tok).strip().upper().replace(" ", "")
    if not t:
        die("空代码")
    if "." in t:
        a, b = t.split(".", 1)
        if a in MARKET:
            suffix, code = a, b
        elif a in ("0", "1", "2"):
            suffix, code = SUFFIX[int(a)], b
        elif b in MARKET:
            suffix, code = b, a
        else:
            die("看不懂的代码：" + tok)
    elif t[:2] in MARKET and t[2:].isdigit():
        suffix, code = t[:2], t[2:]
    elif t.isdigit():
        code = t
        # 先判北交所（43/83/87/92 段），再判沪市 9 段（含 900 B 股）—— tdx-G14/G16
        if code.startswith(("43", "83", "87", "92")) or code.startswith(("4", "8")):
            suffix = "BJ"
        elif code.startswith(("6", "9", "5")):
            suffix = "SH"
        else:
            suffix = "SZ"
    else:
        die("看不懂的代码：" + tok)
    return MARKET[suffix], code.zfill(6)


def load_codes(args):
    toks = []
    if args.codes:
        for c in args.codes:
            toks.extend([x for x in str(c).replace("，", ",").split(",") if x.strip()])
    if args.file:
        for line in open(args.file, encoding="utf-8"):
            line = line.split("#")[0].strip()
            if not line:
                continue
            toks.extend([x for x in line.replace("，", ",").split(",") if x.strip()])
    codes, seen = [], set()
    for t in toks:
        m, c = parse_code(t)
        if (m, c) in seen:
            continue
        seen.add((m, c))
        codes.append((m, c))
    return codes


def read_blk(home: str, bid: str):
    p = os.path.join(blocknew_dir(home), bid + ".blk")
    if not os.path.exists(p):
        return []
    out = []
    for line in open(p, "rb").read().replace(b"\r\n", b"\n").split(b"\n"):
        line = line.strip()
        if len(line) < 7:
            continue
        if len(line) != 7 or chr(line[0]) not in "012":
            continue
        code = line[1:7].decode("ascii", "replace")
        if code.isdigit():
            out.append((int(chr(line[0])), code))
    return out


def write_blk(home: str, bid: str, codes) -> str:
    p = os.path.join(blocknew_dir(home), bid + ".blk")
    backup(p)
    body = "".join("%d%s\r\n" % (m, c) for m, c in codes)
    open(p, "wb").write(body.encode("ascii"))
    return p


def derive_id(name: str) -> str:
    ascii_ok = name.isascii() and all(ch.isalnum() for ch in name)
    if ascii_ok and 1 <= len(name) <= 10:
        return name.upper()
    return "U" + hashlib.md5(name.encode("gbk", "replace")).hexdigest()[:6].upper()


def find_block(recs, name: str):
    for r in recs:
        if r["name"] == name:
            return r
    low = name.lower()
    for r in recs:
        if r["name"].lower() == low:
            return r
    return None


def client_instances():
    """返回正在运行的 tdxw 进程：[{pid, path}]（path 可能为空）。"""
    ps = ("Get-Process tdxw -ErrorAction SilentlyContinue | "
          "ForEach-Object { \"$($_.Id)|$($_.Path)\" }")
    try:
        import locale
        enc = locale.getpreferredencoding(False) or "gbk"
        proc = subprocess.run(["powershell", "-NoProfile", "-Command", ps],
                              capture_output=True, timeout=25)
        raw = proc.stdout
        try:
            out = raw.decode("utf-8")
        except UnicodeDecodeError:
            out = raw.decode(enc, "replace")
    except Exception:
        return []
    rows = []
    for line in out.splitlines():
        line = line.strip()
        if "|" not in line:
            continue
        pid, path = line.split("|", 1)
        rows.append({"pid": pid.strip(), "path": path.strip()})
    return rows


def busy_for(home: str):
    """该安装目录下是否正有客户端在跑（其他安装不影响）。"""
    out = []
    for r in client_instances():
        p = r.get("path") or ""
        if p and os.path.normcase(os.path.dirname(p)) == os.path.normcase(home):
            out.append(r)
    return out


def pip_deps() -> str:
    try:
        import numpy
        import pandas
        return "numpy %s / pandas %s" % (numpy.__version__, pandas.__version__)
    except Exception as e:
        return "缺失：%s" % e


def cmd_env(args) -> None:
    homes = list_homes()
    print("== 通达信安装 ==")
    for h in homes:
        bn = blocknew_dir(h)
        cfg = os.path.join(bn, DEFAULT_CFG)
        recs, _ = read_cfg(h)
        print("• %s" % h)
        print("    T0002: %s | blocknew: %s | 板块 %d 个" % (
            os.path.isdir(os.path.join(h, "T0002")), os.path.isdir(bn), len(recs)))
        if os.path.exists(cfg):
            print("    blocknew.cfg: %d 字节" % os.path.getsize(cfg))
        pyq = os.path.join(h, "PYPlugins", "sys", "tqcenter.py")
        print("    TQ(tqcenter.py): %s" % ("有" if os.path.exists(pyq) else "无"))
        pri = os.path.join(h, "T0002", "PriGS.dat")
        if os.path.exists(pri):
            raw = open(pri, "rb").read()
            print("    PriGS.dat: %d 字节, DSH 明文 %d 处（多为 DSH_* 公式名；分组名不存明文）" % (len(raw), raw.count(b"DSH")))
        gsb = os.path.join(h, "T0002", "gs_bak")
        if os.path.isdir(gsb):
            files = sorted(os.listdir(gsb))[-3:]
            print("    gs_bak 最近: %s" % ", ".join(files))
    print("")
    print("== 客户端 ==")
    rows = client_instances()
    print("tdxw.exe 进程: %s" % (json.dumps(rows, ensure_ascii=False) if rows else "未运行"))
    print("")
    print("== Python ==")
    print("%s | %s" % (sys.version.split()[0], pip_deps()))
    print("")
    print("提示：写板块前必须退出客户端；写公式需客户端运行且 TQ 可用（tq ping 诊断）。")


def cmd_block_list(args) -> None:
    home = pick_home(args.home)
    recs, cfg = read_cfg(home)
    print("安装：%s" % home)
    print("%-14s %-8s %6s  %s" % ("板块名", "ID", "成分", "文件"))
    for r in sorted(recs, key=lambda x: x["name"]):
        members = read_blk(home, r["id"])
        print("%-14s %-8s %6d  %s" % (r["name"], r["id"], len(members), r["id"] + ".blk"))


def cmd_block_show(args) -> None:
    home = pick_home(args.home)
    recs, _ = read_cfg(home)
    r = find_block(recs, args.name)
    if not r:
        die("没有这个板块：" + args.name)
    members = read_blk(home, r["id"])
    print("板块 %s（id=%s）成分 %d 只：" % (r["name"], r["id"], len(members)))
    for m, c in members:
        print("  %s.%s" % (c, SUFFIX.get(m, "?")))


def _save_cfg(home: str, recs) -> str:
    p = os.path.join(blocknew_dir(home), DEFAULT_CFG)
    backup(p)
    data = b"".join(r.get("raw") or make_cfg_record(r["name"], r["id"]) for r in recs)
    tmp = p + ".tmp"
    open(tmp, "wb").write(data)
    os.replace(tmp, p)
    return p


def _write_block(home: str, name: str, codes, args) -> None:
    rows = busy_for(home)
    if rows and not getattr(args, "force", False):
        die("该安装的客户端正在运行（pid %s）。先退出通达信再写，否则退出时用内存覆盖 cfg（确认要写入加 --force）"
            % ",".join(x["pid"] for x in rows))
    recs, _ = read_cfg(home)
    r = find_block(recs, name)
    if r is None:
        bid = getattr(args, "id", None) or derive_id(name)
        if any(x["id"] == bid for x in recs):
            die("板块 ID 已被占用：%s（用 --id 指定别的）" % bid)
        recs.append({"name": name, "id": bid})
        _save_cfg(home, recs)
        ok("新建板块记录：%s（id=%s）" % (name, bid))
    else:
        bid = r["id"]
        ok("板块已存在：%s（id=%s），覆盖成分" % (name, bid))
    p = write_blk(home, bid, codes)
    ok("已写入 %s：%d 只" % (p, len(codes)))
    back = read_blk(home, bid)
    print("回读校验：%d 只 %s" % (len(back), "一致" if back == codes else "不一致！"))


def cmd_block_create(args) -> None:
    home = pick_home(args.home)
    codes = load_codes(args)
    if args.with_indices:
        extra = load_codes(argparse.Namespace(codes=args.with_indices, file=None))
        codes = codes + [c for c in extra if c not in codes]
    if not codes:
        die("没有成分股（--codes 或 --file）")
    _write_block(home, args.name, codes, args)


def cmd_block_add(args) -> None:
    home = pick_home(args.home)
    recs, _ = read_cfg(home)
    r = find_block(recs, args.name)
    if not r:
        die("板块不存在，用 block create 先建：" + args.name)
    codes = read_blk(home, r["id"])
    for c in load_codes(args):
        if c not in codes:
            codes.append(c)
    _write_block(home, args.name, codes, args)


def cmd_block_remove(args) -> None:
    home = pick_home(args.home)
    recs, _ = read_cfg(home)
    r = find_block(recs, args.name)
    if not r:
        die("板块不存在：" + args.name)
    codes = read_blk(home, r["id"])
    drop = set(load_codes(args))
    keep = [c for c in codes if c not in drop]
    _write_block(home, args.name, keep, args)


def cmd_block_push(args) -> None:
    """通过客户端 MCP 推送成分（立即生效，不需要重启客户端）。"""
    home = pick_home(args.home)
    recs, _ = read_cfg(home)
    r = find_block(recs, args.name)
    if not r:
        die("板块不存在：" + args.name)
    codes = load_codes(args)
    if not codes:
        die("没有成分（--codes/--file）")
    syms = ["%s.%s" % (c, SUFFIX[m]) for m, c in codes]
    url = require_mcp(None)
    res = mcp_call(url, "send_user_block", {"block_code": r["id"], "stock_list": syms, "show": 0})
    ok("send_user_block -> %s" % json.dumps(res, ensure_ascii=False)[:300])
    back = mcp_call(url, "get_stock_list_in_sector", {"block_code": r["id"], "block_type": 0, "list_type": 0})
    print("回读板块成员：%s" % json.dumps(back, ensure_ascii=False)[:400])


def cmd_block_sectors(args) -> None:
    url = require_mcp(None)
    res = mcp_call(url, "get_user_sector", {})
    items = res.get("Value", []) if isinstance(res, dict) else (res or [])
    print("客户端自定义板块 %d 个：" % len(items))
    for it in items:
        print("  %-8s %s" % (it.get("Code"), it.get("Name")))


def cmd_block_verify(args) -> None:
    home = pick_home(args.home)
    recs, cfg = read_cfg(home)
    bad = 0
    print("安装：%s" % home)
    print("%-14s %-8s %6s %8s  %s" % ("板块名", "ID", "成分", "字节", "状态"))
    for r in sorted(recs, key=lambda x: x["name"]):
        p = os.path.join(blocknew_dir(home), r["id"] + ".blk")
        members = read_blk(home, r["id"])
        size = os.path.getsize(p) if os.path.exists(p) else -1
        special = 0
        if os.path.exists(p):
            for line in open(p, "rb").read().replace(b"\r\n", b"\n").split(b"\n"):
                line = line.strip()
                if line and (len(line) != 7 or chr(line[0]) not in "012" or not line[1:7].isdigit()):
                    special += 1
        status = "ok"
        if not os.path.exists(p):
            status = "缺 .blk"
            bad += 1
        elif special:
            status = "特殊行 %d（非股票记录）" % special
        print("%-14s %-8s %6d %8d  %s" % (r["name"], r["id"], len(members), size, status))
    print("\ncfg %d 条 × %d 字节 = %d 字节（实际 %d）" % (len(recs), REC_SIZE, len(recs) * REC_SIZE, os.path.getsize(cfg)))
    if bad:
        die("发现 %d 个不一致" % bad, 1)
    ok("全部一致")


def cmd_block_delete(args) -> None:
    home = pick_home(args.home)
    recs, _ = read_cfg(home)
    r = find_block(recs, args.name)
    if not r:
        die("板块不存在：" + args.name)
    rows = busy_for(home)
    if rows and not args.force:
        die("该安装的客户端正在运行，先退出再删（加 --force 强制）")
    keep = [x for x in recs if x["id"] != r["id"]]
    _save_cfg(home, keep)
    p = os.path.join(blocknew_dir(home), r["id"] + ".blk")
    if os.path.exists(p):
        backup(p)
        os.remove(p)
    ok("已删除板块 %s（id=%s）" % (r["name"], r["id"]))


STRATEGY_ORDER = ["Name", "Path", "Note", "Last", "New", "Modify",
                  "Kind", "Lang", "Sys", "AutoRun", "Runs"]


def strategy_cfg(home: str) -> str:
    return os.path.join(home, "PYPlugins", "py_strategy.cfg")


def parse_strategy_cfg(path: str):
    import re as _re
    raw = open(path, "rb").read().decode("gbk", "replace")
    entries, num = {}, 0
    for line in raw.splitlines():
        line = line.rstrip("\r")
        if line.startswith("Num="):
            try:
                num = int(line[4:])
            except ValueError:
                pass
            continue
        m = _re.match(r"^(\w+?)(\d+)=(.*)$", line)
        if m:
            entries.setdefault(int(m.group(2)), {})[m.group(1)] = m.group(3)
    return entries, num


def write_strategy_cfg(path: str, entries) -> None:
    body = "[Strategy]\r\n" + "Num=%d\r\n" % len(entries)
    for i in sorted(entries):
        for k in STRATEGY_ORDER:
            body += "%s%d=%s\r\n" % (k, i, entries[i].get(k, ""))
    body += "[Writer]\r\npath=\r\n"
    open(path, "wb").write(body.encode("gbk"))


def cmd_strategy_list(args) -> None:
    home = pick_home(args.home)
    path = strategy_cfg(home)
    if not os.path.exists(path):
        die("没有 py_strategy.cfg：" + path)
    entries, num = parse_strategy_cfg(path)
    print("安装：%s\nNum=%d，实际条目 %d" % (home, num, len(entries)))
    for i in sorted(entries):
        e = entries[i]
        print("  %d: %-18s Path=%-24s Kind=%s AutoRun=%s" % (
            i, e.get("Name", ""), e.get("Path", ""), e.get("Kind", ""), e.get("AutoRun", "")))


def cmd_strategy_install(args) -> None:
    home = pick_home(args.home)
    rows = busy_for(home)
    if rows and not args.force:
        die("该安装的客户端正在运行，先退出再改 py_strategy.cfg（运行时会被重写）")
    src = os.path.abspath(args.file)
    if not os.path.exists(src):
        die("策略文件不存在：" + src)
    user = os.path.join(home, "PYPlugins", "user")
    os.makedirs(user, exist_ok=True)
    base = os.path.basename(src)
    dst = os.path.join(user, base)
    if not getattr(args, "no_copy", False):
        shutil.copy2(src, dst)
    elif not os.path.exists(dst):
        die("--no-copy 但目标不存在：" + dst)
    path = strategy_cfg(home)
    backup(path)
    entries, _ = parse_strategy_cfg(path)
    now = time.strftime("%m-%d %H:%M:%S")
    idx = max(entries) + 1 if entries else 0
    for i in sorted(entries):
        if entries[i].get("Path") == base:
            idx = i
            break
    entries[idx] = {"Name": args.name, "Path": base, "Note": "", "Last": "",
                    "New": now, "Modify": now, "Kind": "1", "Lang": "0",
                    "Sys": "0", "AutoRun": str(args.autoload), "Runs": "0"}
    write_strategy_cfg(path, entries)
    back, _ = parse_strategy_cfg(path)
    ok("已注册策略 %s（Path=%s, AutoRun=%s），cfg 条目 %d" % (args.name, base, args.autoload, len(back)))


def cmd_strategy_uninstall(args) -> None:
    home = pick_home(args.home)
    rows = busy_for(home)
    if rows and not args.force:
        die("该安装的客户端正在运行，先退出再改 cfg")
    path = strategy_cfg(home)
    entries, _ = parse_strategy_cfg(path)
    keep = {i: e for i, e in entries.items() if e.get("Name") != args.name}
    if len(keep) == len(entries):
        die("没有这个策略：" + args.name)
    backup(path)
    write_strategy_cfg(path, keep)
    ok("已移除策略 %s，剩余 %d 条" % (args.name, len(keep)))


# ---------------------------------------------------------------- 客户端 MCP
def mcp_ports():
    """列出 tdxw 进程监听的本地端口（127.0.0.1/0.0.0.0）。"""
    pids = {r["pid"] for r in client_instances()}
    if not pids:
        return []
    try:
        out = subprocess.run(["netstat", "-ano"], capture_output=True, timeout=25).stdout
    except Exception:
        return []
    text = out.decode("mbcs", "replace") if os.name == "nt" else out.decode("utf-8", "replace")
    ports = []
    for line in text.splitlines():
        parts = line.split()
        if len(parts) >= 5 and "LISTEN" in parts[3] and parts[4] in pids:
            addr = parts[1]
            port = addr.rsplit(":", 1)[-1]
            if port.isdigit():
                ports.append(port)
    return sorted(set(ports), key=int)


def find_mcp(timeout: float = 2.0):
    """探测客户端内置的 MCP(JSON-RPC) 端口，返回 http://127.0.0.1:<port>/。"""
    import urllib.request
    for port in mcp_ports():
        url = "http://127.0.0.1:%s/" % port
        body = json.dumps({"jsonrpc": "2.0", "id": 0, "method": "__probe__"}).encode()
        req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                txt = r.read().decode("utf-8", "replace")
            if "jsonrpc" in txt or "MCP" in txt:
                return url
        except Exception:
            continue
    return None


def mcp_call(url: str, method: str, params=None, timeout: float = 30.0):
    import urllib.request
    body = {"jsonrpc": "2.0", "id": 1, "method": method}
    if params is not None:
        body["params"] = params
    req = urllib.request.Request(url, data=json.dumps(body).encode("utf-8"),
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        data = json.loads(r.read().decode("utf-8", "replace"))
    if "error" in data:
        raise RuntimeError("MCP %s: %s" % (method, data["error"].get("message")))
    return data.get("result")


def require_mcp(home: str) -> str:
    url = find_mcp()
    if not url:
        die("没找到客户端 MCP 端口（客户端需运行；17709/17710 这类本地口）")
    return url


def cmd_mcp(args) -> None:
    url = args.url or require_mcp(None)
    params = json.loads(args.params) if args.params else {}
    res = mcp_call(url, args.method, params)
    print(json.dumps(res, ensure_ascii=False, indent=2)[:6000])


def load_tq(home: str):
    sys.path.insert(0, os.path.join(home, "PYPlugins", "sys"))
    from tqcenter import tq
    return tq


def tq_ascii_alias(home: str) -> str:
    """TPythClient.dll 的 InitConnect 用 ANSI GetPrivateProfileIntA 找 TMTconfig.ini：
    dll 路径里的中文（Python 按 UTF-8 传进去）会被当成 GBK 读 → 找不到 ini → 端口取默认
    14571 → 初始化失败并误报「请确认是否打开通达信客户端」。目录含非 ASCII 时给它在
    盘根建一个纯英文 junction，用 dll_path 参数传这条路径即可。"""
    home = os.path.abspath(home)
    if all(ord(c) < 128 for c in home):
        return home
    drive = os.path.splitdrive(home)[0] or "C:"
    tag = hashlib.md5(home.lower().encode("utf-8")).hexdigest()[:6]
    alias = os.path.join(drive + os.sep, "tdxpl_" + tag)
    if not os.path.isdir(alias):
        subprocess.run(["cmd", "/c", "mklink", "/J", alias, home],
                       capture_output=True, timeout=20)
    if not os.path.isfile(os.path.join(alias, "PYPlugins", "TPythClient.dll")):
        return home
    return alias


def tq_initialize(tq, home: str, path: str) -> None:
    """带 ASCII 别名 dll_path 初始化 TQ；旧版 tqcenter 没有 dll_path 形参时退回默认。"""
    alias = tq_ascii_alias(home)
    if alias != os.path.abspath(home):
        dll = os.path.join(alias, "PYPlugins", "TPythClient.dll")
        try:
            tq.initialize(path, dll_path=dll)
            return
        except TypeError:
            pass
    tq.initialize(path)


def tq_call(home: str, fn):
    tq = load_tq(home)
    tq_initialize(tq, home, os.path.abspath(__file__))
    return fn(tq)


def tdx_listening_ports() -> list[str]:
    """客户端进程有没有监听端口（TQ 引擎启动时才会开）。"""
    pids = {r["pid"] for r in client_instances()}
    if not pids:
        return []
    try:
        out = subprocess.run(["netstat", "-ano"], capture_output=True, timeout=25).stdout
    except Exception:
        return []
    text = out.decode("mbcs", "replace") if os.name == "nt" else out.decode("utf-8", "replace")
    hits = []
    for line in text.splitlines():
        parts = line.split()
        if len(parts) >= 5 and "LISTEN" in parts[3] and parts[4] in pids:
            hits.append(line.strip())
    return hits


def cmd_tq_ping(args) -> None:
    home = pick_home(args.home)
    print("安装：%s" % home)
    print("客户端：%s" % ("运行中" if client_instances() else "未运行"))
    ports = tdx_listening_ports()
    print("客户端监听端口：%s" % (ports if ports else "无"))
    url = find_mcp()
    print("客户端 MCP：%s" % (url or "未发现"))
    try:
        tq = load_tq(home)
        print("tqcenter 载入：成功")
        tq_initialize(tq, home, os.path.abspath(__file__))
        try:
            info = tq.get_version()
        except Exception:
            # 专业研究版 tqcenter 1.0.x 没有 get_version：用一次快照证明链路通
            snap = tq.get_market_snapshot("600000.SH")
            info = {k: snap.get(k) for k in ("Now", "LastClose", "ItemNum", "Amount")} if isinstance(snap, dict) else snap
        ok("TQ 连接成功：%s" % json.dumps(info, ensure_ascii=False, default=str))
    except Exception as e:
        print("✗ TQ 不可用：%s: %s" % (type(e).__name__, e))
        print("  常见原因：①客户端未登录/未启用 TQ 数据服务；②客户端版本与 tqcenter.py 不匹配；")
        print("            ③客户端管理员权限与 Python 不一致；④该版本客户端不支持 TQ。")
        print("            ⑤客户端目录含中文：TPythClient 读 TMTconfig.ini 走 ANSI，需 ASCII 别名 dll_path（已内置）。")
        print("  退路：板块走文件（block 子命令，不需要客户端）；公式走 formula stage + 公式管理器界面。")


def _formula_type_name(t: int) -> str:
    return {0: "技术指标", 1: "条件选股", 2: "专家系统", 3: "五彩K线"}.get(t, str(t))


def cmd_formula_list(args) -> None:
    url = require_mcp(None)
    data = mcp_call(url, "formula_get_all", {"formula_type": args.type})
    items = data.get("Value", []) if isinstance(data, dict) else (data or [])
    rows = []
    for it in items:
        if isinstance(it, dict):
            rows.append((it.get("acCode") or it.get("formula_code") or it.get("Code"),
                         it.get("acName") or it.get("formula_name") or it.get("Name"),
                         it.get("isSys", "")))
        else:
            rows.append((str(it), "", ""))
    rows = sorted(set(rows), key=lambda x: str(x[0]))
    print("%s 共 %d 条：" % (_formula_type_name(args.type), len(rows)))
    for code, name, isys in rows:
        print("  %-16s %-16s %s" % (code, name, "系统" if str(isys) == "1" else ""))


def cmd_formula_get(args) -> None:
    url = require_mcp(None)
    data = mcp_call(url, "formula_get_info", {"formula_type": args.type, "formula_code": args.name})
    print(json.dumps(data, ensure_ascii=False, indent=2)[:4000])


def _read_src(args) -> str:
    if args.src_file:
        return open(args.src_file, encoding="utf-8").read()
    if args.src:
        return args.src
    die("需要 --src 或 --src-file")


def cmd_formula_put(args) -> None:
    src = _read_src(args)
    name = args.name
    if len(name) > 13:
        die("公式名不能超过 13 个字符（接口限制）：" + name)
    url = require_mcp(None)
    res = mcp_call(url, "formula_set", {"formula_src": src, "formula_name": name,
                                        "formula_type": args.type, "draw_type": args.draw_type,
                                        "del_flag": args.delete, "at_once": args.at_once})
    if isinstance(res, dict) and str(res.get("ErrorId")) == "0":
        ok("%s %s 写入成功（%s）" % (_formula_type_name(args.type), name, res.get("Msg", "")))
    else:
        print("✗ 写入返回：%s" % json.dumps(res, ensure_ascii=False)[:500])
        raise SystemExit(1)


FUNC_INDEX = os.path.normpath(os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "..", "references", "函数手册.json"))


def cmd_formula_func(args) -> None:
    """离线查官方函数手册（258 个函数，来源：通达信官方函数手册 v7.82）。"""
    if not os.path.exists(FUNC_INDEX):
        die("缺函数索引：" + FUNC_INDEX)
    items = json.load(open(FUNC_INDEX, encoding="utf-8"))
    if args.list:
        print("共 %d 个函数：" % len(items))
        names = [it["name"] for it in items]
        for i in range(0, len(names), 8):
            print("  " + "  ".join("%-12s" % n for n in names[i:i + 8]))
        return
    kw = (args.keyword or "").upper()
    if not kw:
        die("给个关键词，或用 --list")
    hits = [it for it in items if kw in it["name"].upper()
            or kw in (it.get("summary") or "") or kw in (it.get("body") or "").upper()]
    if not hits:
        print("没有匹配：%s（共 %d 个函数，--list 看全部）" % (args.keyword, len(items)))
        return
    for it in hits[:args.limit]:
        print("=" * 46)
        print("%s  %s%s" % (it["name"], it.get("summary", ""), "  [新]" if it.get("new") else ""))
        print(it.get("body", "")[:900])


def cmd_formula_stage(args) -> None:
    src = _read_src(args)
    name = args.name
    out = args.out or os.path.join(os.getcwd(), "公式_%s.md" % name)
    folder = "主图叠加" if args.draw_type == 1 else "副图"
    lines = [
        "# 公式安装卡：" + name + "（" + _formula_type_name(args.type) + "）",
        "",
        "> 离线路径：客户端未运行 / TQ 不可用时，按本卡在「公式管理器」手工落地。",
        "",
        "## 1. 进公式管理器",
        "- 客户端里按 Ctrl+F（或键盘精灵输入 .900）打开「公式管理器」。",
        "- 左上选「用户」页签（只看自编公式），下方树里选「DSH」目录；没有 DSH 目录时先建一个同名分组。",
        "",
        "## 2. 新建 / 修改",
        "- 选 DSH 节点 → 点「新建」→ 选「" + _formula_type_name(args.type) + "公式」。",
        "- 公式名称：" + name + "（英文简称，接口限 13 字符）",
        "- 画线方法：" + folder + "（draw_type=" + str(args.draw_type) + "）",
        "- 把下面源码整段粘进编辑器，点「测试公式」，通过后确定。",
        "",
        "## 3. 源码",
        "",
        FENCE,
        src,
        FENCE,
        "",
        "## 4. 验证",
        "- 主图/副图：键盘精灵输入公式名，看指标线是否出现。",
        "- 选股：.905 条件选股 → 选 " + name + " → 执行，看是否有结果。",
        "",
    ]
    open(out, "w", encoding="utf-8").write("\n".join(lines))
    ok("已生成安装卡：%s" % out)
    print("提示：TQ 可用时可直接 formula put --name %s --type %d --src-file <文件>" % (name, args.type))


def cmd_data_server(args) -> None:
    """TdxAiData(tqserver)：不依赖客户端的数据通道，需要 TdxAiData.ini 里的 token。"""
    home = pick_home(args.home)
    sys.path.insert(0, os.path.join(home, "PYPlugins", "sys"))
    from tqserver import tqs
    fields = [x for x in args.fields.replace("，", ",").split(",") if x]
    res = tqs.get_market_data(field_list=fields, stock_list=args.codes,
                              period=args.period, count=args.count)
    if isinstance(res, dict):
        for k, v in res.items():
            print("==", k)
            print(str(v)[:1200])
    else:
        print(str(res)[:2000])


def _tqs(home: str):
    sys.path.insert(0, os.path.join(home, "PYPlugins", "sys"))
    from tqserver import tqs
    return tqs


def _dump(obj, n: int = 3000) -> None:
    s = str(obj)
    print(s[:n])


def cmd_data_tick(args) -> None:
    tqs = _tqs(pick_home(args.home))
    _dump(tqs.get_tick_data(stock_code=args.code, date=args.date,
                            startxh=args.start, wantnum=args.num))


def cmd_data_duidao(args) -> None:
    """tick 对倒体检：等量同价反向配对 / 拆单整齐度 / 大单占比 / 拉封分段

    口径与阈值见 references/术语.md「对倒体检」；阈值标 [待校准]。
    tick 是 3 秒聚合，同一 3 秒内被合并的对敲会漏——结论里必须带这句。
    """
    import pandas as pd

    tqs = _tqs(pick_home(args.home))
    df = tqs.get_tick_data(stock_code=args.code, date=args.date,
                           startxh=0, wantnum=args.num)
    if df is None or len(df) == 0:
        print(f"[empty] {args.code} {args.date} 无逐笔数据")
        return
    df = df.reset_index(drop=True)
    for c in ("BSFlag", "Price", "Time", "Volume"):
        df[c] = pd.to_numeric(df[c], errors="coerce")
    df = df.dropna(subset=["Price", "Volume"]).copy()
    df["BSFlag"] = df["BSFlag"].fillna(-1).astype(int)
    df["Time"] = df["Time"].astype(int)
    if len(df) == 0:
        print("[empty] 数值化后无有效记录")
        return

    vol = int(df["Volume"].sum())
    n = len(df)
    buy = int(df.loc[df["BSFlag"] == 0, "Volume"].sum())
    sell = int(df.loc[df["BSFlag"] == 1, "Volume"].sum())

    # 分段：以「价格首次达到当日最高价」为封板代理（有 --seal 则用指定时刻）
    hi = float(df["Price"].max())
    if args.seal:
        t_seal = int(args.seal)
    else:
        t_seal = int(df.loc[df["Price"] >= hi - 1e-9, "Time"].iloc[0])

    def seg(a, b):
        s = df[(df["Time"] >= a) & (df["Time"] < b)]
        if not len(s):
            return None
        sb = int(s.loc[s["BSFlag"] == 0, "Volume"].sum())
        ss = int(s.loc[s["BSFlag"] == 1, "Volume"].sum())
        return {"n": len(s), "vol": int(s["Volume"].sum()), "buy": sb, "sell": ss,
                "buy_ratio": round(sb / (sb + ss) * 100, 1) if sb + ss else None}

    pre = seg(0, t_seal)
    post = seg(t_seal, 999999)

    # 对倒指纹一：相邻两笔 同价 同量 反方向，且间隔 <= 2 秒
    pair = pair_vol = 0
    prev = None
    for r in df.itertuples(index=False):
        if (prev is not None and r.Price == prev.Price and r.Volume == prev.Volume
                and {r.BSFlag, prev.BSFlag} == {0, 1}
                and 0 <= r.Time - prev.Time <= 2):
            pair += 1
            pair_vol += int(r.Volume)
        prev = r
    pair_ratio = pair_vol / vol * 100 if vol else 0

    # 对倒指纹二：单笔量重复度（拆单是否整齐）
    vc = df["Volume"].value_counts().head(3)
    top3_ratio = vc.sum() / n * 100

    # 对倒指纹三：大单占比
    def share(th):
        s = df[df["Volume"] >= th]["Volume"].sum()
        return round(s / vol * 100, 1) if vol else 0.0

    lvl = "低" if pair_ratio < 0.5 else ("中" if pair_ratio < 2 else "高")  # [待校准]
    res = {
        "code": args.code, "date": args.date, "ticks": n, "volume_lots": vol,
        "avg_lots": round(vol / n, 1),
        "buy_ratio": round(buy / (buy + sell) * 100, 1) if buy + sell else None,
        "seal_time": f"{t_seal // 10000:02d}:{t_seal // 100 % 100:02d}:{t_seal % 100:02d}",
        "pre_seal": pre, "post_seal": post,
        "pair_trades": pair, "pair_lots": pair_vol, "pair_ratio": round(pair_ratio, 2),
        "dup_top3_ratio": round(top3_ratio, 1),
        "big_1000_ratio": share(1000), "big_5000_ratio": share(5000),
        "duidao_level": lvl,
        "caveat": "tick 为 3 秒聚合，同一 3 秒内被合并的对敲会漏",
    }
    if args.json:
        print(json.dumps(res, ensure_ascii=False, indent=1))
        return

    print(f"{args.code} {args.date}  tick {n} 笔 · 总量 {vol} 手 · 均笔 {res['avg_lots']} 手")
    print(f"主买占比 {res['buy_ratio']}%（主动买 {buy} / 主动卖 {sell}）")
    print(f"封板代理时刻 {res['seal_time']}（当日最高价 {hi:.2f}）")
    for name, s in (("封前", pre), ("封后", post)):
        if s:
            print(f"  {name}: {s['n']} 笔 / {s['vol']} 手 / 主买{s['buy']} 主卖{s['sell']}"
                  f" / 买占比 {s['buy_ratio']}%")
    print(f"[指纹1] 相邻等量同价反向配对 {pair} 笔 / {pair_vol} 手 = {res['pair_ratio']}%"
          f"  → 可疑度 {lvl}")
    print(f"[指纹2] 单笔量最集中三值占比 {res['dup_top3_ratio']}%（低=拆单不整齐）")
    print(f"[指纹3] 大单占比 ≥1000手 {res['big_1000_ratio']}% / ≥5000手 {res['big_5000_ratio']}%")
    print(f"注意：{res['caveat']}")


def cmd_data_minute(args) -> None:
    tqs = _tqs(pick_home(args.home))
    _dump(tqs.get_minute_data(stock_code=args.code, date=args.date))


def cmd_data_auction(args) -> None:
    tqs = _tqs(pick_home(args.home))
    _dump(tqs.get_call_auction(stock_code=args.code, type=args.type, date=args.date))


def cmd_data_global(args) -> None:
    tqs = _tqs(pick_home(args.home))
    _dump(tqs.get_global_data(type=args.type))


def cmd_data_misc(args) -> None:
    tqs = _tqs(pick_home(args.home))
    _dump(tqs.get_misc_data(stock_code=args.code))


def cmd_data_mainfund(args) -> None:
    """用 TdxAiData 的 exday 四档成交额算主力净额（超大+大，主买-主卖），并与 MCP 快照口径对照。"""
    home = pick_home(args.home)
    tqs = _tqs(home)
    rows = tqs.get_exday_data(stock_code=args.code, count=1)
    if not rows:
        die("exday 无数据：" + args.code)
    d = rows[0]
    amo = [[float(x) for x in r] for r in d.get("Amo", [])]
    volnum = d.get("VolNum")
    if len(amo) < 2:
        die("Amo 维度异常")
    total = sum(amo[i][0] for i in range(len(amo)))
    mb = amo[0][2] + amo[1][2]
    ms = amo[0][3] + amo[1][3]
    net = mb - ms
    print("代码 %s  日期 %s" % (args.code, d.get("Date")))
    print("  成交额(万元)      %10.2f" % total)
    print("  主力主买(万元)    %10.2f" % mb)
    print("  主力主卖(万元)    %10.2f" % ms)
    print("  主力净额(万元)    %10.2f  占比 %.2f%%" % (net, net / total * 100 if total else 0))
    print("  主买总额(万元)    %10.2f  （四档第3列合计）" % sum(amo[i][2] for i in range(len(amo))))
    print("  主卖总额(万元)    %10.2f  （四档第4列合计）" % sum(amo[i][3] for i in range(len(amo))))
    print("  成交笔数 VolNum   %s  （特大+大 / 中+小，买/卖）" % (volnum,))
    print("  委买均价/委卖均价 %s / %s" % (d.get("BuyAvp"), d.get("SellAvp")))
    url = find_mcp()
    if url:
        snap = mcp_call(url, "get_market_snapshot", {"stock_code": args.code})
        if isinstance(snap, dict):
            zjl = float(snap.get("Zjl") or 0)
            print("  对照·MCP 快照    Zjl(全量净额) %.0f 元 = %.2f 万元；主买卖差额应相等" % (zjl, zjl / 10000))
            print("  内外盘           Inside %s / Outside %s" % (snap.get("Inside"), snap.get("Outside")))


def cmd_data_exday(args) -> None:
    tqs = _tqs(pick_home(args.home))
    _dump(tqs.get_exday_data(stock_code=args.code, count=args.count))


def cmd_day(args) -> None:
    p = args.file
    data = open(p, "rb").read()
    n = len(data) // 32
    print("%s：%d 字节 = %d 条（32 字节/条）" % (p, len(data), n))
    rows = []
    for i in range(max(0, n - args.n), n):
        rec = data[i * 32:(i + 1) * 32]
        date, o, h, l, c = struct.unpack("<IIIII", rec[:20])
        amount, vol, reserved = struct.unpack("<fII", rec[20:32])
        rows.append({"date": date, "open": o / 100, "high": h / 100, "low": l / 100,
                     "close": c / 100, "amount_yuan": amount, "vol": vol, "reserved": reserved})
    print(json.dumps(rows, ensure_ascii=False, indent=2))



def _day_rec(path, want, max_back=64):
    """读 .day 尾部若干条，返回 want 日期那条（找不到返回 None）"""
    try:
        n = os.path.getsize(path) // 32
    except OSError:
        return None
    if n <= 0:
        return None
    back = min(n, max_back)
    try:
        with open(path, "rb") as f:
            f.seek((n - back) * 32)
            buf = f.read(back * 32)
    except OSError:
        return None
    for i in range(len(buf) // 32 - 1, -1, -1):
        rec = buf[i * 32:(i + 1) * 32]
        date, _o, h, _l, c = struct.unpack("<IIIII", rec[:20])
        if date == want:
            amount, vol, _r = struct.unpack("<fII", rec[20:32])
            return {"close": c / 100.0, "high": h / 100.0,
                    "amount": round(float(amount), 2), "volume": int(vol)}
    return None


def cmd_dayjson(args):
    """全市场 .day 直出 JSON（不复权）：{code, close, high, amount, volume, sub}"""
    root = args.root or r"D:\通达信\vipdoc"
    want = int(args.date)
    items, missing, files = [], [], {}
    for sub in ("sh", "sz", "bj"):
        d = os.path.join(root, sub, "lday")
        names = sorted(os.listdir(d)) if os.path.isdir(d) else []
        files[sub] = len([x for x in names if x.endswith(".day")])
        for name in names:
            if not name.endswith(".day"):
                continue
            code = name[2:-4] if name[:2] in ("sh", "sz", "bj") else name[:-4]
            rec = _day_rec(os.path.join(d, name), want)
            if rec is None:
                missing.append(code)
                continue
            rec.update({"code": code, "sub": sub})
            items.append(rec)
    items.sort(key=lambda x: (x["sub"], x["code"]))
    doc = {
        "meta": {
            "date": str(want),
            "generated": time.strftime("%Y-%m-%d %H:%M:%S"),
            "root": os.path.abspath(root),
            "files": files,
            "items": len(items),
            "missing": len(missing),
            "missing_codes": missing[:200],
            "units": {"close": "元", "high": "元", "amount": "元", "volume": "股"},
            "note": "不复权 .day 直出；high 为当日最高价（非涨停价）；停牌/新股当日无记录者入 missing",
        },
        "items": items,
    }
    out = args.out
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    with open(out, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    print("date=%s items=%d missing=%d files=%s -> %s" % (want, len(items), len(missing), files, out))

def cmd_blk(args) -> None:
    data = open(args.file, "rb").read()
    for line in data.replace(b"\r\n", b"\n").split(b"\n"):
        line = line.strip()
        if len(line) >= 7:
            print("%s.%s" % (line[1:7].decode("ascii", "replace"), SUFFIX.get(line[0] - 48, "?")))


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="tdx.py", description="通达信接口与指标开发 CLI")
    sub = p.add_subparsers(dest="cmd", required=True)

    e = sub.add_parser("env", help="环境体检")
    e.set_defaults(func=cmd_env)

    b = sub.add_parser("block", help="自定义板块")
    bs = b.add_subparsers(dest="bcmd", required=True)

    l = bs.add_parser("list", help="列板块")
    l.add_argument("--home")
    l.set_defaults(func=cmd_block_list)

    s = bs.add_parser("show", help="看成分")
    s.add_argument("name")
    s.add_argument("--home")
    s.set_defaults(func=cmd_block_show)

    for nm, fn, hlp in (("create", cmd_block_create, "新建/覆盖板块"),
                        ("add", cmd_block_add, "追加成分"),
                        ("remove", cmd_block_remove, "删除成分")):
        sp = bs.add_parser(nm, help=hlp)
        sp.add_argument("name")
        sp.add_argument("--codes", nargs="*", default=[])
        sp.add_argument("--file", help="每行代码，支持逗号分隔与 # 注释")
        sp.add_argument("--id", help="板块 ID（默认按名字生成）")
        sp.add_argument("--with-indices", nargs="*", default=[], help="同时写入的板块指数代码")
        sp.add_argument("--home")
        sp.add_argument("--force", action="store_true", help="客户端运行时也写（危险）")
        sp.set_defaults(func=fn)

    bp = bs.add_parser("push", help="通过客户端 MCP 推送成分（立即生效）")
    bp.add_argument("name")
    bp.add_argument("--codes", nargs="*", default=[])
    bp.add_argument("--file")
    bp.add_argument("--home")
    bp.set_defaults(func=cmd_block_push)

    bsec = bs.add_parser("sectors", help="列出客户端自定义板块（MCP）")
    bsec.add_argument("--home")
    bsec.set_defaults(func=cmd_block_sectors)

    bv = bs.add_parser("verify", help="校验 cfg 与 .blk 一致性")
    bv.add_argument("--home")
    bv.set_defaults(func=cmd_block_verify)

    dl = bs.add_parser("delete", help="删除板块（含 .blk）")
    dl.add_argument("name")
    dl.add_argument("--home")
    dl.add_argument("--force", action="store_true")
    dl.set_defaults(func=cmd_block_delete)

    st = sub.add_parser("strategy", help="TQ 策略注册（py_strategy.cfg）")
    sts = st.add_subparsers(dest="scmd", required=True)
    sl = sts.add_parser("list")
    sl.add_argument("--home")
    sl.set_defaults(func=cmd_strategy_list)
    si = sts.add_parser("install")
    si.add_argument("--name", required=True)
    si.add_argument("--file", required=True)
    si.add_argument("--autoload", type=int, default=1)
    si.add_argument("--home")
    si.add_argument("--force", action="store_true")
    si.add_argument("--no-copy", action="store_true", help="只登记 cfg，不复制脚本（文件已就位/被占用时用）")
    si.set_defaults(func=cmd_strategy_install)
    su = sts.add_parser("uninstall")
    su.add_argument("--name", required=True)
    su.add_argument("--home")
    su.add_argument("--force", action="store_true")
    su.set_defaults(func=cmd_strategy_uninstall)

    f = sub.add_parser("formula", help="公式（需 TQ）")
    fs = f.add_subparsers(dest="fcmd", required=True)
    fl = fs.add_parser("list")
    fl.add_argument("--type", type=int, default=0)
    fl.add_argument("--home")
    fl.set_defaults(func=cmd_formula_list)
    fg = fs.add_parser("get")
    fg.add_argument("name")
    fg.add_argument("--type", type=int, default=0)
    fg.add_argument("--home")
    fg.set_defaults(func=cmd_formula_get)
    fp = fs.add_parser("put")
    fp.add_argument("--name", required=True)
    fp.add_argument("--type", type=int, default=0)
    fp.add_argument("--draw-type", type=int, default=0)
    fp.add_argument("--src")
    fp.add_argument("--src-file")
    fp.add_argument("--delete", type=int, default=0)
    fp.add_argument("--at-once", type=int, default=0)
    fp.add_argument("--home")
    fp.set_defaults(func=cmd_formula_put)
    ff = fs.add_parser("func", help="离线查官方函数手册")
    ff.add_argument("keyword", nargs="?")
    ff.add_argument("--list", action="store_true")
    ff.add_argument("--limit", type=int, default=5)
    ff.set_defaults(func=cmd_formula_func)

    fst = fs.add_parser("stage")
    fst.add_argument("--name", required=True)
    fst.add_argument("--type", type=int, default=0)
    fst.add_argument("--draw-type", type=int, default=0)
    fst.add_argument("--src")
    fst.add_argument("--src-file")
    fst.add_argument("-o", "--out")
    fst.set_defaults(func=cmd_formula_stage)

    t = sub.add_parser("tq", help="TQ 连通性")
    ts = t.add_subparsers(dest="tcmd", required=True)
    tp = ts.add_parser("ping")
    tp.add_argument("--home")
    tp.set_defaults(func=cmd_tq_ping)

    m = sub.add_parser("mcp", help="客户端内置 MCP（JSON-RPC, 127.0.0.1 本地口）")
    m.add_argument("method")
    m.add_argument("--params", help="JSON 字符串")
    m.add_argument("--url")
    m.set_defaults(func=cmd_mcp)

    d = sub.add_parser("data", help="数据")
    ds = d.add_subparsers(dest="dcmd", required=True)
    dsv = ds.add_parser("server", help="TdxAiData(tqserver) 取 K 线，不依赖客户端")
    dsv.add_argument("--codes", nargs="+", required=True, help="600000.SH 这种带后缀代码")
    dsv.add_argument("--fields", default="Open,High,Low,Close")
    dsv.add_argument("--period", default="1d")
    dsv.add_argument("--count", type=int, default=3)
    dsv.add_argument("--home")
    dsv.set_defaults(func=cmd_data_server)

    dt = ds.add_parser("tick", help="逐笔/分笔（TdxAiData）")
    dt.add_argument("code")
    dt.add_argument("--date", required=True, help="YYYYMMDD")
    dt.add_argument("--start", type=int, default=0)
    dt.add_argument("--num", type=int, default=20)
    dt.add_argument("--home")
    dt.set_defaults(func=cmd_data_tick)

    dm = ds.add_parser("minute", help="分时（TdxAiData）")
    dm.add_argument("code")
    dm.add_argument("--date", required=True)
    dm.add_argument("--home")
    dm.set_defaults(func=cmd_data_minute)

    da = ds.add_parser("auction", help="集合竞价（TdxAiData）")
    da.add_argument("code")
    da.add_argument("--date", required=True)
    da.add_argument("--type", type=int, default=1)
    da.add_argument("--home")
    da.set_defaults(func=cmd_data_auction)

    dg = ds.add_parser("global", help="市场整体（TdxAiData）")
    dg.add_argument("--type", type=int, default=0)
    dg.add_argument("--home")
    dg.set_defaults(func=cmd_data_global)

    dmi = ds.add_parser("misc", help="行业/主营/板块/质押等（TdxAiData）")
    dmi.add_argument("code")
    dmi.add_argument("--home")
    dmi.set_defaults(func=cmd_data_misc)

    dmf = ds.add_parser("mainfund", help="主力净额（exday 四档口径）+ MCP 快照对照")
    dmf.add_argument("code")
    dmf.add_argument("--home")
    dmf.set_defaults(func=cmd_data_mainfund)

    de = ds.add_parser("exday", help="日线统计：四档成交额/委托/撤单（TdxAiData）")
    de.add_argument("code")
    de.add_argument("--count", type=int, default=3)
    de.add_argument("--home")
    de.set_defaults(func=cmd_data_exday)

    dd = ds.add_parser("duidao", help="tick 对倒体检：等量同价配对/拆单整齐度/大单/拉封分段")
    dd.add_argument("code")
    dd.add_argument("--date", required=True, help="YYYYMMDD")
    dd.add_argument("--num", type=int, default=60000)
    dd.add_argument("--seal", default=None, help="封板时刻 HHMMSS（缺省用当日最高价首达时刻）")
    dd.add_argument("--json", action="store_true")
    dd.add_argument("--home")
    dd.set_defaults(func=cmd_data_duidao)

    dq = ds.add_parser("quote")
    dq.add_argument("code")
    dq.add_argument("--home")
    dq.set_defaults(func=dq_quote)

    day = sub.add_parser("day", help="解析 .day")
    day.add_argument("file")
    day.add_argument("-n", type=int, default=5)
    day.set_defaults(func=cmd_day)

    dj = sub.add_parser("dayjson", help="全市场 .day 直出 JSON")
    dj.add_argument("--date", required=True, help="YYYYMMDD")
    dj.add_argument("--out", required=True)
    dj.add_argument("--root")
    dj.set_defaults(func=cmd_dayjson)

    blk = sub.add_parser("blk", help="解析 .blk")
    blk.add_argument("file")
    blk.set_defaults(func=cmd_blk)
    return p


def dq_quote(args) -> None:
    mkt, code = parse_code(args.code)
    sym = "%s.%s" % (code, SUFFIX[mkt])
    url = require_mcp(None)
    res = mcp_call(url, "get_market_snapshot", {"stock_code": sym})
    print(json.dumps(res, ensure_ascii=False, indent=2)[:3000])


def main() -> int:
    args = build_parser().parse_args()
    args.func(args)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
