"""Realistic agricultural demo dataset seeder for HerdGuard.

All coordinates, telemetry, weather THI, collar signals, and alerts seeded here
are clearly labeled as simulated demo data.
"""

from __future__ import annotations

import json
import math
import random
import uuid
from datetime import datetime, timedelta, timezone

from .auth import hash_password, utc_now


def _iso(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def _date(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%d")


def _generate_trails(lat: float, lng: float, seed_idx: int, now: datetime, fast_escape: bool = False) -> dict:
    rng = random.Random(1000 + seed_idx * 37)

    def make_series(points_count: int, step_minutes: int, spread: float) -> list[dict]:
        pts = []
        cur_lat = lat - rng.uniform(-spread * 0.4, spread * 0.4)
        cur_lng = lng - rng.uniform(-spread * 0.4, spread * 0.4)
        for i in range(points_count):
            t = now - timedelta(minutes=step_minutes * (points_count - 1 - i))
            frac = i / max(1, points_count - 1)
            # Converge toward current position at the end
            cur_lat += (lat - cur_lat) * (0.28 + 0.55 * frac) + rng.uniform(-spread * 0.14, spread * 0.14)
            cur_lng += (lng - cur_lng) * (0.28 + 0.55 * frac) + rng.uniform(-spread * 0.14, spread * 0.14)
            speed = round(rng.uniform(0.3, 4.2), 1)
            if fast_escape and i >= points_count - 3:
                cur_lat = lat - (points_count - 1 - i) * 0.00055
                cur_lng = lng - (points_count - 1 - i) * 0.0012
                speed = round(29.5 + i * 0.4, 1)
            if i == points_count - 1:
                cur_lat, cur_lng = lat, lng
            pts.append({
                "ts": _iso(t),
                "lat": round(cur_lat, 6),
                "lng": round(cur_lng, 6),
                "speedKmh": speed,
                "activity": rng.choice(["Grazing", "Grazing", "Walking", "Ruminating", "Resting"]),
            })
        return pts

    return {
        "24h": make_series(24, 60, 0.0022),
        "7d": make_series(28, 360, 0.0042),
        "30d": make_series(30, 1440, 0.0062),
    }


def _default_notifications() -> dict:
    return {
        "channels": {
            "inApp": {"enabled": True, "provider": "Built-in", "connected": True},
            "push": {"enabled": True, "provider": "Web Push / FCM (External integration needed)", "connected": False},
            "sms": {"enabled": True, "provider": "Twilio / Vonage SMS (External integration needed)", "connected": False},
            "phone": {"enabled": False, "provider": "Twilio Voice Escalation (External integration needed)", "connected": False},
        },
        "quietHours": {"enabled": True, "start": "22:00", "end": "05:30", "overrideCritical": True},
        "escalationOrder": ["inApp", "push", "sms", "phone"],
        "recipients": {"escape": "All staff", "theft": "Owner + Farm Worker", "health": "Owner + Veterinarian", "calving": "All staff"},
    }


def _default_integrations() -> list[dict]:
    return [
        {
            "id": "int-milking",
            "category": "Milking Systems",
            "name": "DeLaval / Lely / Afimilk Parlour Sync",
            "protocol": "ISOagriNET / ADIS / REST Webhook",
            "status": "demo_mode",
            "lastSync": None,
            "description": "Import per-cow parlor milk yield, conductivity, and milking duration automatically.",
            "setupSteps": [
                "Export your parlor API endpoint or enable ADIS file bridge on the milking PC.",
                "Map HerdGuard Ear Tag IDs to parlor transponder IDs.",
                "Add credentials to server environment variable HERDGUARD_MILKING_API_KEY.",
            ],
        },
        {
            "id": "int-registry",
            "category": "Livestock Registry",
            "name": "National Traceability & EID Registry (USDA / NLIS / BCMS)",
            "protocol": "CSV / XML Batch or Official Registry API",
            "status": "not_connected",
            "lastSync": None,
            "description": "Sync official 15-digit RFID/EID tags, birth registrations, and movement permits.",
            "setupSteps": [
                "Obtain farm PIC / Premises ID from your regional agriculture authority.",
                "Verify ear-tag mapping against official 840 / EID registry numbers.",
                "Configure registry credentials on the backend server (never in client code).",
            ],
        },
        {
            "id": "int-feed",
            "category": "Feed & Nutrition",
            "name": "TMR Tracker / FeedWatch Ration Integration",
            "protocol": "REST API / Daily CSV Drop",
            "status": "not_connected",
            "lastSync": None,
            "description": "Correlate dry-matter intake and group ration changes with grazing & rumination budgets.",
            "setupSteps": [
                "Connect HerdGuard group names (Lactating, Dry, Heifers, Sick Pen) to ration pens.",
                "Schedule nightly ration log import via webhook or CSV upload.",
            ],
        },
        {
            "id": "int-lora",
            "category": "GPS Collar Gateway",
            "name": "LoRaWAN / NB-IoT Collar Telemetry Ingestion",
            "protocol": "MQTT / ChirpStack / The Things Network Webhook",
            "status": "demo_mode",
            "lastSync": None,
            "description": "Receive live GPS coordinates, accelerometer behavior buckets, strap tamper, and solar voltage.",
            "setupSteps": [
                "Point your LoRaWAN network server webhook to POST /api/ingest/collar (requires server token).",
                "Pair each hardware DevEUI with a collar ID in Collar Diagnostics.",
                "Disable HERDGUARD_DEMO_MODE once live collar packets are verified.",
            ],
        },
        {
            "id": "int-alerts",
            "category": "SMS & Voice Alerts",
            "name": "Twilio SMS / Voice & Web Push Gateway",
            "protocol": "Twilio REST API & VAPID Web Push",
            "status": "not_connected",
            "lastSync": None,
            "description": "Deliver instant SMS and automated phone-call escalations for escape, theft, and calving alerts.",
            "setupSteps": [
                "Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER on the server.",
                "Generate VAPID keys for browser push notifications.",
                "Test escalation rules from Virtual Fencing → Notification Channels.",
            ],
        },
        {
            "id": "int-weather",
            "category": "Weather & Heat Stress",
            "name": "Local Weather & THI (Temperature-Humidity Index)",
            "protocol": "Open-Meteo / NOAA / On-Farm Weather Station",
            "status": "demo_mode",
            "lastSync": None,
            "description": "Combine ambient temperature, humidity, and solar radiation with panting indicators.",
            "setupSteps": [
                "Connect farm coordinates to Open-Meteo or a Davis/Tempest on-farm weather station API.",
                "Adjust heat-stress THI alert thresholds for your herd breed (default THI ≥ 78).",
            ],
        },
    ]


def _make_zones(farm_id: str, clat: float, clng: float, created_by: str, now_iso: str) -> list[tuple]:
    # Offsets around farm center (1 deg lat ~ 111 km, 1 deg lng ~ 78 km at 45N)
    zones = [
        (
            f"{farm_id}-z1",
            "North Meadow Perimeter",
            "geofence",
            [
                [round(clat + 0.0046, 6), round(clng - 0.0068, 6)],
                [round(clat + 0.0048, 6), round(clng + 0.0064, 6)],
                [round(clat - 0.0042, 6), round(clng + 0.0068, 6)],
                [round(clat - 0.0045, 6), round(clng - 0.0066, 6)],
            ],
            1,
            {"enabled": False, "days": ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], "startTime": "00:00", "endTime": "23:59"},
            {"severity": "critical", "channels": ["inApp", "push", "sms", "phone"], "triggerOnExit": True},
            "#24553B",
            68.4,
        ),
        (
            f"{farm_id}-z2",
            "Creek Ravine & Road Buffer",
            "keep_out",
            [
                [round(clat - 0.0012, 6), round(clng + 0.0036, 6)],
                [round(clat - 0.0010, 6), round(clng + 0.0064, 6)],
                [round(clat - 0.0040, 6), round(clng + 0.0065, 6)],
                [round(clat - 0.0039, 6), round(clng + 0.0034, 6)],
            ],
            1,
            {"enabled": False, "days": ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], "startTime": "00:00", "endTime": "23:59"},
            {"severity": "critical", "channels": ["inApp", "push", "sms"], "triggerOnEnter": True},
            "#B42318",
            7.2,
        ),
        (
            f"{farm_id}-z3",
            "East Trough & Shade Water Point",
            "water_point",
            [
                [round(clat + 0.0014, 6), round(clng + 0.0012, 6)],
                [round(clat + 0.0014, 6), round(clng + 0.0030, 6)],
                [round(clat + 0.0001, 6), round(clng + 0.0030, 6)],
                [round(clat + 0.0001, 6), round(clng + 0.0012, 6)],
            ],
            1,
            {"enabled": False, "days": ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], "startTime": "00:00", "endTime": "23:59"},
            {"severity": "info", "channels": ["inApp"], "alertIfUnvisitedHours": 14},
            "#1D5A6E",
            2.1,
        ),
        (
            f"{farm_id}-z4",
            "Clover Strip Paddock B",
            "scheduled_paddock",
            [
                [round(clat + 0.0038, 6), round(clng - 0.0058, 6)],
                [round(clat + 0.0039, 6), round(clng - 0.0004, 6)],
                [round(clat + 0.0004, 6), round(clng - 0.0004, 6)],
                [round(clat + 0.0003, 6), round(clng - 0.0057, 6)],
            ],
            1,
            {"enabled": True, "days": ["Mon", "Tue", "Wed", "Thu", "Fri"], "startTime": "06:00", "endTime": "18:30"},
            {"severity": "warning", "channels": ["inApp", "push"], "triggerOnExit": True},
            "#B87D28",
            16.5,
        ),
        (
            f"{farm_id}-z5",
            "South Alfalfa Rotation",
            "scheduled_paddock",
            [
                [round(clat - 0.0004, 6), round(clng - 0.0056, 6)],
                [round(clat - 0.0004, 6), round(clng + 0.0022, 6)],
                [round(clat - 0.0038, 6), round(clng + 0.0022, 6)],
                [round(clat - 0.0039, 6), round(clng - 0.0055, 6)],
            ],
            0,
            {"enabled": True, "days": ["Sat", "Sun"], "startTime": "06:30", "endTime": "19:00"},
            {"severity": "warning", "channels": ["inApp", "push"], "triggerOnExit": True},
            "#7A6A47",
            21.8,
        ),
    ]
    rows = []
    for zid, name, ztype, poly, active, sched, alert_cfg, color, area in zones:
        rows.append((
            zid, farm_id, name, ztype, json.dumps(poly), active,
            json.dumps(sched), json.dumps(alert_cfg), color, area,
            created_by, 1, now_iso,
        ))
    return rows


def seed_starter_farm_data(conn, farm_id: str, farm_name: str, clat: float, clng: float, herd_size: int, created_by: str) -> None:
    """Populate realistic simulated starter cattle, zones, collars, and alerts for a newly created farm."""
    now = utc_now()
    now_iso = _iso(now)
    for zrow in _make_zones(farm_id, clat, clng, created_by, now_iso):
        conn.execute(
            """
            INSERT INTO zones (id, farm_id, name, zone_type, polygon_json, active, schedule_json,
                               alert_settings_json, color, area_ha, created_by, version, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            zrow,
        )

    count = max(6, min(14, herd_size if herd_size > 0 else 8))
    breeds = ["Holstein", "Angus", "Hereford", "Jersey", "Simmental", "Brown Swiss"]
    groups = ["Lactating Cows", "Lactating Cows", "Dry Cows", "Heifers", "Sick Pen"]
    names = ["Clover", "Maple", "Daisy", "Hazel", "Juniper", "Willow", "Peony", "Fern", "Marigold", "Poppy", "Briar", "Sage", "Acorn", "Meadow"]

    suffix = farm_id.replace("farm-", "")[:4].upper()
    for i in range(count):
        cid = f"{farm_id}-c{i + 1:02d}"
        tag = f"HG-{301 + i}"
        name = names[i % len(names)]
        collar_id = f"CLR-{suffix}-{101 + i}"
        breed = breeds[i % len(breeds)]
        group = groups[i % len(groups)] if i < count - 1 else "Sick Pen"
        angle = (i / count) * math.tau
        radius = 0.0018 + (i % 3) * 0.0007
        lat = round(clat + math.sin(angle) * radius, 6)
        lng = round(clng + math.cos(angle) * radius * 1.25, 6)
        status = "healthy"
        zone_name = "Clover Strip Paddock B"
        if i == 0:
            status = "alert"
            lat = round(clat + 0.0054, 6)
            lng = round(clng + 0.0014, 6)
            zone_name = "Outside North Meadow Perimeter"
        elif i == 1:
            status = "attention"
            zone_name = "East Trough & Shade Water Point"

        activity = {
            "today": {"grazing": 8.4 if i != 1 else 5.2, "rumination": 7.6 if i != 1 else 4.9, "walking": 2.4, "standing": 2.6, "lying": 3.0 if i != 1 else 8.9},
            "baseline": {"grazing": 8.5, "rumination": 7.8, "walking": 2.3, "standing": 2.5, "lying": 2.9},
            "sevenDayGrazing": [8.4, 8.6, 8.2, 8.7, 8.1, 8.5, 8.4 if i != 1 else 5.2],
            "sevenDayRumination": [7.7, 7.9, 7.6, 7.8, 7.5, 7.4, 7.6 if i != 1 else 4.9],
            "currentState": "Walking" if i == 0 else ("Resting" if i == 1 else "Grazing"),
        }
        health_ind = []
        if i == 1:
            health_ind.append({
                "type": "illness",
                "label": "Possible Illness Indicator",
                "severity": "warning",
                "confidence": 81,
                "signal": "Rumination down 37% and lying time increased vs 14-day baseline.",
                "recommendation": "Visually inspect appetite, temperature, and manure; consult veterinarian if reduced rumination persists.",
            })
        repro = {
            "status": "Confirmed Pregnant" if i % 3 == 0 else ("Estrus Watch" if i == 2 else "Open / Cycling"),
            "estrusAlert": i == 2,
            "estrusWindow": "Next 12–18 hours" if i == 2 else "",
            "estrusConfidence": 84 if i == 2 else 0,
            "lastBreedingDate": _date(now - timedelta(days=190)) if i % 3 == 0 else "",
            "sireId": "HO-8841 MeadowStar" if i % 3 == 0 else "",
            "pregCheckDate": _date(now - timedelta(days=145)) if i % 3 == 0 else "",
            "pregResult": "Confirmed Pregnant" if i % 3 == 0 else "Pending",
            "expectedDueDate": _date(now + timedelta(days=92)) if i % 3 == 0 else "",
            "dryOffDate": _date(now + timedelta(days=32)) if i % 3 == 0 else "",
            "calvingAlert": False,
            "calvingConfidence": 0,
        }
        trails = _generate_trails(lat, lng, 200 + i, now)
        dob = _date(now - timedelta(days=365 * (2 + (i % 5)) + i * 24))
        conn.execute(
            """
            INSERT INTO cattle (
                id, farm_id, ear_tag, name, collar_id, breed, dob, age_months, sex, sire, dam,
                group_name, status, weight_kg, milk_yield_l, lat, lng, heading, speed_kmh,
                zone_name, last_seen, photo_data, activity_json, health_indicators_json,
                repro_json, trail_json, notes, version, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, 1, ?)
            """,
            (
                cid, farm_id, tag, name, collar_id, breed, dob, 24 + (i % 5) * 12, "Female",
                f"SIRE-{400 + i}", f"DAM-{200 + i}", group, status, 560 + (i % 4) * 35,
                26.4 if group == "Lactating Cows" else 0, lat, lng, (i * 42) % 360,
                3.4 if i == 0 else 1.1, zone_name, now_iso,
                json.dumps(activity), json.dumps(health_ind), json.dumps(repro),
                json.dumps(trails), "Starter simulated animal profile.", now_iso,
            ),
        )
        bat = 16 if i == 3 else (72 + (i * 5) % 26)
        c_status = "low_battery" if bat <= 20 else "connected"
        sensors = {
            "gps": "Simulated 3D Fix",
            "accelerometer": "Active (Simulated)",
            "tamper": "Closed / Intact",
            "solar": "Shaded" if bat < 25 else "Charging",
        }
        hist = [
            {"ts": now_iso, "event": "Location & activity packet synced (Simulated)", "level": "warning" if bat <= 20 else "ok"},
            {"ts": _iso(now - timedelta(minutes=15)), "event": "Routine LoRaWAN heartbeat received (Simulated)", "level": "ok"},
        ]
        conn.execute(
            """
            INSERT INTO collars (
                id, farm_id, cattle_id, ear_tag, animal_name, online, battery_pct,
                solar_status, solar_mw, signal_rssi, signal_quality, network_type,
                firmware_version, latest_firmware, firmware_status, last_heartbeat,
                device_type, model, provider, connection_method, connection_status,
                reporting_interval_min, last_location_at, last_sync_at,
                sensor_status_json, connection_history_json, is_simulated, version, updated_at
            ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, 'LoRaWAN (Simulated)', ?, 'v3.4.2', ?, ?,
                      'GPS Collar', 'HG-Solar Pro v3', 'LoRaWAN Gateway (Demo)', 'provider_lora',
                      ?, 15, ?, ?, ?, ?, 1, 1, ?)
            """,
            (
                collar_id, farm_id, cid, tag, name, bat,
                "Shaded" if bat < 25 else "Charging", 45 if bat < 25 else 310,
                -84 - (i % 4) * 6, "Strong" if i % 4 < 2 else "Good",
                "v3.3.1" if i % 3 == 0 else "v3.4.2",
                "update_available" if i % 3 == 0 else "up_to_date",
                now_iso, c_status, now_iso, now_iso, json.dumps(sensors), json.dumps(hist), now_iso,
            ),
        )

    # Starter alerts
    starter_alerts = [
        (
            f"{farm_id}-a1", f"{farm_id}-c01", "HG-301", "Clover", "fence", "escape", "critical",
            "Pasture boundary breach (Simulated)",
            "Collar crossed North Meadow Perimeter north edge by 85 m.",
            "GPS exit detected across active geofence line.", 96,
            "North Meadow Perimeter · North Gate", round(clat + 0.0054, 6), round(clng + 0.0014, 6),
        ),
        (
            f"{farm_id}-a2", f"{farm_id}-c02", "HG-302", "Maple", "health", "illness", "warning",
            "Possible illness indicator — reduced rumination",
            "Rumination dropped 37% and lying increased over the past 10 hours. Review indicator, not a veterinary diagnosis.",
            "Rumination 4.9h vs 7.8h baseline; lying 8.9h vs 2.9h baseline.", 81,
            "East Trough & Shade Water Point", round(clat + 0.0008, 6), round(clng + 0.0020, 6),
        ),
    ]
    for aid, cid, tag, aname, cat, atype, sev, title, desc, sig, conf, loc, alat, alng in starter_alerts:
        conn.execute(
            """
            INSERT INTO alerts (
                id, farm_id, cattle_id, ear_tag, animal_name, category, alert_type, severity,
                title, description, signal_detail, confidence_pct, location_text, lat, lng,
                status, is_simulated, created_at, version, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 1, ?, 1, ?)
            """,
            (aid, farm_id, cid, tag, aname, cat, atype, sev, title, desc, sig, conf, loc, alat, alng, now_iso, now_iso),
        )

    conn.execute(
        """
        INSERT INTO audit_logs (id, farm_id, user_name, user_role, action, target_type, target_label, details, created_at)
        VALUES (?, ?, ?, 'owner', 'Farm Initialized', 'farm', ?, ?, ?)
        """,
        (str(uuid.uuid4()), farm_id, created_by, farm_name, f"Created farm with {count} simulated demo animals and 5 starter zones.", now_iso),
    )


def ensure_demo_devices_seeded(conn) -> None:
    """Ensure spare unassigned/available collars and compatible sensors exist on farm-1."""
    farm1 = conn.execute("SELECT id FROM farms WHERE id = 'farm-1'").fetchone()
    if not farm1:
        return
    now = utc_now()
    now_iso = _iso(now)
    extra_devices = [
        (
            "CLR-4820", "farm-1", None, "", "", 1, 96, "Charging (Barn Shelf)", 180,
            -74, "Strong", "LoRaWAN (Simulated)", "v3.4.2", "v3.4.2", "up_to_date",
            _iso(now - timedelta(minutes=6)), "GPS Collar", "HG-Solar Pro v3",
            "LoRaWAN Gateway (Demo)", "qr_code", "unassigned", 30,
            _iso(now - timedelta(minutes=6)), _iso(now - timedelta(minutes=6)),
            json.dumps({"gps": "Standby (Barn)", "accelerometer": "Idle", "tamper": "Closed / Intact", "solar": "Trickle Charging"}),
            json.dumps([
                {"ts": _iso(now - timedelta(minutes=6)), "event": "Spare collar checked in — ready to assign (Simulated)", "level": "ok"},
                {"ts": _iso(now - timedelta(days=9)), "event": "Unassigned from HG-121 Briar after battery check", "level": "info"},
            ]),
        ),
        (
            "CLR-4821", "farm-1", None, "", "", 0, 88, "Ready (Unpaired)", 0,
            -68, "Strong", "Bluetooth LE (Simulated)", "v3.4.2", "v3.4.2", "up_to_date",
            _iso(now - timedelta(minutes=2)), "GPS Collar", "HG-Solar Pro v3",
            "Bluetooth LE Local (Demo)", "bluetooth", "available", 15,
            _iso(now - timedelta(minutes=2)), _iso(now - timedelta(minutes=2)),
            json.dumps({"gps": "Awaiting pairing", "accelerometer": "Standby", "tamper": "Closed / Intact", "solar": "Ready"}),
            json.dumps([
                {"ts": _iso(now - timedelta(minutes=2)), "event": "Discovered nearby via demo Bluetooth scan — ready to connect", "level": "info"},
            ]),
        ),
        (
            "EAR-9104", "farm-1", "c-109", "HG-109", "Buttercup", 1, 84, "Internal Cell (3-yr)", 0,
            -81, "Strong", "NB-IoT / UHF (Simulated)", "v2.1.4", "v2.1.4", "up_to_date",
            _iso(now - timedelta(minutes=4)), "Smart Ear Tag", "HG-BioTag Temp + Rumin",
            "Cellular NB-IoT Gateway (Demo)", "device_id", "connected", 10,
            _iso(now - timedelta(minutes=4)), _iso(now - timedelta(minutes=4)),
            json.dumps({"gps": "Zone Gateway Triangulated", "accelerometer": "Active (Simulated)", "temperature": "39.4 °C (Elevated Sim)", "tamper": "N/A"}),
            json.dumps([
                {"ts": _iso(now - timedelta(minutes=4)), "event": "Ear-tag rumination & temperature telemetry synced (Simulated)", "level": "ok"},
                {"ts": _iso(now - timedelta(hours=2)), "event": "Elevated ear-canal temperature trend flagged (Simulated)", "level": "warning"},
            ]),
        ),
    ]
    for d in extra_devices:
        conn.execute(
            """
            INSERT OR IGNORE INTO collars (
                id, farm_id, cattle_id, ear_tag, animal_name, online, battery_pct, solar_status, solar_mw,
                signal_rssi, signal_quality, network_type, firmware_version, latest_firmware, firmware_status,
                last_heartbeat, device_type, model, provider, connection_method, connection_status,
                reporting_interval_min, last_location_at, last_sync_at,
                sensor_status_json, connection_history_json, is_simulated, version, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?)
            """,
            (*d, now_iso),
        )

    assign_rows = [
        ("ca-1", "farm-1", "CLR-4801", "assigned", None, "Unassigned", "c-104", "HG-104 Clover", "Claire Henderson", "owner", "Initial spring pasture collar fitting.", _iso(now - timedelta(days=45))),
        ("ca-2", "farm-1", "CLR-4820", "unassigned", "c-121", "HG-121 Briar", None, "Unassigned", "Claire Henderson", "owner", "Swapped to spare shelf after battery pack inspection.", _iso(now - timedelta(days=9))),
        ("ca-3", "farm-1", "EAR-9104", "assigned", None, "Unassigned", "c-109", "HG-109 Buttercup", "Dr. Priya Nair, DVM", "vet", "Fitted smart ear-tag sensor for sick-pen recovery monitoring.", _iso(now - timedelta(days=2))),
    ]
    for ar in assign_rows:
        conn.execute(
            """
            INSERT OR IGNORE INTO collar_assignments (
                id, farm_id, collar_id, action, from_cattle_id, from_label, to_cattle_id, to_label,
                changed_by, changed_role, notes, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            ar,
        )
    conn.commit()


def seed_if_empty(conn) -> None:
    existing = conn.execute("SELECT COUNT(*) AS cnt FROM users").fetchone()["cnt"]
    if existing > 0:
        ensure_demo_devices_seeded(conn)
        return

    now = utc_now()
    now_iso = _iso(now)

    # 1. Seed Demo Users (password stored strictly as PBKDF2-HMAC-SHA256 hash)
    demo_users = [
        ("u-owner", "claire.henderson@meadowbrook.demo", "Claire Henderson", "owner", "HerdGuard!2026", "farm-1"),
        ("u-worker", "mateo.silva@meadowbrook.demo", "Mateo Silva", "worker", "HerdGuard!2026", "farm-1"),
        ("u-vet", "dr.priya.nair@valleyvet.demo", "Dr. Priya Nair, DVM", "vet", "HerdGuard!2026", "farm-1"),
    ]
    for uid, email, name, role, raw_pw, active_farm in demo_users:
        pw_hash, pw_salt = hash_password(raw_pw)
        conn.execute(
            """
            INSERT INTO users (id, email, name, role, password_hash, password_salt,
                               active_farm_id, onboarding_complete, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
            """,
            (uid, email, name, role, pw_hash, pw_salt, active_farm, now_iso),
        )

    # 2. Seed Two Demo Farms
    farms = [
        (
            "farm-1",
            "Meadowbrook Ridge Dairy & Grazing",
            "Willamette Valley, Oregon, USA",
            44.9182,
            -123.1452,
            18,
            "metric",
            json.dumps(_default_notifications()),
            json.dumps(_default_integrations()),
            json.dumps({
                "tempC": 31.4,
                "humidityPct": 62,
                "thi": 82,
                "condition": "Warm Afternoon Sun (Simulated)",
                "heatStressRisk": "Moderate–High (THI 82)",
                "source": "Simulated Weather Feed — connect Open-Meteo or farm station",
            }),
            "u-owner",
            now_iso,
        ),
        (
            "farm-2",
            "Cedar Creek Beef Ranch",
            "Gallatin Valley, Montana, USA",
            45.6768,
            -111.0429,
            6,
            "imperial",
            json.dumps(_default_notifications()),
            json.dumps(_default_integrations()),
            json.dumps({
                "tempC": 21.8,
                "humidityPct": 41,
                "thi": 67,
                "condition": "Clear High-Plains Breeze (Simulated)",
                "heatStressRisk": "Low (THI 67)",
                "source": "Simulated Weather Feed — connect Open-Meteo or farm station",
            }),
            "u-owner",
            now_iso,
        ),
    ]
    for f in farms:
        conn.execute(
            """
            INSERT INTO farms (
                id, name, location, center_lat, center_lng, herd_size, units,
                notifications_json, integrations_json, weather_json, created_by, created_at, version
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
            """,
            f,
        )

    # 3. Farm Members
    members = [
        ("fm-1", "farm-1", "u-owner", "claire.henderson@meadowbrook.demo", "Claire Henderson", "owner", "active"),
        ("fm-2", "farm-1", "u-worker", "mateo.silva@meadowbrook.demo", "Mateo Silva", "worker", "active"),
        ("fm-3", "farm-1", "u-vet", "dr.priya.nair@valleyvet.demo", "Dr. Priya Nair, DVM", "vet", "active"),
        ("fm-4", "farm-1", None, "hannah.brooks@meadowbrook.demo", "Hannah Brooks", "worker", "invited"),
        ("fm-5", "farm-2", "u-owner", "claire.henderson@meadowbrook.demo", "Claire Henderson", "owner", "active"),
        ("fm-6", "farm-2", "u-worker", "mateo.silva@meadowbrook.demo", "Mateo Silva", "worker", "active"),
        ("fm-7", "farm-2", "u-vet", "dr.priya.nair@valleyvet.demo", "Dr. Priya Nair, DVM", "vet", "active"),
    ]
    for mid, fid, uid, email, name, role, st in members:
        conn.execute(
            "INSERT INTO farm_members (id, farm_id, user_id, email, name, role, status, invited_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (mid, fid, uid, email, name, role, st, now_iso),
        )

    # 4. Zones for Farm 1 (Farm 2 zones are seeded by seed_starter_farm_data below)
    for zrow in _make_zones("farm-1", 44.9182, -123.1452, "Claire Henderson", now_iso):
        conn.execute(
            """
            INSERT INTO zones (id, farm_id, name, zone_type, polygon_json, active, schedule_json,
                               alert_settings_json, color, area_ha, created_by, version, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            zrow,
        )

    # 5. Detailed Realistic Cattle for Farm 1 (18 animals)
    clat, clng = 44.9182, -123.1452
    farm1_specs = [
        # id, tag, name, collar, breed, age_m, group, status, wt, milk, dlat, dlng, spd, zone, bat, online, fw, act_today, act_base, health_ind, repro, fast_escape
        (
            "c-104", "HG-104", "Clover", "CLR-4801", "Holstein", 46, "Lactating Cows", "alert", 642, 31.8,
            0.0056, -0.0018, 4.9, "Outside North Meadow Perimeter", 86, 1, "v3.4.2",
            {"grazing": 7.1, "rumination": 7.2, "walking": 4.8, "standing": 2.3, "lying": 2.6},
            {"grazing": 8.4, "rumination": 7.8, "walking": 2.4, "standing": 2.4, "lying": 3.0},
            [],
            {"status": "Confirmed Pregnant", "estrusAlert": False, "estrusWindow": "", "estrusConfidence": 0,
             "lastBreedingDate": _date(now - timedelta(days=152)), "sireId": "HO-9022 Cascade King",
             "pregCheckDate": _date(now - timedelta(days=110)), "pregResult": "Confirmed Pregnant",
             "expectedDueDate": _date(now + timedelta(days=131)), "dryOffDate": _date(now + timedelta(days=71)),
             "calvingAlert": False, "calvingConfidence": 0},
            False,
        ),
        (
            "c-118", "HG-118", "Barnaby", "CLR-4802", "Angus", 34, "Heifers", "alert", 538, 0,
            0.0064, 0.0078, 34.2, "County Rd 14 Corridor (Off-Farm)", 91, 1, "v3.4.2",
            {"grazing": 6.2, "rumination": 6.5, "walking": 5.9, "standing": 3.2, "lying": 2.2},
            {"grazing": 8.6, "rumination": 7.5, "walking": 2.5, "standing": 2.4, "lying": 3.0},
            [],
            {"status": "Open / Cycling", "estrusAlert": False, "estrusWindow": "", "estrusConfidence": 0,
             "lastBreedingDate": "", "sireId": "", "pregCheckDate": "", "pregResult": "Open",
             "expectedDueDate": "", "dryOffDate": "", "calvingAlert": False, "calvingConfidence": 0},
            True,
        ),
        (
            "c-205", "HG-205", "Maple", "CLR-4803", "Jersey", 52, "Lactating Cows", "alert", 478, 24.6,
            -0.0029, 0.0049, 0.8, "Near East Gate / Road Edge", 79, 1, "v3.3.1",
            {"grazing": 7.8, "rumination": 7.5, "walking": 2.9, "standing": 3.0, "lying": 2.8},
            {"grazing": 8.2, "rumination": 7.7, "walking": 2.3, "standing": 2.6, "lying": 3.2},
            [],
            {"status": "Bred — Awaiting Check", "estrusAlert": False, "estrusWindow": "", "estrusConfidence": 0,
             "lastBreedingDate": _date(now - timedelta(days=26)), "sireId": "JE-4410 Golden Brook",
             "pregCheckDate": "", "pregResult": "Scheduled in 9 days",
             "expectedDueDate": _date(now + timedelta(days=257)), "dryOffDate": _date(now + timedelta(days=197)),
             "calvingAlert": False, "calvingConfidence": 0},
            False,
        ),
        (
            "c-109", "HG-109", "Buttercup", "CLR-4804", "Holstein", 58, "Sick Pen", "attention", 615, 19.2,
            0.0007, 0.0019, 0.3, "East Trough & Shade Water Point", 84, 1, "v3.4.2",
            {"grazing": 4.9, "rumination": 5.1, "walking": 1.3, "standing": 3.1, "lying": 9.6},
            {"grazing": 8.3, "rumination": 7.8, "walking": 2.2, "standing": 2.5, "lying": 3.2},
            [{
                "type": "illness",
                "label": "Possible Illness Indicator",
                "severity": "warning",
                "confidence": 84,
                "signal": "Rumination down 34% (5.1h vs 7.8h baseline) and lying time up 200% over 14h.",
                "recommendation": "Check rectal temperature, rumen fill, and feed intake; contact veterinarian if fever or ketosis suspected.",
            }],
            {"status": "Open / Post-Partum", "estrusAlert": False, "estrusWindow": "", "estrusConfidence": 0,
             "lastBreedingDate": "", "sireId": "", "pregCheckDate": "", "pregResult": "Post-partum recovery",
             "expectedDueDate": "", "dryOffDate": "", "calvingAlert": False, "calvingConfidence": 0},
            False,
        ),
        (
            "c-133", "HG-133", "Hazel", "CLR-4805", "Brown Swiss", 62, "Lactating Cows", "attention", 664, 27.5,
            0.0018, -0.0029, 0.6, "Clover Strip Paddock B", 77, 1, "v3.3.1",
            {"grazing": 6.4, "rumination": 7.1, "walking": 1.1, "standing": 2.4, "lying": 7.0},
            {"grazing": 8.5, "rumination": 7.7, "walking": 2.6, "standing": 2.4, "lying": 2.8},
            [{
                "type": "lameness",
                "label": "Possible Lameness Indicator",
                "severity": "warning",
                "confidence": 79,
                "signal": "Walking duration down 58% with irregular gait cadence and extended lying bouts.",
                "recommendation": "Inspect hooves for sole ulcer, stone bruise, or digital dermatitis; schedule hoof trim or veterinary exam.",
            }],
            {"status": "Confirmed Pregnant", "estrusAlert": False, "estrusWindow": "", "estrusConfidence": 0,
             "lastBreedingDate": _date(now - timedelta(days=212)), "sireId": "BS-3109 Alpine Ridge",
             "pregCheckDate": _date(now - timedelta(days=170)), "pregResult": "Confirmed Pregnant",
             "expectedDueDate": _date(now + timedelta(days=71)), "dryOffDate": _date(now + timedelta(days=11)),
             "calvingAlert": False, "calvingConfidence": 0},
            False,
        ),
        (
            "c-112", "HG-112", "Marigold", "CLR-4806", "Holstein", 50, "Dry Cows", "alert", 698, 0,
            -0.0024, -0.0044, 0.5, "South Maternity Corner", 88, 1, "v3.4.2",
            {"grazing": 4.2, "rumination": 5.4, "walking": 3.4, "standing": 4.9, "lying": 6.1},
            {"grazing": 8.0, "rumination": 7.6, "walking": 2.0, "standing": 2.7, "lying": 3.7},
            [],
            {"status": "Calving Imminent", "estrusAlert": False, "estrusWindow": "", "estrusConfidence": 0,
             "lastBreedingDate": _date(now - timedelta(days=281)), "sireId": "HO-9022 Cascade King",
             "pregCheckDate": _date(now - timedelta(days=238)), "pregResult": "Confirmed Pregnant",
             "expectedDueDate": _date(now + timedelta(days=1)), "dryOffDate": _date(now - timedelta(days=59)),
             "calvingAlert": True, "calvingConfidence": 86,
             "calvingSignal": "Isolated 190 m from Dry Cows group; lying-to-standing transitions 3.1x baseline over 4h."},
            False,
        ),
        (
            "c-154", "HG-154", "Juniper", "CLR-4807", "Jersey", 29, "Heifers", "attention", 442, 0,
            0.0027, -0.0019, 3.8, "Clover Strip Paddock B", 93, 1, "v3.4.2",
            {"grazing": 6.5, "rumination": 6.2, "walking": 5.6, "standing": 3.9, "lying": 1.8},
            {"grazing": 8.4, "rumination": 7.4, "walking": 2.4, "standing": 2.6, "lying": 3.2},
            [],
            {"status": "Possible Estrus Window", "estrusAlert": True, "estrusWindow": "Optimal AI in 8–16 hours",
             "estrusConfidence": 88, "estrusSignal": "2.3x walking count, mounting-pattern bursts, rumination dip (-16%).",
             "lastBreedingDate": "", "sireId": "", "pregCheckDate": "", "pregResult": "Open — Ready for AI",
             "expectedDueDate": "", "dryOffDate": "", "calvingAlert": False, "calvingConfidence": 0},
            False,
        ),
        (
            "c-177", "HG-177", "Rosie", "CLR-4808", "Hereford", 44, "Sick Pen", "attention", 584, 0,
            -0.0008, -0.0012, 0.2, "Barn Holding & Sick Pen", 73, 1, "v3.2.8",
            {"grazing": 5.3, "rumination": 6.4, "walking": 0.8, "standing": 6.2, "lying": 5.3},
            {"grazing": 8.4, "rumination": 7.5, "walking": 2.5, "standing": 2.6, "lying": 3.0},
            [{
                "type": "injury",
                "label": "Possible Injury / Mobility Pain",
                "severity": "warning",
                "confidence": 76,
                "signal": "Abrupt drop in movement following brief impact spike; unusually prolonged standing (6.2h).",
                "recommendation": "Inspect hindquarters, legs, and joints for trauma or swelling; request veterinary assessment.",
            }],
            {"status": "Confirmed Pregnant", "estrusAlert": False, "estrusWindow": "", "estrusConfidence": 0,
             "lastBreedingDate": _date(now - timedelta(days=138)), "sireId": "HE-2204 Red Valley",
             "pregCheckDate": _date(now - timedelta(days=98)), "pregResult": "Confirmed Pregnant",
             "expectedDueDate": _date(now + timedelta(days=145)), "dryOffDate": _date(now + timedelta(days=85)),
             "calvingAlert": False, "calvingConfidence": 0},
            False,
        ),
        (
            "c-126", "HG-126", "Peony", "CLR-4809", "Holstein", 41, "Lactating Cows", "attention", 628, 33.4,
            0.0009, 0.0024, 0.9, "East Trough & Shade Water Point", 95, 1, "v3.4.2",
            {"grazing": 6.7, "rumination": 6.6, "walking": 1.8, "standing": 5.8, "lying": 3.1},
            {"grazing": 8.5, "rumination": 7.9, "walking": 2.3, "standing": 2.4, "lying": 2.9},
            [{
                "type": "heat_stress",
                "label": "Heat Stress Indicator (THI 82)",
                "severity": "warning",
                "confidence": 81,
                "signal": "Elevated panting/neck-motion pattern and prolonged standing near shade/water trough at simulated THI 82.",
                "recommendation": "Verify cool water trough flow, shade access, and barn fans; avoid midday yarding.",
            }],
            {"status": "Open / Cycling", "estrusAlert": False, "estrusWindow": "", "estrusConfidence": 0,
             "lastBreedingDate": "", "sireId": "", "pregCheckDate": "", "pregResult": "Open",
             "expectedDueDate": "", "dryOffDate": "", "calvingAlert": False, "calvingConfidence": 0},
            False,
        ),
        (
            "c-142", "HG-142", "Daisy", "CLR-4810", "Holstein", 39, "Lactating Cows", "attention", 609, 29.4,
            -0.0031, -0.0054, 1.4, "Southwest Fence Corner (Stray)", 67, 1, "v3.4.2",
            {"grazing": 7.9, "rumination": 7.4, "walking": 3.1, "standing": 2.6, "lying": 3.0},
            {"grazing": 8.3, "rumination": 7.6, "walking": 2.3, "standing": 2.5, "lying": 3.3},
            [],
            {"status": "Confirmed Pregnant", "estrusAlert": False, "estrusWindow": "", "estrusConfidence": 0,
             "lastBreedingDate": _date(now - timedelta(days=226)), "sireId": "HO-9022 Cascade King",
             "pregCheckDate": _date(now - timedelta(days=182)), "pregResult": "Confirmed Pregnant",
             "expectedDueDate": _date(now + timedelta(days=57)), "dryOffDate": _date(now - timedelta(days=3)),
             "calvingAlert": False, "calvingConfidence": 0},
            False,
        ),
        (
            "c-161", "HG-161", "Willow", "CLR-4811", "Simmental", 48, "Dry Cows", "attention", 672, 0,
            -0.0018, 0.0041, 0.0, "Creek Ravine Keep-Out Edge", 62, 1, "v3.3.1",
            {"grazing": 6.1, "rumination": 6.8, "walking": 1.5, "standing": 2.1, "lying": 7.5},
            {"grazing": 8.1, "rumination": 7.5, "walking": 2.2, "standing": 2.6, "lying": 3.6},
            [],
            {"status": "Confirmed Pregnant", "estrusAlert": False, "estrusWindow": "", "estrusConfidence": 0,
             "lastBreedingDate": _date(now - timedelta(days=242)), "sireId": "SM-5100 Alpine Gold",
             "pregCheckDate": _date(now - timedelta(days=200)), "pregResult": "Confirmed Pregnant",
             "expectedDueDate": _date(now + timedelta(days=41)), "dryOffDate": _date(now - timedelta(days=19)),
             "calvingAlert": False, "calvingConfidence": 0},
            False,
        ),
        (
            "c-189", "HG-189", "Fern", "CLR-4812", "Jersey", 36, "Lactating Cows", "healthy", 465, 25.1,
            0.0029, -0.0042, 1.2, "Clover Strip Paddock B", 14, 1, "v3.2.8",
            {"grazing": 8.5, "rumination": 7.9, "walking": 2.2, "standing": 2.4, "lying": 3.0},
            {"grazing": 8.4, "rumination": 7.8, "walking": 2.3, "standing": 2.5, "lying": 3.0},
            [],
            {"status": "Possible Estrus Window", "estrusAlert": True, "estrusWindow": "Optimal AI in 14–22 hours",
             "estrusConfidence": 77, "estrusSignal": "1.9x step activity and reduced lying duration over 6h.",
             "lastBreedingDate": "", "sireId": "", "pregCheckDate": "", "pregResult": "Open — Monitor Estrus",
             "expectedDueDate": "", "dryOffDate": "", "calvingAlert": False, "calvingConfidence": 0},
            False,
        ),
        (
            "c-195", "HG-195", "Chestnut", "CLR-4813", "Angus", 31, "Heifers", "offline", 512, 0,
            0.0034, 0.0039, 0.0, "Northeast Timberline (Last Known)", 19, 0, "v3.2.8",
            {"grazing": 8.2, "rumination": 7.4, "walking": 2.5, "standing": 2.5, "lying": 3.4},
            {"grazing": 8.3, "rumination": 7.5, "walking": 2.4, "standing": 2.5, "lying": 3.3},
            [],
            {"status": "Open / Cycling", "estrusAlert": False, "estrusWindow": "", "estrusConfidence": 0,
             "lastBreedingDate": "", "sireId": "", "pregCheckDate": "", "pregResult": "Open",
             "expectedDueDate": "", "dryOffDate": "", "calvingAlert": False, "calvingConfidence": 0},
            False,
        ),
        (
            "c-115", "HG-115", "Poppy", "CLR-4814", "Holstein", 43, "Lactating Cows", "healthy", 632, 34.1,
            0.0021, -0.0034, 1.1, "Clover Strip Paddock B", 94, 1, "v3.4.2",
            {"grazing": 8.8, "rumination": 8.1, "walking": 2.1, "standing": 2.2, "lying": 2.8},
            {"grazing": 8.6, "rumination": 8.0, "walking": 2.2, "standing": 2.3, "lying": 2.9},
            [],
            {"status": "Confirmed Pregnant", "estrusAlert": False, "estrusWindow": "", "estrusConfidence": 0,
             "lastBreedingDate": _date(now - timedelta(days=118)), "sireId": "HO-9022 Cascade King",
             "pregCheckDate": _date(now - timedelta(days=78)), "pregResult": "Confirmed Pregnant",
             "expectedDueDate": _date(now + timedelta(days=165)), "dryOffDate": _date(now + timedelta(days=105)),
             "calvingAlert": False, "calvingConfidence": 0},
            False,
        ),
        (
            "c-121", "HG-121", "Briar", "CLR-4815", "Hereford", 55, "Dry Cows", "healthy", 648, 0,
            -0.0014, -0.0025, 0.9, "South Alfalfa Rotation", 89, 1, "v3.4.2",
            {"grazing": 8.4, "rumination": 7.7, "walking": 2.0, "standing": 2.4, "lying": 3.5},
            {"grazing": 8.3, "rumination": 7.6, "walking": 2.1, "standing": 2.5, "lying": 3.5},
            [],
            {"status": "Confirmed Pregnant", "estrusAlert": False, "estrusWindow": "", "estrusConfidence": 0,
             "lastBreedingDate": _date(now - timedelta(days=255)), "sireId": "HE-2204 Red Valley",
             "pregCheckDate": _date(now - timedelta(days=212)), "pregResult": "Confirmed Pregnant",
             "expectedDueDate": _date(now + timedelta(days=28)), "dryOffDate": _date(now - timedelta(days=32)),
             "calvingAlert": False, "calvingConfidence": 0},
            False,
        ),
        (
            "c-128", "HG-128", "Sage", "CLR-4816", "Jersey", 33, "Lactating Cows", "healthy", 459, 26.8,
            0.0016, -0.0012, 1.3, "Clover Strip Paddock B", 92, 1, "v3.4.2",
            {"grazing": 8.7, "rumination": 8.0, "walking": 2.3, "standing": 2.2, "lying": 2.8},
            {"grazing": 8.5, "rumination": 7.9, "walking": 2.3, "standing": 2.4, "lying": 2.9},
            [],
            {"status": "Bred — Awaiting Check", "estrusAlert": False, "estrusWindow": "", "estrusConfidence": 0,
             "lastBreedingDate": _date(now - timedelta(days=18)), "sireId": "JE-4410 Golden Brook",
             "pregCheckDate": "", "pregResult": "Check in 17 days",
             "expectedDueDate": _date(now + timedelta(days=265)), "dryOffDate": _date(now + timedelta(days=205)),
             "calvingAlert": False, "calvingConfidence": 0},
            False,
        ),
        (
            "c-137", "HG-137", "Acorn", "CLR-4817", "Simmental", 22, "Heifers", "healthy", 436, 0,
            0.0024, 0.0004, 1.5, "North Meadow Perimeter", 81, 1, "v3.3.1",
            {"grazing": 8.6, "rumination": 7.5, "walking": 2.7, "standing": 2.3, "lying": 2.9},
            {"grazing": 8.5, "rumination": 7.5, "walking": 2.6, "standing": 2.4, "lying": 3.0},
            [],
            {"status": "Open / Cycling", "estrusAlert": False, "estrusWindow": "", "estrusConfidence": 0,
             "lastBreedingDate": "", "sireId": "", "pregCheckDate": "", "pregResult": "Ready for breeding",
             "expectedDueDate": "", "dryOffDate": "", "calvingAlert": False, "calvingConfidence": 0},
            False,
        ),
        (
            "c-148", "HG-148", "Meadow", "CLR-4818", "Holstein", 47, "Lactating Cows", "healthy", 638, 32.6,
            0.0012, -0.0046, 1.0, "Clover Strip Paddock B", 97, 1, "v3.4.2",
            {"grazing": 8.9, "rumination": 8.2, "walking": 2.0, "standing": 2.2, "lying": 2.7},
            {"grazing": 8.7, "rumination": 8.0, "walking": 2.2, "standing": 2.3, "lying": 2.8},
            [],
            {"status": "Confirmed Pregnant", "estrusAlert": False, "estrusWindow": "", "estrusConfidence": 0,
             "lastBreedingDate": _date(now - timedelta(days=220)), "sireId": "HO-9022 Cascade King",
             "pregCheckDate": _date(now - timedelta(days=175)), "pregResult": "Confirmed Pregnant",
             "expectedDueDate": _date(now + timedelta(days=63)), "dryOffDate": _date(now + timedelta(days=3)),
             "calvingAlert": False, "calvingConfidence": 0},
            False,
        ),
    ]

    for idx, spec in enumerate(farm1_specs):
        (
            cid, tag, name, collar_id, breed, age_m, group, status, wt, milk,
            dlat, dlng, spd, zone_name, bat, online, fw, act_today, act_base,
            health_ind, repro, fast_escape,
        ) = spec
        lat = round(clat + dlat, 6)
        lng = round(clng + dlng, 6)
        last_seen = _iso(now - timedelta(hours=4, minutes=15)) if not online else _iso(now - timedelta(minutes=idx % 4))
        dob = _date(now - timedelta(days=age_m * 30))
        activity_obj = {
            "today": act_today,
            "baseline": act_base,
            "sevenDayGrazing": [round(act_base["grazing"] + ((idx + d) % 3 - 1) * 0.25, 1) for d in range(6)] + [act_today["grazing"]],
            "sevenDayRumination": [round(act_base["rumination"] + ((idx + d) % 3 - 1) * 0.2, 1) for d in range(6)] + [act_today["rumination"]],
            "currentState": "Fast Transit" if fast_escape else ("Lying" if act_today["lying"] >= 6.5 else ("Walking" if spd >= 3 else "Grazing")),
        }
        trails = _generate_trails(lat, lng, idx + 1, now, fast_escape=fast_escape)
        conn.execute(
            """
            INSERT INTO cattle (
                id, farm_id, ear_tag, name, collar_id, breed, dob, age_months, sex, sire, dam,
                group_name, status, weight_kg, milk_yield_l, lat, lng, heading, speed_kmh,
                zone_name, last_seen, photo_data, activity_json, health_indicators_json,
                repro_json, trail_json, notes, version, updated_at
            ) VALUES (?, 'farm-1', ?, ?, ?, ?, ?, ?, 'Female', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, 1, ?)
            """,
            (
                cid, tag, name, collar_id, breed, dob, age_m,
                f"SIRE-{800 + idx}", f"DAM-{510 + idx}", group, status, wt, milk,
                lat, lng, (idx * 31) % 360, spd, zone_name, last_seen,
                json.dumps(activity_obj), json.dumps(health_ind), json.dumps(repro),
                json.dumps(trails),
                "High producer; responsive to evening milking chime." if milk > 30 else "Monitored via HerdGuard demo telemetry.",
                now_iso,
            ),
        )
        rssi = -114 if not online else (-76 - (idx % 5) * 6)
        sig_q = "No Signal" if not online else ("Strong" if rssi > -86 else ("Good" if rssi > -96 else "Fair"))
        solar_status = "Offline" if not online else ("Shaded / Low" if bat < 25 else "Charging (Sun)")
        solar_mw = 0 if not online else (42 if bat < 25 else 285 + (idx % 4) * 35)
        fw_status = "up_to_date" if fw == "v3.4.2" else "update_available"
        conn_st = (
            "offline" if not online
            else ("low_battery" if bat <= 20
                  else ("needs_attention" if collar_id == "CLR-4803" else "connected"))
        )
        sensors = {
            "gps": "No Signal" if not online else "Simulated 3D Fix",
            "accelerometer": "No Signal" if not online else "Active (Simulated)",
            "tamper": "Tamper Triggered" if collar_id == "CLR-4803" else "Closed / Intact",
            "solar": solar_status,
        }
        hist = [
            {
                "ts": last_seen,
                "event": (
                    "Missed 8 scheduled LoRaWAN heartbeats" if not online
                    else ("Strap tamper shock detected near East Gate (Simulated)" if collar_id == "CLR-4803"
                          else ("Battery below 15% threshold — check solar panel (Simulated)" if bat <= 20
                                else "Location & activity packet synced (Simulated)"))
                ),
                "level": "warning" if (not online or collar_id == "CLR-4803" or bat <= 20) else "ok",
            },
            {
                "ts": _iso(now - timedelta(hours=1, minutes=idx % 15)),
                "event": "Periodic pasture telemetry sync completed (Simulated)",
                "level": "ok",
            },
        ]
        conn.execute(
            """
            INSERT INTO collars (
                id, farm_id, cattle_id, ear_tag, animal_name, online, battery_pct,
                solar_status, solar_mw, signal_rssi, signal_quality, network_type,
                firmware_version, latest_firmware, firmware_status, last_heartbeat,
                device_type, model, provider, connection_method, connection_status,
                reporting_interval_min, last_location_at, last_sync_at,
                sensor_status_json, connection_history_json, is_simulated, version, updated_at
            ) VALUES (?, 'farm-1', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'LoRaWAN (Simulated)', ?, 'v3.4.2', ?, ?,
                      'GPS Collar', 'HG-Solar Pro v3', 'LoRaWAN Gateway (Demo)', 'provider_lora',
                      ?, 15, ?, ?, ?, ?, 1, 1, ?)
            """,
            (
                collar_id, cid, tag, name, online, bat, solar_status, solar_mw,
                rssi, sig_q, fw, fw_status, last_seen, conn_st, last_seen, now_iso,
                json.dumps(sensors), json.dumps(hist), now_iso,
            ),
        )

    # 6. Actionable Alerts for Farm 1 (covering EVERY required alert type)
    alerts_data = [
        (
            "a-1", "c-118", "HG-118", "Barnaby", "security", "vehicle_speed", "critical",
            "Possible theft — vehicle speed detected (34.2 km/h)",
            "Collar velocity jumped above 25 km/h along County Rd 14 outside pasture perimeter. Immediate verification recommended.",
            "Sustained speed 34.2 km/h for 4 minutes heading NE on County Rd 14 (Simulated telemetry).", 95,
            "County Rd 14 Corridor · 410 m NE of North Gate", 44.9246, -123.1374, 9,
        ),
        (
            "a-2", "c-104", "HG-104", "Clover", "fence", "escape", "critical",
            "Geofence escape — North Meadow Perimeter",
            "Animal crossed North Meadow Perimeter fence boundary and is currently 110 m outside active pasture.",
            "GPS crossed geofence boundary; walking steadily NW.", 97,
            "North Meadow Perimeter · North Gate", 44.9238, -123.1470, 18,
        ),
        (
            "a-3", "c-205", "HG-205", "Maple", "security", "tamper", "critical",
            "Collar tamper alert — strap tension drop",
            "Sudden buckle tension release and abnormal vibration burst detected near East Gate road edge.",
            "Strap continuity sensor open + 3.4G shock spike (Simulated).", 92,
            "Near East Gate / Road Edge", 44.9153, -123.1403, 27,
        ),
        (
            "a-4", "c-112", "HG-112", "Marigold", "reproduction", "calving", "critical",
            "Possible calving within 6–12 hours",
            "Dry cow due tomorrow has isolated from herd with rapid lying-to-standing transition spikes. Indicator for review.",
            "Tail/restlessness index 3.1x baseline; separated 190 m from Dry Cows.", 86,
            "South Maternity Corner", 44.9158, -123.1496, 35,
        ),
        (
            "a-5", "c-109", "HG-109", "Buttercup", "health", "illness", "warning",
            "Possible illness indicator — sharp rumination drop",
            "Rumination fell 34% and lying time tripled compared to 14-day baseline. Indicator for review, not a veterinary diagnosis.",
            "Rumination 5.1h vs 7.8h baseline; grazing down 41%.", 84,
            "East Trough & Shade Water Point", 44.9189, -123.1433, 62,
        ),
        (
            "a-6", "c-133", "HG-133", "Hazel", "health", "lameness", "warning",
            "Possible lameness indicator — reduced walking cadence",
            "Walking duration dropped 58% with asymmetrical gait profile. Inspect hooves and consult veterinarian if needed.",
            "Step rate -41% vs 14-day baseline; lying bouts +2.4x.", 79,
            "Clover Strip Paddock B", 44.9200, -123.1481, 95,
        ),
        (
            "a-7", "c-177", "HG-177", "Rosie", "health", "injury", "warning",
            "Possible injury indicator — abrupt mobility drop",
            "Brief impact spike followed by prolonged stationary standing in Sick Pen. Review visually and contact vet.",
            "Walking 0.8h vs 2.5h baseline; standing 6.2h.", 76,
            "Barn Holding & Sick Pen", 44.9174, -123.1464, 130,
        ),
        (
            "a-8", "c-126", "HG-126", "Peony", "health", "heat_stress", "warning",
            "Heat stress indicator — elevated THI (82)",
            "High-yielding cow showing elevated panting motion near shade trough during warm afternoon (Simulated weather THI 82).",
            "Panting index elevated + standing time 5.8h near water point.", 81,
            "East Trough & Shade Water Point", 44.9191, -123.1428, 155,
        ),
        (
            "a-9", "c-142", "HG-142", "Daisy", "security", "stray", "warning",
            "Stray animal separated from herd group",
            "Lactating cow is 480 m southwest of her group cluster in Clover Strip Paddock B.",
            "Inter-animal centroid distance 480 m for >75 min.", 90,
            "Southwest Fence Corner", 44.9151, -123.1506, 175,
        ),
        (
            "a-10", "c-161", "HG-161", "Willow", "security", "unexpected_stop", "warning",
            "Unexpected stop near Creek Ravine keep-out edge",
            "Collar has remained stationary for 3h 20m at the edge of the Creek Ravine buffer. Check for entrapment or calving.",
            "0 m displacement over 200 min near hazard boundary.", 85,
            "Creek Ravine Keep-Out Edge", 44.9164, -123.1411, 200,
        ),
        (
            "a-11", "c-154", "HG-154", "Juniper", "reproduction", "estrus", "info",
            "Possible estrus window — optimal AI in 8–16h",
            "Heifer showing sustained restlessness and 2.3x walking surge matching peak estrus pattern.",
            "Step rate 2.3x baseline + mounting bursts + rumination -16%.", 88,
            "Clover Strip Paddock B", 44.9209, -123.1471, 220,
        ),
        (
            "a-12", "c-189", "HG-189", "Fern", "collar", "low_battery", "warning",
            "Collar battery critically low (14%)",
            "Collar CLR-4812 solar panel shaded or fouled; battery below 15% threshold. Inspect strap and solar face.",
            "Battery 14%, solar draw 42 mW (below 120 mW daylight nominal).", 99,
            "Clover Strip Paddock B", 44.9211, -123.1494, 240,
        ),
        (
            "a-13", "c-195", "HG-195", "Chestnut", "collar", "offline", "warning",
            "Collar offline — no heartbeat for 4h 15m",
            "Collar CLR-4813 last checked in near Northeast Timberline at 19% battery. Check tree cover or collar hardware.",
            "Missed 8 scheduled LoRaWAN heartbeats.", 94,
            "Northeast Timberline (Last Known)", 44.9216, -123.1413, 255,
        ),
    ]
    for (
        aid, cid, tag, aname, cat, atype, sev, title, desc, sig, conf, loc, alat, alng, mins_ago,
    ) in alerts_data:
        created = _iso(now - timedelta(minutes=mins_ago))
        conn.execute(
            """
            INSERT INTO alerts (
                id, farm_id, cattle_id, ear_tag, animal_name, category, alert_type, severity,
                title, description, signal_detail, confidence_pct, location_text, lat, lng,
                status, is_simulated, created_at, version, updated_at
            ) VALUES (?, 'farm-1', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 1, ?, 1, ?)
            """,
            (aid, cid, tag, aname, cat, atype, sev, title, desc, sig, conf, loc, alat, alng, created, created),
        )

    # 7. Health & Breeding Records (including active medication withdrawal periods!)
    records_data = [
        (
            "hr-1", "c-109", "HG-109", "Buttercup", "treatment", "Subclinical Mastitis Antibiotic Course",
            "Right rear quarter warm on strip test. Started 3-day intramammary therapy; milk diverted to waste tank.",
            "Cephapirin Sodium (ToDAY)", "1 syringe q12h x 2", 4, 4,
            _date(now + timedelta(days=3)), _date(now + timedelta(days=3)),
            None, "", "", "", "Dr. Priya Nair, DVM", "vet", _iso(now - timedelta(days=1)),
        ),
        (
            "hr-2", "c-177", "HG-177", "Rosie", "treatment", "Anti-inflammatory for Hock Swelling",
            "Mild left hock swelling after pasture slip. Moved to Sick Pen with dry bedding; re-evaluate in 48h.",
            "Meloxicam Oral Suspension", "15 mg/100 kg PO", 5, 15,
            _date(now + timedelta(days=4)), _date(now + timedelta(days=14)),
            None, "", "", "", "Dr. Priya Nair, DVM", "vet", _iso(now - timedelta(days=1)),
        ),
        (
            "hr-3", "c-104", "HG-104", "Clover", "vaccination", "Annual 5-Way Viral + Lepto Booster",
            "Subcutaneous neck injection administered cleanly during morning chute run.",
            "Bovi-Shield Gold FP 5 L5", "2 mL SC", 0, 21,
            "", _date(now + timedelta(days=9)),
            None, "", "", "", "Dr. Priya Nair, DVM", "vet", _iso(now - timedelta(days=12)),
        ),
        (
            "hr-4", "c-133", "HG-133", "Hazel", "hoof_care", "Routine Functional Hoof Trim",
            "Trimmed rear claws; mild sole bruising noted on left lateral claw. Monitor gait over next 7 days.",
            "", "", 0, 0, "", "", None, "", "", "", "Mateo Silva", "worker", _iso(now - timedelta(days=4)),
        ),
        (
            "hr-5", "c-115", "HG-115", "Poppy", "milk_yield", "Morning + Evening Parlour Yield",
            "Steady peak lactation yield; low somatic cell count estimate.",
            "", "", 0, 0, "", "", 34.1, "", "", "", "Mateo Silva", "worker", _iso(now - timedelta(hours=6)),
        ),
        (
            "hr-6", "c-112", "HG-112", "Marigold", "pregnancy_check", "Ultrasound Pregnancy Confirmation",
            "Single viable calf confirmed; moved to Dry Cows group 60 days pre-calving.",
            "", "", 0, 0, "", "", None, "HO-9022 Cascade King", "Confirmed Pregnant", _date(now + timedelta(days=1)),
            "Dr. Priya Nair, DVM", "vet", _iso(now - timedelta(days=238)),
        ),
        (
            "hr-7", "c-205", "HG-205", "Maple", "breeding", "Artificial Insemination (Timed AI)",
            "Strong standing heat observed; bred with sexed Jersey semen.",
            "", "", 0, 0, "", "", None, "JE-4410 Golden Brook", "Bred — Awaiting Check", _date(now + timedelta(days=257)),
            "Claire Henderson", "owner", _iso(now - timedelta(days=26)),
        ),
        (
            "hr-8", "c-142", "HG-142", "Daisy", "deworming", "Autumn Broad-Spectrum Pour-On",
            "Applied along topline prior to dry-off transition.",
            "Eprinomectin Pour-On", "1 mL / 10 kg topical", 0, 0, "", "",
            None, "", "", "", "Claire Henderson", "owner", _iso(now - timedelta(days=18)),
        ),
        (
            "hr-9", "c-126", "HG-126", "Peony", "note", "Afternoon Shade & Water Check",
            "Confirmed East Trough float valve functioning; cow drinking normally after shade rest.",
            "", "", 0, 0, "", "", None, "", "", "", "Mateo Silva", "worker", _iso(now - timedelta(hours=3)),
        ),
    ]
    for r in records_data:
        conn.execute(
            """
            INSERT INTO health_records (
                id, farm_id, cattle_id, ear_tag, animal_name, record_type, title, details,
                medication, dosage, milk_withdrawal_days, meat_withdrawal_days,
                milk_withdrawal_until, meat_withdrawal_until, milk_yield_l, sire_id,
                preg_result, expected_due_date, recorded_by, recorded_role, recorded_at, version, updated_at
            ) VALUES (?, 'farm-1', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
            """,
            (*r, r[-1]),
        )

    # 8. Follow-up Tasks
    followups = [
        (
            "fu-1", "farm-1", "c-112", "HG-112", "Marigold", "a-4",
            "Check maternity corner for early labor signs", "Mateo Silva", _date(now), "high", "open",
            "Bring calving kit and warm water; call Dr. Nair if no progress after 2 hours of water bag.", "Claire Henderson",
        ),
        (
            "fu-2", "farm-1", "c-109", "HG-109", "Buttercup", "a-5",
            "Evening mastitis follow-up & temperature check", "Dr. Priya Nair, DVM", _date(now), "high", "open",
            "Verify milk withdrawal tag stays on leg band until clearance date.", "Claire Henderson",
        ),
        (
            "fu-3", "farm-1", "c-154", "HG-154", "Juniper", "a-11",
            "Schedule AI breeding during optimal estrus window", "Claire Henderson", _date(now + timedelta(days=1)), "normal", "open",
            "Use straw JE-4410 Golden Brook if standing heat confirmed at evening check.", "Claire Henderson",
        ),
    ]
    for fu in followups:
        conn.execute(
            """
            INSERT INTO followups (
                id, farm_id, cattle_id, ear_tag, animal_name, alert_id, title, assigned_to,
                due_date, priority, status, notes, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (*fu, now_iso, now_iso),
        )

    # 9. Audit Logs
    audits = [
        ("aud-1", "farm-1", "Claire Henderson", "owner", "Updated Paddock Schedule", "zone", "Clover Strip Paddock B", "Active Mon–Fri 06:00–18:30", _iso(now - timedelta(hours=5))),
        ("aud-2", "farm-1", "Dr. Priya Nair, DVM", "vet", "Recorded Clinical Treatment", "cattle", "HG-109 Buttercup", "Cephapirin Sodium — 4-day milk & meat withdrawal set", _iso(now - timedelta(days=1))),
        ("aud-3", "farm-1", "Mateo Silva", "worker", "Logged Hoof Care", "cattle", "HG-133 Hazel", "Functional hoof trim completed; mild left sole bruise noted", _iso(now - timedelta(days=4))),
        ("aud-4", "farm-1", "Claire Henderson", "owner", "Invited Team Member", "team", "Hannah Brooks", "Assigned role: Farm Worker", _iso(now - timedelta(days=6))),
    ]
    for a in audits:
        conn.execute(
            "INSERT INTO audit_logs (id, farm_id, user_name, user_role, action, target_type, target_label, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            a,
        )

    # 10. Seed Farm 2 cattle & alerts cleanly using starter helper
    seed_starter_farm_data(conn, "farm-2", "Cedar Creek Beef Ranch", 45.6768, -111.0429, 6, "Claire Henderson")
    ensure_demo_devices_seeded(conn)
    conn.commit()
