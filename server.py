"""HerdGuard local application server (Static SPA + Secure REST API + SQLite).

Run with:
    python server.py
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

        def _send_bytes(self, status: int, headers: dict[str, str], data: bytes) -> None:
            self.send_response(status)
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
            for k, v in headers.items():
                self.send_header(k, v)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def _handle_api(self, method: str) -> None:
            length = int(self.headers.get("Content-Length") or 0)
            if length > 2_000_000:
                self._send_bytes(413, {"Content-Type": "application/json"}, b'{"error":"Request payload too large."}')
                return
            body = self.rfile.read(length) if length > 0 else b""
            cookie = self.headers.get("Cookie")
            with db_lock:
                status, headers, data = api.handle_api_request(conn, method, self.path, body, cookie)
            self._send_bytes(status, headers, data)

        def _serve_static(self) -> None:
            parsed = urlparse(self.path)
            rel = parsed.path.lstrip("/") or "index.html"
            public_root = config.PUBLIC_DIR.resolve()
            target = (public_root / rel).resolve()
            # Prevent directory traversal
            try:
                target.relative_to(public_root)
            except ValueError:
                self._send_bytes(403, {"Content-Type": "text/plain"}, b"Forbidden")
                return

            if not target.exists() or target.is_dir():
                # SPA fallback for client routes
                target = public_root / "index.html"

            ctype, _ = mimetypes.guess_type(str(target))
            ctype = ctype or "application/octet-stream"
            if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
                ctype += "; charset=utf-8"

            data = target.read_bytes()
            headers = {"Content-Type": ctype}
            if target.name == "sw.js":
                headers["Service-Worker-Allowed"] = "/"
                headers["Cache-Control"] = "no-cache"
            else:
                headers["Cache-Control"] = "no-cache"
            self._send_bytes(200, headers, data)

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
