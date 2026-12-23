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
import { openModal } from "./modal.js";

export const NAV_ITEMS = [
  { id: "overview", label: "Overview", icon: "⌂", mobilePrimary: true },
  { id: "map", label: "Live Map", icon: "◎", mobilePrimary: true },
  { id: "fencing", label: "Virtual Fencing", icon: "⬡", mobilePrimary: true },
  { id: "health", label: "Health & Behavior", icon: "♥", mobilePrimary: false },
  { id: "repro", label: "Reproduction", icon: "✦", mobilePrimary: false },
  { id: "herd", label: "Herd & Records", icon: "▤", mobilePrimary: true },
  { id: "devices", label: "Devices", icon: "◈", mobilePrimary: false },
  { id: "diagnostics", label: "Offline & Collars", icon: "⚡", mobilePrimary: false },
  { id: "reports", label: "Reports & Team", icon: "☰", mobilePrimary: false },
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
    return `
      <button type="button" class="nav-item ${active ? "active" : ""}" data-nav="${item.id}" aria-current="${active ? "page" : "false"}">
        <span class="nav-item-left">
          <span aria-hidden="true" style="width:20px;text-align:center;font-size:1.05rem;">${item.icon}</span>
          <span>${escapeHtml(item.label)}</span>
        </span>
        ${count > 0 ? `<span class="nav-count tabular" aria-label="${count} items">${count}</span>` : ""}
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

  let syncClass = "";
  let syncLabel = state.standaloneDemo
    ? `Browser Demo · Saved ${formatRelativeTime(state.lastSyncAt)}`
    : `Online · Synced ${formatRelativeTime(state.lastSyncAt)}`;
  if (conflictCount > 0) {
    syncClass = "conflict";
    syncLabel = `${conflictCount} Sync Conflict${conflictCount > 1 ? "s" : ""}`;
  } else if (offline) {
    syncClass = "offline";
    syncLabel = pendingCount > 0 ? `Offline · ${pendingCount} pending` : "Offline · Cached";
  } else if (pendingCount > 0) {
    syncClass = "offline";
    syncLabel = `${pendingCount} waiting to sync`;
  }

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
              <div style="font-weight:800;font-size:1.15rem;letter-spacing:-0.01em;">HerdGuard</div>
              <div style="font-size:0.76rem;color:var(--ink-on-dark-muted);">Cattle Protection &amp; Care</div>
            </div>
          </div>
        </div>
        <nav class="sidebar-nav">${renderNavItemsHtml()}</nav>
        <div class="sidebar-footer">
          <div style="font-weight:700;color:#fff;">${escapeHtml(state.user.name)}</div>
          <div>${escapeHtml(roleLabel(state.user.role))} · ${state.activeFarm ? escapeHtml(state.activeFarm.units === "imperial" ? "Imperial (mi/lb)" : "Metric (km/kg)") : ""}</div>
        </div>
      </aside>

      <div class="shell-main">
        <header class="topbar">
          <div class="topbar-left">
            <button type="button" class="icon-btn mobile-only-btn" data-action="open-mobile-drawer" aria-label="Open navigation menu">☰</button>
            <label for="hg-farm-selector" class="sr-only">Select active farm</label>
            <select id="hg-farm-selector" class="farm-select" aria-label="Active farm">
              ${farmOptions}
              <option value="__new__">+ Set up new farm…</option>
            </select>
          </div>

          <div class="topbar-right">
            <button type="button" class="sync-pill ${syncClass}" data-action="sync-status-click" title="View sync status or toggle offline mode">
              <span class="status-dot" aria-hidden="true"></span>
              <span>${escapeHtml(syncLabel)}</span>
            </button>

            <button type="button" class="icon-btn" data-action="toggle-notif" aria-label="Notification center (${activeAlerts.length} active alerts)">
              <span aria-hidden="true">🔔</span>
              <span class="sr-only">Alerts</span>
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
                  <div class="card" role="menu" style="position:absolute;right:0;top:50px;width:250px;z-index:80;padding:12px;display:grid;gap:8px;box-shadow:var(--shadow-lg);">
                    <div style="padding-bottom:8px;border-bottom:1px solid var(--border-subtle);">
                      <div style="font-weight:750;">${escapeHtml(state.user.name)}</div>
                      <div style="font-size:0.82rem;color:var(--ink-muted);word-break:break-word;">${escapeHtml(state.user.email)}</div>
                      <div style="margin-top:6px;"><span class="badge badge-info">${escapeHtml(roleLabel(state.user.role))}</span></div>
                    </div>
                    <button type="button" class="btn btn-secondary btn-sm btn-block" data-action="open-setup-wizard" role="menuitem">+ Set up another farm</button>
                    <button type="button" class="btn btn-secondary btn-sm btn-block" data-action="toggle-offline-sim" role="menuitem">
                      ${state.simulatedOffline ? "Go Back Online" : "Simulate Offline Mode"}
                    </button>
                    <button type="button" class="btn btn-danger-outline btn-sm btn-block" data-action="sign-out" role="menuitem">Sign Out</button>
                  </div>
                `
                  : ""
              }
            </div>
          </div>
        </header>

        <div class="demo-strip" role="note">
          <div>
            <strong>${state.standaloneDemo ? "Static Browser Demo Mode:" : "Simulated Demo Telemetry:"}</strong> GPS positions, collar signals, weather THI, and alerts are realistic demo data — not live collar hardware.${state.standaloneDemo ? " Changes are stored locally in this browser because no backend server is attached to this deployment." : ""}
          </div>
          <div style="display:flex;gap:8px;align-items:center;">
            <button type="button" class="btn btn-sm btn-secondary" style="min-height:34px;padding:4px 10px;font-size:0.8rem;" data-action="about-demo">Integration Status</button>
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
          return `
            <button type="button" class="mobile-tab ${state.route === n.id ? "active" : ""}" data-nav="${n.id}">
              <span aria-hidden="true" style="font-size:1.15rem;">${n.icon}</span>
              <span>${escapeHtml(n.label.split(" ")[0])}</span>
              ${cnt > 0 ? `<span class="notif-badge" style="top:2px;right:8px;">${cnt}</span>` : ""}
            </button>
          `;
        })
        .join("")}
      <button type="button" class="mobile-tab ${!["overview", "map", "fencing", "herd"].includes(state.route) ? "active" : ""}" data-action="open-mobile-drawer">
        <span aria-hidden="true" style="font-size:1.15rem;">⋯</span>
        <span>More</span>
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
                <strong style="font-size:1.1rem;">HerdGuard</strong>
              </div>
              <button type="button" class="icon-btn" style="background:rgba(255,255,255,0.1);color:#fff;border-color:rgba(255,255,255,0.2);" data-action="close-overlays" aria-label="Close navigation menu">✕</button>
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
          <div class="slideover-panel" role="dialog" aria-label="Notification center">
            <div class="slideover-head">
              <div>
                <h2>Notification Center</h2>
                <p style="font-size:0.84rem;color:var(--ink-muted);">${activeAlerts.length} active simulated alert(s)</p>
              </div>
              <button type="button" class="icon-btn" data-action="close-overlays" aria-label="Close notification center">✕</button>
            </div>
            <div class="slideover-body">
              ${
                state.alerts.length === 0
                  ? `<div class="empty-state"><h3>All clear</h3><p>No alerts for this farm.</p></div>`
                  : `<div class="alert-list">
                      ${state.alerts
                        .slice(0, 14)
                        .map(
                          (a) => `
                          <div class="alert-card sev-${escapeHtml(a.severity)} ${a.status !== "active" ? "is-acked" : ""}">
                            <div class="alert-top">
                              ${severityBadge(a.severity)}
                              <span class="badge badge-demo">Simulated</span>
                              <span style="font-size:0.78rem;color:var(--ink-muted);">${formatRelativeTime(a.createdAt)}</span>
                            </div>
                            <div style="font-weight:700;font-size:0.93rem;">${escapeHtml(a.title)}</div>
                            <div style="font-size:0.84rem;color:var(--ink-secondary);">
                              <strong>${escapeHtml(a.earTag || "")} ${escapeHtml(a.animalName || "")}</strong> · ${escapeHtml(a.locationText)}
                            </div>
                            <div class="alert-actions">
                              ${a.cattleId ? `<button type="button" class="btn btn-soft btn-sm" data-notif-locate="${escapeHtml(a.cattleId)}">Locate</button>` : ""}
                              ${a.cattleId ? `<button type="button" class="btn btn-secondary btn-sm" data-notif-profile="${escapeHtml(a.cattleId)}">Profile</button>` : ""}
                              ${
                                a.status === "active"
                                  ? `<button type="button" class="btn btn-primary btn-sm" data-notif-ack="${escapeHtml(a.id)}">Acknowledge</button>`
                                  : `<span class="badge badge-ok">${escapeHtml(a.status)}</span>`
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
