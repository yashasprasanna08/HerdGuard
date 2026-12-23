/** HerdGuard main client entry point: registers offline Service Worker,
 * subscribes to central state store, and renders active views.
 */

import { state, subscribe, notify, bootApp } from "./state/store.js";
import { applyDocumentLocale, onLocaleChange, t } from "./i18n/index.js";
import { renderShell, bindShellEvents } from "./components/shell.js";
import { renderAuthView, mountAuthView } from "./views/authView.js";
import { renderSetupView, mountSetupView } from "./views/setupView.js";
import { renderOverviewView, mountOverviewView } from "./views/overviewView.js";
import { renderMapView, mountMapView, cleanupMapView } from "./views/mapView.js";
import { renderFencingView, mountFencingView, cleanupFencingView } from "./views/fencingView.js";
import { renderHealthView, mountHealthView } from "./views/healthView.js";
import { renderReproView, mountReproView } from "./views/reproView.js";
import { renderHerdView, mountHerdView } from "./views/herdView.js";
import { renderDevicesView, mountDevicesView } from "./views/devicesView.js";
import { renderDiagnosticsView, mountDiagnosticsView } from "./views/diagnosticsView.js";
import { renderReportsTeamView, mountReportsTeamView } from "./views/reportsTeamView.js";
import { escapeHtml } from "./utils/format.js";

const appRoot = document.getElementById("app");

function renderApp() {
  cleanupMapView();
  cleanupFencingView();

  applyDocumentLocale();
  const skipLink = document.querySelector(".skip-link");
  if (skipLink) skipLink.textContent = t("app.skipToMain");

  if (state.booting) {
    appRoot.innerHTML = `
      <div class="boot-screen" role="status">
        <div class="boot-card">
          <div class="boot-spinner" aria-hidden="true"></div>
          <h1>${escapeHtml(t("app.loading"))}</h1>
          <p style="margin-top:6px;color:var(--ink-secondary);">${escapeHtml(t("app.loadingSub"))}</p>
        </div>
      </div>
    `;
    return;
  }

  if (state.error && !state.user) {
    appRoot.innerHTML = `
      <div class="boot-screen">
        <div class="boot-card">
          <h2>${escapeHtml(t("app.connectionIssue"))}</h2>
          <p style="margin:10px 0 18px;color:var(--ink-secondary);">${escapeHtml(state.error)}</p>
          <button type="button" class="btn btn-primary btn-block" id="retry-boot">${escapeHtml(t("app.retryConnection"))}</button>
        </div>
      </div>
    `;
    appRoot.querySelector("#retry-boot")?.addEventListener("click", () => bootApp());
    return;
  }

  // 1. Unauthenticated -> Sign In / Create Account
  if (!state.user) {
    appRoot.innerHTML = renderAuthView();
    mountAuthView(appRoot);
    return;
  }

  // 2. Guided Farm Setup Wizard for new users or when creating a farm
  if (state.showSetupWizard || !state.activeFarm) {
    appRoot.innerHTML = renderSetupView();
    mountSetupView(appRoot);
    return;
  }

  // 3. Loading Farm State
  if (state.loadingFarm && state.cattle.length === 0) {
    appRoot.innerHTML = renderShell(`
      <div class="boot-screen" style="min-height:55vh;">
        <div class="boot-card">
          <div class="boot-spinner"></div>
          <h2>${escapeHtml(t("app.loadingFarm", { name: state.activeFarm.name }))}</h2>
        </div>
      </div>
    `);
    bindShellEvents(appRoot);
    return;
  }

  // 4. Main Authenticated Sections
  let viewHtml = "";
  switch (state.route) {
    case "map":
      viewHtml = renderMapView();
      break;
    case "fencing":
      viewHtml = renderFencingView();
      break;
    case "health":
      viewHtml = renderHealthView();
      break;
    case "repro":
      viewHtml = renderReproView();
      break;
    case "herd":
      viewHtml = renderHerdView();
      break;
    case "devices":
      viewHtml = renderDevicesView();
      break;
    case "diagnostics":
      viewHtml = renderDiagnosticsView();
      break;
    case "reports":
      viewHtml = renderReportsTeamView();
      break;
    case "overview":
    default:
      viewHtml = renderOverviewView();
      break;
  }

  appRoot.innerHTML = renderShell(viewHtml);
  bindShellEvents(appRoot);

  const mainEl = appRoot.querySelector("#main-content");
  switch (state.route) {
    case "map":
      mountMapView(mainEl);
      break;
    case "fencing":
      mountFencingView(mainEl);
      break;
    case "health":
      mountHealthView(mainEl);
      break;
    case "repro":
      mountReproView(mainEl);
      break;
    case "herd":
      mountHerdView(mainEl);
      break;
    case "devices":
      mountDevicesView(mainEl);
      break;
    case "diagnostics":
      mountDiagnosticsView(mainEl);
      break;
    case "reports":
      mountReportsTeamView(mainEl);
      break;
    case "overview":
    default:
      mountOverviewView(mainEl);
      break;
  }
}

subscribe(renderApp);
onLocaleChange(() => notify());

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

bootApp();
