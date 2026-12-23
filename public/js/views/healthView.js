/** Health & Behavior view:
 * - Activity time budgets (grazing, rumination, walking, standing, lying down)
 * - Flags deviations from animal's personal 14-day baseline with signal & confidence
 * - Indicators for possible illness, lameness, injury, and heat stress
 * - Explicitly framed as indicators for review, NOT veterinary diagnoses
 */

import { state, locateAnimalOnMap, openAnimalProfile, openDeviceDetail, updateAlert, notify } from "../state/store.js";
import { renderDeviceFreshnessStrip } from "../components/deviceBadge.js";
import { openAssignFollowupModal } from "../components/animalDrawer.js";
import { openNavigateAnimalModal } from "../components/navigateAnimalModal.js";
import { escapeHtml, formatRelativeTime, formatTemp } from "../utils/format.js";

let inspectedCowId = null;

function renderBudgetBlock(label, bucket) {
  const total = Math.max(
    1,
    Number(bucket.grazing || 0) +
      Number(bucket.rumination || 0) +
      Number(bucket.walking || 0) +
      Number(bucket.standing || 0) +
      Number(bucket.lying || 0)
  );
  return `
    <div style="display:grid;gap:6px;">
      <div style="display:flex;justify-content:space-between;font-size:0.86rem;">
        <strong>${escapeHtml(label)}</strong>
        <span class="tabular" style="color:var(--ink-muted);">Grazing ${bucket.grazing}h · Rumin. ${bucket.rumination}h · Walk ${bucket.walking}h · Stand ${bucket.standing}h · Lie ${bucket.lying}h</span>
      </div>
      <div class="budget-bar">
        <div class="budget-seg seg-grazing" style="width:${(bucket.grazing / total) * 100}%" title="Grazing ${bucket.grazing}h"></div>
        <div class="budget-seg seg-rumination" style="width:${(bucket.rumination / total) * 100}%" title="Rumination ${bucket.rumination}h"></div>
        <div class="budget-seg seg-walking" style="width:${(bucket.walking / total) * 100}%" title="Walking ${bucket.walking}h"></div>
        <div class="budget-seg seg-standing" style="width:${(bucket.standing / total) * 100}%" title="Standing ${bucket.standing}h"></div>
        <div class="budget-seg seg-lying" style="width:${(bucket.lying / total) * 100}%" title="Lying ${bucket.lying}h"></div>
      </div>
    </div>
  `;
}

export function renderHealthView() {
  const units = state.activeFarm ? state.activeFarm.units : "metric";
  const weather = (state.activeFarm && state.activeFarm.weather) || null;
  const healthAlerts = state.alerts.filter((a) => a.category === "health");
  const flaggedCattle = state.cattle.filter((c) => c.healthIndicators && c.healthIndicators.length > 0);
  const selectedCow =
    state.cattle.find((c) => c.id === inspectedCowId) || flaggedCattle[0] || state.cattle[0] || null;

  const today = (selectedCow && selectedCow.activity && selectedCow.activity.today) || { grazing: 0, rumination: 0, walking: 0, standing: 0, lying: 0 };
  const base = (selectedCow && selectedCow.activity && selectedCow.activity.baseline) || today;

  return `
    <div class="page-head">
      <div>
        <h1>Health &amp; Behavior Indicators</h1>
        <p class="page-subtitle">Daily activity time budgets and baseline-deviation alerts across your herd.</p>
      </div>
      <span class="badge badge-demo">Simulated Accelerometer &amp; Weather Feed</span>
    </div>

    <div class="notice notice-warning" role="note" style="margin-bottom:18px;">
      <div>
        <strong>Important Clinical Disclaimer:</strong> HerdGuard alerts flag behavior changes from an animal’s baseline as <strong>indicators for review — not veterinary diagnoses</strong>. Always perform a visual physical check and contact a licensed veterinarian when illness, lameness, injury, or heat stress is suspected.
      </div>
    </div>

    ${
      weather
        ? `<div class="card" style="margin-bottom:18px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:14px;">
            <div>
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                <strong>Environmental Heat-Stress Watch</strong>
                <span class="badge ${weather.thi >= 78 ? "badge-warning" : "badge-ok"}">THI ${weather.thi} · ${escapeHtml(weather.heatStressRisk)}</span>
                <span class="badge badge-demo">Simulated Weather</span>
              </div>
              <p style="font-size:0.88rem;color:var(--ink-secondary);margin-top:4px;">
                ${formatTemp(weather.tempC, units)} · ${weather.humidityPct}% humidity · ${escapeHtml(weather.condition)}. ${escapeHtml(weather.source)}.
              </p>
            </div>
            <div style="font-size:0.84rem;color:var(--ink-secondary);">
              Recommended check: Verify water-trough flow, shade availability, and avoid midday crowding.
            </div>
          </div>`
        : ""
    }

    <div class="grid-2" style="margin-bottom:18px;">
      <section class="card">
        <div class="card-header">
          <div>
            <h2>Flagged Health Indicators (${healthAlerts.length})</h2>
            <p class="page-subtitle">Possible illness, lameness, injury, and heat-stress signals vs personal baseline.</p>
          </div>
        </div>

        ${
          healthAlerts.length === 0
            ? `<div class="empty-state"><h3>No health indicators flagged</h3><p>All animals are tracking within their 14-day behavioral baseline.</p></div>`
            : `<div class="alert-list">
                ${healthAlerts
                  .map(
                    (a) => `
                    <article class="alert-card sev-${escapeHtml(a.severity)} ${a.status !== "active" ? "is-acked" : ""}">
                      <div class="alert-top">
                        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                          <span class="badge badge-warning">${escapeHtml(a.alertType.replace("_", " ").toUpperCase())} INDICATOR</span>
                          <span class="badge badge-info tabular">${a.confidencePct}% confidence</span>
                          <span class="badge badge-demo">Simulated</span>
                        </div>
                        <span style="font-size:0.8rem;color:var(--ink-muted);">${formatRelativeTime(a.createdAt)}</span>
                      </div>
                      <div>
                        <h3>${escapeHtml(a.earTag)} ${escapeHtml(a.animalName)} — ${escapeHtml(a.title)}</h3>
                        <p style="font-size:0.9rem;color:var(--ink-secondary);margin-top:3px;">${escapeHtml(a.description)}</p>
                      </div>
                      <div class="card-subtle" style="padding:10px 12px;font-size:0.85rem;">
                        <strong>Why flagged (Baseline Signal):</strong> ${escapeHtml(a.signalDetail)}
                      </div>
                      <div style="font-size:0.82rem;color:var(--warn-text);font-weight:600;">
                        Next step: Visually inspect the animal and consult your veterinarian if signs persist.
                      </div>
                      ${(() => {
                        const cl = a.cattleId ? state.collars.find((c) => c.cattleId === a.cattleId) : null;
                        return cl ? renderDeviceFreshnessStrip(cl, { compact: true }) : "";
                      })()}
                      <div class="alert-actions">
                        <button type="button" class="btn btn-primary btn-sm" data-hl-navigate-alert="${escapeHtml(a.id)}">Navigate to Animal</button>
                        <button type="button" class="btn btn-soft btn-sm" data-hl-inspect="${escapeHtml(a.cattleId)}">Compare Baseline</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-hl-profile="${escapeHtml(a.cattleId)}">Open Profile</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-hl-locate="${escapeHtml(a.cattleId)}">Locate</button>
                        ${
                          a.status === "active"
                            ? `<button type="button" class="btn btn-secondary btn-sm" data-hl-ack="${escapeHtml(a.id)}">Acknowledge</button>`
                            : `<span class="badge badge-ok">Acknowledged</span>`
                        }
                        <button type="button" class="btn btn-secondary btn-sm" data-hl-vet="${escapeHtml(a.id)}">Assign Vet Check</button>
                      </div>
                    </article>
                  `
                  )
                  .join("")}
              </div>`
        }
      </section>

      <section class="card" style="display:grid;gap:14px;align-content:start;">
        <div class="card-header" style="margin-bottom:0;">
          <div>
            <h2>Baseline Time-Budget Inspector</h2>
            <p class="page-subtitle">Compare today’s 24h budget against the animal’s 14-day personal baseline.</p>
          </div>
          <label for="hl-cow-select" class="sr-only">Choose animal to inspect</label>
          <select id="hl-cow-select" class="select" style="width:auto;min-height:42px;">
            ${state.cattle
              .map(
                (c) =>
                  `<option value="${escapeHtml(c.id)}" ${selectedCow && c.id === selectedCow.id ? "selected" : ""}>${escapeHtml(c.earTag)} ${escapeHtml(c.name)} (${escapeHtml(c.status)})</option>`
              )
              .join("")}
          </select>
        </div>

        ${
          selectedCow
            ? `
            ${(() => {
              const cl = state.collars.find((c) => c.cattleId === selectedCow.id);
              return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">${renderDeviceFreshnessStrip(cl)}${cl ? `<button type="button" class="btn btn-sm btn-secondary" style="min-height:32px;padding:3px 9px;font-size:0.78rem;" data-hl-device="${escapeHtml(cl.id)}">Device Details</button>` : ""}</div>`;
            })()}
            <div style="display:flex;flex-wrap:wrap;gap:12px;font-size:0.82rem;">
              <span><strong style="color:#2D6A4F;">■</strong> Grazing</span>
              <span><strong style="color:#52B788;">■</strong> Rumination</span>
              <span><strong style="color:#C28A2E;">■</strong> Walking</span>
              <span><strong style="color:#9C5A34;">■</strong> Standing</span>
              <span><strong style="color:#5B6F82;">■</strong> Lying Down</span>
            </div>

            ${renderBudgetBlock("Today (24h Simulated)", today)}
            ${renderBudgetBlock("Personal 14-Day Baseline", base)}

            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr><th>Activity</th><th>Today</th><th>Baseline</th><th>Delta</th></tr>
                </thead>
                <tbody class="tabular">
                  ${["grazing", "rumination", "walking", "standing", "lying"]
                    .map((k) => {
                      const diff = Number((today[k] - base[k]).toFixed(1));
                      const pct = base[k] > 0 ? Math.round((diff / base[k]) * 100) : 0;
                      const notable = Math.abs(pct) >= 20;
                      return `
                        <tr>
                          <td style="text-transform:capitalize;font-weight:650;">${k === "lying" ? "Lying Down" : k}</td>
                          <td>${today[k]} h</td>
                          <td>${base[k]} h</td>
                          <td>
                            <span class="badge ${notable ? "badge-warning" : "badge-neutral"}">
                              ${diff >= 0 ? "+" : ""}${diff} h (${pct >= 0 ? "+" : ""}${pct}%)
                            </span>
                          </td>
                        </tr>
                      `;
                    })
                    .join("")}
                </tbody>
              </table>
            </div>

            ${
              selectedCow.healthIndicators && selectedCow.healthIndicators.length > 0
                ? selectedCow.healthIndicators
                    .map(
                      (ind) => `
                      <div class="notice notice-warning">
                        <div>
                          <strong>${escapeHtml(ind.label)} (${ind.confidence}% confidence)</strong>
                          <div style="font-size:0.86rem;margin-top:3px;">${escapeHtml(ind.signal)}</div>
                          <div style="font-size:0.84rem;margin-top:4px;color:var(--ink-primary);"><strong>Suggested review:</strong> ${escapeHtml(ind.recommendation)}</div>
                        </div>
                      </div>
                    `
                    )
                    .join("")
                : `<div class="notice notice-ok"><div>${escapeHtml(selectedCow.earTag)} ${escapeHtml(selectedCow.name)} is tracking close to her personal 14-day baseline.</div></div>`
            }

            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="btn btn-primary btn-sm" data-hl-navigate-cow="${escapeHtml(selectedCow.id)}">Navigate to Animal</button>
              <button type="button" class="btn btn-soft btn-sm" data-hl-profile="${escapeHtml(selectedCow.id)}">Open Profile &amp; Log Record</button>
              <button type="button" class="btn btn-secondary btn-sm" data-hl-locate="${escapeHtml(selectedCow.id)}">Locate on Map</button>
            </div>
          `
            : ""
        }
      </section>
    </div>

    <section class="card">
      <div class="card-header">
        <h2>All Cattle Activity Budgets</h2>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Animal</th>
              <th>Group</th>
              <th>Grazing</th>
              <th>Rumination</th>
              <th>Walking</th>
              <th>Standing</th>
              <th>Lying</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody class="tabular">
            ${state.cattle
              .map((c) => {
                const t = (c.activity && c.activity.today) || {};
                const b = (c.activity && c.activity.baseline) || {};
                const lowRum = b.rumination && t.rumination < b.rumination * 0.8;
                return `
                  <tr>
                    <td><strong>${escapeHtml(c.earTag)}</strong> ${escapeHtml(c.name)}</td>
                    <td>${escapeHtml(c.groupName)}</td>
                    <td>${t.grazing ?? 0} h</td>
                    <td style="${lowRum ? "color:var(--crit-text);font-weight:800;" : ""}">${t.rumination ?? 0} h ${lowRum ? "↓" : ""}</td>
                    <td>${t.walking ?? 0} h</td>
                    <td>${t.standing ?? 0} h</td>
                    <td>${t.lying ?? 0} h</td>
                    <td><button type="button" class="btn btn-soft btn-sm" data-hl-inspect="${escapeHtml(c.id)}">Inspect</button></td>
                  </tr>
                `;
              })
              .join("")}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

export function mountHealthView(root) {
  root.querySelector("#hl-cow-select")?.addEventListener("change", (e) => {
    inspectedCowId = e.target.value;
    notify();
  });
  root.querySelectorAll("[data-hl-inspect]").forEach((b) =>
    b.addEventListener("click", () => {
      inspectedCowId = b.dataset.hlInspect;
      notify();
      root.querySelector("#hl-cow-select")?.scrollIntoView({ behavior: "smooth", block: "center" });
    })
  );
  root.querySelectorAll("[data-hl-navigate-alert]").forEach((b) =>
    b.addEventListener("click", () => {
      const a = state.alerts.find((x) => x.id === b.dataset.hlNavigateAlert);
      const cow = a && a.cattleId ? state.cattle.find((c) => c.id === a.cattleId) : null;
      openNavigateAnimalModal(cow, a || null);
    })
  );
  root.querySelectorAll("[data-hl-navigate-cow]").forEach((b) =>
    b.addEventListener("click", () => {
      const cow = state.cattle.find((c) => c.id === b.dataset.hlNavigateCow);
      const a = state.alerts.find((x) => x.cattleId === b.dataset.hlNavigateCow && x.status === "active") || null;
      openNavigateAnimalModal(cow, a);
    })
  );
  root.querySelectorAll("[data-hl-profile]").forEach((b) =>
    b.addEventListener("click", () => openAnimalProfile(b.dataset.hlProfile))
  );
  root.querySelectorAll("[data-hl-locate]").forEach((b) =>
    b.addEventListener("click", () => locateAnimalOnMap(b.dataset.hlLocate))
  );
  root.querySelectorAll("[data-hl-device]").forEach((b) =>
    b.addEventListener("click", () => openDeviceDetail(b.dataset.hlDevice))
  );
  root.querySelectorAll("[data-hl-ack]").forEach((b) =>
    b.addEventListener("click", () => updateAlert(b.dataset.hlAck, { status: "acknowledged" }))
  );
  root.querySelectorAll("[data-hl-vet]").forEach((b) =>
    b.addEventListener("click", () => {
      const a = state.alerts.find((x) => x.id === b.dataset.hlVet);
      const cow = a && a.cattleId ? state.cattle.find((c) => c.id === a.cattleId) : null;
      openAssignFollowupModal(cow, a);
    })
  );
}
