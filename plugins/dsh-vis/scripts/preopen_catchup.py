# -*- coding: utf-8 -*-
"""盘前登录补跑守卫（vis 2026-12-28）：开机/登录晚于 08:00 时，把当天的财经日历/热搜日历补齐。

为什么：工作日 08:00 的 \\热搜日历_盘前补齐_早 晚开机就没跑成（12-28 08:03:37 Last Result
0x800710E0），而 盘前_热搜补齐.py 的窗口门禁只在 08:00-09:00 / 09:30-10:30 放行，错过即
静默跳过 → 当天 财经日历_YYYYMMDD.json 一直缺。本守卫由 Windows 计划任务
vis_preopen_catchup（登录触发 +1 分钟）调用，只在交易日 08:00-11:00 窗口内、且当天缺件时动作。

约定：
  - 缺件判定：JSON 可解析且 date == 当天（YYYYMMDD）；不看 mtime。
  - 动作顺序：缺 热搜日历 → 盘前_热搜补齐.py --stage early（其 already() 自判）；
    仍缺 → 热搜日历.py --quiet 兜底。复查 财经日历 仍缺 → econ_calendar.py --quiet（重试 1 次）。
  - 日志：vis/盘前登录补跑_日志.jsonl 一行/次；文本落 vis/盘前登录补跑_out.log；
    失败写 vis/盘前登录补跑_告警.json。不弹窗、不重试循环。
  - 只补缺件，不写判据、不改分、不动其他产物。窗口外/非交易日零动作（只留一行日志）。

用法：
  python preopen_catchup.py [--dry-run] [--at HH:MM] [--date YYYYMMDD] [--force] [--quiet]
  --at/--date/--force 只给自测用。
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from datetime import datetime

BASE = r"D:\股票\学习"
VIS = os.path.join(BASE, "vis")
LOG = os.path.join(VIS, "盘前登录补跑_日志.jsonl")
OUT = os.path.join(VIS, "盘前登录补跑_out.log")
ALARM = os.path.join(VIS, "盘前登录补跑_告警.json")
HERE = os.path.dirname(os.path.abspath(__file__))
PY = os.path.join(os.path.dirname(sys.executable), "python.exe")
if not os.path.exists(PY):
    PY = sys.executable
WIN_START, WIN_END = 8 * 60, 11 * 60          # 08:00–11:00（含两端）


def _utf8_stdout() -> None:
    for s in (sys.stdout, sys.stderr):
        try:
            s.reconfigure(encoding="utf-8", errors="replace")
        except Exception:                      # noqa: BLE001
            pass


def _trading(trade_date: str):
    """(bool|None, why) —— 走 交易日.py 统一入口（别自己写 weekday<5）。"""
    try:
        if BASE not in sys.path:
            sys.path.insert(0, BASE)
        import 交易日                           # noqa: PLC0415
        ok, why = 交易日.today_trading(trade_date)
        return bool(ok), str(why)
    except Exception as e:                      # noqa: BLE001
        return None, "%s: %s" % (type(e).__name__, e)


def _check(path: str, trade_date: str):
    """(ok, reason) —— 文件在、JSON 可解析、date 字段 == 当天。"""
    if not os.path.exists(path):
        return False, "missing"
    try:
        with open(path, encoding="utf-8") as fh:
            j = json.load(fh)
    except Exception as e:                      # noqa: BLE001
        return False, "unparsable:%s" % type(e).__name__
    if not isinstance(j, dict):
        return False, "not_object"
    d = str(j.get("date") or "").replace("-", "").strip()
    if not d:
        return False, "no_date_field"
    if d != trade_date:
        return False, "date_mismatch:%s" % d
    return True, "ok"


def _run(cmd, timeout, cwd=BASE):
    try:
        p = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True,
                           encoding="utf-8", errors="replace", timeout=timeout,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        return p.returncode, (p.stdout or "").strip()[-300:], (p.stderr or "").strip()[-200:]
    except subprocess.TimeoutExpired:
        return 124, "", "timeout %ss" % timeout
    except Exception as e:                      # noqa: BLE001
        return 125, "", "%s: %s" % (type(e).__name__, e)


def main(argv=None) -> int:
    _utf8_stdout()
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true", help="只算不补、不落日志文件")
    ap.add_argument("--at", default=None, help="自测注入 HH:MM")
    ap.add_argument("--date", default=None, help="自测注入 YYYYMMDD")
    ap.add_argument("--force", action="store_true", help="无视时间窗（排障）")
    ap.add_argument("--quiet", action="store_true")
    a = ap.parse_args(argv)

    now = datetime.now()
    if a.at:
        hh, mm = (str(a.at).split(":") + ["0"])[:2]
        now = now.replace(hour=int(hh), minute=int(mm), second=0, microsecond=0)
    trade_date = (a.date or now.strftime("%Y%m%d")).replace("-", "").strip()
    hm = now.hour * 60 + now.minute
    row = {"at": now.strftime("%Y-%m-%d %H:%M:%S"), "trade_date": trade_date,
           "in_window": WIN_START <= hm <= WIN_END, "gaps_before": [], "gaps_after": [],
           "actions": [], "skip": None, "rc": 0, "dry_run": bool(a.dry_run)}

    def finish(skip=None, rc=0, alarm=None) -> int:
        row["skip"] = skip
        row["rc"] = rc
        if alarm and not a.dry_run:
            try:
                with open(ALARM, "w", encoding="utf-8") as fh:
                    json.dump({"at": row["at"], "trade_date": trade_date, "error": alarm,
                               "gaps_before": row["gaps_before"], "gaps_after": row["gaps_after"]},
                              fh, ensure_ascii=False, indent=1)
            except Exception:                   # noqa: BLE001
                pass
        line = json.dumps(row, ensure_ascii=False)
        if not a.dry_run:
            try:
                os.makedirs(VIS, exist_ok=True)
                with open(LOG, "a", encoding="utf-8") as fh:
                    fh.write(line + "\n")
                with open(OUT, "a", encoding="utf-8") as fh:
                    fh.write("%s %s %s\n" % (row["at"], trade_date, skip or (";".join(
                        "%s rc=%s" % (x.get("name"), x.get("rc")) for x in row["actions"]) or "ok")))
            except Exception:                   # noqa: BLE001
                pass
        if not a.quiet or a.dry_run:
            print(line)
        return rc

    ok_td, why_td = _trading(trade_date)
    if ok_td is None:
        return finish(skip="calendar_unavailable:%s" % why_td, rc=1,
                      alarm="calendar_unavailable: %s" % why_td)
    if not ok_td:
        return finish(skip="not_trading_day(%s)" % why_td)
    if not (WIN_START <= hm <= WIN_END) and not a.force:
        return finish(skip="out_of_window(%02d:%02d)" % (now.hour, now.minute))

    fin_p = os.path.join(BASE, "财经日历_%s.json" % trade_date)
    hot_p = os.path.join(BASE, "热搜日历_%s.json" % trade_date)
    ok_fin, why_fin = _check(fin_p, trade_date)
    ok_hot, why_hot = _check(hot_p, trade_date)
    row["gaps_before"] = ([] if ok_fin else ["财经日历:%s" % why_fin]) + \
                         ([] if ok_hot else ["热搜日历:%s" % why_hot])
    if not row["gaps_before"]:
        return finish(skip="nothing_to_do")
    if a.dry_run:
        return finish(skip="dry_run_would_fill")

    if not ok_hot:
        rc, out, err = _run([PY, "-X", "utf8", os.path.join(BASE, "盘前_热搜补齐.py"),
                             "--stage", "early"], 900)
        row["actions"].append({"name": "盘前_热搜补齐.py--stage early", "rc": rc,
                               "err": err, "out": out[-120:]})
        ok_hot, why_hot = _check(hot_p, trade_date)
        if not ok_hot:
            rc2, out2, err2 = _run([PY, "-X", "utf8", os.path.join(BASE, "热搜日历.py"),
                                    "--quiet"], 300)
            row["actions"].append({"name": "热搜日历.py--quiet", "rc": rc2,
                                   "err": err2, "out": out2[-120:]})
            ok_hot, why_hot = _check(hot_p, trade_date)

    ok_fin, why_fin = _check(fin_p, trade_date)
    if not ok_fin:
        cmd = [PY, "-X", "utf8", os.path.join(HERE, "econ_calendar.py"), "--data", BASE,
               "--date", trade_date, "--days", "5", "--out", fin_p, "--quiet"]
        for attempt in (1, 2):
            rc3, _out3, err3 = _run(cmd, 300)
            row["actions"].append({"name": "econ_calendar.py", "try": attempt, "rc": rc3,
                                   "err": err3})
            if rc3 == 0:
                break
        ok_fin, why_fin = _check(fin_p, trade_date)

    row["gaps_after"] = ([] if ok_fin else ["财经日历:%s" % why_fin]) + \
                        ([] if ok_hot else ["热搜日历:%s" % why_hot])
    if row["gaps_after"]:
        return finish(skip="still_missing", rc=1, alarm="still_missing: " + ", ".join(row["gaps_after"]))
    return finish(skip=None, rc=0)


if __name__ == "__main__":
    sys.exit(main())
