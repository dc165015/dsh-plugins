# -*- coding: utf-8 -*-
r"""tdx_pull — 模仿「通达信数据下载V5.0」的取数方式（2026-12-12 研究稿）

两条通道（从 exe 逆向出的结论）：
1) 日线：HTTP 直连主站 zip  http://data.tdx.com.cn/vipdoc/hsjday.zip（约 556MB，支持 Range）
2) 分钟：内置 eltdx 协议库（TCP 主站，7709 同族），bars.get(code, period="1m")

用法：
  python tdx_pull.py dayzip --chunk 8 --out D:\通达信\...\vipdoc      # 分块续传 + 解压
  python tdx_pull.py minute --codes 600000,000001 --out D:\股票\学习\tdx\sync\minline   # 写 32B lc1
"""
from __future__ import annotations

import argparse
import os
import struct
import time
import urllib.request
import zipfile
import zlib

URL_DAY = "http://data.tdx.com.cn/vipdoc/hsjday.zip"


def _human(n):
    return f"{n/1048576:.1f}MB" if n > 1048576 else f"{n/1024:.0f}KB"


def cmd_dayzip(args):
    out_dir = args.out or r"D:\通达信\通达信AI测试版v7.82_20261127\vipdoc"
    zpath = args.zip or os.path.join(os.environ.get("TEMP", "."), "hsjday.zip")
    part = zpath + ".part"
    req = urllib.request.Request(URL_DAY, method="HEAD")
    total = int(urllib.request.urlopen(req, timeout=30).headers["Content-Length"])
    have = os.path.getsize(part) if os.path.exists(part) else 0
    print(f"zip 总大小 {_human(total)}，已下 {_human(have)}")
    fh = open(part, "ab")
    chunk = args.chunk * 1048576
    t0 = time.time()
    while have < total:
        end = min(have + chunk - 1, total - 1)
        r = urllib.request.Request(URL_DAY, headers={"Range": f"bytes={have}-{end}"})
        data = urllib.request.urlopen(r, timeout=120).read()
        if not data:
            break
        fh.write(data)
        have += len(data)
        fh.flush()
        el = time.time() - t0
        print(f"\r  {_human(have)}/{_human(total)}  {have/max(el,0.001)/1048576:.1f}MB/s", end="")
    fh.close()
    print()
    if have < total:
        print("未下完，保留 .part 供续传")
        return 1
    os.replace(part, zpath)
    n = 0
    with zipfile.ZipFile(zpath) as z:
        for info in z.infolist():
            if not info.filename.endswith(".day"):
                continue
            name = info.filename.replace("\\", "/").split("/")[-1]
            sub = "sh" if name.startswith("sh") else ("sz" if name.startswith("sz") else "bj")
            d = os.path.join(out_dir, sub, "lday")
            os.makedirs(d, exist_ok=True)
            with z.open(info) as src, open(os.path.join(d, name), "wb") as dst:
                dst.write(src.read())
            n += 1
    print(f"解压 {n} 个 .day → {out_dir}")
    return 0


def _key(code: str):
    """6 位代码 → (市场, 代码)。

    2026-12-23 修：北交所 920xxx 新代码段原先被 startsWith("9") 误判成 sh，
    `minute --codes 920097` 会写到 minline/sh/sh920097.lc1（0 根）。
    债券/基金同样按代码段区分：11x 沪债、12x 深债、15x/16x 深基金、5xx 沪基金。
    """
    c = str(code).zfill(6)
    if c.startswith(("92", "83", "87", "88", "43")):
        sub = "bj"
    elif c.startswith(("900",)):
        sub = "sh"
    elif c.startswith(("6", "9", "5", "11")):
        sub = "sh"
    elif c.startswith(("0", "3", "15", "16", "12")):
        sub = "sz"
    else:
        sub = "sh" if c.startswith("1") else "bj"
    return sub, c


def cmd_minute(args):
    from eltdx import TdxClient
    out_dir = args.out or os.path.join(r"D:\股票\学习\tdx\sync", "minline")
    codes = []
    for item in args.codes.split(","):
        item = item.strip()
        if item:
            codes.append(item.split(".")[0])
    if not codes:
        print("缺少 --codes")
        return 1
    c = TdxClient()
    written = 0
    for code in codes:
        sub, c6 = _key(code)
        path = os.path.join(out_dir, sub, f"{sub}{c6}.lc1")
        os.makedirs(os.path.dirname(path), exist_ok=True)
        k = c.bars.get(f"{sub}{c6}", period="1m", count=args.count)
        recs = []
        for b in k.bars:
            t = b.time
            mins = t.hour * 60 + t.minute
            dt = (t.year - 2004) * 2048 + t.month * 100 + t.day
            recs.append(struct.pack("<HHfffffII", dt, mins, float(b.open), float(b.high),
                                    float(b.low), float(b.close), float(getattr(b, "amount", 0) or 0),
                                    int((getattr(b, "volume_lots", 0) or 0) * 100), 0))
        with open(path, "wb") as fh:
            fh.write(b"".join(recs))
        written += len(recs)
        print(f"{code} {len(recs)} 根 → {path}", flush=True)
        time.sleep(args.sleep)
    print(f"共写 {written} 根")
    return 0


def _lc1_last(path):
    try:
        raw = open(path, "rb").read()
    except OSError:
        return None
    if len(raw) < 32:
        return None
    dt, tm = struct.unpack("<HH", raw[-32:-28])
    return dt, tm


def _scan_lc1(root):
    out = []
    for sub in ("sh", "sz", "bj"):
        d = os.path.join(root, sub, "minline")
        if not os.path.isdir(d):
            continue
        for fn in os.listdir(d):
            if fn.endswith(".lc1") and len(fn) > 8:
                stem = fn[:-4]
                code = stem[2:] if stem.startswith(sub) else stem
                if code.isdigit():
                    out.append((sub, code))
    return out


def cmd_fillall(args):
    from eltdx import TdxClient
    root = args.root or r"D:\通达信\通达信AI测试版v7.82_20261127\vipdoc"
    items = _scan_lc1(root)
    if args.shard:
        i, n = args.shard.split("/")
        items = [x for x in items if (zlib.crc32(x[1].encode()) % int(n)) == int(i)]
    print(f"待处理 {len(items)} 个 lc1，限速 {args.sleep}s/只")
    c = TdxClient()
    done = skip = fail = 0
    t0 = time.time()
    for i, (sub, code6) in enumerate(items):
        path = os.path.join(root, sub, "minline", f"{sub}{code6}.lc1")
        last = _lc1_last(path)
        try:
            k = c.bars.get(f"{sub}{code6}", period="1m", count=args.count)
            bars = list(k.bars)
        except Exception:
            fail += 1
            continue
        recs = []
        for b in bars:
            t = b.time
            dt = (t.year - 2004) * 2048 + t.month * 100 + t.day
            mins = t.hour * 60 + t.minute
            if last and (dt < last[0] or (dt == last[0] and mins <= last[1])):
                continue
            recs.append(struct.pack("<HHfffffII", dt, mins, float(b.open), float(b.high),
                                    float(b.low), float(b.close), float(getattr(b, "amount", 0) or 0),
                                    int((getattr(b, "volume_lots", 0) or 0) * 100), 0))
        if not recs:
            skip += 1
        else:
            old = os.path.getsize(path)
            with open(path, "ab") as fh:
                fh.write(b"".join(recs))
            got = _lc1_last(path)
            want = bars[-1].time if bars else None
            if got and want and (got[0] != (want.year - 2004) * 2048 + want.month * 100 + want.day or got[1] != want.hour * 60 + want.minute):
                with open(path, "r+b") as fh:
                    fh.truncate(old)
                fail += 1
            else:
                done += 1
        if (i + 1) % 100 == 0:
            print(f"  {i+1}/{len(items)}  写入 {done} 跳过 {skip} 失败 {fail}  {time.time()-t0:.0f}s", flush=True)
        time.sleep(args.sleep)
    print(f"完成：写入 {done} / 跳过 {skip} / 失败 {fail}，用时 {time.time()-t0:.0f}s")


BASE = "http://data.tdx.com.cn"


def _get(url, timeout=60):
    return urllib.request.urlopen(url, timeout=timeout).read()


def _md5(path):
    import hashlib
    h = hashlib.md5()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _sidecar_path(path):
    return path + ".servmd5"


def _write_sidecar(path, md5sum, size):
    """记下「按主站版本接受」的 md5,size；索引滞后时索引里的 md5 是旧版，靠它下次跳过。"""
    try:
        with open(_sidecar_path(path), "w", encoding="utf-8") as fh:
            fh.write("%s,%d\n" % (md5sum, size))
    except OSError:
        pass


def _drop_sidecar(path):
    try:
        os.remove(_sidecar_path(path))
    except OSError:
        pass


def _sidecar_matches(path, cur_md5=None):
    try:
        with open(_sidecar_path(path), "r", encoding="utf-8") as fh:
            txt = fh.read().strip()
    except OSError:
        return False
    parts = txt.split(",")
    if len(parts) < 2 or not parts[1].strip().isdigit():
        return False
    md5s, size = parts[0].strip(), int(parts[1].strip())
    try:
        if os.path.getsize(path) != size:
            return False
    except OSError:
        return False
    cur = cur_md5 if cur_md5 else _md5(path)
    return bool(md5s) and cur == md5s


def _index(url):
    txt = _get(url).decode("utf-8", "replace")
    rows = []
    for ln in txt.splitlines():
        p = ln.strip().split(",")
        if len(p) >= 2 and p[0]:
            size = int(p[2]) if len(p) > 2 and p[2].isdigit() else 0
            rows.append((p[0], p[1], size))
    return rows


def _fetch_many(rows, dest, workers, limit=0, extract=False, tries=3):
    """并发下载：单文件失败退避重试，原子落盘，仍失败的记名返回。

    教训（2026-12-16 07:36 盘前）：gpszsh 索引在 07:35 前后换新，主站内容尚未全量同步，
    这段窗口里 md5 必然对不上；旧实现把它计为 fail 却不重试、不记名、也不区分原因，
    只能整包重跑才发现收敛。现在：单文件退避重试 + 先写 .part 再替换 + 失败清单 +
    有失败时返回退出码 2，调用方据此决定是否重跑。
    """
    from concurrent.futures import ThreadPoolExecutor

    rel = "tdxfin/" if extract else "tdxgp/"

    def download(name, md5sum, size, allow_drift=False):
        data = _get(BASE + "/" + rel + name, timeout=180)
        n = len(data)
        grow = (n - size) if size else 0
        why = ""
        if size and grow < 0:
            # 下发比索引小：索引已换新版而镜像回退，重试无意义 —— 保留旧文件、直接报
            raise IOError(f"size {n} < index {size}（疑似截断）")
        if size and grow > 0:
            if not allow_drift:
                raise IOError(f"size {n} > index {size}（索引滞后主站）")
            why = f"尺寸 {size}→{n}（索引滞后主站）"
        if md5sum and _md5_bytes(data) != md5sum:
            if not (allow_drift and grow >= 0):
                raise ValueError("md5 != index（索引已更新/镜像未同步）")
            why = why or f"md5 不一致（尺寸 {n}）"
        path = os.path.join(dest, name)
        tmp = path + f".part{os.getpid()}"
        with open(tmp, "wb") as fh:
            fh.write(data)
        os.replace(tmp, path)
        if extract:
            with zipfile.ZipFile(path) as z:
                for info in z.infolist():
                    tgt = os.path.join(dest, info.filename.replace("\\", "/").split("/")[-1])
                    with z.open(info) as src, open(tgt, "wb") as out:
                        out.write(src.read())
        if why:
            _write_sidecar(path, _md5_bytes(data), n)
            print(f"  [drift] {name} {why}，按主站版本落盘", flush=True)
            return "drift"
        return "ok"

    def job(row):
        name, md5sum, size = row
        path = os.path.join(dest, name)
        if os.path.exists(path):
            cur = _md5(path)
            if md5sum and cur == md5sum:
                _drop_sidecar(path)  # 精确命中：清掉历史漂移侧车
                return ("skip", name, "")
            if _sidecar_matches(path, cur):
                return ("skip", name, "")  # 已按主站版本接受过，不重复发 GET
        err = ""
        for attempt in range(tries):
            try:
                return (download(name, md5sum, size, allow_drift=(attempt > 0)), name, "")
            except Exception as e:
                err = f"{type(e).__name__}: {e}"[:120]
                if attempt + 1 < tries:
                    time.sleep(1.5 * (attempt + 1))
        return ("fail", name, err)

    use = rows[:limit] if limit else rows
    stat = {"ok": 0, "skip": 0, "fail": 0, "drift": 0}
    fails = []
    drifts = []
    with ThreadPoolExecutor(max_workers=workers) as ex:
        futs = [ex.submit(job, row) for row in use]
        for fut in futs:
            try:
                st, name, err = fut.result()
            except Exception as e:
                st, name, err = "fail", "?", f"{type(e).__name__}: {e}"[:120]
            st = st if st in ("ok", "skip", "fail", "drift") else "fail"
            stat[st] += 1
            if st == "fail":
                fails.append((name, err))
            elif st == "drift":
                drifts.append(name)
    stat["fails"] = fails
    stat["drifts"] = drifts
    return stat

def _md5_bytes(data):
    import hashlib
    return hashlib.md5(data).hexdigest()


def _report(label, stat, dest):
    """打印统计并给出退出码：fail>0 或漂移>50 才算异常（漂移是索引滞后主站的正常抖动）。"""
    fails = stat.pop("fails", [])
    drifts = stat.pop("drifts", [])
    note = f"（漂移 {len(drifts)} 个）" if drifts else ""
    print(f"{label}：{stat} → {dest}{note}", flush=True)
    if drifts:
        print(f"  漂移放行 {len(drifts)} 个（索引滞后主站，已按主站版本落盘）：", flush=True)
        for name in drifts[:10]:
            print(f"    {name}", flush=True)
        if len(drifts) > 10:
            print(f"    …其余 {len(drifts) - 10} 个", flush=True)
    if fails:
        print(f"  失败 {len(fails)} 个（已重试）：", flush=True)
        for name, err in fails[:20]:
            print(f"    {name}  {err}", flush=True)
        if len(fails) > 20:
            print(f"    …其余 {len(fails) - 20} 个", flush=True)
    if len(drifts) > 50:
        print(f"  漂移过多（{len(drifts)} > 50），按异常返回 2", flush=True)
        return 2
    return 2 if fails else 0


def cmd_fin(args):
    dest = os.path.join(args.root or r"D:\通达信\通达信AI测试版v7.82_20261127\vipdoc", "cw")
    os.makedirs(dest, exist_ok=True)
    rows = _index(BASE + "/tdxfin/gpcw.txt")
    st = _fetch_many(rows, dest, args.workers, args.limit, extract=True, tries=args.tries)
    return _report("专财 gpcw", st, dest)


def cmd_gp(args):
    dest = os.path.join(args.root or r"D:\通达信\通达信AI测试版v7.82_20261127\vipdoc", "cw")
    os.makedirs(dest, exist_ok=True)
    rows = _index(BASE + "/tdxgp/gpszsh.txt")
    st = _fetch_many(rows, dest, args.workers, args.limit, extract=False, tries=args.tries)
    return _report("股票数据包 gps*", st, dest)


def main():
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="cmd", required=True)
    d = sub.add_parser("dayzip"); d.add_argument("--chunk", type=int, default=8)
    d.add_argument("--out"); d.add_argument("--zip"); d.set_defaults(func=cmd_dayzip)
    m = sub.add_parser("minute"); m.add_argument("--codes", default="")
    m.add_argument("--out"); m.add_argument("--count", type=int, default=1210)
    m.add_argument("--sleep", type=float, default=0.2); m.set_defaults(func=cmd_minute)
    fa = sub.add_parser("fillall"); fa.add_argument("--root"); fa.add_argument("--count", type=int, default=800)
    fa.add_argument("--sleep", type=float, default=0.12); fa.add_argument("--shard")
    fi = sub.add_parser("fin"); fi.add_argument("--root"); fi.add_argument("--workers", type=int, default=8)
    fi.add_argument("--limit", type=int, default=0); fi.add_argument("--tries", type=int, default=3)
    fi.set_defaults(func=cmd_fin)
    g = sub.add_parser("gp"); g.add_argument("--root"); g.add_argument("--workers", type=int, default=8)
    g.add_argument("--limit", type=int, default=0); g.add_argument("--tries", type=int, default=3)
    g.set_defaults(func=cmd_gp)
    fa.set_defaults(func=cmd_fillall)
    a = p.parse_args()
    return a.func(a) or 0


if __name__ == "__main__":
    raise SystemExit(main())
if __name__ == "__main__":
    raise SystemExit(main())
