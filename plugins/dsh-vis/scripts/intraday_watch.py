#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""vis I17 盘中实时改判 · 后台巡检 loop（替代“每 5 分钟定时回合”）

常驻 python 进程：每 20 秒 tick、只在 盘中环境.json 出现新快照（generated 变化）时才调用
`intraday_override.py --write` 评估。**平时 stdout 零输出**，全部落盘；只有需要会话知道的事
才打印一行 `I17_ALERT ...` 后 exit 0 —— DSH 后台任务完成通知会唤醒会话。
会话收到 I17_ALERT 后立即 run_in_background 重新启动本脚本；心跳/状态跨重启沿用，不会重
复报同一件事。**无定时任务**：当日首拍与 15:05 收尾只落日志、不打印、不退出，loop 跨日常驻。

落盘（<data>/vis/）：
  巡检_心跳.json   {ts,pid,day,in_window}                每 tick 覆盖
  巡检_状态.json   {day,last_eval_generated,last_reported,first_reported,triggered_today,flags,...}
  巡检_日志_YYYYMMDD.jsonl  每拍一行（generated/reason/zt/amount/proj_amount/state/minute/alerted）

报警口径（对比“上次已报”读数，才自然稀疏）：
  1 triggered=true → trigger（并调 sec.py handoff 写交接簿，当日去重）
  2 reason 已 locked：weakening / closing_check 新置位才报
  3 护栏：G1_date 在 09:35–15:05 报一次/日；G3_state_consistent 只在 minute>=60 报一次/日；
    G2_fresh 午休 11:31–13:05 不算，窗外连续两拍才报（30 分钟冷却）；G4–G8/缺文件 报一次/日
  4 当日首拍不报：只把 first_reported=True、last_reported=首拍 静默置为基线
  5 minute>=60 后 reason 类转换 → reason_change；|Δzt|>=3 / 额变动>=1% / state 变化 → delta
  6 15:05 收尾只在日志写一行 close（kind=close），不打印、不退出；静默跨日
  7 窗外（09:25–15:10 之外）心跳降频到每 IDLE_HEARTBEAT 秒一次，仍可被 --ensure 判活

退出码：0 正常（报警）；1 已有实例在跑；2 内部错误
开关：--once（评估一拍打印决策 JSON，不写状态文件）  --ensure（心跳是否新鲜）
      --replay "t1,t2,.."（回放对拍，不写盘）  --interval N（秒）  --data 根目录
"""
import argparse
import ctypes
import json
import os
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

import env_score_snap as env_snap

try:
    from cal_vis import trading_state
except ImportError:  # 以绝对路径运行时把同目录加进 sys.path
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from cal_vis import trading_state

DEFAULT_DATA = r"D:\股票\学习"
SCRIPTS = Path(__file__).resolve().parent
OVERRIDE = SCRIPTS / "intraday_override.py"

WINDOW_START = "09:25:00"
WINDOW_END = "15:10:00"
FIRST_OK_FROM = "09:35:00"      # 早于此刻的 G1/G2 属正常（数据未到）
CLOSE_AT = "15:05:00"
LUNCH_LO, LUNCH_HI = "11:31:00", "13:05:00"
GUARD_COOLDOWN = 1800
CHANGE_COOLDOWN = 900           # reason_change / delta 同类至少隔 15 分钟再报，防刷屏
HEARTBEAT_FRESH = 90            # --ensure / 双开判定：心跳多少秒内算新鲜
IDLE_HEARTBEAT = 300            # 窗外心跳降频：每 300 秒一次

DATA = Path(DEFAULT_DATA)
VIS = DATA / "vis"
HEARTBEAT = VIS / "巡检_心跳.json"
STATE = VIS / "巡检_状态.json"
SEC_PY = DATA / "sec" / "sec.py"
LEDGER = DATA / "sec" / "交接簿.json"


def now_dt():
    return datetime.now().replace(microsecond=0)


def _atomic_write(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(str(tmp), str(path))


def _read_json(path, default=None):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def _num(v):
    try:
        return None if v is None else float(v)
    except (TypeError, ValueError):
        return None


def _fmt0(v):
    x = _num(v)
    return "—" if x is None else str(int(round(x)))


def _fmt1(v):
    x = _num(v)
    return "—" if x is None else f"{x:.1f}"


def _fmt3(v):
    x = _num(v)
    return "—" if x is None else f"{x:.3f}"


def pid_alive(pid):
    if not pid:
        return False
    try:
        k32 = ctypes.windll.kernel32
        h = k32.OpenProcess(0x1000, False, int(pid))  # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            return False
        code = ctypes.c_ulong()
        k32.GetExitCodeProcess(h, ctypes.byref(code))
        k32.CloseHandle(h)
        return code.value == 259  # STILL_ACTIVE
    except Exception:
        return False


def read_heartbeat():
    return _read_json(HEARTBEAT, default=None)


def heartbeat_age(hb=None):
    hb = hb or read_heartbeat()
    if not hb or not hb.get("ts"):
        return None
    try:
        return (now_dt() - datetime.strptime(hb["ts"], "%Y-%m-%d %H:%M:%S")).total_seconds()
    except Exception:
        return None


def heartbeat_ok(hb, age):
    """心跳是否算新鲜：窗内 90 秒；窗外（in_window=False）按 IDLE_HEARTBEAT 放宽。"""
    if not hb or age is None:
        return False
    if age <= HEARTBEAT_FRESH:
        return True
    return (not hb.get("in_window")) and age <= IDLE_HEARTBEAT + 60


def write_heartbeat(n, today, in_win, cal_why=None):
    _atomic_write(HEARTBEAT, {"ts": n.strftime("%Y-%m-%d %H:%M:%S"), "pid": os.getpid(),
                              "day": today, "in_window": bool(in_win),
                              "calendar_why": cal_why})


def fresh_day(today):
    return {"day": today, "last_eval_generated": None, "last_reported": None, "first_reported": False,
            "triggered_today": False, "weakening_reported": False, "closing_reported": False,
            "had_snapshot": False, "closed": False, "evals": 0, "flags": {}}


def load_state():
    st = _read_json(STATE, default=None)
    return st if isinstance(st, dict) else None


def save_state(st):
    _atomic_write(STATE, st)


def log_line(today, rec):
    try:
        VIS.mkdir(parents=True, exist_ok=True)
        p = VIS / f"巡检_日志_{today}.jsonl"
        with p.open("a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")
    except Exception:
        pass


def run_override(replay=None, write=True):
    env = dict(os.environ, PYTHONIOENCODING="utf-8")
    cmd = [sys.executable, str(OVERRIDE), "--data", str(DATA)]
    if replay:
        cmd += ["--replay-time", replay]
    elif write:
        cmd += ["--write"]
    p = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", env=env)
    out = p.stdout or ""
    res = None
    try:
        res = json.loads(out[out.index("{"): out.rindex("}") + 1])
    except Exception:
        res = None
    return p.returncode, res, (p.stderr or "")


def run_score_write():
    """--score --write --compact：刷新 vis/环境分_实时.json（写前归档旧件）。"""
    env = dict(os.environ, PYTHONIOENCODING="utf-8")
    cmd = [sys.executable, str(OVERRIDE), "--data", str(DATA), "--score", "--write", "--compact"]
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8",
                           errors="replace", env=env)
        return p.returncode, (p.stdout or "").strip()[:200], (p.stderr or "")[-200:]
    except Exception as e:  # noqa: BLE001
        return -1, "", str(e)


def summarize(res):
    r = res.get("readings") or {}
    return {
        "generated": r.get("generated"), "date": str(r.get("date") or ""), "minute": _num(r.get("minute")),
        "zt": _num(r.get("zt")), "amount": _num(r.get("amount")), "proj_amount": _num(r.get("proj_amount")),
        "r20": _num(r.get("r20")), "state": r.get("state"), "reason": res.get("reason"),
        "triggered": bool(res.get("triggered")), "written": bool(res.get("written")),
        "weakening": bool(res.get("weakening")), "after": res.get("after") or {},
        "checked_at": res.get("checked_at"),
    }


def _tail_reason(snap):
    """snap 里是否带 locked 跟踪信息（already_triggered 时 override 返回 weakening）"""
    return snap.get("reason") == "already_triggered"


def decide(snap, st, n):
    """返回报警 kind 或 None；不改 st（由调用方记）"""
    hms = n.strftime("%H:%M:%S")
    reason = snap.get("reason") or ""
    flags = st.setdefault("flags", {})
    last = st.get("last_reported") or {}
    minute = snap.get("minute")

    if snap.get("triggered") and not st.get("triggered_today"):
        return "trigger"
    if reason == "already_triggered":
        if snap.get("weakening") and not st.get("weakening_reported"):
            return "weakening"
        if snap.get("closing_check") and not st.get("closing_reported"):
            return "closing_check"
        return None
    if reason == "G1_date":
        if FIRST_OK_FROM <= hms <= CLOSE_AT and not flags.get("no_today_data"):
            flags["no_today_data"] = True
            return "no_today_data"
        return None
    if reason == "G2_fresh":
        if hms < FIRST_OK_FROM or hms > CLOSE_AT or (LUNCH_LO <= hms < LUNCH_HI):
            flags["stale_streak"] = 0
            return None
        flags["stale_streak"] = int(flags.get("stale_streak") or 0) + 1
        if flags["stale_streak"] < 2:
            return None
        when = flags.get("stale_at")
        if when:
            try:
                if (n - datetime.strptime(when, "%Y-%m-%d %H:%M:%S")).total_seconds() < GUARD_COOLDOWN:
                    return None
            except Exception:
                pass
        flags["stale_at"] = n.strftime("%Y-%m-%d %H:%M:%S")
        flags["stale_streak"] = 0
        return "stale"
    flags["stale_streak"] = 0
    if reason == "G3_state_consistent":
        if minute is not None and minute < 60:
            return None
        if flags.get("dirty"):
            return None
        flags["dirty"] = True
        return "dirty"
    if reason in ("G4_clock", "G5_timepoint_zt", "G6_monotonic_amount", "G7_range", "G8_override",
                  "env_file_missing", "timepoint_missing"):
        if flags.get("guard:" + reason):
            return None
        flags["guard:" + reason] = True
        return "guard"
    if not st.get("first_reported"):
        # 当日首拍：静默置基线（不报警）；后续 reason_change/delta 以它为参照
        st["first_reported"] = True
        st["last_reported"] = snap
        return None
    if minute is None or minute < 60:
        return None
    if reason != (last.get("reason") or ""):
        if _in_cooldown(flags, "reason_change_at", n, CHANGE_COOLDOWN):
            return None
        flags["reason_change_at"] = n.strftime("%Y-%m-%d %H:%M:%S")
        return "reason_change"
    delta_hit = False
    zt, azt = snap.get("zt"), last.get("zt")
    if zt is not None and azt is not None and abs(zt - azt) >= 3:
        delta_hit = True
    amt, aamt = snap.get("amount"), last.get("amount")
    if amt is not None and aamt and abs(amt - aamt) / aamt >= 0.01:
        delta_hit = True
    if snap.get("state") != last.get("state"):
        delta_hit = True
    if not delta_hit:
        return None
    if _in_cooldown(flags, "delta_at", n, CHANGE_COOLDOWN):
        return None
    flags["delta_at"] = n.strftime("%Y-%m-%d %H:%M:%S")
    return "delta"


def _in_cooldown(flags, key, n, seconds):
    when = flags.get(key)
    if not when:
        return False
    try:
        return (n - datetime.strptime(when, "%Y-%m-%d %H:%M:%S")).total_seconds() < seconds
    except Exception:
        return False


def alert_line(kind, snap, n, extra=""):
    gen = snap.get("generated") or ""
    hhmm = gen[11:16] if len(gen) >= 16 else gen
    s = (f"I17_ALERT kind={kind} at={n.strftime('%H:%M')} gen={hhmm} reason={snap.get('reason')} "
         f"zt={_fmt0(snap.get('zt'))} amt={_fmt1(snap.get('amount'))} proj={_fmt1(snap.get('proj_amount'))} "
         f"r20={_fmt3(snap.get('r20'))} state={snap.get('state')}")
    if extra:
        s += " " + extra
    if kind != "close":
        s += " restart=1"
    return s


def close_line(st, n):
    last = st.get("last_reported") or {}
    snap = last
    return (f"I17_ALERT kind=close date={n.strftime('%Y-%m-%d')} snaps={st.get('evals')} "
            f"triggered={'1' if st.get('triggered_today') else '0'} "
            f"last_reported_reason={snap.get('reason')} zt={_fmt0(snap.get('zt'))} amt={_fmt1(snap.get('amount'))} "
            f"state={snap.get('state')}")


def handoff_exists_today():
    led = _read_json(LEDGER, default={}) or {}
    today = now_dt().strftime("%Y-%m-%d")
    for h in led.get("handoff") or []:
        if (h.get("date") == today and h.get("member") == "vis"
                and "I17 盘中实时改判触发" in str(h.get("what") or "")):
            return h.get("id") or "?"
    return None


def do_handoff(snap, n):
    """触发时写 sec 交接簿（走 sec.py handoff，取号/守卫沿用）。返回结果说明。"""
    if not SEC_PY.exists():
        return f"handoff_skip=no_sec_py"
    hit = handoff_exists_today()
    if hit:
        return f"handoff_skip=dup({hit})"
    after = snap.get("after") or {}
    gen = snap.get("generated") or ""
    hhmm = gen[11:16] if len(gen) >= 16 else gen
    what = (f"I17 盘中实时改判触发 {hhmm} zt={_fmt0(snap.get('zt'))} 额={_fmt1(snap.get('amount'))}亿 "
            f"改后参与率={_fmt0(after.get('participation'))}% 上限={_fmt0(after.get('position_cap'))}%")
    env = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONUTF8="1")
    try:
        p = subprocess.run([sys.executable, str(SEC_PY), "handoff", "--member", "vis",
                            "--what", what, "--path", "vis\\盘中改判.json"],
                           cwd=str(SEC_PY.parent), capture_output=True, text=True,
                           encoding="utf-8", errors="replace", env=env)
        if p.returncode != 0:
            return f"handoff_fail_rc={p.returncode} err={(p.stderr or '')[-200:]}"
        return "handoff_ok"
    except Exception as e:  # noqa: BLE001
        return f"handoff_exc={e}"


def mark_reported(st, kind, snap, n, extra=""):
    st["last_reported"] = snap
    if kind == "first":
        st["first_reported"] = True
    elif kind == "trigger":
        st["triggered_today"] = True
    elif kind == "weakening":
        st["weakening_reported"] = True
    elif kind == "closing_check":
        st["closing_reported"] = True
    rec = dict(snap)
    rec.pop("after", None)
    st.setdefault("reports", []).append({"kind": kind, "at": n.strftime("%Y-%m-%d %H:%M:%S"),
                                         "gen": snap.get("generated"), "reason": snap.get("reason"),
                                         "extra": extra})
    return st


def cmd_ensure():
    hb = read_heartbeat()
    age = heartbeat_age(hb)
    if hb and pid_alive(hb.get("pid")) and heartbeat_ok(hb, age):
        print(f"alive pid={hb.get('pid')} ts={hb.get('ts')}")
        return 0
    print(f"not_running hb={hb.get('ts') if hb else None} age={age} pid={hb.get('pid') if hb else None}")
    return 0


def cmd_replay(times):
    """times: 逗号分隔 'YYYY-MM-DD HH:MM:SS' 列表；内存态顺序推演，不写盘。"""
    st = None
    for t in [x.strip() for x in times.split(",") if x.strip()]:
        n = datetime.strptime(t, "%Y-%m-%d %H:%M:%S")
        today = n.strftime("%Y%m%d")
        if st is None or st.get("day") != today:
            st = fresh_day(today)
        rc, res, err = run_override(replay=t, write=False)
        if res is None:
            print(f"{t} | override_failed rc={rc} err={err[-120:]}")
            continue
        snap = summarize(res)
        kind = decide(snap, st, n)
        print(f"{t} | {snap['reason']:<26} zt={_fmt0(snap['zt'])} amt={_fmt1(snap['amount'])} "
              f"state={snap['state']} | => {kind or 'quiet'}")
        if kind:
            mark_reported(st, kind, snap, n)
    return 0


def cmd_once():
    n = now_dt()
    rc, res, err = run_override()
    if res is None:
        print(json.dumps({"error": "override_failed", "rc": rc, "err": err[-500:]}, ensure_ascii=False))
        return 2
    snap = summarize(res)
    st = load_state() or fresh_day(n.strftime("%Y%m%d"))
    if st.get("day") != n.strftime("%Y%m%d"):
        st = fresh_day(n.strftime("%Y%m%d"))
    kind = decide(snap, st, n)
    print(json.dumps({"snap": snap, "decision": kind, "state_day": st.get("day")},
                     ensure_ascii=False, indent=2))
    return 0


def main(argv=None):
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass
    ap = argparse.ArgumentParser(description="vis I17 后台巡检 loop")
    ap.add_argument("--data", default=DEFAULT_DATA)
    ap.add_argument("--interval", type=int, default=20)
    ap.add_argument("--once", action="store_true", help="评估一拍打印决策 JSON（不写状态）")
    ap.add_argument("--ensure", action="store_true", help="读心跳判断 loop 是否在跑")
    ap.add_argument("--replay", default=None, help="回放对拍：逗号分隔时刻列表")
    args = ap.parse_args(argv)

    global DATA, VIS, HEARTBEAT, STATE, SEC_PY, LEDGER
    DATA = Path(args.data)
    VIS = DATA / "vis"
    HEARTBEAT = VIS / "巡检_心跳.json"
    STATE = VIS / "巡检_状态.json"
    SEC_PY = DATA / "sec" / "sec.py"
    LEDGER = DATA / "sec" / "交接簿.json"

    if args.ensure:
        return cmd_ensure()
    if args.replay:
        return cmd_replay(args.replay)
    if args.once:
        return cmd_once()

    # ---------- 双开守卫
    hb = read_heartbeat()
    age = heartbeat_age(hb)
    if (hb and hb.get("pid") not in (None, os.getpid()) and pid_alive(hb.get("pid"))
            and heartbeat_ok(hb, age)):
        print(f"already running pid={hb.get('pid')} ts={hb.get('ts')}")
        return 1

    last_hb = 0.0
    last_score_ts = 0.0
    while True:
        n = now_dt()
        today = n.strftime("%Y%m%d")
        hms = n.strftime("%H:%M:%S")
        _td_ok, _td_why = trading_state(n)
        in_win = _td_ok and (WINDOW_START <= hms <= WINDOW_END)
        now_ts = time.time()
        if in_win or now_ts - last_hb >= IDLE_HEARTBEAT:
            try:
                write_heartbeat(n, today, in_win, _td_why)
            except Exception:
                pass
            last_hb = now_ts

        if in_win:
            if now_ts - last_score_ts >= 55:
                last_score_ts = now_ts
                _sc_rc, _sc_out, _sc_err = run_score_write()
                if _sc_rc != 0:
                    log_line(today, {"kind": "score_refresh_failed",
                                     "at": n.strftime("%Y-%m-%d %H:%M:%S"),
                                     "rc": _sc_rc, "err": str(_sc_err)[:200]})
            st = load_state()
            if not st or st.get("day") != today:
                st = fresh_day(today)
                save_state(st)

            # 15:05 收尾：只在日志记一行 close，不打印、不退出（loop 跨日常驻）
            if hms >= CLOSE_AT and not st.get("closed"):
                st["closed"] = True
                save_state(st)
                if st.get("had_snapshot"):
                    log_line(today, {"kind": "close", "at": n.strftime("%Y-%m-%d %H:%M:%S"),
                                     "date": today, "evals": st.get("evals"),
                                     "triggered": bool(st.get("triggered_today")),
                                     "last_reported_reason": (st.get("last_reported") or {}).get("reason")})

            doc = _read_json(DATA / "盘中环境.json", default={}) or {}
            gen = str(doc.get("generated") or "")
            if gen and gen != st.get("last_eval_generated"):
                try:  # 环境分快照（vis\环境分快照，留 5 天）+ 较昨日同刻对比产物；失败不影响 I17
                    env_snap.capture(doc=doc, now=n, base=str(DATA))
                except Exception:
                    pass
                rc, res, err = run_override()
                if res is None:
                    print(f"I17_ALERT kind=error at={n.strftime('%H:%M')} code=override_failed "
                          f"rc={rc} err={(err or '')[-300:]}", flush=True)
                    return 2
                snap = summarize(res)
                st["last_eval_generated"] = gen
                st["evals"] = int(st.get("evals") or 0) + 1
                if snap.get("date") == today:
                    st["had_snapshot"] = True
                kind = decide(snap, st, n)
                rec = {"at": n.strftime("%Y-%m-%d %H:%M:%S"), "generated": gen, "reason": snap["reason"],
                       "zt": snap["zt"], "amount": snap["amount"], "proj_amount": snap["proj_amount"],
                       "r20": snap["r20"], "state": snap["state"], "minute": snap["minute"],
                       "triggered": snap["triggered"], "written": snap["written"], "alerted": kind or ""}
                log_line(today, rec)
                if kind:
                    extra = ""
                    if kind == "trigger":
                        extra = do_handoff(snap, n)
                    mark_reported(st, kind, snap, n, extra)
                    save_state(st)
                    print(alert_line(kind, snap, n, extra), flush=True)
                    return 0
                save_state(st)

        time.sleep(max(5, args.interval))


if __name__ == "__main__":
    sys.exit(main())
