"""Server-side Supabase PostgreSQL PostgREST sync bridge for HerdGuard.

Security rules followed strictly:
- Uses `SUPABASE_SECRET_KEY` ONLY on the server, sent exclusively in the `apikey`
  header (never in `Authorization: Bearer ...`, per Supabase API key docs, and
  never exposed to client code or API responses).
- Only invoked AFTER HerdGuard server-side session auth and RBAC checks pass.
- Fails gracefully if the host is offline so local SQLite operations stay responsive.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

from . import config


def is_enabled() -> bool:
    return bool(config.SUPABASE_SYNC_ENABLED and config.SUPABASE_URL and config.SUPABASE_SECRET_KEY)


def _request(
    method: str,
    table_query: str,
    payload: Any = None,
    prefer: str | None = None,
    timeout: float = 6.0,
) -> tuple[bool, Any]:
    if not is_enabled():
        return False, "disabled"
    url = f"{config.SUPABASE_URL}/rest/v1/{table_query}"
    headers = {
        "apikey": config.SUPABASE_SECRET_KEY,
        "Accept": "application/json",
        "User-Agent": "HerdGuard-Backend/1.0",
    }
    if prefer:
        headers["Prefer"] = prefer
    data = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
            if not raw:
                return True, None
            return True, json.loads(raw.decode("utf-8"))
    except Exception as exc:
        return False, type(exc).__name__


def verify_connection() -> dict[str, Any]:
    """Verify server-side connectivity to Supabase Data API and JWKS endpoint."""
    result: dict[str, Any] = {
        "configured": bool(config.SUPABASE_URL and config.SUPABASE_SECRET_KEY),
        "restOk": False,
        "jwksOk": False,
        "farmCountSample": 0,
    }
    if not result["configured"]:
        return result
    ok, data = _request("GET", "farms?select=id&limit=10")
    if ok and isinstance(data, list):
        result["restOk"] = True
        result["farmCountSample"] = len(data)
    if config.SUPABASE_JWKS_URL:
        try:
            req = urllib.request.Request(config.SUPABASE_JWKS_URL, headers={"Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=6.0) as resp:
                jwks = json.loads(resp.read().decode("utf-8"))
                result["jwksOk"] = resp.status == 200 and isinstance(jwks.get("keys"), list)
        except Exception:
            result["jwksOk"] = False
    return result


def upsert_farm(farm: dict[str, Any]) -> None:
    _request("POST", "farms?on_conflict=id", {
        "id": farm["id"],
        "name": farm["name"],
        "location": farm["location"],
        "center_lat": farm["centerLat"],
        "center_lng": farm["centerLng"],
        "herd_size": farm["herdSize"],
        "units": farm["units"],
        "notifications": farm.get("notifications") or {},
        "integrations": farm.get("integrations") or [],
        "weather": farm.get("weather") or {},
        "is_demo": farm["id"] in ("farm-1", "farm-2"),
        "created_at": farm["createdAt"],
        "version": farm["version"],
    }, prefer="resolution=merge-duplicates,return=minimal")


def upsert_cattle(cow: dict[str, Any]) -> None:
    _request("POST", "cattle?on_conflict=id", {
        "id": cow["id"],
        "farm_id": cow["farmId"],
        "ear_tag": cow["earTag"],
        "name": cow["name"],
        "collar_id": cow["collarId"],
        "breed": cow["breed"],
        "dob": cow["dob"],
        "age_months": cow["ageMonths"],
        "sex": cow["sex"],
        "sire": cow["sire"],
        "dam": cow["dam"],
        "group_name": cow["groupName"],
        "status": cow["status"],
        "weight_kg": cow["weightKg"],
        "milk_yield_l": cow["milkYieldL"],
        "lat": cow["lat"],
        "lng": cow["lng"],
        "heading": cow["heading"],
        "speed_kmh": cow["speedKmh"],
        "zone_name": cow["zoneName"],
        "last_seen": cow["lastSeen"],
        "photo_data": cow.get("photoData") or "",
        "activity": cow.get("activity") or {},
        "health_indicators": cow.get("healthIndicators") or [],
        "repro": cow.get("repro") or {},
        "trails": cow.get("trails") or {},
        "notes": cow.get("notes") or "",
        "is_simulated": True,
        "version": cow["version"],
        "updated_at": cow["updatedAt"],
    }, prefer="resolution=merge-duplicates,return=minimal")


def upsert_alert(alert: dict[str, Any]) -> None:
    _request("POST", "alerts?on_conflict=id", {
        "id": alert["id"],
        "farm_id": alert["farmId"],
        "cattle_id": alert["cattleId"],
        "ear_tag": alert.get("earTag") or "",
        "animal_name": alert.get("animalName") or "",
        "category": alert["category"],
        "alert_type": alert["alertType"],
        "severity": alert["severity"],
        "title": alert["title"],
        "description": alert["description"],
        "signal_detail": alert.get("signalDetail") or "",
        "confidence_pct": alert.get("confidencePct") or 0,
        "location_text": alert.get("locationText") or "",
        "lat": alert.get("lat"),
        "lng": alert.get("lng"),
        "status": alert["status"],
        "assigned_to": alert.get("assignedTo") or "",
        "assigned_note": alert.get("assignedNote") or "",
        "acknowledged_by": alert.get("acknowledgedBy") or "",
        "acknowledged_at": alert.get("acknowledgedAt") or None,
        "is_simulated": bool(alert.get("isSimulated", True)),
        "created_at": alert["createdAt"],
        "version": alert["version"],
        "updated_at": alert["updatedAt"],
    }, prefer="resolution=merge-duplicates,return=minimal")


def upsert_zone(zone: dict[str, Any]) -> None:
    _request("POST", "zones?on_conflict=id", {
        "id": zone["id"],
        "farm_id": zone["farmId"],
        "name": zone["name"],
        "zone_type": zone["zoneType"],
        "polygon": zone.get("polygon") or [],
        "active": bool(zone["active"]),
        "schedule": zone.get("schedule") or {},
        "alert_settings": zone.get("alertSettings") or {},
        "color": zone["color"],
        "area_ha": zone["areaHa"],
        "created_by": zone["createdBy"],
        "version": zone["version"],
        "updated_at": zone["updatedAt"],
    }, prefer="resolution=merge-duplicates,return=minimal")


def delete_zone(zone_id: str) -> None:
    _request("DELETE", f"zones?id=eq.{urllib.parse.quote(zone_id, safe='')}")


def upsert_record(rec: dict[str, Any]) -> None:
    _request("POST", "health_records?on_conflict=id", {
        "id": rec["id"],
        "farm_id": rec["farmId"],
        "cattle_id": rec["cattleId"],
        "ear_tag": rec["earTag"],
        "animal_name": rec["animalName"],
        "record_type": rec["recordType"],
        "title": rec["title"],
        "details": rec.get("details") or "",
        "medication": rec.get("medication") or "",
        "dosage": rec.get("dosage") or "",
        "milk_withdrawal_days": rec.get("milkWithdrawalDays") or 0,
        "meat_withdrawal_days": rec.get("meatWithdrawalDays") or 0,
        "milk_withdrawal_until": rec.get("milkWithdrawalUntil") or None,
        "meat_withdrawal_until": rec.get("meatWithdrawalUntil") or None,
        "milk_yield_l": rec.get("milkYieldL"),
        "sire_id": rec.get("sireId") or "",
        "preg_result": rec.get("pregResult") or "",
        "expected_due_date": rec.get("expectedDueDate") or None,
        "recorded_by": rec["recordedBy"],
        "recorded_role": rec["recordedRole"],
        "recorded_at": rec["recordedAt"],
        "version": rec["version"],
        "updated_at": rec["updatedAt"],
    }, prefer="resolution=merge-duplicates,return=minimal")


def delete_record(record_id: str) -> None:
    _request("DELETE", f"health_records?id=eq.{urllib.parse.quote(record_id, safe='')}")


def upsert_followup(fu: dict[str, Any]) -> None:
    _request("POST", "followups?on_conflict=id", {
        "id": fu["id"],
        "farm_id": fu["farmId"],
        "cattle_id": fu.get("cattleId") or None,
        "ear_tag": fu.get("earTag") or "",
        "animal_name": fu.get("animalName") or "",
        "alert_id": fu.get("alertId") or None,
        "title": fu["title"],
        "assigned_to": fu["assignedTo"],
        "due_date": fu["dueDate"],
        "priority": fu["priority"],
        "status": fu["status"],
        "notes": fu.get("notes") or "",
        "created_by": fu["createdBy"],
        "created_at": fu["createdAt"],
        "updated_at": fu["updatedAt"],
    }, prefer="resolution=merge-duplicates,return=minimal")


def upsert_collar(cl: dict[str, Any]) -> None:
    _request("POST", "collars?on_conflict=id", {
        "id": cl["id"],
        "farm_id": cl["farmId"],
        "cattle_id": cl.get("cattleId") or None,
        "ear_tag": cl.get("earTag") or "",
        "animal_name": cl.get("animalName") or "",
        "online": bool(cl["online"]),
        "battery_pct": cl["batteryPct"],
        "solar_status": cl["solarStatus"],
        "solar_mw": cl["solarMw"],
        "signal_rssi": cl["signalRssi"],
        "signal_quality": cl["signalQuality"],
        "network_type": cl["networkType"],
        "firmware_version": cl["firmwareVersion"],
        "latest_firmware": cl["latestFirmware"],
        "firmware_status": cl["firmwareStatus"],
        "last_heartbeat": cl["lastHeartbeat"],
        "device_type": cl.get("deviceType") or "GPS Collar",
        "model": cl.get("model") or "HG-Solar Pro v3",
        "provider": cl.get("provider") or "LoRaWAN Gateway (Demo)",
        "connection_method": cl.get("connectionMethod") or "provider_lora",
        "connection_status": cl.get("connectionStatus") or "connected",
        "reporting_interval_min": cl.get("reportingIntervalMin") or 15,
        "last_location_at": cl.get("lastLocationAt") or cl["lastHeartbeat"],
        "last_sync_at": cl.get("lastSyncAt") or cl["updatedAt"],
        "sensor_status": cl.get("sensorStatus") or {},
        "connection_history": cl.get("connectionHistory") or [],
        "is_simulated": bool(cl.get("isSimulated", True)),
        "version": cl["version"],
        "updated_at": cl["updatedAt"],
    }, prefer="resolution=merge-duplicates,return=minimal")


def insert_collar_assignment(entry: dict[str, Any]) -> None:
    _request("POST", "collar_assignments?on_conflict=id", {
        "id": entry["id"],
        "farm_id": entry["farmId"],
        "collar_id": entry["collarId"],
        "action": entry["action"],
        "from_cattle_id": entry.get("fromCattleId") or None,
        "from_label": entry.get("fromLabel") or "",
        "to_cattle_id": entry.get("toCattleId") or None,
        "to_label": entry.get("toLabel") or "",
        "changed_by": entry["changedBy"],
        "changed_role": entry["changedRole"],
        "notes": entry.get("notes") or "",
        "created_at": entry["createdAt"],
    }, prefer="resolution=merge-duplicates,return=minimal")


def upsert_member(member: dict[str, Any]) -> None:
    _request("POST", "farm_members?on_conflict=id", {
        "id": member["id"],
        "farm_id": member["farmId"],
        "user_id": None,
        "email": member["email"],
        "name": member["name"],
        "role": member["role"],
        "status": member["status"],
        "invited_at": member["invitedAt"],
    }, prefer="resolution=merge-duplicates,return=minimal")


def insert_audit(audit: dict[str, Any]) -> None:
    _request("POST", "audit_logs?on_conflict=id", {
        "id": audit["id"],
        "farm_id": audit["farmId"],
        "user_name": audit["userName"],
        "user_role": audit["userRole"],
        "action": audit["action"],
        "target_type": audit["targetType"],
        "target_label": audit["targetLabel"],
        "details": audit.get("details") or "",
        "created_at": audit["createdAt"],
    }, prefer="resolution=merge-duplicates,return=minimal")
