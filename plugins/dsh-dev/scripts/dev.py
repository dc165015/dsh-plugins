# -*- coding: utf-8 -*-
"""dev.py — 交易系统开工体检与部署动作（对应 SKILL.md §5）

子命令：
  status              8898 服务 / 未来催化清单 / 盘中引擎 / 关键产物新鲜度 / 关键模块能否编译
  check FILE...       py_compile + 备份检查
  restart             重启 8898（powershell Stop-Process + Start-Process）
  baseline            跑 盘中引擎.py --once 并回显读数（会写盘中数据，属显式动作）
  doc                 列 部署说明 已有章节 + 下一个可用编号
  errata              列 错题集条目（开工前扫一遍）
  errata-add          追加一条错题（8 列固定格式，dev 自行记账，不需请示用户）

      --class A|B|C|D|E|F|G  --title 一句话错法  --symptom 报错原文/错误数字
      --rule 正确做法  --source 判据出处  --evidence 证据  --state open|待固化|已固化
      --cause 根因（机制层）  --cost 代价

设计原则：status/check/doc/errata 纯只读，不写任何文件；restart/baseline 是显式动作；
errata-add 是唯一会写 references/错题集.md 的子命令（用户已授权自动追加）。
"""
from __future__ import annotations

import csv
import glob
import json
import os
import re
import socket
import subprocess
import sys
import time
import urllib.request
from datetime import datetime

BASE = r"D:\股票\学习"
MOD_DIR = os.path.join(BASE, "dev", "code")      # 2027-01-01 路径归一：全部 .py 在 dev\code
SERVICE = os.path.join(MOD_DIR, "交易面板服务.py")
ENGINE = os.path.join(MOD_DIR, "盘中引擎.py")
MANUAL = os.path.join(BASE, "交易面板_部署说明.md")
LOCK = os.path.join(BASE, "日志", ".盘中引擎.lock")
HUB = "http://127.0.0.1:8898/api/hub"
FC_URL = "http://127.0.0.1:8898/api/future_catalyst"
PING = "http://127.0.0.1:8898/api/ping"
CENSUS = os.path.join(BASE, "常驻实例.json")
RESTARTER = os.path.join(MOD_DIR, "重启常驻.py")
PY_DIR = r"C:\Python314"


def _mod(name: str) -> str:
    """模块名 → 真路径（模块在 dev\\code，数据/文档仍在根；两者都在时优先模块目录）。"""
    fp = os.path.join(MOD_DIR, name)
    return fp if os.path.exists(fp) else os.path.join(BASE, name)

PY = os.path.join(PY_DIR, "dsh_stock_srv.exe")     # 专属进程名，按名群杀打不到（错题集 dev-G07）
if not os.path.exists(PY):
    PY = os.path.join(PY_DIR, "pythonw.exe")
KEY_FILES = ["催化事件_盘中.json", "事件发酵榜.json", "盘中环境.json", "新闻池.json"]
MODULES = ["战法卡.py", "集中度.py", "战法环境.py", "交易面板服务.py", "盘中引擎.py",
           "_常驻台账.py", "重启常驻.py"]
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# 2027-01-01：错题集落点移到工作区（插件包内的 references 在升级/重装时会被整份替换，
# 写进包内等于记账即丢）。包内旧文件仅作首次迁移来源。
ERRATA = os.path.join(BASE, "dev", "错题集.md")
ERRATA_SEED = os.path.join(ROOT, "references", "错题集.md")


def _errata_path() -> str:
    """错题集真路径：工作区为准；工作区还没此文件时先从包内旧件迁一份。"""
    if not os.path.exists(ERRATA) and os.path.exists(ERRATA_SEED):
        try:
            os.makedirs(os.path.dirname(ERRATA), exist_ok=True)
            with open(ERRATA_SEED, encoding="utf-8") as src, \
                    open(ERRATA, "w", encoding="utf-8", newline="\n") as dst:
                dst.write(src.read())
        except Exception:      # noqa: BLE001
            return ERRATA_SEED
    return ERRATA if os.path.exists(ERRATA) else ERRATA_SEED

DIG = {"零": 0, "〇": 0, "一": 1, "二": 2, "三": 3, "四": 4,
       "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}
CN = "零一二三四五六七八九"


def _utf8_stdout() -> None:
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:      # noqa: BLE001
        pass


def cn2int(s: str):
    """中文数字 → int。支持 一三五(135) / 十六(16) / 一百二十(120)。"""
    s = (s or "").strip()
    if not s:
        return None
    if "百" in s:
        left, rest = s.split("百", 1)
        h = DIG.get(left, 1) if left else 1
        return h * 100 + (cn2int(rest) or 0)
    if "十" in s:
        left, rest = s.split("十", 1)
        t = DIG.get(left, 1) if left else 1
        return t * 10 + (DIG.get(rest, 0) if rest else 0)
    n = 0
    for ch in s:
        if ch not in DIG:
            return None
        n = n * 10 + DIG[ch]
    return n


def int2cn_digits(n: int) -> str:
    """135 → 一三五（本手册的编号风格）"""
    return "".join(CN[int(c)] for c in str(n))


def _get_json(url: str, timeout: float = 3.0):
    with urllib.request.urlopen(url, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8", "replace"))


def _port_open(port: int = 8898) -> bool:
    s = socket.socket()
    s.settimeout(1.0)
    try:
        return s.connect_ex(("127.0.0.1", port)) == 0
    finally:
        s.close()


def _pid_alive(pid: int) -> bool:
    try:
        out = subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/NH"],
                             capture_output=True, timeout=8)
        return str(pid) in out.stdout.decode("gbk", "replace")
    except Exception:      # noqa: BLE001
        return False


def _mtime(path: str) -> str:
    try:
        return datetime.fromtimestamp(os.path.getmtime(path)).strftime("%m-%d %H:%M")
    except OSError:
        return "缺失"


def cmd_status() -> int:
    print("== 8898 服务 ==")
    if _port_open():
        try:
            d = _get_json(HUB)
            env = d.get("env") or {}
            print(f"  监听中 · env={env.get('state')} · source={env.get('source')} "
                  f"· as_of={env.get('as_of')}")
        except Exception as e:      # noqa: BLE001
            print(f"  监听中但 /api/hub 取不到：{type(e).__name__}: {e}")
    else:
        print("  未监听 —— 需要重启：python dev.py restart")

    print("== 未来催化清单 ==")
    fc_bad = 0
    if _port_open():
        try:
            fc = _get_json(FC_URL)
        except Exception as e:      # noqa: BLE001
            print(f"  /api/future_catalyst 取不到：{type(e).__name__}: {e}")
            fc_bad = 1
        else:
            items = fc.get("items") or []
            win = [x for x in items
                   if isinstance(x.get("days_left"), int) and 0 <= x["days_left"] <= 3]
            age = fc.get("age_days")
            stale = isinstance(age, int) and age >= (fc.get("stale_days") or 3)
            print(f"  {'⚠ 陈旧' if stale else 'OK'} · 总 {fc.get('total', 0)} 条"
                  f" · 窗口(今天+3) {len(win)} 条"
                  f" · generated {fc.get('generated') or '—'}"
                  f"（{age if age is not None else '?'} 天）")
            if fc.get("ok") is False:
                print(f"  ⚠ 接口 ok=false：{fc.get('error')}")
                fc_bad = 1
            if not win:
                print("  ⚠ 窗口为空 —— 找 eve 更新清单（今天若是节假日可忽略）")
                fc_bad = 1
            warnings_ = fc.get("warnings") or []
            if warnings_:
                print(f"  ⚠ schema 告警 {len(warnings_)} 条（{warnings_[0]}）")
                fc_bad = 1
    else:
        print("  跳过（服务未起，先 restart）")

    # T63 写侧（D202612211944）：未来催化.json 的 generated 必须是今日
    # （eve 是唯一写入方，§17.13：盘前第一步先检新鲜度，过期先补更；dev 只读不改）
    _fc_gen = ""
    try:
        _fc_gen = str(json.load(open(os.path.join(BASE, "未来催化.json"), encoding="utf-8")).get("generated") or "")
    except (OSError, ValueError) as _e:      # noqa: BLE001
        _fc_gen = ""
    _today = datetime.now().strftime("%Y-%m-%d")
    if _fc_gen[:10] != _today:
        print(f"  ⚠ 未来催化.json generated={_fc_gen or '缺失'} ≠ 今日 {_today}"
              f" —— 陈旧，找 eve 补更（eve §17.13；今日若休市可忽略）")
        fc_bad = 1
    else:
        print(f"  OK 未来催化.json generated={_fc_gen} = 今日")

    print("== 常驻（服务/引擎/热键/提醒） ==")
    try:
        cen = json.load(open(CENSUS, encoding="utf-8"))
    except (OSError, ValueError):
        cen = {}
    port_ok = sorted(_port_pids())
    for key, label in (("srv", "服务"), ("engine", "引擎"),
                       ("hotkey", "热键"), ("notify", "提醒")):
        rec = cen.get(key) or {}
        pid = rec.get("pid")
        if pid and _pid_alive(int(pid)):
            print(f"  {label} 在线 PID {pid} · 启动 {rec.get('started') or '—'}"
                  f" · exe {rec.get('exe') or '—'}")
            if key == "srv" and port_ok and str(pid) not in port_ok:
                print(f"  ⚠ 台账 {pid} 与 8898 监听 {port_ok} 不一致（谁在接请求？）")
        else:
            print(f"  {label} 不在跑 —— python 重启常驻.py --only {label}")
    if not cen:
        print("  （无台账：python 重启常驻.py --all 一次拉起并登记）")

    print("== 盘中引擎 ==")
    pid = None
    try:
        pid = int(open(LOCK, encoding="utf-8").read().strip())
    except (OSError, ValueError):
        pass
    if pid:
        print(f"  lock PID {pid} · {'存活' if _pid_alive(pid) else '已死（看门狗会拉起）'}")
    else:
        print("  无 lock（非盘中或刚重启）")

    print("== 关键产物 ==")
    for name in KEY_FILES:
        fp = os.path.join(BASE, name)
        gen = ""
        try:
            d = json.load(open(fp, encoding="utf-8"))
            gen = d.get("generated") or d.get("updated") or ""
        except (OSError, ValueError):
            pass
        print(f"  {name:22s} mtime {_mtime(fp)}  generated {gen or '—'}")

    print("== 模块编译 ==")
    bad = 0
    for name in MODULES:
        fp = _mod(name)
        try:
            src = open(fp, encoding="utf-8").read()
            compile(src, fp, "exec")
            print(f"  OK   {name}")
        except FileNotFoundError:
            print(f"  缺失 {name}")
            bad += 1
        except SyntaxError as e:
            print(f"  FAIL {name}:{e.lineno} {e.msg}")
            bad += 1
    return 1 if (bad or fc_bad) else 0


def cmd_check(files: list) -> int:
    if not files:
        print("用法：dev.py check 文件.py [文件2.py ...]")
        return 2
    bad = 0
    for name in files:
        fp = name if os.path.isabs(name) else _mod(name)
        if not os.path.exists(fp):
            print(f"缺失 {name}")
            bad += 1
            continue
        try:
            compile(open(fp, encoding="utf-8").read(), fp, "exec")
            state = "编译OK"
        except SyntaxError as e:
            state = f"编译FAIL {e.lineno} {e.msg}"
            bad += 1
        baks = len(glob.glob(fp + ".bak*"))
        print(f"{os.path.basename(fp):24s} {state} · 备份 {baks} 份"
              + ("" if baks else "  ← 改前必须先备份"))
    return 1 if bad else 0


def _port_pids(port: int = 8898) -> set:
    """谁在监听这个端口（netstat 的 PID 列）。不依赖进程名/中文命令行。"""
    try:
        out = subprocess.run(["netstat", "-ano"], capture_output=True, timeout=15)
        txt = out.stdout.decode("gbk", "replace")
    except Exception:      # noqa: BLE001
        return set()
    pids = set()
    for ln in txt.splitlines():
        if f":{port}" in ln and "LISTENING" in ln:
            parts = ln.split()
            if parts and parts[-1].isdigit():
                pids.add(parts[-1])
    return pids


def cmd_restart() -> int:
    # 按端口找 PID 再 taskkill：命令行里带中文（交易面板服务）经 bash→powershell 会编码失真，
    # 用进程名过滤会「杀不到但也不报错」，结果双实例抢端口、请求被旧进程接走（错题集 dev-B01）。
    old = _port_pids()
    for pid in old:
        subprocess.run(["taskkill", "/F", "/PID", pid], capture_output=True, timeout=20)
    time.sleep(1.0)
    left = _port_pids()
    if left:
        print(f"旧实例没杀掉：{sorted(left)}（需手工处理）")
        return 1
    subprocess.run(["powershell", "-NoProfile", "-Command",
                    f"Start-Process -FilePath '{PY}' -ArgumentList '{SERVICE}' "
                    f"-WorkingDirectory '{MOD_DIR}'"],
                   capture_output=True, timeout=30)
    for _ in range(20):
        time.sleep(0.6)
        if _port_pids():
            break
    pids = _port_pids()
    if not pids:
        print("重启失败：8898 仍无监听；看 日志/交易面板服务.log")
        return 1
    if len(pids) > 1:
        print(f"⚠ 仍有 {len(pids)} 个实例监听 8898：{sorted(pids)}")
        return 1
    print(f"8898 已重启 · PID {sorted(pids)[0]}（旧实例已确认清空）")
    try:
        rec = (json.load(open(CENSUS, encoding="utf-8")).get("srv") or {})
        print(f"  台账 srv PID {rec.get('pid')} 启动 {rec.get('started')}（时间变了=换过进程）")
    except (OSError, ValueError):
        pass
    try:
        d = _get_json(HUB)
        env = d.get("env") or {}
        print(f"  env={env.get('state')} source={env.get('source')} as_of={env.get('as_of')}")
    except Exception as e:      # noqa: BLE001
        print(f"  起来但 /api/hub 异常：{type(e).__name__}")
        return 1
    return 0


def cmd_baseline() -> int:
    print("跑 盘中引擎.py --once（约 12 秒，会写盘中数据）…")
    t0 = time.time()
    p = subprocess.run([sys.executable, ENGINE, "--once"], cwd=BASE,
                       capture_output=True, timeout=300)
    raw = (p.stdout or b"") + (p.stderr or b"")
    txt = ""
    for enc in ("gbk", "utf-8"):
        try:
            txt = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    lines = [ln for ln in txt.splitlines() if ln.strip()]
    print(f"exit {p.returncode} · {time.time() - t0:.1f}s · 输出 {len(lines)} 行（尾部 12 行）")
    for ln in lines[-12:]:
        print("  " + ln)
    print("提示：数字以 盘中环境.json / 事件发酵榜.json 为准，控制台只用于判断跑通（错题集 dev-E02）")
    return 0 if p.returncode == 0 else 1


def cmd_doc() -> int:
    try:
        txt = open(MANUAL, encoding="utf-8").read()
    except OSError:
        print(f"读不到 {MANUAL}")
        return 1
    heads = re.findall(r"^## (.+)$", txt, re.M)
    nums = []
    for h in heads:
        m = re.match(r"^([一二三四五六七八九十百〇零]+)[、.]", h)
        if m:
            n = cn2int(m.group(1))
            if n:
                nums.append(n)
    print(f"部署说明：{len(heads)} 个一级小节，{len(open(MANUAL, encoding='utf-8').readlines())} 行")
    for h in heads[-6:]:
        print("  ## " + h)
    if nums:
        nxt = max(nums) + 1
        print(f"下一个可用编号：{int2cn_digits(nxt)}（= {nxt}）")
    return 0


ERRATA_CLS = "ABCDEFG"


def cmd_errata_add(opts: dict) -> int:
    """追加一条错题（8 列，行为规范 v2.9 §3.2 固定格式；编号 dev-<类码><NN>，追加到主表末）"""
    cls = (opts.get("class") or "").strip().upper()
    if len(cls) != 1 or cls not in ERRATA_CLS:
        print("缺少 --class（A–G：A 数据口径与时点｜B 口径判断｜C 流程与纪律｜D 文档归档｜"
              "E 指纹证据｜F 沟通回执｜G 代码部署）")
        print('例：dev.py errata-add --class C --title "一句话错法" --symptom "报错原文" '
              '--cause "机制根因" --rule "正确做法" [--source "SKILL.md §2"] [--evidence 证据]')
        return 2
    need = ["title", "rule"]
    miss = [k for k in need if not (opts.get(k) or "").strip()]
    if miss:
        print("缺少必填项：" + "、".join("--" + m for m in miss))
        return 2
    path = _errata_path()
    try:
        txt = open(path, encoding="utf-8").read()
    except OSError:
        print(f"读不到 {path}")
        return 1

    def _c(s: str) -> str:
        return str(s).replace("|", "｜").replace("\n", " ").strip()

    nums = [int(m.group(2)) for m in re.finditer(r"^\| dev-([A-G])(\d{2}) \|", txt, re.M)
            if m.group(1) == cls]
    nid = f"dev-{cls}{(max(nums) + 1 if nums else 1):02d}"
    today = datetime.now().strftime("%Y-%m-%d")
    wrong = _c(opts["title"]) + ("；" + _c(opts["symptom"]) if (opts.get("symptom") or "").strip() else "")
    right = _c(opts["rule"])
    src = _c(opts.get("source") or "—")
    ev = _c(opts.get("evidence") or "—")
    if (opts.get("cause") or "").strip():
        ev += "；根因：" + _c(opts["cause"])
    if (opts.get("cost") or "").strip():
        ev += "；代价：" + _c(opts["cost"])
    state = (opts.get("state") or "open").strip()
    if state not in ("open", "待固化", "已固化"):
        state = "open"
    row = f"| {nid} | {today} | {cls} | {wrong} | {right} | {src} | {ev} | {state} |"
    lines = txt.split("\n")
    pos = None
    for i, ln in enumerate(lines):
        if ln.startswith("| dev-"):
            pos = i
    if pos is None:
        print("错题集里找不到主表行（| dev- 行），未写入")
        return 1
    lines.insert(pos + 1, row)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines))
    print(f"已追加 {nid} | {wrong[:60]}")
    print(f"  文件：{path}")
    print(f"  类 {cls} 现有 {len(nums) + 1} 条，主表 {sum(1 for l in lines if l.startswith('| dev-'))} 条")
    return 0


def cmd_errata() -> int:
    path = _errata_path()
    try:
        txt = open(path, encoding="utf-8").read()
    except OSError:
        print(f"读不到 {path}")
        return 1
    errs = re.findall(r"^\| (dev-[A-G]\d{2}) \| (.+)$", txt, re.M)
    pend = re.findall(r"^\| (P\d+) \| ([^|]+)\|", txt, re.M)
    print(f"错题集：8 列错题 {len(errs)} 条，差点踩 {len(pend)} 条")
    for eid, rest in errs:
        cells = [c.strip() for c in rest.split("|")]
        cls = cells[1] if len(cells) > 1 else "?"
        wrong = cells[2][:46] if len(cells) > 2 else ""
        st = cells[-2] if len(cells) > 2 else ""
        print(f"  {eid} [{cls}] {wrong}  {st}")
    for pid, risk in pend:
        print(f"  {pid} 监控中：{risk.strip()[:44]}")
    print(f"全文：{path}")
    return 0


def _opts(args: list) -> dict:
    """极简参数解析：--key value / --key=value"""
    out, key = {}, None
    for a in args:
        if a.startswith("--"):
            body = a[2:]
            if "=" in body:
                k, v = body.split("=", 1)
                out[k] = v
                key = None
            else:
                key = body
                out.setdefault(key, "")
        elif key:
            out[key] = a
            key = None
    return out


def cmd_sampling() -> int:
    """发酵榜快照采样体检：最近 10 个交易日的覆盖、条数、codes 空比例"""
    import collections
    memb = os.path.join(BASE, "事件发酵榜_成员历史.jsonl")
    cal = os.path.join(BASE, "集中度_历史.csv")
    if not os.path.exists(memb):
        print(f"还没有采样文件：{memb}")
        print("先跑：cd /d/股票/学习 && python 事件发酵.py --snapshot")
        return 1
    rows = []
    try:
        with open(memb, encoding="utf-8") as f:
            for ln in f:
                ln = ln.strip()
                if not ln:
                    continue
                try:
                    rows.append(json.loads(ln))
                except ValueError:
                    continue
    except OSError as e:
        print(f"读不到采样文件：{e}")
        return 1
    norm = lambda x: str(x or "").replace("-", "")   # 快照存 2026-12-08，日历存 20261208
    days = collections.Counter(norm(r.get("date")) for r in rows)
    empty = collections.Counter(norm(r.get("date")) for r in rows if not r.get("codes"))
    cal_days = []
    try:
        with open(cal, encoding="utf-8-sig") as f:
            for r in csv.DictReader(f):
                d = str(r.get("date") or "").strip()
                if len(d) == 8:
                    cal_days.append(d)
    except OSError:
        pass
    recent = cal_days[-10:]
    print(f"采样文件：{len(rows)} 条 / {len(days)} 个交易日")
    for d in recent:
        n = days.get(d, 0)
        flag = "  ← 缺" if n == 0 else ("  ← 偏少" if n < 50 else "")
        print(f"  {d}  {n:>4} 条  codes 空 {empty.get(d, 0):>3}{flag}")
    missing = [d for d in recent if days.get(d, 0) == 0]
    print(f"最近 10 个交易日缺口：{('、'.join(missing) or '无')}")
    tot_empty = sum(empty.values())
    if rows:
        print(f"codes 空比例：{tot_empty}/{len(rows)} = {tot_empty / len(rows) * 100:.1f}%")
    print("门槛：≥10 个有前瞻收益的交易日才算能校准（当前有日前瞻的按 T+1 可用日计）")
    return 0


def main(argv: list) -> int:
    _utf8_stdout()
    if not argv or argv[0] in ("-h", "--help", "help"):
        print(__doc__)
        return 0 if argv else 2
    cmd, rest = argv[0], argv[1:]
    if cmd == "status":
        return cmd_status()
    if cmd == "check":
        return cmd_check(rest)
    if cmd == "restart":
        return cmd_restart()
    if cmd == "baseline":
        return cmd_baseline()
    if cmd == "doc":
        return cmd_doc()
    if cmd == "errata":
        return cmd_errata()
    if cmd == "sampling":
        return cmd_sampling()
    if cmd == "errata-add":
        return cmd_errata_add(_opts(rest))
    print(f"未知子命令：{cmd}\n")
    print(__doc__)
    return 2


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
