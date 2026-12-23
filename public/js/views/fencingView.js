/** Virtual Fencing & Security view:
 * - Draw geofences, keep-out areas, water-point zones, and scheduled paddocks on map
 * - Edit name, type, schedule, alert settings with confirmation for schedule changes or deletions
 * - Display Escape, Stray, Tamper, Unexpected-Stop, and Vehicle-Speed alerts
 * - Configure In-App, Push, SMS, and Phone notification channels with external provider notes
 */

import { state, can, isOffline, loadBootstrap, locateAnimalOnMap, updateAlert, notify } from "../state/store.js";
import { apiRequest } from "../services/apiClient.js";
import { LiveMapController } from "../components/liveMap.js";
import { CHANNEL_INTEGRATION_INFO, requestBrowserNotificationPermission } from "../services/notificationService.js";
import { confirmDialog, openModal } from "../components/modal.js";
import { openAssignFollowupModal } from "../components/animalDrawer.js";
import { renderDeviceFreshnessStrip } from "../components/deviceBadge.js";
import { openNavigateAnimalModal } from "../components/navigateAnimalModal.js";
import { alertNeedsOnSiteResponse } from "../services/navigationService.js";
import { getEffectiveUnits, t } from "../i18n/index.js";
import { showToast } from "../components/toast.js";
import { escapeHtml, formatArea, formatRelativeTime, severityBadge } from "../utils/format.js";

let fenceMapCtrl = null;
let isDrawingZone = false;
let draftPoly = [];

const ZONE_TYPES = {
  geofence: { label: "Geofence Boundary", color: "#24553B", badge: "badge-ok" },
  keep_out: { label: "Keep-Out Hazard", color: "#B42318", badge: "badge-critical" },
  water_point: { label: "Water-Point Zone", color: "#1D5A6E", badge: "badge-info" },
  scheduled_paddock: { label: "Scheduled Paddock", color: "#B87D28", badge: "badge-warning" },
};

const ALERT_TYPE_LABELS = {
  escape: "Escape",
  stray: "Stray",
  tamper: "Collar Tamper",
  unexpected_stop: "Unexpected Stop",
  vehicle_speed: "Vehicle Speed (Theft Risk)",
};

export function cleanupFencingView() {
  if (fenceMapCtrl) {
    fenceMapCtrl.destroy();
    fenceMapCtrl = null;
  }
}

function openZoneEditorModal(existingZone = null, polygonOverride = null) {
  const isNew = !existingZone;
  const poly = polygonOverride || (existingZone ? existingZone.polygon : []);
  const sched = (existingZone && existingZone.schedule) || {
    enabled: existingZone ? existingZone.zoneType === "scheduled_paddock" : false,
    days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
    startTime: "06:00",
    endTime: "18:30",
  };
  const alertCfg = (existingZone && existingZone.alertSettings) || {
    severity: "critical",
    channels: ["inApp", "push", "sms"],
  };
  const allDays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

  openModal({
    title: isNew ? "Save New Virtual Fence Zone" : `Edit Zone — ${existingZone.name}`,
    subtitle: `${poly.length} polygon vertices on map`,
    bodyHtml: `
      <form id="zone-edit-form" class="form-grid">
        <div class="form-row-2">
          <div class="field">
            <label for="zn-name">Zone Name</label>
            <input id="zn-name" class="input" required value="${escapeHtml(existingZone ? existingZone.name : "")}" placeholder="e.g., West Clover Paddock C" />
          </div>
          <div class="field">
            <label for="zn-type">Zone Type</label>
            <select id="zn-type" class="select">
              ${Object.entries(ZONE_TYPES)
                .map(([k, v]) => `<option value="${k}" ${existingZone && existingZone.zoneType === k ? "selected" : ""}>${v.label}</option>`)
                .join("")}
            </select>
          </div>
        </div>

        <label class="toggle-row">
          <div>
            <strong>Zone Active</strong>
            <div class="field-hint">Pause to disable boundary alerts without deleting the zone.</div>
          </div>
          <span class="switch">
            <input id="zn-active" type="checkbox" ${!existingZone || existingZone.active ? "checked" : ""} />
            <span class="switch-slider"></span>
          </span>
        </label>

        <div class="card-subtle" style="display:grid;gap:10px;">
          <label class="toggle-row" style="padding:8px 10px;">
            <div>
              <strong>Scheduled Grazing Window</strong>
              <div class="field-hint">Automatically arm/disarm alerts by day and time.</div>
            </div>
            <span class="switch">
              <input id="zn-sched-on" type="checkbox" ${sched.enabled ? "checked" : ""} />
              <span class="switch-slider"></span>
            </span>
          </label>
          <div class="form-row-2">
            <div class="field">
              <label for="zn-start">Start Time</label>
              <input id="zn-start" type="time" class="input" value="${escapeHtml(sched.startTime || "06:00")}" />
            </div>
            <div class="field">
              <label for="zn-end">End Time</label>
              <input id="zn-end" type="time" class="input" value="${escapeHtml(sched.endTime || "18:30")}" />
            </div>
          </div>
          <div class="field">
            <label>Active Days</label>
            <div style="display:flex;flex-wrap:wrap;gap:6px;">
              ${allDays
                .map(
                  (d) => `
                  <label style="display:inline-flex;align-items:center;gap:5px;padding:6px 10px;border:1px solid var(--border-strong);border-radius:8px;background:#fff;cursor:pointer;">
                    <input type="checkbox" name="zn-day" value="${d}" ${(sched.days || []).includes(d) ? "checked" : ""} />
                    <span>${d}</span>
                  </label>
                `
                )
                .join("")}
            </div>
          </div>
        </div>

        <div class="form-row-2">
          <div class="field">
            <label for="zn-sev">Alert Severity</label>
            <select id="zn-sev" class="select">
              <option value="critical" ${alertCfg.severity === "critical" ? "selected" : ""}>Critical (Immediate Escalation)</option>
              <option value="warning" ${alertCfg.severity === "warning" ? "selected" : ""}>Warning</option>
              <option value="info" ${alertCfg.severity === "info" ? "selected" : ""}>Info Only</option>
            </select>
          </div>
          <div class="field">
            <label>Alert Channels</label>
            <div style="display:flex;flex-wrap:wrap;gap:8px;padding-top:6px;">
              ${["inApp", "push", "sms", "phone"]
                .map(
                  (ch) => `
                  <label style="display:inline-flex;align-items:center;gap:5px;font-size:0.88rem;">
                    <input type="checkbox" name="zn-ch" value="${ch}" ${(alertCfg.channels || []).includes(ch) ? "checked" : ""} />
                    <span>${ch === "inApp" ? "In-App" : ch.toUpperCase()}</span>
                  </label>
                `
                )
                .join("")}
            </div>
          </div>
        </div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Cancel</button>
      <button type="submit" form="zone-edit-form" class="btn btn-primary">${isNew ? "Save Zone" : "Save Changes"}</button>
    `,
    onMount(panel, close) {
      panel.querySelector("#zone-edit-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const payload = {
          farmId: state.activeFarm.id,
          name: panel.querySelector("#zn-name").value.trim(),
          zoneType: panel.querySelector("#zn-type").value,
          active: panel.querySelector("#zn-active").checked,
          polygon: poly,
          schedule: {
            enabled: panel.querySelector("#zn-sched-on").checked,
            startTime: panel.querySelector("#zn-start").value,
            endTime: panel.querySelector("#zn-end").value,
            days: [...panel.querySelectorAll("input[name='zn-day']:checked")].map((i) => i.value),
          },
          alertSettings: {
            severity: panel.querySelector("#zn-sev").value,
            channels: [...panel.querySelectorAll("input[name='zn-ch']:checked")].map((i) => i.value),
          },
        };

        const saveAction = async () => {
          try {
            if (isNew) {
              await apiRequest("/api/zones", { method: "POST", body: payload });
              isDrawingZone = false;
              draftPoly = [];
              showToast(`Created zone "${payload.name}".`);
            } else {
              await apiRequest(`/api/zones/${encodeURIComponent(existingZone.id)}`, { method: "PATCH", body: payload });
              showToast(`Updated zone "${payload.name}".`);
            }
            await loadBootstrap(state.activeFarm.id);
          } catch (err) {
            showToast(err.message, "error");
          }
        };

        // Confirm whenever a fence schedule or active status changes on an existing zone
        const scheduleChanged =
          !isNew &&
          (existingZone.active !== payload.active ||
            JSON.stringify(existingZone.schedule) !== JSON.stringify(payload.schedule));

        close();
        if (scheduleChanged) {
          confirmDialog({
            title: "Confirm Fence Schedule Change",
            message: `Changing the active status or grazing schedule of "${payload.name}" immediately affects perimeter monitoring for ${state.cattle.length} cattle on this farm. Proceed?`,
            confirmLabel: "Apply Schedule Change",
            onConfirm: saveAction,
          });
        } else {
          await saveAction();
        }
      });
    },
  });
}

export function renderFencingView() {
  const units = getEffectiveUnits(state.activeFarm);
  const securityAlerts = state.alerts.filter((a) => a.category === "fence" || a.category === "security");
  const canEditZones = can("manage_zones");
  const channels = (state.activeFarm && state.activeFarm.notifications && state.activeFarm.notifications.channels) || {};

  return `
    <div class="page-head">
      <div>
        <h1>${escapeHtml(t("fencing.title"))}</h1>
        <p class="page-subtitle">${escapeHtml(t("fencing.sub"))}</p>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;">
        ${
          canEditZones
            ? isDrawingZone
              ? `
                <button type="button" class="btn btn-secondary" id="fence-undo-pt" ${draftPoly.length === 0 ? "disabled" : ""}>${escapeHtml(t("fencing.undoPt"))}</button>
                <button type="button" class="btn btn-primary" id="fence-finish-draw" ${draftPoly.length < 3 ? "disabled" : ""}>${escapeHtml(t("fencing.finishPoly", { count: draftPoly.length }))}</button>
                <button type="button" class="btn btn-danger-outline" id="fence-cancel-draw">${escapeHtml(t("fencing.cancelDraw"))}</button>
              `
              : `<button type="button" class="btn btn-primary" id="fence-start-draw" ${isOffline() ? "disabled" : ""}>${escapeHtml(t("fencing.drawNew"))}</button>`
            : `<span class="badge badge-neutral">${escapeHtml(t("common.viewOnly"))}</span>`
        }
      </div>
    </div>

    ${
      isDrawingZone
        ? `<div class="notice notice-info" style="margin-bottom:14px;">
            <div><strong>Drawing Mode Active:</strong> Click or tap directly on the map below to place at least 3 corner points for your new zone, then click <strong>Finish Polygon</strong>.</div>
          </div>`
        : ""
    }

    <div class="grid-main-aside" style="margin-bottom:18px;">
      <section class="map-stage" style="min-height:460px;">
        <div class="map-toolbar">
          <strong>Interactive Earth Fence Map</strong>
          <span class="badge badge-demo">Simulated GPS &amp; Collar Fence</span>
          <div class="pill-group" role="group" aria-label="Fence map base layer" style="margin-inline-start:auto;">
            ${[
              ["satellite", t("map.layerSatellite")],
              ["terrain", t("map.layerTerrain")],
              ["street", t("map.layerStreet")],
            ]
              .map(
                ([l, lbl]) =>
                  `<button type="button" class="pill-btn ${state.mapLayer === l ? "active" : ""}" style="min-height:34px;padding:3px 9px;" data-fmap-layer="${l}">${escapeHtml(lbl)}</button>`
              )
              .join("")}
          </div>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn btn-sm btn-secondary" id="fmap-zoom-in" aria-label="Zoom in">+</button>
            <button type="button" class="btn btn-sm btn-secondary" id="fmap-zoom-out" aria-label="Zoom out">−</button>
            <button type="button" class="btn btn-sm btn-secondary" id="fmap-fit" aria-label="Fit herd">⌖</button>
            <button type="button" class="btn btn-sm btn-secondary" id="fmap-my-loc" aria-label="Show my location">📍</button>
          </div>
        </div>
        <div class="map-canvas-host" style="min-height:400px;">
          <div id="hg-fence-map-canvas" class="map-surface ${isDrawingZone ? "drawing" : ""}" role="region" aria-label="Interactive Earth virtual fencing map"></div>
        </div>
      </section>

      <section class="card" style="display:grid;gap:12px;">
        <div class="card-header" style="margin-bottom:0;">
          <h2>${escapeHtml(t("fencing.zonesTitle", { count: state.zones.length }))}</h2>
        </div>
        ${
          state.zones.length === 0
            ? `<div class="empty-state"><h3>No zones yet</h3><p>Draw a pasture geofence to start boundary monitoring.</p></div>`
            : `<div style="display:grid;gap:10px;">
                ${state.zones
                  .map((z) => {
                    const meta = ZONE_TYPES[z.zoneType] || ZONE_TYPES.geofence;
                    const schedTxt =
                      z.schedule && z.schedule.enabled
                        ? `${(z.schedule.days || []).join(", ")} · ${z.schedule.startTime}–${z.schedule.endTime}`
                        : "Always armed (24/7)";
                    return `
                      <div class="card-subtle" style="border-left:4px solid ${escapeHtml(z.color)};display:grid;gap:8px;">
                        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
                          <div>
                            <div style="font-weight:750;">${escapeHtml(z.name)}</div>
                            <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:4px;">
                              <span class="badge ${meta.badge}">${meta.label}</span>
                              <span class="badge ${z.active ? "badge-ok" : "badge-neutral"}">${z.active ? "Active" : "Paused"}</span>
                              <span class="badge badge-neutral tabular">${formatArea(z.areaHa, units)}</span>
                            </div>
                          </div>
                        </div>
                        <div style="font-size:0.84rem;color:var(--ink-secondary);">
                          Schedule: <strong>${escapeHtml(schedTxt)}</strong>
                        </div>
                        ${
                          canEditZones
                            ? `<div style="display:flex;flex-wrap:wrap;gap:8px;">
                                <button type="button" class="btn btn-secondary btn-sm" data-zone-edit="${escapeHtml(z.id)}" ${isOffline() ? "disabled" : ""}>Edit</button>
                                <button type="button" class="btn btn-soft btn-sm" data-zone-toggle="${escapeHtml(z.id)}" ${isOffline() ? "disabled" : ""}>${z.active ? "Pause" : "Activate"}</button>
                                <button type="button" class="btn btn-danger-outline btn-sm" data-zone-delete="${escapeHtml(z.id)}" ${isOffline() ? "disabled" : ""}>Delete</button>
                              </div>`
                            : ""
                        }
                      </div>
                    `;
                  })
                  .join("")}
              </div>`
        }
      </section>
    </div>

    <div class="grid-2">
      <section class="card">
        <div class="card-header">
          <div>
            <h2>${escapeHtml(t("fencing.alertsTitle"))}</h2>
            <p class="page-subtitle">Escape, stray, collar tamper, unexpected stop, and vehicle-speed theft detection.</p>
          </div>
          <span class="badge badge-demo">${escapeHtml(t("demo.badge"))}</span>
        </div>
        <div class="alert-list">
          ${
            securityAlerts.length === 0
              ? `<div class="empty-state"><h3>No security alerts</h3><p>All animals are inside active zones.</p></div>`
              : securityAlerts
                  .map(
                    (a) => `
                    <div class="alert-card sev-${escapeHtml(a.severity)} ${a.status !== "active" ? "is-acked" : ""}">
                      <div class="alert-top">
                        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                          ${severityBadge(a.severity)}
                          <span class="badge badge-neutral">${escapeHtml(ALERT_TYPE_LABELS[a.alertType] || a.alertType)}</span>
                          <span class="badge badge-demo">Simulated</span>
                        </div>
                        <span style="font-size:0.82rem;color:var(--ink-muted);">${formatRelativeTime(a.createdAt)}</span>
                      </div>
                      <div>
                        <div style="font-weight:750;">${escapeHtml(a.title)}</div>
                        <p style="font-size:0.9rem;color:var(--ink-secondary);margin-top:3px;">${escapeHtml(a.description)}</p>
                      </div>
                      <div class="alert-meta">
                        <span><strong>${escapeHtml(a.earTag)} ${escapeHtml(a.animalName)}</strong></span>
                        <span>${escapeHtml(a.locationText)}</span>
                      </div>
                      ${(() => {
                        const cl = a.cattleId ? state.collars.find((c) => c.cattleId === a.cattleId) : null;
                        return cl ? renderDeviceFreshnessStrip(cl, { compact: true }) : "";
                      })()}
                      <div class="alert-actions">
                        ${alertNeedsOnSiteResponse(a) ? `<button type="button" class="btn btn-primary btn-sm" data-sec-navigate="${escapeHtml(a.id)}">${escapeHtml(t("common.navigateToAnimal"))}</button>` : ""}
                        ${a.cattleId ? `<button type="button" class="btn btn-soft btn-sm" data-sec-locate="${escapeHtml(a.cattleId)}">${escapeHtml(t("common.locateOnMap"))}</button>` : ""}
                        ${
                          a.status === "active"
                            ? `<button type="button" class="btn btn-secondary btn-sm" data-sec-ack="${escapeHtml(a.id)}">${escapeHtml(t("common.acknowledge"))}</button>`
                            : `<span class="badge badge-ok">${escapeHtml(t("common.acknowledged"))}</span>`
                        }
                        <button type="button" class="btn btn-secondary btn-sm" data-sec-followup="${escapeHtml(a.id)}">${escapeHtml(t("common.assignFollowup"))}</button>
                      </div>
                    </div>
                  `
                  )
                  .join("")
          }
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2>${escapeHtml(t("fencing.channelsTitle"))}</h2>
            <p class="page-subtitle">Configure how urgent security alerts reach your team.</p>
          </div>
          ${!can("manage_farm_settings") ? `<span class="badge badge-neutral">Owner Managed</span>` : ""}
        </div>

        <div style="display:grid;gap:10px;">
          ${CHANNEL_INTEGRATION_INFO.map((ch) => {
            const cfg = channels[ch.key] || { enabled: ch.key === "inApp" };
            return `
              <div class="toggle-row">
                <div>
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                    <strong>${escapeHtml(ch.label)}</strong>
                    ${
                      ch.externalRequired
                        ? `<span class="badge badge-warning">External Provider Needed</span>`
                        : `<span class="badge badge-ok">Ready</span>`
                    }
                  </div>
                  <div style="font-size:0.84rem;color:var(--ink-secondary);margin-top:2px;">${escapeHtml(ch.description)}</div>
                  <div style="font-size:0.78rem;color:var(--ink-muted);margin-top:2px;">Integration point: ${escapeHtml(ch.provider)}</div>
                </div>
                <label class="switch">
                  <input type="checkbox" data-channel-toggle="${ch.key}" ${cfg.enabled ? "checked" : ""} ${!can("manage_farm_settings") || isOffline() ? "disabled" : ""} />
                  <span class="switch-slider"></span>
                </label>
              </div>
            `;
          }).join("")}
        </div>

        <div style="margin-top:14px;display:flex;flex-wrap:wrap;gap:10px;align-items:center;">
          <button type="button" class="btn btn-secondary btn-sm" id="test-browser-notif">Check Browser Push Permission</button>
          <span style="font-size:0.82rem;color:var(--ink-muted);">Critical theft &amp; escape alerts override quiet hours.</span>
        </div>
      </section>
    </div>
  `;
}

export function mountFencingView(root) {
  cleanupFencingView();
  const canvas = root.querySelector("#hg-fence-map-canvas");
  if (canvas) {
    fenceMapCtrl = new LiveMapController(canvas, {
      farm: state.activeFarm,
      cattle: state.cattle,
      collars: state.collars,
      alerts: state.alerts,
      zones: state.zones,
      layer: state.mapLayer,
      drawingMode: isDrawingZone,
      draftPolygon: draftPoly,
      demoMode: state.demoMode,
      onDraftChange(pts) {
        draftPoly = pts;
        const finishBtn = root.querySelector("#fence-finish-draw");
        const undoBtn = root.querySelector("#fence-undo-pt");
        if (finishBtn) {
          finishBtn.textContent = t("fencing.finishPoly", { count: pts.length });
          finishBtn.disabled = pts.length < 3;
        }
        if (undoBtn) undoBtn.disabled = pts.length === 0;
      },
      onSelectAnimal(cow) {
        locateAnimalOnMap(cow.id);
      },
      onNavigateAnimal(cow, alertObj) {
        openNavigateAnimalModal(cow, alertObj);
      },
      onLocationStatus(res) {
        if (res.status !== "granted" && res.status !== "checking") {
          showToast(res.message, "warning");
        }
      },
    });
  }

  const startBtn = root.querySelector("#fence-start-draw");
  if (startBtn) {
    startBtn.addEventListener("click", () => {
      isDrawingZone = true;
      draftPoly = [];
      notify();
    });
  }
  const undoBtn = root.querySelector("#fence-undo-pt");
  if (undoBtn) {
    undoBtn.addEventListener("click", () => {
      draftPoly = draftPoly.slice(0, -1);
      notify();
    });
  }
  const cancelBtn = root.querySelector("#fence-cancel-draw");
  if (cancelBtn) {
    cancelBtn.addEventListener("click", () => {
      isDrawingZone = false;
      draftPoly = [];
      notify();
    });
  }
  const finishBtn = root.querySelector("#fence-finish-draw");
  if (finishBtn) {
    finishBtn.addEventListener("click", () => {
      if (draftPoly.length >= 3) {
        openZoneEditorModal(null, draftPoly);
      }
    });
  }

  root.querySelectorAll("[data-fmap-layer]").forEach((btn) =>
    btn.addEventListener("click", () => {
      state.mapLayer = btn.dataset.fmapLayer;
      root.querySelectorAll("[data-fmap-layer]").forEach((b) =>
        b.classList.toggle("active", b.dataset.fmapLayer === state.mapLayer)
      );
      fenceMapCtrl?.setLayer(state.mapLayer);
    })
  );
  root.querySelector("#fmap-zoom-in")?.addEventListener("click", () => fenceMapCtrl?.zoomBy(1));
  root.querySelector("#fmap-zoom-out")?.addEventListener("click", () => fenceMapCtrl?.zoomBy(-1));
  root.querySelector("#fmap-fit")?.addEventListener("click", () => fenceMapCtrl?.fitHerd());
  root.querySelector("#fmap-my-loc")?.addEventListener("click", () => fenceMapCtrl?.locateUser());

  root.querySelectorAll("[data-zone-edit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const zone = state.zones.find((z) => z.id === btn.dataset.zoneEdit);
      if (zone) openZoneEditorModal(zone);
    });
  });

  root.querySelectorAll("[data-zone-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const zone = state.zones.find((z) => z.id === btn.dataset.zoneToggle);
      if (!zone) return;
      confirmDialog({
        title: zone.active ? "Pause Virtual Fence Zone?" : "Activate Virtual Fence Zone?",
        message: `${zone.active ? "Pausing" : "Activating"} "${zone.name}" changes active boundary monitoring for your herd. Confirm this schedule update?`,
        confirmLabel: zone.active ? "Pause Zone" : "Activate Zone",
        onConfirm: async () => {
          try {
            await apiRequest(`/api/zones/${encodeURIComponent(zone.id)}`, {
              method: "PATCH",
              body: { active: !zone.active },
            });
            await loadBootstrap(state.activeFarm.id);
            showToast(`Zone "${zone.name}" ${zone.active ? "paused" : "activated"}.`);
          } catch (err) {
            showToast(err.message, "error");
          }
        },
      });
    });
  });

  root.querySelectorAll("[data-zone-delete]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const zone = state.zones.find((z) => z.id === btn.dataset.zoneDelete);
      if (!zone) return;
      confirmDialog({
        title: `Delete "${zone.name}"?`,
        message: "Deleting this zone permanently removes its polygon boundary and active alerts. This action cannot be undone.",
        confirmLabel: "Delete Zone",
        danger: true,
        onConfirm: async () => {
          try {
            await apiRequest(`/api/zones/${encodeURIComponent(zone.id)}`, { method: "DELETE" });
            await loadBootstrap(state.activeFarm.id);
            showToast(`Deleted zone "${zone.name}".`);
          } catch (err) {
            showToast(err.message, "error");
          }
        },
      });
    });
  });

  root.querySelectorAll("[data-sec-navigate]").forEach((b) =>
    b.addEventListener("click", () => {
      const a = state.alerts.find((x) => x.id === b.dataset.secNavigate);
      const cow = a && a.cattleId ? state.cattle.find((c) => c.id === a.cattleId) : null;
      openNavigateAnimalModal(cow, a || null);
    })
  );
  root.querySelectorAll("[data-sec-locate]").forEach((b) =>
    b.addEventListener("click", () => locateAnimalOnMap(b.dataset.secLocate))
  );
  root.querySelectorAll("[data-sec-ack]").forEach((b) =>
    b.addEventListener("click", () => updateAlert(b.dataset.secAck, { status: "acknowledged" }))
  );
  root.querySelectorAll("[data-sec-followup]").forEach((b) =>
    b.addEventListener("click", () => {
      const a = state.alerts.find((x) => x.id === b.dataset.secFollowup);
      const cow = a && a.cattleId ? state.cattle.find((c) => c.id === a.cattleId) : null;
      openAssignFollowupModal(cow, a);
    })
  );

  root.querySelectorAll("[data-channel-toggle]").forEach((chk) => {
    chk.addEventListener("change", async () => {
      const key = chk.dataset.channelToggle;
      const notifs = structuredClone(state.activeFarm.notifications || { channels: {} });
      notifs.channels = notifs.channels || {};
      notifs.channels[key] = { ...(notifs.channels[key] || {}), enabled: chk.checked };
      try {
        await apiRequest(`/api/farms/${encodeURIComponent(state.activeFarm.id)}`, {
          method: "PATCH",
          body: { notifications: notifs },
        });
        await loadBootstrap(state.activeFarm.id);
        showToast("Updated notification channel preference.");
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  });

  root.querySelector("#test-browser-notif")?.addEventListener("click", async () => {
    const res = await requestBrowserNotificationPermission();
    showToast(
      res.supported
        ? `Browser notification permission: ${res.permission}. Full background push requires VAPID/FCM server setup.`
        : "Browser Notification API is not supported on this device.",
      res.permission === "granted" ? "success" : "warning"
    );
  });
}
