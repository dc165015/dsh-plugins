# -*- coding: utf-8 -*-
"""premarket_all — 盘前数据单任务同步（计划任务 07:36 单次起跑，8 点前收口）

一个任务做完四类数据：
  专财 gpcw*      → tdx_pull.py fin        （HTTP，索引+md5）
  股票数据包 gps* → tdx_pull.py gp         （HTTP，索引+md5）
  日线 .day       → tdx_sync.py fillday    （TQ；TQ 不可用则 tdx_pull.py dayzip 全量兜底）
  基本面          → tdx_sync.py fund       （TQ，fund_YYYYMMDD.csv）

并发：fin / gp / dayzip 互不写同一目录，可同时跑；fillday 串行在 dayzip 之后或之前（不同时）。
增量：默认单次跑完；需要时可加 --delta-at 07:40 在进程内等一次 fin+gp 增量（吃 07:35 换版那波）。
失败：单文件已在 tdx_pull 内退避重试；仍有残留则整体再补跑一次，最后非 0 退出码。
"""
from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys
import time
from datetime import datetime, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = r"D:\股票\学习\tdx\sync"
LOG = os.path.join(OUT, "pre_market.log")
PY = r"C:\Python314\python.exe"
if not os.path.exists(PY):
    PY = sys.executable
ENV = dict(os.environ, PYTHONIOENCODING="utf-8")


def log(msg):
    line = "[%s] %s" % (datetime.now().strftime("%Y-%m-%d %H:%M:%S"), msg)
    print(line, flush=True)
    try:
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except OSError:
        pass


def spawn(args):
    return subprocess.Popen([PY] + args, cwd=HERE, env=ENV,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT)


def wait(p, timeout):
    try:
        out, _ = p.communicate(timeout=timeout)
        return p.returncode, out.decode("utf-8", "replace")
    except subprocess.TimeoutExpired:
        p.kill()
        out, _ = p.communicate()
        return -9, out.decode("utf-8", "replace") + "\n[TIMEOUT %ss]" % timeout


def run(args, timeout):
    return wait(spawn(args), timeout)


def stats(out):
    m = re.search(r"\{'ok': (\d+), 'skip': (\d+), 'fail': (\d+)", out)
    if not m:
        return None
    d = re.search(r"'drift': (\d+)", out)
    return {"ok": int(m.group(1)), "skip": int(m.group(2)), "fail": int(m.group(3)),
            "drift": int(d.group(1)) if d else 0}


def fail_names(out):
    rows = []
    for ln in out.splitlines():
        s = ln.strip()
        if ln.startswith("    ") and s and not s.startswith("…") and ("：" in s or ":" in s):
            rows.append(s[:160])
        elif ln.startswith("    ") and s:
            rows.append(s[:160])
    return rows[:20]


def record(name, rc, out):
    st = stats(out)
    tag = "ok" if (rc == 0 and (not st or not st["fail"])) else "FAIL"
    log("%-8s %-9s rc=%-2d %s" % (name, tag, rc, st if st else ""))
    if tag == "FAIL":
        for ln in fail_names(out):
            log("         " + ln)
        pass
    return st


def delta_target(text):
    hh, mm = text.split(":")
    now = datetime.now()
    t = now.replace(hour=int(hh), minute=int(mm), second=0, microsecond=0)
    return t


def sleep_until(t, cap_seconds=1800):
    gap = (t - datetime.now()).total_seconds()
    if gap <= 0:
        return 0
    gap = min(gap, cap_seconds)
    log("等待增量时点 %s（%.0f 分钟）" % (t.strftime("%H:%M"), gap / 60.0))
    time.sleep(gap)
    return gap


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-tq", action="store_true", help="跳过 TQ 探活/拉起")
    ap.add_argument("--no-dayzip", action="store_true", help="TQ 不可用时也不做 .day 全量兜底")
    ap.add_argument("--no-delta", action="store_true", help="不做 07:40 二次增量")
    ap.add_argument("--delta-at", default="07:40")
    ap.add_argument("--skip-pull", action="store_true", help="跳过 fin/gp 拉取（自测用）")
    ap.add_argument("--no-fillday", action="store_true", help="跳过 .day 增量（自测用）")
    a = ap.parse_args()
    # 交易日总闸：在任何业务与「盘前同步开始」日志之前；休市只留一行「休市」。
    try:
        from trading_gate import check_day
        _trading, _why, _gate_err = check_day()
    except Exception as e:  # noqa: BLE001
        _trading, _why, _gate_err = False, "", e
    if _gate_err is not None:
        _line = "交易日判定失败: %s" % _gate_err
        print(_line, flush=True)
        try:
            with open(LOG, "a", encoding="utf-8") as _f:
                _f.write(_line + "\n")
        except OSError:
            pass
        return 3
    if not _trading:
        print("休市", flush=True)
        try:
            with open(LOG, "a", encoding="utf-8") as _f:
                _f.write("休市\n")
        except OSError:
            pass
        return 0
    t0 = time.time()
    log("=== 盘前同步开始 ===")

    hard = []

    # 1) TQ 探活（失败不阻塞其它数据；基本面/日线增量靠它）
    tq_ok = False
    if not a.no_tq:
        rc, out = run(["tq_boot.py"], 300)
        tq_ok = rc == 0
        last = [x for x in out.splitlines() if x.strip()]
        log("TQ       %-9s rc=%d %s" % ("ok" if tq_ok else "FAIL", rc, last[-1][:120] if last else ""))

    # 2) 并发：专财 + 数据包（不同目录），必要时并行 .day 全量兜底
    procs = {}
    if not a.skip_pull:
        procs = {"fin": spawn(["tdx_pull.py", "fin"]), "gp": spawn(["tdx_pull.py", "gp"])}
    if not tq_ok and not a.no_dayzip:
        procs["dayzip"] = spawn(["tdx_pull.py", "dayzip", "--chunk", "8"])
    if tq_ok:
        if not a.no_fillday:
            procs["fillday"] = spawn(["tdx_sync.py", "fillday"])
        procs["fund"] = spawn(["tdx_sync.py", "fund"])
        procs["day"] = spawn(["tdx_sync.py", "day", "--days", "5"])
    pending = list(procs.items())
    res = {}
    outs = {}
    for name, pr in pending:
        timeout = 900 if name in ("gp", "dayzip", "fillday") else 600
        rc, out = wait(pr, timeout)
        st = record(name, rc, out)
        res[name] = st
        outs[name] = out
        if rc != 0:
            hard.append(name)

    # 2b) 行情侧：舆情/综合信息下载 → 全市场快照 → 状态核对（串行，避免并发打崩客户端）
    extra = {}
    if tq_ok:
        for name, argv, tmo in (("download", ["tdx_sync.py", "download", "--types", "3", "4"], 300),
                                ("snap", ["tdx_sync.py", "snap"], 900),
                                ("status", ["tdx_sync.py", "status"], 180)):
            rc, out = run(argv, tmo)
            log("%-8s %-9s rc=%d" % (name, "ok" if rc == 0 else "FAIL", rc))
            extra[name] = out
            if rc != 0:
                hard.append(name)

    # 3) 07:40 二次增量（专财/数据包换版通常在 07:35 前后）
    if not a.no_delta:
        sleep_until(delta_target(a.delta_at))
        log("=== 07:40 增量 ===")
        for name in ("fin", "gp"):
            rc, out = run(["tdx_pull.py", name], 900)
            st = record(name + " 增量", rc, out)
            res[name] = st
            if rc != 0:
                hard.append(name + ".delta")

    # 4) 校验（TQ 就绪时才有意义：对比 TQ 最新日期）
    if tq_ok:
        rc, out = run(["tdx_sync.py", "verify"], 300)
        log("校验     %-9s rc=%d" % ("ok" if rc == 0 else "FAIL", rc))
        for ln in [x for x in out.splitlines() if x.strip()][-6:]:
            log("         | " + ln.strip()[:160])
        if rc != 0:
            hard.append("verify")

    # 5) 汇总（一行口径：专财/数据包 + 基本面 + 下载 + 日线 + 缺项）
    g = res.get("gp") or {}
    f = res.get("fin") or {}
    mins = (time.time() - t0) / 60.0

    def cnt(text, pat, default="-"):
        m = re.search(pat, text or "")
        return m.group(1) if m else default

    fund_n = cnt(outs.get("fund"), r"基本面 (\d+) 只")
    day_n = cnt(outs.get("day"), r"日线 (\d+) 只")
    dl_n = cnt(extra.get("download"), r"完成 (\d+)/")
    miss = re.findall(r"\[缺\] ([^\s]+)", extra.get("status") or "")
    summary = "盘前同步：gpcw ok%s+skip%s / gps ok%s+skip%s / 漂移 %s+%s / 基本面 %s 只 / 下载 %s/2 / 日线 %s 只 / 缺省 %s / 失败 %s / %.1f 分钟" % (
        f.get("ok", "-"), f.get("skip", "-"), g.get("ok", "-"), g.get("skip", "-"),
        f.get("drift", "-"), g.get("drift", "-"),
        fund_n if tq_ok else "跳过", dl_n if tq_ok else "-", day_n if tq_ok else "未做",
        (",".join(miss) or "无"), (",".join(hard) or 0), mins)
    log(summary)
    log("=== 盘前同步结束 ===")

    # 6) 失败项一次性补跑（只重跑一轮，防止递归）
    if hard and os.environ.get("TDX_RETRY") != "1":
        log("有失败项：%s；120 秒后整体补跑一次" % ",".join(hard))
        time.sleep(120)
        env2 = dict(os.environ, TDX_RETRY="1")
        rc2 = subprocess.call([PY, os.path.abspath(__file__)] + sys.argv[1:], cwd=HERE, env=env2)
        return rc2
    return 2 if hard else 0


if __name__ == "__main__":
    raise SystemExit(main())
