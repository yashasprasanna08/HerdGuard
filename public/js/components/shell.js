/** Responsive app chrome: desktop sidebar, mobile bottom nav + drawer,
 * farm selector, connectivity/sync pill, notification center, user menu, and demo banner.
 */

import {
  state,
  isOffline,
  navigate,
  selectFarm,
  toggleSimulatedOffline,
  syncPendingChanges,
  logoutUser,
  locateAnimalOnMap,
  openAnimalProfile,
  updateAlert,
  notify,
} from "../state/store.js";
import { escapeHtml, formatRelativeTime, roleLabel, severityBadge } from "../utils/format.js";
import { bindLanguageSelectors, getEffectiveUnits, renderLanguageSelectHtml, t } from "../i18n/index.js";
import { applyServiceWorkerUpdate, getPwaState } from "../services/pwaService.js";
import { openInstallAppModal } from "./installModal.js";
import { openNavigateAnimalModal } from "./navigateAnimalModal.js";
import { showToast } from "./toast.js";
import { openModal } from "./modal.js";

export const NAV_ITEMS = [
  { id: "overview", labelKey: "nav.overview", icon: "⌂", mobilePrimary: true },
  { id: "map", labelKey: "nav.map", icon: "◎", mobilePrimary: true },
  { id: "fencing", labelKey: "nav.fencing", icon: "⬡", mobilePrimary: true },
  { id: "health", labelKey: "nav.health", icon: "♥", mobilePrimary: false },
  { id: "repro", labelKey: "nav.repro", icon: "✦", mobilePrimary: false },
  { id: "herd", labelKey: "nav.herd", icon: "▤", mobilePrimary: true },
  { id: "devices", labelKey: "nav.devices", icon: "◈", mobilePrimary: false },
  { id: "diagnostics", labelKey: "nav.diagnostics", icon: "⚡", mobilePrimary: false },
  { id: "reports", labelKey: "nav.reports", icon: "☰", mobilePrimary: false },
];

function badgeCountFor(routeId) {
  const activeAlerts = state.alerts.filter((a) => a.status === "active");
  if (routeId === "overview") return activeAlerts.length;
  if (routeId === "fencing") return activeAlerts.filter((a) => a.category === "fence" || a.category === "security").length;
  if (routeId === "health") return activeAlerts.filter((a) => a.category === "health").length;
  if (routeId === "repro") return activeAlerts.filter((a) => a.category === "reproduction").length;
  if (routeId === "devices") {
    return state.collars.filter((c) => !c.online || c.batteryPct <= 20 || c.connectionStatus === "needs_attention").length;
  }
  if (routeId === "diagnostics") {
    return (
      activeAlerts.filter((a) => a.category === "collar").length +
      state.pendingQueue.length +
      state.syncConflicts.length
    );
  }
  return 0;
}

function renderNavItemsHtml() {
  return NAV_ITEMS.map((item) => {
    const count = badgeCountFor(item.id);
    const active = state.route === item.id;
    const label = t(item.labelKey);
    return `
      <button type="button" class="nav-item ${active ? "active" : ""}" data-nav="${item.id}" aria-current="${active ? "page" : "false"}">
        <span class="nav-item-left">
          <span aria-hidden="true" style="width:20px;text-align:center;font-size:1.05rem;">${item.icon}</span>
          <span>${escapeHtml(label)}</span>
        </span>
        ${count > 0 ? `<span class="nav-count tabular" aria-label="${count}">${count}</span>` : ""}
      </button>
    `;
  }).join("");
}

function renderBrandSvg() {
  return `
    <svg width="28" height="28" viewBox="0 0 64 64" aria-hidden="true">
      <path d="M32 8L52 17V33C52 46 43 54 32 58C21 54 12 46 12 33V17L32 8Z" fill="#E8F0E8" fill-opacity="0.16" stroke="#F7F5EE" stroke-width="3.2"/>
      <circle cx="32" cy="31" r="7" fill="#E6B450"/>
      <path d="M21 23C18 19 17 16 19 14M43 23C46 19 47 16 45 14" stroke="#FFFDF9" stroke-width="3.5" stroke-linecap="round"/>
    </svg>
  `;
}

export function renderShell(innerHtml) {
  const activeAlerts = state.alerts.filter((a) => a.status === "active");
  const offline = isOffline();
  const pendingCount = state.pendingQueue.length;
  const conflictCount = state.syncConflicts.length;

  const pwa = getPwaState();
  let syncClass = "";
  let syncLabel = state.standaloneDemo
    ? t("sync.browserDemo", { time: formatRelativeTime(state.lastSyncAt) })
    : t("sync.online", { time: formatRelativeTime(state.lastSyncAt) });
  if (state.reconnecting || state.syncing) {
    syncClass = "offline";
    syncLabel = t("sync.reconnecting");
  } else if (conflictCount > 0) {
    syncClass = "conflict";
    syncLabel = t("sync.conflict", { count: conflictCount });
  } else if (offline) {
    syncClass = "offline";
    syncLabel = pendingCount > 0 ? t("sync.offlinePending", { count: pendingCount }) : t("sync.offlineCached");
  } else if (pendingCount > 0) {
    syncClass = "offline";
    syncLabel = t("sync.waiting", { count: pendingCount });
  }
  const effUnits = getEffectiveUnits(state.activeFarm);

  const farmOptions = state.farms
    .map(
      (f) =>
        `<option value="${escapeHtml(f.id)}" ${state.activeFarm && f.id === state.activeFarm.id ? "selected" : ""}>${escapeHtml(f.name)}</option>`
    )
    .join("");

  return `
    <div class="app-shell">
      <aside class="sidebar" aria-label="Main navigation">
        <div class="sidebar-brand">
          <div class="brand-mark">
            <div class="brand-mark-icon">${renderBrandSvg()}</div>
            <div>
              <div style="font-weight:800;font-size:1.1rem;letter-spacing:-0.01em;">${escapeHtml(t("app.name"))}</div>
              <div style="font-size:0.76rem;color:var(--ink-on-dark-muted);">${escapeHtml(t("app.sidebarTagline"))}</div>
            </div>
          </div>
        </div>
        <nav class="sidebar-nav">${renderNavItemsHtml()}</nav>
        <div class="sidebar-footer">
          <div style="font-weight:700;color:#fff;">${escapeHtml(state.user.name)}</div>
          <div>${escapeHtml(roleLabel(state.user.role))} · ${escapeHtml(effUnits === "imperial" ? t("lang.unitsImperial") : t("lang.unitsMetric"))}</div>
        </div>
      </aside>

      <div class="shell-main">
        <header class="topbar">
          <div class="topbar-left">
            <button type="button" class="icon-btn mobile-only-btn" data-action="open-mobile-drawer" aria-label="${escapeHtml(t("nav.more"))}">☰</button>
            <label for="hg-farm-selector" class="sr-only">Select active farm</label>
            <select id="hg-farm-selector" class="farm-select" aria-label="Active farm">
              ${farmOptions}
              <option value="__new__">${escapeHtml(t("nav.newFarm"))}</option>
            </select>
          </div>

          <div class="topbar-right">
            ${
              pwa.hasUpdate
                ? `<button type="button" class="btn btn-sm btn-primary" style="min-height:40px;" data-action="apply-sw-update">↻ ${escapeHtml(t("pwa.updateBtn"))}</button>`
                : ""
            }
            ${
              !pwa.isInstalled
                ? `<button type="button" class="btn btn-sm ${pwa.canPromptInstall ? "btn-primary" : "btn-soft"}" style="min-height:40px;" data-action="install-pwa" aria-label="${escapeHtml(t("pwa.installBtn"))}">⬇ ${escapeHtml(t("pwa.installBtn"))}</button>`
                : ""
            }
            ${renderLanguageSelectHtml({ id: "topbar-lang-select", compact: true })}

            <button type="button" class="sync-pill ${syncClass}" data-action="sync-status-click" title="${escapeHtml(syncLabel)}">
              <span class="status-dot" aria-hidden="true"></span>
              <span>${escapeHtml(syncLabel)}</span>
            </button>

            <button type="button" class="icon-btn" data-action="toggle-notif" aria-label="${escapeHtml(t("topbar.notifCenter"))} (${activeAlerts.length})">
              <span aria-hidden="true">🔔</span>
              <span class="sr-only">${escapeHtml(t("topbar.alerts"))}</span>
              ${activeAlerts.length > 0 ? `<span class="notif-badge tabular">${activeAlerts.length}</span>` : ""}
            </button>

            <div style="position:relative;">
              <button type="button" class="icon-btn" data-action="toggle-user-menu" aria-expanded="${state.userMenuOpen}" aria-haspopup="menu">
                <span>${escapeHtml(state.user.name.split(" ")[0])}</span>
                <span class="badge badge-neutral" style="padding:2px 7px;font-size:0.72rem;">${escapeHtml(roleLabel(state.user.role))}</span>
              </button>
              ${
                state.userMenuOpen
                  ? `
                  <div class="card user-dropdown-menu" role="menu">
                    <div style="padding-bottom:8px;border-bottom:1px solid var(--border-subtle);">
                      <div style="font-weight:750;">${escapeHtml(state.user.name)}</div>
                      <div style="font-size:0.82rem;color:var(--ink-muted);word-break:break-word;">${escapeHtml(state.user.email)}</div>
                      <div style="margin-top:6px;"><span class="badge badge-info">${escapeHtml(roleLabel(state.user.role))}</span></div>
                    </div>
                    <div class="field" style="gap:4px;">
                      <label for="menu-lang-select" style="font-size:0.78rem;color:var(--ink-muted);">🌐 ${escapeHtml(t("lang.label"))}</label>
                      ${renderLanguageSelectHtml({ id: "menu-lang-select" })}
                    </div>
                    <button type="button" class="btn btn-soft btn-sm btn-block" data-action="open-lang-settings" role="menuitem">${escapeHtml(t("topbar.languageSettings"))}</button>
                    ${
                      !pwa.isInstalled
                        ? `<button type="button" class="btn btn-secondary btn-sm btn-block" data-action="install-pwa" role="menuitem">⬇ ${escapeHtml(t("pwa.installBtn"))}</button>`
                        : `<div style="text-align:center;"><span class="badge badge-ok">${escapeHtml(t("pwa.installedBadge"))}</span></div>`
                    }
                    <button type="button" class="btn btn-secondary btn-sm btn-block" data-action="open-setup-wizard" role="menuitem">${escapeHtml(t("topbar.setupAnotherFarm"))}</button>
                    <button type="button" class="btn btn-secondary btn-sm btn-block" data-action="toggle-offline-sim" role="menuitem">
                      ${escapeHtml(state.simulatedOffline ? t("topbar.goOnline") : t("topbar.simOffline"))}
                    </button>
                    <button type="button" class="btn btn-danger-outline btn-sm btn-block" data-action="sign-out" role="menuitem">${escapeHtml(t("topbar.signOut"))}</button>
                  </div>
                `
                  : ""
              }
            </div>
          </div>
        </header>

        ${
          offline || state.reconnecting || state.syncing
            ? `<div class="hg-map-inline-banner ${offline ? "is-warn" : "is-info"}" role="status" aria-live="polite" style="padding:10px 18px;">
                <span><strong>${escapeHtml(offline ? t("status.offline") : t("sync.reconnecting"))}</strong> — ${escapeHtml(offline ? t("pwa.offlineBanner") : t("pwa.reconnectingBanner"))}</span>
                ${
                  offline && state.simulatedOffline
                    ? `<button type="button" class="btn btn-sm btn-secondary" style="min-height:34px;" data-action="toggle-offline-sim">${escapeHtml(t("topbar.goOnline"))}</button>`
                    : ""
                }
              </div>`
            : ""
        }

        <div class="demo-strip" role="note">
          <div>
            <strong>${escapeHtml(state.standaloneDemo ? t("demo.staticStripTitle") : t("demo.stripTitle"))}</strong> ${escapeHtml(t("demo.stripText"))}${state.standaloneDemo ? escapeHtml(t("demo.staticExtra")) : ""}
          </div>
          <div style="display:flex;gap:8px;align-items:center;">
            <button type="button" class="btn btn-sm btn-secondary" style="min-height:34px;padding:4px 10px;font-size:0.8rem;" data-action="about-demo">${escapeHtml(t("demo.integrationStatus"))}</button>
          </div>
        </div>

        <main id="main-content" class="main-content ${state.route === "map" ? "map-flush" : ""}">
          ${innerHtml}
        </main>
      </div>
    </div>

    <nav class="mobile-bottom-nav" aria-label="Mobile quick navigation">
      ${NAV_ITEMS.filter((n) => n.mobilePrimary)
        .map((n) => {
          const cnt = badgeCountFor(n.id);
          const lbl = t(n.labelKey);
          return `
            <button type="button" class="mobile-tab ${state.route === n.id ? "active" : ""}" data-nav="${n.id}">
              <span aria-hidden="true" style="font-size:1.15rem;">${n.icon}</span>
              <span style="max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 2px;">${escapeHtml(lbl)}</span>
              ${cnt > 0 ? `<span class="notif-badge" style="top:2px;inset-inline-end:8px;">${cnt}</span>` : ""}
            </button>
          `;
        })
        .join("")}
      <button type="button" class="mobile-tab ${!["overview", "map", "fencing", "herd"].includes(state.route) ? "active" : ""}" data-action="open-mobile-drawer">
        <span aria-hidden="true" style="font-size:1.15rem;">⋯</span>
        <span>${escapeHtml(t("nav.more"))}</span>
      </button>
    </nav>

    ${
      state.mobileDrawerOpen
        ? `
        <div class="slideover-backdrop left" data-action="close-overlays">
          <div class="slideover-panel dark" role="dialog" aria-label="All sections">
            <div class="slideover-head" style="border-color:rgba(255,255,255,0.12);">
              <div class="brand-mark">
                <div class="brand-mark-icon">${renderBrandSvg()}</div>
                <strong style="font-size:1.05rem;">${escapeHtml(t("app.name"))}</strong>
              </div>
              <button type="button" class="icon-btn" style="background:rgba(255,255,255,0.1);color:#fff;border-color:rgba(255,255,255,0.2);" data-action="close-overlays" aria-label="${escapeHtml(t("common.close"))}">✕</button>
            </div>
            <div class="slideover-body">${renderNavItemsHtml()}</div>
          </div>
        </div>
      `
        : ""
    }

    ${
      state.notifPanelOpen
        ? `
        <div class="slideover-backdrop" data-action="close-overlays">
          <div class="slideover-panel" role="dialog" aria-label="${escapeHtml(t("topbar.notifCenter"))}">
            <div class="slideover-head">
              <div>
                <h2>${escapeHtml(t("topbar.notifCenter"))}</h2>
                <p style="font-size:0.84rem;color:var(--ink-muted);">${escapeHtml(t("topbar.activeAlertsCount", { count: activeAlerts.length }))}</p>
              </div>
              <button type="button" class="icon-btn" data-action="close-overlays" aria-label="${escapeHtml(t("common.close"))}">✕</button>
            </div>
            <div class="slideover-body">
              ${
                state.alerts.length === 0
                  ? `<div class="empty-state"><h3>${escapeHtml(t("topbar.allClear"))}</h3><p>${escapeHtml(t("topbar.noAlerts"))}</p></div>`
                  : `<div class="alert-list">
                      ${state.alerts
                        .slice(0, 14)
                        .map(
                          (a) => `
                          <div class="alert-card sev-${escapeHtml(a.severity)} ${a.status !== "active" ? "is-acked" : ""}">
                            <div class="alert-top">
                              ${severityBadge(a.severity)}
                              <span class="badge badge-demo">${escapeHtml(t("demo.badge"))}</span>
                              <span style="font-size:0.78rem;color:var(--ink-muted);">${formatRelativeTime(a.createdAt)}</span>
                            </div>
                            <div style="font-weight:700;font-size:0.93rem;">${escapeHtml(a.title)}</div>
                            <div style="font-size:0.84rem;color:var(--ink-secondary);">
                              <strong>${escapeHtml(a.earTag || "")} ${escapeHtml(a.animalName || "")}</strong> · ${escapeHtml(a.locationText)}
                            </div>
                            <div class="alert-actions">
                              ${a.cattleId ? `<button type="button" class="btn btn-primary btn-sm" data-notif-navigate="${escapeHtml(a.id)}">${escapeHtml(t("common.navigateToAnimal"))}</button>` : ""}
                              ${a.cattleId ? `<button type="button" class="btn btn-soft btn-sm" data-notif-locate="${escapeHtml(a.cattleId)}">${escapeHtml(t("common.locate"))}</button>` : ""}
                              ${a.cattleId ? `<button type="button" class="btn btn-secondary btn-sm" data-notif-profile="${escapeHtml(a.cattleId)}">${escapeHtml(t("common.profile"))}</button>` : ""}
                              ${
                                a.status === "active"
                                  ? `<button type="button" class="btn btn-secondary btn-sm" data-notif-ack="${escapeHtml(a.id)}">${escapeHtml(t("common.acknowledge"))}</button>`
                                  : `<span class="badge badge-ok">${escapeHtml(t("common.acknowledged"))}</span>`
                              }
                            </div>
                          </div>
                        `
                        )
                        .join("")}
                    </div>`
              }
            </div>
          </div>
        </div>
      `
        : ""
    }
  `;
}

export function bindShellEvents(root) {
  bindLanguageSelectors(root, (meta) => {
    state.userMenuOpen = false;
    showToast(t("lang.changedToast", { name: meta.nativeName }));
  });

  root.querySelectorAll("[data-nav]").forEach((btn) => {
    btn.addEventListener("click", () => navigate(btn.dataset.nav));
  });

  const farmSel = root.querySelector("#hg-farm-selector");
  if (farmSel) {
    farmSel.addEventListener("change", () => {
      if (farmSel.value === "__new__") {
        state.showSetupWizard = true;
        notify();
        return;
      }
      selectFarm(farmSel.value);
    });
  }

  root.querySelectorAll("[data-action='open-mobile-drawer']").forEach((b) =>
    b.addEventListener("click", () => {
      state.mobileDrawerOpen = true;
      notify();
    })
  );

  root.querySelectorAll("[data-action='toggle-notif']").forEach((b) =>
    b.addEventListener("click", () => {
      state.notifPanelOpen = !state.notifPanelOpen;
      state.userMenuOpen = false;
      notify();
    })
  );

  root.querySelectorAll("[data-action='toggle-user-menu']").forEach((b) =>
    b.addEventListener("click", () => {
      state.userMenuOpen = !state.userMenuOpen;
      state.notifPanelOpen = false;
      notify();
    })
  );

  root.querySelectorAll("[data-action='close-overlays']").forEach((el) =>
    el.addEventListener("click", (e) => {
      if (e.target === el || el.tagName === "BUTTON") {
        state.mobileDrawerOpen = false;
        state.notifPanelOpen = false;
        notify();
      }
    })
  );

  root.querySelectorAll("[data-action='sync-status-click']").forEach((b) =>
    b.addEventListener("click", () => {
      if (!isOffline() && state.pendingQueue.length > 0 && state.syncConflicts.length === 0) {
        syncPendingChanges();
      } else {
        navigate("diagnostics");
      }
    })
  );

  root.querySelectorAll("[data-action='install-pwa']").forEach((b) =>
    b.addEventListener("click", () => {
      state.userMenuOpen = false;
      openInstallAppModal();
    })
  );

  root.querySelectorAll("[data-action='apply-sw-update']").forEach((b) =>
    b.addEventListener("click", () => applyServiceWorkerUpdate())
  );

  root.querySelectorAll("[data-action='open-lang-settings']").forEach((b) =>
    b.addEventListener("click", () => {
      state.userMenuOpen = false;
      navigate("reports");
    })
  );

  root.querySelectorAll("[data-action='open-setup-wizard']").forEach((b) =>
    b.addEventListener("click", () => {
      state.userMenuOpen = false;
      state.showSetupWizard = true;
      notify();
    })
  );

  root.querySelectorAll("[data-action='toggle-offline-sim']").forEach((b) =>
    b.addEventListener("click", () => {
      state.userMenuOpen = false;
      toggleSimulatedOffline();
    })
  );

  root.querySelectorAll("[data-action='sign-out']").forEach((b) =>
    b.addEventListener("click", () => logoutUser())
  );

  root.querySelectorAll("[data-action='about-demo']").forEach((b) =>
    b.addEventListener("click", () => {
      openModal({
        title: "Simulated Demo Mode & Hardware Integration Points",
        subtitle: "Honest separation between working application logic and external hardware/services.",
        bodyHtml: `
          <div style="display:grid;gap:12px;">
            <div class="notice notice-demo">
              <div><strong>Currently Simulated:</strong> Live GPS collar telemetry, LoRaWAN/NB-IoT signal strength, collar battery &amp; solar draw, weather THI heat-stress index, SMS/Voice escalation delivery, and AR camera/compass fallback sensors.</div>
            </div>
            <div class="card-subtle">
              <h3 style="margin-bottom:6px;">Working Real Application Features</h3>
              <ul style="margin:0;padding-left:18px;display:grid;gap:4px;font-size:0.92rem;">
                <li>Server-side PBKDF2 authentication, HttpOnly sessions, and Owner / Farm Worker / Veterinarian RBAC.</li>
                <li>SQLite persistence for farms, cattle profiles, health/breeding records, withdrawal tracking, virtual fence polygons, follow-ups, team members, and audit logs.</li>
                <li>Offline caching (IndexedDB + localStorage + Service Worker), pending sync queue, and conflict review.</li>
                <li>Real downloadable CSV and multi-page PDF reports.</li>
              </ul>
            </div>
            <p style="font-size:0.9rem;color:var(--ink-secondary);">To connect live collars, SMS/Voice providers, milking parlors, or livestock registries, review the setup steps under <strong>Reports &amp; Team → Integrations</strong>.</p>
          </div>
        `,
        footerHtml: `<button type="button" class="btn btn-primary" data-modal-close>Got it</button>`,
      });
    })
  );

  root.querySelectorAll("[data-notif-navigate]").forEach((b) =>
    b.addEventListener("click", () => {
      const a = state.alerts.find((x) => x.id === b.dataset.notifNavigate);
      const cow = a && a.cattleId ? state.cattle.find((c) => c.id === a.cattleId) : null;
      openNavigateAnimalModal(cow, a || null);
    })
  );
  root.querySelectorAll("[data-notif-locate]").forEach((b) =>
    b.addEventListener("click", () => locateAnimalOnMap(b.dataset.notifLocate))
  );
  root.querySelectorAll("[data-notif-profile]").forEach((b) =>
    b.addEventListener("click", () => openAnimalProfile(b.dataset.notifProfile))
  );
  root.querySelectorAll("[data-notif-ack]").forEach((b) =>
    b.addEventListener("click", () => updateAlert(b.dataset.notifAck, { status: "acknowledged" }))
  );
}
