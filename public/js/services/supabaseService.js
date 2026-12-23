/** Supabase Cloud Auth & PostgREST adapter for HerdGuard.
 *
 * Uses ONLY the public Project URL and modern publishable key (never service_role).
 * All row-level isolation and RBAC checks are enforced directly by PostgreSQL RLS
 * in Supabase project fqnggonsrnyjofxsspbo.
 */

let SUPABASE_URL =
  (typeof window !== "undefined" && window.__HERDGUARD_SUPABASE__ && window.__HERDGUARD_SUPABASE__.url) ||
  "https://fqnggonsrnyjofxsspbo.supabase.co";

let SUPABASE_PUBLISHABLE_KEY =
  (typeof window !== "undefined" && window.__HERDGUARD_SUPABASE__ && window.__HERDGUARD_SUPABASE__.publishableKey) ||
  "sb_publishable_c9xYz2r_D31I2TN-e9KlQQ_jhACKEW6";

export function configureSupabase({ url, publishableKey } = {}) {
  if (url) SUPABASE_URL = url.replace(/\/+$/, "");
  if (publishableKey) SUPABASE_PUBLISHABLE_KEY = publishableKey;
}

const SESSION_KEY = "hg_supabase_session_v1";

const ROLE_PERMISSIONS = {
  owner: {
    view_all: true, acknowledge_alerts: true, assign_followups: true,
    manage_zones: true, delete_zones: true, add_daily_records: true,
    add_clinical_records: true, edit_records: true, delete_records: true,
    edit_animal_profile: true, manage_reproduction: true, manage_firmware: true,
    manage_devices: true, manage_team: true, manage_farm_settings: true, export_reports: true,
  },
  vet: {
    view_all: true, acknowledge_alerts: true, assign_followups: true,
    manage_zones: false, delete_zones: false, add_daily_records: true,
    add_clinical_records: true, edit_records: true, delete_records: false,
    edit_animal_profile: true, manage_reproduction: true, manage_firmware: false,
    manage_devices: true, manage_team: false, manage_farm_settings: false, export_reports: true,
  },
  worker: {
    view_all: true, acknowledge_alerts: true, assign_followups: true,
    manage_zones: false, delete_zones: false, add_daily_records: true,
    add_clinical_records: false, edit_records: false, delete_records: false,
    edit_animal_profile: false, manage_reproduction: false, manage_firmware: false,
    manage_devices: false, manage_team: false, manage_farm_settings: false, export_reports: true,
  },
};

export function getSupabaseSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setSupabaseSession(session) {
  try {
    if (!session) localStorage.removeItem(SESSION_KEY);
    else localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {}
}

export function hasActiveSupabaseSession() {
  const s = getSupabaseSession();
  return Boolean(s && s.access_token && s.user && s.user.id);
}

function throwSb(status, message, extra = {}) {
  const err = new Error(message);
  err.status = status;
  err.data = { error: message, ...extra };
  err.isOffline = false;
  throw err;
}

async function sbAuthFetch(path, { method = "GET", body = null, token = null } = {}) {
  const headers = {
    apikey: SUPABASE_PUBLISHABLE_KEY,
    Accept: "application/json",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== null) headers["Content-Type"] = "application/json";
  const res = await fetch(`${SUPABASE_URL}/auth/v1${path}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throwSb(res.status, data.error_description || data.msg || data.message || `Supabase Auth error (${res.status})`, data);
  }
  return data;
}

async function sbRest(tableAndQuery, { method = "GET", body = null, prefer = null } = {}) {
  const sess = getSupabaseSession();
  if (!sess || !sess.access_token) throwSb(401, "Sign in required.");
  const headers = {
    apikey: SUPABASE_PUBLISHABLE_KEY,
    Authorization: `Bearer ${sess.access_token}`,
    Accept: "application/json",
  };
  if (body !== null) headers["Content-Type"] = "application/json";
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${tableAndQuery}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throwSb(res.status, (data && (data.message || data.details || data.hint)) || `Database request failed (${res.status})`, data || {});
  }
  return data;
}

function mapFarm(r) {
  return {
    id: r.id, name: r.name, location: r.location, centerLat: r.center_lat, centerLng: r.center_lng,
    herdSize: r.herd_size, units: r.units, notifications: r.notifications || {},
    integrations: r.integrations || [], weather: r.weather || {},
    createdBy: r.created_by, createdAt: r.created_at, version: r.version,
  };
}

function mapCow(r) {
  return {
    id: r.id, farmId: r.farm_id, earTag: r.ear_tag, name: r.name, collarId: r.collar_id,
    breed: r.breed, dob: r.dob, ageMonths: r.age_months, sex: r.sex, sire: r.sire, dam: r.dam,
    groupName: r.group_name, status: r.status, weightKg: r.weight_kg, milkYieldL: r.milk_yield_l,
    lat: r.lat, lng: r.lng, heading: r.heading, speedKmh: r.speed_kmh, zoneName: r.zone_name,
    lastSeen: r.last_seen, photoData: r.photo_data || "", activity: r.activity || {},
    healthIndicators: r.health_indicators || [], repro: r.repro || {}, trails: r.trails || {},
    notes: r.notes || "", version: r.version, updatedAt: r.updated_at,
  };
}

function mapCollar(r) {
  return {
    id: r.id, farmId: r.farm_id, cattleId: r.cattle_id, earTag: r.ear_tag || "", animalName: r.animal_name || "",
    online: r.online, batteryPct: r.battery_pct, solarStatus: r.solar_status, solarMw: r.solar_mw,
    signalRssi: r.signal_rssi, signalQuality: r.signal_quality, networkType: r.network_type,
    firmwareVersion: r.firmware_version, latestFirmware: r.latest_firmware,
    firmwareStatus: r.firmware_status, lastHeartbeat: r.last_heartbeat,
    deviceType: r.device_type || "GPS Collar", model: r.model || "HG-Solar Pro v3",
    provider: r.provider || "LoRaWAN Gateway (Demo)", connectionMethod: r.connection_method || "provider_lora",
    connectionStatus: r.connection_status || (!r.online ? "offline" : !r.cattle_id ? "unassigned" : r.battery_pct <= 20 ? "low_battery" : "connected"),
    reportingIntervalMin: r.reporting_interval_min || 15,
    lastLocationAt: r.last_location_at || r.last_heartbeat,
    lastSyncAt: r.last_sync_at || r.last_heartbeat,
    sensorStatus: r.sensor_status || {},
    connectionHistory: Array.isArray(r.connection_history) ? r.connection_history : [],
    isSimulated: r.is_simulated !== false,
    version: r.version, updatedAt: r.updated_at,
  };
}

function mapAssignment(r) {
  return {
    id: r.id, farmId: r.farm_id, collarId: r.collar_id, action: r.action,
    fromCattleId: r.from_cattle_id, fromLabel: r.from_label || "Unassigned",
    toCattleId: r.to_cattle_id, toLabel: r.to_label || "Unassigned",
    changedBy: r.changed_by, changedRole: r.changed_role, notes: r.notes || "",
    createdAt: r.created_at,
  };
}

function mapAlert(r) {
  return {
    id: r.id, farmId: r.farm_id, cattleId: r.cattle_id, earTag: r.ear_tag, animalName: r.animal_name,
    category: r.category, alertType: r.alert_type, severity: r.severity, title: r.title,
    description: r.description, signalDetail: r.signal_detail, confidencePct: r.confidence_pct,
    locationText: r.location_text, lat: r.lat, lng: r.lng, status: r.status, assignedTo: r.assigned_to,
    assignedNote: r.assigned_note, acknowledgedBy: r.acknowledged_by, acknowledgedAt: r.acknowledged_at,
    isSimulated: r.is_simulated, createdAt: r.created_at, version: r.version, updatedAt: r.updated_at,
  };
}

function mapZone(r) {
  return {
    id: r.id, farmId: r.farm_id, name: r.name, zoneType: r.zone_type, polygon: r.polygon || [],
    active: r.active, schedule: r.schedule || {}, alertSettings: r.alert_settings || {},
    color: r.color, areaHa: r.area_ha, createdBy: r.created_by, version: r.version, updatedAt: r.updated_at,
  };
}

function mapRecord(r) {
  return {
    id: r.id, farmId: r.farm_id, cattleId: r.cattle_id, earTag: r.ear_tag, animalName: r.animal_name,
    recordType: r.record_type, title: r.title, details: r.details, medication: r.medication,
    dosage: r.dosage, milkWithdrawalDays: r.milk_withdrawal_days, meatWithdrawalDays: r.meat_withdrawal_days,
    milkWithdrawalUntil: r.milk_withdrawal_until || "", meatWithdrawalUntil: r.meat_withdrawal_until || "",
    milkYieldL: r.milk_yield_l, sireId: r.sire_id, pregResult: r.preg_result,
    expectedDueDate: r.expected_due_date || "", recordedBy: r.recorded_by, recordedRole: r.recorded_role,
    recordedAt: r.recorded_at, version: r.version, updatedAt: r.updated_at,
  };
}

function mapFollowup(r) {
  return {
    id: r.id, farmId: r.farm_id, cattleId: r.cattle_id, earTag: r.ear_tag, animalName: r.animal_name,
    alertId: r.alert_id || "", title: r.title, assignedTo: r.assigned_to, dueDate: r.due_date,
    priority: r.priority, status: r.status, notes: r.notes, createdBy: r.created_by,
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

function mapMember(r) {
  return {
    id: r.id, farmId: r.farm_id, userId: r.user_id, email: r.email, name: r.name,
    role: r.role, status: r.status, invitedAt: r.invited_at,
  };
}

function mapAudit(r) {
  return {
    id: r.id, farmId: r.farm_id, userName: r.user_name, userRole: r.user_role,
    action: r.action, targetType: r.target_type, targetLabel: r.target_label,
    details: r.details, createdAt: r.created_at,
  };
}

function serializeProfile(p) {
  const role = p.role || "owner";
  return {
    id: p.id, email: p.email, name: p.name, role,
    activeFarmId: p.active_farm_id || null,
    onboardingComplete: Boolean(p.onboarding_complete),
    createdAt: p.created_at,
    permissions: { ...(ROLE_PERMISSIONS[role] || ROLE_PERMISSIONS.worker) },
  };
}

async function ensureProfile(authUser, fallbackName = "", fallbackRole = "owner") {
  const rows = await sbRest(`profiles?id=eq.${encodeURIComponent(authUser.id)}&select=*`);
  if (rows && rows.length > 0) return serializeProfile(rows[0]);
  const inserted = await sbRest("profiles", {
    method: "POST",
    prefer: "return=representation",
    body: {
      id: authUser.id,
      email: authUser.email,
      name: fallbackName || authUser.email.split("@")[0],
      role: ["owner", "worker", "vet"].includes(fallbackRole) ? fallbackRole : "owner",
      onboarding_complete: false,
    },
  });
  return serializeProfile(inserted[0]);
}

function idStr(prefix) {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

function daysFromNow(days) {
  return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
}

export async function handleSupabaseRequest(rawPath, { method = "GET", body = null } = {}) {
  const [pathname, qs] = rawPath.split("?");
  const path = pathname.replace(/\/+$/, "");
  const params = new URLSearchParams(qs || "");
  const payload = body || {};

  if (method === "POST" && path === "/api/auth/register") {
    const res = await sbAuthFetch("/signup", {
      method: "POST",
      body: { email: payload.email, password: payload.password },
    });
    if (!res.access_token) {
      throwSb(400, "Account created in Supabase! Please check your email to confirm your account before signing in.");
    }
    setSupabaseSession(res);
    const user = await ensureProfile(res.user, payload.name, payload.role);
    return { user, message: "Supabase account created. Let's set up your farm." };
  }

  if (method === "POST" && path === "/api/auth/login") {
    const res = await sbAuthFetch("/token?grant_type=password", {
      method: "POST",
      body: { email: payload.email, password: payload.password },
    });
    setSupabaseSession(res);
    const user = await ensureProfile(res.user);
    return { user, message: `Welcome back, ${user.name}.` };
  }

  if (method === "POST" && path === "/api/auth/forgot-password") {
    await sbAuthFetch("/recover", { method: "POST", body: { email: payload.email } });
    return { ok: true, message: "Password recovery email sent via Supabase Auth." };
  }

  if (method === "POST" && path === "/api/auth/logout") {
    const sess = getSupabaseSession();
    if (sess && sess.access_token) {
      await sbAuthFetch("/logout", { method: "POST", token: sess.access_token }).catch(() => {});
    }
    setSupabaseSession(null);
    return { ok: true };
  }

  if (method === "GET" && path === "/api/auth/me") {
    const sess = getSupabaseSession();
    if (!sess || !sess.access_token) {
      return { user: null, demoMode: true, supabaseConnected: true, demoAccounts: [] };
    }
    try {
      const authUser = await sbAuthFetch("/user", { token: sess.access_token });
      const user = await ensureProfile(authUser);
      return { user, demoMode: true, supabaseConnected: true, demoAccounts: [] };
    } catch {
      setSupabaseSession(null);
      return { user: null, demoMode: true, supabaseConnected: true, demoAccounts: [] };
    }
  }

  // Authenticated Supabase Data API routes
  const sess = getSupabaseSession();
  if (!sess || !sess.user) throwSb(401, "Sign in required.");
  const profile = await ensureProfile(sess.user);

  if (method === "GET" && path === "/api/bootstrap") {
    const [farmsRaw, memberships] = await Promise.all([
      sbRest("farms?select=*&order=created_at.asc"),
      sbRest(`farm_members?user_id=eq.${encodeURIComponent(profile.id)}&select=farm_id`),
    ]);
    const memberIds = new Set((memberships || []).map((m) => m.farm_id));
    const myFarms = (farmsRaw || []).filter((f) => f.created_by === profile.id || memberIds.has(f.id)).map(mapFarm);
    const reqFid = params.get("farmId") || profile.activeFarmId;
    const activeFarm = myFarms.find((f) => f.id === reqFid) || myFarms[0] || null;
    if (!activeFarm) {
      return { user: profile, farms: [], activeFarm: null, cattle: [], collars: [], collarAssignments: [], alerts: [], zones: [], records: [], followups: [], team: [], auditLogs: [], serverTime: new Date().toISOString(), demoMode: true, supabaseConnected: true };
    }
    const fid = encodeURIComponent(activeFarm.id);
    const [cattle, collars, assignments, alerts, zones, records, followups, team, audits] = await Promise.all([
      sbRest(`cattle?farm_id=eq.${fid}&order=ear_tag.asc`),
      sbRest(`collars?farm_id=eq.${fid}&order=id.asc`),
      sbRest(`collar_assignments?farm_id=eq.${fid}&order=created_at.desc&limit=100`).catch(() => []),
      sbRest(`alerts?farm_id=eq.${fid}&order=created_at.desc`),
      sbRest(`zones?farm_id=eq.${fid}&order=name.asc`),
      sbRest(`health_records?farm_id=eq.${fid}&order=recorded_at.desc`),
      sbRest(`followups?farm_id=eq.${fid}&order=due_date.asc`),
      sbRest(`farm_members?farm_id=eq.${fid}&order=invited_at.asc`),
      sbRest(`audit_logs?farm_id=eq.${fid}&order=created_at.desc&limit=80`),
    ]);
    return {
      user: { ...profile, activeFarmId: activeFarm.id },
      farms: myFarms,
      activeFarm,
      cattle: (cattle || []).map(mapCow),
      collars: (collars || []).map(mapCollar),
      collarAssignments: (assignments || []).map(mapAssignment),
      alerts: (alerts || []).map(mapAlert),
      zones: (zones || []).map(mapZone),
      records: (records || []).map(mapRecord),
      followups: (followups || []).map(mapFollowup),
      team: (team || []).map(mapMember),
      auditLogs: (audits || []).map(mapAudit),
      serverTime: new Date().toISOString(),
      demoMode: true,
      supabaseConnected: true,
    };
  }

  if (method === "POST" && path === "/api/farms") {
    if (payload.joinDemoFarm) {
      await sbRest("farm_members", {
        method: "POST",
        body: { id: idStr("fm"), farm_id: "farm-1", user_id: profile.id, email: profile.email, name: profile.name, role: profile.role, status: "active" },
      });
      await sbRest(`profiles?id=eq.${encodeURIComponent(profile.id)}`, {
        method: "PATCH",
        body: { active_farm_id: "farm-1", onboarding_complete: true },
      });
      return { farmId: "farm-1", message: "Connected to Meadowbrook Ridge demo farm in Supabase." };
    }
    const fid = idStr("farm");
    const created = await sbRest("farms", {
      method: "POST",
      prefer: "return=representation",
      body: {
        id: fid, name: payload.name, location: payload.location,
        center_lat: Number(payload.centerLat || 44.9182), center_lng: Number(payload.centerLng || -123.1452),
        herd_size: Number(payload.herdSize || 12), units: payload.units || "metric",
        is_demo: false, created_by: profile.id,
      },
    });
    await sbRest("farm_members", {
      method: "POST",
      body: { id: idStr("fm"), farm_id: fid, user_id: profile.id, email: profile.email, name: profile.name, role: "owner", status: "active" },
    });
    await sbRest(`profiles?id=eq.${encodeURIComponent(profile.id)}`, {
      method: "PATCH",
      body: { active_farm_id: fid, onboarding_complete: true },
    });
    return { farm: mapFarm(created[0]), message: `${payload.name} saved to Supabase PostgreSQL.` };
  }

  if (method === "POST" && /^\/api\/farms\/[^/]+\/select$/.test(path)) {
    const fid = path.split("/")[3];
    await sbRest(`profiles?id=eq.${encodeURIComponent(profile.id)}`, {
      method: "PATCH",
      body: { active_farm_id: fid, onboarding_complete: true },
    });
    return { activeFarmId: fid };
  }

  if (method === "PATCH" && /^\/api\/alerts\/[^/]+$/.test(path)) {
    const aid = path.split("/")[3];
    const upd = { status: payload.status || "acknowledged", updated_at: new Date().toISOString() };
    if (upd.status !== "active") {
      upd.acknowledged_by = profile.name;
      upd.acknowledged_at = new Date().toISOString();
    }
    const rows = await sbRest(`alerts?id=eq.${encodeURIComponent(aid)}`, { method: "PATCH", prefer: "return=representation", body: upd });
    return { alert: mapAlert(rows[0]) };
  }

  if (method === "PATCH" && /^\/api\/cattle\/[^/]+$/.test(path)) {
    const cid = path.split("/")[3];
    const upd = { updated_at: new Date().toISOString() };
    if (payload.groupName !== undefined) upd.group_name = payload.groupName;
    if (payload.weightKg !== undefined) upd.weight_kg = Number(payload.weightKg);
    if (payload.notes !== undefined) upd.notes = payload.notes;
    if (payload.photoData !== undefined) upd.photo_data = payload.photoData;
    const rows = await sbRest(`cattle?id=eq.${encodeURIComponent(cid)}`, { method: "PATCH", prefer: "return=representation", body: upd });
    return { animal: mapCow(rows[0]) };
  }

  if (method === "POST" && path === "/api/records") {
    const cows = await sbRest(`cattle?id=eq.${encodeURIComponent(payload.cattleId)}&select=id,farm_id,ear_tag,name`);
    if (!cows || !cows.length) throwSb(404, "Animal not found.");
    const cow = cows[0];
    const milkWd = Number(payload.milkWithdrawalDays || 0);
    const meatWd = Number(payload.meatWithdrawalDays || 0);
    const rows = await sbRest("health_records", {
      method: "POST",
      prefer: "return=representation",
      body: {
        id: idStr("hr"), farm_id: cow.farm_id, cattle_id: cow.id, ear_tag: cow.ear_tag, animal_name: cow.name,
        record_type: payload.recordType, title: payload.title, details: payload.details || "",
        medication: payload.medication || "", dosage: payload.dosage || "",
        milk_withdrawal_days: milkWd, meat_withdrawal_days: meatWd,
        milk_withdrawal_until: milkWd > 0 ? daysFromNow(milkWd) : null,
        meat_withdrawal_until: meatWd > 0 ? daysFromNow(meatWd) : null,
        milk_yield_l: payload.milkYieldL ? Number(payload.milkYieldL) : null,
        sire_id: payload.sireId || "", preg_result: payload.pregResult || "",
        expected_due_date: payload.expectedDueDate || null,
        recorded_by: profile.name, recorded_role: profile.role,
      },
    });
    return { record: mapRecord(rows[0]) };
  }

  if (method === "POST" && path === "/api/followups") {
    const rows = await sbRest("followups", {
      method: "POST",
      prefer: "return=representation",
      body: {
        id: idStr("fu"), farm_id: payload.farmId || profile.activeFarmId,
        cattle_id: payload.cattleId || null, alert_id: payload.alertId || null,
        title: payload.title, assigned_to: payload.assignedTo,
        due_date: payload.dueDate || daysFromNow(0), priority: payload.priority || "normal",
        notes: payload.notes || "", created_by: profile.name,
      },
    });
    return { followup: mapFollowup(rows[0]) };
  }

  if (method === "POST" && path === "/api/zones") {
    const colors = { geofence: "#24553B", keep_out: "#B42318", water_point: "#1D5A6E", scheduled_paddock: "#B87D28" };
    const rows = await sbRest("zones", {
      method: "POST",
      prefer: "return=representation",
      body: {
        id: idStr("z"), farm_id: payload.farmId || profile.activeFarmId, name: payload.name,
        zone_type: payload.zoneType || "geofence", polygon: payload.polygon || [],
        active: payload.active !== false, schedule: payload.schedule || {},
        alert_settings: payload.alertSettings || {}, color: colors[payload.zoneType] || "#24553B",
        created_by: profile.name,
      },
    });
    return { zone: mapZone(rows[0]) };
  }

  if (method === "PATCH" && /^\/api\/zones\/[^/]+$/.test(path)) {
    const zid = path.split("/")[3];
    const upd = { updated_at: new Date().toISOString() };
    if (payload.name !== undefined) upd.name = payload.name;
    if (payload.zoneType !== undefined) upd.zone_type = payload.zoneType;
    if (payload.active !== undefined) upd.active = payload.active;
    if (payload.schedule !== undefined) upd.schedule = payload.schedule;
    if (payload.alertSettings !== undefined) upd.alert_settings = payload.alertSettings;
    const rows = await sbRest(`zones?id=eq.${encodeURIComponent(zid)}`, { method: "PATCH", prefer: "return=representation", body: upd });
    return { zone: mapZone(rows[0]) };
  }

  if (method === "DELETE" && /^\/api\/zones\/[^/]+$/.test(path)) {
    const zid = path.split("/")[3];
    await sbRest(`zones?id=eq.${encodeURIComponent(zid)}`, { method: "DELETE" });
    return { deleted: zid };
  }

  if (method === "POST" && path === "/api/devices/connect") {
    if (!profile.permissions.manage_devices) throwSb(403, "Only Owners and Veterinarians can connect collar devices.");
    const fid = payload.farmId || profile.activeFarmId;
    const deviceId = String(payload.deviceId || "").trim().toUpperCase();
    if (deviceId.length < 4 || !/^[A-Z0-9_-]+$/.test(deviceId)) {
      throwSb(400, "Enter a valid Device / Collar ID (at least 4 letters, numbers, or hyphens).");
    }
    const deviceType = String(payload.deviceType || "GPS Collar").trim();
    const model = String(payload.model || (deviceType.includes("Ear") ? "HG-BioTag Temp + Rumin" : deviceType.includes("Bolus") ? "HG-RumenBolus v2" : "HG-Solar Pro v3")).trim();
    const connMethod = String(payload.connectionMethod || "device_id").trim();
    const providerMap = {
      bluetooth: ["Bluetooth LE Local (Demo)", "Bluetooth LE (Simulated)"],
      qr_code: ["QR / LoRaWAN Gateway (Demo)", "LoRaWAN (Simulated)"],
      device_id: ["Manual DevEUI / LoRaWAN (Demo)", "LoRaWAN (Simulated)"],
      provider_lora: ["LoRaWAN — TTN / ChirpStack (Demo)", "LoRaWAN (Simulated)"],
      provider_nbiot: ["Cellular NB-IoT / LTE-M (Demo)", "NB-IoT (Simulated)"],
      provider_satellite: ["Satellite Collar Gateway (Demo)", "Satellite (Simulated)"],
    };
    const [provider, netType] = providerMap[connMethod] || ["LoRaWAN Gateway (Demo)", "LoRaWAN (Simulated)"];
    let intervalMin = Number(payload.reportingIntervalMin || 15);
    if (![5, 10, 15, 30, 60].includes(intervalMin)) intervalMin = 15;

    const cattleId = payload.cattleId || null;
    let earTag = "";
    let animalName = "";
    if (cattleId) {
      const cows = await sbRest(`cattle?id=eq.${encodeURIComponent(cattleId)}&select=id,ear_tag,name`);
      if (!cows || !cows.length) throwSb(404, "Selected animal not found on this farm.");
      earTag = cows[0].ear_tag;
      animalName = cows[0].name;
    }

    const nowIso = new Date().toISOString();
    const connStatus = cattleId ? "connected" : "unassigned";
    const sensors = {
      gps: deviceType.includes("Ear") ? "Zone Gateway Triangulated" : "Simulated 3D Fix",
      accelerometer: "Active (Simulated)",
      tamper: deviceType.includes("Ear") || deviceType.includes("Bolus") ? "N/A" : "Closed / Intact",
      solar: deviceType.includes("Ear") || deviceType.includes("Bolus") ? "Internal Cell (3-yr)" : "Charging (Demo)",
    };
    const evt = { ts: nowIso, event: `Connected via ${connMethod.replace(/_/g, " ")} (Demo simulated pairing — no live hardware verified)`, level: "ok" };
    const existing = await sbRest(`collars?id=eq.${encodeURIComponent(deviceId)}&select=*`).catch(() => []);
    const rowBody = {
      id: deviceId, farm_id: fid, cattle_id: cattleId, ear_tag: earTag, animal_name: animalName,
      online: true, battery_pct: 94, solar_status: sensors.solar, solar_mw: sensors.solar.includes("Cell") ? 0 : 270,
      signal_rssi: -78, signal_quality: "Strong", network_type: netType,
      firmware_version: "v3.4.2", latest_firmware: "v3.4.2", firmware_status: "up_to_date",
      last_heartbeat: nowIso, device_type: deviceType, model, provider, connection_method: connMethod,
      connection_status: connStatus, reporting_interval_min: intervalMin,
      last_location_at: nowIso, last_sync_at: nowIso, sensor_status: sensors,
      connection_history: [evt, ...((existing && existing[0] && existing[0].connection_history) || []).slice(0, 14)],
      is_simulated: true, updated_at: nowIso,
    };
    const saved = existing && existing.length
      ? await sbRest(`collars?id=eq.${encodeURIComponent(deviceId)}`, { method: "PATCH", prefer: "return=representation", body: rowBody })
      : await sbRest("collars", { method: "POST", prefer: "return=representation", body: rowBody });

    if (cattleId && deviceType === "GPS Collar") {
      await sbRest(`cattle?id=eq.${encodeURIComponent(cattleId)}`, { method: "PATCH", body: { collar_id: deviceId, updated_at: nowIso } });
    }
    const toLabel = cattleId ? `${earTag} ${animalName}`.trim() : "Unassigned";
    const asgRows = await sbRest("collar_assignments", {
      method: "POST",
      prefer: "return=representation",
      body: {
        id: idStr("ca"), farm_id: fid, collar_id: deviceId, action: cattleId ? "assigned" : "paired",
        from_cattle_id: null, from_label: "New / Available", to_cattle_id: cattleId, to_label: toLabel,
        changed_by: profile.name, changed_role: profile.role,
        notes: String(payload.notes || `Paired via ${connMethod.replace(/_/g, " ")} (Demo simulated).`),
      },
    });
    return { device: mapCollar(saved[0]), assignment: mapAssignment(asgRows[0]) };
  }

  if (method === "POST" && /^\/api\/devices\/[^/]+\/assign$/.test(path)) {
    if (!profile.permissions.manage_devices) throwSb(403, "Only Owners and Veterinarians can assign, move, or unassign collars.");
    const deviceId = path.split("/")[3];
    const devs = await sbRest(`collars?id=eq.${encodeURIComponent(deviceId)}&select=*`);
    if (!devs || !devs.length) throwSb(404, "Device not found.");
    const dev = devs[0];
    const fid = dev.farm_id;
    const targetCattleId = payload.cattleId || null;
    const notes = String(payload.notes || "").trim();
    const nowIso = new Date().toISOString();
    const oldCid = dev.cattle_id || null;
    const oldLabel = oldCid ? `${dev.ear_tag || ""} ${dev.animal_name || ""}`.trim() : "Unassigned";
    let newEar = "";
    let newName = "";
    let newLabel = "Unassigned";

    if (targetCattleId) {
      const cows = await sbRest(`cattle?id=eq.${encodeURIComponent(targetCattleId)}&select=id,ear_tag,name`);
      if (!cows || !cows.length) throwSb(404, "Target animal not found.");
      newEar = cows[0].ear_tag;
      newName = cows[0].name;
      newLabel = `${newEar} ${newName}`;
      if ((dev.device_type || "GPS Collar") === "GPS Collar") {
        const prevs = await sbRest(`collars?farm_id=eq.${encodeURIComponent(fid)}&cattle_id=eq.${encodeURIComponent(targetCattleId)}&id=neq.${encodeURIComponent(deviceId)}&device_type=eq.GPS%20Collar`);
        for (const pc of prevs || []) {
          const pcHist = [{ ts: nowIso, event: `Unassigned from ${newLabel} (replaced by ${deviceId})`, level: "info" }, ...(pc.connection_history || []).slice(0, 14)];
          await sbRest(`collars?id=eq.${encodeURIComponent(pc.id)}`, {
            method: "PATCH",
            body: { cattle_id: null, ear_tag: "", animal_name: "", connection_status: "unassigned", connection_history: pcHist, updated_at: nowIso },
          });
          await sbRest("collar_assignments", {
            method: "POST",
            body: {
              id: idStr("ca"), farm_id: fid, collar_id: pc.id, action: "unassigned",
              from_cattle_id: targetCattleId, from_label: newLabel, to_cattle_id: null, to_label: "Unassigned",
              changed_by: profile.name, changed_role: profile.role, notes: `Replaced by collar ${deviceId}.`,
            },
          });
        }
      }
    }

    if (oldCid && oldCid !== targetCattleId && (dev.device_type || "GPS Collar") === "GPS Collar") {
      await sbRest(`cattle?id=eq.${encodeURIComponent(oldCid)}`, { method: "PATCH", body: { collar_id: "UNASSIGNED", updated_at: nowIso } });
    }
    if (targetCattleId && (dev.device_type || "GPS Collar") === "GPS Collar") {
      await sbRest(`cattle?id=eq.${encodeURIComponent(targetCattleId)}`, { method: "PATCH", body: { collar_id: deviceId, updated_at: nowIso } });
    }

    const action = targetCattleId && oldCid ? "moved" : targetCattleId ? "assigned" : "unassigned";
    const online = dev.connection_status === "available" ? true : dev.online;
    const newStatus = !online ? "offline" : !targetCattleId ? "unassigned" : dev.battery_pct <= 20 ? "low_battery" : "connected";
    const newHist = [{ ts: nowIso, event: `Collar ${action}: ${oldLabel} -> ${newLabel}`, level: "info" }, ...(dev.connection_history || []).slice(0, 14)];
    const updDev = await sbRest(`collars?id=eq.${encodeURIComponent(deviceId)}`, {
      method: "PATCH",
      prefer: "return=representation",
      body: { cattle_id: targetCattleId, ear_tag: newEar, animal_name: newName, online, connection_status: newStatus, last_sync_at: nowIso, connection_history: newHist, updated_at: nowIso },
    });
    const asgRows = await sbRest("collar_assignments", {
      method: "POST",
      prefer: "return=representation",
      body: {
        id: idStr("ca"), farm_id: fid, collar_id: deviceId, action,
        from_cattle_id: oldCid, from_label: oldLabel, to_cattle_id: targetCattleId, to_label: newLabel,
        changed_by: profile.name, changed_role: profile.role, notes,
      },
    });
    return { device: mapCollar(updDev[0]), assignment: mapAssignment(asgRows[0]) };
  }

  if (method === "PATCH" && /^\/api\/devices\/[^/]+$/.test(path)) {
    if (!profile.permissions.manage_devices) throwSb(403, "Only Owners and Veterinarians can update device settings.");
    const deviceId = path.split("/")[3];
    const devs = await sbRest(`collars?id=eq.${encodeURIComponent(deviceId)}&select=*`);
    if (!devs || !devs.length) throwSb(404, "Device not found.");
    const dev = devs[0];
    const nowIso = new Date().toISOString();
    const interval = Number(payload.reportingIntervalMin ?? dev.reporting_interval_min ?? 15);
    if (![5, 10, 15, 30, 60].includes(interval)) throwSb(400, "Reporting interval must be 5, 10, 15, 30, or 60 minutes.");
    const hist = [...(dev.connection_history || [])];
    const sensors = { ...(dev.sensor_status || {}) };
    let connStatus = dev.connection_status;
    let lastHb = dev.last_heartbeat;
    let lastLoc = dev.last_location_at || dev.last_heartbeat;

    if (payload.ping) {
      if (!dev.online) hist.unshift({ ts: nowIso, event: "Diagnostic ping timed out — device unreachable (Simulated)", level: "warning" });
      else { lastHb = nowIso; lastLoc = nowIso; hist.unshift({ ts: nowIso, event: "Diagnostic ping acknowledged — sensors nominal (Simulated)", level: "ok" }); }
    } else if (payload.clearAttention && connStatus === "needs_attention") {
      connStatus = dev.cattle_id ? "connected" : "unassigned";
      sensors.tamper = "Closed / Intact (Checked)";
      hist.unshift({ ts: nowIso, event: `Attention flag cleared after physical check by ${profile.name}`, level: "ok" });
    } else if (interval !== dev.reporting_interval_min) {
      hist.unshift({ ts: nowIso, event: `Location reporting interval set to every ${interval} min (Simulated)`, level: "info" });
    }
    const upd = await sbRest(`collars?id=eq.${encodeURIComponent(deviceId)}`, {
      method: "PATCH",
      prefer: "return=representation",
      body: {
        reporting_interval_min: interval, connection_status: connStatus,
        last_heartbeat: lastHb, last_location_at: lastLoc, last_sync_at: nowIso,
        sensor_status: sensors, connection_history: hist.slice(0, 15), updated_at: nowIso,
      },
    });
    return { device: mapCollar(upd[0]) };
  }

  throwSb(404, `Supabase route not mapped: ${method} ${path}`);
}
