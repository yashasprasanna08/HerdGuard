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
import { getEffectiveUnits, t } from "../i18n/index.js";
import { apiRequest } from "../services/apiClient.js";
import { openAssignFollowupModal } from "../components/animalDrawer.js";
import { showToast } from "../components/toast.js";
import {
  daysUntil,
  escapeHtml,
  formatDateTime,
  formatNumber,
  formatRelativeTime,
  formatTemp,
  groupLabel,
  severityBadge,
} from "../utils/format.js";

let alertFilter = "active"; // active | critical | fence | health | all

export function renderOverviewView() {
  const farm = state.activeFarm;
  const units = getEffectiveUnits(farm);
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
        <h1>${escapeHtml(farm ? farm.name : t("nav.overview"))}</h1>
        <p class="page-subtitle">${escapeHtml(farm ? farm.location : "")} · ${escapeHtml(t("overview.lastSynced", { time: formatRelativeTime(state.lastSyncAt) }))}</p>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;">
        <button type="button" class="btn btn-primary" data-ov-nav="map">${escapeHtml(t("overview.openLiveMap"))}</button>
        <button type="button" class="btn btn-soft" data-ov-nav="devices">${escapeHtml(t("overview.gpsDevices"))}</button>
        <button type="button" class="btn btn-secondary" data-ov-nav="herd">${escapeHtml(t("overview.browseHerd"))}</button>
      </div>
    </div>

    <section class="kpi-grid" aria-label="Key herd metrics">
      <div class="kpi-card">
        <span class="kpi-label">${escapeHtml(t("overview.kpiTotal"))}</span>
        <span class="kpi-value tabular">${formatNumber(totalCattle)}</span>
        <span class="kpi-meta">${escapeHtml(t("overview.kpiGroupsMeta"))}</span>
      </div>
      <div class="kpi-card kpi-ok">
        <span class="kpi-label">${escapeHtml(t("overview.kpiOnline"))}</span>
        <span class="kpi-value tabular">${formatNumber(onlineCount)} / ${formatNumber(state.collars.length)}</span>
        <span class="kpi-meta">${escapeHtml(t("overview.kpiOnlineMeta"))}</span>
      </div>
      <div class="kpi-card kpi-warn">
        <span class="kpi-label">${escapeHtml(t("overview.kpiAttention"))}</span>
        <span class="kpi-value tabular">${formatNumber(attentionCount)}</span>
        <span class="kpi-meta">${escapeHtml(t("overview.kpiAttentionMeta"))}</span>
      </div>
      <div class="kpi-card ${activeFenceAlerts.length > 0 ? "kpi-crit" : "kpi-ok"}">
        <span class="kpi-label">${escapeHtml(t("overview.kpiFence"))}</span>
        <span class="kpi-value tabular">${formatNumber(activeFenceAlerts.length)}</span>
        <span class="kpi-meta">${escapeHtml(activeFenceAlerts.length > 0 ? t("overview.kpiFenceActive") : t("overview.kpiFenceClear"))}</span>
      </div>
      <div class="kpi-card ${lowBatteryCollars.length > 0 ? "kpi-warn" : "kpi-ok"}">
        <span class="kpi-label">${escapeHtml(t("overview.kpiCollar"))}</span>
        <span class="kpi-value tabular">${formatNumber(lowBatteryCollars.length)}</span>
        <span class="kpi-meta">${escapeHtml(lowBatteryCollars.length > 0 ? t("overview.kpiCollarWarn") : t("overview.kpiCollarOk"))}</span>
      </div>
    </section>

    <div class="grid-main-aside">
      <section class="card" aria-label="${escapeHtml(t("overview.alertsTitle"))}">
        <div class="card-header">
          <div>
            <h2>${escapeHtml(t("overview.alertsTitle"))}</h2>
            <p class="page-subtitle">${escapeHtml(t("overview.alertsSub"))}</p>
          </div>
          <div class="pill-group" role="tablist" aria-label="Filter alerts">
            ${[
              ["active", t("overview.filterActive", { count: state.alerts.filter((a) => a.status === "active").length })],
              ["critical", t("overview.filterCritical")],
              ["fence", t("overview.filterFence")],
              ["health", t("overview.filterHealth")],
              ["all", t("overview.filterAll")],
            ]
              .map(
                ([key, lbl]) =>
                  `<button type="button" class="pill-btn ${alertFilter === key ? "active" : ""}" style="min-height:36px;padding:4px 10px;" data-alert-filter="${key}">${escapeHtml(lbl)}</button>`
              )
              .join("")}
          </div>
        </div>

        ${
          visibleAlerts.length === 0
            ? `<div class="empty-state"><h3>${escapeHtml(t("overview.noAlerts"))}</h3><p>${escapeHtml(t("overview.noAlertsDesc"))}</p></div>`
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
                          <span class="badge badge-demo">${escapeHtml(t("demo.badge"))}</span>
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
                        <span><strong>${escapeHtml(t("overview.animalLabel"))}</strong> ${escapeHtml(a.earTag || "")} ${escapeHtml(a.animalName || "")}</span>
                        <span><strong>${escapeHtml(t("overview.locationLabel"))}</strong> ${escapeHtml(a.locationText)}</span>
                        ${a.assignedTo ? `<span><strong>${escapeHtml(t("overview.assignedLabel"))}</strong> ${escapeHtml(a.assignedTo)}</span>` : ""}
                      </div>
                      ${(() => {
                        const cl = a.cattleId ? state.collars.find((c) => c.cattleId === a.cattleId) : null;
                        return cl ? renderDeviceFreshnessStrip(cl) : "";
                      })()}

                      <div class="alert-actions">
                        ${alertNeedsOnSiteResponse(a) ? `<button type="button" class="btn btn-primary btn-sm" data-ov-navigate="${escapeHtml(a.id)}">${escapeHtml(t("common.navigateToAnimal"))}</button>` : ""}
                        ${a.cattleId ? `<button type="button" class="btn btn-soft btn-sm" data-ov-locate="${escapeHtml(a.cattleId)}">${escapeHtml(t("common.locateOnMap"))}</button>` : ""}
                        ${a.cattleId ? `<button type="button" class="btn btn-secondary btn-sm" data-ov-profile="${escapeHtml(a.cattleId)}">${escapeHtml(t("common.openProfile"))}</button>` : ""}
                        ${
                          a.status === "active"
                            ? `<button type="button" class="btn btn-secondary btn-sm" data-ov-ack="${escapeHtml(a.id)}">${escapeHtml(t("common.acknowledge"))}</button>`
                            : `<span class="badge badge-ok">${escapeHtml(t("common.acknowledged"))}${a.acknowledgedBy ? ` · ${escapeHtml(a.acknowledgedBy)}` : ""}</span>`
                        }
                        <button type="button" class="btn btn-secondary btn-sm" data-ov-followup="${escapeHtml(a.id)}">${escapeHtml(t("common.assignFollowup"))}</button>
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
            <h2>${escapeHtml(t("overview.activityTitle"))}</h2>
            <span class="badge badge-demo">${escapeHtml(t("demo.badge"))}</span>
          </div>

          <div style="margin-bottom:14px;">
            <div style="font-size:0.86rem;font-weight:700;margin-bottom:6px;">${escapeHtml(t("overview.avgBudget"))}</div>
            <div class="budget-bar" role="img" aria-label="${escapeHtml(t("overview.avgBudget"))}">
              <div class="budget-seg seg-grazing" style="width:${(avg.grazing / totalHrs) * 100}%"></div>
              <div class="budget-seg seg-rumination" style="width:${(avg.rumination / totalHrs) * 100}%"></div>
              <div class="budget-seg seg-walking" style="width:${(avg.walking / totalHrs) * 100}%"></div>
              <div class="budget-seg seg-standing" style="width:${(avg.standing / totalHrs) * 100}%"></div>
              <div class="budget-seg seg-lying" style="width:${(avg.lying / totalHrs) * 100}%"></div>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:8px;font-size:0.82rem;color:var(--ink-secondary);" class="tabular">
              <span><strong style="color:#2D6A4F;">■</strong> ${escapeHtml(t("overview.grazing"))} ${formatNumber(avg.grazing)}h</span>
              <span><strong style="color:#52B788;">■</strong> ${escapeHtml(t("overview.rumination"))} ${formatNumber(avg.rumination)}h</span>
              <span><strong style="color:#C28A2E;">■</strong> ${escapeHtml(t("overview.walking"))} ${formatNumber(avg.walking)}h</span>
              <span><strong style="color:#9C5A34;">■</strong> ${escapeHtml(t("overview.standing"))} ${formatNumber(avg.standing)}h</span>
              <span><strong style="color:#5B6F82;">■</strong> ${escapeHtml(t("overview.lying"))} ${formatNumber(avg.lying)}h</span>
            </div>
          </div>

          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px;">
            ${groups
              .map(
                (g) => `
                <div class="card-subtle" style="padding:10px 12px;">
                  <div style="font-size:0.8rem;color:var(--ink-muted);">${escapeHtml(groupLabel(g.name))}</div>
                  <div class="tabular" style="font-size:1.25rem;font-weight:800;">${formatNumber(g.count)}</div>
                </div>
              `
              )
              .join("")}
          </div>

          ${
            weather
              ? `<div class="notice notice-warning" style="margin-bottom:12px;">
                  <div>
                    <strong>THI ${formatNumber(weather.thi)} (${escapeHtml(t("demo.badge"))})</strong> · ${formatTemp(weather.tempC, units)}, ${formatNumber(weather.humidityPct)}% RH
                    <div style="font-size:0.82rem;margin-top:2px;">${escapeHtml(weather.heatStressRisk)} · ${escapeHtml(weather.condition)}</div>
                  </div>
                </div>`
              : ""
          }

          ${
            activeWithdrawals.length > 0
              ? `<div class="notice notice-critical">
                  <div>
                    <strong>${escapeHtml(t("overview.activeWithdrawals", { count: activeWithdrawals.length }))}</strong>
                    <div style="font-size:0.84rem;margin-top:2px;">
                      ${activeWithdrawals.map((r) => `${escapeHtml(r.earTag)} ${escapeHtml(r.animalName)} (${escapeHtml(r.medication)})`).join(", ")}
                    </div>
                  </div>
                </div>`
              : `<div class="notice notice-ok"><div>${escapeHtml(t("overview.noWithdrawals"))}</div></div>`
          }
        </section>

        <section class="card">
          <div class="card-header">
            <h2>${escapeHtml(t("overview.followupsTitle", { count: openFollowups.length }))}</h2>
          </div>
          ${
            openFollowups.length === 0
              ? `<div class="empty-state" style="padding:20px;"><p>${escapeHtml(t("overview.noFollowups"))}</p></div>`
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
                          ${f.earTag ? `<strong>${escapeHtml(f.earTag)} ${escapeHtml(f.animalName)}</strong> · ` : ""}<strong>${escapeHtml(f.assignedTo)}</strong> · ${escapeHtml(f.dueDate)}
                        </div>
                        ${f.notes ? `<div style="font-size:0.82rem;color:var(--ink-muted);">${escapeHtml(f.notes)}</div>` : ""}
                        <div style="display:flex;gap:8px;margin-top:2px;">
                          <button type="button" class="btn btn-soft btn-sm" data-fu-done="${escapeHtml(f.id)}" ${isOffline() ? "disabled" : ""}>${escapeHtml(t("overview.markCompleted"))}</button>
                          ${f.cattleId ? `<button type="button" class="btn btn-secondary btn-sm" data-ov-profile="${escapeHtml(f.cattleId)}">${escapeHtml(t("common.openProfile"))}</button>` : ""}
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
