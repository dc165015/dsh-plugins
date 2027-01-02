# -*- coding: utf-8 -*-
"""task_health.py — tdx 计划任务只读体检（不改任何任务定义）。

用途：检查 7 条 tdx 计划任务的动作串与 WorkingDirectory 是否指向现役路径。
背景：2027-01-01 源目录退场 + 同步链路径归一（旧 股票/学习/tdx_sync 与
default-workspace/dsh-tdx 已不存在），任务动作串若仍指旧路径则进程进不了 bat
（表现为 Result=2 / ERROR_FILE_NOT_FOUND，日志无新行）。

退出码：0 全部 OK / 1 有 WARN / 2 有 FAIL

用法：
  python task_health.py                  # 表格输出
  python task_health.py --json           # JSON 输出（给上层脚本消费）
  python task_health.py --extra pools-day   # 额外体检某条任务（只读）
"""
import argparse
import json
import os
import subprocess
import sys

BS = chr(92)
Q = chr(34)

SYNC_ROOT = "D:/股票/学习/tdx/sync"
SCRIPTS_ROOT = "D:/股票/股评/dsh_plugins_release/plugins/dsh-tdx/scripts"

# 已退场路径标记（命中即 FAIL）
RETIRED = [
    "股票/学习/tdx_sync",
    "default-workspace/dsh-tdx",
]

# 靠 WorkingDirectory 解析脚本的任务 -> 依赖脚本名
WD_REQUIRED = {
    "TdxData_Premarket": "premarket_all.py",
}

EXPECTED_TASKS = [
    "TdxData_Premarket",
    "TdxData_Snap",
    "TdxData_" + "盘后链",
    "TdxData_Catchup",
    "TdxData_" + "盘前",
    "pools-day",
    "options-chain-day",
]

PS_TEMPLATE = """
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$names = @(__NAMES__)
$out = @()
Get-ScheduledTask | Where-Object { $names -contains $_.TaskName } | ForEach-Object {
    $t = $_
    $i = $t | Get-ScheduledTaskInfo
    $a = @($t.Actions | ForEach-Object { [pscustomobject]@{ exec = [string]$_.Execute; args = [string]$_.Arguments; wd = [string]$_.WorkingDirectory } })
    $out += [pscustomobject]@{ name = $t.TaskName; path = [string]$t.TaskPath; state = [string]$t.State; actions = $a; last = [string]$i.LastRunTime; result = $i.LastTaskResult; next = [string]$i.NextRunTime }
}
ConvertTo-Json -InputObject $out -Depth 6 -Compress
"""


def norm(p):
    return p.replace(BS, "/").strip()


def ps_body(names):
    quoted = ",".join(["'" + n + "'" for n in names])
    return PS_TEMPLATE.replace("__NAMES__", quoted)


def query_tasks(names):
    """一次性读全部任务（只读），返回 (name -> dict, 错误串)。"""
    script = ps_body(names)
    r = None
    last_err = ""
    for exe in ("pwsh", "powershell"):
        try:
            r = subprocess.run(
                [exe, "-NoProfile", "-NonInteractive", "-Command", script],
                capture_output=True, text=True, encoding="utf-8", timeout=180,
            )
        except FileNotFoundError:
            last_err = exe + " 不可用"
            continue
        if r.returncode == 0 and (r.stdout or "").strip():
            break
        last_err = exe + " rc=" + str(r.returncode) + " " + (r.stderr or "").strip()[:160]
        r = None
    if r is None:
        return None, last_err or "读取失败"
    txt = (r.stdout or "").strip()
    if not txt:
        return {}, ""
    try:
        data = json.loads(txt)
    except Exception as e:
        return None, "JSON 解析失败: " + str(e)
    if isinstance(data, dict):
        data = [data]
    return {d.get("name"): d for d in data if isinstance(d, dict)}, ""


def extract_paths(act):
    out = []
    ex = norm(act.get("exec") or "")
    if ex:
        out.append(("exec", ex))
    args = act.get("args") or ""
    if Q in args:
        parts = args.split(Q)
        for i in range(1, len(parts), 2):
            p = norm(parts[i])
            if p:
                out.append(("arg", p))
    else:
        for tok in args.split():
            tok = norm(tok)
            if tok.lower().endswith((".py", ".pyw", ".bat", ".cmd", ".exe")):
                out.append(("arg", tok))
    return out


def check_one(name, info):
    lines = []
    if info is None:
        return "FAIL", ["任务不存在（可能已删除或名称不符）"]
    lines.append(
        "state=" + (info.get("state") or "")
        + " last=" + (info.get("last") or "-")
        + " result=" + str(info.get("result"))
        + " next=" + (info.get("next") or "-")
    )
    acts = info.get("actions") or []
    if isinstance(acts, dict):
        acts = [acts]
    if not acts:
        return "FAIL", lines + ["无动作定义"]
    fails = 0
    warns = 0
    for a in acts:
        wd = norm(a.get("wd") or "")
        for kind, p in extract_paths(a):
            low = p.lower()
            hit = [m for m in RETIRED if m.lower() in low]
            if hit:
                fails += 1
                hint = "（junction 兜底中，仍可解析）" if os.path.exists(p) else "（且现在已解析不到）"
                lines.append("  " + kind + "  FAIL 已退场路径(" + hit[0] + ")  " + p + hint)
            elif low.endswith(".exe") and not os.path.exists(p):
                warns += 1
                lines.append("  " + kind + "  WARN 解释器不在该路径  " + p)
            elif not os.path.exists(p):
                fails += 1
                lines.append("  " + kind + "  FAIL 路径不存在  " + p)
            else:
                lines.append("  " + kind + "  OK   " + p)
        if wd:
            hit = [m for m in RETIRED if m.lower() in wd.lower()]
            if hit:
                fails += 1
                hint = "（junction 兜底中，仍可解析）" if os.path.isdir(wd) else "（且现在已解析不到）"
                lines.append("  wd   FAIL 已退场路径(" + hit[0] + ")  " + wd + hint)
            elif not os.path.isdir(wd):
                fails += 1
                lines.append("  wd   FAIL 目录不存在  " + wd)
            else:
                lines.append("  wd   OK   " + wd)
        need = WD_REQUIRED.get(name)
        if need:
            probe = (wd.rstrip("/") + "/" + need) if wd else ""
            if not probe or not os.path.exists(probe):
                fails += 1
                lines.append("  dep  FAIL 动作靠 WD 解析但缺 " + need + "（WD=" + (wd or "空") + "）")
            else:
                lines.append("  dep  OK   " + need + " 可经 WD 解析")
    if fails:
        return "FAIL", lines
    if warns:
        return "WARN", lines
    return "OK", lines


def main():
    ap = argparse.ArgumentParser(description="tdx 计划任务只读体检（动作串路径 + WorkingDirectory）")
    ap.add_argument("--json", action="store_true", help="输出 JSON")
    ap.add_argument("--json-out", default=None, metavar="PATH", help="另把 JSON 以 UTF-8 写盘（给上层/回执留证）")
    ap.add_argument("--extra", nargs="*", default=[], help="额外体检的任务名（只读）")
    args = ap.parse_args()

    # 统一 UTF-8 输出：Windows 下 Python 默认按 locale(cp936) 写 stdout，
    # pwsh/上层按 UTF-8 解码会把中文变成乱码（tdx-G17 的第三坑）。
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

    tasks, err = query_tasks(EXPECTED_TASKS + list(args.extra))
    if tasks is None:
        print("[task_health] 读取计划任务失败: " + err)
        return 2

    results = []
    worst = 0
    for name in EXPECTED_TASKS + list(args.extra):
        st, lines = check_one(name, tasks.get(name))
        results.append({"task": name, "status": st, "detail": lines})
        worst = max(worst, {"OK": 0, "WARN": 1, "FAIL": 2}[st])

    if args.json or args.json_out:
        payload = json.dumps({
            "sync_root": SYNC_ROOT,
            "scripts_root": SCRIPTS_ROOT,
            "results": results,
            "worst": worst,
        }, ensure_ascii=False, indent=2)
        if args.json_out:
            with open(args.json_out, "w", encoding="utf-8", newline="\n") as f:
                f.write(payload + "\n")
        if args.json:
            print(payload)
    if not args.json:
        # 人读格式
        print("[task_health] 应指: sync=" + SYNC_ROOT + " | scripts=" + SCRIPTS_ROOT)
        for r in results:
            print(("[" + r["status"] + "]").ljust(8) + r["task"])
            for ln in r["detail"]:
                print("        " + ln)
        bad = [r["task"] for r in results if r["status"] != "OK"]
        print("[task_health] 体检 " + str(len(results)) + " 条: OK=" + str(len(results) - len(bad))
              + " 异常=" + str(len(bad)) + (" -> " + ", ".join(bad) if bad else ""))
    return worst


if __name__ == "__main__":
    sys.exit(main())
