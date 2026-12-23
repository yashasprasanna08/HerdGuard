/** Reports & Team view:
 * - Real CSV and PDF downloads for Herd, Health, Location, and Grazing reports
 * - External integration settings (milking, livestock registry, feed, collars, alerts, weather) with setup guidance
 * - Owner, Farm Worker, and Veterinarian permissions matrix & Team management
 * - Audit history & Farm notification/unit preferences
 */

import { state, can, isOffline, loadBootstrap, notify } from "../state/store.js";
import { apiRequest, getBackendMode } from "../services/apiClient.js";
import { triggerClientReportDownload } from "../utils/clientExport.js";
import {
  AVAILABLE_LANGUAGES,
  bindLanguageSelectors,
  getFallbackNotice,
  getLanguageCode,
  getLanguageCoverage,
  getUserUnitsPref,
  renderLanguageSelectHtml,
  setUserUnitsPref,
  t,
} from "../i18n/index.js";
import { openModal } from "../components/modal.js";
import { openInstallAppModal } from "../components/installModal.js";
import { getPwaState } from "../services/pwaService.js";
import { showToast } from "../components/toast.js";
import { escapeHtml, formatDateTime, roleLabel } from "../utils/format.js";

let activeSubTab = "reports"; // reports | integrations | team | audit
let auditSearch = "";

const REPORT_CARDS = [
  { type: "herd", title: "Herd Inventory Report", desc: "Ear tags, breeds, herd groups, statuses, weights, milk yields, and current pasture zones." },
  { type: "health", title: "Health & Withdrawal Report", desc: "Vaccinations, treatments, hoof care, dosages, and milk/meat withdrawal clearance dates." },
  { type: "location", title: "Location & Security Activity", desc: "Latest simulated GPS coordinates, collars, speeds, zones, and active boundary status." },
  { type: "grazing", title: "Grazing & Pasture Utilization", desc: "Daily grazing, rumination, and lying hours across active pastures and paddock areas." },
];

const PERM_ROWS = [
  ["View live map, alerts, and herd profiles", true, true, true],
  ["Acknowledge alerts & assign follow-ups", true, true, true],
  ["Log daily notes, milk yield & hoof care", true, true, true],
  ["Log clinical treatments, vaccinations & withdrawal holds", true, false, true],
  ["Edit animal group, weight & clinical records", true, false, true],
  ["Draw, edit, schedule & delete virtual fence zones", true, false, false],
  ["Connect, assign, move & configure GPS collars/sensors", true, false, true],
  ["Deploy staged collar firmware updates", true, false, false],
  ["Manage team members, farm settings & integrations", true, false, false],
  ["Export CSV & PDF compliance reports", true, true, true],
];

function openInviteMemberModal() {
  openModal({
    title: "Invite Team Member",
    subtitle: "Grant Owner, Farm Worker, or Veterinarian access to this farm.",
    bodyHtml: `
      <form id="invite-member-form" class="form-grid">
        <div class="field">
          <label for="inv-name">Full Name</label>
          <input id="inv-name" class="input" required placeholder="e.g., Samira Patel" />
        </div>
        <div class="field">
          <label for="inv-email">Email Address</label>
          <input id="inv-email" type="email" class="input" required placeholder="samira@yourfarm.com" />
        </div>
        <div class="field">
          <label for="inv-role">Role</label>
          <select id="inv-role" class="select">
            <option value="worker">Farm Worker — Field checks, alert acknowledgement &amp; daily notes</option>
            <option value="vet">Veterinarian — Clinical records, vaccinations, withdrawal &amp; breeding</option>
            <option value="owner">Owner — Full farm administration</option>
          </select>
        </div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Cancel</button>
      <button type="submit" form="invite-member-form" class="btn btn-primary">Send Invite</button>
    `,
    onMount(panel, close) {
      panel.querySelector("#invite-member-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        try {
          await apiRequest("/api/team", {
            method: "POST",
            body: {
              farmId: state.activeFarm.id,
              name: panel.querySelector("#inv-name").value.trim(),
              email: panel.querySelector("#inv-email").value.trim(),
              role: panel.querySelector("#inv-role").value,
            },
          });
          close();
          await loadBootstrap(state.activeFarm.id);
          showToast("Team member invited (simulated email invite logged).");
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    },
  });
}

export function renderReportsTeamView() {
  const farm = state.activeFarm;
  const isOwner = can("manage_team");
  const integrations = (farm && farm.integrations) || [];
  const fallback = getFallbackNotice();
  const activeLangCode = getLanguageCode();
  const userUnitsPref = getUserUnitsPref();
  const pwa = getPwaState();
  const farmUnitsLabel = farm && farm.units === "imperial" ? t("lang.unitsImperial") : t("lang.unitsMetric");
  const filteredAudits = state.auditLogs.filter((a) => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return true;
    return `${a.userName} ${a.action} ${a.targetLabel} ${a.details}`.toLowerCase().includes(q);
  });

  return `
    <div class="page-head">
      <div>
        <h1>${escapeHtml(t("reports.title"))}</h1>
        <p class="page-subtitle">${escapeHtml(t("reports.sub"))}</p>
      </div>
      <div class="pill-group" role="tablist">
        ${[
          ["reports", t("reports.tabReports")],
          ["integrations", t("reports.tabIntegrations")],
          ["team", t("reports.tabTeam")],
          ["audit", t("reports.tabAudit")],
        ]
          .map(
            ([id, label]) =>
              `<button type="button" role="tab" aria-selected="${activeSubTab === id}" class="pill-btn ${activeSubTab === id ? "active" : ""}" data-rt-tab="${id}">${escapeHtml(label)}</button>`
          )
          .join("")}
      </div>
    </div>

    ${
      activeSubTab === "reports"
        ? `
        <section class="card" style="margin-bottom:18px;display:grid;gap:14px;" aria-label="${escapeHtml(t("lang.settingsTitle"))}">
          <div class="card-header" style="margin-bottom:0;">
            <div>
              <h2>🌐 ${escapeHtml(t("lang.settingsTitle"))}</h2>
              <p class="page-subtitle">${escapeHtml(t("lang.settingsSub"))}</p>
            </div>
            <span class="badge badge-ok">${escapeHtml(roleLabel(state.user.role))}</span>
          </div>

          ${
            fallback
              ? `<div class="notice notice-info" role="status">
                  <div>${escapeHtml(fallback.text)}</div>
                </div>`
              : ""
          }

          <div class="form-row-2">
            <div class="field">
              <label for="settings-lang-select">${escapeHtml(t("lang.choose"))}</label>
              ${renderLanguageSelectHtml({ id: "settings-lang-select" })}
              <span class="field-hint">${escapeHtml(t("lang.dataSafeNote"))}</span>
            </div>
            <div class="field">
              <label for="settings-user-units">${escapeHtml(t("lang.userUnitsLabel"))}</label>
              <select id="settings-user-units" class="select">
                <option value="farm" ${userUnitsPref === "farm" ? "selected" : ""}>${escapeHtml(t("lang.unitsFarmDefault", { units: farmUnitsLabel }))}</option>
                <option value="metric" ${userUnitsPref === "metric" ? "selected" : ""}>${escapeHtml(t("lang.unitsMetric"))}</option>
                <option value="imperial" ${userUnitsPref === "imperial" ? "selected" : ""}>${escapeHtml(t("lang.unitsImperial"))}</option>
              </select>
              <span class="field-hint">${escapeHtml(t("lang.userUnitsHelp"))}</span>
            </div>
          </div>

          <div class="card-subtle" style="display:grid;gap:8px;">
            <strong style="font-size:0.86rem;">${escapeHtml(t("lang.availableTitle"))} (${AVAILABLE_LANGUAGES.length})</strong>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:8px;">
              ${AVAILABLE_LANGUAGES.map((l) => {
                const cov = getLanguageCoverage(l.code);
                const selected = l.code === activeLangCode;
                return `
                  <button type="button" class="demo-role-btn" data-quick-lang="${escapeHtml(l.code)}" style="${selected ? "border-color:var(--forest-800);background:var(--forest-50);" : ""}">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;width:100%;">
                      <strong>${escapeHtml(l.nativeName)}${l.nativeName !== l.name ? ` · ${escapeHtml(l.name)}` : ""}</strong>
                      <span class="badge ${cov.complete ? "badge-ok" : "badge-warning"}" style="padding:2px 7px;font-size:0.72rem;">
                        ${escapeHtml(cov.complete ? t("lang.completeBadge", { pct: cov.pct }) : t("lang.partialBadge", { pct: cov.pct, fallback: "English" }))}
                      </span>
                    </div>
                    <span>${escapeHtml(l.bcp47)} · ${escapeHtml(l.dir === "rtl" ? t("lang.rtlTag") : t("lang.ltrTag"))}</span>
                  </button>
                `;
              }).join("")}
            </div>
          </div>
        </section>

        <section class="card" style="margin-bottom:18px;display:grid;gap:12px;" aria-label="${escapeHtml(t("pwa.settingsTitle"))}">
          <div class="card-header" style="margin-bottom:0;">
            <div>
              <h2>📱 ${escapeHtml(t("pwa.settingsTitle"))}</h2>
              <p class="page-subtitle">${escapeHtml(t("pwa.settingsSub"))}</p>
            </div>
            <span class="badge ${pwa.isInstalled ? "badge-ok" : "badge-info"}">${escapeHtml(pwa.isInstalled ? t("pwa.installedBadge") : "Progressive Web App")}</span>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
            <span class="badge ${pwa.isSecureContext ? "badge-ok" : "badge-warning"}">${pwa.isSecureContext ? "HTTPS / Secure Context Ready" : "HTTPS Required to Publish"}</span>
            <span class="badge ${pwa.swStatus === "ready" || pwa.swStatus === "update_waiting" ? "badge-ok" : "badge-neutral"}">Service Worker: ${escapeHtml(pwa.swStatus)}</span>
            <span class="badge badge-neutral">Sign-out clears cached farm data</span>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;">
            <span style="font-size:0.84rem;color:var(--ink-secondary);">
              Installable directly from your browser on phones, tablets, and computers — not distributed as a native app-store app unless packaged separately.
            </span>
            <button type="button" class="btn ${pwa.canPromptInstall ? "btn-primary" : "btn-soft"} btn-sm" id="rt-install-pwa">
              ${pwa.isInstalled ? escapeHtml(t("pwa.installedBadge")) : `⬇ ${escapeHtml(t("pwa.installBtn"))}`}
            </button>
          </div>
        </section>

        <section class="grid-2" style="margin-bottom:18px;">
          ${REPORT_CARDS.map(
            (rc) => `
            <article class="card" style="display:grid;gap:12px;">
              <div>
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <h2>${escapeHtml(rc.title)}</h2>
                  <span class="badge badge-demo">${escapeHtml(t("demo.badge"))}</span>
                </div>
                <p class="page-subtitle" style="margin-top:4px;">${escapeHtml(rc.desc)}</p>
              </div>
              <div style="display:flex;flex-wrap:wrap;gap:8px;">
                <a class="btn btn-primary btn-sm ${isOffline() ? "disabled" : ""}" data-export-type="${rc.type}" data-export-fmt="pdf" href="/api/reports/export?farmId=${encodeURIComponent(farm.id)}&type=${rc.type}&format=pdf" download>${escapeHtml(t("reports.downloadPdf"))}</a>
                <a class="btn btn-secondary btn-sm ${isOffline() ? "disabled" : ""}" data-export-type="${rc.type}" data-export-fmt="csv" href="/api/reports/export?farmId=${encodeURIComponent(farm.id)}&type=${rc.type}&format=csv" download>${escapeHtml(t("reports.downloadCsv"))}</a>
              </div>
            </article>
          `
          ).join("")}
        </section>

        <section class="card">
          <div class="card-header">
            <div>
              <h2>${escapeHtml(t("reports.farmPrefsTitle"))}</h2>
              <p class="page-subtitle">${escapeHtml(t("reports.farmPrefsSub"))}</p>
            </div>
            ${!isOwner ? `<span class="badge badge-neutral">${escapeHtml(t("common.viewOnly"))}</span>` : ""}
          </div>
          <div class="form-row-2">
            <div class="field">
              <label for="rt-units">${escapeHtml(t("setup.unitsLabel"))}</label>
              <select id="rt-units" class="select" ${!isOwner || isOffline() ? "disabled" : ""}>
                <option value="metric" ${farm.units === "metric" ? "selected" : ""}>${escapeHtml(t("lang.unitsMetric"))}</option>
                <option value="imperial" ${farm.units === "imperial" ? "selected" : ""}>${escapeHtml(t("lang.unitsImperial"))}</option>
              </select>
            </div>
            <div class="field">
              <label for="rt-farm-loc">${escapeHtml(t("setup.locationLabel"))}</label>
              <input id="rt-farm-loc" class="input" value="${escapeHtml(farm.location)}" ${!isOwner || isOffline() ? "disabled" : ""} />
            </div>
          </div>
          ${
            isOwner
              ? `<div style="margin-top:12px;"><button type="button" class="btn btn-primary btn-sm" id="rt-save-settings" ${isOffline() ? "disabled" : ""}>${escapeHtml(t("reports.saveFarmPrefs"))}</button></div>`
              : ""
          }
        </section>
      `
        : activeSubTab === "integrations"
        ? `
        <div class="notice notice-demo" style="margin-bottom:16px;">
          <div><strong>External Integration Points:</strong> Below are the structured service connectors for milking parlors, livestock registries, feed systems, LoRaWAN collars, SMS/Voice, and weather feeds. Credentials belong strictly on the backend server environment.</div>
        </div>
        <div class="grid-2">
          ${integrations
            .map(
              (ig) => `
              <article class="card" style="display:grid;gap:10px;align-content:start;">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
                  <div>
                    <span class="badge badge-neutral" style="margin-bottom:5px;">${escapeHtml(ig.category)}</span>
                    <h3>${escapeHtml(ig.name)}</h3>
                    <div style="font-size:0.8rem;color:var(--ink-muted);margin-top:2px;">Protocol: ${escapeHtml(ig.protocol)}</div>
                  </div>
                  <span class="badge ${ig.status === "sandbox_configured" ? "badge-ok" : ig.status === "demo_mode" ? "badge-demo" : "badge-warning"}">
                    ${ig.status === "sandbox_configured" ? "Sandbox Ready" : ig.status === "demo_mode" ? "Demo Simulated" : "Setup Required"}
                  </span>
                </div>
                <p style="font-size:0.9rem;color:var(--ink-secondary);">${escapeHtml(ig.description)}</p>
                <details class="card-subtle" style="padding:10px 12px;">
                  <summary style="font-weight:700;cursor:pointer;font-size:0.86rem;">Setup Guidance</summary>
                  <ol style="margin:8px 0 0;padding-left:18px;display:grid;gap:4px;font-size:0.84rem;color:var(--ink-secondary);">
                    ${(ig.setupSteps || []).map((s) => `<li>${escapeHtml(s)}</li>`).join("")}
                  </ol>
                </details>
                ${
                  isOwner
                    ? `<div style="display:flex;gap:8px;flex-wrap:wrap;">
                        <button type="button" class="btn btn-soft btn-sm" data-ig-toggle="${escapeHtml(ig.id)}" ${isOffline() ? "disabled" : ""}>
                          ${ig.status === "sandbox_configured" ? "Return to Demo / Unconnected" : "Mark Sandbox Configured"}
                        </button>
                      </div>`
                    : ""
                }
              </article>
            `
            )
            .join("")}
        </div>
      `
        : activeSubTab === "team"
        ? `
        <section class="card" style="margin-bottom:18px;">
          <div class="card-header">
            <div>
              <h2>Farm Team (${state.team.length})</h2>
              <p class="page-subtitle">Manage Owner, Farm Worker, and Veterinarian access for ${escapeHtml(farm.name)}.</p>
            </div>
            ${
              isOwner
                ? `<button type="button" class="btn btn-primary btn-sm" id="rt-invite-btn" ${isOffline() ? "disabled" : ""}>+ Invite Member</button>`
                : `<span class="badge badge-neutral">View Only (${roleLabel(state.user.role)})</span>`
            }
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th>${isOwner ? "<th>Manage</th>" : ""}</tr>
              </thead>
              <tbody>
                ${state.team
                  .map(
                    (m) => `
                    <tr>
                      <td><strong>${escapeHtml(m.name)}</strong></td>
                      <td>${escapeHtml(m.email)}</td>
                      <td>
                        ${
                          isOwner
                            ? `<select class="select" style="min-height:38px;width:auto;" data-member-role="${escapeHtml(m.id)}" ${isOffline() ? "disabled" : ""}>
                                <option value="owner" ${m.role === "owner" ? "selected" : ""}>Owner</option>
                                <option value="worker" ${m.role === "worker" ? "selected" : ""}>Farm Worker</option>
                                <option value="vet" ${m.role === "vet" ? "selected" : ""}>Veterinarian</option>
                              </select>`
                            : `<span class="badge badge-info">${escapeHtml(roleLabel(m.role))}</span>`
                        }
                      </td>
                      <td><span class="badge ${m.status === "active" ? "badge-ok" : m.status === "invited" ? "badge-warning" : "badge-neutral"}">${escapeHtml(m.status)}</span></td>
                      ${
                        isOwner
                          ? `<td>
                              <button type="button" class="btn btn-secondary btn-sm" data-member-status="${escapeHtml(m.id)}" data-next-status="${m.status === "inactive" ? "active" : "inactive"}" ${isOffline() ? "disabled" : ""}>
                                ${m.status === "inactive" ? "Reactivate" : "Deactivate"}
                              </button>
                            </td>`
                          : ""
                      }
                    </tr>
                  `
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </section>

        <section class="card">
          <div class="card-header">
            <h2>Role Permissions Matrix</h2>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr><th>Capability</th><th>Owner</th><th>Farm Worker</th><th>Veterinarian</th></tr>
              </thead>
              <tbody>
                ${PERM_ROWS.map(
                  ([cap, own, wrk, vet]) => `
                  <tr>
                    <td>${escapeHtml(cap)}</td>
                    <td>${own ? `<span class="badge badge-ok">Allowed</span>` : `<span class="badge badge-neutral">—</span>`}</td>
                    <td>${wrk ? `<span class="badge badge-ok">Allowed</span>` : `<span class="badge badge-neutral">Restricted</span>`}</td>
                    <td>${vet ? `<span class="badge badge-ok">Allowed</span>` : `<span class="badge badge-neutral">Restricted</span>`}</td>
                  </tr>
                `
                ).join("")}
              </tbody>
            </table>
          </div>
        </section>
      `
        : `
        <section class="card">
          <div class="card-header">
            <div>
              <h2>Audit History (${filteredAudits.length})</h2>
              <p class="page-subtitle">Tamper-evident farm log of record updates, fence schedule changes, alerts, and report exports.</p>
            </div>
            <input id="rt-audit-search" type="search" class="input" style="max-width:260px;min-height:42px;" placeholder="Filter by person or action…" value="${escapeHtml(auditSearch)}" />
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr><th>Time</th><th>User</th><th>Role</th><th>Action</th><th>Target</th><th>Details</th></tr>
              </thead>
              <tbody>
                ${filteredAudits
                  .map(
                    (a) => `
                    <tr>
                      <td class="tabular" style="white-space:nowrap;">${formatDateTime(a.createdAt)}</td>
                      <td><strong>${escapeHtml(a.userName)}</strong></td>
                      <td><span class="badge badge-neutral">${escapeHtml(roleLabel(a.userRole))}</span></td>
                      <td><strong>${escapeHtml(a.action)}</strong></td>
                      <td>${escapeHtml(a.targetLabel)}</td>
                      <td style="color:var(--ink-secondary);">${escapeHtml(a.details || "—")}</td>
                    </tr>
                  `
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </section>
      `
    }
  `;
}

export function mountReportsTeamView(root) {
  bindLanguageSelectors(root, (meta) => {
    showToast(t("lang.changedToast", { name: meta.nativeName }));
  });

  root.querySelectorAll("[data-quick-lang]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const sel = root.querySelector("#settings-lang-select");
      if (sel) {
        sel.value = btn.dataset.quickLang;
        sel.dispatchEvent(new Event("change"));
      }
    })
  );

  root.querySelector("#settings-user-units")?.addEventListener("change", (e) => {
    setUserUnitsPref(e.target.value);
    showToast(t("lang.unitsSavedToast"));
  });

  root.querySelector("#rt-install-pwa")?.addEventListener("click", () => openInstallAppModal());

  root.querySelectorAll("[data-rt-tab]").forEach((btn) =>
    btn.addEventListener("click", () => {
      activeSubTab = btn.dataset.rtTab;
      notify();
    })
  );

  root.querySelectorAll("[data-export-type]").forEach((link) => {
    link.addEventListener("click", (e) => {
      if (getBackendMode() === "standalone") {
        e.preventDefault();
        triggerClientReportDownload(state, link.dataset.exportType, link.dataset.exportFmt);
        showToast(`Downloaded ${link.dataset.exportType} report (${link.dataset.exportFmt.toUpperCase()}).`);
      }
    });
  });

  root.querySelector("#rt-save-settings")?.addEventListener("click", async () => {
    try {
      await apiRequest(`/api/farms/${encodeURIComponent(state.activeFarm.id)}`, {
        method: "PATCH",
        body: {
          units: root.querySelector("#rt-units").value,
          location: root.querySelector("#rt-farm-loc").value.trim(),
        },
      });
      await loadBootstrap(state.activeFarm.id);
      showToast("Saved farm unit and location preferences.");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  root.querySelectorAll("[data-ig-toggle]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.igToggle;
      const updated = (state.activeFarm.integrations || []).map((ig) =>
        ig.id === id
          ? {
              ...ig,
              status: ig.status === "sandbox_configured" ? "demo_mode" : "sandbox_configured",
              lastSync: new Date().toISOString(),
            }
          : ig
      );
      try {
        await apiRequest(`/api/farms/${encodeURIComponent(state.activeFarm.id)}`, {
          method: "PATCH",
          body: { integrations: updated },
        });
        await loadBootstrap(state.activeFarm.id);
        showToast("Updated integration status.");
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  });

  root.querySelector("#rt-invite-btn")?.addEventListener("click", () => openInviteMemberModal());

  root.querySelectorAll("[data-member-role]").forEach((sel) => {
    sel.addEventListener("change", async () => {
      try {
        await apiRequest(`/api/team/${encodeURIComponent(sel.dataset.memberRole)}`, {
          method: "PATCH",
          body: { role: sel.value },
        });
        await loadBootstrap(state.activeFarm.id);
        showToast("Updated team member role.");
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  });

  root.querySelectorAll("[data-member-status]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        await apiRequest(`/api/team/${encodeURIComponent(btn.dataset.memberStatus)}`, {
          method: "PATCH",
          body: { status: btn.dataset.nextStatus },
        });
        await loadBootstrap(state.activeFarm.id);
        showToast("Updated team member status.");
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  });

  const auditInput = root.querySelector("#rt-audit-search");
  if (auditInput) {
    auditInput.addEventListener("input", () => {
      auditSearch = auditInput.value;
      notify();
      const el = document.querySelector("#rt-audit-search");
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  }
}
