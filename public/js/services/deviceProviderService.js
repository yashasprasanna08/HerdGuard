/** Hardware protocol & collar provider integration registry.
 *
 * Cleanly separates physical device pairing & cloud gateway integrations from UI views.
 * Never embeds provider API secrets or credentials in client-side code — all live
 * provider credentials must be configured strictly on the backend server.
 */

export const CONNECTION_METHODS = [
  {
    id: "bluetooth",
    label: "Bluetooth LE (Nearby Collar)",
    shortLabel: "Bluetooth",
    badge: "Local Hardware / Demo",
    requiresServerSecret: false,
    description: "Pair a collar or smart ear-tag within ~15 m using Web Bluetooth, or run a clearly labeled demo scan.",
    protocolNote: "Uses navigator.bluetooth (Chrome/Edge over HTTPS) with fallback to Demo Simulated BLE Scan.",
    sampleIds: ["CLR-4821", "CLR-4902", "EAR-9110"],
  },
  {
    id: "qr_code",
    label: "QR Code / Collar Tag Label",
    shortLabel: "QR Code",
    badge: "Camera / Manual Fallback",
    requiresServerSecret: false,
    description: "Scan the QR code printed on the collar housing or enter the decoded tag string manually.",
    protocolNote: "Uses browser camera BarcodeDetector when available; falls back to manual QR payload entry.",
    sampleIds: ["CLR-4820", "CLR-4915", "BLS-7704"],
  },
  {
    id: "device_id",
    label: "Manual Device ID / DevEUI",
    shortLabel: "Device ID",
    badge: "Direct Entry",
    requiresServerSecret: false,
    description: "Type the printed collar ID, serial number, or 16-char LoRaWAN DevEUI directly.",
    protocolNote: "Registers the device in HerdGuard; live packets begin once your gateway forwards to the backend webhook.",
    sampleIds: ["CLR-4950", "EAR-9122", "BLS-7712"],
  },
  {
    id: "provider_lora",
    label: "LoRaWAN Gateway (TTN / ChirpStack)",
    shortLabel: "LoRaWAN Provider",
    badge: "Server Integration Needed",
    requiresServerSecret: true,
    liveConfigured: false,
    description: "Connect a farm LoRaWAN gateway via The Things Network or ChirpStack server webhook.",
    protocolNote: "Configure LORAWAN_WEBHOOK_SECRET on the server (never in browser code). Currently runs in Demo Mode.",
    sampleIds: ["CLR-LORA-801", "CLR-LORA-802"],
  },
  {
    id: "provider_nbiot",
    label: "Cellular NB-IoT / LTE-M Collar Cloud",
    shortLabel: "Cellular Provider",
    badge: "Server Integration Needed",
    requiresServerSecret: true,
    liveConfigured: false,
    description: "Pull telemetry from cellular cattle collars (NB-IoT / LTE-M) through your provider API.",
    protocolNote: "Configure CELLULAR_COLLAR_API_KEY on the backend server. Currently runs in Demo Mode.",
    sampleIds: ["CLR-CELL-304", "EAR-9155"],
  },
  {
    id: "provider_satellite",
    label: "Satellite Grazing Collar (Iridium / Myriota)",
    shortLabel: "Satellite Provider",
    badge: "Server Integration Needed",
    requiresServerSecret: true,
    liveConfigured: false,
    description: "Connect remote range collars over low-Earth-orbit satellite backhaul for off-grid pastures.",
    protocolNote: "Configure SATELLITE_PROVIDER_TOKEN on the backend server. Currently runs in Demo Mode.",
    sampleIds: ["CLR-SAT-109"],
  },
];

export const DEVICE_TYPES = [
  { value: "GPS Collar", label: "GPS Solar Collar (Location + Activity + Tamper)", defaultModel: "HG-Solar Pro v3" },
  { value: "Smart Ear Tag", label: "Smart Ear Tag (Activity + Ear Temp + Zone)", defaultModel: "HG-BioTag Temp + Rumin" },
  { value: "Rumen Bolus", label: "Rumen Bolus Sensor (Core Temp + Drinking + Calving)", defaultModel: "HG-RumenBolus v2" },
];

export const REPORTING_INTERVALS = [
  { minutes: 5, label: "Every 5 minutes — High-Alert / Theft Watch", batteryHint: "Higher power draw; recommended during calving or active escape alerts." },
  { minutes: 10, label: "Every 10 minutes — Active Grazing Monitor", batteryHint: "Balanced accuracy for rotational strip grazing." },
  { minutes: 15, label: "Every 15 minutes — Standard Pasture (Recommended)", batteryHint: "Optimal solar recharge balance for year-round pasture collars." },
  { minutes: 30, label: "Every 30 minutes — Battery Saver", batteryHint: "Recommended during winter cloud cover or when battery drops below 30%." },
  { minutes: 60, label: "Every 60 minutes — Extended Range / Low Solar", batteryHint: "Maximum endurance for remote rangeland or shaded collars." },
];

export const TROUBLESHOOTING_GUIDES = [
  {
    id: "pairing",
    title: "Pairing & Connection Failures",
    summary: "Collar will not show up in Bluetooth scan, QR fails, or DevEUI does not link.",
    steps: [
      "Confirm the collar is awake: press the magnetic wake dot for 3 seconds until the green LED blinks twice.",
      "For Bluetooth LE, stand within 10 m of the collar and use Chrome/Edge over HTTPS (iOS Safari does not support Web Bluetooth).",
      "Verify the printed Collar ID / DevEUI matches the gateway inventory without O/0 or I/1 typos.",
      "For live LoRaWAN/Cellular collars, verify your backend webhook credentials are configured on the server (never in browser code).",
    ],
  },
  {
    id: "signal",
    title: "Weak Signal (-100 dBm or worse)",
    summary: "Intermittent packets or high latency near ravines, barns, or timberlines.",
    steps: [
      "Check if the animal is sheltered inside metal barns, deep creek ravines, or dense timber cover.",
      "Inspect the gateway antenna mount — raising a LoRaWAN base antenna 3–5 m above rooflines dramatically improves pasture coverage.",
      "Verify the collar counterweight sits cleanly under the jaw so the top antenna faces skyward.",
    ],
  },
  {
    id: "missing",
    title: "Missing Location Updates / Offline Collar",
    summary: "No heartbeat received for more than 2x the configured reporting interval.",
    steps: [
      "Check the configured Location Reporting Interval — 30 or 60 min intervals naturally space updates further apart.",
      "Look at the last known location on Live Map; the collar buffers points locally and replays them when coverage returns.",
      "If offline for >4 hours with battery previously <20%, physically inspect the collar strap and check for damage or removal.",
    ],
  },
  {
    id: "battery",
    title: "Low Battery (<20%) & Solar Charging Issues",
    summary: "Battery drains faster than daytime solar charging can recover.",
    steps: [
      "Wipe mud, manure, or dust off the top solar panel face with a damp cloth during chute handling.",
      "Verify the strap has not twisted sideways so the solar cell faces up rather than under the neck.",
      "Temporarily switch the Location Reporting Interval to 30 or 60 minutes in Device Details until battery recovers above 45%.",
      "Note: Staged firmware updates automatically pause on collars below 35% battery for safety.",
    ],
  },
];

export function detectHardwareBrowserSupport() {
  const hasBluetooth = typeof navigator !== "undefined" && Boolean(navigator.bluetooth);
  const hasCamera = typeof navigator !== "undefined" && Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  const hasBarcodeDetector = typeof window !== "undefined" && "BarcodeDetector" in window;
  return { hasBluetooth, hasCamera, hasBarcodeDetector };
}

export async function attemptLiveBluetoothDiscovery() {
  if (typeof navigator === "undefined" || !navigator.bluetooth) {
    return { supported: false, reason: "Web Bluetooth is unavailable in this browser." };
  }
  try {
    const dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true });
    return {
      supported: true,
      found: true,
      name: dev.name || "Unnamed BLE Device",
      id: (dev.name || dev.id || "BLE-COLLAR").replace(/[^A-Za-z0-9_-]/g, "-").toUpperCase().slice(0, 18),
    };
  } catch (err) {
    return {
      supported: true,
      found: false,
      reason: err && err.name === "NotFoundError" ? "Bluetooth chooser cancelled or no collar selected." : (err && err.message) || "Bluetooth scan unavailable.",
    };
  }
}
