/** Demo "Find Cow" Compass / AR-style field finder modal.
 * Uses device camera/orientation/geolocation when available & permitted,
 * and always provides a clear simulated fallback with labeled demo values.
 */

import { openModal } from "./modal.js";
import { openNavigateAnimalModal } from "./navigateAnimalModal.js";
import { state } from "../state/store.js";
import { getEffectiveUnits, t } from "../i18n/index.js";
import { bearingDegrees, cardinalDirection, getSensorCapabilities, haversineMeters } from "../services/sensorService.js";
import { escapeHtml, formatDistance } from "../utils/format.js";

export function openFindCowModal(animal) {
  const farm = state.activeFarm;
  const units = getEffectiveUnits(farm);
  const caps = getSensorCapabilities();

  // Start simulated user position near the Main Barn so distance & bearing feel realistic
  let userLat = farm ? farm.centerLat - 0.0007 : animal.lat - 0.0014;
  let userLng = farm ? farm.centerLng - 0.0008 : animal.lng - 0.0014;
  let deviceHeading = 0;
  let usingLiveGps = false;
  let usingLiveCompass = false;
  let cameraStream = null;

  const stopResources = () => {
    if (cameraStream) {
      cameraStream.getTracks().forEach((t) => t.stop());
      cameraStream = null;
    }
    window.removeEventListener("deviceorientation", onOrientation);
  };

  let panelRef = null;

  const updateReadout = () => {
    if (!panelRef) return;
    const distM = haversineMeters(userLat, userLng, animal.lat, animal.lng);
    const targetBearing = bearingDegrees(userLat, userLng, animal.lat, animal.lng);
    const relativeAngle = (targetBearing - deviceHeading + 360) % 360;
    const card = cardinalDirection(targetBearing);
    const aligned = relativeAngle < 18 || relativeAngle > 342;

    const arrow = panelRef.querySelector("#fc-arrow");
    if (arrow) arrow.style.transform = `rotate(${Math.round(relativeAngle)}deg)`;
    const distEl = panelRef.querySelector("#fc-distance");
    if (distEl) distEl.textContent = formatDistance(distM, units);
    const bearEl = panelRef.querySelector("#fc-bearing");
    if (bearEl) bearEl.textContent = `${Math.round(targetBearing)}° ${card}`;
    const headEl = panelRef.querySelector("#fc-heading");
    if (headEl) headEl.textContent = `${Math.round(deviceHeading)}°`;
    const cueEl = panelRef.querySelector("#fc-cue");
    if (cueEl) {
      if (distM <= 15) cueEl.textContent = "Arrived — animal should be directly within sight.";
      else if (aligned) cueEl.textContent = "Facing animal — walk straight ahead.";
      else if (relativeAngle <= 180) cueEl.textContent = `Turn right ${Math.round(relativeAngle)}° toward ${card}.`;
      else cueEl.textContent = `Turn left ${Math.round(360 - relativeAngle)}° toward ${card}.`;
    }
    const modeEl = panelRef.querySelector("#fc-sensor-mode");
    if (modeEl) {
      modeEl.textContent =
        usingLiveGps || usingLiveCompass
          ? `Live Device Sensors (${usingLiveGps ? "GPS" : "Sim GPS"} · ${usingLiveCompass ? "Compass" : "Sim Compass"}) — Collar position is simulated`
          : "Simulated Sensors Fallback — Demo Mode (no live camera/compass active)";
    }
  };

  function onOrientation(e) {
    if (typeof e.alpha === "number") {
      usingLiveCompass = true;
      deviceHeading = (360 - e.alpha) % 360;
      updateReadout();
    }
  }

  openModal({
    title: `Find Cow — ${animal.earTag} ${animal.name}`,
    subtitle: `${animal.groupName} · ${animal.zoneName}`,
    large: true,
    onClose: stopResources,
    bodyHtml: `
      <div style="display:grid;gap:14px;">
        <div class="notice notice-demo">
          <div>
            <strong>Demo Field Finder:</strong> Target collar coordinates are simulated telemetry.
            ${caps.camera || caps.orientation ? "You may optionally test device camera/sensors below, or use the simulated controls." : "Camera/compass sensors are unavailable on this browser — using the simulated compass fallback."}
          </div>
        </div>

        <div class="finder-stage">
          <video id="fc-video" class="finder-video" autoplay playsinline muted></video>
          <div class="finder-overlay">
            <div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:center;">
              <span class="badge badge-demo" id="fc-sensor-mode">Simulated Sensors Fallback — Demo Mode</span>
              <span class="badge badge-info">Collar ${escapeHtml(animal.collarId)}</span>
            </div>

            <div class="compass-ring" aria-label="Directional compass pointing to animal">
              <span class="compass-cardinal compass-n">N</span>
              <span class="compass-cardinal compass-e">E</span>
              <span class="compass-cardinal compass-s">S</span>
              <span class="compass-cardinal compass-w">W</span>
              <svg id="fc-arrow" class="compass-arrow" viewBox="0 0 80 80" aria-hidden="true">
                <polygon points="40,6 58,64 40,51 22,64" fill="#2D734E" stroke="#1D4D34" stroke-width="3" stroke-linejoin="round"/>
              </svg>
            </div>

            <div style="text-align:center;">
              <div id="fc-distance" class="tabular" style="font-size:2.1rem;font-weight:850;letter-spacing:-0.02em;color:var(--forest-950);">—</div>
              <div id="fc-cue" style="font-size:1rem;font-weight:650;color:var(--ink-primary);margin-top:4px;">Calculating direction…</div>
              <div style="font-size:0.86rem;color:var(--ink-secondary);margin-top:4px;">
                Target Bearing: <strong id="fc-bearing" class="tabular">—</strong> · Your Heading: <strong id="fc-heading" class="tabular">0°</strong>
              </div>
            </div>
          </div>
        </div>

        <div class="card-subtle" style="display:grid;gap:12px;">
          <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;">
            <strong>Simulated Compass &amp; Walk Controls</strong>
            <div style="display:flex;flex-wrap:wrap;gap:8px;">
              <button type="button" class="btn btn-soft btn-sm" id="fc-walk">Walk 25m Closer (Sim)</button>
              ${caps.camera ? `<button type="button" class="btn btn-secondary btn-sm" id="fc-camera">Try Camera AR Overlay</button>` : ""}
              ${caps.geolocation ? `<button type="button" class="btn btn-secondary btn-sm" id="fc-gps">Try Device GPS</button>` : ""}
            </div>
          </div>
          <div class="field">
            <label for="fc-heading-slider">Rotate Facing Heading (Simulated Compass)</label>
            <input id="fc-heading-slider" type="range" min="0" max="359" value="0" style="width:100%;height:34px;" />
          </div>
        </div>
      </div>
    `,
    footerHtml: `
      <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:space-between;width:100%;">
        <button type="button" class="btn btn-soft" id="fc-open-gmaps">${escapeHtml(t("map.navigateMaps"))}</button>
        <button type="button" class="btn btn-primary" data-modal-close>${escapeHtml(t("common.done"))}</button>
      </div>
    `,
    onMount(panel, close) {
      panelRef = panel;
      updateReadout();

      panel.querySelector("#fc-open-gmaps")?.addEventListener("click", () => {
        close();
        const topAlert = state.alerts.find((a) => a.cattleId === animal.id && a.status === "active") || null;
        openNavigateAnimalModal(animal, topAlert);
      });

      const slider = panel.querySelector("#fc-heading-slider");
      slider.addEventListener("input", () => {
        usingLiveCompass = false;
        deviceHeading = Number(slider.value);
        updateReadout();
      });

      panel.querySelector("#fc-walk").addEventListener("click", () => {
        // Step ~25% closer to target
        userLat += (animal.lat - userLat) * 0.28;
        userLng += (animal.lng - userLng) * 0.28;
        updateReadout();
      });

      const camBtn = panel.querySelector("#fc-camera");
      if (camBtn) {
        camBtn.addEventListener("click", async () => {
          try {
            cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
            const vid = panel.querySelector("#fc-video");
            vid.srcObject = cameraStream;
            camBtn.textContent = "Camera Active";
            camBtn.disabled = true;
          } catch {
            camBtn.textContent = "Camera Unavailable — Using Fallback";
            camBtn.disabled = true;
          }
        });
      }

      const gpsBtn = panel.querySelector("#fc-gps");
      if (gpsBtn) {
        gpsBtn.addEventListener("click", () => {
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              usingLiveGps = true;
              userLat = pos.coords.latitude;
              userLng = pos.coords.longitude;
              window.addEventListener("deviceorientation", onOrientation);
              gpsBtn.textContent = "Device GPS Connected";
              updateReadout();
            },
            () => {
              gpsBtn.textContent = "GPS Unavailable — Using Fallback";
              gpsBtn.disabled = true;
            },
            { timeout: 5000 }
          );
        });
      }
    },
  });
}
