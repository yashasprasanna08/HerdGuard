"""HerdGuard application server (Static SPA + Secure REST API + SQLite).

Works locally (`python server.py`) and on container/PaaS hosts (Render, Railway,
Fly.io, Cloud Run) using $PORT and 0.0.0.0 binding automatically.
"""

from __future__ import annotations

import mimetypes
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

from backend import api, config, db, seed

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/manifest+json", ".json")
mimetypes.add_type("image/svg+xml", ".svg")


def create_server(host: str = config.HOST, port: int = config.PORT, db_path: Path | None = None) -> ThreadingHTTPServer:
    conn = db.init_db(db_path)
    seed.seed_if_empty(conn)
    db_lock = threading.Lock()

    class HerdGuardHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args) -> None:
            if os.environ.get("HERDGUARD_QUIET", "").lower() in ("1", "true"):
                return
            super().log_message(format, *args)

        def _send_bytes(self, status: int, headers: dict[str, str], data: bytes, head_only: bool = False) -> None:
            self.send_response(status)
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
            is_https = (self.headers.get("X-Forwarded-Proto") or "").lower() == "https"
            for k, v in headers.items():
                if k == "Set-Cookie" and is_https and "; Secure" not in v:
                    v = v + "; Secure"
                self.send_header(k, v)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            if not head_only:
                self.wfile.write(data)

        def _handle_api(self, method: str, head_only: bool = False) -> None:
            length = int(self.headers.get("Content-Length") or 0)
            if length > 2_000_000:
                self._send_bytes(413, {"Content-Type": "application/json"}, b'{"error":"Request payload too large."}', head_only=head_only)
                return
            body = self.rfile.read(length) if length > 0 else b""
            cookie = self.headers.get("Cookie")
            with db_lock:
                status, headers, data = api.handle_api_request(conn, method, self.path, body, cookie)
            self._send_bytes(status, headers, data, head_only=head_only)

        def _serve_static(self, head_only: bool = False) -> None:
            parsed = urlparse(self.path)
            rel = parsed.path.lstrip("/") or "index.html"
            public_root = config.PUBLIC_DIR.resolve()
            target = (public_root / rel).resolve()
            try:
                target.relative_to(public_root)
            except ValueError:
                self._send_bytes(403, {"Content-Type": "text/plain"}, b"Forbidden", head_only=head_only)
                return

            if not target.exists() or target.is_dir():
                target = public_root / "index.html"

            ctype, _ = mimetypes.guess_type(str(target))
            ctype = ctype or "application/octet-stream"
            if target.name == "manifest.json":
                ctype = "application/manifest+json; charset=utf-8"
            elif ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
                ctype += "; charset=utf-8"

            data = target.read_bytes()
            headers = {"Content-Type": ctype, "Cache-Control": "no-cache"}
            if target.name == "sw.js":
                headers["Service-Worker-Allowed"] = "/"
                headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
            elif target.suffix == ".png" or target.suffix == ".svg":
                headers["Cache-Control"] = "public, max-age=86400"
            self._send_bytes(200, headers, data, head_only=head_only)

        def do_HEAD(self) -> None:
            if self.path.startswith("/api/"):
                self._handle_api("GET", head_only=True)
            else:
                self._serve_static(head_only=True)

        def do_GET(self) -> None:
            if self.path.startswith("/api/"):
                self._handle_api("GET")
            else:
                self._serve_static()

        def do_POST(self) -> None:
            if self.path.startswith("/api/"):
                self._handle_api("POST")
            else:
                self._send_bytes(405, {"Content-Type": "text/plain"}, b"Method Not Allowed")

        def do_PATCH(self) -> None:
            if self.path.startswith("/api/"):
                self._handle_api("PATCH")
            else:
                self._send_bytes(405, {"Content-Type": "text/plain"}, b"Method Not Allowed")

        def do_DELETE(self) -> None:
            if self.path.startswith("/api/"):
                self._handle_api("DELETE")
            else:
                self._send_bytes(405, {"Content-Type": "text/plain"}, b"Method Not Allowed")

    server = ThreadingHTTPServer((host, port), HerdGuardHandler)
    server._hg_conn = conn  # type: ignore[attr-defined]
    return server


def main() -> None:
    server = create_server(config.HOST, config.PORT)
    url = f"http://{config.HOST}:{config.PORT}"
    print(f"HerdGuard server running at {url}")
    print(f"Demo mode: {'ENABLED (simulated telemetry)' if config.DEMO_MODE else 'DISABLED'}")
    print("Press Ctrl+C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down HerdGuard server...")
    finally:
        server.server_close()
        server._hg_conn.close()  # type: ignore[attr-defined]


if __name__ == "__main__":
    main()
