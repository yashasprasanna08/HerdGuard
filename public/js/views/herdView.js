/** Herd & Health Records view:
 * - Searchable animal profiles with ear-tag, collar ID, breed, age, lineage, photo, group, and history
 * - Record vaccinations, deworming, hoof care, treatments, milk yield, breeding, and notes
 * - Medication withdrawal periods & reminders
 * - Groups: Lactating Cows, Dry Cows, Heifers, Sick Pen
 * - Enforces role-based editing restrictions (Owner, Veterinarian, Farm Worker)
 */

import {
  state,
  can,
  isOffline,
  locateAnimalOnMap,
  openDeviceDetail,
  updateAlert,
  updateAnimal,
  createRecord,
  loadBootstrap,
  notify,
} from "../state/store.js";
import { renderDeviceFreshnessStrip } from "../components/deviceBadge.js";
import { apiRequest } from "../services/apiClient.js";
import { renderAnimalAvatar } from "../utils/cowArt.js";
import { openFindCowModal } from "../components/findCowModal.js";
import { openNavigateAnimalModal } from "../components/navigateAnimalModal.js";
import { openAssignFollowupModal } from "../components/animalDrawer.js";
import { confirmDialog, openModal } from "../components/modal.js";
import { getEffectiveUnits, t } from "../i18n/index.js";
import { showToast } from "../components/toast.js";
import {
  daysUntil,
  escapeHtml,
  formatAge,
  formatDate,
  formatDateTime,
  formatMilk,
  formatRelativeTime,
  formatWeight,
  groupLabel,
  roleLabel,
  severityBadge,
  statusBadge,
} from "../utils/format.js";

let herdSearch = "";
let herdGroupFilter = "ALL";

const RECORD_TYPES = [
  { value: "note", label: "General Observation / Note", clinical: false },
  { value: "milk_yield", label: "Milk Yield Measurement", clinical: false },
  { value: "hoof_care", label: "Hoof Care / Trimming", clinical: false },
  { value: "breeding", label: "Breeding / AI Insemination", clinical: false },
  { value: "calving", label: "Calving Record", clinical: false },
  { value: "vaccination", label: "Vaccination", clinical: true },
  { value: "deworming", label: "Deworming / Parasite Control", clinical: true },
  { value: "treatment", label: "Clinical Treatment & Withdrawal", clinical: true },
  { value: "pregnancy_check", label: "Pregnancy Check (Vet/Owner)", clinical: true },
];

function openAddRecordModal(cow) {
  const canClinical = can("add_clinical_records");
  const units = state.activeFarm ? state.activeFarm.units : "metric";

  openModal({
    title: `Log Record — ${cow.earTag} ${cow.name}`,
    subtitle: canClinical
      ? `Recording as ${state.user.name} (${roleLabel(state.user.role)})`
      : `Recording as Farm Worker — clinical treatments & vaccinations require Owner or Veterinarian role.`,
    bodyHtml: `
      <form id="hg-record-form" class="form-grid">
        <div class="field">
          <label for="rec-type">Record Type</label>
          <select id="rec-type" class="select">
            ${RECORD_TYPES.map((rt) => {
              const locked = rt.clinical && !canClinical;
              return `<option value="${rt.value}" ${locked ? "disabled" : ""}>${rt.label}${locked ? " (Owner/Vet only)" : ""}</option>`;
            }).join("")}
          </select>
        </div>
        <div class="field">
          <label for="rec-title">Title / Summary</label>
          <input id="rec-title" class="input" required placeholder="e.g., Morning check, 5-Way booster, Hoof trim…" />
        </div>

        <div id="rec-med-fields" style="display:none;gap:12px;">
          <div class="form-row-2">
            <div class="field">
              <label for="rec-med">Medication / Vaccine</label>
              <input id="rec-med" class="input" placeholder="e.g., Cephapirin Sodium, Meloxicam" />
            </div>
            <div class="field">
              <label for="rec-dose">Dosage &amp; Route</label>
              <input id="rec-dose" class="input" placeholder="e.g., 2 mL SC neck" />
            </div>
          </div>
          <div class="form-row-2">
            <div class="field">
              <label for="rec-milk-wd">Milk Withdrawal (days)</label>
              <input id="rec-milk-wd" type="number" min="0" max="120" value="0" class="input tabular" />
            </div>
            <div class="field">
              <label for="rec-meat-wd">Meat Withdrawal (days)</label>
              <input id="rec-meat-wd" type="number" min="0" max="180" value="0" class="input tabular" />
            </div>
          </div>
        </div>

        <div id="rec-milk-field" style="display:none;">
          <div class="field">
            <label for="rec-yield">Daily Milk Yield (${units === "imperial" ? "gallons" : "liters"})</label>
            <input id="rec-yield" type="number" step="0.1" min="0" max="100" class="input tabular" placeholder="e.g., 28.5" />
          </div>
        </div>

        <div class="field">
          <label for="rec-details">Details &amp; Notes</label>
          <textarea id="rec-details" class="textarea" placeholder="Observations, batch number, follow-up reminders…"></textarea>
        </div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Cancel</button>
      <button type="submit" form="hg-record-form" class="btn btn-primary">${isOffline() ? "Save Record Offline" : "Save Record"}</button>
    `,
    onMount(panel, close) {
      const typeSel = panel.querySelector("#rec-type");
      const medBox = panel.querySelector("#rec-med-fields");
      const milkBox = panel.querySelector("#rec-milk-field");

      const updateFields = () => {
        const t = typeSel.value;
        medBox.style.display = ["treatment", "vaccination", "deworming"].includes(t) ? "grid" : "none";
        milkBox.style.display = t === "milk_yield" ? "block" : "none";
      };
      typeSel.addEventListener("change", updateFields);
      updateFields();

      panel.querySelector("#hg-record-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        let milkVal = panel.querySelector("#rec-yield").value;
        if (milkVal && units === "imperial") {
          milkVal = (Number(milkVal) / 0.264172).toFixed(2);
        }
        try {
          await createRecord({
            cattleId: cow.id,
            recordType: typeSel.value,
            title: panel.querySelector("#rec-title").value.trim(),
            details: panel.querySelector("#rec-details").value.trim(),
            medication: panel.querySelector("#rec-med").value.trim(),
            dosage: panel.querySelector("#rec-dose").value.trim(),
            milkWithdrawalDays: Number(panel.querySelector("#rec-milk-wd").value || 0),
            meatWithdrawalDays: Number(panel.querySelector("#rec-meat-wd").value || 0),
            milkYieldL: milkVal || null,
          });
          close();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    },
  });
}

function openRegisterAnimalModal() {
  openModal({
    title: "Register New Animal",
    subtitle: "Add an animal to your farm herd and pair a demo GPS collar.",
    bodyHtml: `
      <form id="hg-add-cow-form" class="form-grid">
        <div class="form-row-2">
          <div class="field">
            <label for="ac-tag">Ear Tag Number</label>
            <input id="ac-tag" class="input" required placeholder="e.g., HG-250" />
          </div>
          <div class="field">
            <label for="ac-name">Animal Name</label>
            <input id="ac-name" class="input" required placeholder="e.g., Primrose" />
          </div>
        </div>
        <div class="form-row-2">
          <div class="field">
            <label for="ac-breed">Breed</label>
            <select id="ac-breed" class="select">
              <option>Holstein</option>
              <option>Jersey</option>
              <option>Angus</option>
              <option>Hereford</option>
              <option>Simmental</option>
              <option>Brown Swiss</option>
            </select>
          </div>
          <div class="field">
            <label for="ac-group">Herd Group</label>
            <select id="ac-group" class="select">
              <option>Lactating Cows</option>
              <option>Dry Cows</option>
              <option>Heifers</option>
              <option>Sick Pen</option>
            </select>
          </div>
        </div>
        <div class="form-row-2">
          <div class="field">
            <label for="ac-age">Age (months)</label>
            <input id="ac-age" type="number" min="1" max="240" value="30" class="input tabular" />
          </div>
          <div class="field">
            <label for="ac-weight">Weight (kg)</label>
            <input id="ac-weight" type="number" min="40" max="1400" value="560" class="input tabular" />
          </div>
        </div>
        <div class="form-row-2">
          <div class="field">
            <label for="ac-sire">Sire (Lineage)</label>
            <input id="ac-sire" class="input" placeholder="e.g., HO-9022 Cascade King" />
          </div>
          <div class="field">
            <label for="ac-dam">Dam (Lineage)</label>
            <input id="ac-dam" class="input" placeholder="e.g., DAM-412 Meadow" />
          </div>
        </div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Cancel</button>
      <button type="submit" form="hg-add-cow-form" class="btn btn-primary">Register Animal</button>
    `,
    onMount(panel, close) {
      panel.querySelector("#hg-add-cow-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        try {
          const res = await apiRequest("/api/cattle", {
            method: "POST",
            body: {
              farmId: state.activeFarm.id,
              earTag: panel.querySelector("#ac-tag").value.trim(),
              name: panel.querySelector("#ac-name").value.trim(),
              breed: panel.querySelector("#ac-breed").value,
              groupName: panel.querySelector("#ac-group").value,
              ageMonths: Number(panel.querySelector("#ac-age").value || 30),
              weightKg: Number(panel.querySelector("#ac-weight").value || 560),
              sire: panel.querySelector("#ac-sire").value.trim(),
              dam: panel.querySelector("#ac-dam").value.trim(),
            },
          });
          close();
          state.herdProfileId = res.animal.id;
          await loadBootstrap(state.activeFarm.id);
          showToast(`Registered ${res.animal.earTag} ${res.animal.name}.`);
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    },
  });
}

function renderAnimalProfile(cow) {
  const units = getEffectiveUnits(state.activeFarm);
  const collar = state.collars.find((c) => c.cattleId === cow.id);
  const history = state.records.filter((r) => r.cattleId === cow.id);
  const activeAlerts = state.alerts.filter((a) => a.cattleId === cow.id && a.status === "active");
  const activeWithdrawals = history.filter(
    (r) =>
      (r.milkWithdrawalUntil && daysUntil(r.milkWithdrawalUntil) >= 0) ||
      (r.meatWithdrawalUntil && daysUntil(r.meatWithdrawalUntil) >= 0)
  );
  const canEditProfile = can("edit_animal_profile");
  const canEditRecs = can("edit_records");
  const canDeleteRecs = can("delete_records");

  return `
    <div style="margin-bottom:14px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;">
      <button type="button" class="btn btn-secondary btn-sm" id="herd-back-list">← ${escapeHtml(t("herd.allCattle", { count: state.cattle.length }))}</button>
      <div style="display:flex;flex-wrap:wrap;gap:8px;">
        <button type="button" class="btn ${activeAlerts.length > 0 ? "btn-primary" : "btn-soft"} btn-sm" id="prof-navigate">${escapeHtml(t("common.navigateToAnimal"))}</button>
        <button type="button" class="btn btn-soft btn-sm" id="prof-locate">${escapeHtml(t("common.locateOnMap"))}</button>
        <button type="button" class="btn btn-secondary btn-sm" id="prof-find">${escapeHtml(t("common.findCow"))}</button>
        <button type="button" class="btn btn-secondary btn-sm" id="prof-followup">${escapeHtml(t("common.assignFollowup"))}</button>
        <button type="button" class="btn ${activeAlerts.length > 0 ? "btn-secondary" : "btn-primary"} btn-sm" id="prof-add-rec">${escapeHtml(t("herd.addRecord"))}</button>
      </div>
    </div>

    ${
      activeAlerts.length > 0
        ? `<section class="card" aria-label="Active alerts for ${escapeHtml(cow.earTag)} ${escapeHtml(cow.name)}" style="margin-bottom:16px;display:grid;gap:10px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
              <strong>${escapeHtml(t("herd.activeAlertsTitle", { count: activeAlerts.length }))}</strong>
              <span class="badge badge-demo">${escapeHtml(t("demo.badgeTelemetry"))}</span>
            </div>
            ${activeAlerts
              .map(
                (a) => `
                <article class="alert-card sev-${escapeHtml(a.severity)}" style="padding:12px 14px;">
                  <div class="alert-top">
                    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                      ${severityBadge(a.severity)}
                      <span class="badge badge-neutral">${escapeHtml(a.category.toUpperCase())}</span>
                    </div>
                    <span style="font-size:0.82rem;color:var(--ink-muted);">${formatRelativeTime(a.createdAt)}</span>
                  </div>
                  <div>
                    <div style="font-weight:750;">${escapeHtml(a.title)}</div>
                    <p style="font-size:0.88rem;color:var(--ink-secondary);margin-top:2px;">${escapeHtml(a.description)}</p>
                  </div>
                  <div class="alert-actions">
                    <button type="button" class="btn btn-primary btn-sm" data-prof-nav-alert="${escapeHtml(a.id)}">${escapeHtml(t("common.navigateToAnimal"))}</button>
                    <button type="button" class="btn btn-secondary btn-sm" data-prof-ack-alert="${escapeHtml(a.id)}">${escapeHtml(t("common.acknowledge"))}</button>
                  </div>
                </article>
              `
              )
              .join("")}
          </section>`
        : ""
    }

    ${
      activeWithdrawals.length > 0
        ? `<div class="notice notice-critical" role="alert" style="margin-bottom:16px;">
            <div>
              <strong>ACTIVE MEDICATION WITHDRAWAL HOLD:</strong>
              ${activeWithdrawals
                .map((r) => {
                  const mDays = daysUntil(r.milkWithdrawalUntil);
                  const mtDays = daysUntil(r.meatWithdrawalUntil);
                  return `<div style="margin-top:4px;">${escapeHtml(r.medication || r.title)} — ${
                    r.milkWithdrawalUntil ? `Milk hold until <strong>${formatDate(r.milkWithdrawalUntil)}</strong> (${Math.max(0, mDays)}d left)` : ""
                  }${r.milkWithdrawalUntil && r.meatWithdrawalUntil ? " · " : ""}${
                    r.meatWithdrawalUntil ? `Meat hold until <strong>${formatDate(r.meatWithdrawalUntil)}</strong> (${Math.max(0, mtDays)}d left)` : ""
                  }</div>`;
                })
                .join("")}
            </div>
          </div>`
        : ""
    }

    <div class="grid-main-aside">
      <section class="card" style="display:grid;gap:16px;">
        <div style="display:flex;flex-wrap:wrap;gap:16px;align-items:center;">
          <div class="animal-avatar" style="width:88px;height:88px;">${renderAnimalAvatar(cow)}</div>
          <div style="flex:1;min-width:200px;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <h1>${escapeHtml(cow.earTag)} · ${escapeHtml(cow.name)}</h1>
              ${statusBadge(cow.status)}
              <span class="badge badge-neutral">${escapeHtml(groupLabel(cow.groupName))}</span>
            </div>
            <p class="page-subtitle" style="margin-top:4px;">
              ${escapeHtml(cow.breed)} · ${formatAge(cow.ageMonths)} (DOB ${formatDate(cow.dob)}) · Collar <strong>${escapeHtml(cow.collarId)}</strong>
            </p>
            <div style="font-size:0.86rem;color:var(--ink-secondary);margin-top:6px;">
              Lineage: Sire <strong>${escapeHtml(cow.sire)}</strong> · Dam <strong>${escapeHtml(cow.dam)}</strong>
            </div>
            ${
              canEditProfile
                ? `<div style="margin-top:8px;">
                    <label class="btn btn-secondary btn-sm" style="cursor:pointer;">
                      Upload Photo
                      <input type="file" id="prof-photo-input" accept="image/*" style="display:none;" />
                    </label>
                  </div>`
                : ""
            }
          </div>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;">
          <div class="card-subtle">
            <div class="kpi-label">Weight</div>
            <div class="tabular" style="font-size:1.2rem;font-weight:800;">${formatWeight(cow.weightKg, units)}</div>
          </div>
          <div class="card-subtle">
            <div class="kpi-label">Milk Yield</div>
            <div class="tabular" style="font-size:1.2rem;font-weight:800;">${cow.milkYieldL > 0 ? formatMilk(cow.milkYieldL, units) : "Dry / N/A"}</div>
          </div>
          <div class="card-subtle">
            <div class="kpi-label">Zone (Sim)</div>
            <div style="font-size:0.95rem;font-weight:750;">${escapeHtml(cow.zoneName)}</div>
          </div>
          <div class="card-subtle">
            <div class="kpi-label">Collar &amp; Freshness</div>
            <div style="margin-top:4px;">${renderDeviceFreshnessStrip(collar, { compact: true })}</div>
            ${collar ? `<button type="button" class="btn btn-sm" style="margin-top:6px;min-height:30px;padding:2px 8px;background:var(--bg-surface);border-color:var(--border-strong);font-size:0.78rem;" id="prof-open-device">Inspect ${escapeHtml(collar.id)} →</button>` : ""}
          </div>
        </div>

        <form id="prof-edit-form" class="card-subtle form-grid">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong>${escapeHtml(t("herd.profileNotesTitle"))}</strong>
            ${
              !canEditProfile
                ? `<span class="badge badge-info">Farm Worker: Notes editable · Group/Weight locked to Owner/Vet</span>`
                : `<span class="badge badge-ok">Editable (${roleLabel(state.user.role)})</span>`
            }
          </div>
          <div class="form-row-2">
            <div class="field">
              <label for="pe-group">Herd Group</label>
              <select id="pe-group" class="select" ${!canEditProfile ? "disabled" : ""}>
                ${["Lactating Cows", "Dry Cows", "Heifers", "Sick Pen"]
                  .map((g) => `<option value="${g}" ${cow.groupName === g ? "selected" : ""}>${g}</option>`)
                  .join("")}
              </select>
            </div>
            <div class="field">
              <label for="pe-weight">Weight (kg)</label>
              <input id="pe-weight" type="number" class="input tabular" value="${Math.round(cow.weightKg)}" ${!canEditProfile ? "disabled" : ""} />
            </div>
          </div>
          <div class="field">
            <label for="pe-notes">Animal Notes (Works Offline)</label>
            <textarea id="pe-notes" class="textarea">${escapeHtml(cow.notes || "")}</textarea>
          </div>
          <div style="display:flex;justify-content:flex-end;">
            <button type="submit" class="btn btn-primary btn-sm">${escapeHtml(isOffline() ? t("herd.saveOffline") : t("herd.saveProfile"))}</button>
          </div>
        </form>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2>${escapeHtml(t("herd.historyTitle", { count: history.length }))}</h2>
            <p class="page-subtitle">Role-controlled permanent animal record trail.</p>
          </div>
        </div>

        ${
          history.length === 0
            ? `<div class="empty-state"><h3>No records logged yet</h3><p>Add a vaccination, hoof care, milk yield, breeding, or treatment entry.</p></div>`
            : `<div style="display:grid;gap:10px;">
                ${history
                  .map(
                    (r) => `
                    <article class="card-subtle" style="display:grid;gap:6px;">
                      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                          <span class="badge badge-info">${escapeHtml(r.recordType.replace("_", " ").toUpperCase())}</span>
                          <strong>${escapeHtml(r.title)}</strong>
                        </div>
                        <span style="font-size:0.8rem;color:var(--ink-muted);">${formatDateTime(r.recordedAt)}</span>
                      </div>
                      ${r.medication ? `<div style="font-size:0.86rem;"><strong>Medication:</strong> ${escapeHtml(r.medication)} ${r.dosage ? `(${escapeHtml(r.dosage)})` : ""}</div>` : ""}
                      ${
                        r.milkWithdrawalUntil || r.meatWithdrawalUntil
                          ? `<div style="font-size:0.84rem;color:var(--crit-text);font-weight:650;">
                              Withdrawal: ${r.milkWithdrawalUntil ? `Milk until ${formatDate(r.milkWithdrawalUntil)}` : ""}${r.milkWithdrawalUntil && r.meatWithdrawalUntil ? " · " : ""}${r.meatWithdrawalUntil ? `Meat until ${formatDate(r.meatWithdrawalUntil)}` : ""}
                            </div>`
                          : ""
                      }
                      ${r.milkYieldL ? `<div style="font-size:0.86rem;"><strong>Milk Yield:</strong> ${formatMilk(r.milkYieldL, units)}</div>` : ""}
                      ${r.sireId ? `<div style="font-size:0.86rem;"><strong>Sire:</strong> ${escapeHtml(r.sireId)} ${r.pregResult ? `· ${escapeHtml(r.pregResult)}` : ""}</div>` : ""}
                      ${r.details ? `<p style="font-size:0.88rem;color:var(--ink-secondary);">${escapeHtml(r.details)}</p>` : ""}
                      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;font-size:0.78rem;color:var(--ink-muted);padding-top:4px;border-top:1px solid var(--border-subtle);">
                        <span>Recorded by <strong>${escapeHtml(r.recordedBy)}</strong> (${escapeHtml(roleLabel(r.recordedRole))})</span>
                        <div style="display:flex;gap:6px;">
                          ${
                            canEditRecs && !isOffline() && !String(r.id).startsWith("offline-")
                              ? `<button type="button" class="btn btn-secondary btn-sm" style="min-height:32px;padding:3px 9px;font-size:0.78rem;" data-rec-edit="${escapeHtml(r.id)}">Edit</button>`
                              : ""
                          }
                          ${
                            canDeleteRecs && !isOffline() && !String(r.id).startsWith("offline-")
                              ? `<button type="button" class="btn btn-danger-outline btn-sm" style="min-height:32px;padding:3px 9px;font-size:0.78rem;" data-rec-del="${escapeHtml(r.id)}">Delete</button>`
                              : ""
                          }
                        </div>
                      </div>
                    </article>
                  `
                  )
                  .join("")}
              </div>`
        }
      </section>
    </div>
  `;
}

export function renderHerdView() {
  if (state.herdProfileId) {
    const cow = state.cattle.find((c) => c.id === state.herdProfileId);
    if (cow) return renderAnimalProfile(cow);
    state.herdProfileId = null;
  }

  const units = getEffectiveUnits(state.activeFarm);
  const q = herdSearch.trim().toLowerCase();
  const filtered = state.cattle.filter((c) => {
    if (herdGroupFilter !== "ALL" && c.groupName !== herdGroupFilter) return false;
    if (q) {
      const hay = `${c.earTag} ${c.name} ${c.collarId} ${c.breed} ${c.groupName} ${c.sire} ${c.dam}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const activeWithdrawals = state.records.filter(
    (r) =>
      (r.milkWithdrawalUntil && daysUntil(r.milkWithdrawalUntil) >= 0) ||
      (r.meatWithdrawalUntil && daysUntil(r.meatWithdrawalUntil) >= 0)
  );

  return `
    <div class="page-head">
      <div>
        <h1>${escapeHtml(t("herd.title"))}</h1>
        <p class="page-subtitle">${escapeHtml(t("herd.sub"))}</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        ${
          can("edit_animal_profile")
            ? `<button type="button" class="btn btn-primary" id="herd-add-animal" ${isOffline() ? "disabled" : ""}>${escapeHtml(t("herd.registerAnimal"))}</button>`
            : `<span class="badge badge-neutral">${escapeHtml(roleLabel(state.user.role))}</span>`
        }
      </div>
    </div>

    ${
      activeWithdrawals.length > 0
        ? `<section class="notice notice-critical" style="margin-bottom:16px;">
            <div style="width:100%;">
              <strong>Medication Withdrawal Reminders (${activeWithdrawals.length} active hold${activeWithdrawals.length > 1 ? "s" : ""}):</strong>
              <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:8px;">
                ${activeWithdrawals
                  .map(
                    (r) => `
                    <button type="button" class="btn btn-secondary btn-sm" data-open-cow="${escapeHtml(r.cattleId)}">
                      ${escapeHtml(r.earTag)} ${escapeHtml(r.animalName)} · ${escapeHtml(r.medication || r.title)}
                      (Milk: ${r.milkWithdrawalUntil ? formatDate(r.milkWithdrawalUntil) : "Clear"} / Meat: ${r.meatWithdrawalUntil ? formatDate(r.meatWithdrawalUntil) : "Clear"})
                    </button>
                  `
                  )
                  .join("")}
              </div>
            </div>
          </section>`
        : ""
    }

    <div class="card" style="margin-bottom:16px;display:flex;flex-wrap:wrap;align-items:center;gap:12px;justify-content:space-between;">
      <div style="flex:1;min-width:220px;max-width:360px;">
        <label for="herd-search-input" class="sr-only">Search cattle profiles</label>
        <input id="herd-search-input" type="search" class="input" placeholder="${escapeHtml(t("herd.searchPlaceholder"))}" value="${escapeHtml(herdSearch)}" />
      </div>
      <div class="pill-group" role="tablist" aria-label="Filter by herd group">
        ${["ALL", "Lactating Cows", "Dry Cows", "Heifers", "Sick Pen"]
          .map((g) => {
            const cnt = g === "ALL" ? state.cattle.length : state.cattle.filter((c) => c.groupName === g).length;
            return `<button type="button" class="pill-btn ${herdGroupFilter === g ? "active" : ""}" data-herd-group="${g}">${g === "ALL" ? escapeHtml(t("common.all")) : escapeHtml(groupLabel(g))} (${cnt})</button>`;
          })
          .join("")}
      </div>
    </div>

    ${
      filtered.length === 0
        ? `<div class="empty-state"><h3>No matching animals</h3><p>Try clearing your search or selecting another herd group.</p></div>`
        : `<div class="herd-grid">
            ${filtered
              .map((c) => {
                const hasWd = activeWithdrawals.some((w) => w.cattleId === c.id);
                const recCount = state.records.filter((r) => r.cattleId === c.id).length;
                return `
                  <article class="animal-card" tabindex="0" role="button" data-open-cow="${escapeHtml(c.id)}">
                    <div style="display:flex;gap:12px;align-items:center;">
                      <div class="animal-avatar">${renderAnimalAvatar(c)}</div>
                      <div style="min-width:0;flex:1;">
                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                          <strong style="font-size:1.04rem;">${escapeHtml(c.earTag)} · ${escapeHtml(c.name)}</strong>
                          ${statusBadge(c.status)}
                        </div>
                        <div style="font-size:0.85rem;color:var(--ink-secondary);margin-top:2px;">
                          ${escapeHtml(c.breed)} · ${formatAge(c.ageMonths)} · ${escapeHtml(c.collarId)}
                        </div>
                      </div>
                    </div>

                    <div style="display:flex;flex-wrap:wrap;gap:6px;">
                      <span class="badge badge-neutral">${escapeHtml(groupLabel(c.groupName))}</span>
                      <span class="badge badge-neutral tabular">${formatWeight(c.weightKg, units)}</span>
                      ${c.milkYieldL > 0 ? `<span class="badge badge-info tabular">${formatMilk(c.milkYieldL, units)}/d</span>` : ""}
                      ${hasWd ? `<span class="badge badge-critical">Withdrawal Hold</span>` : ""}
                    </div>

                    <div style="display:flex;justify-content:space-between;align-items:center;font-size:0.82rem;color:var(--ink-muted);padding-top:8px;border-top:1px solid var(--border-subtle);">
                      <span>${escapeHtml(c.zoneName)}</span>
                      <strong>${recCount} record${recCount === 1 ? "" : "s"} →</strong>
                    </div>
                  </article>
                `;
              })
              .join("")}
          </div>`
    }
  `;
}

export function mountHerdView(root) {
  if (state.herdProfileId) {
    const cow = state.cattle.find((c) => c.id === state.herdProfileId);
    if (!cow) return;

    root.querySelector("#herd-back-list")?.addEventListener("click", () => {
      state.herdProfileId = null;
      notify();
    });
    root.querySelector("#prof-navigate")?.addEventListener("click", () => {
      const topAlert = state.alerts.find((a) => a.cattleId === cow.id && a.status === "active") || null;
      openNavigateAnimalModal(cow, topAlert);
    });
    root.querySelectorAll("[data-prof-nav-alert]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const a = state.alerts.find((x) => x.id === btn.dataset.profNavAlert) || null;
        openNavigateAnimalModal(cow, a);
      })
    );
    root.querySelectorAll("[data-prof-ack-alert]").forEach((btn) =>
      btn.addEventListener("click", () => updateAlert(btn.dataset.profAckAlert, { status: "acknowledged" }))
    );
    root.querySelector("#prof-locate")?.addEventListener("click", () => locateAnimalOnMap(cow.id));
    root.querySelector("#prof-find")?.addEventListener("click", () => openFindCowModal(cow));
    root.querySelector("#prof-open-device")?.addEventListener("click", () => {
      const col = state.collars.find((c) => c.cattleId === cow.id);
      if (col) openDeviceDetail(col.id);
    });
    root.querySelector("#prof-followup")?.addEventListener("click", () => openAssignFollowupModal(cow));
    root.querySelector("#prof-add-rec")?.addEventListener("click", () => openAddRecordModal(cow));

    root.querySelector("#prof-photo-input")?.addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        // Resize cleanly on canvas to keep payload lightweight
        const img = new Image();
        img.onload = async () => {
          const cnv = document.createElement("canvas");
          const size = 240;
          cnv.width = size;
          cnv.height = size;
          const ctx = cnv.getContext("2d");
          const minSide = Math.min(img.width, img.height);
          ctx.drawImage(img, (img.width - minSide) / 2, (img.height - minSide) / 2, minSide, minSide, 0, 0, size, size);
          const dataUrl = cnv.toDataURL("image/jpeg", 0.8);
          try {
            await updateAnimal(cow.id, { photoData: dataUrl });
          } catch (err) {
            showToast(err.message, "error");
          }
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });

    root.querySelector("#prof-edit-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const patch = { notes: root.querySelector("#pe-notes").value.trim() };
      if (can("edit_animal_profile")) {
        patch.groupName = root.querySelector("#pe-group").value;
        patch.weightKg = Number(root.querySelector("#pe-weight").value || cow.weightKg);
      }
      try {
        await updateAnimal(cow.id, patch);
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    root.querySelectorAll("[data-rec-edit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const rec = state.records.find((r) => r.id === btn.dataset.recEdit);
        if (!rec) return;
        openModal({
          title: `Edit Record — ${rec.title}`,
          bodyHtml: `
            <form id="edit-rec-form" class="form-grid">
              <div class="field"><label for="er-title">Title</label><input id="er-title" class="input" required value="${escapeHtml(rec.title)}" /></div>
              <div class="form-row-2">
                <div class="field"><label for="er-med">Medication</label><input id="er-med" class="input" value="${escapeHtml(rec.medication)}" /></div>
                <div class="field"><label for="er-dose">Dosage</label><input id="er-dose" class="input" value="${escapeHtml(rec.dosage)}" /></div>
              </div>
              <div class="field"><label for="er-det">Details</label><textarea id="er-det" class="textarea">${escapeHtml(rec.details)}</textarea></div>
            </form>
          `,
          footerHtml: `<button type="button" class="btn btn-secondary" data-modal-close>Cancel</button><button type="submit" form="edit-rec-form" class="btn btn-primary">Save Changes</button>`,
          onMount(panel, close) {
            panel.querySelector("#edit-rec-form").addEventListener("submit", async (ev) => {
              ev.preventDefault();
              try {
                await apiRequest(`/api/records/${encodeURIComponent(rec.id)}`, {
                  method: "PATCH",
                  body: {
                    title: panel.querySelector("#er-title").value.trim(),
                    medication: panel.querySelector("#er-med").value.trim(),
                    dosage: panel.querySelector("#er-dose").value.trim(),
                    details: panel.querySelector("#er-det").value.trim(),
                  },
                });
                close();
                await loadBootstrap(state.activeFarm.id);
                showToast("Updated record.");
              } catch (err) {
                showToast(err.message, "error");
              }
            });
          },
        });
      });
    });

    root.querySelectorAll("[data-rec-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const rec = state.records.find((r) => r.id === btn.dataset.recDel);
        if (!rec) return;
        confirmDialog({
          title: "Delete Health Record?",
          message: `Permanently delete "${rec.title}" from ${cow.earTag} ${cow.name}'s history?`,
          confirmLabel: "Delete Record",
          danger: true,
          onConfirm: async () => {
            try {
              await apiRequest(`/api/records/${encodeURIComponent(rec.id)}`, { method: "DELETE" });
              await loadBootstrap(state.activeFarm.id);
              showToast("Deleted record.");
            } catch (err) {
              showToast(err.message, "error");
            }
          },
        });
      });
    });
    return;
  }

  // Directory bindings
  const searchInput = root.querySelector("#herd-search-input");
  if (searchInput) {
    searchInput.addEventListener("input", () => {
      herdSearch = searchInput.value;
      notify();
      const restored = document.querySelector("#herd-search-input");
      if (restored) {
        restored.focus();
        restored.setSelectionRange(restored.value.length, restored.value.length);
      }
    });
  }
  root.querySelectorAll("[data-herd-group]").forEach((b) =>
    b.addEventListener("click", () => {
      herdGroupFilter = b.dataset.herdGroup;
      notify();
    })
  );
  root.querySelector("#herd-add-animal")?.addEventListener("click", () => openRegisterAnimalModal());
  root.querySelectorAll("[data-open-cow]").forEach((el) => {
    const open = () => {
      state.herdProfileId = el.dataset.openCow;
      notify();
    };
    el.addEventListener("click", open);
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
    });
  });
}
