/** Simulated collar telemetry & device orientation/GPS adapter.
 * Clearly separates hardware/sensor integration points from UI components.
 */

export function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function bearingDegrees(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const toDeg = (r) => (r * 180) / Math.PI;
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lng2 - lng1));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function cardinalDirection(deg) {
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  return dirs[Math.round(((deg % 360) / 45)) % 8];
}

/** Gently step simulated cattle positions for live demo playback without altering server truth. */
export function stepSimulatedTelemetry(cattleList) {
  const nowIso = new Date().toISOString();
  return cattleList.map((cow) => {
    if (cow.status === "offline") return cow;
    const jitter = cow.speedKmh > 15 ? 0.00018 : 0.000045;
    const angle = ((cow.heading || 0) + (Math.random() - 0.5) * 35 + 360) % 360;
    const rad = (angle * Math.PI) / 180;
    return {
      ...cow,
      lat: Number((cow.lat + Math.cos(rad) * jitter).toFixed(6)),
      lng: Number((cow.lng + Math.sin(rad) * jitter * 1.35).toFixed(6)),
      heading: Math.round(angle),
      lastSeen: nowIso,
    };
  });
}

/** Check whether live device orientation / geolocation / camera APIs are accessible. */
export function getSensorCapabilities() {
  return {
    geolocation: typeof navigator !== "undefined" && "geolocation" in navigator,
    camera: typeof navigator !== "undefined" && Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
    orientation: typeof window !== "undefined" && "DeviceOrientationEvent" in window,
  };
}
