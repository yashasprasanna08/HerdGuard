/** Quick animal detail panel shown beside or below the Live Map when a pin is selected. */

import {
  state,
  openAnimalProfile,
  openDeviceDetail,
  updateAlert,
  createFollowup,
} from "../state/store.js";
import { renderDeviceFreshnessStrip } from "./deviceBadge.js";
import { getEffectiveUnits, t } from "../i18n/index.js";
import {
  escapeHtml,
  formatRelativeTime,
  formatSpeed,
  formatWeight,
  groupLabel,
  statusBadge,
  severityBadge,
} from "../utils/format.js";
import { renderAnimalAvatar } from "../utils/cowArt.js";
import { openFindCowModal } from "./findCowModal.js";
import { openNavigateAnimalModal } from "./navigateAnimalModal.js";
import { openModal } from "./modal.js";

export function openAssignFollowupModal(animal, alertObj = null) {
  const members = state.team.filter((m) => m.status !== "inactive");
  const assigneeOptions = (members.length ? members : [{ name: state.user.name, role: state.user.role }])
    .map((m) => `<option value="${escapeHtml(m.name)}">${escapeHtml(m.name)} (${escapeHtml(m.role)})</option>`)
    .join("");
  const today = new Date().toISOString().slice(0, 10);

  openModal({
    title: `Assign Follow-up${animal ? ` — ${animal.earTag} ${animal.name}` : ""}`,
    subtitle: alertObj ? `Linked to alert: ${alertObj.title}` : "Assign an outdoor check or veterinary follow-up.",
    bodyHtml: `
      <form id="hg-followup-form" class="form-grid">
        <div class="field">
          <label for="fu-title">Action Required</label>
          <input id="fu-title" class="input" required value="${escapeHtml(alertObj ? `Check ${animal ? animal.earTag : ""} — ${alertObj.title}` : `Field inspection for ${animal ? animal.earTag : ""}`)}" />
        </div>
        <div class="form-row-2">
          <div class="field">
            <label for="fu-assignee">Assign To</label>
            <select id="fu-assignee" class="select">${assigneeOptions}</select>
          </div>
          <div class="field">
            <label for="fu-due">Due Date</label>
            <input id="fu-due" type="date" class="input" value="${today}" required />
          </div>
        </div>
        <div class="field">
          <label for="fu-priority">Priority</label>
          <select id="fu-priority" class="select">
            <option value="high" ${alertObj && alertObj.severity === "critical" ? "selected" : ""}>High Priority</option>
            <option value="normal" ${!alertObj || alertObj.severity !== "critical" ? "selected" : ""}>Normal</option>
            <option value="low">Low</option>
          </select>
        </div>
        <div class="field">
          <label for="fu-notes">Instructions / Notes</label>
          <textarea id="fu-notes" class="textarea" placeholder="E.g., Check north fence latch, inspect hooves, verify water trough…"></textarea>
        </div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Cancel</button>
      <button type="submit" form="hg-followup-form" class="btn btn-primary">Assign Follow-up</button>
    `,
    onMount(panel, close) {
      panel.querySelector("#hg-followup-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        await createFollowup({
          cattleId: animal ? animal.id : null,
          alertId: alertObj ? alertObj.id : "",
          title: panel.querySelector("#fu-title").value.trim(),
          assignedTo: panel.querySelector("#fu-assignee").value,
          dueDate: panel.querySelector("#fu-due").value,
          priority: panel.querySelector("#fu-priority").value,
          notes: panel.querySelector("#fu-notes").value.trim(),
        });
        close();
      });
    },
  });
}

export function renderAnimalDrawerHtml(animal) {
  if (!animal) {
    return `
      <aside class="map-drawer" aria-label="Animal details">
        <div class="empty-state" style="margin:auto 0;">
          <h3>${escapeHtml(t("map.selectPinTitle"))}</h3>
          <p>${escapeHtml(t("map.selectPinDesc"))}</p>
        </div>
      </aside>
    `;
  }
  const units = getEffectiveUnits(state.activeFarm);
  const collar = state.collars.find((c) => c.cattleId === animal.id);
  const animalAlerts = state.alerts.filter((a) => a.cattleId === animal.id && a.status === "active");

  return `
    <aside class="map-drawer" aria-label="Selected animal details">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
        <div style="display:flex;gap:12px;align-items:center;">
          <div class="animal-avatar">${renderAnimalAvatar(animal)}</div>
          <div>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <strong>${escapeHtml(animal.earTag)} · ${escapeHtml(animal.name)}</strong>
              ${statusBadge(animal.status)}
            </div>
            <div style="font-size:0.84rem;color:var(--ink-secondary);margin-top:2px;">
              ${escapeHtml(animal.breed)} · ${escapeHtml(groupLabel(animal.groupName))}
            </div>
            <div style="margin-top:4px;"><span class="badge badge-demo">${escapeHtml(t("demo.badgeTelemetry"))}</span></div>
          </div>
        </div>
        <button type="button" class="icon-btn" style="min-width:38px;min-height:38px;" data-drawer-close aria-label="${escapeHtml(t("common.close"))}">✕</button>
      </div>

      <div class="card-subtle" style="display:grid;gap:8px;font-size:0.88rem;">
        <div style="display:flex;justify-content:space-between;">
          <span style="color:var(--ink-muted);">${escapeHtml(t("map.currentZone"))}</span>
          <strong>${escapeHtml(animal.zoneName)}</strong>
        </div>
        <div style="display:flex;justify-content:space-between;">
          <span style="color:var(--ink-muted);">${escapeHtml(t("map.coordinates"))}</span>
          <span class="tabular" style="font-family:var(--font-mono);font-size:0.82rem;">${animal.lat.toFixed(5)}, ${animal.lng.toFixed(5)}</span>
        </div>
        <div style="display:flex;justify-content:space-between;">
          <span style="color:var(--ink-muted);">${escapeHtml(t("map.activitySpeed"))}</span>
          <strong class="tabular">${escapeHtml((animal.activity && animal.activity.currentState) || "Grazing")} · ${formatSpeed(animal.speedKmh, units)}</strong>
        </div>
        <div style="display:flex;justify-content:space-between;">
          <span style="color:var(--ink-muted);">${escapeHtml(t("map.weight"))}</span>
          <span class="tabular">${formatWeight(animal.weightKg, units)}</span>
        </div>
        <div style="display:flex;justify-content:space-between;">
          <span style="color:var(--ink-muted);">${escapeHtml(t("map.lastUpdated"))}</span>
          <span>${formatRelativeTime(animal.lastSeen)}</span>
        </div>
      </div>

      ${
        collar
          ? `
          <div class="card-subtle" style="display:grid;gap:8px;font-size:0.85rem;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
              <strong>${escapeHtml(collar.id)}</strong>
              <button type="button" class="btn btn-sm" style="min-height:30px;padding:2px 8px;background:var(--bg-surface);border-color:var(--border-strong);font-size:0.78rem;" data-drawer-device="${escapeHtml(collar.id)}">${escapeHtml(t("common.deviceDetails"))} →</button>
            </div>
            ${renderDeviceFreshnessStrip(collar, { compact: true })}
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
              <div>
                <div style="color:var(--ink-muted);">${escapeHtml(t("map.batterySolar"))}</div>
                <strong class="tabular" style="color:${collar.batteryPct < 25 ? "var(--crit-text)" : "var(--ok-text)"};">
                  ${collar.batteryPct}%
                </strong>
                <div style="font-size:0.78rem;color:var(--ink-muted);">${escapeHtml(collar.solarStatus)}</div>
              </div>
              <div>
                <div style="color:var(--ink-muted);">${escapeHtml(t("map.signal"))}</div>
                <strong>${escapeHtml(collar.signalQuality)} (${collar.signalRssi} dBm)</strong>
                <div style="font-size:0.78rem;color:var(--ink-muted);">${escapeHtml(collar.networkType)}</div>
              </div>
            </div>
          </div>
        `
          : `<div class="card-subtle">${renderDeviceFreshnessStrip(null)}</div>`
      }

      ${
        animalAlerts.length > 0
          ? `
          <div style="display:grid;gap:8px;">
            <strong style="font-size:0.88rem;">${escapeHtml(t("topbar.alerts"))} (${animalAlerts.length})</strong>
            ${animalAlerts
              .map(
                (a) => `
                <div class="alert-card sev-${escapeHtml(a.severity)}" style="padding:10px 12px;">
                  <div class="alert-top">
                    ${severityBadge(a.severity)}
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                      <button type="button" class="btn btn-sm btn-primary" data-drawer-navigate-alert="${escapeHtml(a.id)}">${escapeHtml(t("common.navigateToAnimal"))}</button>
                      <button type="button" class="btn btn-sm btn-secondary" data-drawer-ack="${escapeHtml(a.id)}">${escapeHtml(t("common.acknowledge"))}</button>
                    </div>
                  </div>
                  <div style="font-weight:700;font-size:0.88rem;">${escapeHtml(a.title)}</div>
                  <div style="font-size:0.82rem;color:var(--ink-secondary);">${escapeHtml(a.signalDetail || a.description)}</div>
                </div>
              `
              )
              .join("")}
          </div>
        `
          : ""
      }

      <div style="display:grid;gap:8px;">
        <button type="button" class="btn ${animalAlerts.length > 0 ? "btn-primary" : "btn-soft"} btn-block" data-drawer-navigate="${escapeHtml(animal.id)}">${escapeHtml(t("map.navigateMaps"))}</button>
        <button type="button" class="btn ${animalAlerts.length > 0 ? "btn-soft" : "btn-primary"} btn-block" data-drawer-profile="${escapeHtml(animal.id)}">${escapeHtml(t("map.openFullProfile"))}</button>
        <div class="form-row-2">
          <button type="button" class="btn btn-secondary" data-drawer-find="${escapeHtml(animal.id)}">${escapeHtml(t("common.findCow"))}</button>
          <button type="button" class="btn btn-secondary" data-drawer-followup="${escapeHtml(animal.id)}">${escapeHtml(t("common.assignFollowup"))}</button>
        </div>
      </div>

      <div>
        <div style="font-weight:700;font-size:0.88rem;margin-bottom:6px;">${escapeHtml(t("map.trailPlayback"))}</div>
        <div class="pill-group" style="width:100%;justify-content:space-between;">
          ${["none", "24h", "7d", "30d"]
            .map(
              (rng) => `
              <button type="button" class="pill-btn ${state.mapTrailRange === rng ? "active" : ""}" style="flex:1;" data-trail-range="${rng}">
                ${rng === "none" ? escapeHtml(t("map.trailOff")) : rng}
              </button>
            `
            )
            .join("")}
        </div>
      </div>
    </aside>
  `;
}

export function bindAnimalDrawerEvents(root, animal, { onClose, onTrailRange }) {
  const closeBtn = root.querySelector("[data-drawer-close]");
  if (closeBtn && onClose) closeBtn.addEventListener("click", onClose);

  const profBtn = root.querySelector("[data-drawer-profile]");
  if (profBtn) profBtn.addEventListener("click", () => openAnimalProfile(profBtn.dataset.drawerProfile));

  const devBtn = root.querySelector("[data-drawer-device]");
  if (devBtn) devBtn.addEventListener("click", () => openDeviceDetail(devBtn.dataset.drawerDevice));

  const navBtn = root.querySelector("[data-drawer-navigate]");
  if (navBtn && animal) {
    const topAlert = state.alerts.find((a) => a.cattleId === animal.id && a.status === "active") || null;
    navBtn.addEventListener("click", () => openNavigateAnimalModal(animal, topAlert));
  }

  root.querySelectorAll("[data-drawer-navigate-alert]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const a = state.alerts.find((x) => x.id === btn.dataset.drawerNavigateAlert) || null;
      openNavigateAnimalModal(animal, a);
    });
  });

  const findBtn = root.querySelector("[data-drawer-find]");
  if (findBtn && animal) findBtn.addEventListener("click", () => openFindCowModal(animal));

  const fuBtn = root.querySelector("[data-drawer-followup]");
  if (fuBtn && animal) {
    const topAlert = state.alerts.find((a) => a.cattleId === animal.id && a.status === "active") || null;
    fuBtn.addEventListener("click", () => openAssignFollowupModal(animal, topAlert));
  }

  root.querySelectorAll("[data-drawer-ack]").forEach((btn) => {
    btn.addEventListener("click", () => updateAlert(btn.dataset.drawerAck, { status: "acknowledged" }));
  });

  root.querySelectorAll("[data-trail-range]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (onTrailRange) onTrailRange(btn.dataset.trailRange);
    });
  });
}
