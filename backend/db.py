"""SQLite persistence layer for HerdGuard."""

from __future__ import annotations

import sqlite3
from pathlib import Path

from . import config

SCHEMA_SQL = """
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('owner', 'worker', 'vet')),
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    active_farm_id TEXT,
    onboarding_complete INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS password_resets (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS farms (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    location TEXT NOT NULL,
    center_lat REAL NOT NULL,
    center_lng REAL NOT NULL,
    herd_size INTEGER NOT NULL DEFAULT 0,
    units TEXT NOT NULL DEFAULT 'metric' CHECK(units IN ('metric', 'imperial')),
    notifications_json TEXT NOT NULL,
    integrations_json TEXT NOT NULL,
    weather_json TEXT NOT NULL,
    created_by TEXT,
    created_at TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS farm_members (
    id TEXT PRIMARY KEY,
    farm_id TEXT NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
    user_id TEXT,
    email TEXT NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('owner', 'worker', 'vet')),
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'invited', 'inactive')),
    invited_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cattle (
    id TEXT PRIMARY KEY,
    farm_id TEXT NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
    ear_tag TEXT NOT NULL,
    name TEXT NOT NULL,
    collar_id TEXT NOT NULL,
    breed TEXT NOT NULL,
    dob TEXT NOT NULL,
    age_months INTEGER NOT NULL,
    sex TEXT NOT NULL,
    sire TEXT NOT NULL,
    dam TEXT NOT NULL,
    group_name TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('healthy', 'attention', 'alert', 'offline')),
    weight_kg REAL NOT NULL,
    milk_yield_l REAL NOT NULL DEFAULT 0,
    lat REAL NOT NULL,
    lng REAL NOT NULL,
    heading REAL NOT NULL DEFAULT 0,
    speed_kmh REAL NOT NULL DEFAULT 0,
    zone_name TEXT NOT NULL,
    last_seen TEXT NOT NULL,
    photo_data TEXT DEFAULT '',
    activity_json TEXT NOT NULL,
    health_indicators_json TEXT NOT NULL,
    repro_json TEXT NOT NULL,
    trail_json TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS collars (
    id TEXT PRIMARY KEY,
    farm_id TEXT NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
    cattle_id TEXT NOT NULL REFERENCES cattle(id) ON DELETE CASCADE,
    ear_tag TEXT NOT NULL,
    animal_name TEXT NOT NULL,
    online INTEGER NOT NULL DEFAULT 1,
    battery_pct INTEGER NOT NULL,
    solar_status TEXT NOT NULL,
    solar_mw INTEGER NOT NULL DEFAULT 0,
    signal_rssi INTEGER NOT NULL,
    signal_quality TEXT NOT NULL,
    network_type TEXT NOT NULL DEFAULT 'LoRaWAN (Simulated)',
    firmware_version TEXT NOT NULL,
    latest_firmware TEXT NOT NULL,
    firmware_status TEXT NOT NULL,
    last_heartbeat TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alerts (
    id TEXT PRIMARY KEY,
    farm_id TEXT NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
    cattle_id TEXT,
    ear_tag TEXT,
    animal_name TEXT,
    category TEXT NOT NULL CHECK(category IN ('fence', 'security', 'health', 'reproduction', 'collar')),
    alert_type TEXT NOT NULL,
    severity TEXT NOT NULL CHECK(severity IN ('critical', 'warning', 'info')),
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    signal_detail TEXT NOT NULL DEFAULT '',
    confidence_pct INTEGER DEFAULT 0,
    location_text TEXT NOT NULL DEFAULT '',
    lat REAL,
    lng REAL,
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'acknowledged', 'resolved')),
    assigned_to TEXT DEFAULT '',
    assigned_note TEXT DEFAULT '',
    acknowledged_by TEXT DEFAULT '',
    acknowledged_at TEXT DEFAULT '',
    is_simulated INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS zones (
    id TEXT PRIMARY KEY,
    farm_id TEXT NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    zone_type TEXT NOT NULL CHECK(zone_type IN ('geofence', 'keep_out', 'water_point', 'scheduled_paddock')),
    polygon_json TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    schedule_json TEXT NOT NULL,
    alert_settings_json TEXT NOT NULL,
    color TEXT NOT NULL,
    area_ha REAL NOT NULL DEFAULT 0,
    created_by TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS health_records (
    id TEXT PRIMARY KEY,
    farm_id TEXT NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
    cattle_id TEXT NOT NULL REFERENCES cattle(id) ON DELETE CASCADE,
    ear_tag TEXT NOT NULL,
    animal_name TEXT NOT NULL,
    record_type TEXT NOT NULL CHECK(record_type IN (
        'vaccination', 'deworming', 'hoof_care', 'treatment',
        'milk_yield', 'breeding', 'pregnancy_check', 'calving', 'note'
    )),
    title TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    medication TEXT NOT NULL DEFAULT '',
    dosage TEXT NOT NULL DEFAULT '',
    milk_withdrawal_days INTEGER NOT NULL DEFAULT 0,
    meat_withdrawal_days INTEGER NOT NULL DEFAULT 0,
    milk_withdrawal_until TEXT NOT NULL DEFAULT '',
    meat_withdrawal_until TEXT NOT NULL DEFAULT '',
    milk_yield_l REAL DEFAULT NULL,
    sire_id TEXT NOT NULL DEFAULT '',
    preg_result TEXT NOT NULL DEFAULT '',
    expected_due_date TEXT NOT NULL DEFAULT '',
    recorded_by TEXT NOT NULL,
    recorded_role TEXT NOT NULL,
    recorded_at TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS followups (
    id TEXT PRIMARY KEY,
    farm_id TEXT NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
    cattle_id TEXT,
    ear_tag TEXT DEFAULT '',
    animal_name TEXT DEFAULT '',
    alert_id TEXT DEFAULT '',
    title TEXT NOT NULL,
    assigned_to TEXT NOT NULL,
    due_date TEXT NOT NULL,
    priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('high', 'normal', 'low')),
    status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'completed')),
    notes TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    farm_id TEXT NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
    user_name TEXT NOT NULL,
    user_role TEXT NOT NULL,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_label TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cattle_farm ON cattle(farm_id);
CREATE INDEX IF NOT EXISTS idx_alerts_farm ON alerts(farm_id, status);
CREATE INDEX IF NOT EXISTS idx_zones_farm ON zones(farm_id);
CREATE INDEX IF NOT EXISTS idx_records_cattle ON health_records(cattle_id);
CREATE INDEX IF NOT EXISTS idx_records_farm ON health_records(farm_id);
CREATE INDEX IF NOT EXISTS idx_collars_farm ON collars(farm_id);
CREATE INDEX IF NOT EXISTS idx_audit_farm ON audit_logs(farm_id);
"""


def get_connection(db_path: Path | None = None) -> sqlite3.Connection:
    target = db_path or config.DB_PATH
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(target), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_db(db_path: Path | None = None) -> sqlite3.Connection:
    conn = get_connection(db_path)
    conn.executescript(SCHEMA_SQL)
    conn.commit()
    return conn
