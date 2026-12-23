"""Authentication, session management, and RBAC permission checks.

Uses DB-backed sessions with HMAC-signed token verification so sessions remain
valid both on persistent single-node servers and across stateless serverless cold starts.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
from datetime import datetime, timedelta, timezone
from http.cookies import SimpleCookie
from typing import Any

from . import config

ROLE_PERMISSIONS: dict[str, dict[str, bool]] = {
    "owner": {
        "view_all": True,
        "acknowledge_alerts": True,
        "assign_followups": True,
        "manage_zones": True,
        "delete_zones": True,
        "add_daily_records": True,
        "add_clinical_records": True,
        "edit_records": True,
        "delete_records": True,
        "edit_animal_profile": True,
        "manage_reproduction": True,
        "manage_devices": True,
        "manage_firmware": True,
        "manage_team": True,
        "manage_farm_settings": True,
        "export_reports": True,
    },
    "vet": {
        "view_all": True,
        "acknowledge_alerts": True,
        "assign_followups": True,
        "manage_zones": False,
        "delete_zones": False,
        "add_daily_records": True,
        "add_clinical_records": True,
        "edit_records": True,
        "delete_records": False,
        "edit_animal_profile": True,
        "manage_reproduction": True,
        "manage_devices": True,
        "manage_firmware": False,
        "manage_team": False,
        "manage_farm_settings": False,
        "export_reports": True,
    },
    "worker": {
        "view_all": True,
        "acknowledge_alerts": True,
        "assign_followups": True,
        "manage_zones": False,
        "delete_zones": False,
        "add_daily_records": True,
        "add_clinical_records": False,
        "edit_records": False,
        "delete_records": False,
        "edit_animal_profile": False,
        "manage_reproduction": False,
        "manage_devices": False,
        "manage_firmware": False,
        "manage_team": False,
        "manage_farm_settings": False,
        "export_reports": True,
    },
}

CLINICAL_RECORD_TYPES = {"treatment", "vaccination", "deworming", "pregnancy_check"}
DAILY_RECORD_TYPES = {"note", "milk_yield", "hoof_care", "breeding", "calving"}


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def iso_now() -> str:
    return utc_now().strftime("%Y-%m-%dT%H:%M:%SZ")


def hash_password(password: str, salt_hex: str | None = None) -> tuple[str, str]:
    salt = bytes.fromhex(salt_hex) if salt_hex else secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt,
        config.PBKDF2_ITERATIONS,
    )
    return digest.hex(), salt.hex()


def verify_password(password: str, stored_hash: str, stored_salt: str) -> bool:
    computed_hash, _ = hash_password(password, stored_salt)
    return hmac.compare_digest(computed_hash, stored_hash)


def hash_token(raw_token: str) -> str:
    secret = config.get_session_secret()
    return hmac.new(secret, raw_token.encode("utf-8"), hashlib.sha256).hexdigest()


def _sign_session_payload(payload: dict[str, Any]) -> str:
    raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    b64 = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    sig = hash_token(b64)[:32]
    return f"{b64}.{sig}"


def _verify_signed_session(token: str) -> dict[str, Any] | None:
    if "." not in token:
        return None
    b64, sig = token.split(".", 1)
    expected = hash_token(b64)[:32]
    if not hmac.compare_digest(sig, expected):
        return None
    try:
        padded = b64 + "=" * (-len(b64) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded).decode("utf-8"))
        exp = datetime.strptime(payload["exp"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
        if exp < utc_now():
            return None
        return payload
    except Exception:
        return None


def create_session(conn, user_id: str) -> str:
    row = conn.execute(
        "SELECT id, email, name, role, active_farm_id, onboarding_complete, created_at FROM users WHERE id = ?",
        (user_id,),
    ).fetchone()
    now = utc_now()
    expires = now + timedelta(hours=config.SESSION_TTL_HOURS)
    exp_iso = expires.strftime("%Y-%m-%dT%H:%M:%SZ")
    if row:
        raw_token = _sign_session_payload({
            "uid": row["id"],
            "email": row["email"],
            "name": row["name"],
            "role": row["role"],
            "farm": row["active_farm_id"],
            "onb": int(row["onboarding_complete"]),
            "exp": exp_iso,
            "nonce": secrets.token_hex(8),
        })
    else:
        raw_token = secrets.token_urlsafe(32)
    token_hash = hash_token(raw_token)
    conn.execute(
        "INSERT OR REPLACE INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
        (token_hash, user_id, exp_iso, now.strftime("%Y-%m-%dT%H:%M:%SZ")),
    )
    conn.commit()
    return raw_token


def extract_session_token(cookie_header: str | None) -> str | None:
    if not cookie_header:
        return None
    jar = SimpleCookie()
    try:
        jar.load(cookie_header)
    except Exception:
        return None
    morsel = jar.get(config.SESSION_COOKIE_NAME)
    return morsel.value if morsel else None


def get_session_user(conn, cookie_header: str | None) -> dict[str, Any] | None:
    raw_token = extract_session_token(cookie_header)
    if not raw_token:
        return None
    token_hash = hash_token(raw_token)
    row = conn.execute(
        """
        SELECT u.id, u.email, u.name, u.role, u.active_farm_id, u.onboarding_complete,
               u.created_at, s.expires_at
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?
        """,
        (token_hash,),
    ).fetchone()
    if row:
        expires_at = datetime.strptime(row["expires_at"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
        if expires_at < utc_now():
            conn.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))
            conn.commit()
            return None
        return serialize_user(row)

    # Serverless cold-start fallback: verify HMAC-signed session payload cleanly
    payload = _verify_signed_session(raw_token)
    if not payload:
        return None
    user_row = conn.execute("SELECT * FROM users WHERE id = ?", (payload["uid"],)).fetchone()
    if user_row:
        return serialize_user(user_row)
    # Rehydrate ephemeral serverless user record if signed cookie is valid
    role = payload.get("role", "worker")
    if role not in ROLE_PERMISSIONS:
        return None
    pw_hash, pw_salt = hash_password(secrets.token_urlsafe(16))
    now_iso = iso_now()
    conn.execute(
        """
        INSERT OR IGNORE INTO users (id, email, name, role, password_hash, password_salt,
                                     active_farm_id, onboarding_complete, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            payload["uid"],
            payload["email"],
            payload["name"],
            role,
            pw_hash,
            pw_salt,
            payload.get("farm") or "farm-1",
            int(payload.get("onb", 1)),
            now_iso,
        ),
    )
    conn.commit()
    user_row = conn.execute("SELECT * FROM users WHERE id = ?", (payload["uid"],)).fetchone()
    return serialize_user(user_row) if user_row else None


def clear_session(conn, cookie_header: str | None) -> None:
    raw_token = extract_session_token(cookie_header)
    if not raw_token:
        return
    conn.execute("DELETE FROM sessions WHERE token_hash = ?", (hash_token(raw_token),))
    conn.commit()


def serialize_user(row) -> dict[str, Any]:
    role = row["role"]
    return {
        "id": row["id"],
        "email": row["email"],
        "name": row["name"],
        "role": role,
        "activeFarmId": row["active_farm_id"],
        "onboardingComplete": bool(row["onboarding_complete"]),
        "createdAt": row["created_at"],
        "permissions": get_role_permissions(role),
    }


def get_role_permissions(role: str) -> dict[str, bool]:
    return dict(ROLE_PERMISSIONS.get(role, ROLE_PERMISSIONS["worker"]))


def has_permission(user: dict[str, Any], permission: str) -> bool:
    return bool(get_role_permissions(user["role"]).get(permission, False))


def can_create_record(role: str, record_type: str) -> bool:
    perms = get_role_permissions(role)
    if record_type in CLINICAL_RECORD_TYPES:
        return perms.get("add_clinical_records", False)
    return perms.get("add_daily_records", False)


def make_session_cookie_header(raw_token: str | None, clear: bool = False, secure: bool = False) -> str:
    sec_attr = "; Secure" if secure else ""
    if clear or not raw_token:
        return f"{config.SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax{sec_attr}; Max-Age=0"
    max_age = config.SESSION_TTL_HOURS * 3600
    return f"{config.SESSION_COOKIE_NAME}={raw_token}; Path=/; HttpOnly; SameSite=Lax{sec_attr}; Max-Age={max_age}"
