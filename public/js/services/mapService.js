/** Real Earth map provider loader (Google Maps JS API + Leaflet Real Earth Layers),
 * trail distance calculations, and grazing heatmap synthesis.
 *
 * API keys are supplied strictly via server environment configuration (/api/auth/me)
 * and never hardcoded in client source files.
 */

import { haversineMeters } from "./sensorService.js";

const mapConfig = {
  provider:
    (typeof window !== "undefined" && window.__HERDGUARD_MAPS__ && window.__HERDGUARD_MAPS__.provider) ||
    "leaflet_earth",
  googleApiKey:
    (typeof window !== "undefined" && window.__HERDGUARD_MAPS__ && window.__HERDGUARD_MAPS__.googleApiKey) ||
    "",
  googleMapId:
    (typeof window !== "undefined" && window.__HERDGUARD_MAPS__ && window.__HERDGUARD_MAPS__.googleMapId) ||
    "",
};

export function configureMapProvider(cfg = {}) {
  if (cfg.googleApiKey !== undefined) mapConfig.googleApiKey = String(cfg.googleApiKey || "").trim();
  if (cfg.googleMapId !== undefined) mapConfig.googleMapId = String(cfg.googleMapId || "").trim();
  mapConfig.provider = mapConfig.googleApiKey ? "google" : (cfg.provider || "leaflet_earth");
}

export function getMapProviderConfig() {
  return { ...mapConfig };
}

export const EARTH_LAYERS = {
  satellite: {
    id: "satellite",
    label: "Satellite",
    googleMapTypeId: "hybrid",
    tileUrl: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    overlayUrls: [
      "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}",
      "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
    ],
    maxZoom: 19,
    maxNativeZoom: 18,
    attribution: "Imagery © Esri, Maxar, Earthstar Geographics · Roads © Esri",
  },
  terrain: {
    id: "terrain",
    label: "Terrain",
    googleMapTypeId: "terrain",
    tileUrl: "https://tile.opentopomap.org/{z}/{x}/{y}.png",
    overlayUrls: [],
    maxZoom: 18,
    maxNativeZoom: 17,
    attribution: "Terrain © OpenTopoMap (CC-BY-SA) · Map data © OpenStreetMap contributors",
  },
  street: {
    id: "street",
    label: "Street",
    googleMapTypeId: "roadmap",
    tileUrl: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    overlayUrls: [],
    maxZoom: 19,
    maxNativeZoom: 19,
    attribution: "Map data © OpenStreetMap contributors",
  },
};

export function getLayerMeta(layer) {
  return EARTH_LAYERS[layer] || EARTH_LAYERS.satellite;
}

export function getMapProviderDisplay(activeEngine = null) {
  const eng = activeEngine || (mapConfig.googleApiKey ? "google" : "leaflet_earth");
  if (eng === "google") {
    return {
      engine: "google",
      name: "Google Maps",
      detail: "Google Maps JS SDK (Satellite Hybrid, Terrain & Roads)",
    };
  }
  return {
    engine: "leaflet_earth",
    name: "Real Earth Map (Esri / OpenStreetMap)",
    detail: "Live Earth Satellite Imagery, OpenTopoMap Terrain & OpenStreetMap Roads",
  };
}

let googleSdkPromise = null;
const googleAuthErrorListeners = new Set();

export function onGoogleMapsAuthFailure(fn) {
  googleAuthErrorListeners.add(fn);
  return () => googleAuthErrorListeners.delete(fn);
}

/** Dynamically load the official Google Maps JavaScript SDK using the configured env API key. */
export function loadGoogleMapsSdk(apiKey = mapConfig.googleApiKey) {
  if (!apiKey) {
    return Promise.reject(new Error("GOOGLE_MAPS_API_KEY is not configured in the server environment."));
  }
  if (typeof window !== "undefined" && window.google && window.google.maps && window.google.maps.Map) {
    return Promise.resolve(window.google.maps);
  }
  if (googleSdkPromise) return googleSdkPromise;

  googleSdkPromise = new Promise((resolve, reject) => {
    const prevAuthFail = window.gm_authFailure;
    window.gm_authFailure = () => {
      googleAuthErrorListeners.forEach((cb) => {
        try {
          cb("Google Maps rejected the API key or HTTP referrer restriction. Verify GOOGLE_MAPS_API_KEY and allowed origins in Google Cloud Console.");
        } catch {}
      });
      if (typeof prevAuthFail === "function") prevAuthFail();
    };

    const cbName = "__hgGoogleMapsReady";
    const timer = setTimeout(() => {
      googleSdkPromise = null;
      reject(new Error("Timed out connecting to Google Maps JavaScript API."));
    }, 10000);

    window[cbName] = () => {
      clearTimeout(timer);
      delete window[cbName];
      if (window.google && window.google.maps && window.google.maps.Map) {
        resolve(window.google.maps);
      } else {
        googleSdkPromise = null;
        reject(new Error("Google Maps SDK loaded without google.maps.Map."));
      }
    };

    const script = document.createElement("script");
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&v=weekly&callback=${cbName}`;
    script.async = true;
    script.defer = true;
    script.onerror = () => {
      clearTimeout(timer);
      delete window[cbName];
      googleSdkPromise = null;
      reject(new Error("Could not load Google Maps JavaScript SDK. Check your internet connection or key restrictions."));
    };
    document.head.appendChild(script);
  });

  return googleSdkPromise;
}

let leafletSdkPromise = null;

function injectStylesheet(href) {
  if (document.querySelector(`link[href="${href}"]`)) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  link.crossOrigin = "";
  document.head.appendChild(link);
}

function loadScriptUrl(src, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out loading ${src}`)), timeoutMs);
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.crossOrigin = "";
    script.onload = () => {
      clearTimeout(timer);
      resolve();
    };
    script.onerror = () => {
      clearTimeout(timer);
      reject(new Error(`Failed to load ${src}`));
    };
    document.head.appendChild(script);
  });
}

/** Dynamically load Leaflet 1.9.4 for real interactive Earth tile maps (Esri Satellite, OpenTopoMap, OSM). */
export function loadLeafletSdk() {
  if (typeof window !== "undefined" && window.L && typeof window.L.map === "function") {
    return Promise.resolve(window.L);
  }
  if (leafletSdkPromise) return leafletSdkPromise;

  const cdns = [
    {
      css: "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css",
      js: "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",
    },
    {
      css: "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css",
      js: "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js",
    },
  ];

  leafletSdkPromise = (async () => {
    let lastErr = null;
    for (const cdn of cdns) {
      try {
        injectStylesheet(cdn.css);
        await loadScriptUrl(cdn.js, 8000);
        if (window.L && typeof window.L.map === "function") {
          return window.L;
        }
      } catch (err) {
        lastErr = err;
      }
    }
    leafletSdkPromise = null;
    throw lastErr || new Error("Could not connect to the live map library. Check your internet connection.");
  })();

  return leafletSdkPromise;
}

export function computeTrailDistanceMeters(points) {
  if (!points || points.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += haversineMeters(points[i - 1].lat, points[i - 1].lng, points[i].lat, points[i].lng);
  }
  return total;
}

/** Synthesize grazing intensity hotspots from cattle 7-day trails + pasture coordinates. */
export function buildGrazingHeatmapPoints(cattle, farm) {
  const pts = [];
  for (const cow of cattle) {
    const t7 = (cow.trails && cow.trails["7d"]) || [];
    for (const p of t7) {
      pts.push({ lat: p.lat, lng: p.lng, weight: p.activity === "Grazing" ? 1.0 : 0.45 });
    }
    if (Number.isFinite(Number(cow.lat)) && Number.isFinite(Number(cow.lng))) {
      pts.push({ lat: cow.lat, lng: cow.lng, weight: 0.9 });
    }
  }
  if (farm) {
    pts.push({ lat: farm.centerLat - 0.0028, lng: farm.centerLng - 0.0005, weight: -0.6 });
    pts.push({ lat: farm.centerLat - 0.0022, lng: farm.centerLng + 0.0014, weight: -0.6 });
  }
  return pts;
}
