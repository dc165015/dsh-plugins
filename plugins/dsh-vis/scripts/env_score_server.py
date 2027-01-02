# -*- coding: utf-8 -*-
"""vis 环境分只读 HTTP 端点（I17 派生 v1.0）

任何人（eve/ind/rev/me/dev/浏览器）无需等 vis 定时任务，一条命令读当前环境分：
    curl http://127.0.0.1:8897/score        （默认端口 8897；8899 被 TQ联动服务.py 占用）
每次请求都按 intraday_override.compute_score 现算（同一规则逻辑），并原子刷新
D:\\股票\\学习\\vis\\环境分_实时.json；计算失败时回退到上一份文件并标记 fallback。

路由：
    GET /  | /score | /api/vis/score | /env_score    → JSON（vis.env_score/1）
    GET /text                                        → 一行文字摘要 text/plain
    GET /health                                      → 服务自检
只读：不写 盘中改判.json、不改盘中环境.json、不重启 8898。
"""
import argparse
import importlib.util
import json
import os
import sys
import threading
import time
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs

HERE = Path(__file__).resolve().parent
_OVR = None
_LOCK = threading.Lock()
_STATS = {"requests": 0, "errors": 0, "started": datetime.now().strftime("%Y-%m-%d %H:%M:%S")}
_ARG = {"data": "D:\\股票\\学习", "write": True}


def _ovr():
    global _OVR
    if _OVR is None:
        spec = importlib.util.spec_from_file_location("intraday_override", HERE / "intraday_override.py")
        m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(m)
        _OVR = m
    return _OVR


def _score_path(data: str) -> Path:
    return Path(data) / "vis" / "环境分_实时.json"


def _write_score(data: str, sc: dict) -> None:
    fp = _score_path(data)
    fp.parent.mkdir(parents=True, exist_ok=True)
    tmp = fp.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(sc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, fp)


def _fresh_score(compact: bool = False) -> dict:
    """现算；失败回退上一份文件并标记 fallback。"""
    data = _ARG["data"]
    with _LOCK:
        _STATS["requests"] += 1
        try:
            sc = _ovr().compute_score(data=data)
            if _ARG["write"]:
                try:
                    _write_score(data, sc)
                except Exception as e:  # 写文件失败不影响返回
                    sc.setdefault("notes", []).append("score_file_write_failed:%s" % e)
            return sc
        except Exception as e:
            _STATS["errors"] += 1
            fb = None
            fp = _score_path(data)
            if fp.exists():
                try:
                    fb = json.loads(fp.read_text(encoding="utf-8"))
                except Exception:
                    fb = None
            if fb is None:
                return {"schema": "vis.env_score/1", "ok": False, "error": str(e),
                        "note": "计算失败且无上一份 环境分_实时.json 可回退"}
            fb = dict(fb)
            fb["fallback"] = True
            fb["fallback_reason"] = str(e)
            fb["served_at"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            return fb


def _json_bytes(obj, compact: bool) -> bytes:
    if compact:
        return json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return json.dumps(obj, ensure_ascii=False, indent=2).encode("utf-8")


class Handler(BaseHTTPRequestHandler):
    server_version = "vis-score/1.0"

    def log_message(self, fmt, *args):  # 精简日志
        sys.stderr.write("[vis-score] %s %s\n" % (datetime.now().strftime("%H:%M:%S"), fmt % args))

    def _send(self, code: int, body: bytes, ctype: str):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(body)
        except Exception:
            pass

    def do_OPTIONS(self):
        self._send(204, b"", "text/plain")

    def do_GET(self):
        u = urlparse(self.path)
        q = parse_qs(u.query)
        compact = (q.get("compact", ["0"])[0] in ("1", "true", "yes"))
        path = u.path.rstrip("/") or "/"
        try:
            if path in ("/", "/score", "/api/vis/score", "/env_score"):
                sc = _fresh_score()
                self._send(200, _json_bytes(sc, compact), "application/json; charset=utf-8")
            elif path == "/text":
                sc = _fresh_score()
                self._send(200, (sc.get("text") or json.dumps(sc, ensure_ascii=False)).encode("utf-8"),
                           "text/plain; charset=utf-8")
            elif path == "/health":
                sc = None
                fp = _score_path(_ARG["data"])
                if fp.exists():
                    try:
                        sc = json.loads(fp.read_text(encoding="utf-8"))
                    except Exception:
                        sc = None
                self._send(200, _json_bytes({
                    "ok": True, "service": "vis-score", "rule_version": "I17/v1.0",
                    "data_dir": _ARG["data"], "write": _ARG["write"],
                    "score_file": str(fp), "score_file_exists": fp.exists(),
                    "last_saved_at": sc.get("checked_at") if sc else None,
                    "last_data_ts": sc.get("data_ts") if sc else None,
                    "requests": _STATS["requests"], "errors": _STATS["errors"],
                    "started": _STATS["started"],
                }, compact), "application/json; charset=utf-8")
            else:
                self._send(404, _json_bytes({"ok": False, "error": "not_found",
                                             "routes": ["/score", "/text", "/health"]}, compact),
                           "application/json; charset=utf-8")
        except Exception as e:
            self._send(500, _json_bytes({"ok": False, "error": str(e)}, compact), "application/json; charset=utf-8")


class _Server(ThreadingHTTPServer):
    # Windows 下 SO_REUSEADDR 会让两个进程同时 bind 同一端口并互相抢流量，
    # 这里显式关闭，端口被占时直接报错退出（默认 8899 已被 TQ联动服务.py 占用，故默认 8897）。
    allow_reuse_address = False
    daemon_threads = True


def _port_busy(host: str, port: int) -> bool:
    import socket
    s = socket.socket()
    s.settimeout(0.4)
    try:
        return s.connect_ex((host, port)) == 0
    finally:
        s.close()


def main():
    ap = argparse.ArgumentParser(description="vis 环境分只读 HTTP 端点（默认 127.0.0.1:8897；8899 已被占用）")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8897)
    ap.add_argument("--data", default="D:\\股票\\学习", help="数据根目录")
    ap.add_argument("--no-write", action="store_true", help="只算不写 环境分_实时.json")
    a = ap.parse_args()
    _ARG["data"] = a.data
    _ARG["write"] = not a.no_write
    _ovr()  # 预加载，早暴露语法/路径问题
    if _port_busy(a.host, a.port):
        sys.stderr.write("[vis-score] port %s:%d already in use; pick another with --port\n" % (a.host, a.port))
        sys.exit(2)
    srv = _Server((a.host, a.port), Handler)
    sys.stderr.write("[vis-score] listening http://%s:%d  data=%s write=%s\n" % (a.host, a.port, a.data, _ARG["write"]))
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
