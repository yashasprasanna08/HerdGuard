"""Server-side configuration and secret management for HerdGuard.

Secrets are kept strictly on the server (environment variables or server-only
data directory) and are never exposed to client-side JavaScript.
Supports local dev, Render/Railway/Fly containers ($PORT + 0.0.0.0), and
read-only serverless platforms (Vercel / AWS Lambda -> /tmp).
"""

from __future__ import annotations

import hashlib
import os
import secrets
import tempfile
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
PUBLIC_DIR = BASE_DIR / "public"


def _resolve_data_dir() -> Path:
    explicit = os.environ.get("HERDGUARD_DATA_DIR")
    if explicit:
        return Path(explicit)
    if os.environ.get("VERCEL") or os.environ.get("AWS_LAMBDA_FUNCTION_NAME"):
        return Path(tempfile.gettempdir()) / "herdguard_data"
    candidate = BASE_DIR / "data"
    try:
        candidate.mkdir(parents=True, exist_ok=True)
        probe = candidate / ".write_test"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink(missing_ok=True)
        return candidate
    except OSError:
        return Path(tempfile.gettempdir()) / "herdguard_data"


DATA_DIR = _resolve_data_dir()
DB_PATH = DATA_DIR / "herdguard.db"
SECRET_PATH = DATA_DIR / ".session_secret"

# Support standard cloud $PORT env var (Render, Railway, Fly, Cloud Run, Heroku)
PORT = int(os.environ.get("PORT") or os.environ.get("HERDGUARD_PORT") or "8080")
HOST = os.environ.get("HERDGUARD_HOST") or ("0.0.0.0" if os.environ.get("PORT") else "127.0.0.1")
DEMO_MODE = os.environ.get("HERDGUARD_DEMO_MODE", "true").lower() in ("1", "true", "yes")

# Optional .env.local loader (non-overriding; never exposes secret keys to client)
def _load_dotenv_file(env_path: Path) -> None:
    if not env_path.exists():
        return
    try:
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = val
    except OSError:
        pass


_load_dotenv_file(BASE_DIR / ".env.local")
_load_dotenv_file(BASE_DIR / ".env")

SUPABASE_URL = (os.environ.get("SUPABASE_URL") or os.environ.get("NEXT_PUBLIC_SUPABASE_URL") or "").rstrip("/")
SUPABASE_PUBLISHABLE_KEY = (
    os.environ.get("SUPABASE_PUBLISHABLE_KEY")
    or os.environ.get("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY")
    or ""
)
# Server-only secret key — NEVER send to browser or include in API responses
SUPABASE_SECRET_KEY = os.environ.get("SUPABASE_SECRET_KEY") or ""
SUPABASE_JWKS_URL = (
    os.environ.get("SUPABASE_JWKS_URL")
    or (f"{SUPABASE_URL}/auth/v1/.well-known/jwks.json" if SUPABASE_URL else "")
)
SUPABASE_SYNC_ENABLED = (
    bool(SUPABASE_URL and SUPABASE_SECRET_KEY)
    and os.environ.get("HERDGUARD_DISABLE_SUPABASE_SYNC", "").lower() not in ("1", "true", "yes")
)

# Optional Google Maps JavaScript API key (browser-restricted by HTTP referrer; kept in env config)
GOOGLE_MAPS_API_KEY = (
    os.environ.get("GOOGLE_MAPS_API_KEY")
    or os.environ.get("NEXT_PUBLIC_GOOGLE_MAPS_API_KEY")
    or os.environ.get("HERDGUARD_GOOGLE_MAPS_API_KEY")
    or ""
).strip()
GOOGLE_MAPS_MAP_ID = (
    os.environ.get("GOOGLE_MAPS_MAP_ID")
    or os.environ.get("NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID")
    or ""
).strip()
MAP_PROVIDER = "google" if GOOGLE_MAPS_API_KEY else "leaflet_earth"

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
    # On Vercel serverless without an explicit env secret, derive a stable
    # per-deployment key so signed cookies remain valid across warm/cold instances.
    vercel_seed = os.environ.get("VERCEL_PROJECT_ID") or os.environ.get("VERCEL_URL")
    if os.environ.get("VERCEL") and vercel_seed:
        return hashlib.sha256(f"herdguard-vercel:{vercel_seed}".encode("utf-8")).hexdigest().encode("utf-8")
    ensure_data_dir()
    if SECRET_PATH.exists():
        stored = SECRET_PATH.read_text(encoding="utf-8").strip()
        if len(stored) >= 32:
            return stored.encode("utf-8")
    generated = secrets.token_hex(32)
    SECRET_PATH.write_text(generated, encoding="utf-8")
    return generated.encode("utf-8")
