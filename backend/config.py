"""Server-side configuration and secret management for HerdGuard.

Secrets are kept strictly on the server (environment variables or server-only
data directory) and are never exposed to client-side JavaScript.
"""

from __future__ import annotations

import os
import secrets
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
PUBLIC_DIR = BASE_DIR / "public"
DATA_DIR = Path(os.environ.get("HERDGUARD_DATA_DIR", str(BASE_DIR / "data")))
DB_PATH = DATA_DIR / "herdguard.db"
SECRET_PATH = DATA_DIR / ".session_secret"

HOST = os.environ.get("HERDGUARD_HOST", "127.0.0.1")
PORT = int(os.environ.get("HERDGUARD_PORT", "8080"))
DEMO_MODE = os.environ.get("HERDGUARD_DEMO_MODE", "true").lower() in ("1", "true", "yes")

SESSION_COOKIE_NAME = "hg_session"
SESSION_TTL_HOURS = 24 * 7
RESET_CODE_TTL_MINUTES = 15
PBKDF2_ITERATIONS = 180_000


def ensure_data_dir() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)


def get_session_secret() -> bytes:
    """Return the server-only HMAC secret for signing/hashing session tokens."""
    env_secret = os.environ.get("HERDGUARD_SESSION_SECRET")
    if env_secret and len(env_secret) >= 32:
        return env_secret.encode("utf-8")
    ensure_data_dir()
    if SECRET_PATH.exists():
        stored = SECRET_PATH.read_text(encoding="utf-8").strip()
        if len(stored) >= 32:
            return stored.encode("utf-8")
    generated = secrets.token_hex(32)
    SECRET_PATH.write_text(generated, encoding="utf-8")
    return generated.encode("utf-8")
