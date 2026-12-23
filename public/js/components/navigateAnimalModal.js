/** Pre-navigation modal for launching Google Maps directions to an alerted or selected animal.
 *
 * - Displays latest coordinates, timestamp, device connection status, and simulated demo banner
 * - Explains stale/offline/unavailable coordinates and lets the user decide before opening Maps
 * - Requests farmer GPS for origin (falling back cleanly to destination-only if permission denied)
 * - Keeps the alert visible in HerdGuard after opening Google Maps (mobile app / desktop new tab)
 * - Always provides copyable coordinates & map link fallback if Google Maps cannot be opened
 */

import { openModal } from "./modal.js";
import { renderDeviceFreshnessStrip } from "./deviceBadge.js";
import { showToast } from "./toast.js";
import { state, openAnimalProfile, openDeviceDetail, updateAlert } from "../state/store.js";
import { getEffectiveUnits, t } from "../i18n/index.js";
import {
  assessNavigationLocation,
  buildGoogleMapsLabeledUrls,
  buildShareableLocationText,
  copyTextToClipboard,
  detectNavigationPlatform,
  formatCoordinates,
  openGoogleMapsNavigation,
  requestFarmerLocation,
} from "../services/navigationService.js";
import { bearingDegrees, cardinalDirection, haversineMeters } from "../services/sensorService.js";
import {
  escapeHtml,
  formatDateTime,
  formatDistance,
  formatRelativeTime,
  severityBadge,
} from "../utils/format.js";

export function openNavigateAnimalModal(animalOrId, alertObj = null) {
  const animal =
    typeof animalOrId === "string"
      ? state.cattle.find((c) => c.id === animalOrId) || null
      : animalOrId || (alertObj && alertObj.cattleId ? state.cattle.find((c) => c.id === alertObj.cattleId) : null);

  const resolvedAlert =
    alertObj ||
    (animal ? state.alerts.find((a) => a.cattleId === animal.id && a.status === "active") || null : null);

  const collar = animal
    ? state.collars.find((c) => c.cattleId === animal.id || c.id === animal.collarId) || null
    : null;

  const platform = detectNavigationPlatform();
  const units = getEffectiveUnits(state.activeFarm);
  const loc = assessNavigationLocation({
    animal,
    collar,
    alertObj: resolvedAlert,
    demoMode: state.demoMode,
  });

  // Default travel mode: Driving for fast theft/off-farm alerts, Walking for on-pasture alerts
  let travelMode =
    resolvedAlert && (resolvedAlert.alertType === "vehicle_speed" || resolvedAlert.alertType === "escape")
      ? "driving"
      : "walking";
  let farmerLoc = { status: "checking", lat: null, lng: null, accuracyM: null, message: "Checking your current GPS location…" };
  let lastKnownConfirmed = !loc.needsCaution;
  let launchedState = null; // { opened, blocked, method }

  const getUrls = () =>
    buildGoogleMapsLabeledUrls({
      destLat: loc.lat,
      destLng: loc.lng,
      originLat: farmerLoc.status === "granted" ? farmerLoc.lat : null,
      originLng: farmerLoc.status === "granted" ? farmerLoc.lng : null,
      label: loc.label,
      travelMode,
    });

  const platformHint =
    platform === "desktop"
      ? "Desktop: Opens Google Maps directions in a new browser tab. This HerdGuard alert stays open."
      : platform === "android"
        ? "Android: Opens the Google Maps app when installed (or your mobile browser). Return to this tab for live HerdGuard updates."
        : "Mobile: Opens the Google Maps app when installed (or Safari/browser). Return to this tab for live HerdGuard updates.";

  openModal({
    title: t("navModal.title", { label: loc.label }),
    subtitle: t("navModal.subtitle", { area: loc.locationText }),
    large: true,
    bodyHtml: `
      <div style="display:grid;gap:14px;" id="nav-modal-root">
        ${
          loc.isSimulated
            ? `<div class="notice notice-demo" role="status">
                <div>
                  <strong>${escapeHtml(t("navModal.demoNoticeTitle"))}</strong> ${escapeHtml(t("navModal.demoNoticeText"))}
                </div>
              </div>`
            : ""
        }

        <div class="notice notice-info" role="note">
          <div>
            <strong>${escapeHtml(t("navModal.staticNoticeTitle"))}</strong> ${escapeHtml(t("navModal.staticNoticeText"))}
          </div>
        </div>

        ${
          resolvedAlert
            ? `<div class="alert-card sev-${escapeHtml(resolvedAlert.severity)}" style="padding:12px 14px;" id="nav-alert-banner">
                <div class="alert-top">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    ${severityBadge(resolvedAlert.severity)}
                    <span class="badge badge-neutral">${escapeHtml(resolvedAlert.category.toUpperCase())}</span>
                    <span style="font-size:0.8rem;color:var(--ink-muted);">${formatRelativeTime(resolvedAlert.createdAt)}</span>
                  </div>
                  <span id="nav-alert-status-slot">
                    ${
                      resolvedAlert.status === "active"
                        ? `<button type="button" class="btn btn-secondary btn-sm" style="min-height:32px;padding:3px 10px;font-size:0.8rem;" id="nav-ack-alert">${escapeHtml(t("common.acknowledge"))}</button>`
                        : `<span class="badge badge-ok">${escapeHtml(t("common.acknowledged"))}</span>`
                    }
                  </span>
                </div>
                <div style="font-weight:750;font-size:0.95rem;">${escapeHtml(resolvedAlert.title)}</div>
                <div style="font-size:0.86rem;color:var(--ink-secondary);">${escapeHtml(resolvedAlert.description)}</div>
              </div>`
            : ""
        }

        <div class="card-subtle" style="display:grid;gap:10px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <div>
              <div style="font-size:0.78rem;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:var(--ink-muted);">${escapeHtml(t("navModal.destHeading"))}</div>
              <div style="font-size:1.05rem;font-weight:800;margin-top:2px;">${escapeHtml(loc.label)}</div>
            </div>
            ${
              collar
                ? `<button type="button" class="btn btn-secondary btn-sm" style="min-height:34px;padding:4px 10px;font-size:0.8rem;" id="nav-open-device">${escapeHtml(collar.id)} →</button>`
                : ""
            }
          </div>

          ${renderDeviceFreshnessStrip(collar)}

          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px;font-size:0.88rem;">
            <div style="background:var(--bg-surface);border:1px solid var(--border-subtle);border-radius:10px;padding:8px 10px;">
              <div style="font-size:0.76rem;color:var(--ink-muted);">${escapeHtml(t("navModal.latestCoords"))}</div>
              <div class="tabular" style="font-family:var(--font-mono);font-weight:750;margin-top:2px;" id="nav-coords-val">
                ${escapeHtml(formatCoordinates(loc.lat, loc.lng))}
              </div>
            </div>
            <div style="background:var(--bg-surface);border:1px solid var(--border-subtle);border-radius:10px;padding:8px 10px;">
              <div style="font-size:0.76rem;color:var(--ink-muted);">${escapeHtml(t("navModal.lastReported"))}</div>
              <div style="font-weight:700;margin-top:2px;">
                ${loc.timestamp ? `${formatRelativeTime(loc.timestamp)} · ${formatDateTime(loc.timestamp)}` : "—"}
              </div>
            </div>
            <div style="background:var(--bg-surface);border:1px solid var(--border-subtle);border-radius:10px;padding:8px 10px;">
              <div style="font-size:0.76rem;color:var(--ink-muted);">${escapeHtml(t("navModal.reportedArea"))}</div>
              <div style="font-weight:700;margin-top:2px;">${escapeHtml(loc.locationText)}</div>
            </div>
          </div>
        </div>

        ${
          loc.needsCaution
            ? `<div class="notice ${!loc.available || loc.isOffline ? "notice-critical" : "notice-warning"}" role="alert">
                <div style="display:grid;gap:8px;">
                  <div>
                    <strong>${escapeHtml(loc.cautionTitle)}:</strong> ${escapeHtml(loc.cautionReason)}
                  </div>
                  ${
                    loc.available
                      ? `<label style="display:flex;align-items:center;gap:10px;cursor:pointer;font-weight:700;padding:6px 10px;background:rgba(255,255,255,0.72);border-radius:8px;border:1px solid var(--border-strong);">
                          <input type="checkbox" id="nav-confirm-last-known" style="width:20px;height:20px;accent-color:var(--forest-700);" />
                          <span>${escapeHtml(t("navModal.confirmLastKnown"))}</span>
                        </label>`
                      : ""
                  }
                </div>
              </div>`
            : ""
        }

        ${
          loc.available
            ? `<div class="card-subtle" style="display:grid;gap:10px;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                  <div>
                    <div style="font-size:0.8rem;font-weight:750;">${escapeHtml(t("navModal.startingPoint"))}</div>
                    <div id="nav-origin-status" style="font-size:0.84rem;color:var(--ink-secondary);margin-top:2px;">
                      ${escapeHtml(t("navModal.checkingGps"))}
                    </div>
                  </div>
                  <button type="button" class="btn btn-secondary btn-sm" id="nav-retry-gps" style="min-height:36px;">${escapeHtml(t("navModal.refreshGps"))}</button>
                </div>

                <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding-top:8px;border-top:1px solid var(--border-subtle);">
                  <span style="font-size:0.84rem;font-weight:700;">${escapeHtml(t("navModal.travelMode"))}</span>
                  <div class="pill-group" role="group" aria-label="${escapeHtml(t("navModal.travelMode"))}">
                    <button type="button" class="pill-btn ${travelMode === "driving" ? "active" : ""}" data-nav-mode="driving" style="min-height:38px;">${escapeHtml(t("navModal.driving"))}</button>
                    <button type="button" class="pill-btn ${travelMode === "walking" ? "active" : ""}" data-nav-mode="walking" style="min-height:38px;">${escapeHtml(t("navModal.walking"))}</button>
                  </div>
                </div>

                <div style="font-size:0.8rem;color:var(--ink-muted);">${escapeHtml(platformHint)}</div>
              </div>`
            : ""
        }

        <div id="nav-launch-feedback" style="display:none;"></div>

        ${
          loc.available
            ? `<div class="card-subtle" style="display:grid;gap:10px;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                  <strong style="font-size:0.88rem;">${escapeHtml(t("navModal.fallbackTitle"))}</strong>
                  <span style="font-size:0.78rem;color:var(--ink-muted);">${escapeHtml(t("navModal.fallbackHint"))}</span>
                </div>
                <div style="display:flex;flex-wrap:wrap;gap:8px;">
                  <button type="button" class="btn btn-secondary btn-sm" id="nav-copy-coords">${escapeHtml(t("navModal.copyCoords", { coords: formatCoordinates(loc.lat, loc.lng, 5) }))}</button>
                  <button type="button" class="btn btn-secondary btn-sm" id="nav-copy-link">${escapeHtml(t("navModal.copyLink"))}</button>
                  <a id="nav-direct-pin-link" class="btn btn-soft btn-sm" href="#" target="_blank" rel="noopener noreferrer">
                    ${escapeHtml(t("navModal.openPin", { label: loc.label }))}
                  </a>
                </div>
              </div>`
            : ""
        }
      </div>
    `,
    footerHtml: `
      <div style="display:flex;flex-wrap:wrap;gap:8px;width:100%;justify-content:space-between;align-items:center;">
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-secondary" data-modal-close>${escapeHtml(t("navModal.stayBtn"))}</button>
          ${animal ? `<button type="button" class="btn btn-soft" id="nav-open-profile">${escapeHtml(t("navModal.animalProfileBtn"))}</button>` : ""}
        </div>
        ${
          loc.available
            ? `<button type="button" class="btn btn-primary" id="nav-launch-btn" ${loc.needsCaution ? "disabled" : ""}>
                ${escapeHtml(loc.needsCaution ? t("navModal.navLastKnownBtn") : t("navModal.openDirectionsBtn"))}
              </button>`
            : ""
        }
      </div>
    `,
    onMount(panel, close) {
      const originEl = panel.querySelector("#nav-origin-status");
      const launchBtn = panel.querySelector("#nav-launch-btn");
      const feedbackEl = panel.querySelector("#nav-launch-feedback");
      const pinLink = panel.querySelector("#nav-direct-pin-link");
      const confirmChk = panel.querySelector("#nav-confirm-last-known");

      const syncLinksAndUi = () => {
        const urls = getUrls();
        if (pinLink) {
          pinLink.href = platform === "android" ? urls.androidGeoUrl : urls.labeledPinUrl;
          if (platform === "android") {
            pinLink.removeAttribute("target");
          } else {
            pinLink.setAttribute("target", "_blank");
          }
        }
        if (launchBtn) {
          launchBtn.disabled = !lastKnownConfirmed;
        }
        if (originEl) {
          if (farmerLoc.status === "checking") {
            originEl.textContent = "Checking your current GPS location…";
          } else if (farmerLoc.status === "granted") {
            const distM = haversineMeters(farmerLoc.lat, farmerLoc.lng, loc.lat, loc.lng);
            const brg = bearingDegrees(farmerLoc.lat, farmerLoc.lng, loc.lat, loc.lng);
            const card = cardinalDirection(brg);
            originEl.innerHTML = `<span class="badge badge-ok" style="margin-right:6px;">GPS Ready</span> ${formatDistance(distM, units)} away (${Math.round(brg)}° ${card}) · Origin ${escapeHtml(formatCoordinates(farmerLoc.lat, farmerLoc.lng, 4))}`;
          } else {
            originEl.innerHTML = `<span class="badge badge-warning" style="margin-right:6px;">Destination Only</span> ${escapeHtml(farmerLoc.message)}`;
          }
        }

        if (feedbackEl && launchedState) {
          feedbackEl.style.display = "block";
          if (launchedState.blocked) {
            feedbackEl.innerHTML = `
              <div class="notice notice-warning" role="alert">
                <div style="display:grid;gap:8px;">
                  <div>
                    <strong>Browser blocked opening Google Maps automatically.</strong> Tap the direct link below or copy the coordinates to open them in Google Maps manually:
                  </div>
                  <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
                    <a class="btn btn-primary btn-sm" href="${escapeHtml(urls.directionsUrl)}" target="_blank" rel="noopener noreferrer">Open Google Maps Directly →</a>
                    <code style="font-size:0.82rem;background:#fff;padding:4px 8px;border-radius:6px;border:1px solid var(--border-strong);">${escapeHtml(formatCoordinates(loc.lat, loc.lng))}</code>
                  </div>
                </div>
              </div>
            `;
          } else {
            feedbackEl.innerHTML = `
              <div class="notice notice-ok" role="status">
                <div>
                  <strong>Google Maps opened (${platform === "desktop" ? "new tab" : "Maps app / browser"}).</strong>
                  This HerdGuard alert stays visible here — return anytime to check updated collar readings or mark the alert acknowledged.
                </div>
              </div>
            `;
          }
        }
      };

      const fetchGps = async () => {
        if (!loc.available) return;
        farmerLoc = { status: "checking", lat: null, lng: null, accuracyM: null, message: "Checking your current GPS location…" };
        syncLinksAndUi();
        farmerLoc = await requestFarmerLocation({ timeoutMs: 5500 });
        syncLinksAndUi();
      };

      if (confirmChk) {
        confirmChk.addEventListener("change", () => {
          lastKnownConfirmed = confirmChk.checked;
          syncLinksAndUi();
        });
      }

      panel.querySelectorAll("[data-nav-mode]").forEach((btn) => {
        btn.addEventListener("click", () => {
          travelMode = btn.dataset.navMode;
          panel.querySelectorAll("[data-nav-mode]").forEach((b) =>
            b.classList.toggle("active", b.dataset.navMode === travelMode)
          );
          syncLinksAndUi();
        });
      });

      panel.querySelector("#nav-retry-gps")?.addEventListener("click", fetchGps);

      panel.querySelector("#nav-copy-coords")?.addEventListener("click", async () => {
        const text = `${loc.label}: ${formatCoordinates(loc.lat, loc.lng)}`;
        const ok = await copyTextToClipboard(text);
        showToast(ok ? `Copied coordinates for ${loc.label}.` : "Could not access clipboard — copy coordinates from the box above.", ok ? "success" : "warning");
      });

      panel.querySelector("#nav-copy-link")?.addEventListener("click", async () => {
        const urls = getUrls();
        const text = buildShareableLocationText({
          animal,
          alertObj: resolvedAlert,
          destLat: loc.lat,
          destLng: loc.lng,
          directionsUrl: urls.directionsUrl,
        });
        const ok = await copyTextToClipboard(text);
        showToast(ok ? "Copied animal label, coordinates, and Google Maps link." : "Clipboard unavailable — copy the link directly.", ok ? "success" : "warning");
      });

      launchBtn?.addEventListener("click", () => {
        const urls = getUrls();
        launchedState = openGoogleMapsNavigation({ directionsUrl: urls.directionsUrl, platform });
        syncLinksAndUi();
        if (launchedState.opened) {
          showToast(`Opening Google Maps directions to ${loc.label}. Alert remains open in HerdGuard.`);
        } else {
          showToast("Popup blocked — use the direct Google Maps link or copy coordinates below.", "warning");
        }
      });

      panel.querySelector("#nav-ack-alert")?.addEventListener("click", async () => {
        if (!resolvedAlert) return;
        await updateAlert(resolvedAlert.id, { status: "acknowledged" });
        const slot = panel.querySelector("#nav-alert-status-slot");
        if (slot) slot.innerHTML = `<span class="badge badge-ok">Acknowledged</span>`;
      });

      panel.querySelector("#nav-open-device")?.addEventListener("click", () => {
        if (!collar) return;
        close();
        openDeviceDetail(collar.id);
      });

      panel.querySelector("#nav-open-profile")?.addEventListener("click", () => {
        if (!animal) return;
        close();
        openAnimalProfile(animal.id);
      });

      syncLinksAndUi();
      fetchGps();
    },
  });
}
