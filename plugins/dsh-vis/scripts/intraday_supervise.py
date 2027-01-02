#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""vis I17 盘中巡检 · Windows 计划任务监护器（2026-12-23 人类令：后台进程改走计划任务）

由 Windows 计划任务 `vis_intraday_watch` 每 5 分钟唤起（工作日 09:25 起、时长 05:50）：
  - 读 vis/巡检_心跳.json：pid 存活且心跳新鲜（intraday_watch.heartbeat_ok）→ 静默 exit 0；
  - 否则拉起 intraday_watch.py（独立进程 DETACHED，stdout/stderr 追加到 vis/巡检_监护_YYYYMMDD.log）；
  - 每次「拉起」写一行 vis/巡检_监护.log；「跳过」不写（幂等、可重复跑、失败有日志）。
退出码：0 正常。

复用 intraday_watch 的 read_heartbeat / heartbeat_age / heartbeat_ok / pid_alive，不另造判据。
"""
import os
import subprocess
import sys
from datetime import datetime
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPTS))

import intraday_watch as iw  # noqa: E402

VIS = iw.VIS
LOG = VIS / "巡检_监护.log"
WATCH = SCRIPTS / "intraday_watch.py"


def log_line(msg):
    try:
        VIS.mkdir(parents=True, exist_ok=True)
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(f"{datetime.now():%Y-%m-%d %H:%M:%S} {msg}\n")
    except Exception:
        pass


def main():
    hb = iw.read_heartbeat()
    age = iw.heartbeat_age(hb)
    if hb and iw.pid_alive(hb.get("pid")) and iw.heartbeat_ok(hb, age):
        return 0  # 已在跑 → 静默跳过

    day = datetime.now().strftime("%Y%m%d")
    out_path = VIS / f"巡检_监护_out_{day}.log"
    try:
        VIS.mkdir(parents=True, exist_ok=True)
        out = open(out_path, "a", encoding="utf-8")
    except Exception as e:  # 打不开日志也不能静默丢
        log_line(f"start_failed open_log err={e}")
        return 1

    flags = 0
    if os.name == "nt":
        flags = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
    try:
        p = subprocess.Popen(
            [sys.executable, "-u", str(WATCH)],
            cwd=str(SCRIPTS), stdout=out, stderr=out, stdin=subprocess.DEVNULL,
            creationflags=flags, close_fds=True,
        )
    except Exception as e:
        log_line(f"start_failed popen err={e}")
        return 1
    log_line(f"start pid={p.pid} prev_hb={hb.get('ts') if hb else None} age={age}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
