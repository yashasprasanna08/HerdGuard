"""REST API router for HerdGuard with server-side auth, RBAC, audit logs, and conflict-aware sync."""

from __future__ import annotations

import json
import math
import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import parse_qs, urlparse

from . import auth, config, pdf_export, seed, supabase_store

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class ApiError(Exception):
    def __init__(self, status: int, message: str, details: dict[str, Any] | None = None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.details = details or {}


def _json_loads(raw: str | None, default: Any) -> Any:
    if not raw:
        return default
    try:
        return json.loads(raw)
    except Exception:
        return default


def _log_audit(conn, farm_id: str, user: dict[str, Any], action: str, target_type: str, target_label: str, details: str = "") -> None:
    aid = str(uuid.uuid4())
    now_iso = auth.iso_now()
    conn.execute(
        """
        INSERT INTO audit_logs (id, farm_id, user_name, user_role, action, target_type, target_label, details, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (aid, farm_id, user["name"], user["role"], action, target_type, target_label, details, now_iso),
    )
    supabase_store.insert_audit({
        "id": aid, "farmId": farm_id, "userName": user["name"], "userRole": user["role"],
        "action": action, "targetType": target_type, "targetLabel": target_label,
        "details": details, "createdAt": now_iso,
    })


def _polygon_area_ha(points: list[list[float]]) -> float:
    if len(points) < 3:
        return 0.0
    avg_lat = sum(p[0] for p in points) / len(points)
    lat_m = 111_320.0
    lng_m = 111_320.0 * math.cos(math.radians(avg_lat))
    xy = [(p[1] * lng_m, p[0] * lat_m) for p in points]
    area = 0.0
    for i in range(len(xy)):
        x1, y1 = xy[i]
        x2, y2 = xy[(i + 1) % len(xy)]
        area += x1 * y2 - x2 * y1
    return round(abs(area) / 2.0 / 10_000.0, 2)


def _serialize_farm(row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "location": row["location"],
        "centerLat": row["center_lat"],
        "centerLng": row["center_lng"],
        "herdSize": row["herd_size"],
        "units": row["units"],
        "notifications": _json_loads(row["notifications_json"], {}),
        "integrations": _json_loads(row["integrations_json"], []),
        "weather": _json_loads(row["weather_json"], {}),
        "createdBy": row["created_by"],
        "createdAt": row["created_at"],
        "version": row["version"],
    }


def _serialize_cattle(row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "farmId": row["farm_id"],
        "earTag": row["ear_tag"],
        "name": row["name"],
        "collarId": row["collar_id"],
        "breed": row["breed"],
        "dob": row["dob"],
        "ageMonths": row["age_months"],
        "sex": row["sex"],
        "sire": row["sire"],
        "dam": row["dam"],
        "groupName": row["group_name"],
        "status": row["status"],
        "weightKg": row["weight_kg"],
        "milkYieldL": row["milk_yield_l"],
        "lat": row["lat"],
        "lng": row["lng"],
        "heading": row["heading"],
        "speedKmh": row["speed_kmh"],
        "zoneName": row["zone_name"],
        "lastSeen": row["last_seen"],
        "photoData": row["photo_data"] or "",
        "activity": _json_loads(row["activity_json"], {}),
        "healthIndicators": _json_loads(row["health_indicators_json"], []),
        "repro": _json_loads(row["repro_json"], {}),
        "trails": _json_loads(row["trail_json"], {}),
        "notes": row["notes"] or "",
        "version": row["version"],
        "updatedAt": row["updated_at"],
    }


def _serialize_collar(row) -> dict[str, Any]:
    keys = row.keys()
    return {
        "id": row["id"],
        "farmId": row["farm_id"],
        "cattleId": row["cattle_id"],
        "earTag": row["ear_tag"] or "",
        "animalName": row["animal_name"] or "",
        "online": bool(row["online"]),
        "batteryPct": row["battery_pct"],
        "solarStatus": row["solar_status"],
        "solarMw": row["solar_mw"],
        "signalRssi": row["signal_rssi"],
        "signalQuality": row["signal_quality"],
        "networkType": row["network_type"],
        "firmwareVersion": row["firmware_version"],
        "latestFirmware": row["latest_firmware"],
        "firmwareStatus": row["firmware_status"],
        "lastHeartbeat": row["last_heartbeat"],
        "deviceType": row["device_type"] if "device_type" in keys else "GPS Collar",
        "model": row["model"] if "model" in keys else "HG-Solar Pro v3",
        "provider": row["provider"] if "provider" in keys else "LoRaWAN Gateway (Demo)",
        "connectionMethod": row["connection_method"] if "connection_method" in keys else "provider_lora",
        "connectionStatus": row["connection_status"] if "connection_status" in keys else ("offline" if not row["online"] else "connected"),
        "reportingIntervalMin": row["reporting_interval_min"] if "reporting_interval_min" in keys else 15,
        "lastLocationAt": (row["last_location_at"] or row["last_heartbeat"]) if "last_location_at" in keys else row["last_heartbeat"],
        "lastSyncAt": (row["last_sync_at"] or row["updated_at"]) if "last_sync_at" in keys else row["updated_at"],
        "sensorStatus": _json_loads(row["sensor_status_json"], {}) if "sensor_status_json" in keys else {},
        "connectionHistory": _json_loads(row["connection_history_json"], []) if "connection_history_json" in keys else [],
        "isSimulated": bool(row["is_simulated"]) if "is_simulated" in keys else True,
        "version": row["version"],
        "updatedAt": row["updated_at"],
    }


def _serialize_assignment(row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "farmId": row["farm_id"],
        "collarId": row["collar_id"],
        "action": row["action"],
        "fromCattleId": row["from_cattle_id"],
        "fromLabel": row["from_label"] or "",
        "toCattleId": row["to_cattle_id"],
        "toLabel": row["to_label"] or "",
        "changedBy": row["changed_by"],
        "changedRole": row["changed_role"],
        "notes": row["notes"] or "",
        "createdAt": row["created_at"],
    }


def _serialize_alert(row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "farmId": row["farm_id"],
        "cattleId": row["cattle_id"],
        "earTag": row["ear_tag"],
        "animalName": row["animal_name"],
        "category": row["category"],
        "alertType": row["alert_type"],
        "severity": row["severity"],
        "title": row["title"],
        "description": row["description"],
        "signalDetail": row["signal_detail"],
        "confidencePct": row["confidence_pct"],
        "locationText": row["location_text"],
        "lat": row["lat"],
        "lng": row["lng"],
        "status": row["status"],
        "assignedTo": row["assigned_to"] or "",
        "assignedNote": row["assigned_note"] or "",
        "acknowledgedBy": row["acknowledged_by"] or "",
        "acknowledgedAt": row["acknowledged_at"] or "",
        "isSimulated": bool(row["is_simulated"]),
        "createdAt": row["created_at"],
        "version": row["version"],
        "updatedAt": row["updated_at"],
    }


def _serialize_zone(row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "farmId": row["farm_id"],
        "name": row["name"],
        "zoneType": row["zone_type"],
        "polygon": _json_loads(row["polygon_json"], []),
        "active": bool(row["active"]),
        "schedule": _json_loads(row["schedule_json"], {}),
        "alertSettings": _json_loads(row["alert_settings_json"], {}),
        "color": row["color"],
        "areaHa": row["area_ha"],
        "createdBy": row["created_by"],
        "version": row["version"],
        "updatedAt": row["updated_at"],
    }


def _serialize_record(row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "farmId": row["farm_id"],
        "cattleId": row["cattle_id"],
        "earTag": row["ear_tag"],
        "animalName": row["animal_name"],
        "recordType": row["record_type"],
        "title": row["title"],
        "details": row["details"],
        "medication": row["medication"],
        "dosage": row["dosage"],
        "milkWithdrawalDays": row["milk_withdrawal_days"],
        "meatWithdrawalDays": row["meat_withdrawal_days"],
        "milkWithdrawalUntil": row["milk_withdrawal_until"],
        "meatWithdrawalUntil": row["meat_withdrawal_until"],
        "milkYieldL": row["milk_yield_l"],
        "sireId": row["sire_id"],
        "pregResult": row["preg_result"],
        "expectedDueDate": row["expected_due_date"],
        "recordedBy": row["recorded_by"],
        "recordedRole": row["recorded_role"],
        "recordedAt": row["recorded_at"],
        "version": row["version"],
        "updatedAt": row["updated_at"],
    }


def _serialize_followup(row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "farmId": row["farm_id"],
        "cattleId": row["cattle_id"],
        "earTag": row["ear_tag"],
        "animalName": row["animal_name"],
        "alertId": row["alert_id"],
        "title": row["title"],
        "assignedTo": row["assigned_to"],
        "dueDate": row["due_date"],
        "priority": row["priority"],
        "status": row["status"],
        "notes": row["notes"],
        "createdBy": row["created_by"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def _serialize_member(row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "farmId": row["farm_id"],
        "userId": row["user_id"],
        "email": row["email"],
        "name": row["name"],
        "role": row["role"],
        "status": row["status"],
        "invitedAt": row["invited_at"],
    }


def _serialize_audit(row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "farmId": row["farm_id"],
        "userName": row["user_name"],
        "userRole": row["user_role"],
        "action": row["action"],
        "targetType": row["target_type"],
        "targetLabel": row["target_label"],
        "details": row["details"],
        "createdAt": row["created_at"],
    }


def _demo_accounts_meta(conn) -> list[dict[str, str]]:
    if not config.DEMO_MODE:
        return []
    rows = conn.execute(
        "SELECT email, name, role FROM users WHERE id IN ('u-owner', 'u-worker', 'u-vet') ORDER BY CASE role WHEN 'owner' THEN 1 WHEN 'worker' THEN 2 ELSE 3 END"
    ).fetchall()
    return [{"email": r["email"], "name": r["name"], "role": r["role"]} for r in rows]


def _require_user(conn, cookie_header: str | None) -> dict[str, Any]:
    user = auth.get_session_user(conn, cookie_header)
    if not user:
        raise ApiError(401, "Sign in required to access HerdGuard.")
    return user


def _require_perm(user: dict[str, Any], permission: str, msg: str | None = None) -> None:
    if not auth.has_permission(user, permission):
        raise ApiError(403, msg or f"Your role ({user['role']}) does not have permission for this action.")


def _get_user_farms(conn, user: dict[str, Any]) -> list[dict[str, Any]]:
    rows = conn.execute(
        """
        SELECT DISTINCT f.*
        FROM farms f
        LEFT JOIN farm_members fm ON fm.farm_id = f.id
        WHERE f.created_by = ? OR fm.user_id = ? OR LOWER(fm.email) = LOWER(?)
        ORDER BY f.created_at ASC
        """,
        (user["id"], user["id"], user["email"]),
    ).fetchall()
    return [_serialize_farm(r) for r in rows]


def _apply_cattle_patch(conn, user: dict[str, Any], cattle_id: str, body: dict[str, Any], force: bool = False) -> dict[str, Any]:
    row = conn.execute("SELECT * FROM cattle WHERE id = ?", (cattle_id,)).fetchone()
    if not row:
        raise ApiError(404, "Animal not found.")

    # Role check: workers can only update notes; owner/vet can update full profile
    non_note_fields = {k for k in body.keys() if k not in ("notes", "expectedVersion", "force")}
    if non_note_fields:
        _require_perm(user, "edit_animal_profile", "Only Farm Owners and Veterinarians can edit animal profile details or move herd groups.")
    else:
        _require_perm(user, "add_daily_records")

    exp_v = body.get("expectedVersion")
    if exp_v is not None and not force and int(exp_v) != int(row["version"]):
        raise ApiError(409, "Sync conflict detected on animal profile.", {
            "conflict": {
                "entityType": "cattle",
                "targetId": cattle_id,
                "label": f"{row['ear_tag']} {row['name']}",
                "serverVersion": row["version"],
                "serverRecord": _serialize_cattle(row),
                "localPayload": body,
            }
        })

    group_name = body.get("groupName", row["group_name"])
    status = body.get("status", row["status"])
    weight_kg = float(body.get("weightKg", row["weight_kg"]))
    milk_yield_l = float(body.get("milkYieldL", row["milk_yield_l"]))
    notes = str(body.get("notes", row["notes"]))
    photo_data = str(body.get("photoData", row["photo_data"] or ""))
    if len(photo_data) > 350_000:
        raise ApiError(400, "Photo upload is too large (max ~250 KB encoded).")

    repro = _json_loads(row["repro_json"], {})
    if isinstance(body.get("repro"), dict):
        repro.update(body["repro"])

    now_iso = auth.iso_now()
    new_v = int(row["version"]) + 1
    conn.execute(
        """
        UPDATE cattle
        SET group_name = ?, status = ?, weight_kg = ?, milk_yield_l = ?, notes = ?,
            photo_data = ?, repro_json = ?, version = ?, updated_at = ?
        WHERE id = ?
        """,
        (group_name, status, weight_kg, milk_yield_l, notes, photo_data, json.dumps(repro), new_v, now_iso, cattle_id),
    )
    _log_audit(conn, row["farm_id"], user, "Updated Animal Profile", "cattle", f"{row['ear_tag']} {row['name']}", f"Group: {group_name}, Status: {status}")
    conn.commit()
    updated = conn.execute("SELECT * FROM cattle WHERE id = ?", (cattle_id,)).fetchone()
    ser = _serialize_cattle(updated)
    supabase_store.upsert_cattle(ser)
    return ser


def _apply_alert_patch(conn, user: dict[str, Any], alert_id: str, body: dict[str, Any], force: bool = False) -> dict[str, Any]:
    _require_perm(user, "acknowledge_alerts")
    row = conn.execute("SELECT * FROM alerts WHERE id = ?", (alert_id,)).fetchone()
    if not row:
        raise ApiError(404, "Alert not found.")

    exp_v = body.get("expectedVersion")
    if exp_v is not None and not force and int(exp_v) != int(row["version"]):
        raise ApiError(409, "Sync conflict detected on alert.", {
            "conflict": {
                "entityType": "alert",
                "targetId": alert_id,
                "label": row["title"],
                "serverVersion": row["version"],
                "serverRecord": _serialize_alert(row),
                "localPayload": body,
            }
        })

    new_status = body.get("status", row["status"])
    if new_status not in ("active", "acknowledged", "resolved"):
        raise ApiError(400, "Invalid alert status.")
    assigned_to = body.get("assignedTo", row["assigned_to"] or "")
    assigned_note = body.get("assignedNote", row["assigned_note"] or "")
    now_iso = auth.iso_now()
    ack_by = user["name"] if new_status in ("acknowledged", "resolved") else ""
    ack_at = now_iso if new_status in ("acknowledged", "resolved") else ""
    new_v = int(row["version"]) + 1
    conn.execute(
        """
        UPDATE alerts
        SET status = ?, assigned_to = ?, assigned_note = ?, acknowledged_by = ?, acknowledged_at = ?,
            version = ?, updated_at = ?
        WHERE id = ?
        """,
        (new_status, assigned_to, assigned_note, ack_by, ack_at, new_v, now_iso, alert_id),
    )
    _log_audit(conn, row["farm_id"], user, f"Alert {new_status.title()}", "alert", f"{row['ear_tag'] or ''} {row['title']}".strip(), assigned_note or f"Assigned to: {assigned_to or 'Unassigned'}")
    conn.commit()
    ser = _serialize_alert(conn.execute("SELECT * FROM alerts WHERE id = ?", (alert_id,)).fetchone())
    supabase_store.upsert_alert(ser)
    return ser


def _create_health_record(conn, user: dict[str, Any], body: dict[str, Any]) -> dict[str, Any]:
    cattle_id = str(body.get("cattleId", "")).strip()
    record_type = str(body.get("recordType", "")).strip()
    title = str(body.get("title", "")).strip()
    if not cattle_id or not record_type or not title:
        raise ApiError(400, "Animal, record type, and title are required.")
    if record_type not in (
        "vaccination", "deworming", "hoof_care", "treatment",
        "milk_yield", "breeding", "pregnancy_check", "calving", "note",
    ):
        raise ApiError(400, "Unsupported record type.")
    if not auth.can_create_record(user["role"], record_type):
        raise ApiError(403, f"Role '{user['role']}' cannot create '{record_type.replace('_', ' ')}' clinical records. Please contact an Owner or Veterinarian.")

    cow = conn.execute("SELECT * FROM cattle WHERE id = ?", (cattle_id,)).fetchone()
    if not cow:
        raise ApiError(404, "Selected animal not found.")

    details = str(body.get("details", "")).strip()
    medication = str(body.get("medication", "")).strip()
    dosage = str(body.get("dosage", "")).strip()
    milk_wd = max(0, int(body.get("milkWithdrawalDays") or 0))
    meat_wd = max(0, int(body.get("meatWithdrawalDays") or 0))
    now = auth.utc_now()
    now_iso = auth.iso_now()
    milk_until = (now + timedelta(days=milk_wd)).strftime("%Y-%m-%d") if milk_wd > 0 else ""
    meat_until = (now + timedelta(days=meat_wd)).strftime("%Y-%m-%d") if meat_wd > 0 else ""
    milk_yield_l = body.get("milkYieldL")
    milk_yield_val = float(milk_yield_l) if milk_yield_l not in (None, "") else None
    sire_id = str(body.get("sireId", "")).strip()
    preg_result = str(body.get("pregResult", "")).strip()
    expected_due = str(body.get("expectedDueDate", "")).strip()

    rec_id = f"hr-{uuid.uuid4().hex[:8]}"
    conn.execute(
        """
        INSERT INTO health_records (
            id, farm_id, cattle_id, ear_tag, animal_name, record_type, title, details,
            medication, dosage, milk_withdrawal_days, meat_withdrawal_days,
            milk_withdrawal_until, meat_withdrawal_until, milk_yield_l, sire_id,
            preg_result, expected_due_date, recorded_by, recorded_role, recorded_at, version, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
        """,
        (
            rec_id, cow["farm_id"], cattle_id, cow["ear_tag"], cow["name"], record_type,
            title, details, medication, dosage, milk_wd, meat_wd, milk_until, meat_until,
            milk_yield_val, sire_id, preg_result, expected_due, user["name"], user["role"], now_iso, now_iso,
        ),
    )

    # Reflect key updates onto cattle profile
    repro = _json_loads(cow["repro_json"], {})
    updated_milk = cow["milk_yield_l"]
    if record_type == "milk_yield" and milk_yield_val is not None:
        updated_milk = milk_yield_val
    if record_type == "breeding":
        repro["status"] = "Bred — Awaiting Check"
        repro["estrusAlert"] = False
        repro["lastBreedingDate"] = now.strftime("%Y-%m-%d")
        if sire_id:
            repro["sireId"] = sire_id
        due = expected_due or (now + timedelta(days=283)).strftime("%Y-%m-%d")
        repro["expectedDueDate"] = due
        repro["dryOffDate"] = (datetime.strptime(due, "%Y-%m-%d") - timedelta(days=60)).strftime("%Y-%m-%d")
        repro["pregResult"] = "Scheduled in 35 days"
    elif record_type == "pregnancy_check":
        repro["pregCheckDate"] = now.strftime("%Y-%m-%d")
        repro["pregResult"] = preg_result or "Confirmed Pregnant"
        repro["status"] = repro["pregResult"]
        if expected_due:
            repro["expectedDueDate"] = expected_due
            repro["dryOffDate"] = (datetime.strptime(expected_due, "%Y-%m-%d") - timedelta(days=60)).strftime("%Y-%m-%d")
    elif record_type == "calving":
        repro["status"] = "Post-Partum / Fresh"
        repro["calvingAlert"] = False
        repro["expectedDueDate"] = ""
        repro["dryOffDate"] = ""
        repro["pregResult"] = "Calved " + now.strftime("%Y-%m-%d")

    conn.execute(
        "UPDATE cattle SET milk_yield_l = ?, repro_json = ?, version = version + 1, updated_at = ? WHERE id = ?",
        (updated_milk, json.dumps(repro), now_iso, cattle_id),
    )
    _log_audit(conn, cow["farm_id"], user, f"Added {record_type.replace('_', ' ').title()} Record", "cattle", f"{cow['ear_tag']} {cow['name']}", title)
    conn.commit()
    ser = _serialize_record(conn.execute("SELECT * FROM health_records WHERE id = ?", (rec_id,)).fetchone())
    supabase_store.upsert_record(ser)
    updated_cow = conn.execute("SELECT * FROM cattle WHERE id = ?", (cattle_id,)).fetchone()
    if updated_cow:
        supabase_store.upsert_cattle(_serialize_cattle(updated_cow))
    return ser


def handle_api_request(
    conn,
    method: str,
    raw_path: str,
    body_bytes: bytes,
    cookie_header: str | None,
) -> tuple[int, dict[str, str], bytes]:
    """Dispatch an /api/* HTTP request and return (status, headers, body_bytes)."""
    parsed = urlparse(raw_path)
    path = parsed.path.rstrip("/")
    query = parse_qs(parsed.query)
    extra_headers: dict[str, str] = {"Cache-Control": "no-store"}

    def json_resp(status: int, payload: Any) -> tuple[int, dict[str, str], bytes]:
        headers = {"Content-Type": "application/json; charset=utf-8", **extra_headers}
        return status, headers, json.dumps(payload).encode("utf-8")

    body: dict[str, Any] = {}
    if body_bytes:
        try:
            body = json.loads(body_bytes.decode("utf-8"))
        except Exception:
            return json_resp(400, {"error": "Malformed JSON request body."})

    try:
        # ---- HEALTH CHECK ----
        if method == "GET" and path == "/api/health":
            return json_resp(200, {
                "ok": True,
                "demoMode": config.DEMO_MODE,
                "mapProvider": config.MAP_PROVIDER,
                "googleMapsConfigured": bool(config.GOOGLE_MAPS_API_KEY),
                "supabaseConfigured": bool(config.SUPABASE_URL and config.SUPABASE_PUBLISHABLE_KEY),
                "supabaseServerSync": supabase_store.is_enabled(),
                "serverTime": auth.iso_now(),
            })

        # ---- AUTH ----
        if method == "GET" and path == "/api/auth/me":
            user = auth.get_session_user(conn, cookie_header)
            return json_resp(200, {
                "user": user,
                "demoMode": config.DEMO_MODE,
                "demoAccounts": _demo_accounts_meta(conn),
                "maps": {
                    "provider": config.MAP_PROVIDER,
                    "googleApiKey": config.GOOGLE_MAPS_API_KEY,
                    "googleMapId": config.GOOGLE_MAPS_MAP_ID,
                },
                "supabase": {
                    "url": config.SUPABASE_URL,
                    "publishableKey": config.SUPABASE_PUBLISHABLE_KEY,
                } if config.SUPABASE_URL and config.SUPABASE_PUBLISHABLE_KEY else None,
            })

        if method == "POST" and path == "/api/auth/register":
            email = str(body.get("email", "")).strip().lower()
            name = str(body.get("name", "")).strip()
            password = str(body.get("password", ""))
            role = str(body.get("role", "owner")).strip().lower()
            if not EMAIL_RE.match(email):
                raise ApiError(400, "Please enter a valid email address.")
            if len(name) < 2:
                raise ApiError(400, "Please enter your full name (at least 2 characters).")
            if len(password) < 8 or not re.search(r"[A-Za-z]", password) or not re.search(r"\d", password):
                raise ApiError(400, "Password must be at least 8 characters and include both letters and numbers.")
            if role not in ("owner", "worker", "vet"):
                raise ApiError(400, "Choose a valid role: Owner, Farm Worker, or Veterinarian.")

            exists = conn.execute("SELECT id FROM users WHERE LOWER(email) = ?", (email,)).fetchone()
            if exists:
                raise ApiError(409, "An account with this email already exists. Please sign in instead.")

            uid = f"u-{uuid.uuid4().hex[:10]}"
            pw_hash, pw_salt = auth.hash_password(password)
            now_iso = auth.iso_now()
            conn.execute(
                """
                INSERT INTO users (id, email, name, role, password_hash, password_salt,
                                   active_farm_id, onboarding_complete, created_at)
                VALUES (?, ?, ?, ?, ?, ?, NULL, 0, ?)
                """,
                (uid, email, name, role, pw_hash, pw_salt, now_iso),
            )
            # Also grant demo farm access if user chooses to explore demo farm during setup
            conn.commit()
            token = auth.create_session(conn, uid)
            extra_headers["Set-Cookie"] = auth.make_session_cookie_header(token)
            user = auth.serialize_user(conn.execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone())
            return json_resp(201, {"user": user, "message": "Account created. Let's set up your farm."})

        if method == "POST" and path == "/api/auth/login":
            email = str(body.get("email", "")).strip().lower()
            password = str(body.get("password", ""))
            if not email or not password:
                raise ApiError(400, "Email and password are required.")
            row = conn.execute("SELECT * FROM users WHERE LOWER(email) = ?", (email,)).fetchone()
            if not row or not auth.verify_password(password, row["password_hash"], row["password_salt"]):
                raise ApiError(401, "Incorrect email or password. Please check your credentials and try again.")
            token = auth.create_session(conn, row["id"])
            extra_headers["Set-Cookie"] = auth.make_session_cookie_header(token)
            return json_resp(200, {"user": auth.serialize_user(row), "message": f"Welcome back, {row['name']}."})

        if method == "POST" and path == "/api/auth/demo-login":
            if not config.DEMO_MODE:
                raise ApiError(403, "Demo sign-in is disabled on this server.")
            role = str(body.get("role", "owner")).strip().lower()
            uid_map = {"owner": "u-owner", "worker": "u-worker", "vet": "u-vet"}
            uid = uid_map.get(role)
            if not uid:
                raise ApiError(400, "Choose a demo role: owner, worker, or vet.")
            row = conn.execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone()
            if not row:
                raise ApiError(404, "Demo account not found.")
            token = auth.create_session(conn, row["id"])
            extra_headers["Set-Cookie"] = auth.make_session_cookie_header(token)
            return json_resp(200, {"user": auth.serialize_user(row), "message": f"Signed into {row['role'].title()} demo account ({row['name']})."})

        if method == "POST" and path == "/api/auth/logout":
            auth.clear_session(conn, cookie_header)
            extra_headers["Set-Cookie"] = auth.make_session_cookie_header(None, clear=True)
            return json_resp(200, {"ok": True, "message": "Signed out safely."})

        if method == "POST" and path == "/api/auth/forgot-password":
            email = str(body.get("email", "")).strip().lower()
            if not EMAIL_RE.match(email):
                raise ApiError(400, "Please enter a valid email address.")
            row = conn.execute("SELECT id FROM users WHERE LOWER(email) = ?", (email,)).fetchone()
            demo_code = None
            if row:
                code = f"{secrets.randbelow(900000) + 100000}"
                code_hash = auth.hash_token(f"reset:{email}:{code}")
                now = auth.utc_now()
                exp = now + timedelta(minutes=config.RESET_CODE_TTL_MINUTES)
                conn.execute(
                    "INSERT INTO password_resets (id, user_id, code_hash, expires_at, used, created_at) VALUES (?, ?, ?, ?, 0, ?)",
                    (str(uuid.uuid4()), row["id"], code_hash, exp.strftime("%Y-%m-%dT%H:%M:%SZ"), auth.iso_now()),
                )
                conn.commit()
                if config.DEMO_MODE:
                    demo_code = code
            resp: dict[str, Any] = {
                "ok": True,
                "message": "If an account matches that email, a 6-digit password reset code has been generated.",
            }
            if demo_code:
                resp["demoResetCode"] = demo_code
                resp["demoNotice"] = "Simulated email delivery — connect an SMTP or transactional email provider for production reset emails."
            return json_resp(200, resp)

        if method == "POST" and path == "/api/auth/reset-password":
            email = str(body.get("email", "")).strip().lower()
            code = str(body.get("code", "")).strip()
            new_pw = str(body.get("newPassword", ""))
            if not EMAIL_RE.match(email) or len(code) != 6:
                raise ApiError(400, "Provide your account email and the 6-digit reset code.")
            if len(new_pw) < 8 or not re.search(r"[A-Za-z]", new_pw) or not re.search(r"\d", new_pw):
                raise ApiError(400, "New password must be at least 8 characters with letters and numbers.")
            user_row = conn.execute("SELECT id FROM users WHERE LOWER(email) = ?", (email,)).fetchone()
            if not user_row:
                raise ApiError(400, "Invalid or expired reset code.")
            code_hash = auth.hash_token(f"reset:{email}:{code}")
            reset_row = conn.execute(
                "SELECT * FROM password_resets WHERE user_id = ? AND code_hash = ? AND used = 0 ORDER BY created_at DESC LIMIT 1",
                (user_row["id"], code_hash),
            ).fetchone()
            if not reset_row:
                raise ApiError(400, "Invalid or expired reset code.")
            exp = datetime.strptime(reset_row["expires_at"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
            if exp < auth.utc_now():
                raise ApiError(400, "This reset code has expired. Request a new code.")
            pw_hash, pw_salt = auth.hash_password(new_pw)
            conn.execute("UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?", (pw_hash, pw_salt, user_row["id"]))
            conn.execute("UPDATE password_resets SET used = 1 WHERE id = ?", (reset_row["id"],))
            conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_row["id"],))
            conn.commit()
            return json_resp(200, {"ok": True, "message": "Password updated securely. You can now sign in with your new password."})

        # ---- AUTHENTICATED ROUTES ----
        user = _require_user(conn, cookie_header)

        if method == "GET" and path == "/api/bootstrap":
            farms = _get_user_farms(conn, user)
            req_farm_id = (query.get("farmId") or [None])[0] or user["activeFarmId"]
            active_farm = next((f for f in farms if f["id"] == req_farm_id), farms[0] if farms else None)

            if not active_farm:
                return json_resp(200, {
                    "user": user,
                    "farms": [],
                    "activeFarm": None,
                    "cattle": [],
                    "collars": [],
                    "collarAssignments": [],
                    "alerts": [],
                    "zones": [],
                    "records": [],
                    "followups": [],
                    "team": [],
                    "auditLogs": [],
                    "serverTime": auth.iso_now(),
                    "demoMode": config.DEMO_MODE,
                })

            fid = active_farm["id"]
            if user["activeFarmId"] != fid:
                conn.execute("UPDATE users SET active_farm_id = ? WHERE id = ?", (fid, user["id"]))
                conn.commit()
                user["activeFarmId"] = fid

            cattle = [_serialize_cattle(r) for r in conn.execute("SELECT * FROM cattle WHERE farm_id = ? ORDER BY ear_tag", (fid,)).fetchall()]
            collars = [_serialize_collar(r) for r in conn.execute("SELECT * FROM collars WHERE farm_id = ? ORDER BY id", (fid,)).fetchall()]
            collar_assignments = [_serialize_assignment(r) for r in conn.execute("SELECT * FROM collar_assignments WHERE farm_id = ? ORDER BY created_at DESC LIMIT 100", (fid,)).fetchall()]
            alerts = [_serialize_alert(r) for r in conn.execute("SELECT * FROM alerts WHERE farm_id = ? ORDER BY CASE severity WHEN 'critical' THEN 1 WHEN 'warning' THEN 2 ELSE 3 END, created_at DESC", (fid,)).fetchall()]
            zones = [_serialize_zone(r) for r in conn.execute("SELECT * FROM zones WHERE farm_id = ? ORDER BY name", (fid,)).fetchall()]
            records = [_serialize_record(r) for r in conn.execute("SELECT * FROM health_records WHERE farm_id = ? ORDER BY recorded_at DESC", (fid,)).fetchall()]
            followups = [_serialize_followup(r) for r in conn.execute("SELECT * FROM followups WHERE farm_id = ? ORDER BY status ASC, due_date ASC", (fid,)).fetchall()]
            team = [_serialize_member(r) for r in conn.execute("SELECT * FROM farm_members WHERE farm_id = ? ORDER BY invited_at ASC", (fid,)).fetchall()]
            audits = [_serialize_audit(r) for r in conn.execute("SELECT * FROM audit_logs WHERE farm_id = ? ORDER BY created_at DESC LIMIT 80", (fid,)).fetchall()]

            return json_resp(200, {
                "user": user,
                "farms": farms,
                "activeFarm": active_farm,
                "cattle": cattle,
                "collars": collars,
                "collarAssignments": collar_assignments,
                "alerts": alerts,
                "zones": zones,
                "records": records,
                "followups": followups,
                "team": team,
                "auditLogs": audits,
                "serverTime": auth.iso_now(),
                "demoMode": config.DEMO_MODE,
            })

        # ---- FARMS ----
        if method == "POST" and path == "/api/farms":
            # Allow connecting to demo farm directly or creating a new farm
            if body.get("joinDemoFarm"):
                demo_farm = conn.execute("SELECT id FROM farms WHERE id = 'farm-1'").fetchone()
                if demo_farm:
                    exists = conn.execute("SELECT id FROM farm_members WHERE farm_id = 'farm-1' AND user_id = ?", (user["id"],)).fetchone()
                    if not exists:
                        conn.execute(
                            "INSERT INTO farm_members (id, farm_id, user_id, email, name, role, status, invited_at) VALUES (?, 'farm-1', ?, ?, ?, ?, 'active', ?)",
                            (str(uuid.uuid4()), user["id"], user["email"], user["name"], user["role"], auth.iso_now()),
                        )
                    conn.execute("UPDATE users SET active_farm_id = 'farm-1', onboarding_complete = 1 WHERE id = ?", (user["id"],))
                    conn.commit()
                    return json_resp(200, {"farmId": "farm-1", "message": "Joined Meadowbrook Ridge demo farm."})

            name = str(body.get("name", "")).strip()
            location = str(body.get("location", "")).strip()
            units = str(body.get("units", "metric")).strip().lower()
            herd_size = max(1, min(50000, int(body.get("herdSize") or 12)))
            center_lat = float(body.get("centerLat") or 44.9182)
            center_lng = float(body.get("centerLng") or -123.1452)
            if len(name) < 2:
                raise ApiError(400, "Please enter a farm name.")
            if len(location) < 2:
                raise ApiError(400, "Please enter a farm location or region.")
            if units not in ("metric", "imperial"):
                raise ApiError(400, "Measurement units must be metric or imperial.")

            notifs = seed._default_notifications()
            if isinstance(body.get("notifications"), dict):
                prefs = body["notifications"]
                for ch in ("inApp", "push", "sms", "phone"):
                    if ch in prefs:
                        notifs["channels"][ch]["enabled"] = bool(prefs[ch])
                if "quietHoursEnabled" in prefs:
                    notifs["quietHours"]["enabled"] = bool(prefs["quietHoursEnabled"])

            fid = f"farm-{uuid.uuid4().hex[:8]}"
            now_iso = auth.iso_now()
            conn.execute(
                """
                INSERT INTO farms (
                    id, name, location, center_lat, center_lng, herd_size, units,
                    notifications_json, integrations_json, weather_json, created_by, created_at, version
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
                """,
                (
                    fid, name, location, center_lat, center_lng, herd_size, units,
                    json.dumps(notifs), json.dumps(seed._default_integrations()),
                    json.dumps({
                        "tempC": 25.2, "humidityPct": 54, "thi": 73,
                        "condition": "Partly Cloudy (Simulated)", "heatStressRisk": "Low–Moderate (THI 73)",
                        "source": "Simulated Weather Feed — connect weather API",
                    }),
                    user["id"], now_iso,
                ),
            )
            conn.execute(
                "INSERT INTO farm_members (id, farm_id, user_id, email, name, role, status, invited_at) VALUES (?, ?, ?, ?, ?, ?, 'active', ?)",
                (str(uuid.uuid4()), fid, user["id"], user["email"], user["name"], user["role"], now_iso),
            )
            seed.seed_starter_farm_data(conn, fid, name, center_lat, center_lng, herd_size, user["name"])
            conn.execute("UPDATE users SET active_farm_id = ?, onboarding_complete = 1 WHERE id = ?", (fid, user["id"]))
            conn.commit()
            farm = _serialize_farm(conn.execute("SELECT * FROM farms WHERE id = ?", (fid,)).fetchone())
            supabase_store.upsert_farm(farm)
            return json_resp(201, {"farm": farm, "message": f"{name} is ready with simulated demo telemetry."})

        if method == "POST" and re.match(r"^/api/farms/[^/]+/select$", path):
            fid = path.split("/")[3]
            farms = _get_user_farms(conn, user)
            if not any(f["id"] == fid for f in farms):
                raise ApiError(404, "Farm not found or not accessible.")
            conn.execute("UPDATE users SET active_farm_id = ?, onboarding_complete = 1 WHERE id = ?", (fid, user["id"]))
            conn.commit()
            return json_resp(200, {"activeFarmId": fid})

        if method == "PATCH" and re.match(r"^/api/farms/[^/]+$", path):
            _require_perm(user, "manage_farm_settings", "Only Farm Owners can update farm settings and integrations.")
            fid = path.split("/")[3]
            row = conn.execute("SELECT * FROM farms WHERE id = ?", (fid,)).fetchone()
            if not row:
                raise ApiError(404, "Farm not found.")
            name = str(body.get("name", row["name"])).strip() or row["name"]
            location = str(body.get("location", row["location"])).strip() or row["location"]
            units = body.get("units", row["units"])
            if units not in ("metric", "imperial"):
                raise ApiError(400, "Invalid units.")
            notifs = body.get("notifications", _json_loads(row["notifications_json"], {}))
            integrations = body.get("integrations", _json_loads(row["integrations_json"], []))
            conn.execute(
                """
                UPDATE farms SET name = ?, location = ?, units = ?, notifications_json = ?,
                integrations_json = ?, version = version + 1 WHERE id = ?
                """,
                (name, location, units, json.dumps(notifs), json.dumps(integrations), fid),
            )
            _log_audit(conn, fid, user, "Updated Farm Settings", "farm", name, f"Units: {units}")
            conn.commit()
            farm = _serialize_farm(conn.execute("SELECT * FROM farms WHERE id = ?", (fid,)).fetchone())
            supabase_store.upsert_farm(farm)
            return json_resp(200, {"farm": farm})

        # ---- ALERTS ----
        if method == "PATCH" and re.match(r"^/api/alerts/[^/]+$", path):
            aid = path.split("/")[3]
            updated = _apply_alert_patch(conn, user, aid, body, force=bool(body.get("force")))
            return json_resp(200, {"alert": updated})

        # ---- CATTLE ----
        if method == "PATCH" and re.match(r"^/api/cattle/[^/]+$", path):
            cid = path.split("/")[3]
            updated = _apply_cattle_patch(conn, user, cid, body, force=bool(body.get("force")))
            return json_resp(200, {"animal": updated})

        if method == "POST" and path == "/api/cattle":
            _require_perm(user, "edit_animal_profile", "Only Owners and Veterinarians can register new cattle profiles.")
            fid = body.get("farmId") or user["activeFarmId"]
            farm_row = conn.execute("SELECT * FROM farms WHERE id = ?", (fid,)).fetchone()
            if not farm_row:
                raise ApiError(404, "Farm not found.")
            ear_tag = str(body.get("earTag", "")).strip().upper()
            name = str(body.get("name", "")).strip()
            breed = str(body.get("breed", "Holstein")).strip()
            group_name = str(body.get("groupName", "Lactating Cows")).strip()
            if not ear_tag or not name:
                raise ApiError(400, "Ear tag and animal name are required.")
            cid = f"c-{uuid.uuid4().hex[:8]}"
            collar_id = str(body.get("collarId") or f"CLR-{secrets.randbelow(8999) + 1000}").strip().upper()
            now = auth.utc_now()
            now_iso = auth.iso_now()
            lat = round(farm_row["center_lat"] + (secrets.randbelow(20) - 10) * 0.00015, 6)
            lng = round(farm_row["center_lng"] + (secrets.randbelow(20) - 10) * 0.00018, 6)
            act = {
                "today": {"grazing": 8.4, "rumination": 7.6, "walking": 2.3, "standing": 2.5, "lying": 3.2},
                "baseline": {"grazing": 8.4, "rumination": 7.6, "walking": 2.3, "standing": 2.5, "lying": 3.2},
                "sevenDayGrazing": [8.3, 8.5, 8.2, 8.4, 8.6, 8.3, 8.4],
                "sevenDayRumination": [7.5, 7.7, 7.6, 7.5, 7.8, 7.6, 7.6],
                "currentState": "Grazing",
            }
            repro = {"status": "Open / Cycling", "estrusAlert": False, "estrusWindow": "", "estrusConfidence": 0, "lastBreedingDate": "", "sireId": "", "pregCheckDate": "", "pregResult": "Open", "expectedDueDate": "", "dryOffDate": "", "calvingAlert": False, "calvingConfidence": 0}
            trails = seed._generate_trails(lat, lng, secrets.randbelow(900), now)
            age_m = max(1, int(body.get("ageMonths") or 28))
            dob = (now - timedelta(days=age_m * 30)).strftime("%Y-%m-%d")
            conn.execute(
                """
                INSERT INTO cattle (
                    id, farm_id, ear_tag, name, collar_id, breed, dob, age_months, sex, sire, dam,
                    group_name, status, weight_kg, milk_yield_l, lat, lng, heading, speed_kmh,
                    zone_name, last_seen, photo_data, activity_json, health_indicators_json,
                    repro_json, trail_json, notes, version, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Female', ?, ?, ?, 'healthy', ?, ?, ?, ?, 90, 1.0,
                          'North Meadow Perimeter', ?, '', ?, '[]', ?, ?, ?, 1, ?)
                """,
                (
                    cid, fid, ear_tag, name, collar_id, breed, dob, age_m,
                    str(body.get("sire") or "Unknown Sire"), str(body.get("dam") or "Unknown Dam"),
                    group_name, float(body.get("weightKg") or 540), float(body.get("milkYieldL") or 0),
                    lat, lng, now_iso, json.dumps(act), json.dumps(repro), json.dumps(trails),
                    str(body.get("notes") or ""), now_iso,
                ),
            )
            conn.execute(
                """
                INSERT INTO collars (
                    id, farm_id, cattle_id, ear_tag, animal_name, online, battery_pct, solar_status,
                    solar_mw, signal_rssi, signal_quality, network_type, firmware_version,
                    latest_firmware, firmware_status, last_heartbeat,
                    device_type, model, provider, connection_method, connection_status,
                    reporting_interval_min, last_location_at, last_sync_at,
                    sensor_status_json, connection_history_json, is_simulated, version, updated_at
                ) VALUES (?, ?, ?, ?, ?, 1, 96, 'Charging (Sun)', 320, -80, 'Strong', 'LoRaWAN (Simulated)',
                          'v3.4.2', 'v3.4.2', 'up_to_date', ?,
                          'GPS Collar', 'HG-Solar Pro v3', 'LoRaWAN Gateway (Demo)', 'device_id',
                          'connected', 15, ?, ?, ?, ?, 1, 1, ?)
                """,
                (
                    collar_id, fid, cid, ear_tag, name, now_iso, now_iso, now_iso,
                    json.dumps({"gps": "Simulated 3D Fix", "accelerometer": "Active (Simulated)", "tamper": "Closed / Intact", "solar": "Charging (Sun)"}),
                    json.dumps([{"ts": now_iso, "event": "Paired with newly registered animal (Simulated)", "level": "ok"}]),
                    now_iso,
                ),
            )
            _log_audit(conn, fid, user, "Registered New Animal", "cattle", f"{ear_tag} {name}", f"Breed: {breed}, Group: {group_name}")
            conn.commit()
            ser_cow = _serialize_cattle(conn.execute("SELECT * FROM cattle WHERE id = ?", (cid,)).fetchone())
            ser_collar = _serialize_collar(conn.execute("SELECT * FROM collars WHERE id = ?", (collar_id,)).fetchone())
            supabase_store.upsert_cattle(ser_cow)
            supabase_store.upsert_collar(ser_collar)
            return json_resp(201, {"animal": ser_cow})

        # ---- HEALTH & BREEDING RECORDS ----
        if method == "POST" and path == "/api/records":
            rec = _create_health_record(conn, user, body)
            return json_resp(201, {"record": rec})

        if method == "PATCH" and re.match(r"^/api/records/[^/]+$", path):
            _require_perm(user, "edit_records", "Only Farm Owners and Veterinarians can edit existing records.")
            rid = path.split("/")[3]
            row = conn.execute("SELECT * FROM health_records WHERE id = ?", (rid,)).fetchone()
            if not row:
                raise ApiError(404, "Record not found.")
            title = str(body.get("title", row["title"])).strip() or row["title"]
            details = str(body.get("details", row["details"])).strip()
            medication = str(body.get("medication", row["medication"])).strip()
            dosage = str(body.get("dosage", row["dosage"])).strip()
            conn.execute(
                "UPDATE health_records SET title = ?, details = ?, medication = ?, dosage = ?, version = version + 1, updated_at = ? WHERE id = ?",
                (title, details, medication, dosage, auth.iso_now(), rid),
            )
            _log_audit(conn, row["farm_id"], user, "Edited Health Record", "record", f"{row['ear_tag']} · {title}", details[:100])
            conn.commit()
            ser = _serialize_record(conn.execute("SELECT * FROM health_records WHERE id = ?", (rid,)).fetchone())
            supabase_store.upsert_record(ser)
            return json_resp(200, {"record": ser})

        if method == "DELETE" and re.match(r"^/api/records/[^/]+$", path):
            _require_perm(user, "delete_records", "Only Farm Owners can delete permanent health records.")
            rid = path.split("/")[3]
            row = conn.execute("SELECT * FROM health_records WHERE id = ?", (rid,)).fetchone()
            if not row:
                raise ApiError(404, "Record not found.")
            conn.execute("DELETE FROM health_records WHERE id = ?", (rid,))
            _log_audit(conn, row["farm_id"], user, "Deleted Record", "record", f"{row['ear_tag']} · {row['title']}", "")
            conn.commit()
            supabase_store.delete_record(rid)
            return json_resp(200, {"deleted": rid})

        # ---- FOLLOW-UPS ----
        if method == "POST" and path == "/api/followups":
            _require_perm(user, "assign_followups")
            fid = body.get("farmId") or user["activeFarmId"]
            title = str(body.get("title", "")).strip()
            assigned_to = str(body.get("assignedTo", "")).strip()
            if not title or not assigned_to:
                raise ApiError(400, "Follow-up title and assignee are required.")
            cid = body.get("cattleId") or None
            ear_tag, animal_name = "", ""
            if cid:
                cow = conn.execute("SELECT ear_tag, name FROM cattle WHERE id = ?", (cid,)).fetchone()
                if cow:
                    ear_tag, animal_name = cow["ear_tag"], cow["name"]
            fuid = f"fu-{uuid.uuid4().hex[:8]}"
            now_iso = auth.iso_now()
            due_date = str(body.get("dueDate") or auth.utc_now().strftime("%Y-%m-%d"))
            priority = body.get("priority", "normal")
            if priority not in ("high", "normal", "low"):
                priority = "normal"
            conn.execute(
                """
                INSERT INTO followups (
                    id, farm_id, cattle_id, ear_tag, animal_name, alert_id, title, assigned_to,
                    due_date, priority, status, notes, created_by, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)
                """,
                (
                    fuid, fid, cid, ear_tag, animal_name, str(body.get("alertId") or ""),
                    title, assigned_to, due_date, priority, str(body.get("notes") or ""),
                    user["name"], now_iso, now_iso,
                ),
            )
            if body.get("alertId"):
                conn.execute(
                    "UPDATE alerts SET assigned_to = ?, assigned_note = ?, updated_at = ? WHERE id = ?",
                    (assigned_to, title, now_iso, body["alertId"]),
                )
            _log_audit(conn, fid, user, "Assigned Follow-up", "followup", f"{ear_tag} {title}".strip(), f"Assigned to {assigned_to}")
            conn.commit()
            ser = _serialize_followup(conn.execute("SELECT * FROM followups WHERE id = ?", (fuid,)).fetchone())
            supabase_store.upsert_followup(ser)
            return json_resp(201, {"followup": ser})

        if method == "PATCH" and re.match(r"^/api/followups/[^/]+$", path):
            fuid = path.split("/")[3]
            row = conn.execute("SELECT * FROM followups WHERE id = ?", (fuid,)).fetchone()
            if not row:
                raise ApiError(404, "Follow-up not found.")
            status = body.get("status", row["status"])
            if status not in ("open", "completed"):
                raise ApiError(400, "Invalid follow-up status.")
            notes = str(body.get("notes", row["notes"]))
            conn.execute("UPDATE followups SET status = ?, notes = ?, updated_at = ? WHERE id = ?", (status, notes, auth.iso_now(), fuid))
            _log_audit(conn, row["farm_id"], user, f"Follow-up {status.title()}", "followup", row["title"], notes[:100])
            conn.commit()
            ser = _serialize_followup(conn.execute("SELECT * FROM followups WHERE id = ?", (fuid,)).fetchone())
            supabase_store.upsert_followup(ser)
            return json_resp(200, {"followup": ser})

        # ---- ZONES (VIRTUAL FENCING) ----
        if method == "POST" and path == "/api/zones":
            _require_perm(user, "manage_zones", "Only Farm Owners can create or modify virtual fence zones.")
            fid = body.get("farmId") or user["activeFarmId"]
            name = str(body.get("name", "")).strip()
            zone_type = str(body.get("zoneType", "geofence")).strip()
            polygon = body.get("polygon") or []
            if len(name) < 2:
                raise ApiError(400, "Zone name is required.")
            if zone_type not in ("geofence", "keep_out", "water_point", "scheduled_paddock"):
                raise ApiError(400, "Invalid zone type.")
            if not isinstance(polygon, list) or len(polygon) < 3:
                raise ApiError(400, "Draw at least 3 points on the map to create a zone.")
            color_map = {"geofence": "#24553B", "keep_out": "#B42318", "water_point": "#1D5A6E", "scheduled_paddock": "#B87D28"}
            zid = f"z-{uuid.uuid4().hex[:8]}"
            area_ha = _polygon_area_ha(polygon)
            sched = body.get("schedule") or {"enabled": zone_type == "scheduled_paddock", "days": ["Mon", "Tue", "Wed", "Thu", "Fri"], "startTime": "06:00", "endTime": "18:00"}
            alert_cfg = body.get("alertSettings") or {"severity": "critical" if zone_type in ("geofence", "keep_out") else "warning", "channels": ["inApp", "push"]}
            now_iso = auth.iso_now()
            conn.execute(
                """
                INSERT INTO zones (id, farm_id, name, zone_type, polygon_json, active, schedule_json,
                                   alert_settings_json, color, area_ha, created_by, version, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
                """,
                (
                    zid, fid, name, zone_type, json.dumps(polygon), 1 if body.get("active", True) else 0,
                    json.dumps(sched), json.dumps(alert_cfg), body.get("color") or color_map[zone_type],
                    area_ha, user["name"], now_iso,
                ),
            )
            _log_audit(conn, fid, user, "Created Virtual Zone", "zone", name, f"Type: {zone_type}, Area: {area_ha} ha")
            conn.commit()
            ser = _serialize_zone(conn.execute("SELECT * FROM zones WHERE id = ?", (zid,)).fetchone())
            supabase_store.upsert_zone(ser)
            return json_resp(201, {"zone": ser})

        if method == "PATCH" and re.match(r"^/api/zones/[^/]+$", path):
            _require_perm(user, "manage_zones", "Only Farm Owners can update virtual fence zones and schedules.")
            zid = path.split("/")[3]
            row = conn.execute("SELECT * FROM zones WHERE id = ?", (zid,)).fetchone()
            if not row:
                raise ApiError(404, "Zone not found.")
            name = str(body.get("name", row["name"])).strip() or row["name"]
            zone_type = body.get("zoneType", row["zone_type"])
            polygon = body.get("polygon", _json_loads(row["polygon_json"], []))
            active = 1 if body.get("active", bool(row["active"])) else 0
            schedule = body.get("schedule", _json_loads(row["schedule_json"], {}))
            alert_cfg = body.get("alertSettings", _json_loads(row["alert_settings_json"], {}))
            color = body.get("color", row["color"])
            area_ha = _polygon_area_ha(polygon) if polygon else row["area_ha"]
            conn.execute(
                """
                UPDATE zones SET name = ?, zone_type = ?, polygon_json = ?, active = ?,
                schedule_json = ?, alert_settings_json = ?, color = ?, area_ha = ?,
                version = version + 1, updated_at = ? WHERE id = ?
                """,
                (name, zone_type, json.dumps(polygon), active, json.dumps(schedule), json.dumps(alert_cfg), color, area_ha, auth.iso_now(), zid),
            )
            _log_audit(conn, row["farm_id"], user, "Updated Virtual Zone", "zone", name, f"Active: {bool(active)}, Schedule enabled: {bool(schedule.get('enabled'))}")
            conn.commit()
            ser = _serialize_zone(conn.execute("SELECT * FROM zones WHERE id = ?", (zid,)).fetchone())
            supabase_store.upsert_zone(ser)
            return json_resp(200, {"zone": ser})

        if method == "DELETE" and re.match(r"^/api/zones/[^/]+$", path):
            _require_perm(user, "delete_zones", "Only Farm Owners can delete virtual fence zones.")
            zid = path.split("/")[3]
            row = conn.execute("SELECT * FROM zones WHERE id = ?", (zid,)).fetchone()
            if not row:
                raise ApiError(404, "Zone not found.")
            conn.execute("DELETE FROM zones WHERE id = ?", (zid,))
            _log_audit(conn, row["farm_id"], user, "Deleted Virtual Zone", "zone", row["name"], f"Type: {row['zone_type']}")
            conn.commit()
            supabase_store.delete_zone(zid)
            return json_resp(200, {"deleted": zid})

        # ---- GPS COLLAR DEVICES (CONNECT, ASSIGN/MOVE/UNASSIGN, DIAGNOSTICS) ----
        if method == "POST" and path == "/api/devices/connect":
            _require_perm(user, "manage_devices", "Only Owners and Veterinarians can pair or connect collar devices.")
            fid = body.get("farmId") or user["activeFarmId"]
            device_id = str(body.get("deviceId", "")).strip().upper()
            if len(device_id) < 4 or not re.match(r"^[A-Z0-9_-]+$", device_id):
                raise ApiError(400, "Enter a valid Device / Collar ID (at least 4 letters, numbers, or hyphens).")
            device_type = str(body.get("deviceType") or "GPS Collar").strip()
            model = str(body.get("model") or ("HG-BioTag Temp + Rumin" if "Ear" in device_type else ("HG-RumenBolus v2" if "Bolus" in device_type else "HG-Solar Pro v3"))).strip()
            conn_method = str(body.get("connectionMethod") or "device_id").strip()
            provider_map = {
                "bluetooth": ("Bluetooth LE Local (Demo)", "Bluetooth LE (Simulated)"),
                "qr_code": ("QR / LoRaWAN Gateway (Demo)", "LoRaWAN (Simulated)"),
                "device_id": ("Manual DevEUI / LoRaWAN (Demo)", "LoRaWAN (Simulated)"),
                "provider_lora": ("LoRaWAN — TTN / ChirpStack (Demo)", "LoRaWAN (Simulated)"),
                "provider_nbiot": ("Cellular NB-IoT / LTE-M (Demo)", "NB-IoT (Simulated)"),
                "provider_satellite": ("Satellite Collar Gateway (Demo)", "Satellite (Simulated)"),
            }
            provider, net_type = provider_map.get(conn_method, ("LoRaWAN Gateway (Demo)", "LoRaWAN (Simulated)"))
            interval_min = int(body.get("reportingIntervalMin") or 15)
            if interval_min not in (5, 10, 15, 30, 60):
                interval_min = 15

            cattle_id = body.get("cattleId") or None
            ear_tag, animal_name = "", ""
            if cattle_id:
                cow = conn.execute("SELECT * FROM cattle WHERE id = ? AND farm_id = ?", (cattle_id, fid)).fetchone()
                if not cow:
                    raise ApiError(404, "Selected animal not found on this farm.")
                ear_tag, animal_name = cow["ear_tag"], cow["name"]

            now_iso = auth.iso_now()
            conn_status = "connected" if cattle_id else "unassigned"
            sensors = {
                "gps": "Zone Gateway Triangulated" if "Ear" in device_type else "Simulated 3D Fix",
                "accelerometer": "Active (Simulated)",
                "tamper": "N/A" if "Ear" in device_type or "Bolus" in device_type else "Closed / Intact",
                "solar": "Internal Cell (3-yr)" if "Ear" in device_type or "Bolus" in device_type else "Charging (Demo)",
            }
            hist = [
                {
                    "ts": now_iso,
                    "event": f"Connected via {conn_method.replace('_', ' ')} (Demo simulated pairing — no live hardware verified)",
                    "level": "ok",
                }
            ]
            existing = conn.execute("SELECT * FROM collars WHERE id = ?", (device_id,)).fetchone()
            if existing:
                old_hist = _json_loads(existing["connection_history_json"], [])
                hist = hist + old_hist[:14]
                conn.execute(
                    """
                    UPDATE collars
                    SET farm_id = ?, cattle_id = ?, ear_tag = ?, animal_name = ?, online = 1,
                        device_type = ?, model = ?, provider = ?, network_type = ?,
                        connection_method = ?, connection_status = ?, reporting_interval_min = ?,
                        last_heartbeat = ?, last_location_at = ?, last_sync_at = ?,
                        sensor_status_json = ?, connection_history_json = ?, is_simulated = 1,
                        version = version + 1, updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        fid, cattle_id, ear_tag, animal_name, device_type, model, provider, net_type,
                        conn_method, conn_status, interval_min, now_iso, now_iso, now_iso,
                        json.dumps(sensors), json.dumps(hist), now_iso, device_id,
                    ),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO collars (
                        id, farm_id, cattle_id, ear_tag, animal_name, online, battery_pct, solar_status,
                        solar_mw, signal_rssi, signal_quality, network_type, firmware_version,
                        latest_firmware, firmware_status, last_heartbeat,
                        device_type, model, provider, connection_method, connection_status,
                        reporting_interval_min, last_location_at, last_sync_at,
                        sensor_status_json, connection_history_json, is_simulated, version, updated_at
                    ) VALUES (?, ?, ?, ?, ?, 1, 94, ?, ?, -78, 'Strong', ?, 'v3.4.2', 'v3.4.2', 'up_to_date', ?,
                              ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?)
                    """,
                    (
                        device_id, fid, cattle_id, ear_tag, animal_name,
                        sensors["solar"], 0 if "Cell" in sensors["solar"] else 270,
                        net_type, now_iso, device_type, model, provider, conn_method,
                        conn_status, interval_min, now_iso, now_iso, json.dumps(sensors), json.dumps(hist), now_iso,
                    ),
                )

            if cattle_id and device_type == "GPS Collar":
                conn.execute("UPDATE cattle SET collar_id = ?, version = version + 1, updated_at = ? WHERE id = ?", (device_id, now_iso, cattle_id))

            assign_id = f"ca-{uuid.uuid4().hex[:8]}"
            assign_action = "assigned" if cattle_id else "paired"
            to_lbl = f"{ear_tag} {animal_name}".strip() if cattle_id else "Unassigned"
            conn.execute(
                """
                INSERT INTO collar_assignments (
                    id, farm_id, collar_id, action, from_cattle_id, from_label, to_cattle_id, to_label,
                    changed_by, changed_role, notes, created_at
                ) VALUES (?, ?, ?, ?, NULL, 'New / Available', ?, ?, ?, ?, ?, ?)
                """,
                (
                    assign_id, fid, device_id, assign_action, cattle_id, to_lbl,
                    user["name"], user["role"],
                    str(body.get("notes") or f"Paired via {conn_method.replace('_', ' ')} (Demo simulated)."),
                    now_iso,
                ),
            )
            _log_audit(conn, fid, user, "Connected Device (Demo)", "collar", device_id, f"{device_type} via {conn_method} -> {to_lbl}")
            conn.commit()
            ser_dev = _serialize_collar(conn.execute("SELECT * FROM collars WHERE id = ?", (device_id,)).fetchone())
            ser_asg = _serialize_assignment(conn.execute("SELECT * FROM collar_assignments WHERE id = ?", (assign_id,)).fetchone())
            supabase_store.upsert_collar(ser_dev)
            supabase_store.insert_collar_assignment(ser_asg)
            return json_resp(201, {"device": ser_dev, "assignment": ser_asg})

        if method == "POST" and re.match(r"^/api/devices/[^/]+/assign$", path):
            _require_perm(user, "manage_devices", "Only Owners and Veterinarians can assign, move, or unassign collars.")
            device_id = path.split("/")[3]
            dev = conn.execute("SELECT * FROM collars WHERE id = ?", (device_id,)).fetchone()
            if not dev:
                raise ApiError(404, "Device not found.")
            fid = dev["farm_id"]
            target_cattle_id = body.get("cattleId") or None
            notes = str(body.get("notes") or "").strip()
            now_iso = auth.iso_now()

            old_cid = dev["cattle_id"]
            old_label = f"{dev['ear_tag']} {dev['animal_name']}".strip() if old_cid else "Unassigned"
            new_ear, new_name, new_label = "", "", "Unassigned"

            if target_cattle_id:
                target_cow = conn.execute("SELECT * FROM cattle WHERE id = ? AND farm_id = ?", (target_cattle_id, fid)).fetchone()
                if not target_cow:
                    raise ApiError(404, "Target animal not found.")
                new_ear, new_name = target_cow["ear_tag"], target_cow["name"]
                new_label = f"{new_ear} {new_name}"
                # If moving a primary GPS collar to a cow that already has another GPS collar, unassign the old GPS collar cleanly
                if dev["device_type"] == "GPS Collar":
                    prev_collars = conn.execute(
                        "SELECT * FROM collars WHERE farm_id = ? AND cattle_id = ? AND id != ? AND device_type = 'GPS Collar'",
                        (fid, target_cattle_id, device_id),
                    ).fetchall()
                    for pc in prev_collars:
                        pc_hist = [{"ts": now_iso, "event": f"Unassigned from {new_label} (replaced by {device_id})", "level": "info"}] + _json_loads(pc["connection_history_json"], [])[:14]
                        conn.execute(
                            """
                            UPDATE collars SET cattle_id = NULL, ear_tag = '', animal_name = '',
                            connection_status = 'unassigned', connection_history_json = ?,
                            version = version + 1, updated_at = ? WHERE id = ?
                            """,
                            (json.dumps(pc_hist), now_iso, pc["id"]),
                        )
                        swap_asg_id = f"ca-{uuid.uuid4().hex[:8]}"
                        conn.execute(
                            """
                            INSERT INTO collar_assignments (
                                id, farm_id, collar_id, action, from_cattle_id, from_label, to_cattle_id, to_label,
                                changed_by, changed_role, notes, created_at
                            ) VALUES (?, ?, ?, 'unassigned', ?, ?, NULL, 'Unassigned', ?, ?, ?, ?)
                            """,
                            (swap_asg_id, fid, pc["id"], target_cattle_id, new_label, user["name"], user["role"], f"Replaced by collar {device_id}.", now_iso),
                        )
                        supabase_store.upsert_collar(_serialize_collar(conn.execute("SELECT * FROM collars WHERE id = ?", (pc["id"],)).fetchone()))
                        supabase_store.insert_collar_assignment(_serialize_assignment(conn.execute("SELECT * FROM collar_assignments WHERE id = ?", (swap_asg_id,)).fetchone()))

            # Clear old animal's collar_id if primary GPS collar removed
            if old_cid and old_cid != target_cattle_id and dev["device_type"] == "GPS Collar":
                conn.execute("UPDATE cattle SET collar_id = 'UNASSIGNED', version = version + 1, updated_at = ? WHERE id = ? AND collar_id = ?", (now_iso, old_cid, device_id))
                old_cow = conn.execute("SELECT * FROM cattle WHERE id = ?", (old_cid,)).fetchone()
                if old_cow:
                    supabase_store.upsert_cattle(_serialize_cattle(old_cow))

            # Set target animal's collar_id if primary GPS collar assigned
            if target_cattle_id and dev["device_type"] == "GPS Collar":
                conn.execute("UPDATE cattle SET collar_id = ?, version = version + 1, updated_at = ? WHERE id = ?", (device_id, now_iso, target_cattle_id))
                upd_cow = conn.execute("SELECT * FROM cattle WHERE id = ?", (target_cattle_id,)).fetchone()
                if upd_cow:
                    supabase_store.upsert_cattle(_serialize_cattle(upd_cow))

            if target_cattle_id and old_cid:
                action = "moved"
            elif target_cattle_id:
                action = "assigned"
            else:
                action = "unassigned"

            # Recompute appropriate connection_status
            if not dev["online"] and dev["connection_status"] != "available":
                new_status = "offline"
            elif not target_cattle_id:
                new_status = "unassigned"
            elif dev["battery_pct"] <= 20:
                new_status = "low_battery"
            else:
                new_status = "connected"

            hist_evt = f"Collar {action}: {old_label} -> {new_label}"
            new_hist = [{"ts": now_iso, "event": hist_evt, "level": "info"}] + _json_loads(dev["connection_history_json"], [])[:14]

            conn.execute(
                """
                UPDATE collars
                SET cattle_id = ?, ear_tag = ?, animal_name = ?, online = CASE WHEN connection_status = 'available' THEN 1 ELSE online END,
                    connection_status = ?, last_sync_at = ?, connection_history_json = ?,
                    version = version + 1, updated_at = ?
                WHERE id = ?
                """,
                (target_cattle_id, new_ear, new_name, new_status, now_iso, json.dumps(new_hist), now_iso, device_id),
            )
            asg_id = f"ca-{uuid.uuid4().hex[:8]}"
            conn.execute(
                """
                INSERT INTO collar_assignments (
                    id, farm_id, collar_id, action, from_cattle_id, from_label, to_cattle_id, to_label,
                    changed_by, changed_role, notes, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (asg_id, fid, device_id, action, old_cid, old_label, target_cattle_id, new_label, user["name"], user["role"], notes, now_iso),
            )
            _log_audit(conn, fid, user, f"Device {action.title()}", "collar", device_id, f"{old_label} -> {new_label}")
            conn.commit()
            ser_dev = _serialize_collar(conn.execute("SELECT * FROM collars WHERE id = ?", (device_id,)).fetchone())
            ser_asg = _serialize_assignment(conn.execute("SELECT * FROM collar_assignments WHERE id = ?", (asg_id,)).fetchone())
            supabase_store.upsert_collar(ser_dev)
            supabase_store.insert_collar_assignment(ser_asg)
            return json_resp(200, {"device": ser_dev, "assignment": ser_asg})

        if method == "PATCH" and re.match(r"^/api/devices/[^/]+$", path):
            _require_perm(user, "manage_devices", "Only Owners and Veterinarians can update device settings or run diagnostic pings.")
            device_id = path.split("/")[3]
            dev = conn.execute("SELECT * FROM collars WHERE id = ?", (device_id,)).fetchone()
            if not dev:
                raise ApiError(404, "Device not found.")
            now_iso = auth.iso_now()
            interval = int(body.get("reportingIntervalMin", dev["reporting_interval_min"]))
            if interval not in (5, 10, 15, 30, 60):
                raise ApiError(400, "Reporting interval must be 5, 10, 15, 30, or 60 minutes.")

            hist = _json_loads(dev["connection_history_json"], [])
            sensors = _json_loads(dev["sensor_status_json"], {})
            online = dev["online"]
            conn_status = dev["connection_status"]
            last_hb = dev["last_heartbeat"]
            last_loc = dev["last_location_at"] or dev["last_heartbeat"]

            if body.get("ping"):
                if not online:
                    hist = [{"ts": now_iso, "event": "Diagnostic ping timed out — device unreachable (Simulated)", "level": "warning"}] + hist[:14]
                else:
                    last_hb = now_iso
                    last_loc = now_iso
                    hist = [{"ts": now_iso, "event": "Diagnostic ping acknowledged — sensors nominal (Simulated)", "level": "ok"}] + hist[:14]
            elif body.get("clearAttention") and conn_status == "needs_attention":
                conn_status = "connected" if dev["cattle_id"] else "unassigned"
                sensors["tamper"] = "Closed / Intact (Checked)"
                hist = [{"ts": now_iso, "event": f"Attention flag cleared after physical check by {user['name']}", "level": "ok"}] + hist[:14]
            elif interval != dev["reporting_interval_min"]:
                hist = [{"ts": now_iso, "event": f"Location reporting interval set to every {interval} min (Simulated)", "level": "info"}] + hist[:14]

            conn.execute(
                """
                UPDATE collars
                SET reporting_interval_min = ?, connection_status = ?, last_heartbeat = ?,
                    last_location_at = ?, last_sync_at = ?, sensor_status_json = ?,
                    connection_history_json = ?, version = version + 1, updated_at = ?
                WHERE id = ?
                """,
                (interval, conn_status, last_hb, last_loc, now_iso, json.dumps(sensors), json.dumps(hist), now_iso, device_id),
            )
            _log_audit(conn, dev["farm_id"], user, "Updated Device Settings", "collar", device_id, f"Interval: {interval}m, Status: {conn_status}")
            conn.commit()
            ser_dev = _serialize_collar(conn.execute("SELECT * FROM collars WHERE id = ?", (device_id,)).fetchone())
            supabase_store.upsert_collar(ser_dev)
            return json_resp(200, {"device": ser_dev})

        # ---- COLLAR FIRMWARE STAGED WORKFLOW ----
        if method == "POST" and path == "/api/collars/firmware":
            _require_perm(user, "manage_firmware", "Only Farm Owners can stage and deploy collar firmware updates.")
            collar_ids = body.get("collarIds") or []
            stage = str(body.get("stage", "staged")).strip()
            if stage not in ("staged", "updating", "up_to_date"):
                raise ApiError(400, "Invalid firmware rollout stage.")
            if not collar_ids:
                raise ApiError(400, "Select at least one collar.")
            updated_list = []
            skipped = []
            now_iso = auth.iso_now()
            farm_id_seen = user["activeFarmId"]
            for cid in collar_ids:
                crow = conn.execute("SELECT * FROM collars WHERE id = ?", (cid,)).fetchone()
                if not crow:
                    continue
                farm_id_seen = crow["farm_id"]
                if not crow["online"] or crow["battery_pct"] < 35:
                    skipped.append({"id": cid, "reason": "Offline or battery below 35% safety threshold"})
                    continue
                new_ver = crow["latest_firmware"] if stage == "up_to_date" else crow["firmware_version"]
                conn.execute(
                    "UPDATE collars SET firmware_version = ?, firmware_status = ?, version = version + 1, updated_at = ? WHERE id = ?",
                    (new_ver, stage, now_iso, cid),
                )
                updated_list.append(_serialize_collar(conn.execute("SELECT * FROM collars WHERE id = ?", (cid,)).fetchone()))
            if farm_id_seen and updated_list:
                _log_audit(conn, farm_id_seen, user, f"Firmware Rollout ({stage})", "collar", f"{len(updated_list)} collar(s)", "Simulated OTA rollout")
            conn.commit()
            for cl in updated_list:
                supabase_store.upsert_collar(cl)
            return json_resp(200, {"updated": updated_list, "skipped": skipped})

        # ---- TEAM MANAGEMENT ----
        if method == "POST" and path == "/api/team":
            _require_perm(user, "manage_team", "Only Farm Owners can invite team members.")
            fid = body.get("farmId") or user["activeFarmId"]
            email = str(body.get("email", "")).strip().lower()
            name = str(body.get("name", "")).strip()
            role = str(body.get("role", "worker")).strip().lower()
            if not EMAIL_RE.match(email) or len(name) < 2 or role not in ("owner", "worker", "vet"):
                raise ApiError(400, "Valid name, email, and role (Owner, Farm Worker, Veterinarian) are required.")
            mid = f"fm-{uuid.uuid4().hex[:8]}"
            conn.execute(
                "INSERT INTO farm_members (id, farm_id, user_id, email, name, role, status, invited_at) VALUES (?, ?, NULL, ?, ?, ?, 'invited', ?)",
                (mid, fid, email, name, role, auth.iso_now()),
            )
            _log_audit(conn, fid, user, "Invited Team Member", "team", f"{name} ({email})", f"Role: {role}")
            conn.commit()
            ser = _serialize_member(conn.execute("SELECT * FROM farm_members WHERE id = ?", (mid,)).fetchone())
            supabase_store.upsert_member(ser)
            return json_resp(201, {"member": ser})

        if method == "PATCH" and re.match(r"^/api/team/[^/]+$", path):
            _require_perm(user, "manage_team", "Only Farm Owners can modify team roles or access.")
            mid = path.split("/")[3]
            row = conn.execute("SELECT * FROM farm_members WHERE id = ?", (mid,)).fetchone()
            if not row:
                raise ApiError(404, "Team member not found.")
            role = body.get("role", row["role"])
            status = body.get("status", row["status"])
            if role not in ("owner", "worker", "vet") or status not in ("active", "invited", "inactive"):
                raise ApiError(400, "Invalid role or status.")
            conn.execute("UPDATE farm_members SET role = ?, status = ? WHERE id = ?", (role, status, mid))
            _log_audit(conn, row["farm_id"], user, "Updated Team Access", "team", row["name"], f"Role: {role}, Status: {status}")
            conn.commit()
            ser = _serialize_member(conn.execute("SELECT * FROM farm_members WHERE id = ?", (mid,)).fetchone())
            supabase_store.upsert_member(ser)
            return json_resp(200, {"member": ser})

        # ---- OFFLINE SYNC & CONFLICT DETECTION ----
        if method == "POST" and path == "/api/sync":
            mutations = body.get("mutations") or []
            applied: list[dict[str, Any]] = []
            conflicts: list[dict[str, Any]] = []
            errors: list[dict[str, Any]] = []

            for m in mutations:
                mid = m.get("id") or str(uuid.uuid4())
                action = m.get("action")
                target_id = m.get("targetId")
                payload = dict(m.get("payload") or {})
                force = bool(m.get("force", False))
                if m.get("expectedVersion") is not None:
                    payload["expectedVersion"] = m["expectedVersion"]
                try:
                    if action == "patch_cattle":
                        res = _apply_cattle_patch(conn, user, target_id, payload, force=force)
                        applied.append({"mutationId": mid, "action": action, "result": res})
                    elif action == "patch_alert":
                        res = _apply_alert_patch(conn, user, target_id, payload, force=force)
                        applied.append({"mutationId": mid, "action": action, "result": res})
                    elif action == "create_record":
                        res = _create_health_record(conn, user, payload)
                        applied.append({"mutationId": mid, "action": action, "result": res})
                    else:
                        errors.append({"mutationId": mid, "error": f"Unknown sync action: {action}"})
                except ApiError as exc:
                    if exc.status == 409 and "conflict" in exc.details:
                        cinfo = dict(exc.details["conflict"])
                        cinfo["mutationId"] = mid
                        cinfo["action"] = action
                        cinfo["queuedAt"] = m.get("queuedAt", "")
                        conflicts.append(cinfo)
                    else:
                        errors.append({"mutationId": mid, "error": exc.message})

            return json_resp(200, {
                "applied": applied,
                "conflicts": conflicts,
                "errors": errors,
                "serverTime": auth.iso_now(),
            })

        if method == "POST" and path == "/api/sync/simulate-conflict":
            # Helper to bump an animal's server record so an offline edit can cleanly demo the conflict resolver
            cid = str(body.get("cattleId", "")).strip()
            row = conn.execute("SELECT * FROM cattle WHERE id = ?", (cid,)).fetchone()
            if not row:
                raise ApiError(404, "Animal not found.")
            server_note = f"[Server update by Veterinarian at {auth.utc_now().strftime('%H:%M UTC')}] Checked rumen motility and confirmed hydration."
            conn.execute(
                "UPDATE cattle SET notes = ?, version = version + 1, updated_at = ? WHERE id = ?",
                (server_note, auth.iso_now(), cid),
            )
            conn.commit()
            return json_resp(200, {"animal": _serialize_cattle(conn.execute("SELECT * FROM cattle WHERE id = ?", (cid,)).fetchone())})

        # ---- REPORT EXPORTS (CSV & PDF) ----
        if method == "GET" and path == "/api/reports/export":
            _require_perm(user, "export_reports")
            fid = (query.get("farmId") or [user["activeFarmId"]])[0]
            rtype = (query.get("type") or ["herd"])[0]
            fmt = (query.get("format") or ["csv"])[0].lower()
            if rtype not in ("herd", "health", "location", "grazing"):
                raise ApiError(400, "Invalid report type.")
            if fmt not in ("csv", "pdf"):
                raise ApiError(400, "Export format must be csv or pdf.")
            farm_row = conn.execute("SELECT * FROM farms WHERE id = ?", (fid,)).fetchone()
            if not farm_row:
                raise ApiError(404, "Farm not found.")
            farm = _serialize_farm(farm_row)
            slug = re.sub(r"[^a-z0-9]+", "-", farm["name"].lower()).strip("-")
            filename = f"herdguard-{slug}-{rtype}.{fmt}"
            _log_audit(conn, fid, user, f"Exported {fmt.upper()} Report", "report", f"{rtype.title()} Report", filename)
            conn.commit()
            if fmt == "csv":
                data = pdf_export.export_csv(conn, farm, rtype)
                return 200, {
                    "Content-Type": "text/csv; charset=utf-8",
                    "Content-Disposition": f'attachment; filename="{filename}"',
                    "Cache-Control": "no-store",
                }, data
            data = pdf_export.export_pdf(conn, farm, rtype)
            return 200, {
                "Content-Type": "application/pdf",
                "Content-Disposition": f'attachment; filename="{filename}"',
                "Cache-Control": "no-store",
            }, data

        return json_resp(404, {"error": f"API endpoint not found: {method} {path}"})

    except ApiError as err:
        payload = {"error": err.message}
        if err.details:
            payload.update(err.details)
        return json_resp(err.status, payload)
    except Exception as exc:
        return json_resp(500, {"error": f"Internal server error: {type(exc).__name__}"})
