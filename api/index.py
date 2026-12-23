"""Vercel Python Serverless API entrypoint for all /api/* routes."""

from __future__ import annotations

import threading
from http.server import BaseHTTPRequestHandler

from backend import api, db, seed

_lock = threading.Lock()
_conn = None


def _get_conn():
    global _conn
    if _conn is None:
        _conn = db.init_db()
        seed.seed_if_empty(_conn)
    return _conn


class handler(BaseHTTPRequestHandler):
    def _dispatch(self, method: str) -> None:
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length > 0 else b""
        cookie = self.headers.get("Cookie")
        with _lock:
            conn = _get_conn()
            status, headers, data = api.handle_api_request(conn, method, self.path, body, cookie)

        self.send_response(status)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        is_https = (self.headers.get("X-Forwarded-Proto") or "").lower() == "https" or True
        for k, v in headers.items():
            if k == "Set-Cookie" and is_https and "; Secure" not in v:
                v = v + "; Secure"
            self.send_header(k, v)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        self._dispatch("GET")

    def do_POST(self) -> None:
        self._dispatch("POST")

    def do_PATCH(self) -> None:
        self._dispatch("PATCH")

    def do_DELETE(self) -> None:
        self._dispatch("DELETE")
