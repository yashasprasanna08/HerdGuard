/** Reproduction & Calving view:
 * - Possible calving alerts based on behavior changes
 * - Possible estrus windows with estimated fertile window & confidence
 * - Breeding, insemination, pregnancy checks, expected due dates, and dry-off reminders
 * - Actions: Acknowledge alert, Add reproduction record, Assign follow-up
 */

import {
  state,
  can,
  locateAnimalOnMap,
  openAnimalProfile,
  updateAlert,
  createRecord,
} from "../state/store.js";
import { openAssignFollowupModal } from "../components/animalDrawer.js";
import { renderDeviceFreshnessStrip } from "../components/deviceBadge.js";
import { openNavigateAnimalModal } from "../components/navigateAnimalModal.js";
import { openModal } from "../components/modal.js";
import { t } from "../i18n/index.js";
import { showToast } from "../components/toast.js";
import { daysUntil, escapeHtml, formatDate, formatRelativeTime, groupLabel } from "../utils/format.js";

export function openReproRecordModal(animal = null, defaultType = "breeding") {
  const cowOptions = state.cattle
    .map(
      (c) =>
        `<option value="${escapeHtml(c.id)}" ${animal && c.id === animal.id ? "selected" : ""}>${escapeHtml(c.earTag)} ${escapeHtml(c.name)} (${escapeHtml(c.groupName)})</option>`
    )
    .join("");
  const canPregCheck = can("add_clinical_records");

  openModal({
    title: "Add Reproduction / Calving Record",
    subtitle: "Updates the animal's breeding timeline, expected due date, and dry-off schedule.",
    bodyHtml: `
      <form id="repro-rec-form" class="form-grid">
        <div class="form-row-2">
          <div class="field">
            <label for="rr-cow">Animal</label>
            <select id="rr-cow" class="select">${cowOptions}</select>
          </div>
          <div class="field">
            <label for="rr-type">Event Type</label>
            <select id="rr-type" class="select">
              <option value="breeding" ${defaultType === "breeding" ? "selected" : ""}>Breeding / AI Insemination</option>
              <option value="pregnancy_check" ${defaultType === "pregnancy_check" ? "selected" : ""} ${!canPregCheck ? "disabled" : ""}>Pregnancy Check ${!canPregCheck ? "(Owner/Vet only)" : ""}</option>
              <option value="calving" ${defaultType === "calving" ? "selected" : ""}>Calving Event</option>
            </select>
          </div>
        </div>
        <div class="field">
          <label for="rr-title">Summary Title</label>
          <input id="rr-title" class="input" required value="${defaultType === "calving" ? "Unassisted Live Calving" : defaultType === "pregnancy_check" ? "Ultrasound Pregnancy Check" : "Artificial Insemination (Timed AI)"}" />
        </div>
        <div class="form-row-2">
          <div class="field">
            <label for="rr-sire">Sire ID / Bull Name</label>
            <input id="rr-sire" class="input" placeholder="e.g., HO-9022 Cascade King" />
          </div>
          <div class="field">
            <label for="rr-due">Expected Due Date (optional)</label>
            <input id="rr-due" type="date" class="input" />
          </div>
        </div>
        <div class="field">
          <label for="rr-preg">Pregnancy Result (for Pregnancy Checks)</label>
          <select id="rr-preg" class="select">
            <option value="Confirmed Pregnant">Confirmed Pregnant</option>
            <option value="Open / Not Pregnant">Open / Not Pregnant</option>
            <option value="Recheck in 14 days">Recheck in 14 days</option>
          </select>
        </div>
        <div class="field">
          <label for="rr-details">Field Notes</label>
          <textarea id="rr-details" class="textarea" placeholder="Technician notes, standing heat strength, calf vigor, assistance required…"></textarea>
        </div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Cancel</button>
      <button type="submit" form="repro-rec-form" class="btn btn-primary">Save Record</button>
    `,
    onMount(panel, close) {
      panel.querySelector("#repro-rec-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        try {
          await createRecord({
            cattleId: panel.querySelector("#rr-cow").value,
            recordType: panel.querySelector("#rr-type").value,
            title: panel.querySelector("#rr-title").value.trim(),
            sireId: panel.querySelector("#rr-sire").value.trim(),
            expectedDueDate: panel.querySelector("#rr-due").value,
            pregResult: panel.querySelector("#rr-preg").value,
            details: panel.querySelector("#rr-details").value.trim(),
          });
          close();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    },
  });
}

export function renderReproView() {
  const reproAlerts = state.alerts.filter((a) => a.category === "reproduction");
  const calvingWatch = state.cattle.filter((c) => c.repro && c.repro.calvingAlert);
  const estrusWatch = state.cattle.filter((c) => c.repro && c.repro.estrusAlert);

  const dryOffReminders = state.cattle
    .filter((c) => c.repro && c.repro.dryOffDate && c.groupName === "Lactating Cows")
    .map((c) => ({ cow: c, days: daysUntil(c.repro.dryOffDate) }))
    .filter((x) => x.days !== null && x.days <= 30)
    .sort((a, b) => a.days - b.days);

  const pregnantOrBred = state.cattle
    .filter((c) => c.repro && (c.repro.lastBreedingDate || c.repro.expectedDueDate))
    .sort((a, b) => (a.repro.expectedDueDate || "9999").localeCompare(b.repro.expectedDueDate || "9999"));

  return `
    <div class="page-head">
      <div>
        <h1>${escapeHtml(t("repro.title"))}</h1>
        <p class="page-subtitle">${escapeHtml(t("repro.sub"))}</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" class="btn btn-primary" id="repro-add-rec">${escapeHtml(t("repro.addRecord"))}</button>
      </div>
    </div>

    <div class="notice notice-info" style="margin-bottom:18px;">
      <div>
        <strong>Behavioral Indicators (Simulated):</strong> Estrus windows and possible calving alerts are estimated from collar movement, restlessness, and isolation changes. Confirm visually before breeding or intervention.
      </div>
    </div>

    <div class="grid-2" style="margin-bottom:18px;">
      <section class="card">
        <div class="card-header">
          <div>
            <h2>${escapeHtml(t("repro.calvingAlerts", { count: calvingWatch.length }))}</h2>
            <p class="page-subtitle">Behavior-based pre-calving isolation &amp; restlessness indicators.</p>
          </div>
          <span class="badge badge-demo">${escapeHtml(t("demo.badge"))}</span>
        </div>

        ${
          calvingWatch.length === 0
            ? `<div class="empty-state"><h3>No imminent calving alerts</h3><p>Pregnant dry cows are showing calm resting patterns.</p></div>`
            : `<div class="alert-list">
                ${calvingWatch
                  .map((cow) => {
                    const alertObj = reproAlerts.find((a) => a.cattleId === cow.id && a.alertType === "calving");
                    const collar = state.collars.find((cl) => cl.cattleId === cow.id || cl.id === cow.collarId);
                    return `
                      <article class="alert-card sev-critical">
                        <div class="alert-top">
                          <div style="display:flex;gap:6px;flex-wrap:wrap;">
                            <span class="badge badge-critical">Possible Calving</span>
                            <span class="badge badge-info tabular">${cow.repro.calvingConfidence || 85}% confidence</span>
                          </div>
                          <span style="font-size:0.82rem;color:var(--ink-muted);">Due ${formatDate(cow.repro.expectedDueDate)}</span>
                        </div>
                        <h3>${escapeHtml(cow.earTag)} ${escapeHtml(cow.name)} · ${escapeHtml(cow.zoneName)}</h3>
                        <p style="font-size:0.9rem;color:var(--ink-secondary);">${escapeHtml(cow.repro.calvingSignal || "Isolated from herd with frequent lying-standing transitions.")}</p>
                        ${renderDeviceFreshnessStrip(collar, { compact: true })}
                        <div class="alert-actions">
                          <button type="button" class="btn btn-primary btn-sm" data-rp-navigate="${escapeHtml(cow.id)}" data-rp-alert="${escapeHtml(alertObj ? alertObj.id : "")}">${escapeHtml(t("common.navigateToAnimal"))}</button>
                          <button type="button" class="btn btn-soft btn-sm" data-rp-record="${escapeHtml(cow.id)}" data-rp-rectype="calving">${escapeHtml(t("repro.logCalving"))}</button>
                          <button type="button" class="btn btn-secondary btn-sm" data-rp-locate="${escapeHtml(cow.id)}">${escapeHtml(t("common.locateOnMap"))}</button>
                          ${
                            alertObj && alertObj.status === "active"
                              ? `<button type="button" class="btn btn-secondary btn-sm" data-rp-ack="${escapeHtml(alertObj.id)}">${escapeHtml(t("common.acknowledge"))}</button>`
                              : `<span class="badge badge-ok">${escapeHtml(t("common.acknowledged"))}</span>`
                          }
                          <button type="button" class="btn btn-secondary btn-sm" data-rp-followup="${escapeHtml(cow.id)}">${escapeHtml(t("common.assignFollowup"))}</button>
                        </div>
                      </article>
                    `;
                  })
                  .join("")}
              </div>`
        }
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2>${escapeHtml(t("repro.estrusWindows", { count: estrusWatch.length }))}</h2>
            <p class="page-subtitle">Movement surges &amp; restlessness indicating optimal AI timing.</p>
          </div>
          <span class="badge badge-demo">${escapeHtml(t("demo.badge"))}</span>
        </div>

        ${
          estrusWatch.length === 0
            ? `<div class="empty-state"><h3>No active estrus windows</h3><p>Open cows &amp; heifers are currently at baseline activity.</p></div>`
            : `<div class="alert-list">
                ${estrusWatch
                  .map((cow) => {
                    const alertObj = reproAlerts.find((a) => a.cattleId === cow.id && a.alertType === "estrus");
                    const collar = state.collars.find((cl) => cl.cattleId === cow.id || cl.id === cow.collarId);
                    return `
                      <article class="alert-card sev-warning">
                        <div class="alert-top">
                          <div style="display:flex;gap:6px;flex-wrap:wrap;">
                            <span class="badge badge-info">Estrus Window</span>
                            <span class="badge badge-ok tabular">${cow.repro.estrusConfidence || 82}% confidence</span>
                          </div>
                          <strong style="font-size:0.84rem;color:var(--forest-900);">${escapeHtml(cow.repro.estrusWindow || "Next 10–16h")}</strong>
                        </div>
                        <h3>${escapeHtml(cow.earTag)} ${escapeHtml(cow.name)} (${escapeHtml(cow.breed)} · ${escapeHtml(cow.groupName)})</h3>
                        <p style="font-size:0.88rem;color:var(--ink-secondary);">${escapeHtml(cow.repro.estrusSignal || "Sustained elevated steps and restlessness vs baseline.")}</p>
                        ${renderDeviceFreshnessStrip(collar, { compact: true })}
                        <div class="alert-actions">
                          <button type="button" class="btn btn-primary btn-sm" data-rp-record="${escapeHtml(cow.id)}" data-rp-rectype="breeding">${escapeHtml(t("repro.recordBreeding"))}</button>
                          <button type="button" class="btn btn-soft btn-sm" data-rp-navigate="${escapeHtml(cow.id)}" data-rp-alert="${escapeHtml(alertObj ? alertObj.id : "")}">${escapeHtml(t("common.navigateToAnimal"))}</button>
                          <button type="button" class="btn btn-secondary btn-sm" data-rp-followup="${escapeHtml(cow.id)}">${escapeHtml(t("common.assignFollowup"))}</button>
                          ${
                            alertObj && alertObj.status === "active"
                              ? `<button type="button" class="btn btn-soft btn-sm" data-rp-ack="${escapeHtml(alertObj.id)}">Acknowledge</button>`
                              : ""
                          }
                        </div>
                      </article>
                    `;
                  })
                  .join("")}
              </div>`
        }
      </section>
    </div>

    ${
      dryOffReminders.length > 0
        ? `<section class="card" style="margin-bottom:18px;">
            <div class="card-header">
              <div>
                <h2>${escapeHtml(t("repro.dryOffTitle", { count: dryOffReminders.length }))}</h2>
                <p class="page-subtitle">Lactating pregnant cows approaching 60-day pre-calving dry-off.</p>
              </div>
            </div>
            <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:10px;">
              ${dryOffReminders
                .map(
                  ({ cow, days }) => `
                  <div class="card-subtle" style="border-left:4px solid ${days <= 0 ? "var(--crit-solid)" : "var(--warn-solid)"};display:grid;gap:6px;">
                    <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
                      <strong>${escapeHtml(cow.earTag)} ${escapeHtml(cow.name)}</strong>
                      <span class="badge ${days <= 0 ? "badge-critical" : "badge-warning"}">${days <= 0 ? `${Math.abs(days)}d overdue` : `In ${days} days`}</span>
                    </div>
                    <div style="font-size:0.84rem;color:var(--ink-secondary);">
                      Target Dry-Off: <strong>${formatDate(cow.repro.dryOffDate)}</strong> · Due ${formatDate(cow.repro.expectedDueDate)}
                    </div>
                    <div style="display:flex;gap:8px;">
                      <button type="button" class="btn btn-soft btn-sm" data-rp-profile="${escapeHtml(cow.id)}">Open Profile</button>
                      <button type="button" class="btn btn-secondary btn-sm" data-rp-followup="${escapeHtml(cow.id)}">Assign Dry-Off</button>
                    </div>
                  </div>
                `
                )
                .join("")}
            </div>
          </section>`
        : ""
    }

    <section class="card">
      <div class="card-header">
        <div>
          <h2>${escapeHtml(t("repro.tableTitle"))}</h2>
          <p class="page-subtitle">Complete reproductive lifecycle tracking across bred and pregnant cattle.</p>
        </div>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Animal</th>
              <th>Group</th>
              <th>Status</th>
              <th>Last Bred</th>
              <th>Sire</th>
              <th>Preg Check</th>
              <th>Expected Due</th>
              <th>Dry-Off Date</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody class="tabular">
            ${pregnantOrBred
              .map((c) => {
                const dueDays = daysUntil(c.repro.expectedDueDate);
                return `
                  <tr>
                    <td><strong>${escapeHtml(c.earTag)}</strong> ${escapeHtml(c.name)}</td>
                    <td>${escapeHtml(c.groupName)}</td>
                    <td><span class="badge ${c.repro.calvingAlert ? "badge-critical" : c.repro.pregResult === "Confirmed Pregnant" ? "badge-ok" : "badge-info"}">${escapeHtml(c.repro.status)}</span></td>
                    <td>${formatDate(c.repro.lastBreedingDate)}</td>
                    <td>${escapeHtml(c.repro.sireId || "—")}</td>
                    <td>${escapeHtml(c.repro.pregResult || "Pending")}</td>
                    <td>
                      <strong>${formatDate(c.repro.expectedDueDate)}</strong>
                      ${dueDays !== null ? `<div style="font-size:0.78rem;color:var(--ink-muted);">${dueDays >= 0 ? `in ${dueDays}d` : `${Math.abs(dueDays)}d past`}</div>` : ""}
                    </td>
                    <td>${formatDate(c.repro.dryOffDate)}</td>
                    <td>
                      <div style="display:flex;gap:6px;">
                        <button type="button" class="btn btn-soft btn-sm" data-rp-record="${escapeHtml(c.id)}" data-rp-rectype="${can("add_clinical_records") ? "pregnancy_check" : "breeding"}">Add Record</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-rp-profile="${escapeHtml(c.id)}">Profile</button>
                      </div>
                    </td>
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

export function mountReproView(root) {
  root.querySelector("#repro-add-rec")?.addEventListener("click", () => openReproRecordModal());

  root.querySelectorAll("[data-rp-record]").forEach((b) =>
    b.addEventListener("click", () => {
      const cow = state.cattle.find((c) => c.id === b.dataset.rpRecord);
      openReproRecordModal(cow, b.dataset.rpRectype || "breeding");
    })
  );
  root.querySelectorAll("[data-rp-navigate]").forEach((b) =>
    b.addEventListener("click", () => {
      const cow = state.cattle.find((c) => c.id === b.dataset.rpNavigate);
      const alertObj = b.dataset.rpAlert
        ? state.alerts.find((a) => a.id === b.dataset.rpAlert)
        : state.alerts.find((a) => a.cattleId === b.dataset.rpNavigate && a.status === "active");
      openNavigateAnimalModal(cow, alertObj || null);
    })
  );
  root.querySelectorAll("[data-rp-locate]").forEach((b) =>
    b.addEventListener("click", () => locateAnimalOnMap(b.dataset.rpLocate))
  );
  root.querySelectorAll("[data-rp-profile]").forEach((b) =>
    b.addEventListener("click", () => openAnimalProfile(b.dataset.rpProfile))
  );
  root.querySelectorAll("[data-rp-ack]").forEach((b) =>
    b.addEventListener("click", () => updateAlert(b.dataset.rpAck, { status: "acknowledged" }))
  );
  root.querySelectorAll("[data-rp-followup]").forEach((b) =>
    b.addEventListener("click", () => {
      const cow = state.cattle.find((c) => c.id === b.dataset.rpFollowup);
      const alertObj = state.alerts.find((a) => a.cattleId === b.dataset.rpFollowup && a.category === "reproduction");
      openAssignFollowupModal(cow, alertObj || null);
    })
  );
}
