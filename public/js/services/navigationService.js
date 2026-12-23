/** External Google Maps turn-by-turn navigation helpers for on-site alert response.
 *
 * Uses official Google Maps URLs (no API key required):
 *   https://www.google.com/maps/dir/?api=1&destination=...
 *
 * Keeps HerdGuard as the source of truth for updated collar coordinates:
 * Google Maps only navigates to the provided coordinate snapshot.
 */

import { getDataFreshnessInfo, getEffectiveDeviceState } from "../components/deviceBadge.js";
import { formatRelativeTime } from "../utils/format.js";

export const ON_SITE_ALERT_CATEGORIES = new Set(["fence", "security", "health", "reproduction", "collar"]);

export function isValidCoordinates(lat, lng) {
  if (lat === null || lat === undefined || lng === null || lng === undefined || lat === "" || lng === "") {
    return false;
  }
  const nLat = Number(lat);
  const nLng = Number(lng);
  return (
    Number.isFinite(nLat) &&
    Number.isFinite(nLng) &&
    nLat >= -90 &&
    nLat <= 90 &&
    nLng >= -180 &&
    nLng <= 180
  );
}

export function formatCoordinates(lat, lng, decimals = 6) {
  if (!isValidCoordinates(lat, lng)) return "Unavailable";
  return `${Number(lat).toFixed(decimals)}, ${Number(lng).toFixed(decimals)}`;
}

export function detectNavigationPlatform() {
  if (typeof navigator === "undefined") return "desktop";
  const ua = navigator.userAgent || "";
  if (/Android/i.test(ua)) return "android";
  if (/iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && (navigator.maxTouchPoints || 0) > 1)) {
    return "ios";
  }
  return "desktop";
}

export function buildAnimalDestinationLabel(animal, alertObj = null) {
  const tag = (animal && animal.earTag) || (alertObj && alertObj.earTag) || "";
  const name = (animal && animal.name) || (alertObj && alertObj.animalName) || "";
  const combined = `${tag} ${name}`.trim();
  return combined || "Alerted Animal";
}

/** Official Google Maps Directions URL (no Google Maps API key required).
 * If origin is omitted (e.g., geolocation denied), Google Maps resolves the farmer's starting point.
 */
export function buildGoogleMapsDirectionsUrl({
  destLat,
  destLng,
  originLat = null,
  originLng = null,
  travelMode = "driving",
} = {}) {
  if (!isValidCoordinates(destLat, destLng)) return "";
  const mode = travelMode === "walking" ? "walking" : "driving";
  const destStr = `${Number(destLat).toFixed(6)},${Number(destLng).toFixed(6)}`;
  const params = new URLSearchParams();
  params.set("api", "1");
  if (isValidCoordinates(originLat, originLng)) {
    params.set("origin", `${Number(originLat).toFixed(6)},${Number(originLng).toFixed(6)}`);
  }
  params.set("destination", destStr);
  params.set("travelmode", mode);
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

/** Platform-aware labeled pin URLs that pass the animal's ear tag / name where supported. */
export function buildGoogleMapsLabeledUrls({
  destLat,
  destLng,
  originLat = null,
  originLng = null,
  label = "",
  travelMode = "driving",
} = {}) {
  if (!isValidCoordinates(destLat, destLng)) {
    return { directionsUrl: "", labeledPinUrl: "", androidGeoUrl: "", iosAppUrl: "" };
  }
  const latStr = Number(destLat).toFixed(6);
  const lngStr = Number(destLng).toFixed(6);
  const cleanLabel = String(label || "Animal").replace(/[()]/g, "").trim();
  const mode = travelMode === "walking" ? "walking" : "driving";

  const directionsUrl = buildGoogleMapsDirectionsUrl({
    destLat,
    destLng,
    originLat,
    originLng,
    travelMode: mode,
  });

  // Labeled pin search URL (works in browser & mobile Maps where supported)
  const searchParams = new URLSearchParams();
  searchParams.set("api", "1");
  searchParams.set("query", cleanLabel ? `${cleanLabel}@${latStr},${lngStr}` : `${latStr},${lngStr}`);
  const labeledPinUrl = `https://www.google.com/maps/search/?${searchParams.toString()}`;

  // Android native geo URI supports custom destination label directly on the Maps pin
  const androidGeoUrl = `geo:${latStr},${lngStr}?q=${encodeURIComponent(`${latStr},${lngStr}(${cleanLabel})`)}`;

  // iOS Google Maps app scheme (optional fallback; Universal Link directionsUrl opens Google Maps app when installed)
  const iosParams = new URLSearchParams();
  if (isValidCoordinates(originLat, originLng)) {
    iosParams.set("saddr", `${Number(originLat).toFixed(6)},${Number(originLng).toFixed(6)}`);
  }
  iosParams.set("daddr", `${latStr},${lngStr}`);
  iosParams.set("directionsmode", mode);
  const iosAppUrl = `comgooglemaps://?${iosParams.toString()}`;

  return { directionsUrl, labeledPinUrl, androidGeoUrl, iosAppUrl };
}

export function buildShareableLocationText({ animal, alertObj = null, destLat, destLng, directionsUrl }) {
  const label = buildAnimalDestinationLabel(animal, alertObj);
  const coords = formatCoordinates(destLat, destLng);
  const parts = [`HerdGuard — ${label}`];
  if (alertObj && alertObj.title) parts.push(`Alert: ${alertObj.title}`);
  if (animal && animal.zoneName) parts.push(`Area: ${animal.zoneName}`);
  parts.push(`Coordinates: ${coords}`);
  if (directionsUrl) parts.push(`Google Maps Directions: ${directionsUrl}`);
  return parts.join("\n");
}

/** Evaluate latest reported coordinates, timestamp, device state, and whether farmer caution is needed. */
export function assessNavigationLocation({ animal = null, collar = null, alertObj = null, demoMode = true } = {}) {
  const animalHasCoords = Boolean(animal && isValidCoordinates(animal.lat, animal.lng));
  const alertHasCoords = Boolean(alertObj && isValidCoordinates(alertObj.lat, alertObj.lng));

  const lat = animalHasCoords ? Number(animal.lat) : alertHasCoords ? Number(alertObj.lat) : null;
  const lng = animalHasCoords ? Number(animal.lng) : alertHasCoords ? Number(alertObj.lng) : null;
  const available = isValidCoordinates(lat, lng);

  const timestamp =
    (collar && (collar.lastLocationAt || collar.lastHeartbeat)) ||
    (animal && animal.lastSeen) ||
    (alertObj && alertObj.createdAt) ||
    null;

  const deviceState = collar ? getEffectiveDeviceState(collar) : animal && animal.status === "offline" ? "offline" : "unlinked";
  const freshness = getDataFreshnessInfo(timestamp);
  const ageMin = timestamp ? Math.max(0, Math.round((Date.now() - Date.parse(timestamp)) / 60000)) : null;

  const isOffline =
    deviceState === "offline" ||
    Boolean(collar && !collar.online) ||
    Boolean(animal && animal.status === "offline");
  const isStale = Boolean(freshness.stale || (ageMin !== null && !Number.isNaN(ageMin) && ageMin > 30));
  const isLowBattery = Boolean(collar && Number(collar.batteryPct) <= 20);
  const isSimulated = Boolean(demoMode || (collar ? collar.isSimulated !== false : true));
  const needsCaution = !available || isOffline || isStale;

  let cautionTitle = "";
  let cautionReason = "";
  if (!available) {
    cautionTitle = "GPS Coordinates Unavailable";
    cautionReason =
      "No valid GPS coordinates are currently available for this animal. Check collar connectivity in Devices or inspect the last known pasture zone manually.";
  } else if (isOffline) {
    cautionTitle = "Collar Offline — Last Known Location Only";
    cautionReason = `Collar ${collar ? collar.id : (animal && animal.collarId) || ""} is offline${
      timestamp ? ` (last reported ${formatRelativeTime(timestamp)})` : ""
    }. The animal may have moved since this coordinate was recorded.`;
  } else if (isStale) {
    cautionTitle = "Stale GPS Location";
    cautionReason = `The latest reported position is from ${formatRelativeTime(timestamp)}. Check device signal or choose below if you still want directions to this last known location.`;
  }

  return {
    available,
    lat,
    lng,
    source: animalHasCoords ? "animal_latest" : alertHasCoords ? "alert_snapshot" : "none",
    timestamp,
    ageMin,
    deviceState,
    freshness,
    isOffline,
    isStale,
    isLowBattery,
    isSimulated,
    needsCaution,
    cautionTitle,
    cautionReason,
    label: buildAnimalDestinationLabel(animal, alertObj),
    locationText: (animal && animal.zoneName) || (alertObj && alertObj.locationText) || "Pasture",
  };
}

export function requestFarmerLocation({ timeoutMs = 6000 } = {}) {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      resolve({
        status: "unavailable",
        lat: null,
        lng: null,
        accuracyM: null,
        message: "Browser geolocation is unavailable — Google Maps will determine your starting location automatically.",
      });
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          status: "granted",
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyM: Math.round(pos.coords.accuracy || 0),
          message: "Using your current device location as the starting point.",
        });
      },
      (err) => {
        const denied = err && err.code === 1;
        const timedOut = err && err.code === 3;
        resolve({
          status: denied ? "denied" : timedOut ? "timeout" : "unavailable",
          lat: null,
          lng: null,
          accuracyM: null,
          message: denied
            ? "Location permission denied — Google Maps will use the animal's coordinates as destination and determine your starting point."
            : timedOut
              ? "GPS lookup timed out — Google Maps will determine your starting point automatically."
              : "Current location unavailable — Google Maps will determine your starting point automatically.",
        });
      },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30000 }
    );
  });
}

/** Launch Google Maps directions while keeping HerdGuard open on the current alert/page.
 * - Mobile: Universal Link opens Google Maps app when installed, otherwise mobile browser.
 * - Desktop: Opens Google Maps in a new browser tab.
 */
export function openGoogleMapsNavigation({ directionsUrl, platform = detectNavigationPlatform() }) {
  if (!directionsUrl) {
    return { opened: false, blocked: true, method: "none" };
  }
  try {
    const win = window.open(directionsUrl, "_blank", "noopener,noreferrer");
    if (win) {
      return {
        opened: true,
        blocked: false,
        method: platform === "desktop" ? "desktop_tab" : "mobile_app_or_browser",
      };
    }
    return { opened: false, blocked: true, method: "popup_blocked" };
  } catch {
    return { opened: false, blocked: true, method: "error" };
  }
}

export async function copyTextToClipboard(text) {
  if (!text) return false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return Boolean(ok);
  } catch {
    return false;
  }
}

export function alertNeedsOnSiteResponse(alertObj) {
  if (!alertObj) return false;
  return Boolean(alertObj.cattleId || isValidCoordinates(alertObj.lat, alertObj.lng)) &&
    ON_SITE_ALERT_CATEGORIES.has(alertObj.category);
}
