/** Live Map view: cattle pins, search & filters, satellite/terrain/street layers,
 * historical trail playback (24h / 7d / 30d), grazing heatmaps, and Find Cow compass.
 */

import { state, notify } from "../state/store.js";
import { LiveMapController } from "../components/liveMap.js";
import { renderAnimalDrawerHtml, bindAnimalDrawerEvents } from "../components/animalDrawer.js";
import { openNavigateAnimalModal } from "../components/navigateAnimalModal.js";
import { computeTrailDistanceMeters, getLayerMeta, getMapProviderDisplay } from "../services/mapService.js";
import { getEffectiveUnits, t } from "../i18n/index.js";
import { escapeHtml, formatDateTime, formatDistance, formatRelativeTime, groupLabel } from "../utils/format.js";

let mapCtrl = null;
let playbackTimer = null;
let playbackIndex = -1;
let playbackPlaying = false;
let playbackSpeed = 1;

function filteredCattle() {
  const q = state.mapSearch.trim().toLowerCase();
  return state.cattle.filter((c) => {
    if (state.mapGroup !== "ALL" && c.groupName !== state.mapGroup) return false;
    if (state.mapStatus !== "ALL" && c.status !== state.mapStatus) return false;
    if (q) {
      const hay = `${c.earTag} ${c.name} ${c.collarId} ${c.breed} ${c.zoneName}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function activeTrailPoints(selectedAnimal) {
  if (!selectedAnimal || state.mapTrailRange === "none") return [];
  return (selectedAnimal.trails && selectedAnimal.trails[state.mapTrailRange]) || [];
}

export function cleanupMapView() {
  if (playbackTimer) {
    clearInterval(playbackTimer);
    playbackTimer = null;
  }
  playbackPlaying = false;
  if (mapCtrl) {
    mapCtrl.destroy();
    mapCtrl = null;
  }
}

export function renderMapView() {
  const list = filteredCattle();
  const selected = state.cattle.find((c) => c.id === state.selectedAnimalId) || null;
  const trail = activeTrailPoints(selected);
  const units = getEffectiveUnits(state.activeFarm);
  const trailDist = computeTrailDistanceMeters(trail);
  const layerMeta = getLayerMeta(state.mapLayer);
  const providerMeta = getMapProviderDisplay();

  if (trail.length > 0 && (playbackIndex < 0 || playbackIndex >= trail.length)) {
    playbackIndex = trail.length - 1;
  }
  const currentPoint = trail.length > 0 ? trail[Math.max(0, Math.min(playbackIndex, trail.length - 1))] : null;

  return `
    <div class="map-workspace">
      <section class="map-stage" aria-label="Interactive cattle pasture map">
        <div class="map-toolbar">
          <label for="map-search" class="sr-only">${escapeHtml(t("common.search"))}</label>
          <input id="map-search" class="input" style="max-width:215px;min-height:42px;" type="search" placeholder="${escapeHtml(t("map.searchPlaceholder"))}" value="${escapeHtml(state.mapSearch)}" />

          <label for="map-group" class="sr-only">${escapeHtml(t("group.all"))}</label>
          <select id="map-group" class="select" style="width:auto;min-height:42px;">
            <option value="ALL" ${state.mapGroup === "ALL" ? "selected" : ""}>${escapeHtml(t("group.all"))} (${state.cattle.length})</option>
            ${["Lactating Cows", "Dry Cows", "Heifers", "Sick Pen"]
              .map((g) => `<option value="${g}" ${state.mapGroup === g ? "selected" : ""}>${escapeHtml(groupLabel(g))}</option>`)
              .join("")}
          </select>

          <label for="map-status" class="sr-only">${escapeHtml(t("map.allStatus"))}</label>
          <select id="map-status" class="select" style="width:auto;min-height:42px;">
            <option value="ALL" ${state.mapStatus === "ALL" ? "selected" : ""}>${escapeHtml(t("map.allStatus"))}</option>
            <option value="alert" ${state.mapStatus === "alert" ? "selected" : ""}>${escapeHtml(t("map.statusAlert"))}</option>
            <option value="attention" ${state.mapStatus === "attention" ? "selected" : ""}>${escapeHtml(t("map.statusAttention"))}</option>
            <option value="healthy" ${state.mapStatus === "healthy" ? "selected" : ""}>${escapeHtml(t("map.statusHealthy"))}</option>
            <option value="offline" ${state.mapStatus === "offline" ? "selected" : ""}>${escapeHtml(t("map.statusOffline"))}</option>
          </select>

          <div class="pill-group" role="group" aria-label="Map base layer">
            ${[
              ["satellite", t("map.layerSatellite")],
              ["terrain", t("map.layerTerrain")],
              ["street", t("map.layerStreet")],
            ]
              .map(
                ([l, lbl]) => `<button type="button" class="pill-btn ${state.mapLayer === l ? "active" : ""}" style="min-height:36px;padding:4px 10px;" data-map-layer="${l}">${escapeHtml(lbl)}</button>`
              )
              .join("")}
          </div>

          <button type="button" class="btn btn-sm ${state.mapHeatmap ? "btn-primary" : "btn-secondary"}" id="map-heatmap-btn" aria-pressed="${state.mapHeatmap}">
            ${escapeHtml(t("map.heatmap"))}
          </button>

          <button type="button" class="btn btn-sm btn-secondary" id="map-live-toggle">
            ${state.telemetryLive ? `⏸ ${escapeHtml(t("map.pauseFeed"))}` : `▶ ${escapeHtml(t("map.resumeFeed"))}`}
          </button>

          <span style="margin-inline-start:auto;font-size:0.82rem;color:var(--ink-muted);" id="map-updated-label">
            ${escapeHtml(t("map.showing", { count: list.length, time: formatRelativeTime(state.lastTelemetryTick) }))}
          </span>
        </div>

        <div id="map-location-banner" class="hg-map-inline-banner" style="display:none;" role="status" aria-live="polite"></div>

        <div class="map-canvas-host">
          <div id="hg-live-map-canvas" class="map-surface" role="region" aria-label="Interactive Earth cattle location map"></div>

          <div class="map-float-tr" role="group" aria-label="Map navigation controls">
            <button type="button" class="map-zoom-btn" id="map-zoom-in" aria-label="Zoom in">+</button>
            <button type="button" class="map-zoom-btn" id="map-zoom-out" aria-label="Zoom out">−</button>
            <button type="button" class="map-zoom-btn" id="map-fit" title="Fit herd in view" aria-label="Fit entire herd">⌖</button>
            <button type="button" class="map-zoom-btn" id="map-my-location" title="Show my current device location" aria-label="Center map on my device location">📍</button>
          </div>

          <div class="map-float-bl">
            <div style="font-weight:750;color:var(--forest-950);display:flex;justify-content:space-between;gap:10px;align-items:center;">
              <span>${escapeHtml(t("map.legend"))}</span>
              <span class="badge badge-demo" style="padding:1px 6px;font-size:0.7rem;">${escapeHtml(t("demo.badge"))} GPS</span>
            </div>
            <div class="legend-row">
              <span class="legend-item"><span class="legend-dot" style="background:#1E6B45;"></span>${escapeHtml(t("status.healthy"))}</span>
              <span class="legend-item"><span class="legend-dot" style="background:#C27803;"></span>${escapeHtml(t("status.attention"))}</span>
              <span class="legend-item"><span class="legend-dot" style="background:#B42318;"></span>${escapeHtml(t("status.alert"))}</span>
              <span class="legend-item"><span class="legend-dot" style="background:#64748B;"></span>${escapeHtml(t("status.offline"))}</span>
            </div>
            ${
              state.mapHeatmap
                ? `<div style="margin-top:6px;padding-top:6px;border-top:1px solid var(--border-subtle);">
                    <strong>Grazing Intensity:</strong>
                    <span style="color:#B44018;font-weight:700;">● Heavy</span> ·
                    <span style="color:#A56A14;font-weight:700;">● Moderate</span> ·
                    <span style="color:#1D5A6E;font-weight:700;">● Underused</span>
                  </div>`
                : ""
            }
            <div id="map-tile-note" style="margin-top:5px;font-size:0.74rem;color:var(--ink-muted);">
              ${escapeHtml(providerMeta.name)} · ${escapeHtml(layerMeta.attribution)}
            </div>
          </div>
        </div>

        ${
          selected && trail.length > 0
            ? `
            <div class="map-playback-bar">
              <button type="button" class="btn btn-primary btn-sm" id="trail-play-btn">${playbackPlaying ? "⏸ Pause" : "▶ Play Trail"}</button>
              <button type="button" class="btn btn-secondary btn-sm" id="trail-speed-btn">${playbackSpeed}x</button>
              <div style="flex:1;min-width:160px;">
                <label for="trail-scrubber" class="sr-only">Historical trail timeline scrubber</label>
                <input id="trail-scrubber" type="range" min="0" max="${trail.length - 1}" value="${playbackIndex}" style="width:100%;" />
              </div>
              <div style="font-size:0.84rem;" class="tabular">
                <strong>${escapeHtml(selected.earTag)} (${state.mapTrailRange})</strong> ·
                <span id="trail-ts">${currentPoint ? formatDateTime(currentPoint.ts) : "—"}</span> ·
                ${formatDistance(trailDist, units)} covered
              </div>
            </div>
          `
            : ""
        }
      </section>

      <div id="map-drawer-mount">${renderAnimalDrawerHtml(selected)}</div>
    </div>
  `;
}

export function mountMapView(root) {
  cleanupMapView();
  const canvas = root.querySelector("#hg-live-map-canvas");
  if (!canvas) return;

  const list = filteredCattle();
  const selected = state.cattle.find((c) => c.id === state.selectedAnimalId) || null;
  const trail = activeTrailPoints(selected);

  mapCtrl = new LiveMapController(canvas, {
    farm: state.activeFarm,
    cattle: list,
    collars: state.collars,
    alerts: state.alerts,
    zones: state.zones,
    selectedAnimalId: state.selectedAnimalId,
    layer: state.mapLayer,
    heatmapEnabled: state.mapHeatmap,
    trailPoints: trail,
    playbackIndex,
    demoMode: state.demoMode,
    onSelectAnimal(cow) {
      state.selectedAnimalId = cow.id;
      playbackIndex = -1;
      notify();
    },
    onNavigateAnimal(cow, alertObj) {
      openNavigateAnimalModal(cow, alertObj);
    },
    onProviderStatus(info) {
      const note = root.querySelector("#map-tile-note");
      if (!note) return;
      if (info.state === "ready") {
        note.textContent = `${info.name} (${getLayerMeta(state.mapLayer).label}) · Simulated collar markers (HerdGuard updates positions; Google Maps provides map & directions)`;
      } else {
        note.textContent = `Live Earth map unavailable: ${info.message || "Check connection"}`;
      }
    },
    onLocationStatus(res) {
      const banner = root.querySelector("#map-location-banner");
      if (!banner) return;
      banner.style.display = "flex";
      if (res.status === "checking") {
        banner.className = "hg-map-inline-banner is-info";
        banner.innerHTML = `<span>Checking your device GPS permission…</span>`;
      } else if (res.status === "granted") {
        banner.className = "hg-map-inline-banner is-ok";
        banner.innerHTML = `<span><strong>Your Device Location Shown</strong> (${res.lat.toFixed(5)}, ${res.lng.toFixed(5)} · ±${res.accuracyM} m)</span><button type="button" class="btn btn-sm btn-secondary" style="min-height:30px;padding:2px 8px;" data-close-loc-banner>✕</button>`;
      } else {
        banner.className = "hg-map-inline-banner is-warn";
        banner.innerHTML = `<span><strong>Device Location Unavailable:</strong> ${escapeHtml(res.message)}</span><button type="button" class="btn btn-sm btn-secondary" style="min-height:30px;padding:2px 8px;" data-close-loc-banner>✕</button>`;
      }
      banner.querySelector("[data-close-loc-banner]")?.addEventListener("click", () => {
        banner.style.display = "none";
      });
    },
  });

  if (selected) {
    mapCtrl.centerOn(selected.lat, selected.lng, 16);
  }

  // Toolbar bindings
  const searchEl = root.querySelector("#map-search");
  searchEl.addEventListener("input", () => {
    state.mapSearch = searchEl.value;
    mapCtrl.setData({ cattle: filteredCattle() });
    const lbl = root.querySelector("#map-updated-label");
    if (lbl) lbl.innerHTML = `Showing <strong>${filteredCattle().length}</strong> · Updated ${formatRelativeTime(state.lastTelemetryTick)}`;
  });

  root.querySelector("#map-group").addEventListener("change", (e) => {
    state.mapGroup = e.target.value;
    notify();
  });
  root.querySelector("#map-status").addEventListener("change", (e) => {
    state.mapStatus = e.target.value;
    notify();
  });
  root.querySelectorAll("[data-map-layer]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.mapLayer = btn.dataset.mapLayer;
      root.querySelectorAll("[data-map-layer]").forEach((b) =>
        b.classList.toggle("active", b.dataset.mapLayer === state.mapLayer)
      );
      mapCtrl.setLayer(state.mapLayer);
    });
  });
  root.querySelector("#map-heatmap-btn").addEventListener("click", () => {
    state.mapHeatmap = !state.mapHeatmap;
    notify();
  });
  root.querySelector("#map-live-toggle").addEventListener("click", () => {
    state.telemetryLive = !state.telemetryLive;
    notify();
  });
  root.querySelector("#map-zoom-in").addEventListener("click", () => mapCtrl.zoomBy(1));
  root.querySelector("#map-zoom-out").addEventListener("click", () => mapCtrl.zoomBy(-1));
  root.querySelector("#map-fit").addEventListener("click", () => mapCtrl.fitHerd());
  root.querySelector("#map-my-location")?.addEventListener("click", () => mapCtrl.locateUser());

  // Drawer bindings
  const drawerMount = root.querySelector("#map-drawer-mount");
  bindAnimalDrawerEvents(drawerMount, selected, {
    onClose() {
      state.selectedAnimalId = null;
      state.mapTrailRange = "none";
      notify();
    },
    onTrailRange(rng) {
      state.mapTrailRange = rng;
      playbackIndex = -1;
      playbackPlaying = false;
      notify();
    },
  });

  // Trail playback bindings
  const scrubber = root.querySelector("#trail-scrubber");
  const playBtn = root.querySelector("#trail-play-btn");
  const speedBtn = root.querySelector("#trail-speed-btn");
  if (scrubber && trail.length > 0) {
    const syncPlaybackFrame = () => {
      scrubber.value = String(playbackIndex);
      const tsEl = root.querySelector("#trail-ts");
      if (tsEl && trail[playbackIndex]) tsEl.textContent = formatDateTime(trail[playbackIndex].ts);
      mapCtrl.setData({ playbackIndex });
    };
    scrubber.addEventListener("input", () => {
      playbackIndex = Number(scrubber.value);
      syncPlaybackFrame();
    });
    playBtn.addEventListener("click", () => {
      playbackPlaying = !playbackPlaying;
      playBtn.textContent = playbackPlaying ? "⏸ Pause" : "▶ Play Trail";
      if (playbackTimer) clearInterval(playbackTimer);
      if (playbackPlaying) {
        if (playbackIndex >= trail.length - 1) playbackIndex = 0;
        playbackTimer = setInterval(() => {
          playbackIndex = (playbackIndex + 1) % trail.length;
          syncPlaybackFrame();
        }, Math.round(700 / playbackSpeed));
      }
    });
    speedBtn.addEventListener("click", () => {
      playbackSpeed = playbackSpeed === 1 ? 2 : playbackSpeed === 2 ? 4 : 1;
      speedBtn.textContent = `${playbackSpeed}x`;
      if (playbackPlaying) {
        playBtn.click();
        playBtn.click();
      }
    });
  }

  // Smooth telemetry update without re-rendering full DOM
  const onTick = () => {
    if (!mapCtrl) return;
    mapCtrl.setData({ cattle: filteredCattle(), collars: state.collars, alerts: state.alerts });
    const lbl = root.querySelector("#map-updated-label");
    if (lbl) lbl.textContent = t("map.showing", { count: filteredCattle().length, time: formatRelativeTime(state.lastTelemetryTick) });
  };
  window.addEventListener("hg:telemetry-tick", onTick);
  const origDestroy = mapCtrl.destroy.bind(mapCtrl);
  mapCtrl.destroy = () => {
    window.removeEventListener("hg:telemetry-tick", onTick);
    origDestroy();
  };
}
