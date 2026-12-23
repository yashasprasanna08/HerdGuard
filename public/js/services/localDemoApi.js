/** Standalone Browser Demo Backend fallback.
 *
 * Activated ONLY when HerdGuard is deployed to pure static hosting (e.g. GitHub Pages,
 * Netlify, Cloudflare Pages, or static Vercel) where /api/* server endpoints are not running.
 * Keeps all core flows working smoothly with realistic simulated data and localStorage persistence.
 */

const STORAGE_KEY = "hg_standalone_demo_db_v1";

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

const CLINICAL_TYPES = new Set(["treatment", "vaccination", "deworming", "pregnancy_check"]);

function isoNow() { return new Date().toISOString(); }
function dateOffset(days) {
  const d = new Date(Date.now() + days * 86400000);
  return d.toISOString().slice(0, 10);
}
function isoOffsetMins(mins) {
  return new Date(Date.now() + mins * 60000).toISOString();
}
function uid(prefix) {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

async function hashPasswordLocal(password, salt) {
  const enc = new TextEncoder().encode(`${salt}:${password}`);
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const buf = await crypto.subtle.digest("SHA-256", enc);
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  let h = 2166136261;
  for (let i = 0; i < enc.length; i++) {
    h ^= enc[i];
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

function makeTrails(lat, lng, idx, fastEscape = false) {
  const mk = (count, stepMin, spread) => {
    const pts = [];
    let clat = lat - ((idx % 5) - 2) * spread * 0.2;
    let clng = lng - (((idx + 2) % 5) - 2) * spread * 0.2;
    for (let i = 0; i < count; i++) {
      const frac = i / Math.max(1, count - 1);
      const wave = Math.sin(idx * 1.7 + i * 0.8);
      clat += (lat - clat) * (0.28 + 0.55 * frac) + wave * spread * 0.08;
      clng += (lng - clng) * (0.28 + 0.55 * frac) + Math.cos(idx + i * 0.6) * spread * 0.08;
      let spd = Number((0.6 + Math.abs(wave) * 2.8).toFixed(1));
      if (fastEscape && i >= count - 3) {
        clat = lat - (count - 1 - i) * 0.00055;
        clng = lng - (count - 1 - i) * 0.0012;
        spd = 32.8;
      }
      if (i === count - 1) { clat = lat; clng = lng; }
      pts.push({
        ts: isoOffsetMins(-stepMin * (count - 1 - i)),
        lat: Number(clat.toFixed(6)),
        lng: Number(clng.toFixed(6)),
        speedKmh: spd,
        activity: i % 3 === 0 ? "Ruminating" : i % 4 === 0 ? "Walking" : "Grazing",
      });
    }
    return pts;
  };
  return { "24h": mk(24, 60, 0.0022), "7d": mk(28, 360, 0.0042), "30d": mk(30, 1440, 0.0062) };
}

function defaultNotifications() {
  return {
    channels: {
      inApp: { enabled: true, provider: "Built-in", connected: true },
      push: { enabled: true, provider: "Web Push / FCM (External integration needed)", connected: false },
      sms: { enabled: true, provider: "Twilio / Vonage SMS (External integration needed)", connected: false },
      phone: { enabled: false, provider: "Twilio Voice Escalation (External integration needed)", connected: false },
    },
    quietHours: { enabled: true, start: "22:00", end: "05:30", overrideCritical: true },
  };
}

function defaultIntegrations() {
  return [
    {
      id: "int-milking", category: "Milking Systems", name: "DeLaval / Lely / Afimilk Parlour Sync",
      protocol: "ISOagriNET / ADIS / REST Webhook", status: "demo_mode", lastSync: null,
      description: "Import per-cow parlor milk yield, conductivity, and milking duration automatically.",
      setupSteps: ["Export your parlor API endpoint or ADIS bridge.", "Map HerdGuard Ear Tag IDs to parlor transponders.", "Add credentials to backend env HERDGUARD_MILKING_API_KEY."],
    },
    {
      id: "int-registry", category: "Livestock Registry", name: "National Traceability & EID Registry (USDA / NLIS / BCMS)",
      protocol: "CSV / XML Batch or Registry API", status: "not_connected", lastSync: null,
      description: "Sync official 15-digit RFID/EID tags, birth registrations, and movement permits.",
      setupSteps: ["Obtain farm PIC / Premises ID.", "Map ear tags to official EID numbers.", "Configure backend registry credentials."],
    },
    {
      id: "int-feed", category: "Feed & Nutrition", name: "TMR Tracker / FeedWatch Ration Integration",
      protocol: "REST API / Daily CSV Drop", status: "not_connected", lastSync: null,
      description: "Correlate dry-matter intake and ration changes with grazing and rumination budgets.",
      setupSteps: ["Connect herd groups to ration pens.", "Schedule nightly ration log import."],
    },
    {
      id: "int-lora", category: "GPS Collar Gateway", name: "LoRaWAN / NB-IoT Collar Telemetry Ingestion",
      protocol: "MQTT / ChirpStack / The Things Network Webhook", status: "demo_mode", lastSync: null,
      description: "Receive live GPS coordinates, accelerometer behavior buckets, strap tamper, and solar voltage.",
      setupSteps: ["Point your LoRaWAN webhook to POST /api/ingest/collar.", "Pair each hardware DevEUI in Collar Diagnostics.", "Disable HERDGUARD_DEMO_MODE once live collars verify."],
    },
    {
      id: "int-alerts", category: "SMS & Voice Alerts", name: "Twilio SMS / Voice & Web Push Gateway",
      protocol: "Twilio REST API & VAPID Web Push", status: "not_connected", lastSync: null,
      description: "Deliver instant SMS and automated phone-call escalations for escape, theft, and calving alerts.",
      setupSteps: ["Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER on backend.", "Configure VAPID keys for web push."],
    },
    {
      id: "int-weather", category: "Weather & Heat Stress", name: "Local Weather & THI (Temperature-Humidity Index)",
      protocol: "Open-Meteo / NOAA / On-Farm Weather Station", status: "demo_mode", lastSync: null,
      description: "Combine ambient temperature, humidity, and solar radiation with panting indicators.",
      setupSteps: ["Connect farm coordinates to Open-Meteo or on-farm weather station.", "Tune breed heat-stress THI thresholds."],
    },
  ];
}

function makeZones(farmId, clat, clng, by) {
  const now = isoNow();
  return [
    {
      id: `${farmId}-z1`, farmId, name: "North Meadow Perimeter", zoneType: "geofence", active: true,
      polygon: [[clat + 0.0046, clng - 0.0068], [clat + 0.0048, clng + 0.0064], [clat - 0.0042, clng + 0.0068], [clat - 0.0045, clng - 0.0066]],
      schedule: { enabled: false, days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], startTime: "00:00", endTime: "23:59" },
      alertSettings: { severity: "critical", channels: ["inApp", "push", "sms", "phone"] },
      color: "#24553B", areaHa: 68.4, createdBy: by, version: 1, updatedAt: now,
    },
    {
      id: `${farmId}-z2`, farmId, name: "Creek Ravine & Road Buffer", zoneType: "keep_out", active: true,
      polygon: [[clat - 0.0012, clng + 0.0036], [clat - 0.001, clng + 0.0064], [clat - 0.004, clng + 0.0065], [clat - 0.0039, clng + 0.0034]],
      schedule: { enabled: false, days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], startTime: "00:00", endTime: "23:59" },
      alertSettings: { severity: "critical", channels: ["inApp", "push", "sms"] },
      color: "#B42318", areaHa: 7.2, createdBy: by, version: 1, updatedAt: now,
    },
    {
      id: `${farmId}-z3`, farmId, name: "East Trough & Shade Water Point", zoneType: "water_point", active: true,
      polygon: [[clat + 0.0014, clng + 0.0012], [clat + 0.0014, clng + 0.003], [clat + 0.0001, clng + 0.003], [clat + 0.0001, clng + 0.0012]],
      schedule: { enabled: false, days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], startTime: "00:00", endTime: "23:59" },
      alertSettings: { severity: "info", channels: ["inApp"] },
      color: "#1D5A6E", areaHa: 2.1, createdBy: by, version: 1, updatedAt: now,
    },
    {
      id: `${farmId}-z4`, farmId, name: "Clover Strip Paddock B", zoneType: "scheduled_paddock", active: true,
      polygon: [[clat + 0.0038, clng - 0.0058], [clat + 0.0039, clng - 0.0004], [clat + 0.0004, clng - 0.0004], [clat + 0.0003, clng - 0.0057]],
      schedule: { enabled: true, days: ["Mon", "Tue", "Wed", "Thu", "Fri"], startTime: "06:00", endTime: "18:30" },
      alertSettings: { severity: "warning", channels: ["inApp", "push"] },
      color: "#B87D28", areaHa: 16.5, createdBy: by, version: 1, updatedAt: now,
    },
    {
      id: `${farmId}-z5`, farmId, name: "South Alfalfa Rotation", zoneType: "scheduled_paddock", active: false,
      polygon: [[clat - 0.0004, clng - 0.0056], [clat - 0.0004, clng + 0.0022], [clat - 0.0038, clng + 0.0022], [clat - 0.0039, clng - 0.0055]],
      schedule: { enabled: true, days: ["Sat", "Sun"], startTime: "06:30", endTime: "19:00" },
      alertSettings: { severity: "warning", channels: ["inApp", "push"] },
      color: "#7A6A47", areaHa: 21.8, createdBy: by, version: 1, updatedAt: now,
    },
  ];
}

function polygonAreaHa(pts) {
  if (!pts || pts.length < 3) return 0;
  const avgLat = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const latM = 111320;
  const lngM = 111320 * Math.cos((avgLat * Math.PI) / 180);
  const xy = pts.map(([la, ln]) => [ln * lngM, la * latM]);
  let a = 0;
  for (let i = 0; i < xy.length; i++) {
    const [x1, y1] = xy[i];
    const [x2, y2] = xy[(i + 1) % xy.length];
    a += x1 * y2 - x2 * y1;
  }
  return Number((Math.abs(a) / 2 / 10000).toFixed(2));
}

function buildStarterFarmEntities(farmId, farmName, clat, clng, herdSize, createdBy) {
  const now = isoNow();
  const zones = makeZones(farmId, clat, clng, createdBy);
  const count = Math.max(6, Math.min(12, herdSize || 8));
  const breeds = ["Holstein", "Angus", "Hereford", "Jersey", "Simmental", "Brown Swiss"];
  const groups = ["Lactating Cows", "Lactating Cows", "Dry Cows", "Heifers", "Sick Pen"];
  const names = ["Clover", "Maple", "Daisy", "Hazel", "Juniper", "Willow", "Peony", "Fern", "Marigold", "Poppy", "Briar", "Sage"];
  const sfx = farmId.replace("farm-", "").slice(0, 4).toUpperCase();

  const cattle = [];
  const collars = [];
  for (let i = 0; i < count; i++) {
    const cid = `${farmId}-c${String(i + 1).padStart(2, "0")}`;
    const tag = `HG-${301 + i}`;
    const name = names[i % names.length];
    const collarId = `CLR-${sfx}-${101 + i}`;
    const groupName = i === count - 1 ? "Sick Pen" : groups[i % groups.length];
    const angle = (i / count) * Math.PI * 2;
    const rad = 0.0018 + (i % 3) * 0.0007;
    const lat = Number((i === 0 ? clat + 0.0054 : clat + Math.sin(angle) * rad).toFixed(6));
    const lng = Number((i === 0 ? clng + 0.0014 : clng + Math.cos(angle) * rad * 1.25).toFixed(6));
    const status = i === 0 ? "alert" : i === 1 ? "attention" : "healthy";
    cattle.push({
      id: cid, farmId, earTag: tag, name, collarId, breed: breeds[i % breeds.length],
      dob: dateOffset(-(730 + i * 180)), ageMonths: 24 + (i % 5) * 12, sex: "Female",
      sire: `SIRE-${400 + i}`, dam: `DAM-${200 + i}`, groupName, status,
      weightKg: 560 + (i % 4) * 35, milkYieldL: groupName === "Lactating Cows" ? 27.2 : 0,
      lat, lng, heading: (i * 42) % 360, speedKmh: i === 0 ? 3.8 : 1.1,
      zoneName: i === 0 ? "Outside North Meadow Perimeter" : "Clover Strip Paddock B",
      lastSeen: now, photoData: "",
      activity: {
        today: { grazing: i === 1 ? 5.2 : 8.4, rumination: i === 1 ? 4.9 : 7.7, walking: 2.3, standing: 2.5, lying: i === 1 ? 8.8 : 3.1 },
        baseline: { grazing: 8.5, rumination: 7.8, walking: 2.3, standing: 2.5, lying: 2.9 },
        currentState: i === 0 ? "Walking" : i === 1 ? "Resting" : "Grazing",
      },
      healthIndicators: i === 1 ? [{
        type: "illness", label: "Possible Illness Indicator", severity: "warning", confidence: 81,
        signal: "Rumination down 37% and lying increased vs 14-day baseline.",
        recommendation: "Visually inspect appetite and manure; consult a veterinarian if reduced rumination persists.",
      }] : [],
      repro: {
        status: i % 3 === 0 ? "Confirmed Pregnant" : i === 2 ? "Possible Estrus Window" : "Open / Cycling",
        estrusAlert: i === 2, estrusWindow: i === 2 ? "Optimal AI in 10–16 hours" : "", estrusConfidence: i === 2 ? 84 : 0,
        lastBreedingDate: i % 3 === 0 ? dateOffset(-190) : "", sireId: i % 3 === 0 ? "HO-9022 Cascade King" : "",
        pregCheckDate: i % 3 === 0 ? dateOffset(-145) : "", pregResult: i % 3 === 0 ? "Confirmed Pregnant" : "Open",
        expectedDueDate: i % 3 === 0 ? dateOffset(93) : "", dryOffDate: i % 3 === 0 ? dateOffset(33) : "",
        calvingAlert: false, calvingConfidence: 0,
      },
      trails: makeTrails(lat, lng, 200 + i),
      notes: "Starter simulated animal profile.", version: 1, updatedAt: now,
    });
    const bat = i === 3 ? 16 : 74 + ((i * 5) % 24);
    const cStatus = bat <= 20 ? "low_battery" : "connected";
    collars.push({
      id: collarId, farmId, cattleId: cid, earTag: tag, animalName: name, online: true,
      batteryPct: bat, solarStatus: bat < 25 ? "Shaded" : "Charging (Sun)", solarMw: bat < 25 ? 45 : 310,
      signalRssi: -82 - (i % 4) * 5, signalQuality: "Strong", networkType: "LoRaWAN (Simulated)",
      firmwareVersion: i % 3 === 0 ? "v3.3.1" : "v3.4.2", latestFirmware: "v3.4.2",
      firmwareStatus: i % 3 === 0 ? "update_available" : "up_to_date", lastHeartbeat: now,
      deviceType: "GPS Collar", model: "HG-Solar Pro v3", provider: "LoRaWAN Gateway (Demo)",
      connectionMethod: "provider_lora", connectionStatus: cStatus, reportingIntervalMin: 15,
      lastLocationAt: now, lastSyncAt: now,
      sensorStatus: { gps: "Simulated 3D Fix", accelerometer: "Active (Simulated)", tamper: "Closed / Intact", solar: bat < 25 ? "Shaded" : "Charging" },
      connectionHistory: [
        { ts: now, event: "Location & activity packet synced (Simulated)", level: bat <= 20 ? "warning" : "ok" },
        { ts: isoOffsetMins(-15), event: "Routine LoRaWAN heartbeat received (Simulated)", level: "ok" },
      ],
      isSimulated: true, version: 1, updatedAt: now,
    });
  }
  const alerts = [
    {
      id: `${farmId}-a1`, farmId, cattleId: cattle[0].id, earTag: cattle[0].earTag, animalName: cattle[0].name,
      category: "fence", alertType: "escape", severity: "critical",
      title: "Pasture boundary breach (Simulated)",
      description: "Collar crossed North Meadow Perimeter north edge by 85 m.",
      signalDetail: "GPS exit detected across active geofence line.", confidencePct: 96,
      locationText: "North Meadow Perimeter · North Gate", lat: cattle[0].lat, lng: cattle[0].lng,
      status: "active", assignedTo: "", assignedNote: "", acknowledgedBy: "", acknowledgedAt: "",
      isSimulated: true, createdAt: isoOffsetMins(-14), version: 1, updatedAt: isoOffsetMins(-14),
    },
    {
      id: `${farmId}-a2`, farmId, cattleId: cattle[1].id, earTag: cattle[1].earTag, animalName: cattle[1].name,
      category: "health", alertType: "illness", severity: "warning",
      title: "Possible illness indicator — reduced rumination",
      description: "Rumination dropped 37% and lying increased. Indicator for review, not a veterinary diagnosis.",
      signalDetail: "Rumination 4.9h vs 7.8h baseline.", confidencePct: 81,
      locationText: "East Trough & Shade Water Point", lat: cattle[1].lat, lng: cattle[1].lng,
      status: "active", assignedTo: "", assignedNote: "", acknowledgedBy: "", acknowledgedAt: "",
      isSimulated: true, createdAt: isoOffsetMins(-52), version: 1, updatedAt: isoOffsetMins(-52),
    },
  ];
  const auditLogs = [{
    id: uid("aud"), farmId, userName: createdBy, userRole: "owner", action: "Farm Initialized",
    targetType: "farm", targetLabel: farmName, details: `Initialized with ${count} simulated demo cattle.`, createdAt: now,
  }];
  return { zones, cattle, collars, alerts, auditLogs };
}

function createInitialDb() {
  const now = isoNow();
  const clat = 44.9182;
  const clng = -123.1452;

  const users = [
    { id: "u-owner", email: "claire.henderson@meadowbrook.demo", name: "Claire Henderson", role: "owner", activeFarmId: "farm-1", onboardingComplete: true, createdAt: now, pwHash: "", pwSalt: "" },
    { id: "u-worker", email: "mateo.silva@meadowbrook.demo", name: "Mateo Silva", role: "worker", activeFarmId: "farm-1", onboardingComplete: true, createdAt: now, pwHash: "", pwSalt: "" },
    { id: "u-vet", email: "dr.priya.nair@valleyvet.demo", name: "Dr. Priya Nair, DVM", role: "vet", activeFarmId: "farm-1", onboardingComplete: true, createdAt: now, pwHash: "", pwSalt: "" },
  ];

  const farms = [
    {
      id: "farm-1", name: "Meadowbrook Ridge Dairy & Grazing", location: "Willamette Valley, Oregon, USA",
      centerLat: clat, centerLng: clng, herdSize: 16, units: "metric",
      notifications: defaultNotifications(), integrations: defaultIntegrations(),
      weather: { tempC: 31.4, humidityPct: 62, thi: 82, condition: "Warm Afternoon Sun (Simulated)", heatStressRisk: "Moderate–High (THI 82)", source: "Simulated Weather Feed — connect Open-Meteo or farm station" },
      createdBy: "u-owner", createdAt: now, version: 1,
    },
    {
      id: "farm-2", name: "Cedar Creek Beef Ranch", location: "Gallatin Valley, Montana, USA",
      centerLat: 45.6768, centerLng: -111.0429, herdSize: 6, units: "imperial",
      notifications: defaultNotifications(), integrations: defaultIntegrations(),
      weather: { tempC: 21.8, humidityPct: 41, thi: 67, condition: "Clear High-Plains Breeze (Simulated)", heatStressRisk: "Low (THI 67)", source: "Simulated Weather Feed" },
      createdBy: "u-owner", createdAt: now, version: 1,
    },
  ];

  const team = [
    { id: "fm-1", farmId: "farm-1", userId: "u-owner", email: "claire.henderson@meadowbrook.demo", name: "Claire Henderson", role: "owner", status: "active", invitedAt: now },
    { id: "fm-2", farmId: "farm-1", userId: "u-worker", email: "mateo.silva@meadowbrook.demo", name: "Mateo Silva", role: "worker", status: "active", invitedAt: now },
    { id: "fm-3", farmId: "farm-1", userId: "u-vet", email: "dr.priya.nair@valleyvet.demo", name: "Dr. Priya Nair, DVM", role: "vet", status: "active", invitedAt: now },
    { id: "fm-4", farmId: "farm-1", userId: null, email: "hannah.brooks@meadowbrook.demo", name: "Hannah Brooks", role: "worker", status: "invited", invitedAt: now },
    { id: "fm-5", farmId: "farm-2", userId: "u-owner", email: "claire.henderson@meadowbrook.demo", name: "Claire Henderson", role: "owner", status: "active", invitedAt: now },
    { id: "fm-6", farmId: "farm-2", userId: "u-worker", email: "mateo.silva@meadowbrook.demo", name: "Mateo Silva", role: "worker", status: "active", invitedAt: now },
    { id: "fm-7", farmId: "farm-2", userId: "u-vet", email: "dr.priya.nair@valleyvet.demo", name: "Dr. Priya Nair, DVM", role: "vet", status: "active", invitedAt: now },
  ];

  const specs = [
    ["c-104", "HG-104", "Clover", "CLR-4801", "Holstein", 46, "Lactating Cows", "alert", 642, 31.8, 0.0056, -0.0018, 4.9, "Outside North Meadow Perimeter", 86, true, "v3.4.2", { grazing: 7.1, rumination: 7.2, walking: 4.8, standing: 2.3, lying: 2.6 }, { grazing: 8.4, rumination: 7.8, walking: 2.4, standing: 2.4, lying: 3.0 }, [], { status: "Confirmed Pregnant", estrusAlert: false, lastBreedingDate: dateOffset(-152), sireId: "HO-9022 Cascade King", pregResult: "Confirmed Pregnant", expectedDueDate: dateOffset(131), dryOffDate: dateOffset(71), calvingAlert: false }, false],
    ["c-118", "HG-118", "Barnaby", "CLR-4802", "Angus", 34, "Heifers", "alert", 538, 0, 0.0064, 0.0078, 34.2, "County Rd 14 Corridor (Off-Farm)", 91, true, "v3.4.2", { grazing: 6.2, rumination: 6.5, walking: 5.9, standing: 3.2, lying: 2.2 }, { grazing: 8.6, rumination: 7.5, walking: 2.5, standing: 2.4, lying: 3.0 }, [], { status: "Open / Cycling", estrusAlert: false, pregResult: "Open", calvingAlert: false }, true],
    ["c-205", "HG-205", "Maple", "CLR-4803", "Jersey", 52, "Lactating Cows", "alert", 478, 24.6, -0.0029, 0.0049, 0.8, "Near East Gate / Road Edge", 79, true, "v3.3.1", { grazing: 7.8, rumination: 7.5, walking: 2.9, standing: 3.0, lying: 2.8 }, { grazing: 8.2, rumination: 7.7, walking: 2.3, standing: 2.6, lying: 3.2 }, [], { status: "Bred — Awaiting Check", estrusAlert: false, lastBreedingDate: dateOffset(-26), sireId: "JE-4410 Golden Brook", pregResult: "Scheduled in 9 days", expectedDueDate: dateOffset(257), dryOffDate: dateOffset(197), calvingAlert: false }, false],
    ["c-109", "HG-109", "Buttercup", "CLR-4804", "Holstein", 58, "Sick Pen", "attention", 615, 19.2, 0.0007, 0.0019, 0.3, "East Trough & Shade Water Point", 84, true, "v3.4.2", { grazing: 4.9, rumination: 5.1, walking: 1.3, standing: 3.1, lying: 9.6 }, { grazing: 8.3, rumination: 7.8, walking: 2.2, standing: 2.5, lying: 3.2 }, [{ type: "illness", label: "Possible Illness Indicator", severity: "warning", confidence: 84, signal: "Rumination down 34% (5.1h vs 7.8h baseline) and lying time up 200%.", recommendation: "Check temperature, rumen fill, and feed intake; contact veterinarian." }], { status: "Open / Post-Partum", estrusAlert: false, pregResult: "Post-partum", calvingAlert: false }, false],
    ["c-133", "HG-133", "Hazel", "CLR-4805", "Brown Swiss", 62, "Lactating Cows", "attention", 664, 27.5, 0.0018, -0.0029, 0.6, "Clover Strip Paddock B", 77, true, "v3.3.1", { grazing: 6.4, rumination: 7.1, walking: 1.1, standing: 2.4, lying: 7.0 }, { grazing: 8.5, rumination: 7.7, walking: 2.6, standing: 2.4, lying: 2.8 }, [{ type: "lameness", label: "Possible Lameness Indicator", severity: "warning", confidence: 79, signal: "Walking duration down 58% with irregular gait cadence.", recommendation: "Inspect hooves for sole ulcer or bruising; schedule trim or vet exam." }], { status: "Confirmed Pregnant", estrusAlert: false, lastBreedingDate: dateOffset(-212), sireId: "BS-3109 Alpine Ridge", pregResult: "Confirmed Pregnant", expectedDueDate: dateOffset(71), dryOffDate: dateOffset(11), calvingAlert: false }, false],
    ["c-112", "HG-112", "Marigold", "CLR-4806", "Holstein", 50, "Dry Cows", "alert", 698, 0, -0.0024, -0.0044, 0.5, "South Maternity Corner", 88, true, "v3.4.2", { grazing: 4.2, rumination: 5.4, walking: 3.4, standing: 4.9, lying: 6.1 }, { grazing: 8.0, rumination: 7.6, walking: 2.0, standing: 2.7, lying: 3.7 }, [], { status: "Calving Imminent", estrusAlert: false, lastBreedingDate: dateOffset(-281), sireId: "HO-9022 Cascade King", pregResult: "Confirmed Pregnant", expectedDueDate: dateOffset(1), dryOffDate: dateOffset(-59), calvingAlert: true, calvingConfidence: 86, calvingSignal: "Isolated 190 m from Dry Cows; lying-to-standing transitions 3.1x baseline." }, false],
    ["c-154", "HG-154", "Juniper", "CLR-4807", "Jersey", 29, "Heifers", "attention", 442, 0, 0.0027, -0.0019, 3.8, "Clover Strip Paddock B", 93, true, "v3.4.2", { grazing: 6.5, rumination: 6.2, walking: 5.6, standing: 3.9, lying: 1.8 }, { grazing: 8.4, rumination: 7.4, walking: 2.4, standing: 2.6, lying: 3.2 }, [], { status: "Possible Estrus Window", estrusAlert: true, estrusWindow: "Optimal AI in 8–16 hours", estrusConfidence: 88, estrusSignal: "2.3x step activity and mounting-pattern bursts.", pregResult: "Open — Ready for AI", calvingAlert: false }, false],
    ["c-177", "HG-177", "Rosie", "CLR-4808", "Hereford", 44, "Sick Pen", "attention", 584, 0, -0.0008, -0.0012, 0.2, "Barn Holding & Sick Pen", 73, true, "v3.2.8", { grazing: 5.3, rumination: 6.4, walking: 0.8, standing: 6.2, lying: 5.3 }, { grazing: 8.4, rumination: 7.5, walking: 2.5, standing: 2.6, lying: 3.0 }, [{ type: "injury", label: "Possible Injury / Mobility Pain", severity: "warning", confidence: 76, signal: "Abrupt movement drop after brief impact spike; prolonged standing (6.2h).", recommendation: "Inspect hindquarters and joints; request vet check." }], { status: "Confirmed Pregnant", estrusAlert: false, lastBreedingDate: dateOffset(-138), sireId: "HE-2204 Red Valley", pregResult: "Confirmed Pregnant", expectedDueDate: dateOffset(145), dryOffDate: dateOffset(85), calvingAlert: false }, false],
    ["c-126", "HG-126", "Peony", "CLR-4809", "Holstein", 41, "Lactating Cows", "attention", 628, 33.4, 0.0009, 0.0024, 0.9, "East Trough & Shade Water Point", 95, true, "v3.4.2", { grazing: 6.7, rumination: 6.6, walking: 1.8, standing: 5.8, lying: 3.1 }, { grazing: 8.5, rumination: 7.9, walking: 2.3, standing: 2.4, lying: 2.9 }, [{ type: "heat_stress", label: "Heat Stress Indicator (THI 82)", severity: "warning", confidence: 81, signal: "Elevated panting motion near shade trough at simulated THI 82.", recommendation: "Verify cool water trough flow and shade access." }], { status: "Open / Cycling", estrusAlert: false, pregResult: "Open", calvingAlert: false }, false],
    ["c-142", "HG-142", "Daisy", "CLR-4810", "Holstein", 39, "Lactating Cows", "attention", 609, 29.4, -0.0031, -0.0054, 1.4, "Southwest Fence Corner (Stray)", 67, true, "v3.4.2", { grazing: 7.9, rumination: 7.4, walking: 3.1, standing: 2.6, lying: 3.0 }, { grazing: 8.3, rumination: 7.6, walking: 2.3, standing: 2.5, lying: 3.3 }, [], { status: "Confirmed Pregnant", estrusAlert: false, lastBreedingDate: dateOffset(-226), sireId: "HO-9022 Cascade King", pregResult: "Confirmed Pregnant", expectedDueDate: dateOffset(57), dryOffDate: dateOffset(-3), calvingAlert: false }, false],
    ["c-161", "HG-161", "Willow", "CLR-4811", "Simmental", 48, "Dry Cows", "attention", 672, 0, -0.0018, 0.0041, 0.0, "Creek Ravine Keep-Out Edge", 62, true, "v3.3.1", { grazing: 6.1, rumination: 6.8, walking: 1.5, standing: 2.1, lying: 7.5 }, { grazing: 8.1, rumination: 7.5, walking: 2.2, standing: 2.6, lying: 3.6 }, [], { status: "Confirmed Pregnant", estrusAlert: false, lastBreedingDate: dateOffset(-242), sireId: "SM-5100 Alpine Gold", pregResult: "Confirmed Pregnant", expectedDueDate: dateOffset(41), dryOffDate: dateOffset(-19), calvingAlert: false }, false],
    ["c-189", "HG-189", "Fern", "CLR-4812", "Jersey", 36, "Lactating Cows", "healthy", 465, 25.1, 0.0029, -0.0042, 1.2, "Clover Strip Paddock B", 14, true, "v3.2.8", { grazing: 8.5, rumination: 7.9, walking: 2.2, standing: 2.4, lying: 3.0 }, { grazing: 8.4, rumination: 7.8, walking: 2.3, standing: 2.5, lying: 3.0 }, [], { status: "Possible Estrus Window", estrusAlert: true, estrusWindow: "Optimal AI in 14–22 hours", estrusConfidence: 77, estrusSignal: "1.9x step activity over 6h.", pregResult: "Open — Monitor Estrus", calvingAlert: false }, false],
    ["c-195", "HG-195", "Chestnut", "CLR-4813", "Angus", 31, "Heifers", "offline", 512, 0, 0.0034, 0.0039, 0.0, "Northeast Timberline (Last Known)", 19, false, "v3.2.8", { grazing: 8.2, rumination: 7.4, walking: 2.5, standing: 2.5, lying: 3.4 }, { grazing: 8.3, rumination: 7.5, walking: 2.4, standing: 2.5, lying: 3.3 }, [], { status: "Open / Cycling", estrusAlert: false, pregResult: "Open", calvingAlert: false }, false],
    ["c-115", "HG-115", "Poppy", "CLR-4814", "Holstein", 43, "Lactating Cows", "healthy", 632, 34.1, 0.0021, -0.0034, 1.1, "Clover Strip Paddock B", 94, true, "v3.4.2", { grazing: 8.8, rumination: 8.1, walking: 2.1, standing: 2.2, lying: 2.8 }, { grazing: 8.6, rumination: 8.0, walking: 2.2, standing: 2.3, lying: 2.9 }, [], { status: "Confirmed Pregnant", estrusAlert: false, lastBreedingDate: dateOffset(-118), sireId: "HO-9022 Cascade King", pregResult: "Confirmed Pregnant", expectedDueDate: dateOffset(165), dryOffDate: dateOffset(105), calvingAlert: false }, false],
    ["c-121", "HG-121", "Briar", "CLR-4815", "Hereford", 55, "Dry Cows", "healthy", 648, 0, -0.0014, -0.0025, 0.9, "South Alfalfa Rotation", 89, true, "v3.4.2", { grazing: 8.4, rumination: 7.7, walking: 2.0, standing: 2.4, lying: 3.5 }, { grazing: 8.3, rumination: 7.6, walking: 2.1, standing: 2.5, lying: 3.5 }, [], { status: "Confirmed Pregnant", estrusAlert: false, lastBreedingDate: dateOffset(-255), sireId: "HE-2204 Red Valley", pregResult: "Confirmed Pregnant", expectedDueDate: dateOffset(28), dryOffDate: dateOffset(-32), calvingAlert: false }, false],
    ["c-148", "HG-148", "Meadow", "CLR-4818", "Holstein", 47, "Lactating Cows", "healthy", 638, 32.6, 0.0012, -0.0046, 1.0, "Clover Strip Paddock B", 97, true, "v3.4.2", { grazing: 8.9, rumination: 8.2, walking: 2.0, standing: 2.2, lying: 2.7 }, { grazing: 8.7, rumination: 8.0, walking: 2.2, standing: 2.3, lying: 2.8 }, [], { status: "Confirmed Pregnant", estrusAlert: false, lastBreedingDate: dateOffset(-220), sireId: "HO-9022 Cascade King", pregResult: "Confirmed Pregnant", expectedDueDate: dateOffset(63), dryOffDate: dateOffset(3), calvingAlert: false }, false],
  ];

  const cattle = [];
  const collars = [];
  specs.forEach((s, idx) => {
    const [id, earTag, name, collarId, breed, ageMonths, groupName, status, weightKg, milkYieldL, dlat, dlng, speedKmh, zoneName, bat, online, fw, today, baseline, healthIndicators, repro, fastEsc] = s;
    const lat = Number((clat + dlat).toFixed(6));
    const lng = Number((clng + dlng).toFixed(6));
    const lastSeen = online ? isoOffsetMins(-(idx % 4)) : isoOffsetMins(-255);
    cattle.push({
      id, farmId: "farm-1", earTag, name, collarId, breed, dob: dateOffset(-ageMonths * 30), ageMonths, sex: "Female",
      sire: `SIRE-${800 + idx}`, dam: `DAM-${510 + idx}`, groupName, status, weightKg, milkYieldL, lat, lng,
      heading: (idx * 31) % 360, speedKmh, zoneName, lastSeen, photoData: "",
      activity: { today, baseline, currentState: fastEsc ? "Fast Transit" : today.lying >= 6.5 ? "Lying" : "Grazing" },
      healthIndicators, repro, trails: makeTrails(lat, lng, idx + 1, fastEsc),
      notes: milkYieldL > 30 ? "High producer; responsive to evening milking chime." : "Monitored via HerdGuard demo telemetry.",
      version: 1, updatedAt: now,
    });
    const rssi = online ? -76 - (idx % 5) * 6 : -114;
    const isTamper = collarId === "CLR-4803";
    const cStatus = !online ? "offline" : isTamper ? "needs_attention" : bat <= 20 ? "low_battery" : "connected";
    collars.push({
      id: collarId, farmId: "farm-1", cattleId: id, earTag, animalName: name, online, batteryPct: bat,
      solarStatus: !online ? "Offline" : bat < 25 ? "Shaded / Low" : "Charging (Sun)",
      solarMw: !online ? 0 : bat < 25 ? 42 : 290 + (idx % 4) * 35,
      signalRssi: rssi, signalQuality: !online ? "No Signal" : rssi > -86 ? "Strong" : "Good",
      networkType: "LoRaWAN (Simulated)", firmwareVersion: fw, latestFirmware: "v3.4.2",
      firmwareStatus: fw === "v3.4.2" ? "up_to_date" : "update_available", lastHeartbeat: lastSeen,
      deviceType: "GPS Collar", model: "HG-Solar Pro v3", provider: "LoRaWAN Gateway (Demo)",
      connectionMethod: "provider_lora", connectionStatus: cStatus, reportingIntervalMin: 15,
      lastLocationAt: lastSeen, lastSyncAt: lastSeen,
      sensorStatus: {
        gps: online ? "Simulated 3D Fix" : "No Fix (Offline)",
        accelerometer: online ? "Active (Simulated)" : "Offline",
        tamper: isTamper ? "Strap Tension Alert (Simulated)" : "Closed / Intact",
        solar: !online ? "Offline" : bat < 25 ? "Shaded / Low" : "Charging (Sun)",
      },
      connectionHistory: [
        {
          ts: lastSeen,
          event: !online
            ? "Missed scheduled heartbeats — device offline (Simulated)"
            : isTamper
              ? "Strap continuity drop + shock burst detected (Simulated)"
              : bat <= 20
                ? "Low battery warning (<20%) during sync (Simulated)"
                : "GPS & activity telemetry synced (Simulated)",
          level: !online || isTamper || bat <= 20 ? "warning" : "ok",
        },
        { ts: isoOffsetMins(-45), event: "Routine LoRaWAN gateway check-in (Simulated)", level: "ok" },
      ],
      isSimulated: true, version: 1, updatedAt: now,
    });
  });

  collars.push(...createExtraDemoDevices());

  const alerts = [
    { id: "a-1", farmId: "farm-1", cattleId: "c-118", earTag: "HG-118", animalName: "Barnaby", category: "security", alertType: "vehicle_speed", severity: "critical", title: "Possible theft — vehicle speed detected (34.2 km/h)", description: "Collar velocity jumped above 25 km/h along County Rd 14 outside pasture perimeter.", signalDetail: "Sustained 34.2 km/h heading NE on County Rd 14 (Simulated).", confidencePct: 95, locationText: "County Rd 14 Corridor · 410 m NE of North Gate", lat: 44.9246, lng: -123.1374, status: "active", assignedTo: "", assignedNote: "", acknowledgedBy: "", acknowledgedAt: "", isSimulated: true, createdAt: isoOffsetMins(-9), version: 1, updatedAt: isoOffsetMins(-9) },
    { id: "a-2", farmId: "farm-1", cattleId: "c-104", earTag: "HG-104", animalName: "Clover", category: "fence", alertType: "escape", severity: "critical", title: "Geofence escape — North Meadow Perimeter", description: "Animal crossed North Meadow Perimeter fence boundary by 110 m.", signalDetail: "GPS crossed active geofence line.", confidencePct: 97, locationText: "North Meadow Perimeter · North Gate", lat: 44.9238, lng: -123.1470, status: "active", assignedTo: "", assignedNote: "", acknowledgedBy: "", acknowledgedAt: "", isSimulated: true, createdAt: isoOffsetMins(-18), version: 1, updatedAt: isoOffsetMins(-18) },
    { id: "a-3", farmId: "farm-1", cattleId: "c-205", earTag: "HG-205", animalName: "Maple", category: "security", alertType: "tamper", severity: "critical", title: "Collar tamper alert — strap tension drop", description: "Sudden buckle tension release and abnormal vibration burst near East Gate.", signalDetail: "Strap continuity open + 3.4G shock spike (Simulated).", confidencePct: 92, locationText: "Near East Gate / Road Edge", lat: 44.9153, lng: -123.1403, status: "active", assignedTo: "", assignedNote: "", acknowledgedBy: "", acknowledgedAt: "", isSimulated: true, createdAt: isoOffsetMins(-27), version: 1, updatedAt: isoOffsetMins(-27) },
    { id: "a-4", farmId: "farm-1", cattleId: "c-112", earTag: "HG-112", animalName: "Marigold", category: "reproduction", alertType: "calving", severity: "critical", title: "Possible calving within 6–12 hours", description: "Dry cow due tomorrow isolated from herd with rapid lying-standing transitions.", signalDetail: "Restlessness index 3.1x baseline; separated 190 m.", confidencePct: 86, locationText: "South Maternity Corner", lat: 44.9158, lng: -123.1496, status: "active", assignedTo: "", assignedNote: "", acknowledgedBy: "", acknowledgedAt: "", isSimulated: true, createdAt: isoOffsetMins(-35), version: 1, updatedAt: isoOffsetMins(-35) },
    { id: "a-5", farmId: "farm-1", cattleId: "c-109", earTag: "HG-109", animalName: "Buttercup", category: "health", alertType: "illness", severity: "warning", title: "Possible illness indicator — sharp rumination drop", description: "Rumination fell 34% and lying tripled vs 14-day baseline. Indicator for review, not a veterinary diagnosis.", signalDetail: "Rumination 5.1h vs 7.8h baseline.", confidencePct: 84, locationText: "East Trough & Shade Water Point", lat: 44.9189, lng: -123.1433, status: "active", assignedTo: "", assignedNote: "", acknowledgedBy: "", acknowledgedAt: "", isSimulated: true, createdAt: isoOffsetMins(-62), version: 1, updatedAt: isoOffsetMins(-62) },
    { id: "a-6", farmId: "farm-1", cattleId: "c-133", earTag: "HG-133", animalName: "Hazel", category: "health", alertType: "lameness", severity: "warning", title: "Possible lameness indicator — reduced walking cadence", description: "Walking duration dropped 58% with asymmetrical gait profile. Inspect hooves and consult veterinarian.", signalDetail: "Step rate -41% vs 14-day baseline.", confidencePct: 79, locationText: "Clover Strip Paddock B", lat: 44.9200, lng: -123.1481, status: "active", assignedTo: "", assignedNote: "", acknowledgedBy: "", acknowledgedAt: "", isSimulated: true, createdAt: isoOffsetMins(-95), version: 1, updatedAt: isoOffsetMins(-95) },
    { id: "a-7", farmId: "farm-1", cattleId: "c-177", earTag: "HG-177", animalName: "Rosie", category: "health", alertType: "injury", severity: "warning", title: "Possible injury indicator — abrupt mobility drop", description: "Brief impact spike followed by prolonged stationary standing in Sick Pen. Review visually and contact vet.", signalDetail: "Walking 0.8h vs 2.5h baseline; standing 6.2h.", confidencePct: 76, locationText: "Barn Holding & Sick Pen", lat: 44.9174, lng: -123.1464, status: "active", assignedTo: "", assignedNote: "", acknowledgedBy: "", acknowledgedAt: "", isSimulated: true, createdAt: isoOffsetMins(-130), version: 1, updatedAt: isoOffsetMins(-130) },
    { id: "a-8", farmId: "farm-1", cattleId: "c-126", earTag: "HG-126", animalName: "Peony", category: "health", alertType: "heat_stress", severity: "warning", title: "Heat stress indicator — elevated THI (82)", description: "High-yielding cow showing elevated panting motion near shade trough (Simulated THI 82).", signalDetail: "Panting index elevated + standing 5.8h near water.", confidencePct: 81, locationText: "East Trough & Shade Water Point", lat: 44.9191, lng: -123.1428, status: "active", assignedTo: "", assignedNote: "", acknowledgedBy: "", acknowledgedAt: "", isSimulated: true, createdAt: isoOffsetMins(-155), version: 1, updatedAt: isoOffsetMins(-155) },
    { id: "a-9", farmId: "farm-1", cattleId: "c-142", earTag: "HG-142", animalName: "Daisy", category: "security", alertType: "stray", severity: "warning", title: "Stray animal separated from herd group", description: "Lactating cow is 480 m southwest of her group cluster.", signalDetail: "Centroid distance 480 m for >75 min.", confidencePct: 90, locationText: "Southwest Fence Corner", lat: 44.9151, lng: -123.1506, status: "active", assignedTo: "", assignedNote: "", acknowledgedBy: "", acknowledgedAt: "", isSimulated: true, createdAt: isoOffsetMins(-175), version: 1, updatedAt: isoOffsetMins(-175) },
    { id: "a-10", farmId: "farm-1", cattleId: "c-161", earTag: "HG-161", animalName: "Willow", category: "security", alertType: "unexpected_stop", severity: "warning", title: "Unexpected stop near Creek Ravine keep-out edge", description: "Collar remained stationary for 3h 20m at Creek Ravine edge.", signalDetail: "0 m displacement over 200 min.", confidencePct: 85, locationText: "Creek Ravine Keep-Out Edge", lat: 44.9164, lng: -123.1411, status: "active", assignedTo: "", assignedNote: "", acknowledgedBy: "", acknowledgedAt: "", isSimulated: true, createdAt: isoOffsetMins(-200), version: 1, updatedAt: isoOffsetMins(-200) },
    { id: "a-11", farmId: "farm-1", cattleId: "c-154", earTag: "HG-154", animalName: "Juniper", category: "reproduction", alertType: "estrus", severity: "info", title: "Possible estrus window — optimal AI in 8–16h", description: "Heifer showing sustained restlessness and 2.3x walking surge.", signalDetail: "Step rate 2.3x baseline + mounting bursts.", confidencePct: 88, locationText: "Clover Strip Paddock B", lat: 44.9209, lng: -123.1471, status: "active", assignedTo: "", assignedNote: "", acknowledgedBy: "", acknowledgedAt: "", isSimulated: true, createdAt: isoOffsetMins(-220), version: 1, updatedAt: isoOffsetMins(-220) },
    { id: "a-12", farmId: "farm-1", cattleId: "c-189", earTag: "HG-189", animalName: "Fern", category: "collar", alertType: "low_battery", severity: "warning", title: "Collar battery critically low (14%)", description: "Collar CLR-4812 solar panel shaded or fouled; battery below 15%.", signalDetail: "Battery 14%, solar draw 42 mW.", confidencePct: 99, locationText: "Clover Strip Paddock B", lat: 44.9211, lng: -123.1494, status: "active", assignedTo: "", assignedNote: "", acknowledgedBy: "", acknowledgedAt: "", isSimulated: true, createdAt: isoOffsetMins(-240), version: 1, updatedAt: isoOffsetMins(-240) },
    { id: "a-13", farmId: "farm-1", cattleId: "c-195", earTag: "HG-195", animalName: "Chestnut", category: "collar", alertType: "offline", severity: "warning", title: "Collar offline — no heartbeat for 4h 15m", description: "Collar CLR-4813 last checked in near Northeast Timberline at 19% battery.", signalDetail: "Missed 8 scheduled heartbeats.", confidencePct: 94, locationText: "Northeast Timberline (Last Known)", lat: 44.9216, lng: -123.1413, status: "active", assignedTo: "", assignedNote: "", acknowledgedBy: "", acknowledgedAt: "", isSimulated: true, createdAt: isoOffsetMins(-255), version: 1, updatedAt: isoOffsetMins(-255) },
  ];

  const records = [
    { id: "hr-1", farmId: "farm-1", cattleId: "c-109", earTag: "HG-109", animalName: "Buttercup", recordType: "treatment", title: "Subclinical Mastitis Antibiotic Course", details: "Right rear quarter warm on strip test. Started 3-day intramammary therapy.", medication: "Cephapirin Sodium (ToDAY)", dosage: "1 syringe q12h x 2", milkWithdrawalDays: 4, meatWithdrawalDays: 4, milkWithdrawalUntil: dateOffset(3), meatWithdrawalUntil: dateOffset(3), milkYieldL: null, sireId: "", pregResult: "", expectedDueDate: "", recordedBy: "Dr. Priya Nair, DVM", recordedRole: "vet", recordedAt: isoOffsetMins(-1440), version: 1, updatedAt: isoOffsetMins(-1440) },
    { id: "hr-2", farmId: "farm-1", cattleId: "c-177", earTag: "HG-177", animalName: "Rosie", recordType: "treatment", title: "Anti-inflammatory for Hock Swelling", details: "Mild left hock swelling after pasture slip. Moved to Sick Pen.", medication: "Meloxicam Oral Suspension", dosage: "15 mg/100 kg PO", milkWithdrawalDays: 5, meatWithdrawalDays: 15, milkWithdrawalUntil: dateOffset(4), meatWithdrawalUntil: dateOffset(14), milkYieldL: null, sireId: "", pregResult: "", expectedDueDate: "", recordedBy: "Dr. Priya Nair, DVM", recordedRole: "vet", recordedAt: isoOffsetMins(-1440), version: 1, updatedAt: isoOffsetMins(-1440) },
    { id: "hr-3", farmId: "farm-1", cattleId: "c-104", earTag: "HG-104", animalName: "Clover", recordType: "vaccination", title: "Annual 5-Way Viral + Lepto Booster", details: "Subcutaneous neck injection administered during morning chute run.", medication: "Bovi-Shield Gold FP 5 L5", dosage: "2 mL SC", milkWithdrawalDays: 0, meatWithdrawalDays: 21, milkWithdrawalUntil: "", meatWithdrawalUntil: dateOffset(9), milkYieldL: null, sireId: "", pregResult: "", expectedDueDate: "", recordedBy: "Dr. Priya Nair, DVM", recordedRole: "vet", recordedAt: isoOffsetMins(-17280), version: 1, updatedAt: isoOffsetMins(-17280) },
    { id: "hr-4", farmId: "farm-1", cattleId: "c-133", earTag: "HG-133", animalName: "Hazel", recordType: "hoof_care", title: "Routine Functional Hoof Trim", details: "Trimmed rear claws; mild sole bruising noted on left lateral claw.", medication: "", dosage: "", milkWithdrawalDays: 0, meatWithdrawalDays: 0, milkWithdrawalUntil: "", meatWithdrawalUntil: "", milkYieldL: null, sireId: "", pregResult: "", expectedDueDate: "", recordedBy: "Mateo Silva", recordedRole: "worker", recordedAt: isoOffsetMins(-5760), version: 1, updatedAt: isoOffsetMins(-5760) },
    { id: "hr-5", farmId: "farm-1", cattleId: "c-115", earTag: "HG-115", animalName: "Poppy", recordType: "milk_yield", title: "Morning + Evening Parlour Yield", details: "Steady peak lactation yield.", medication: "", dosage: "", milkWithdrawalDays: 0, meatWithdrawalDays: 0, milkWithdrawalUntil: "", meatWithdrawalUntil: "", milkYieldL: 34.1, sireId: "", pregResult: "", expectedDueDate: "", recordedBy: "Mateo Silva", recordedRole: "worker", recordedAt: isoOffsetMins(-360), version: 1, updatedAt: isoOffsetMins(-360) },
  ];

  const followups = [
    { id: "fu-1", farmId: "farm-1", cattleId: "c-112", earTag: "HG-112", animalName: "Marigold", alertId: "a-4", title: "Check maternity corner for early labor signs", assignedTo: "Mateo Silva", dueDate: dateOffset(0), priority: "high", status: "open", notes: "Bring calving kit; call Dr. Nair if no progress.", createdBy: "Claire Henderson", createdAt: now, updatedAt: now },
    { id: "fu-2", farmId: "farm-1", cattleId: "c-109", earTag: "HG-109", animalName: "Buttercup", alertId: "a-5", title: "Evening mastitis follow-up & temperature check", assignedTo: "Dr. Priya Nair, DVM", dueDate: dateOffset(0), priority: "high", status: "open", notes: "Verify milk withdrawal leg band.", createdBy: "Claire Henderson", createdAt: now, updatedAt: now },
  ];

  const auditLogs = [
    { id: "aud-1", farmId: "farm-1", userName: "Claire Henderson", userRole: "owner", action: "Updated Paddock Schedule", targetType: "zone", targetLabel: "Clover Strip Paddock B", details: "Active Mon–Fri 06:00–18:30", createdAt: isoOffsetMins(-300) },
    { id: "aud-2", farmId: "farm-1", userName: "Dr. Priya Nair, DVM", userRole: "vet", action: "Recorded Clinical Treatment", targetType: "cattle", targetLabel: "HG-109 Buttercup", details: "Cephapirin Sodium — 4-day withdrawal set", createdAt: isoOffsetMins(-1440) },
  ];

  const zones = makeZones("farm-1", clat, clng, "Claire Henderson");
  const farm2 = buildStarterFarmEntities("farm-2", "Cedar Creek Beef Ranch", 45.6768, -111.0429, 6, "Claire Henderson");

  return {
    sessionUserId: null,
    resetCodes: {},
    users,
    farms,
    team,
    zones: [...zones, ...farm2.zones],
    cattle: [...cattle, ...farm2.cattle],
    collars: [...collars, ...farm2.collars],
    collarAssignments: createStarterAssignments(),
    alerts: [...alerts, ...farm2.alerts],
    records,
    followups,
    auditLogs: [...auditLogs, ...farm2.auditLogs],
  };
}

function createExtraDemoDevices() {
  const now = isoNow();
  return [
    {
      id: "CLR-4820", farmId: "farm-1", cattleId: null, earTag: "", animalName: "", online: true,
      batteryPct: 96, solarStatus: "Charging (Barn Shelf)", solarMw: 180, signalRssi: -74, signalQuality: "Strong",
      networkType: "LoRaWAN (Simulated)", firmwareVersion: "v3.4.2", latestFirmware: "v3.4.2", firmwareStatus: "up_to_date",
      lastHeartbeat: isoOffsetMins(-6), deviceType: "GPS Collar", model: "HG-Solar Pro v3",
      provider: "LoRaWAN Gateway (Demo)", connectionMethod: "qr_code", connectionStatus: "unassigned",
      reportingIntervalMin: 30, lastLocationAt: isoOffsetMins(-6), lastSyncAt: isoOffsetMins(-6),
      sensorStatus: { gps: "Standby (Barn)", accelerometer: "Idle", tamper: "Closed / Intact", solar: "Trickle Charging" },
      connectionHistory: [
        { ts: isoOffsetMins(-6), event: "Spare collar checked in — ready to assign (Simulated)", level: "ok" },
        { ts: isoOffsetMins(-12960), event: "Unassigned from HG-121 Briar after battery check", level: "info" },
      ],
      isSimulated: true, version: 1, updatedAt: now,
    },
    {
      id: "CLR-4821", farmId: "farm-1", cattleId: null, earTag: "", animalName: "", online: false,
      batteryPct: 88, solarStatus: "Ready (Unpaired)", solarMw: 0, signalRssi: -68, signalQuality: "Strong",
      networkType: "Bluetooth LE (Simulated)", firmwareVersion: "v3.4.2", latestFirmware: "v3.4.2", firmwareStatus: "up_to_date",
      lastHeartbeat: isoOffsetMins(-2), deviceType: "GPS Collar", model: "HG-Solar Pro v3",
      provider: "Bluetooth LE Local (Demo)", connectionMethod: "bluetooth", connectionStatus: "available",
      reportingIntervalMin: 15, lastLocationAt: isoOffsetMins(-2), lastSyncAt: isoOffsetMins(-2),
      sensorStatus: { gps: "Awaiting pairing", accelerometer: "Standby", tamper: "Closed / Intact", solar: "Ready" },
      connectionHistory: [
        { ts: isoOffsetMins(-2), event: "Discovered nearby via demo Bluetooth scan — ready to connect", level: "info" },
      ],
      isSimulated: true, version: 1, updatedAt: now,
    },
    {
      id: "EAR-9104", farmId: "farm-1", cattleId: "c-109", earTag: "HG-109", animalName: "Buttercup", online: true,
      batteryPct: 84, solarStatus: "Internal Cell (3-yr)", solarMw: 0, signalRssi: -81, signalQuality: "Strong",
      networkType: "NB-IoT / UHF (Simulated)", firmwareVersion: "v2.1.4", latestFirmware: "v2.1.4", firmwareStatus: "up_to_date",
      lastHeartbeat: isoOffsetMins(-4), deviceType: "Smart Ear Tag", model: "HG-BioTag Temp + Rumin",
      provider: "Cellular NB-IoT Gateway (Demo)", connectionMethod: "device_id", connectionStatus: "connected",
      reportingIntervalMin: 10, lastLocationAt: isoOffsetMins(-4), lastSyncAt: isoOffsetMins(-4),
      sensorStatus: { gps: "Zone Gateway Triangulated", accelerometer: "Active (Simulated)", temperature: "39.4 °C (Elevated Sim)", tamper: "N/A" },
      connectionHistory: [
        { ts: isoOffsetMins(-4), event: "Ear-tag rumination & temperature telemetry synced (Simulated)", level: "ok" },
        { ts: isoOffsetMins(-120), event: "Elevated ear-canal temperature trend flagged (Simulated)", level: "warning" },
      ],
      isSimulated: true, version: 1, updatedAt: now,
    },
  ];
}

function createStarterAssignments() {
  return [
    { id: "ca-1", farmId: "farm-1", collarId: "CLR-4801", action: "assigned", fromCattleId: null, fromLabel: "Unassigned", toCattleId: "c-104", toLabel: "HG-104 Clover", changedBy: "Claire Henderson", changedRole: "owner", notes: "Initial spring pasture collar fitting.", createdAt: isoOffsetMins(-64800) },
    { id: "ca-2", farmId: "farm-1", collarId: "CLR-4820", action: "unassigned", fromCattleId: "c-121", fromLabel: "HG-121 Briar", toCattleId: null, toLabel: "Unassigned", changedBy: "Claire Henderson", changedRole: "owner", notes: "Swapped to spare shelf after battery pack inspection.", createdAt: isoOffsetMins(-12960) },
    { id: "ca-3", farmId: "farm-1", collarId: "EAR-9104", action: "assigned", fromCattleId: null, fromLabel: "Unassigned", toCattleId: "c-109", toLabel: "HG-109 Buttercup", changedBy: "Dr. Priya Nair, DVM", changedRole: "vet", notes: "Fitted smart ear-tag sensor for sick-pen recovery monitoring.", createdAt: isoOffsetMins(-2880) },
  ];
}

function hydrateDeviceFields(db) {
  let changed = false;
  if (!Array.isArray(db.collarAssignments)) {
    db.collarAssignments = createStarterAssignments();
    changed = true;
  }
  for (const cl of db.collars || []) {
    if (!cl.connectionStatus) {
      const isTamper = cl.id === "CLR-4803";
      cl.deviceType = cl.deviceType || "GPS Collar";
      cl.model = cl.model || "HG-Solar Pro v3";
      cl.provider = cl.provider || "LoRaWAN Gateway (Demo)";
      cl.connectionMethod = cl.connectionMethod || "provider_lora";
      cl.connectionStatus = !cl.online ? "offline" : !cl.cattleId ? "unassigned" : isTamper ? "needs_attention" : cl.batteryPct <= 20 ? "low_battery" : "connected";
      cl.reportingIntervalMin = cl.reportingIntervalMin || 15;
      cl.lastLocationAt = cl.lastLocationAt || cl.lastHeartbeat;
      cl.lastSyncAt = cl.lastSyncAt || cl.lastHeartbeat;
      cl.sensorStatus = cl.sensorStatus || {
        gps: cl.online ? "Simulated 3D Fix" : "No Fix (Offline)",
        accelerometer: cl.online ? "Active (Simulated)" : "Offline",
        tamper: isTamper ? "Strap Tension Alert (Simulated)" : "Closed / Intact",
        solar: cl.solarStatus || "Charging",
      };
      cl.connectionHistory = cl.connectionHistory || [
        { ts: cl.lastHeartbeat || isoNow(), event: "Telemetry synced (Simulated)", level: cl.online ? "ok" : "warning" },
      ];
      cl.isSimulated = cl.isSimulated !== false;
      changed = true;
    }
  }
  if ((db.farms || []).some((f) => f.id === "farm-1")) {
    const existingIds = new Set((db.collars || []).map((c) => c.id));
    for (const extra of createExtraDemoDevices()) {
      if (!existingIds.has(extra.id)) {
        db.collars.push(extra);
        changed = true;
      }
    }
  }
  return changed;
}

function loadDb() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (hydrateDeviceFields(parsed)) saveDb(parsed);
      return parsed;
    }
  } catch {}
  const fresh = createInitialDb();
  saveDb(fresh);
  return fresh;
}

function saveDb(db) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch {}
}

function pubUser(u) {
  if (!u) return null;
  return {
    id: u.id, email: u.email, name: u.name, role: u.role,
    activeFarmId: u.activeFarmId, onboardingComplete: Boolean(u.onboardingComplete),
    createdAt: u.createdAt, permissions: { ...(ROLE_PERMISSIONS[u.role] || ROLE_PERMISSIONS.worker) },
  };
}

function addAudit(db, farmId, user, action, targetType, targetLabel, details = "") {
  db.auditLogs.unshift({
    id: uid("aud"), farmId, userName: user.name, userRole: user.role,
    action, targetType, targetLabel, details, createdAt: isoNow(),
  });
}

function throwApi(status, message, extra = {}) {
  const err = new Error(message);
  err.status = status;
  err.data = { error: message, ...extra };
  err.isOffline = false;
  throw err;
}

export async function handleLocalDemoRequest(rawPath, { method = "GET", body = null } = {}) {
  const db = loadDb();
  const [pathname, qs] = rawPath.split("?");
  const path = pathname.replace(/\/+$/, "");
  const params = new URLSearchParams(qs || "");
  const payload = body || {};

  const currentUserRow = db.users.find((u) => u.id === db.sessionUserId) || null;
  const currentUser = pubUser(currentUserRow);
  const requireUser = () => {
    if (!currentUserRow) throwApi(401, "Sign in required to access HerdGuard.");
    return currentUser;
  };
  const requirePerm = (perm, msg) => {
    const u = requireUser();
    if (!u.permissions[perm]) throwApi(403, msg || `Your role (${u.role}) does not have permission for this action.`);
    return u;
  };

  if (method === "GET" && path === "/api/auth/me") {
    return {
      user: currentUser,
      demoMode: true,
      standaloneDemo: true,
      demoAccounts: db.users.slice(0, 3).map((u) => ({ email: u.email, name: u.name, role: u.role })),
    };
  }

  if (method === "POST" && path === "/api/auth/demo-login") {
    const map = { owner: "u-owner", worker: "u-worker", vet: "u-vet" };
    const u = db.users.find((x) => x.id === map[payload.role]);
    if (!u) throwApi(400, "Invalid demo role.");
    db.sessionUserId = u.id;
    saveDb(db);
    return { user: pubUser(u), message: `Signed into ${u.role} demo account (${u.name}).` };
  }

  if (method === "POST" && path === "/api/auth/register") {
    const email = String(payload.email || "").trim().toLowerCase();
    const name = String(payload.name || "").trim();
    const password = String(payload.password || "");
    const role = ["owner", "worker", "vet"].includes(payload.role) ? payload.role : "owner";
    if (!email.includes("@") || name.length < 2) throwApi(400, "Valid full name and email address are required.");
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      throwApi(400, "Password must be at least 8 characters with letters and numbers.");
    }
    if (db.users.some((u) => u.email.toLowerCase() === email)) {
      throwApi(409, "An account with this email already exists.");
    }
    const salt = uid("s");
    const pwHash = await hashPasswordLocal(password, salt);
    const u = { id: uid("u"), email, name, role, activeFarmId: null, onboardingComplete: false, createdAt: isoNow(), pwHash, pwSalt: salt };
    db.users.push(u);
    db.sessionUserId = u.id;
    saveDb(db);
    return { user: pubUser(u), message: "Account created. Let's set up your farm." };
  }

  if (method === "POST" && path === "/api/auth/login") {
    const email = String(payload.email || "").trim().toLowerCase();
    const password = String(payload.password || "");
    const u = db.users.find((x) => x.email.toLowerCase() === email);
    if (!u || !u.pwHash) {
      throwApi(401, "Use one of the Demo Role buttons below, or sign in with an account you created.");
    }
    const check = await hashPasswordLocal(password, u.pwSalt);
    if (check !== u.pwHash) throwApi(401, "Incorrect email or password.");
    db.sessionUserId = u.id;
    saveDb(db);
    return { user: pubUser(u), message: `Welcome back, ${u.name}.` };
  }

  if (method === "POST" && path === "/api/auth/logout") {
    db.sessionUserId = null;
    saveDb(db);
    return { ok: true };
  }

  if (method === "POST" && path === "/api/auth/forgot-password") {
    const email = String(payload.email || "").trim().toLowerCase();
    const code = String(100000 + Math.floor(Math.random() * 900000));
    db.resetCodes[email] = { code, exp: Date.now() + 15 * 60000 };
    saveDb(db);
    return { ok: true, message: "Generated a 6-digit demo password reset code.", demoResetCode: code };
  }

  if (method === "POST" && path === "/api/auth/reset-password") {
    const email = String(payload.email || "").trim().toLowerCase();
    const entry = db.resetCodes[email];
    const u = db.users.find((x) => x.email.toLowerCase() === email);
    if (!entry || entry.code !== String(payload.code || "").trim() || !u) {
      throwApi(400, "Invalid or expired reset code.");
    }
    const salt = uid("s");
    u.pwSalt = salt;
    u.pwHash = await hashPasswordLocal(String(payload.newPassword || ""), salt);
    delete db.resetCodes[email];
    saveDb(db);
    return { ok: true, message: "Password updated. You can now sign in." };
  }

  // Authenticated routes
  const user = requireUser();

  if (method === "GET" && path === "/api/bootstrap") {
    const myFarms = db.farms.filter((f) =>
      f.createdBy === user.id || db.team.some((m) => m.farmId === f.id && (m.userId === user.id || m.email.toLowerCase() === user.email.toLowerCase()))
    );
    const reqFid = params.get("farmId") || currentUserRow.activeFarmId;
    const activeFarm = myFarms.find((f) => f.id === reqFid) || myFarms[0] || null;
    if (activeFarm) {
      currentUserRow.activeFarmId = activeFarm.id;
      saveDb(db);
    }
    const fid = activeFarm ? activeFarm.id : null;
    return {
      user: pubUser(currentUserRow),
      farms: myFarms,
      activeFarm,
      cattle: fid ? db.cattle.filter((c) => c.farmId === fid) : [],
      collars: fid ? db.collars.filter((c) => c.farmId === fid) : [],
      collarAssignments: fid ? (db.collarAssignments || []).filter((a) => a.farmId === fid).slice(0, 100) : [],
      alerts: fid ? db.alerts.filter((a) => a.farmId === fid) : [],
      zones: fid ? db.zones.filter((z) => z.farmId === fid) : [],
      records: fid ? db.records.filter((r) => r.farmId === fid) : [],
      followups: fid ? db.followups.filter((f) => f.farmId === fid) : [],
      team: fid ? db.team.filter((m) => m.farmId === fid) : [],
      auditLogs: fid ? db.auditLogs.filter((a) => a.farmId === fid).slice(0, 80) : [],
      serverTime: isoNow(),
      demoMode: true,
      standaloneDemo: true,
    };
  }

  if (method === "POST" && path === "/api/farms") {
    if (payload.joinDemoFarm) {
      if (!db.team.some((m) => m.farmId === "farm-1" && m.userId === user.id)) {
        db.team.push({ id: uid("fm"), farmId: "farm-1", userId: user.id, email: user.email, name: user.name, role: user.role, status: "active", invitedAt: isoNow() });
      }
      currentUserRow.activeFarmId = "farm-1";
      currentUserRow.onboardingComplete = true;
      saveDb(db);
      return { farmId: "farm-1", message: "Joined Meadowbrook Ridge demo farm." };
    }
    const fid = uid("farm");
    const notifs = defaultNotifications();
    if (payload.notifications) {
      ["inApp", "push", "sms", "phone"].forEach((k) => {
        if (k in payload.notifications) notifs.channels[k].enabled = Boolean(payload.notifications[k]);
      });
    }
    const farm = {
      id: fid, name: payload.name, location: payload.location,
      centerLat: Number(payload.centerLat || 44.9182), centerLng: Number(payload.centerLng || -123.1452),
      herdSize: Number(payload.herdSize || 12), units: payload.units || "metric",
      notifications: notifs, integrations: defaultIntegrations(),
      weather: { tempC: 25.2, humidityPct: 54, thi: 73, condition: "Partly Cloudy (Simulated)", heatStressRisk: "Low–Moderate (THI 73)", source: "Simulated Weather Feed" },
      createdBy: user.id, createdAt: isoNow(), version: 1,
    };
    db.farms.push(farm);
    db.team.push({ id: uid("fm"), farmId: fid, userId: user.id, email: user.email, name: user.name, role: user.role, status: "active", invitedAt: isoNow() });
    const starter = buildStarterFarmEntities(fid, farm.name, farm.centerLat, farm.centerLng, farm.herdSize, user.name);
    db.zones.push(...starter.zones);
    db.cattle.push(...starter.cattle);
    db.collars.push(...starter.collars);
    db.alerts.push(...starter.alerts);
    db.auditLogs.unshift(...starter.auditLogs);
    currentUserRow.activeFarmId = fid;
    currentUserRow.onboardingComplete = true;
    saveDb(db);
    return { farm, message: `${farm.name} is ready with simulated demo telemetry.` };
  }

  if (method === "POST" && /^\/api\/farms\/[^/]+\/select$/.test(path)) {
    const fid = path.split("/")[3];
    currentUserRow.activeFarmId = fid;
    currentUserRow.onboardingComplete = true;
    saveDb(db);
    return { activeFarmId: fid };
  }

  if (method === "PATCH" && /^\/api\/farms\/[^/]+$/.test(path)) {
    requirePerm("manage_farm_settings", "Only Farm Owners can update farm settings.");
    const fid = path.split("/")[3];
    const farm = db.farms.find((f) => f.id === fid);
    if (!farm) throwApi(404, "Farm not found.");
    Object.assign(farm, payload, { version: (farm.version || 1) + 1 });
    addAudit(db, fid, user, "Updated Farm Settings", "farm", farm.name, `Units: ${farm.units}`);
    saveDb(db);
    return { farm };
  }

  if (method === "PATCH" && /^\/api\/alerts\/[^/]+$/.test(path)) {
    requirePerm("acknowledge_alerts");
    const aid = path.split("/")[3];
    const alert = db.alerts.find((a) => a.id === aid);
    if (!alert) throwApi(404, "Alert not found.");
    if (payload.expectedVersion !== undefined && !payload.force && Number(payload.expectedVersion) !== Number(alert.version)) {
      throwApi(409, "Sync conflict detected on alert.", {
        conflict: { entityType: "alert", targetId: aid, label: alert.title, serverVersion: alert.version, serverRecord: { ...alert }, localPayload: payload },
      });
    }
    if (payload.status) alert.status = payload.status;
    if (payload.assignedTo !== undefined) alert.assignedTo = payload.assignedTo;
    if (payload.assignedNote !== undefined) alert.assignedNote = payload.assignedNote;
    if (alert.status !== "active") {
      alert.acknowledgedBy = user.name;
      alert.acknowledgedAt = isoNow();
    }
    alert.version += 1;
    alert.updatedAt = isoNow();
    addAudit(db, alert.farmId, user, `Alert ${alert.status}`, "alert", `${alert.earTag || ""} ${alert.title}`.trim());
    saveDb(db);
    return { alert };
  }

  if (method === "PATCH" && /^\/api\/cattle\/[^/]+$/.test(path)) {
    const cid = path.split("/")[3];
    const cow = db.cattle.find((c) => c.id === cid);
    if (!cow) throwApi(404, "Animal not found.");
    const nonNote = Object.keys(payload).filter((k) => !["notes", "expectedVersion", "force"].includes(k));
    if (nonNote.length > 0) requirePerm("edit_animal_profile", "Only Owners and Veterinarians can edit animal profile details.");
    if (payload.expectedVersion !== undefined && !payload.force && Number(payload.expectedVersion) !== Number(cow.version)) {
      throwApi(409, "Sync conflict detected on animal profile.", {
        conflict: { entityType: "cattle", targetId: cid, label: `${cow.earTag} ${cow.name}`, serverVersion: cow.version, serverRecord: { ...cow }, localPayload: payload },
      });
    }
    ["groupName", "status", "weightKg", "milkYieldL", "notes", "photoData"].forEach((k) => {
      if (payload[k] !== undefined) cow[k] = payload[k];
    });
    cow.version += 1;
    cow.updatedAt = isoNow();
    addAudit(db, cow.farmId, user, "Updated Animal Profile", "cattle", `${cow.earTag} ${cow.name}`, `Group: ${cow.groupName}`);
    saveDb(db);
    return { animal: cow };
  }

  if (method === "POST" && path === "/api/cattle") {
    requirePerm("edit_animal_profile");
    const fid = payload.farmId || currentUserRow.activeFarmId;
    const farm = db.farms.find((f) => f.id === fid);
    const cid = uid("c");
    const collarId = payload.collarId || `CLR-${Math.floor(5000 + Math.random() * 4000)}`;
    const lat = Number(((farm ? farm.centerLat : 44.9182) + (Math.random() - 0.5) * 0.002).toFixed(6));
    const lng = Number(((farm ? farm.centerLng : -123.1452) + (Math.random() - 0.5) * 0.002).toFixed(6));
    const cow = {
      id: cid, farmId: fid, earTag: String(payload.earTag || "").toUpperCase(), name: payload.name, collarId,
      breed: payload.breed || "Holstein", dob: dateOffset(-(Number(payload.ageMonths || 28) * 30)),
      ageMonths: Number(payload.ageMonths || 28), sex: "Female", sire: payload.sire || "Unknown Sire",
      dam: payload.dam || "Unknown Dam", groupName: payload.groupName || "Lactating Cows", status: "healthy",
      weightKg: Number(payload.weightKg || 540), milkYieldL: 0, lat, lng, heading: 90, speedKmh: 1.0,
      zoneName: "North Meadow Perimeter", lastSeen: isoNow(), photoData: "",
      activity: { today: { grazing: 8.4, rumination: 7.6, walking: 2.3, standing: 2.5, lying: 3.2 }, baseline: { grazing: 8.4, rumination: 7.6, walking: 2.3, standing: 2.5, lying: 3.2 }, currentState: "Grazing" },
      healthIndicators: [], repro: { status: "Open / Cycling", estrusAlert: false, pregResult: "Open", calvingAlert: false },
      trails: makeTrails(lat, lng, db.cattle.length + 1), notes: "", version: 1, updatedAt: isoNow(),
    };
    db.cattle.push(cow);
    const nowTs = isoNow();
    db.collars.push({
      id: collarId, farmId: fid, cattleId: cid, earTag: cow.earTag, animalName: cow.name, online: true,
      batteryPct: 96, solarStatus: "Charging (Sun)", solarMw: 320, signalRssi: -80, signalQuality: "Strong",
      networkType: "LoRaWAN (Simulated)", firmwareVersion: "v3.4.2", latestFirmware: "v3.4.2",
      firmwareStatus: "up_to_date", lastHeartbeat: nowTs, deviceType: "GPS Collar", model: "HG-Solar Pro v3",
      provider: "LoRaWAN Gateway (Demo)", connectionMethod: "device_id", connectionStatus: "connected",
      reportingIntervalMin: 15, lastLocationAt: nowTs, lastSyncAt: nowTs,
      sensorStatus: { gps: "Simulated 3D Fix", accelerometer: "Active (Simulated)", tamper: "Closed / Intact", solar: "Charging (Sun)" },
      connectionHistory: [{ ts: nowTs, event: "Paired with new animal profile (Simulated)", level: "ok" }],
      isSimulated: true, version: 1, updatedAt: nowTs,
    });
    addAudit(db, fid, user, "Registered New Animal", "cattle", `${cow.earTag} ${cow.name}`);
    saveDb(db);
    return { animal: cow };
  }

  if (method === "POST" && path === "/api/records") {
    if (CLINICAL_TYPES.has(payload.recordType) && !user.permissions.add_clinical_records) {
      throwApi(403, "Farm Workers cannot add clinical treatments, vaccinations, deworming, or pregnancy checks.");
    }
    const cow = db.cattle.find((c) => c.id === payload.cattleId);
    if (!cow) throwApi(404, "Animal not found.");
    const milkWd = Number(payload.milkWithdrawalDays || 0);
    const meatWd = Number(payload.meatWithdrawalDays || 0);
    const rec = {
      id: uid("hr"), farmId: cow.farmId, cattleId: cow.id, earTag: cow.earTag, animalName: cow.name,
      recordType: payload.recordType, title: payload.title, details: payload.details || "",
      medication: payload.medication || "", dosage: payload.dosage || "",
      milkWithdrawalDays: milkWd, meatWithdrawalDays: meatWd,
      milkWithdrawalUntil: milkWd > 0 ? dateOffset(milkWd) : "",
      meatWithdrawalUntil: meatWd > 0 ? dateOffset(meatWd) : "",
      milkYieldL: payload.milkYieldL ? Number(payload.milkYieldL) : null,
      sireId: payload.sireId || "", pregResult: payload.pregResult || "", expectedDueDate: payload.expectedDueDate || "",
      recordedBy: user.name, recordedRole: user.role, recordedAt: isoNow(), version: 1, updatedAt: isoNow(),
    };
    db.records.unshift(rec);
    if (rec.recordType === "milk_yield" && rec.milkYieldL) cow.milkYieldL = rec.milkYieldL;
    if (rec.recordType === "breeding") {
      cow.repro.status = "Bred — Awaiting Check";
      cow.repro.estrusAlert = false;
      cow.repro.lastBreedingDate = dateOffset(0);
      if (rec.sireId) cow.repro.sireId = rec.sireId;
      cow.repro.expectedDueDate = rec.expectedDueDate || dateOffset(283);
      cow.repro.dryOffDate = dateOffset(223);
    } else if (rec.recordType === "calving") {
      cow.repro.status = "Post-Partum / Fresh";
      cow.repro.calvingAlert = false;
    }
    addAudit(db, cow.farmId, user, `Added ${rec.recordType} Record`, "cattle", `${cow.earTag} ${cow.name}`, rec.title);
    saveDb(db);
    return { record: rec };
  }

  if (method === "PATCH" && /^\/api\/records\/[^/]+$/.test(path)) {
    requirePerm("edit_records");
    const rid = path.split("/")[3];
    const rec = db.records.find((r) => r.id === rid);
    if (!rec) throwApi(404, "Record not found.");
    Object.assign(rec, payload, { version: rec.version + 1, updatedAt: isoNow() });
    saveDb(db);
    return { record: rec };
  }

  if (method === "DELETE" && /^\/api\/records\/[^/]+$/.test(path)) {
    requirePerm("delete_records");
    const rid = path.split("/")[3];
    db.records = db.records.filter((r) => r.id !== rid);
    saveDb(db);
    return { deleted: rid };
  }

  if (method === "POST" && path === "/api/followups") {
    const cow = payload.cattleId ? db.cattle.find((c) => c.id === payload.cattleId) : null;
    const fu = {
      id: uid("fu"), farmId: payload.farmId || currentUserRow.activeFarmId,
      cattleId: payload.cattleId || null, earTag: cow ? cow.earTag : "", animalName: cow ? cow.name : "",
      alertId: payload.alertId || "", title: payload.title, assignedTo: payload.assignedTo,
      dueDate: payload.dueDate || dateOffset(0), priority: payload.priority || "normal", status: "open",
      notes: payload.notes || "", createdBy: user.name, createdAt: isoNow(), updatedAt: isoNow(),
    };
    db.followups.unshift(fu);
    addAudit(db, fu.farmId, user, "Assigned Follow-up", "followup", fu.title, `Assigned to ${fu.assignedTo}`);
    saveDb(db);
    return { followup: fu };
  }

  if (method === "PATCH" && /^\/api\/followups\/[^/]+$/.test(path)) {
    const fuid = path.split("/")[3];
    const fu = db.followups.find((f) => f.id === fuid);
    if (!fu) throwApi(404, "Follow-up not found.");
    Object.assign(fu, payload, { updatedAt: isoNow() });
    saveDb(db);
    return { followup: fu };
  }

  if (method === "POST" && path === "/api/zones") {
    requirePerm("manage_zones");
    const colors = { geofence: "#24553B", keep_out: "#B42318", water_point: "#1D5A6E", scheduled_paddock: "#B87D28" };
    const z = {
      id: uid("z"), farmId: payload.farmId || currentUserRow.activeFarmId, name: payload.name,
      zoneType: payload.zoneType || "geofence", polygon: payload.polygon || [], active: payload.active !== false,
      schedule: payload.schedule || { enabled: false, days: [], startTime: "06:00", endTime: "18:00" },
      alertSettings: payload.alertSettings || { severity: "critical", channels: ["inApp"] },
      color: colors[payload.zoneType] || "#24553B", areaHa: polygonAreaHa(payload.polygon),
      createdBy: user.name, version: 1, updatedAt: isoNow(),
    };
    db.zones.push(z);
    addAudit(db, z.farmId, user, "Created Virtual Zone", "zone", z.name);
    saveDb(db);
    return { zone: z };
  }

  if (method === "PATCH" && /^\/api\/zones\/[^/]+$/.test(path)) {
    requirePerm("manage_zones");
    const zid = path.split("/")[3];
    const z = db.zones.find((x) => x.id === zid);
    if (!z) throwApi(404, "Zone not found.");
    Object.assign(z, payload, { version: z.version + 1, updatedAt: isoNow() });
    if (payload.polygon) z.areaHa = polygonAreaHa(payload.polygon);
    addAudit(db, z.farmId, user, "Updated Virtual Zone", "zone", z.name);
    saveDb(db);
    return { zone: z };
  }

  if (method === "DELETE" && /^\/api\/zones\/[^/]+$/.test(path)) {
    requirePerm("delete_zones");
    const zid = path.split("/")[3];
    db.zones = db.zones.filter((x) => x.id !== zid);
    saveDb(db);
    return { deleted: zid };
  }

  if (method === "POST" && path === "/api/devices/connect") {
    requirePerm("manage_devices", "Only Owners and Veterinarians can pair or connect collar devices.");
    const fid = payload.farmId || currentUserRow.activeFarmId;
    const deviceId = String(payload.deviceId || "").trim().toUpperCase();
    if (deviceId.length < 4 || !/^[A-Z0-9_-]+$/.test(deviceId)) {
      throwApi(400, "Enter a valid Device / Collar ID (at least 4 letters, numbers, or hyphens).");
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
      const cow = db.cattle.find((c) => c.id === cattleId && c.farmId === fid);
      if (!cow) throwApi(404, "Selected animal not found on this farm.");
      earTag = cow.earTag;
      animalName = cow.name;
      if (deviceType === "GPS Collar") {
        cow.collarId = deviceId;
        cow.version += 1;
        cow.updatedAt = isoNow();
      }
    }

    const nowTs = isoNow();
    const connStatus = cattleId ? "connected" : "unassigned";
    const sensors = {
      gps: deviceType.includes("Ear") ? "Zone Gateway Triangulated" : "Simulated 3D Fix",
      accelerometer: "Active (Simulated)",
      tamper: deviceType.includes("Ear") || deviceType.includes("Bolus") ? "N/A" : "Closed / Intact",
      solar: deviceType.includes("Ear") || deviceType.includes("Bolus") ? "Internal Cell (3-yr)" : "Charging (Demo)",
    };
    const newEvt = {
      ts: nowTs,
      event: `Connected via ${connMethod.replace(/_/g, " ")} (Demo simulated pairing — no live hardware verified)`,
      level: "ok",
    };

    let dev = db.collars.find((x) => x.id === deviceId);
    if (dev) {
      Object.assign(dev, {
        farmId: fid, cattleId, earTag, animalName, online: true,
        deviceType, model, provider, networkType: netType,
        connectionMethod: connMethod, connectionStatus: connStatus,
        reportingIntervalMin: intervalMin, lastHeartbeat: nowTs,
        lastLocationAt: nowTs, lastSyncAt: nowTs, sensorStatus: sensors,
        connectionHistory: [newEvt, ...(dev.connectionHistory || []).slice(0, 14)],
        isSimulated: true, version: (dev.version || 1) + 1, updatedAt: nowTs,
      });
    } else {
      dev = {
        id: deviceId, farmId: fid, cattleId, earTag, animalName, online: true,
        batteryPct: 94, solarStatus: sensors.solar, solarMw: sensors.solar.includes("Cell") ? 0 : 270,
        signalRssi: -78, signalQuality: "Strong", networkType: netType,
        firmwareVersion: "v3.4.2", latestFirmware: "v3.4.2", firmwareStatus: "up_to_date",
        lastHeartbeat: nowTs, deviceType, model, provider, connectionMethod: connMethod,
        connectionStatus: connStatus, reportingIntervalMin: intervalMin,
        lastLocationAt: nowTs, lastSyncAt: nowTs, sensorStatus: sensors,
        connectionHistory: [newEvt], isSimulated: true, version: 1, updatedAt: nowTs,
      };
      db.collars.push(dev);
    }

    const toLabel = cattleId ? `${earTag} ${animalName}`.trim() : "Unassigned";
    const assignment = {
      id: uid("ca"), farmId: fid, collarId: deviceId, action: cattleId ? "assigned" : "paired",
      fromCattleId: null, fromLabel: "New / Available", toCattleId: cattleId, toLabel,
      changedBy: user.name, changedRole: user.role,
      notes: String(payload.notes || `Paired via ${connMethod.replace(/_/g, " ")} (Demo simulated).`),
      createdAt: nowTs,
    };
    db.collarAssignments.unshift(assignment);
    addAudit(db, fid, user, "Connected Device (Demo)", "collar", deviceId, `${deviceType} via ${connMethod} -> ${toLabel}`);
    saveDb(db);
    return { device: dev, assignment };
  }

  if (method === "POST" && /^\/api\/devices\/[^/]+\/assign$/.test(path)) {
    requirePerm("manage_devices", "Only Owners and Veterinarians can assign, move, or unassign collars.");
    const deviceId = path.split("/")[3];
    const dev = db.collars.find((x) => x.id === deviceId);
    if (!dev) throwApi(404, "Device not found.");
    const fid = dev.farmId;
    const targetCattleId = payload.cattleId || null;
    const notes = String(payload.notes || "").trim();
    const nowTs = isoNow();

    const oldCid = dev.cattleId || null;
    const oldLabel = oldCid ? `${dev.earTag} ${dev.animalName}`.trim() : "Unassigned";
    let newEar = "";
    let newName = "";
    let newLabel = "Unassigned";

    if (targetCattleId) {
      const targetCow = db.cattle.find((c) => c.id === targetCattleId && c.farmId === fid);
      if (!targetCow) throwApi(404, "Target animal not found.");
      newEar = targetCow.earTag;
      newName = targetCow.name;
      newLabel = `${newEar} ${newName}`;
      if (dev.deviceType === "GPS Collar") {
        db.collars.filter((pc) => pc.farmId === fid && pc.cattleId === targetCattleId && pc.id !== deviceId && pc.deviceType === "GPS Collar").forEach((pc) => {
          pc.cattleId = null;
          pc.earTag = "";
          pc.animalName = "";
          pc.connectionStatus = "unassigned";
          pc.connectionHistory = [{ ts: nowTs, event: `Unassigned from ${newLabel} (replaced by ${deviceId})`, level: "info" }, ...(pc.connectionHistory || []).slice(0, 14)];
          pc.version = (pc.version || 1) + 1;
          pc.updatedAt = nowTs;
          db.collarAssignments.unshift({
            id: uid("ca"), farmId: fid, collarId: pc.id, action: "unassigned",
            fromCattleId: targetCattleId, fromLabel: newLabel, toCattleId: null, toLabel: "Unassigned",
            changedBy: user.name, changedRole: user.role, notes: `Replaced by collar ${deviceId}.`, createdAt: nowTs,
          });
        });
      }
    }

    if (oldCid && oldCid !== targetCattleId && dev.deviceType === "GPS Collar") {
      const oldCow = db.cattle.find((c) => c.id === oldCid && c.collarId === deviceId);
      if (oldCow) { oldCow.collarId = "UNASSIGNED"; oldCow.version += 1; oldCow.updatedAt = nowTs; }
    }
    if (targetCattleId && dev.deviceType === "GPS Collar") {
      const targetCow = db.cattle.find((c) => c.id === targetCattleId);
      if (targetCow) { targetCow.collarId = deviceId; targetCow.version += 1; targetCow.updatedAt = nowTs; }
    }

    const action = targetCattleId && oldCid ? "moved" : targetCattleId ? "assigned" : "unassigned";
    const wasAvailable = dev.connectionStatus === "available";
    if (wasAvailable) dev.online = true;
    const newStatus = !dev.online ? "offline" : !targetCattleId ? "unassigned" : dev.batteryPct <= 20 ? "low_battery" : "connected";

    dev.cattleId = targetCattleId;
    dev.earTag = newEar;
    dev.animalName = newName;
    dev.connectionStatus = newStatus;
    dev.lastSyncAt = nowTs;
    dev.connectionHistory = [{ ts: nowTs, event: `Collar ${action}: ${oldLabel} -> ${newLabel}`, level: "info" }, ...(dev.connectionHistory || []).slice(0, 14)];
    dev.version = (dev.version || 1) + 1;
    dev.updatedAt = nowTs;

    const assignment = {
      id: uid("ca"), farmId: fid, collarId: deviceId, action,
      fromCattleId: oldCid, fromLabel: oldLabel, toCattleId: targetCattleId, toLabel: newLabel,
      changedBy: user.name, changedRole: user.role, notes, createdAt: nowTs,
    };
    db.collarAssignments.unshift(assignment);
    addAudit(db, fid, user, `Device ${action}`, "collar", deviceId, `${oldLabel} -> ${newLabel}`);
    saveDb(db);
    return { device: dev, assignment };
  }

  if (method === "PATCH" && /^\/api\/devices\/[^/]+$/.test(path)) {
    requirePerm("manage_devices", "Only Owners and Veterinarians can update device settings or run diagnostic pings.");
    const deviceId = path.split("/")[3];
    const dev = db.collars.find((x) => x.id === deviceId);
    if (!dev) throwApi(404, "Device not found.");
    const nowTs = isoNow();
    const interval = Number(payload.reportingIntervalMin ?? dev.reportingIntervalMin ?? 15);
    if (![5, 10, 15, 30, 60].includes(interval)) {
      throwApi(400, "Reporting interval must be 5, 10, 15, 30, or 60 minutes.");
    }
    const hist = [...(dev.connectionHistory || [])];
    const sensors = { ...(dev.sensorStatus || {}) };

    if (payload.ping) {
      if (!dev.online) {
        hist.unshift({ ts: nowTs, event: "Diagnostic ping timed out — device unreachable (Simulated)", level: "warning" });
      } else {
        dev.lastHeartbeat = nowTs;
        dev.lastLocationAt = nowTs;
        hist.unshift({ ts: nowTs, event: "Diagnostic ping acknowledged — sensors nominal (Simulated)", level: "ok" });
      }
    } else if (payload.clearAttention && dev.connectionStatus === "needs_attention") {
      dev.connectionStatus = dev.cattleId ? "connected" : "unassigned";
      sensors.tamper = "Closed / Intact (Checked)";
      hist.unshift({ ts: nowTs, event: `Attention flag cleared after physical check by ${user.name}`, level: "ok" });
    } else if (interval !== dev.reportingIntervalMin) {
      hist.unshift({ ts: nowTs, event: `Location reporting interval set to every ${interval} min (Simulated)`, level: "info" });
    }

    dev.reportingIntervalMin = interval;
    dev.lastSyncAt = nowTs;
    dev.sensorStatus = sensors;
    dev.connectionHistory = hist.slice(0, 15);
    dev.version = (dev.version || 1) + 1;
    dev.updatedAt = nowTs;
    addAudit(db, dev.farmId, user, "Updated Device Settings", "collar", deviceId, `Interval: ${interval}m, Status: ${dev.connectionStatus}`);
    saveDb(db);
    return { device: dev };
  }

  if (method === "POST" && path === "/api/collars/firmware") {
    requirePerm("manage_firmware");
    const updated = [];
    const skipped = [];
    for (const cid of payload.collarIds || []) {
      const cl = db.collars.find((x) => x.id === cid);
      if (!cl) continue;
      if (!cl.online || cl.batteryPct < 35) { skipped.push({ id: cid }); continue; }
      cl.firmwareStatus = payload.stage;
      if (payload.stage === "up_to_date") cl.firmwareVersion = cl.latestFirmware;
      updated.push(cl);
    }
    saveDb(db);
    return { updated, skipped };
  }

  if (method === "POST" && path === "/api/team") {
    requirePerm("manage_team");
    const m = { id: uid("fm"), farmId: payload.farmId || currentUserRow.activeFarmId, userId: null, email: payload.email, name: payload.name, role: payload.role, status: "invited", invitedAt: isoNow() };
    db.team.push(m);
    addAudit(db, m.farmId, user, "Invited Team Member", "team", m.name, `Role: ${m.role}`);
    saveDb(db);
    return { member: m };
  }

  if (method === "PATCH" && /^\/api\/team\/[^/]+$/.test(path)) {
    requirePerm("manage_team");
    const mid = path.split("/")[3];
    const m = db.team.find((x) => x.id === mid);
    if (!m) throwApi(404, "Member not found.");
    Object.assign(m, payload);
    saveDb(db);
    return { member: m };
  }

  if (method === "POST" && path === "/api/sync/simulate-conflict") {
    const cow = db.cattle.find((c) => c.id === payload.cattleId);
    if (!cow) throwApi(404, "Animal not found.");
    cow.notes = `[Server update by Veterinarian at ${new Date().toISOString().slice(11, 16)} UTC] Checked rumen motility and hydration.`;
    cow.version += 1;
    cow.updatedAt = isoNow();
    saveDb(db);
    return { animal: cow };
  }

  if (method === "POST" && path === "/api/sync") {
    const applied = [];
    const conflicts = [];
    const errors = [];
    for (const m of payload.mutations || []) {
      try {
        const p = { ...(m.payload || {}), force: Boolean(m.force) };
        if (m.expectedVersion !== undefined) p.expectedVersion = m.expectedVersion;
        if (m.action === "patch_cattle") {
          const r = await handleLocalDemoRequest(`/api/cattle/${m.targetId}`, { method: "PATCH", body: p });
          applied.push({ mutationId: m.id, result: r });
        } else if (m.action === "patch_alert") {
          const r = await handleLocalDemoRequest(`/api/alerts/${m.targetId}`, { method: "PATCH", body: p });
          applied.push({ mutationId: m.id, result: r });
        } else if (m.action === "create_record") {
          const r = await handleLocalDemoRequest("/api/records", { method: "POST", body: p });
          applied.push({ mutationId: m.id, result: r });
        }
      } catch (e) {
        if (e.status === 409 && e.data && e.data.conflict) {
          conflicts.push({ ...e.data.conflict, mutationId: m.id, action: m.action, queuedAt: m.queuedAt || "" });
        } else {
          errors.push({ mutationId: m.id, error: e.message });
        }
      }
    }
    return { applied, conflicts, errors, serverTime: isoNow() };
  }

  throwApi(404, `Endpoint not found: ${method} ${path}`);
}
