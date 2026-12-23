/** Overview Dashboard:
 * - KPI cards: Total cattle, Animals online, Animals needing attention, Active fence alerts, Collar battery warnings
 * - Priority actionable alerts near the top with severity, animal, time, location, and next action
 * - Concise herd health & activity summary + open follow-ups
 */

import {
  state,
  navigate,
  locateAnimalOnMap,
  openAnimalProfile,
  openDeviceDetail,
  updateAlert,
  loadBootstrap,
  isOffline,
  notify,
} from "../state/store.js";
import { renderDeviceFreshnessStrip } from "../components/deviceBadge.js";
import { openNavigateAnimalModal } from "../components/navigateAnimalModal.js";
import { alertNeedsOnSiteResponse } from "../services/navigationService.js";
import { apiRequest } from "../services/apiClient.js";
import { openAssignFollowupModal } from "../components/animalDrawer.js";
import { showToast } from "../components/toast.js";
import {
  daysUntil,
  escapeHtml,
  formatDateTime,
  formatRelativeTime,
  formatTemp,
  severityBadge,
} from "../utils/format.js";

let alertFilter = "active"; // active | critical | fence | health | all

export function renderOverviewView() {
  const farm = state.activeFarm;
  const units = farm ? farm.units : "metric";
  const totalCattle = state.cattle.length;
  const onlineCount = state.collars.filter((c) => c.online).length;
  const attentionCount = state.cattle.filter((c) => c.status === "attention" || c.status === "alert").length;
  const activeFenceAlerts = state.alerts.filter(
    (a) => a.status === "active" && (a.category === "fence" || a.category === "security")
  );
  const lowBatteryCollars = state.collars.filter((c) => c.batteryPct <= 20 || !c.online);

  const visibleAlerts = state.alerts.filter((a) => {
    if (alertFilter === "active") return a.status === "active";
    if (alertFilter === "critical") return a.status === "active" && a.severity === "critical";
    if (alertFilter === "fence") return a.category === "fence" || a.category === "security";
    if (alertFilter === "health") return a.category === "health" || a.category === "reproduction";
    return true;
  });

  // Herd activity averages
  const avg = { grazing: 0, rumination: 0, walking: 0, standing: 0, lying: 0 };
  for (const c of state.cattle) {
    const t = (c.activity && c.activity.today) || {};
    avg.grazing += Number(t.grazing || 0);
    avg.rumination += Number(t.rumination || 0);
    avg.walking += Number(t.walking || 0);
    avg.standing += Number(t.standing || 0);
    avg.lying += Number(t.lying || 0);
  }
  const n = Math.max(1, totalCattle);
  Object.keys(avg).forEach((k) => (avg[k] = Number((avg[k] / n).toFixed(1))));
  const totalHrs = Math.max(1, avg.grazing + avg.rumination + avg.walking + avg.standing + avg.lying);

  const activeWithdrawals = state.records.filter(
    (r) => (r.milkWithdrawalUntil && daysUntil(r.milkWithdrawalUntil) >= 0) || (r.meatWithdrawalUntil && daysUntil(r.meatWithdrawalUntil) >= 0)
  );
  const openFollowups = state.followups.filter((f) => f.status === "open");
  const groups = ["Lactating Cows", "Dry Cows", "Heifers", "Sick Pen"].map((g) => ({
    name: g,
    count: state.cattle.filter((c) => c.groupName === g).length,
  }));

  const weather = (farm && farm.weather) || null;

  return `
    <div class="page-head">
      <div>
        <h1>${escapeHtml(farm ? farm.name : "Herd Overview")}</h1>
        <p class="page-subtitle">${escapeHtml(farm ? farm.location : "")} · Last synced ${formatRelativeTime(state.lastSyncAt)}</p>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;">
        <button type="button" class="btn btn-primary" data-ov-nav="map">Open Live Map</button>
        <button type="button" class="btn btn-soft" data-ov-nav="devices">GPS Devices</button>
        <button type="button" class="btn btn-secondary" data-ov-nav="herd">Browse Herd Records</button>
      </div>
    </div>

    <section class="kpi-grid" aria-label="Key herd metrics">
      <div class="kpi-card">
        <span class="kpi-label">Total Cattle</span>
        <span class="kpi-value tabular">${totalCattle}</span>
        <span class="kpi-meta">4 active herd groups</span>
      </div>
      <div class="kpi-card kpi-ok">
        <span class="kpi-label">Animals Online</span>
        <span class="kpi-value tabular">${onlineCount} / ${state.collars.length}</span>
        <span class="kpi-meta">Simulated LoRaWAN collars</span>
      </div>
      <div class="kpi-card kpi-warn">
        <span class="kpi-label">Need Attention</span>
        <span class="kpi-value tabular">${attentionCount}</span>
        <span class="kpi-meta">Health, repro, or fence flags</span>
      </div>
      <div class="kpi-card ${activeFenceAlerts.length > 0 ? "kpi-crit" : "kpi-ok"}">
        <span class="kpi-label">Active Fence Alerts</span>
        <span class="kpi-value tabular">${activeFenceAlerts.length}</span>
        <span class="kpi-meta">${activeFenceAlerts.length > 0 ? "Review escape &amp; security flags" : "All inside fences"}</span>
      </div>
      <div class="kpi-card ${lowBatteryCollars.length > 0 ? "kpi-warn" : "kpi-ok"}">
        <span class="kpi-label">Collar Battery / Signal</span>
        <span class="kpi-value tabular">${lowBatteryCollars.length}</span>
        <span class="kpi-meta">${lowBatteryCollars.length > 0 ? "Low battery or offline collar" : "All collars healthy"}</span>
      </div>
    </section>

    <div class="grid-main-aside">
      <section class="card" aria-label="Actionable priority alerts">
        <div class="card-header">
          <div>
            <h2>Actionable Alerts</h2>
            <p class="page-subtitle">Prioritized by urgency with direct locate, profile, and follow-up actions.</p>
          </div>
          <div class="pill-group" role="tablist" aria-label="Filter alerts">
            ${[
              ["active", `Active (${state.alerts.filter((a) => a.status === "active").length})`],
              ["critical", "Critical"],
              ["fence", "Fence & Security"],
              ["health", "Health & Calving"],
              ["all", "All"],
            ]
              .map(
                ([key, lbl]) =>
                  `<button type="button" class="pill-btn ${alertFilter === key ? "active" : ""}" style="min-height:36px;padding:4px 10px;" data-alert-filter="${key}">${lbl}</button>`
              )
              .join("")}
          </div>
        </div>

        ${
          visibleAlerts.length === 0
            ? `<div class="empty-state"><h3>No matching alerts</h3><p>Everything in this filter is clear or acknowledged.</p></div>`
            : `<div class="alert-list">
                ${visibleAlerts
                  .slice(0, 10)
                  .map(
                    (a) => `
                    <article class="alert-card sev-${escapeHtml(a.severity)} ${a.status !== "active" ? "is-acked" : ""}">
                      <div class="alert-top">
                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                          ${severityBadge(a.severity)}
                          <span class="badge badge-neutral">${escapeHtml(a.category.toUpperCase())}</span>
                          <span class="badge badge-demo">Simulated</span>
                        </div>
                        <span style="font-size:0.82rem;color:var(--ink-muted);" title="${escapeHtml(formatDateTime(a.createdAt))}">
                          ${formatRelativeTime(a.createdAt)} · ${formatDateTime(a.createdAt)}
                        </span>
                      </div>

                      <div>
                        <h3 style="font-size:1.02rem;">${escapeHtml(a.title)}</h3>
                        <p style="font-size:0.92rem;color:var(--ink-secondary);margin-top:3px;">${escapeHtml(a.description)}</p>
                      </div>

                      <div class="alert-meta">
                        <span><strong>Animal:</strong> ${escapeHtml(a.earTag || "Herd")} ${escapeHtml(a.animalName || "")}</span>
                        <span><strong>Location:</strong> ${escapeHtml(a.locationText)}</span>
                        ${a.assignedTo ? `<span><strong>Assigned:</strong> ${escapeHtml(a.assignedTo)}</span>` : ""}
                      </div>
                      ${(() => {
                        const cl = a.cattleId ? state.collars.find((c) => c.cattleId === a.cattleId) : null;
                        return cl ? renderDeviceFreshnessStrip(cl) : "";
                      })()}

                      <div class="alert-actions">
                        ${alertNeedsOnSiteResponse(a) ? `<button type="button" class="btn btn-primary btn-sm" data-ov-navigate="${escapeHtml(a.id)}">Navigate to Animal</button>` : ""}
                        ${a.cattleId ? `<button type="button" class="btn btn-soft btn-sm" data-ov-locate="${escapeHtml(a.cattleId)}">Locate on Map</button>` : ""}
                        ${a.cattleId ? `<button type="button" class="btn btn-secondary btn-sm" data-ov-profile="${escapeHtml(a.cattleId)}">Open Profile</button>` : ""}
                        ${
                          a.status === "active"
                            ? `<button type="button" class="btn btn-secondary btn-sm" data-ov-ack="${escapeHtml(a.id)}">Acknowledge</button>`
                            : `<span class="badge badge-ok">Acknowledged${a.acknowledgedBy ? ` · ${escapeHtml(a.acknowledgedBy)}` : ""}</span>`
                        }
                        <button type="button" class="btn btn-secondary btn-sm" data-ov-followup="${escapeHtml(a.id)}">Assign Follow-up</button>
                      </div>
                    </article>
                  `
                  )
                  .join("")}
              </div>`
        }
      </section>

      <div style="display:grid;gap:16px;">
        <section class="card">
          <div class="card-header">
            <h2>Herd Health &amp; Activity Summary</h2>
            <span class="badge badge-demo">Simulated</span>
          </div>

          <div style="margin-bottom:14px;">
            <div style="font-size:0.86rem;font-weight:700;margin-bottom:6px;">Average 24h Activity Budget</div>
            <div class="budget-bar" role="img" aria-label="Grazing ${avg.grazing}h, Rumination ${avg.rumination}h, Walking ${avg.walking}h, Standing ${avg.standing}h, Lying ${avg.lying}h">
              <div class="budget-seg seg-grazing" style="width:${(avg.grazing / totalHrs) * 100}%"></div>
              <div class="budget-seg seg-rumination" style="width:${(avg.rumination / totalHrs) * 100}%"></div>
              <div class="budget-seg seg-walking" style="width:${(avg.walking / totalHrs) * 100}%"></div>
              <div class="budget-seg seg-standing" style="width:${(avg.standing / totalHrs) * 100}%"></div>
              <div class="budget-seg seg-lying" style="width:${(avg.lying / totalHrs) * 100}%"></div>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:8px;font-size:0.82rem;color:var(--ink-secondary);" class="tabular">
              <span><strong style="color:#2D6A4F;">■</strong> Grazing ${avg.grazing}h</span>
              <span><strong style="color:#52B788;">■</strong> Rumin. ${avg.rumination}h</span>
              <span><strong style="color:#C28A2E;">■</strong> Walking ${avg.walking}h</span>
              <span><strong style="color:#9C5A34;">■</strong> Standing ${avg.standing}h</span>
              <span><strong style="color:#5B6F82;">■</strong> Lying ${avg.lying}h</span>
            </div>
          </div>

          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px;">
            ${groups
              .map(
                (g) => `
                <div class="card-subtle" style="padding:10px 12px;">
                  <div style="font-size:0.8rem;color:var(--ink-muted);">${escapeHtml(g.name)}</div>
                  <div class="tabular" style="font-size:1.25rem;font-weight:800;">${g.count}</div>
                </div>
              `
              )
              .join("")}
          </div>

          ${
            weather
              ? `<div class="notice notice-warning" style="margin-bottom:12px;">
                  <div>
                    <strong>Simulated Weather THI ${weather.thi}</strong> · ${formatTemp(weather.tempC, units)}, ${weather.humidityPct}% RH
                    <div style="font-size:0.82rem;margin-top:2px;">${escapeHtml(weather.heatStressRisk)} · ${escapeHtml(weather.condition)}</div>
                  </div>
                </div>`
              : ""
          }

          ${
            activeWithdrawals.length > 0
              ? `<div class="notice notice-critical">
                  <div>
                    <strong>${activeWithdrawals.length} Active Medication Withdrawal${activeWithdrawals.length > 1 ? "s" : ""}</strong>
                    <div style="font-size:0.84rem;margin-top:2px;">
                      ${activeWithdrawals.map((r) => `${escapeHtml(r.earTag)} ${escapeHtml(r.animalName)} (${escapeHtml(r.medication)})`).join(", ")}
                    </div>
                  </div>
                </div>`
              : `<div class="notice notice-ok"><div>No active milk or meat withdrawal holds.</div></div>`
          }
        </section>

        <section class="card">
          <div class="card-header">
            <h2>Assigned Follow-ups (${openFollowups.length})</h2>
          </div>
          ${
            openFollowups.length === 0
              ? `<div class="empty-state" style="padding:20px;"><p>No open follow-up tasks.</p></div>`
              : `<div style="display:grid;gap:10px;">
                  ${openFollowups
                    .map(
                      (f) => `
                      <div class="card-subtle" style="display:grid;gap:6px;">
                        <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
                          <strong>${escapeHtml(f.title)}</strong>
                          <span class="badge ${f.priority === "high" ? "badge-critical" : "badge-neutral"}">${escapeHtml(f.priority)}</span>
                        </div>
                        <div style="font-size:0.84rem;color:var(--ink-secondary);">
                          ${f.earTag ? `<strong>${escapeHtml(f.earTag)} ${escapeHtml(f.animalName)}</strong> · ` : ""}Assigned to <strong>${escapeHtml(f.assignedTo)}</strong> · Due ${escapeHtml(f.dueDate)}
                        </div>
                        ${f.notes ? `<div style="font-size:0.82rem;color:var(--ink-muted);">${escapeHtml(f.notes)}</div>` : ""}
                        <div style="display:flex;gap:8px;margin-top:2px;">
                          <button type="button" class="btn btn-soft btn-sm" data-fu-done="${escapeHtml(f.id)}" ${isOffline() ? "disabled" : ""}>Mark Completed</button>
                          ${f.cattleId ? `<button type="button" class="btn btn-secondary btn-sm" data-ov-profile="${escapeHtml(f.cattleId)}">Open Profile</button>` : ""}
                        </div>
                      </div>
                    `
                    )
                    .join("")}
                </div>`
          }
        </section>
      </div>
    </div>
  `;
}

export function mountOverviewView(root) {
  root.querySelectorAll("[data-ov-nav]").forEach((b) =>
    b.addEventListener("click", () => navigate(b.dataset.ovNav))
  );
  root.querySelectorAll("[data-alert-filter]").forEach((b) =>
    b.addEventListener("click", () => {
      alertFilter = b.dataset.alertFilter;
      notify();
    })
  );
  root.querySelectorAll("[data-ov-navigate]").forEach((b) =>
    b.addEventListener("click", () => {
      const a = state.alerts.find((x) => x.id === b.dataset.ovNavigate);
      const cow = a && a.cattleId ? state.cattle.find((c) => c.id === a.cattleId) : null;
      openNavigateAnimalModal(cow, a || null);
    })
  );
  root.querySelectorAll("[data-ov-locate]").forEach((b) =>
    b.addEventListener("click", () => locateAnimalOnMap(b.dataset.ovLocate))
  );
  root.querySelectorAll("[data-ov-profile]").forEach((b) =>
    b.addEventListener("click", () => openAnimalProfile(b.dataset.ovProfile))
  );
  root.querySelectorAll("[data-ov-ack]").forEach((b) =>
    b.addEventListener("click", () => updateAlert(b.dataset.ovAck, { status: "acknowledged" }))
  );
  root.querySelectorAll("[data-ov-followup]").forEach((b) =>
    b.addEventListener("click", () => {
      const a = state.alerts.find((x) => x.id === b.dataset.ovFollowup);
      const cow = a && a.cattleId ? state.cattle.find((c) => c.id === a.cattleId) : null;
      openAssignFollowupModal(cow, a);
    })
  );
  root.querySelectorAll("[data-fu-done]").forEach((b) =>
    b.addEventListener("click", async () => {
      try {
        await apiRequest(`/api/followups/${encodeURIComponent(b.dataset.fuDone)}`, {
          method: "PATCH",
          body: { status: "completed" },
        });
        await loadBootstrap(state.activeFarm.id);
        showToast("Follow-up marked completed.");
      } catch (err) {
        showToast(err.message, "error");
      }
    })
  );
}
