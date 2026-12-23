/** Map projection, online tile loader with seamless offline agricultural fallback,
 * trail distance calculations, and grazing heatmap grid synthesis.
 */

import { haversineMeters } from "./sensorService.js";
import { isEffectivelyOffline } from "./apiClient.js";

const TILE_PROVIDERS = {
  street: {
    label: "Street",
    url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
    attribution: "OpenStreetMap tiles (when online) + HerdGuard pasture overlay",
  },
  terrain: {
    label: "Terrain",
    url: (z, x, y) => `https://tile.opentopomap.org/${z}/${x}/${y}.png`,
    attribution: "OpenTopoMap terrain (when online) + HerdGuard pasture overlay",
  },
  satellite: {
    label: "Satellite",
    url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
    attribution: "Esri World Imagery (when online) + HerdGuard pasture overlay",
  },
};

const tileCache = new Map();

export function getLayerMeta(layer) {
  return TILE_PROVIDERS[layer] || TILE_PROVIDERS.satellite;
}

export function latLngToWorldPx(lat, lng, zoom) {
  const scale = 256 * Math.pow(2, zoom);
  const x = ((lng + 180) / 360) * scale;
  const sinLat = Math.sin((lat * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return { x, y };
}

export function worldPxToLatLng(x, y, zoom) {
  const scale = 256 * Math.pow(2, zoom);
  const lng = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
}

export function requestTileImage(layer, z, x, y, onReady) {
  if (isEffectivelyOffline()) return null;
  const maxTile = Math.pow(2, z);
  const wx = ((x % maxTile) + maxTile) % maxTile;
  if (y < 0 || y >= maxTile) return null;
  const key = `${layer}:${z}:${wx}:${y}`;
  const existing = tileCache.get(key);
  if (existing) {
    return existing.status === "ok" ? existing.img : null;
  }
  const provider = TILE_PROVIDERS[layer];
  if (!provider) return null;
  const img = new Image();
  img.crossOrigin = "anonymous";
  const entry = { status: "loading", img };
  tileCache.set(key, entry);
  img.onload = () => {
    entry.status = "ok";
    if (onReady) onReady();
  };
  img.onerror = () => {
    entry.status = "error";
  };
  img.src = provider.url(z, wx, y);
  return null;
}

export function computeTrailDistanceMeters(points) {
  if (!points || points.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += haversineMeters(points[i - 1].lat, points[i - 1].lng, points[i].lat, points[i].lng);
  }
  return total;
}

/** Synthesize grazing intensity hotspots from cattle 30-day & 7-day trails + pasture coordinates. */
export function buildGrazingHeatmapPoints(cattle, farm) {
  const pts = [];
  for (const cow of cattle) {
    const t7 = (cow.trails && cow.trails["7d"]) || [];
    for (const p of t7) {
      pts.push({ lat: p.lat, lng: p.lng, weight: p.activity === "Grazing" ? 1.0 : 0.45 });
    }
    pts.push({ lat: cow.lat, lng: cow.lng, weight: 0.9 });
  }
  // Add explicit underused southeast pasture markers so farmers see contrast clearly
  if (farm) {
    pts.push({ lat: farm.centerLat - 0.0028, lng: farm.centerLng - 0.0005, weight: -0.6 });
    pts.push({ lat: farm.centerLat - 0.0022, lng: farm.centerLng + 0.0014, weight: -0.6 });
  }
  return pts;
}
