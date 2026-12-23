/** Real Interactive Earth Map Controller for HerdGuard.
 *
 * Renders genuine Earth geography (satellite imagery, terrain contours, real roads):
 *   1. Google Maps JavaScript SDK when GOOGLE_MAPS_API_KEY is configured in server env
 *   2. Leaflet Real Earth Map (Esri World Imagery + Road Labels, OpenTopoMap Terrain, OpenStreetMap Roads)
 *
 * Strictly honest: NEVER substitutes a decorative or mock illustrated map when offline
 * or when live map imagery cannot be loaded. Instead displays a clear connection message
 * with retry and external Google Maps navigation fallback.
 */

import {
  EARTH_LAYERS,
  buildGrazingHeatmapPoints,
  getLayerMeta,
  getMapProviderConfig,
  getMapProviderDisplay,
  loadGoogleMapsSdk,
  loadLeafletSdk,
  onGoogleMapsAuthFailure,
} from "../services/mapService.js";
import { isEffectivelyOffline } from "../services/apiClient.js";
import { isValidCoordinates, requestFarmerLocation } from "../services/navigationService.js";
import { getDataFreshnessInfo, getEffectiveDeviceState, renderDeviceStateBadge } from "./deviceBadge.js";
import { escapeHtml, formatDateTime, formatRelativeTime, statusBadge } from "../utils/format.js";

const STATUS_COLORS = {
  healthy: "#1E6B45",
  attention: "#C27803",
  alert: "#B42318",
  offline: "#64748B",
};

export class LiveMapController {
  constructor(container, options = {}) {
    this.container = container;
    this.farm = options.farm || { centerLat: 44.9182, centerLng: -123.1452 };
    this.cattle = options.cattle || [];
    this.collars = options.collars || [];
    this.alerts = options.alerts || [];
    this.zones = options.zones || [];
    this.selectedAnimalId = options.selectedAnimalId || null;
    this.layer = options.layer || "satellite";
    this.heatmapEnabled = Boolean(options.heatmapEnabled);
    this.trailPoints = options.trailPoints || [];
    this.playbackIndex = options.playbackIndex ?? -1;
    this.drawingMode = Boolean(options.drawingMode);
    this.draftPolygon = options.draftPolygon || [];
    this.demoMode = options.demoMode !== false;

    this.onSelectAnimal = options.onSelectAnimal || null;
    this.onNavigateAnimal = options.onNavigateAnimal || null;
    this.onDraftChange = options.onDraftChange || null;
    this.onTileStatus = options.onTileStatus || null;
    this.onProviderStatus = options.onProviderStatus || null;
    this.onLocationStatus = options.onLocationStatus || null;

    this.zoom = options.zoom || 15;
    this.engine = null; // "google" | "leaflet_earth" | null
    this.destroyed = false;
    this.ready = false;
    this.forceOpenEarth = false;

    // Leaflet state
    this.lMap = null;
    this.lBaseLayers = [];
    this.lZonesGroup = null;
    this.lHeatGroup = null;
    this.lTrailGroup = null;
    this.lDraftGroup = null;
    this.lUserGroup = null;
    this.lMarkers = new Map();
    this._tileLoadedCount = 0;
    this._tileErrorCount = 0;
    this._tileCheckTimer = null;

    // Google Maps state
    this.gMap = null;
    this.gInfoWindow = null;
    this.gMarkers = new Map();
    this.gZoneOverlays = [];
    this.gHeatOverlays = [];
    this.gTrailOverlays = [];
    this.gDraftOverlays = [];
    this.gUserOverlays = [];
    this._unsubGoogleAuth = null;

    // Farmer location & pending center
    this.userLocation = null;
    this._pendingCenter = null;

    this._init();
  }

  _emitProviderStatus(status) {
    if (this.onProviderStatus) this.onProviderStatus(status);
    if (this.onTileStatus) this.onTileStatus(status.state === "ready");
  }

  _clearContainer() {
    this.container.innerHTML = "";
  }

  _renderLoadingOverlay(msg = "Loading live Earth map imagery…") {
    this._clearContainer();
    this.container.innerHTML = `
      <div class="hg-map-status-screen" role="status" aria-live="polite">
        <div class="boot-spinner" aria-hidden="true"></div>
        <strong>${escapeHtml(msg)}</strong>
        <p>Connecting to live geographic satellite, terrain, and road map provider.</p>
      </div>
    `;
  }

  _renderUnavailableState({ title, message, allowOpenEarthFallback = false }) {
    this.ready = false;
    this._emitProviderStatus({ state: "unavailable", engine: this.engine, message });
    this._clearContainer();
    this.container.innerHTML = `
      <div class="hg-map-status-screen hg-map-unavailable" role="alert">
        <div class="hg-map-unavailable-card">
          <div style="display:flex;align-items:center;gap:8px;justify-content:center;flex-wrap:wrap;margin-bottom:8px;">
            <span class="badge badge-critical">Live Map Provider Unavailable</span>
            ${this.demoMode ? `<span class="badge badge-demo">Simulated Collar Coordinates</span>` : ""}
          </div>
          <h3>${escapeHtml(title)}</h3>
          <p style="margin-top:6px;color:var(--ink-secondary);font-size:0.92rem;">${escapeHtml(message)}</p>
          <p style="margin-top:8px;color:var(--ink-muted);font-size:0.84rem;">
            HerdGuard will not substitute a fake illustrated map. You can retry the map connection or select any animal from the Herd / Alerts list to open external Google Maps directions directly.
          </p>
          <div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin-top:14px;">
            <button type="button" class="btn btn-primary btn-sm" data-map-retry>Retry Live Map</button>
            ${
              allowOpenEarthFallback
                ? `<button type="button" class="btn btn-soft btn-sm" data-map-open-earth>Switch to Open Earth Map (Esri / OSM)</button>`
                : ""
            }
          </div>
        </div>
      </div>
    `;
    this.container.querySelector("[data-map-retry]")?.addEventListener("click", () => {
      this._init();
    });
    this.container.querySelector("[data-map-open-earth]")?.addEventListener("click", () => {
      this.forceOpenEarth = true;
      this._init();
    });
  }

  async _init() {
    if (this.destroyed) return;
    this._destroyEngineInstances();

    if (isEffectivelyOffline()) {
      this._renderUnavailableState({
        title: "Offline — Live Earth Map Unavailable",
        message:
          "Your device is offline or Simulated Offline Mode is enabled, so real satellite, terrain, and road map imagery cannot be downloaded right now.",
      });
      return;
    }

    const cfg = getMapProviderConfig();
    const useGoogle = Boolean(cfg.googleApiKey) && !this.forceOpenEarth;

    if (useGoogle) {
      this._renderLoadingOverlay("Loading Google Maps Earth imagery…");
      try {
        await this._initGoogleMap(cfg);
        return;
      } catch (err) {
        if (this.destroyed) return;
        this._renderUnavailableState({
          title: "Google Maps Could Not Connect",
          message: err.message || "Google Maps JavaScript API could not be loaded.",
          allowOpenEarthFallback: true,
        });
        return;
      }
    }

    this._renderLoadingOverlay("Loading real Earth satellite & road imagery…");
    try {
      await this._initLeafletEarthMap();
    } catch (err) {
      if (this.destroyed) return;
      this._renderUnavailableState({
        title: "Live Earth Map Provider Unavailable",
        message:
          err.message ||
          "Could not reach the live Earth map provider. Check your network connection or firewall rules.",
      });
    }
  }

  _collarFor(cow) {
    if (!cow) return null;
    return this.collars.find((c) => c.cattleId === cow.id || c.id === cow.collarId) || null;
  }

  _topAlertFor(cow) {
    if (!cow) return null;
    return this.alerts.find((a) => a.cattleId === cow.id && a.status === "active") || null;
  }

  _buildMarkerPopupHtml(cow) {
    const collar = this._collarFor(cow);
    const updatedTs = (collar && (collar.lastLocationAt || collar.lastHeartbeat)) || cow.lastSeen;
    const freshness = getDataFreshnessInfo(updatedTs);
    const isSim = this.demoMode || (collar ? collar.isSimulated !== false : true);
    const coords = isValidCoordinates(cow.lat, cow.lng)
      ? `${Number(cow.lat).toFixed(5)}, ${Number(cow.lng).toFixed(5)}`
      : "Unavailable";

    return `
      <div class="hg-map-popup">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;margin-bottom:6px;">
          <strong style="font-size:0.96rem;color:#142219;">${escapeHtml(cow.earTag)} · ${escapeHtml(cow.name)}</strong>
          ${statusBadge(cow.status)}
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:6px;">
          ${collar ? renderDeviceStateBadge(collar) : `<span class="badge badge-neutral">No Collar</span>`}
          <span class="badge ${freshness.badge}">${escapeHtml(freshness.label)}</span>
          ${isSim ? `<span class="badge badge-demo">Simulated GPS</span>` : `<span class="badge badge-ok">Live GPS</span>`}
        </div>
        <div style="font-size:0.8rem;color:#394A40;display:grid;gap:2px;margin-bottom:8px;">
          <div><strong>Area:</strong> ${escapeHtml(cow.zoneName || "Pasture")}</div>
          <div><strong>Reported:</strong> ${escapeHtml(formatRelativeTime(updatedTs))} (${escapeHtml(formatDateTime(updatedTs))})</div>
          <div style="font-family:monospace;font-size:0.76rem;">${escapeHtml(coords)}</div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button type="button" class="btn btn-primary btn-sm" style="min-height:34px;padding:4px 10px;font-size:0.8rem;flex:1;" data-popup-nav="${escapeHtml(cow.id)}">Navigate to Animal</button>
          <button type="button" class="btn btn-soft btn-sm" style="min-height:34px;padding:4px 10px;font-size:0.8rem;" data-popup-select="${escapeHtml(cow.id)}">Details</button>
        </div>
        <div style="font-size:0.7rem;color:#56675D;margin-top:6px;">
          HerdGuard refreshes collar positions; Google Maps provides directions to this destination.
        </div>
      </div>
    `;
  }

  _bindPopupActions(el, cow) {
    if (!el) return;
    el.querySelector("[data-popup-nav]")?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (this.onNavigateAnimal) this.onNavigateAnimal(cow, this._topAlertFor(cow));
    });
    el.querySelector("[data-popup-select]")?.addEventListener("click", (e) => {
      e.stopPropagation();
      this.selectedAnimalId = cow.id;
      if (this.onSelectAnimal) this.onSelectAnimal(cow);
    });
  }

  // =========================================================================
  // ENGINE A: GOOGLE MAPS JAVASCRIPT SDK (activated when GOOGLE_MAPS_API_KEY set)
  // =========================================================================
  async _initGoogleMap(cfg) {
    const gmaps = await loadGoogleMapsSdk(cfg.googleApiKey);
    if (this.destroyed) return;

    this._unsubGoogleAuth = onGoogleMapsAuthFailure((msg) => {
      if (this.destroyed) return;
      this._destroyEngineInstances();
      this._renderUnavailableState({
        title: "Google Maps API Key or Restriction Error",
        message: msg,
        allowOpenEarthFallback: true,
      });
    });

    this._clearContainer();
    const mapDiv = document.createElement("div");
    mapDiv.className = "hg-map-inner";
    this.container.appendChild(mapDiv);

    const initCenter = this._pendingCenter || {
      lat: Number(this.farm.centerLat),
      lng: Number(this.farm.centerLng),
      zoom: Math.round(this.zoom),
    };
    const layerMeta = getLayerMeta(this.layer);
    const mapOpts = {
      center: { lat: Number(initCenter.lat), lng: Number(initCenter.lng) },
      zoom: Math.round(initCenter.zoom || this.zoom),
      mapTypeId: layerMeta.googleMapTypeId,
      mapTypeControl: false,
      streetViewControl: false,
      fullscreenControl: false,
      zoomControl: false,
      gestureHandling: "greedy",
    };
    if (cfg.googleMapId) mapOpts.mapId = cfg.googleMapId;

    this.gMap = new gmaps.Map(mapDiv, mapOpts);
    this.gInfoWindow = new gmaps.InfoWindow();
    this.engine = "google";
    this.ready = true;

    this.gMap.addListener("click", (ev) => {
      if (!this.drawingMode || !ev.latLng) return;
      const lat = Number(ev.latLng.lat().toFixed(6));
      const lng = Number(ev.latLng.lng().toFixed(6));
      this.draftPolygon = [...this.draftPolygon, [lat, lng]];
      this._renderDraft();
      if (this.onDraftChange) this.onDraftChange(this.draftPolygon);
    });

    this._syncAllOverlays();
    this._emitProviderStatus({
      state: "ready",
      engine: "google",
      ...getMapProviderDisplay("google"),
      layerAttribution: "Map imagery © Google Maps",
    });
  }

  // =========================================================================
  // ENGINE B: LEAFLET REAL EARTH MAP (Esri World Imagery, OpenTopoMap, OSM)
  // =========================================================================
  async _initLeafletEarthMap() {
    const L = await loadLeafletSdk();
    if (this.destroyed) return;

    this._clearContainer();
    const mapDiv = document.createElement("div");
    mapDiv.className = "hg-map-inner";
    this.container.appendChild(mapDiv);

    const initCenter = this._pendingCenter || {
      lat: Number(this.farm.centerLat),
      lng: Number(this.farm.centerLng),
      zoom: Math.round(this.zoom),
    };
    this.lMap = L.map(mapDiv, {
      center: [Number(initCenter.lat), Number(initCenter.lng)],
      zoom: Math.round(initCenter.zoom || this.zoom),
      zoomControl: false,
      attributionControl: true,
      tap: true,
      touchZoom: true,
      scrollWheelZoom: true,
      keyboard: true,
    });

    this.lZonesGroup = L.layerGroup().addTo(this.lMap);
    this.lHeatGroup = L.layerGroup().addTo(this.lMap);
    this.lTrailGroup = L.layerGroup().addTo(this.lMap);
    this.lDraftGroup = L.layerGroup().addTo(this.lMap);
    this.lUserGroup = L.layerGroup().addTo(this.lMap);

    L.control.scale({ imperial: true, metric: true, position: "bottomright" }).addTo(this.lMap);

    this.lMap.on("click", (ev) => {
      if (!this.drawingMode || !ev.latlng) return;
      const lat = Number(ev.latlng.lat.toFixed(6));
      const lng = Number(ev.latlng.lng.toFixed(6));
      this.draftPolygon = [...this.draftPolygon, [lat, lng]];
      this._renderDraft();
      if (this.onDraftChange) this.onDraftChange(this.draftPolygon);
    });

    this.engine = "leaflet_earth";
    this.ready = true;
    this._applyLeafletBaseLayer();
    this._syncAllOverlays();

    // Ensure proper Leaflet sizing after layout paint
    setTimeout(() => {
      if (this.lMap && !this.destroyed) this.lMap.invalidateSize();
    }, 80);

    this._emitProviderStatus({
      state: "ready",
      engine: "leaflet_earth",
      ...getMapProviderDisplay("leaflet_earth"),
      layerAttribution: getLayerMeta(this.layer).attribution,
    });
  }

  _applyLeafletBaseLayer() {
    if (!this.lMap || !window.L) return;
    const L = window.L;
    for (const lyr of this.lBaseLayers) {
      this.lMap.removeLayer(lyr);
    }
    this.lBaseLayers = [];
    this._tileLoadedCount = 0;
    this._tileErrorCount = 0;
    if (this._tileCheckTimer) clearTimeout(this._tileCheckTimer);

    const meta = getLayerMeta(this.layer);
    const primary = L.tileLayer(meta.tileUrl, {
      maxZoom: meta.maxZoom,
      maxNativeZoom: meta.maxNativeZoom,
      attribution: meta.attribution,
      crossOrigin: true,
    });

    primary.on("tileload", () => {
      this._tileLoadedCount += 1;
    });
    primary.on("tileerror", () => {
      this._tileErrorCount += 1;
      if (this._tileErrorCount >= 5 && this._tileLoadedCount === 0 && !this.destroyed) {
        this._destroyEngineInstances();
        this._renderUnavailableState({
          title: "Could Not Load Earth Map Imagery",
          message: `The ${meta.label} tile provider could not be reached. Check your internet connection or try switching map layers.`,
        });
      }
    });

    primary.addTo(this.lMap);
    this.lBaseLayers.push(primary);

    // Hybrid real road & place labels over satellite imagery
    for (const overlayUrl of meta.overlayUrls || []) {
      const ov = L.tileLayer(overlayUrl, {
        maxZoom: meta.maxZoom,
        maxNativeZoom: meta.maxNativeZoom,
        opacity: 0.85,
        crossOrigin: true,
      });
      ov.addTo(this.lMap);
      this.lBaseLayers.push(ov);
    }
  }

  // =========================================================================
  // PUBLIC API (kept compatible with mapView.js and fencingView.js)
  // =========================================================================
  setData(patch = {}) {
    const layerChanged = patch.layer !== undefined && patch.layer !== this.layer;
    Object.assign(this, patch);

    if (patch.drawingMode !== undefined) {
      this.container.classList.toggle("drawing", this.drawingMode);
    }
    if (!this.ready) return;

    if (layerChanged) {
      this.setLayer(this.layer);
    }
    this._syncAllOverlays();
  }

  setLayer(layer) {
    this.layer = layer;
    if (!this.ready) return;
    const meta = getLayerMeta(layer);
    if (this.engine === "google" && this.gMap) {
      this.gMap.setMapTypeId(meta.googleMapTypeId);
      this._emitProviderStatus({
        state: "ready",
        engine: "google",
        ...getMapProviderDisplay("google"),
        layerAttribution: "Map imagery © Google Maps",
      });
    } else if (this.engine === "leaflet_earth" && this.lMap) {
      this._applyLeafletBaseLayer();
      this._emitProviderStatus({
        state: "ready",
        engine: "leaflet_earth",
        ...getMapProviderDisplay("leaflet_earth"),
        layerAttribution: meta.attribution,
      });
    }
  }

  centerOn(lat, lng, zoom = null) {
    if (!isValidCoordinates(lat, lng)) return;
    if (!this.ready) {
      this._pendingCenter = { lat: Number(lat), lng: Number(lng), zoom: zoom !== null ? zoom : this.zoom };
      return;
    }
    if (this.engine === "google" && this.gMap) {
      this.gMap.panTo({ lat: Number(lat), lng: Number(lng) });
      if (zoom !== null) this.gMap.setZoom(Math.round(zoom));
    } else if (this.engine === "leaflet_earth" && this.lMap) {
      this.lMap.setView([Number(lat), Number(lng)], zoom !== null ? Math.round(zoom) : this.lMap.getZoom(), {
        animate: true,
      });
    }
  }

  fitHerd() {
    const valid = this.cattle.filter((c) => isValidCoordinates(c.lat, c.lng));
    if (!valid.length) {
      this.centerOn(this.farm.centerLat, this.farm.centerLng, 15);
      return;
    }
    if (this.engine === "google" && this.gMap && window.google) {
      const bounds = new window.google.maps.LatLngBounds();
      valid.forEach((c) => bounds.extend({ lat: Number(c.lat), lng: Number(c.lng) }));
      this.gMap.fitBounds(bounds, 56);
    } else if (this.engine === "leaflet_earth" && this.lMap && window.L) {
      const bounds = window.L.latLngBounds(valid.map((c) => [Number(c.lat), Number(c.lng)]));
      this.lMap.fitBounds(bounds, { padding: [46, 46], maxZoom: 16 });
    }
  }

  zoomBy(delta) {
    const step = delta > 0 ? 1 : -1;
    if (this.engine === "google" && this.gMap) {
      this.gMap.setZoom(Math.max(4, Math.min(20, (this.gMap.getZoom() || 15) + step)));
    } else if (this.engine === "leaflet_earth" && this.lMap) {
      this.lMap.setZoom(Math.max(3, Math.min(19, this.lMap.getZoom() + step)));
    }
  }

  async locateUser() {
    if (this.onLocationStatus) {
      this.onLocationStatus({ status: "checking", message: "Requesting device GPS location…" });
    }
    const res = await requestFarmerLocation({ timeoutMs: 7000 });
    if (this.destroyed) return res;

    if (res.status === "granted" && isValidCoordinates(res.lat, res.lng)) {
      this.userLocation = res;
      this._renderUserLocation();
      this.centerOn(res.lat, res.lng, 16);
    } else {
      this.userLocation = null;
      this._renderUserLocation();
    }
    if (this.onLocationStatus) this.onLocationStatus(res);
    return res;
  }

  // =========================================================================
  // OVERLAY SYNCHRONIZATION (Cattle, Zones, Heatmap, Trails, Draft, Farmer GPS)
  // =========================================================================
  _syncAllOverlays() {
    if (!this.ready) return;
    this._renderZones();
    this._renderHeatmap();
    this._renderTrail();
    this._renderDraft();
    this._renderCattle();
    this._renderUserLocation();
  }

  _renderCattle() {
    if (this.engine === "leaflet_earth") {
      this._renderCattleLeaflet();
    } else if (this.engine === "google") {
      this._renderCattleGoogle();
    }
  }

  _makePinHtml(cow) {
    const collar = this._collarFor(cow);
    const devState = collar ? getEffectiveDeviceState(collar) : "offline";
    const color = STATUS_COLORS[cow.status] || STATUS_COLORS.healthy;
    const isSel = cow.id === this.selectedAnimalId;
    const isUrgent = cow.status === "alert";
    const updatedTs = (collar && (collar.lastLocationAt || collar.lastHeartbeat)) || cow.lastSeen;
    const aria = `${cow.earTag} ${cow.name} — ${cow.status} — Device ${devState} — Updated ${formatRelativeTime(updatedTs)}`;

    return `
      <div class="hg-map-pin ${isSel ? "is-selected" : ""} ${isUrgent ? "is-urgent" : ""}" style="--pin-color:${color};" role="button" tabindex="0" aria-label="${escapeHtml(aria)}">
        <span class="hg-map-pin-dot"></span>
        <span class="hg-map-pin-tag">${escapeHtml(cow.earTag)}</span>
        ${devState === "offline" || devState === "low_battery" || devState === "needs_attention" ? `<span class="hg-map-pin-flag" title="${escapeHtml(devState)}">!</span>` : ""}
      </div>
    `;
  }

  _renderCattleLeaflet() {
    if (!this.lMap || !window.L) return;
    const L = window.L;
    const validIds = new Set();

    for (const cow of this.cattle) {
      if (!isValidCoordinates(cow.lat, cow.lng)) continue;
      validIds.add(cow.id);
      const latlng = [Number(cow.lat), Number(cow.lng)];
      const icon = L.divIcon({
        className: "hg-leaflet-div-icon",
        html: this._makePinHtml(cow),
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });

      const existing = this.lMarkers.get(cow.id);
      if (existing) {
        existing.setLatLng(latlng);
        existing.setIcon(icon);
        existing.setZIndexOffset(cow.id === this.selectedAnimalId ? 900 : cow.status === "alert" ? 600 : 100);
        if (existing.isPopupOpen()) {
          existing.setPopupContent(this._buildMarkerPopupHtml(cow));
          const popupEl = existing.getPopup()?.getElement();
          this._bindPopupActions(popupEl, cow);
        }
      } else {
        const marker = L.marker(latlng, {
          icon,
          zIndexOffset: cow.id === this.selectedAnimalId ? 900 : cow.status === "alert" ? 600 : 100,
        }).addTo(this.lMap);

        marker.bindPopup(() => this._buildMarkerPopupHtml(cow), {
          maxWidth: 290,
          closeButton: true,
        });
        marker.on("popupopen", (e) => {
          this._bindPopupActions(e.popup.getElement(), cow);
        });
        marker.on("click", () => {
          if (this.drawingMode) return;
          this.selectedAnimalId = cow.id;
          if (this.onSelectAnimal) this.onSelectAnimal(cow);
        });
        this.lMarkers.set(cow.id, marker);
      }
    }

    for (const [id, marker] of this.lMarkers.entries()) {
      if (!validIds.has(id)) {
        this.lMap.removeLayer(marker);
        this.lMarkers.delete(id);
      }
    }
  }

  _renderCattleGoogle() {
    if (!this.gMap || !window.google) return;
    const gmaps = window.google.maps;
    const validIds = new Set();

    for (const cow of this.cattle) {
      if (!isValidCoordinates(cow.lat, cow.lng)) continue;
      validIds.add(cow.id);
      const pos = { lat: Number(cow.lat), lng: Number(cow.lng) };
      const color = STATUS_COLORS[cow.status] || STATUS_COLORS.healthy;
      const isSel = cow.id === this.selectedAnimalId;
      const icon = {
        path: gmaps.SymbolPath.CIRCLE,
        scale: isSel ? 12 : cow.status === "alert" ? 11 : 9,
        fillColor: color,
        fillOpacity: 1,
        strokeColor: isSel ? "#11261B" : "#FFFDF9",
        strokeWeight: isSel ? 3 : 2.5,
      };

      const existing = this.gMarkers.get(cow.id);
      if (existing) {
        existing.setPosition(pos);
        existing.setIcon(icon);
        existing.setZIndex(isSel ? 900 : cow.status === "alert" ? 600 : 100);
      } else {
        const marker = new gmaps.Marker({
          map: this.gMap,
          position: pos,
          title: `${cow.earTag} ${cow.name} (${cow.status})`,
          label: {
            text: cow.earTag,
            color: "#11261B",
            fontWeight: "700",
            fontSize: "11px",
            className: "hg-gmap-label",
          },
          icon,
          zIndex: isSel ? 900 : cow.status === "alert" ? 600 : 100,
        });
        marker.addListener("click", () => {
          if (this.drawingMode) return;
          this.selectedAnimalId = cow.id;
          const wrap = document.createElement("div");
          wrap.innerHTML = this._buildMarkerPopupHtml(cow);
          this._bindPopupActions(wrap, cow);
          this.gInfoWindow.setContent(wrap);
          this.gInfoWindow.open(this.gMap, marker);
          if (this.onSelectAnimal) this.onSelectAnimal(cow);
        });
        this.gMarkers.set(cow.id, marker);
      }
    }

    for (const [id, marker] of this.gMarkers.entries()) {
      if (!validIds.has(id)) {
        marker.setMap(null);
        this.gMarkers.delete(id);
      }
    }
  }

  _renderZones() {
    if (this.engine === "leaflet_earth" && this.lZonesGroup && window.L) {
      const L = window.L;
      this.lZonesGroup.clearLayers();
      for (const z of this.zones) {
        if (!z.polygon || z.polygon.length < 3) continue;
        const poly = L.polygon(z.polygon, {
          color: z.color || "#24553B",
          weight: z.active ? 2.5 : 1.6,
          dashArray: !z.active || z.zoneType === "scheduled_paddock" ? "8 5" : null,
          fillColor: z.color || "#24553B",
          fillOpacity: z.active ? (z.zoneType === "keep_out" ? 0.24 : 0.15) : 0.06,
        }).addTo(this.lZonesGroup);
        poly.bindTooltip(`${z.name}${z.active ? "" : " (Paused)"}`, {
          permanent: true,
          direction: "center",
          className: "hg-zone-tooltip",
        });
      }
    } else if (this.engine === "google" && this.gMap && window.google) {
      this.gZoneOverlays.forEach((o) => o.setMap(null));
      this.gZoneOverlays = [];
      const gmaps = window.google.maps;
      for (const z of this.zones) {
        if (!z.polygon || z.polygon.length < 3) continue;
        const poly = new gmaps.Polygon({
          paths: z.polygon.map(([lat, lng]) => ({ lat: Number(lat), lng: Number(lng) })),
          strokeColor: z.color || "#24553B",
          strokeOpacity: z.active ? 0.92 : 0.5,
          strokeWeight: z.active ? 2.5 : 1.5,
          fillColor: z.color || "#24553B",
          fillOpacity: z.active ? (z.zoneType === "keep_out" ? 0.24 : 0.15) : 0.06,
          clickable: false,
          map: this.gMap,
        });
        this.gZoneOverlays.push(poly);
      }
    }
  }

  _renderHeatmap() {
    if (this.engine === "leaflet_earth" && this.lHeatGroup && window.L) {
      const L = window.L;
      this.lHeatGroup.clearLayers();
      if (!this.heatmapEnabled) return;
      const pts = buildGrazingHeatmapPoints(this.cattle, this.farm);
      for (const p of pts) {
        if (!isValidCoordinates(p.lat, p.lng)) continue;
        const isUnderused = p.weight < 0;
        L.circle([p.lat, p.lng], {
          radius: isUnderused ? 85 : 52,
          stroke: false,
          fillColor: isUnderused ? "#1D7898" : p.weight > 0.7 ? "#C6481C" : "#E6A220",
          fillOpacity: isUnderused ? 0.3 : 0.22 * p.weight,
          interactive: false,
        }).addTo(this.lHeatGroup);
      }
    } else if (this.engine === "google" && this.gMap && window.google) {
      this.gHeatOverlays.forEach((o) => o.setMap(null));
      this.gHeatOverlays = [];
      if (!this.heatmapEnabled) return;
      const gmaps = window.google.maps;
      const pts = buildGrazingHeatmapPoints(this.cattle, this.farm);
      for (const p of pts) {
        if (!isValidCoordinates(p.lat, p.lng)) continue;
        const isUnderused = p.weight < 0;
        const circle = new gmaps.Circle({
          map: this.gMap,
          center: { lat: Number(p.lat), lng: Number(p.lng) },
          radius: isUnderused ? 85 : 52,
          strokeWeight: 0,
          fillColor: isUnderused ? "#1D7898" : p.weight > 0.7 ? "#C6481C" : "#E6A220",
          fillOpacity: isUnderused ? 0.3 : 0.22 * p.weight,
          clickable: false,
        });
        this.gHeatOverlays.push(circle);
      }
    }
  }

  _renderTrail() {
    if (this.engine === "leaflet_earth" && this.lTrailGroup && window.L) {
      const L = window.L;
      this.lTrailGroup.clearLayers();
      if (!this.trailPoints || this.trailPoints.length < 2) return;
      const latlngs = this.trailPoints.map((p) => [Number(p.lat), Number(p.lng)]);
      const upto =
        this.playbackIndex >= 0 && this.playbackIndex < latlngs.length
          ? this.playbackIndex
          : latlngs.length - 1;
      L.polyline(latlngs, { color: "#FFFDF9", weight: 5, opacity: 0.65, interactive: false }).addTo(this.lTrailGroup);
      L.polyline(latlngs.slice(0, upto + 1), { color: "#E69500", weight: 3.5, opacity: 0.95, interactive: false }).addTo(this.lTrailGroup);
      L.circleMarker(latlngs[0], { radius: 6, color: "#fff", weight: 2, fillColor: "#1D5A6E", fillOpacity: 1 }).addTo(this.lTrailGroup);
      L.circleMarker(latlngs[upto], { radius: 9, color: "#11261B", weight: 2.5, fillColor: "#E69500", fillOpacity: 1 }).addTo(this.lTrailGroup);
    } else if (this.engine === "google" && this.gMap && window.google) {
      this.gTrailOverlays.forEach((o) => o.setMap(null));
      this.gTrailOverlays = [];
      if (!this.trailPoints || this.trailPoints.length < 2) return;
      const gmaps = window.google.maps;
      const path = this.trailPoints.map((p) => ({ lat: Number(p.lat), lng: Number(p.lng) }));
      const upto =
        this.playbackIndex >= 0 && this.playbackIndex < path.length ? this.playbackIndex : path.length - 1;
      this.gTrailOverlays.push(
        new gmaps.Polyline({ path, strokeColor: "#FFFDF9", strokeWeight: 5, strokeOpacity: 0.6, map: this.gMap }),
        new gmaps.Polyline({ path: path.slice(0, upto + 1), strokeColor: "#E69500", strokeWeight: 3.5, strokeOpacity: 0.95, map: this.gMap }),
        new gmaps.Marker({
          map: this.gMap,
          position: path[upto],
          icon: { path: gmaps.SymbolPath.CIRCLE, scale: 8, fillColor: "#E69500", fillOpacity: 1, strokeColor: "#11261B", strokeWeight: 2.5 },
        })
      );
    }
  }

  _renderDraft() {
    if (this.engine === "leaflet_earth" && this.lDraftGroup && window.L) {
      const L = window.L;
      this.lDraftGroup.clearLayers();
      if (!this.draftPolygon.length) return;
      if (this.draftPolygon.length >= 3) {
        L.polygon(this.draftPolygon, {
          color: "#1B3929",
          weight: 2.5,
          dashArray: "6 4",
          fillColor: "#24553B",
          fillOpacity: 0.24,
        }).addTo(this.lDraftGroup);
      } else if (this.draftPolygon.length === 2) {
        L.polyline(this.draftPolygon, { color: "#1B3929", weight: 2.5, dashArray: "6 4" }).addTo(this.lDraftGroup);
      }
      this.draftPolygon.forEach((pt, idx) => {
        L.circleMarker(pt, {
          radius: 7,
          color: "#1B3929",
          weight: 2.5,
          fillColor: "#FFFDF9",
          fillOpacity: 1,
        })
          .bindTooltip(String(idx + 1), { permanent: true, direction: "top" })
          .addTo(this.lDraftGroup);
      });
    } else if (this.engine === "google" && this.gMap && window.google) {
      this.gDraftOverlays.forEach((o) => o.setMap(null));
      this.gDraftOverlays = [];
      if (!this.draftPolygon.length) return;
      const gmaps = window.google.maps;
      const path = this.draftPolygon.map(([lat, lng]) => ({ lat: Number(lat), lng: Number(lng) }));
      if (path.length >= 3) {
        this.gDraftOverlays.push(
          new gmaps.Polygon({
            paths: path,
            strokeColor: "#1B3929",
            strokeWeight: 2.5,
            fillColor: "#24553B",
            fillOpacity: 0.24,
            clickable: false,
            map: this.gMap,
          })
        );
      } else if (path.length === 2) {
        this.gDraftOverlays.push(
          new gmaps.Polyline({ path, strokeColor: "#1B3929", strokeWeight: 2.5, map: this.gMap })
        );
      }
      path.forEach((pos, idx) => {
        this.gDraftOverlays.push(
          new gmaps.Marker({
            map: this.gMap,
            position: pos,
            label: { text: String(idx + 1), color: "#11261B", fontWeight: "700", fontSize: "11px" },
            icon: { path: gmaps.SymbolPath.CIRCLE, scale: 7, fillColor: "#FFFDF9", fillOpacity: 1, strokeColor: "#1B3929", strokeWeight: 2.5 },
          })
        );
      });
    }
  }

  _renderUserLocation() {
    if (this.engine === "leaflet_earth" && this.lUserGroup && window.L) {
      const L = window.L;
      this.lUserGroup.clearLayers();
      if (!this.userLocation || !isValidCoordinates(this.userLocation.lat, this.userLocation.lng)) return;
      const ll = [this.userLocation.lat, this.userLocation.lng];
      if (this.userLocation.accuracyM > 0) {
        L.circle(ll, {
          radius: Math.min(250, this.userLocation.accuracyM),
          color: "#2563EB",
          weight: 1.5,
          fillColor: "#3B82F6",
          fillOpacity: 0.16,
          interactive: false,
        }).addTo(this.lUserGroup);
      }
      L.circleMarker(ll, {
        radius: 8,
        color: "#FFFFFF",
        weight: 3,
        fillColor: "#2563EB",
        fillOpacity: 1,
      })
        .bindTooltip("Your Device Location", { direction: "top" })
        .addTo(this.lUserGroup);
    } else if (this.engine === "google" && this.gMap && window.google) {
      this.gUserOverlays.forEach((o) => o.setMap(null));
      this.gUserOverlays = [];
      if (!this.userLocation || !isValidCoordinates(this.userLocation.lat, this.userLocation.lng)) return;
      const gmaps = window.google.maps;
      const pos = { lat: this.userLocation.lat, lng: this.userLocation.lng };
      if (this.userLocation.accuracyM > 0) {
        this.gUserOverlays.push(
          new gmaps.Circle({
            map: this.gMap,
            center: pos,
            radius: Math.min(250, this.userLocation.accuracyM),
            strokeColor: "#2563EB",
            strokeWeight: 1.5,
            fillColor: "#3B82F6",
            fillOpacity: 0.16,
            clickable: false,
          })
        );
      }
      this.gUserOverlays.push(
        new gmaps.Marker({
          map: this.gMap,
          position: pos,
          title: "Your Device Location",
          icon: { path: gmaps.SymbolPath.CIRCLE, scale: 8, fillColor: "#2563EB", fillOpacity: 1, strokeColor: "#FFFFFF", strokeWeight: 3 },
        })
      );
    }
  }

  _destroyEngineInstances() {
    if (this._tileCheckTimer) {
      clearTimeout(this._tileCheckTimer);
      this._tileCheckTimer = null;
    }
    if (this._unsubGoogleAuth) {
      this._unsubGoogleAuth();
      this._unsubGoogleAuth = null;
    }
    if (this.lMap) {
      try {
        this.lMap.remove();
      } catch {}
      this.lMap = null;
      this.lBaseLayers = [];
      this.lZonesGroup = null;
      this.lHeatGroup = null;
      this.lTrailGroup = null;
      this.lDraftGroup = null;
      this.lUserGroup = null;
      this.lMarkers.clear();
    }
    if (this.gMap) {
      this.gMarkers.forEach((m) => m.setMap(null));
      this.gMarkers.clear();
      this.gZoneOverlays.forEach((o) => o.setMap(null));
      this.gHeatOverlays.forEach((o) => o.setMap(null));
      this.gTrailOverlays.forEach((o) => o.setMap(null));
      this.gDraftOverlays.forEach((o) => o.setMap(null));
      this.gUserOverlays.forEach((o) => o.setMap(null));
      this.gZoneOverlays = [];
      this.gHeatOverlays = [];
      this.gTrailOverlays = [];
      this.gDraftOverlays = [];
      this.gUserOverlays = [];
      this.gInfoWindow = null;
      this.gMap = null;
    }
    this.ready = false;
  }

  destroy() {
    this.destroyed = true;
    this._destroyEngineInstances();
  }
}
