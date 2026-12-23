/** Dedicated "Devices" section for connecting and managing GPS collars & cattle sensors.
 *
 * Includes:
 * - Searchable, filterable device list across all 7 states (available, connecting, connected,
 *   offline, low_battery, needs_attention, unassigned)
 * - Guided "Connect Device" multi-step flow (Bluetooth, QR Code, Device ID, Compatible Providers)
 *   with honest demo labeling (never claims live hardware unless verified)
 * - Authorized Assign / Move / Unassign workflow with mandatory confirmation & assignment log
 * - Dedicated Device Detail page (connection history, diagnostics, reporting interval,
 *   sensor data status, firmware status, assignment log, and contextual troubleshooting)
 */

import {
  state,
  can,
  isOffline,
  loadBootstrap,
  locateAnimalOnMap,
  openAnimalProfile,
  navigate,
  notify,
} from "../state/store.js";
import { apiRequest } from "../services/apiClient.js";
import {
  CONNECTION_METHODS,
  DEVICE_TYPES,
  REPORTING_INTERVALS,
  TROUBLESHOOTING_GUIDES,
  attemptLiveBluetoothDiscovery,
  detectHardwareBrowserSupport,
} from "../services/deviceProviderService.js";
import {
  DEVICE_STATE_META,
  getDataFreshnessInfo,
  getEffectiveDeviceState,
  renderDeviceStateBadge,
} from "../components/deviceBadge.js";
import { confirmDialog, openModal } from "../components/modal.js";
import { t } from "../i18n/index.js";
import { showToast } from "../components/toast.js";
import { escapeHtml, formatDateTime, formatRelativeTime, roleLabel } from "../utils/format.js";

let deviceSearch = "";
let deviceStateFilter = "ALL";
let deviceTypeFilter = "ALL";
let activeConnectingIds = new Set();

function openConnectDeviceModal(prefillDevice = null) {
  const caps = detectHardwareBrowserSupport();
  let step = 1;
  let chosenMethod = prefillDevice ? prefillDevice.connectionMethod || "bluetooth" : "bluetooth";
  let draft = {
    deviceId: prefillDevice ? prefillDevice.id : "",
    deviceType: prefillDevice ? prefillDevice.deviceType || "GPS Collar" : "GPS Collar",
    reportingIntervalMin: prefillDevice ? prefillDevice.reportingIntervalMin || 15 : 15,
    cattleId: "",
    notes: "",
  };
  let scanMessage = "";

  const renderWizard = (panel, close) => {
    const methodMeta = CONNECTION_METHODS.find((m) => m.id === chosenMethod) || CONNECTION_METHODS[0];
    const bodyEl = panel.querySelector(".modal-body");
    const footEl = panel.querySelector(".modal-footer");

    if (step === 1) {
      bodyEl.innerHTML = `
        <div style="display:grid;gap:14px;">
          <div class="notice notice-demo">
            <div>
              <strong>Honest Demo Connection Flow:</strong> No live collar hardware or server provider webhook is verified on this deployment. Completing this flow registers a <strong>clearly labeled demo simulated device</strong> — HerdGuard will never claim simulated telemetry is live hardware.
            </div>
          </div>

          <div class="field">
            <label>1. Choose Connection Method</label>
            <div style="display:grid;gap:8px;margin-top:4px;">
              ${CONNECTION_METHODS.map(
                (m) => `
                <label class="card-subtle" style="cursor:pointer;border:2px solid ${chosenMethod === m.id ? "var(--forest-800)" : "var(--border-subtle)"};display:grid;gap:4px;padding:11px 13px;">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                    <span style="display:flex;align-items:center;gap:8px;">
                      <input type="radio" name="cd-method" value="${m.id}" ${chosenMethod === m.id ? "checked" : ""} />
                      <strong>${escapeHtml(m.label)}</strong>
                    </span>
                    <span class="badge ${m.requiresServerSecret ? "badge-warning" : "badge-info"}">${escapeHtml(m.badge)}</span>
                  </div>
                  <div style="font-size:0.84rem;color:var(--ink-secondary);padding-left:22px;">${escapeHtml(m.description)}</div>
                  <div style="font-size:0.77rem;color:var(--ink-muted);padding-left:22px;">${escapeHtml(m.protocolNote)}</div>
                </label>
              `
              ).join("")}
            </div>
          </div>
        </div>
      `;
      footEl.innerHTML = `
        <button type="button" class="btn btn-secondary" data-modal-close>Cancel</button>
        <button type="button" class="btn btn-primary" id="cd-next-1">Continue with ${escapeHtml(methodMeta.shortLabel)} →</button>
      `;
      bodyEl.querySelectorAll("input[name='cd-method']").forEach((r) => {
        r.addEventListener("change", () => {
          chosenMethod = r.value;
          renderWizard(panel, close);
        });
      });
      footEl.querySelector("[data-modal-close]").addEventListener("click", close);
      footEl.querySelector("#cd-next-1").addEventListener("click", () => {
        step = 2;
        scanMessage = "";
        renderWizard(panel, close);
      });
      return;
    }

    if (step === 2) {
      const animalOpts = [
        `<option value="">Leave Unassigned (spare inventory)</option>`,
        ...state.cattle.map(
          (c) => `<option value="${escapeHtml(c.id)}" ${draft.cattleId === c.id ? "selected" : ""}>${escapeHtml(c.earTag)} ${escapeHtml(c.name)} (${escapeHtml(c.groupName)} · current: ${escapeHtml(c.collarId)})</option>`
        ),
      ].join("");

      bodyEl.innerHTML = `
        <form id="cd-step2-form" class="form-grid">
          <div class="notice ${methodMeta.requiresServerSecret ? "notice-warning" : "notice-info"}">
            <div>
              <strong>${escapeHtml(methodMeta.label)}</strong><br/>
              <span style="font-size:0.84rem;">${escapeHtml(methodMeta.protocolNote)}</span>
            </div>
          </div>

          ${
            chosenMethod === "bluetooth"
              ? `<div class="card-subtle" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;">
                  <div>
                    <strong>Bluetooth Discovery</strong>
                    <div style="font-size:0.82rem;color:var(--ink-muted);">${caps.hasBluetooth ? "Browser supports Web Bluetooth — scan nearby or pick a demo collar." : "Web Bluetooth unavailable on this browser — use Demo Scan or enter ID below."}</div>
                  </div>
                  <div style="display:flex;gap:8px;flex-wrap:wrap;">
                    ${caps.hasBluetooth ? `<button type="button" class="btn btn-secondary btn-sm" id="cd-ble-live">Scan Real Bluetooth</button>` : ""}
                    <button type="button" class="btn btn-soft btn-sm" id="cd-ble-demo">Demo Scan (Find CLR-4821)</button>
                  </div>
                </div>`
              : chosenMethod === "qr_code"
              ? `<div class="card-subtle" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;">
                  <div>
                    <strong>QR Collar Label</strong>
                    <div style="font-size:0.82rem;color:var(--ink-muted);">${caps.hasCamera && caps.hasBarcodeDetector ? "Camera QR scanner supported — or simulate a sample collar label." : "Camera QR detector unavailable — enter the collar tag QR payload or load a sample."}</div>
                  </div>
                  <button type="button" class="btn btn-soft btn-sm" id="cd-qr-sample">Load Demo QR (CLR-4915)</button>
                </div>`
              : methodMeta.requiresServerSecret
              ? `<div class="notice notice-demo">
                  <div>
                    <strong>Server Credentials Required for Live Provider:</strong> Real ${escapeHtml(methodMeta.shortLabel)} API keys belong in server environment variables (never in browser code). Continuing below creates a <strong>Demo Simulated</strong> connection so you can test workflows.
                  </div>
                </div>`
              : ""
          }

          ${scanMessage ? `<div class="notice notice-ok"><div>${escapeHtml(scanMessage)}</div></div>` : ""}

          <div class="form-row-2">
            <div class="field">
              <label for="cd-id">Collar / Device ID or DevEUI</label>
              <input id="cd-id" class="input" required value="${escapeHtml(draft.deviceId)}" placeholder="e.g., ${escapeHtml(methodMeta.sampleIds[0])}" />
              <span class="field-hint">Quick sample: ${methodMeta.sampleIds.map((s) => `<button type="button" class="btn btn-sm" style="min-height:26px;padding:1px 6px;font-size:0.76rem;background:var(--bg-surface-subtle);" data-cd-sample="${s}">${s}</button>`).join(" ")}</span>
            </div>
            <div class="field">
              <label for="cd-type">Compatible Sensor Type</label>
              <select id="cd-type" class="select">
                ${DEVICE_TYPES.map((t) => `<option value="${escapeHtml(t.value)}" ${draft.deviceType === t.value ? "selected" : ""}>${escapeHtml(t.label)}</option>`).join("")}
              </select>
            </div>
          </div>

          <div class="form-row-2">
            <div class="field">
              <label for="cd-interval">Location Reporting Interval</label>
              <select id="cd-interval" class="select">
                ${REPORTING_INTERVALS.map((iv) => `<option value="${iv.minutes}" ${Number(draft.reportingIntervalMin) === iv.minutes ? "selected" : ""}>Every ${iv.minutes} min</option>`).join("")}
              </select>
            </div>
            <div class="field">
              <label for="cd-animal">Assign to Animal (Optional)</label>
              <select id="cd-animal" class="select">${animalOpts}</select>
            </div>
          </div>

          <div class="field">
            <label for="cd-notes">Pairing / Fitting Note (Optional)</label>
            <input id="cd-notes" class="input" value="${escapeHtml(draft.notes)}" placeholder="e.g., Fitted on left strap in milking chute" />
          </div>
        </form>
      `;

      footEl.innerHTML = `
        <button type="button" class="btn btn-secondary" id="cd-back-2">← Back</button>
        <button type="submit" form="cd-step2-form" class="btn btn-primary">Start Demo Connection →</button>
      `;

      bodyEl.querySelectorAll("[data-cd-sample]").forEach((b) => {
        b.addEventListener("click", () => {
          draft.deviceId = b.dataset.cdSample;
          const inp = bodyEl.querySelector("#cd-id");
          if (inp) inp.value = draft.deviceId;
        });
      });

      bodyEl.querySelector("#cd-ble-live")?.addEventListener("click", async () => {
        const res = await attemptLiveBluetoothDiscovery();
        if (res.found) {
          draft.deviceId = res.id;
          scanMessage = `Bluetooth device selected: ${res.name} (${res.id}). Telemetry remains Demo Simulated until hardware GATT protocol is connected.`;
        } else {
          scanMessage = `${res.reason} You can use Demo Scan or type an ID below.`;
        }
        renderWizard(panel, close);
      });

      bodyEl.querySelector("#cd-ble-demo")?.addEventListener("click", () => {
        draft.deviceId = "CLR-4821";
        scanMessage = "Demo Bluetooth scan discovered nearby spare collar CLR-4821 (88% battery, Strong RSSI -68 dBm — Simulated).";
        renderWizard(panel, close);
      });

      bodyEl.querySelector("#cd-qr-sample")?.addEventListener("click", () => {
        draft.deviceId = "CLR-4915";
        scanMessage = "Loaded sample QR tag payload: HG:V3:CLR-4915 (Simulated).";
        renderWizard(panel, close);
      });

      footEl.querySelector("#cd-back-2").addEventListener("click", () => {
        step = 1;
        renderWizard(panel, close);
      });

      bodyEl.querySelector("#cd-step2-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        draft.deviceId = bodyEl.querySelector("#cd-id").value.trim().toUpperCase();
        draft.deviceType = bodyEl.querySelector("#cd-type").value;
        draft.reportingIntervalMin = Number(bodyEl.querySelector("#cd-interval").value || 15);
        draft.cattleId = bodyEl.querySelector("#cd-animal").value;
        draft.notes = bodyEl.querySelector("#cd-notes").value.trim();
        if (draft.deviceId.length < 4) {
          showToast("Device ID must be at least 4 characters.", "error");
          return;
        }
        step = 3;
        renderWizard(panel, close);
      });
      return;
    }

    // Step 3: Live "Connecting…" handshake simulation -> calls backend
    activeConnectingIds.add(draft.deviceId);
    bodyEl.innerHTML = `
      <div style="text-align:center;padding:24px 12px;display:grid;gap:12px;">
        <div class="boot-spinner" aria-hidden="true"></div>
        <div>
          <span class="badge badge-info">Connecting…</span>
          <span class="badge badge-demo">Demo Simulated Handshake</span>
        </div>
        <h3>Connecting ${escapeHtml(draft.deviceId)} (${escapeHtml(draft.deviceType)})</h3>
        <p id="cd-stage-text" style="color:var(--ink-secondary);font-size:0.92rem;">Checking ${escapeHtml(methodMeta.shortLabel)} channel and device identity…</p>
      </div>
    `;
    footEl.innerHTML = `<button type="button" class="btn btn-secondary" disabled>Connecting…</button>`;

    const stageEl = bodyEl.querySelector("#cd-stage-text");
    setTimeout(() => {
      if (stageEl) stageEl.textContent = "Checking simulated battery, firmware v3.4.2, and sensor packet schema…";
    }, 550);

    setTimeout(async () => {
      try {
        const res = await apiRequest("/api/devices/connect", {
          method: "POST",
          body: {
            farmId: state.activeFarm.id,
            deviceId: draft.deviceId,
            deviceType: draft.deviceType,
            connectionMethod: chosenMethod,
            reportingIntervalMin: draft.reportingIntervalMin,
            cattleId: draft.cattleId || null,
            notes: draft.notes,
          },
        });
        activeConnectingIds.delete(draft.deviceId);
        state.selectedDeviceId = res.device.id;
        await loadBootstrap(state.activeFarm.id);
        close();
        showToast(`Connected ${res.device.id} in Demo Simulated mode.`);
      } catch (err) {
        activeConnectingIds.delete(draft.deviceId);
        step = 2;
        scanMessage = "";
        showToast(err.message, "error");
        renderWizard(panel, close);
      }
    }, 1150);
  };

  openModal({
    title: "Connect GPS Collar or Cattle Sensor",
    subtitle: "Guided pairing workflow with honest simulated fallback when hardware or provider keys are not configured.",
    large: true,
    bodyHtml: "",
    footerHtml: "<span></span>",
    onMount(panel, close) {
      renderWizard(panel, close);
    },
  });
}

function openAssignDeviceModal(device) {
  const isAssigned = Boolean(device.cattleId);
  const currentLabel = isAssigned ? `${device.earTag} ${device.animalName}` : "Unassigned";
  const cowOptions = [
    `<option value="">— Unassign collar (return to spare inventory) —</option>`,
    ...state.cattle.map(
      (c) =>
        `<option value="${escapeHtml(c.id)}" ${device.cattleId === c.id ? "selected" : ""}>${escapeHtml(c.earTag)} ${escapeHtml(c.name)} (${escapeHtml(c.groupName)} · current: ${escapeHtml(c.collarId || "None")})</option>`
    ),
  ].join("");

  openModal({
    title: `${isAssigned ? "Move or Unassign" : "Assign"} Device — ${device.id}`,
    subtitle: `Current assignment: ${currentLabel} · ${device.deviceType}`,
    bodyHtml: `
      <form id="dev-assign-form" class="form-grid">
        <div class="field">
          <label for="da-cow">Target Animal</label>
          <select id="da-cow" class="select">${cowOptions}</select>
          <span class="field-hint">Moving a primary GPS collar to an animal that already wears one automatically unassigns her previous GPS collar and logs both changes.</span>
        </div>
        <div class="field">
          <label for="da-notes">Reason / Fitting Note</label>
          <textarea id="da-notes" class="textarea" placeholder="e.g., Moved after strap replacement, fitted for calving watch…"></textarea>
        </div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Cancel</button>
      <button type="submit" form="dev-assign-form" class="btn btn-primary">Review &amp; Confirm</button>
    `,
    onMount(panel, close) {
      panel.querySelector("#dev-assign-form").addEventListener("submit", (e) => {
        e.preventDefault();
        const targetId = panel.querySelector("#da-cow").value || null;
        const notes = panel.querySelector("#da-notes").value.trim();
        if (targetId === (device.cattleId || null)) {
          showToast("Choose a different animal or unassign to make a change.", "warning");
          return;
        }
        const targetCow = targetId ? state.cattle.find((c) => c.id === targetId) : null;
        const targetLabel = targetCow ? `${targetCow.earTag} ${targetCow.name}` : "Unassigned (Spare Inventory)";
        const verb = !targetId ? "Unassign" : isAssigned ? "Move" : "Assign";

        close();
        confirmDialog({
          title: `Confirm Collar ${verb}: ${device.id}`,
          message: `Change ${device.id} (${device.deviceType}) from "${currentLabel}" to "${targetLabel}"? This update will immediately change which animal receives telemetry and will be permanently logged in Assignment History.`,
          confirmLabel: `Confirm ${verb}`,
          danger: !targetId,
          onConfirm: async () => {
            try {
              await apiRequest(`/api/devices/${encodeURIComponent(device.id)}/assign`, {
                method: "POST",
                body: { cattleId: targetId, notes },
              });
              await loadBootstrap(state.activeFarm.id);
              showToast(`${device.id} ${verb.toLowerCase()}ed -> ${targetLabel}.`);
            } catch (err) {
              showToast(err.message, "error");
            }
          },
        });
      });
    },
  });
}

function renderTroubleshootingCards(focusIds = null) {
  const guides = focusIds
    ? TROUBLESHOOTING_GUIDES.filter((g) => focusIds.includes(g.id))
    : TROUBLESHOOTING_GUIDES;
  return `
    <div style="display:grid;gap:10px;">
      ${guides
        .map(
          (g) => `
          <details class="card-subtle" ${focusIds ? "open" : ""}>
            <summary style="cursor:pointer;font-weight:750;font-size:0.94rem;">
              ${escapeHtml(g.title)}
              <div style="font-weight:400;font-size:0.83rem;color:var(--ink-secondary);margin-top:2px;">${escapeHtml(g.summary)}</div>
            </summary>
            <ol style="margin:10px 0 0;padding-left:20px;display:grid;gap:6px;font-size:0.86rem;color:var(--ink-secondary);">
              ${g.steps.map((s) => `<li>${escapeHtml(s)}</li>`).join("")}
            </ol>
          </details>
        `
        )
        .join("")}
    </div>
  `;
}

function renderDeviceDetailPage(device) {
  const canManage = can("manage_devices");
  const offline = isOffline();
  const effState = activeConnectingIds.has(device.id) ? "connecting" : getEffectiveDeviceState(device);
  const fresh = getDataFreshnessInfo(device.lastLocationAt || device.lastHeartbeat);
  const assignments = (state.collarAssignments || []).filter((a) => a.collarId === device.id);
  const sensors = device.sensorStatus || {};
  const history = device.connectionHistory || [];

  const relevantTroubleshoot = [];
  if (effState === "offline") relevantTroubleshoot.push("missing", "signal");
  if (effState === "low_battery" || device.batteryPct <= 25) relevantTroubleshoot.push("battery");
  if (effState === "needs_attention" || device.signalRssi <= -100) relevantTroubleshoot.push("signal");
  if (effState === "available") relevantTroubleshoot.push("pairing");

  return `
    <div style="margin-bottom:14px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;">
      <button type="button" class="btn btn-secondary btn-sm" id="dev-back-list">← All Devices (${state.collars.length})</button>
      <div style="display:flex;flex-wrap:wrap;gap:8px;">
        ${device.cattleId ? `<button type="button" class="btn btn-soft btn-sm" id="dd-locate">Locate Animal</button>` : ""}
        ${device.cattleId ? `<button type="button" class="btn btn-secondary btn-sm" id="dd-profile">Open Animal Profile</button>` : ""}
        ${
          canManage
            ? effState === "available"
              ? `<button type="button" class="btn btn-primary btn-sm" id="dd-pair-now" ${offline ? "disabled" : ""}>Connect This Device</button>`
              : `
                <button type="button" class="btn btn-primary btn-sm" id="dd-assign" ${offline ? "disabled" : ""}>
                  ${device.cattleId ? "Move / Unassign Collar" : "Assign to Animal"}
                </button>
                <button type="button" class="btn btn-secondary btn-sm" id="dd-ping" ${offline ? "disabled" : ""}>Run Demo Ping</button>
                ${effState === "needs_attention" ? `<button type="button" class="btn btn-soft btn-sm" id="dd-clear-attn" ${offline ? "disabled" : ""}>Mark Inspected</button>` : ""}
              `
            : `<span class="badge badge-neutral">Read Only (${roleLabel(state.user.role)})</span>`
        }
      </div>
    </div>

    <div class="notice notice-demo" style="margin-bottom:16px;">
      <div>
        <strong>${device.isSimulated !== false ? "Simulated Device Telemetry:" : "Verified Live Device:"}</strong>
        Connection state, GPS fixes, solar draw, and diagnostics for <strong>${escapeHtml(device.id)}</strong> are simulated demo readings via <strong>${escapeHtml(device.provider)}</strong> until a live hardware provider is configured on the server.
      </div>
    </div>

    <section class="card" style="margin-bottom:16px;">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:12px;">
        <div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <h1>${escapeHtml(device.id)}</h1>
            ${renderDeviceStateBadge(device)}
            <span class="badge ${fresh.badge}">${escapeHtml(fresh.label)}</span>
            <span class="badge badge-neutral">${escapeHtml(device.deviceType)}</span>
          </div>
          <p class="page-subtitle" style="margin-top:4px;">
            Model: <strong>${escapeHtml(device.model)}</strong> · Provider: ${escapeHtml(device.provider)} · Protocol: ${escapeHtml(device.networkType)}
          </p>
        </div>
        <div class="card-subtle" style="min-width:220px;">
          <div class="kpi-label">Assigned Animal</div>
          ${
            device.cattleId
              ? `<div style="font-size:1.05rem;font-weight:800;margin-top:3px;">${escapeHtml(device.earTag)} · ${escapeHtml(device.animalName)}</div>`
              : `<div style="font-size:0.98rem;font-weight:750;color:var(--ink-muted);margin-top:3px;">Unassigned (Spare / Available)</div>`
          }
        </div>
      </div>

      <div class="kpi-grid" style="margin-top:16px;margin-bottom:0;">
        <div class="kpi-card ${device.batteryPct <= 20 ? "kpi-crit" : "kpi-ok"}">
          <span class="kpi-label">Battery Level</span>
          <span class="kpi-value tabular">${device.batteryPct}%</span>
          <span class="kpi-meta">${escapeHtml(device.solarStatus)} (${device.solarMw} mW)</span>
        </div>
        <div class="kpi-card ${device.signalRssi <= -100 || !device.online ? "kpi-warn" : "kpi-ok"}">
          <span class="kpi-label">Signal Strength</span>
          <span class="kpi-value tabular">${device.signalRssi} dBm</span>
          <span class="kpi-meta">${escapeHtml(device.signalQuality)}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Last Location Update</span>
          <span class="kpi-value" style="font-size:1.15rem;">${formatRelativeTime(device.lastLocationAt || device.lastHeartbeat)}</span>
          <span class="kpi-meta">${formatDateTime(device.lastLocationAt || device.lastHeartbeat)}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Last Sync Time</span>
          <span class="kpi-value" style="font-size:1.15rem;">${formatRelativeTime(device.lastSyncAt || device.updatedAt)}</span>
          <span class="kpi-meta">${formatDateTime(device.lastSyncAt || device.updatedAt)}</span>
        </div>
        <div class="kpi-card ${device.firmwareStatus !== "up_to_date" ? "kpi-warn" : "kpi-ok"}">
          <span class="kpi-label">Firmware</span>
          <span class="kpi-value tabular" style="font-size:1.35rem;">${escapeHtml(device.firmwareVersion)}</span>
          <span class="kpi-meta">${device.firmwareStatus === "up_to_date" ? "Up to date" : `Update ${escapeHtml(device.latestFirmware)} ready`}</span>
        </div>
      </div>
    </section>

    <div class="grid-2" style="margin-bottom:16px;">
      <section class="card" style="display:grid;gap:14px;align-content:start;">
        <h2>Diagnostics, Sensors &amp; Reporting Interval</h2>

        <form id="dd-interval-form" class="card-subtle form-grid">
          <div class="field">
            <label for="dd-interval">Location Reporting Interval</label>
            <select id="dd-interval" class="select" ${!canManage || offline ? "disabled" : ""}>
              ${REPORTING_INTERVALS.map(
                (iv) =>
                  `<option value="${iv.minutes}" ${Number(device.reportingIntervalMin || 15) === iv.minutes ? "selected" : ""}>${escapeHtml(iv.label)}</option>`
              ).join("")}
            </select>
            <span class="field-hint">Shorter intervals improve escape response; longer intervals conserve battery in low sun.</span>
          </div>
          ${
            canManage
              ? `<div style="display:flex;justify-content:flex-end;">
                  <button type="submit" class="btn btn-primary btn-sm" ${offline ? "disabled" : ""}>Save Reporting Interval</button>
                </div>`
              : ""
          }
        </form>

        <div>
          <h3 style="margin-bottom:8px;">On-Device Sensor Data Status</h3>
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Sensor Channel</th><th>Status (Simulated)</th></tr></thead>
              <tbody>
                ${Object.entries(sensors).length
                  ? Object.entries(sensors)
                      .map(([k, v]) => {
                        const bad = /no signal|tamper|fault|low|shaded/i.test(String(v));
                        return `
                          <tr>
                            <td style="text-transform:capitalize;font-weight:650;">${escapeHtml(k)}</td>
                            <td><span class="badge ${bad ? "badge-warning" : "badge-ok"}">${escapeHtml(v)}</span></td>
                          </tr>
                        `;
                      })
                      .join("")
                  : `<tr><td colspan="2">No sensor channels reported yet.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card-subtle" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;">
          <div>
            <strong>Firmware Update Status: ${escapeHtml(device.firmwareVersion)}</strong>
            <div style="font-size:0.84rem;color:var(--ink-secondary);">
              Latest release: ${escapeHtml(device.latestFirmware)} ·
              ${
                device.firmwareStatus === "up_to_date"
                  ? "Device is up to date."
                  : device.batteryPct < 35 || !device.online
                  ? "Update blocked safely until device is online and battery ≥ 35%."
                  : "Eligible for staged OTA rollout in Offline & Collars."
              }
            </div>
          </div>
          <button type="button" class="btn btn-soft btn-sm" id="dd-go-fw">Manage Firmware →</button>
        </div>
      </section>

      <section class="card" style="display:grid;gap:14px;align-content:start;">
        <div>
          <h2>Recent Connection History (${history.length})</h2>
          <p class="page-subtitle">Latest heartbeats, pairing handshakes, and diagnostic alerts.</p>
        </div>
        ${
          history.length === 0
            ? `<div class="empty-state" style="padding:20px;"><p>No connection events recorded yet.</p></div>`
            : `<div style="display:grid;gap:8px;">
                ${history
                  .slice(0, 10)
                  .map(
                    (ev) => `
                    <div class="card-subtle" style="padding:10px 12px;border-left:4px solid ${ev.level === "warning" ? "var(--warn-solid)" : ev.level === "info" ? "var(--info-solid)" : "var(--ok-solid)"};">
                      <div style="font-weight:650;font-size:0.9rem;">${escapeHtml(ev.event)}</div>
                      <div style="font-size:0.78rem;color:var(--ink-muted);margin-top:2px;">${formatDateTime(ev.ts)} (${formatRelativeTime(ev.ts)})</div>
                    </div>
                  `
                  )
                  .join("")}
              </div>`
        }

        <div style="padding-top:10px;border-top:1px solid var(--border-subtle);">
          <h3 style="margin-bottom:8px;">Assignment Change Log (${assignments.length})</h3>
          ${
            assignments.length === 0
              ? `<p style="font-size:0.86rem;color:var(--ink-muted);">No assignment changes logged for this collar yet.</p>`
              : `<div class="table-wrap">
                  <table class="data-table">
                    <thead><tr><th>When</th><th>Action</th><th>Change</th><th>By</th></tr></thead>
                    <tbody>
                      ${assignments
                        .map(
                          (a) => `
                          <tr>
                            <td class="tabular" style="white-space:nowrap;">${formatDateTime(a.createdAt)}</td>
                            <td><span class="badge badge-info">${escapeHtml(a.action)}</span></td>
                            <td>
                              ${escapeHtml(a.fromLabel || "—")} → <strong>${escapeHtml(a.toLabel || "Unassigned")}</strong>
                              ${a.notes ? `<div style="font-size:0.78rem;color:var(--ink-muted);">${escapeHtml(a.notes)}</div>` : ""}
                            </td>
                            <td>${escapeHtml(a.changedBy)} <span style="color:var(--ink-muted);">(${escapeHtml(roleLabel(a.changedRole))})</span></td>
                          </tr>
                        `
                        )
                        .join("")}
                    </tbody>
                  </table>
                </div>`
          }
        </div>
      </section>
    </div>

    <section class="card">
      <div class="card-header">
        <div>
          <h2>${relevantTroubleshoot.length ? "Recommended Troubleshooting for This Device" : "Device Troubleshooting Guidance"}</h2>
          <p class="page-subtitle">Field checklists for pairing failures, weak signal, missing updates, and low battery.</p>
        </div>
      </div>
      ${renderTroubleshootingCards(relevantTroubleshoot.length ? relevantTroubleshoot : null)}
    </section>
  `;
}

export function renderDevicesView() {
  if (state.selectedDeviceId) {
    const dev = state.collars.find((c) => c.id === state.selectedDeviceId);
    if (dev) return renderDeviceDetailPage(dev);
    state.selectedDeviceId = null;
  }

  const canManage = can("manage_devices");
  const offline = isOffline();

  const stateCounts = {
    ALL: state.collars.length,
    connected: 0,
    available: 0,
    connecting: activeConnectingIds.size,
    unassigned: 0,
    low_battery: 0,
    needs_attention: 0,
    offline: 0,
  };
  for (const d of state.collars) {
    const st = activeConnectingIds.has(d.id) ? "connecting" : getEffectiveDeviceState(d);
    if (stateCounts[st] !== undefined) stateCounts[st] += 1;
  }

  const q = deviceSearch.trim().toLowerCase();
  const filtered = state.collars.filter((d) => {
    const st = activeConnectingIds.has(d.id) ? "connecting" : getEffectiveDeviceState(d);
    if (deviceStateFilter !== "ALL" && st !== deviceStateFilter) return false;
    if (deviceTypeFilter !== "ALL" && (d.deviceType || "GPS Collar") !== deviceTypeFilter) return false;
    if (q) {
      const hay = `${d.id} ${d.earTag} ${d.animalName} ${d.deviceType} ${d.model} ${d.provider} ${st}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const recentAssignments = (state.collarAssignments || []).slice(0, 6);

  return `
    <div class="page-head">
      <div>
        <h1>${escapeHtml(t("devices.title"))}</h1>
        <p class="page-subtitle">${escapeHtml(t("devices.sub"))}</p>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
        ${
          canManage
            ? `<button type="button" class="btn btn-primary" id="dev-connect-btn" ${offline ? "disabled" : ""}>${escapeHtml(t("devices.connectBtn"))}</button>`
            : `<span class="badge badge-neutral">${escapeHtml(t("common.viewOnly"))} (${escapeHtml(roleLabel(state.user.role))})</span>`
        }
      </div>
    </div>

    <div class="notice notice-demo" style="margin-bottom:16px;">
      <div>
        <strong>Hardware &amp; Provider Integration Notice:</strong> No live LoRaWAN, NB-IoT, or Bluetooth collar hardware is connected to this server yet. All device statuses and connections shown here are clearly labeled <strong>Demo Simulated</strong> until a real hardware provider confirms live packets.
      </div>
    </div>

    <section class="kpi-grid" aria-label="Device fleet summary">
      <div class="kpi-card kpi-ok">
        <span class="kpi-label">${escapeHtml(t("device.state.connected"))} (${escapeHtml(t("demo.badge"))})</span>
        <span class="kpi-value tabular">${stateCounts.connected}</span>
        <span class="kpi-meta">Active collars &amp; sensors</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">${escapeHtml(t("device.state.available"))} / ${escapeHtml(t("device.state.unassigned"))}</span>
        <span class="kpi-value tabular">${stateCounts.available + stateCounts.unassigned}</span>
        <span class="kpi-meta">${stateCounts.available} · ${stateCounts.unassigned}</span>
      </div>
      <div class="kpi-card ${stateCounts.needs_attention > 0 ? "kpi-crit" : "kpi-ok"}">
        <span class="kpi-label">${escapeHtml(t("device.state.needs_attention"))}</span>
        <span class="kpi-value tabular">${stateCounts.needs_attention}</span>
        <span class="kpi-meta">Tamper or sensor fault</span>
      </div>
      <div class="kpi-card ${stateCounts.low_battery > 0 ? "kpi-warn" : "kpi-ok"}">
        <span class="kpi-label">${escapeHtml(t("device.state.low_battery"))}</span>
        <span class="kpi-value tabular">${stateCounts.low_battery}</span>
        <span class="kpi-meta">Battery ≤ 20%</span>
      </div>
      <div class="kpi-card ${stateCounts.offline > 0 ? "kpi-crit" : "kpi-ok"}">
        <span class="kpi-label">${escapeHtml(t("device.state.offline"))}</span>
        <span class="kpi-value tabular">${stateCounts.offline}</span>
        <span class="kpi-meta">Missing scheduled heartbeat</span>
      </div>
    </section>

    <div class="card" style="margin-bottom:16px;display:grid;gap:12px;">
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;">
        <div style="display:flex;flex-wrap:wrap;gap:8px;flex:1;min-width:240px;">
          <label for="dev-search" class="sr-only">Search devices by collar ID or animal</label>
          <input id="dev-search" type="search" class="input" style="max-width:280px;min-height:42px;" placeholder="Search collar ID, animal, model…" value="${escapeHtml(deviceSearch)}" />
          <label for="dev-type-filter" class="sr-only">Filter by sensor type</label>
          <select id="dev-type-filter" class="select" style="width:auto;min-height:42px;">
            <option value="ALL" ${deviceTypeFilter === "ALL" ? "selected" : ""}>All Sensor Types</option>
            <option value="GPS Collar" ${deviceTypeFilter === "GPS Collar" ? "selected" : ""}>GPS Collars</option>
            <option value="Smart Ear Tag" ${deviceTypeFilter === "Smart Ear Tag" ? "selected" : ""}>Smart Ear Tags</option>
            <option value="Rumen Bolus" ${deviceTypeFilter === "Rumen Bolus" ? "selected" : ""}>Rumen Boluses</option>
          </select>
        </div>
      </div>

      <div class="pill-group" role="tablist" aria-label="Filter devices by state">
        ${[
          ["ALL", `All (${stateCounts.ALL})`],
          ["connected", `Connected (${stateCounts.connected})`],
          ["available", `Available (${stateCounts.available})`],
          ["unassigned", `Unassigned (${stateCounts.unassigned})`],
          ["needs_attention", `Needs Attention (${stateCounts.needs_attention})`],
          ["low_battery", `Low Battery (${stateCounts.low_battery})`],
          ["offline", `Offline (${stateCounts.offline})`],
        ]
          .map(
            ([st, lbl]) =>
              `<button type="button" class="pill-btn ${deviceStateFilter === st ? "active" : ""}" style="min-height:36px;padding:4px 10px;" data-dev-state="${st}">${lbl}</button>`
          )
          .join("")}
      </div>
    </div>

    <section class="card" style="margin-bottom:18px;">
      <div class="card-header">
        <div>
          <h2>Device Fleet (${filtered.length})</h2>
          <p class="page-subtitle">Click any device to open diagnostics, connection history, reporting interval, and troubleshooting.</p>
        </div>
      </div>
      ${
        filtered.length === 0
          ? `<div class="empty-state"><h3>No matching devices</h3><p>Clear your filters or click <strong>+ Connect Device</strong> to pair a GPS collar.</p></div>`
          : `<div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Collar / Device ID</th>
                    <th>Assigned Animal</th>
                    <th>Connection Status</th>
                    <th>Last Location</th>
                    <th>Battery</th>
                    <th>Signal</th>
                    <th>Firmware</th>
                    <th>Last Sync</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody class="tabular">
                  ${filtered
                    .map((d) => {
                      const st = getEffectiveDeviceState(d);
                      const fresh = getDataFreshnessInfo(d.lastLocationAt || d.lastHeartbeat);
                      return `
                        <tr>
                          <td>
                            <button type="button" class="btn btn-sm" style="background:transparent;padding:2px 4px;min-height:32px;color:var(--forest-900);font-weight:800;text-decoration:underline;" data-dev-open="${escapeHtml(d.id)}">
                              ${escapeHtml(d.id)}
                            </button>
                            <div style="font-size:0.77rem;color:var(--ink-muted);">${escapeHtml(d.deviceType || "GPS Collar")} · ${escapeHtml(d.model || "")}</div>
                          </td>
                          <td>
                            ${
                              d.cattleId
                                ? `<button type="button" class="btn btn-sm" style="background:transparent;padding:2px 4px;min-height:32px;color:var(--forest-800);text-decoration:underline;" data-dev-cow="${escapeHtml(d.cattleId)}">${escapeHtml(d.earTag)} ${escapeHtml(d.animalName)}</button>`
                                : `<span class="badge badge-neutral">Unassigned</span>`
                            }
                          </td>
                          <td>
                            ${renderDeviceStateBadge(d)}
                            ${d.isSimulated !== false ? `<div style="margin-top:3px;"><span class="badge badge-demo" style="font-size:0.7rem;padding:1px 6px;">Simulated</span></div>` : ""}
                          </td>
                          <td>
                            <div>${formatRelativeTime(d.lastLocationAt || d.lastHeartbeat)}</div>
                            <span class="badge ${fresh.badge}" style="font-size:0.7rem;padding:1px 6px;margin-top:2px;">${fresh.stale ? "Stale" : "Fresh"}</span>
                          </td>
                          <td>
                            <strong style="color:${d.batteryPct <= 20 ? "var(--crit-text)" : d.batteryPct < 40 ? "var(--warn-text)" : "var(--ok-text)"};">${d.batteryPct}%</strong>
                            <div style="font-size:0.76rem;color:var(--ink-muted);">${escapeHtml(d.solarStatus)}</div>
                          </td>
                          <td>
                            <strong>${escapeHtml(d.signalQuality)}</strong>
                            <div style="font-size:0.76rem;color:var(--ink-muted);">${d.signalRssi} dBm</div>
                          </td>
                          <td>
                            <strong>${escapeHtml(d.firmwareVersion)}</strong>
                            ${d.firmwareStatus !== "up_to_date" ? `<div><span class="badge badge-warning" style="font-size:0.7rem;padding:1px 6px;">Update</span></div>` : ""}
                          </td>
                          <td>${formatRelativeTime(d.lastSyncAt || d.updatedAt)}</td>
                          <td>
                            <div style="display:flex;gap:6px;flex-wrap:wrap;">
                              <button type="button" class="btn btn-soft btn-sm" data-dev-open="${escapeHtml(d.id)}">Details</button>
                              ${
                                canManage
                                  ? st === "available"
                                    ? `<button type="button" class="btn btn-primary btn-sm" data-dev-pair="${escapeHtml(d.id)}" ${offline ? "disabled" : ""}>Connect</button>`
                                    : `<button type="button" class="btn btn-secondary btn-sm" data-dev-assign="${escapeHtml(d.id)}" ${offline ? "disabled" : ""}>${d.cattleId ? "Move" : "Assign"}</button>`
                                  : ""
                              }
                            </div>
                          </td>
                        </tr>
                      `;
                    })
                    .join("")}
                </tbody>
              </table>
            </div>`
      }
    </section>

    <div class="grid-2">
      <section class="card">
        <div class="card-header">
          <div>
            <h2>Recent Collar Assignment History</h2>
            <p class="page-subtitle">Recorded audit trail of collar pairings, assignments, moves, and unassignments.</p>
          </div>
        </div>
        ${
          recentAssignments.length === 0
            ? `<div class="empty-state" style="padding:20px;"><p>No assignment changes recorded yet.</p></div>`
            : `<div style="display:grid;gap:8px;">
                ${recentAssignments
                  .map(
                    (a) => `
                    <div class="card-subtle" style="padding:10px 12px;display:grid;gap:4px;">
                      <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap;">
                        <span><strong>${escapeHtml(a.collarId)}</strong> · <span class="badge badge-info">${escapeHtml(a.action)}</span></span>
                        <span style="font-size:0.78rem;color:var(--ink-muted);">${formatRelativeTime(a.createdAt)}</span>
                      </div>
                      <div style="font-size:0.86rem;">${escapeHtml(a.fromLabel || "—")} → <strong>${escapeHtml(a.toLabel || "Unassigned")}</strong></div>
                      <div style="font-size:0.78rem;color:var(--ink-muted);">By ${escapeHtml(a.changedBy)} (${escapeHtml(roleLabel(a.changedRole))})${a.notes ? ` · ${escapeHtml(a.notes)}` : ""}</div>
                    </div>
                  `
                  )
                  .join("")}
              </div>`
        }
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2>Collar &amp; Sensor Troubleshooting</h2>
            <p class="page-subtitle">Outdoor field steps for pairing, weak signal, missing updates, and low battery.</p>
          </div>
        </div>
        ${renderTroubleshootingCards()}
      </section>
    </div>
  `;
}

export function mountDevicesView(root) {
  if (state.selectedDeviceId) {
    const dev = state.collars.find((c) => c.id === state.selectedDeviceId);
    if (!dev) return;

    root.querySelector("#dev-back-list")?.addEventListener("click", () => {
      state.selectedDeviceId = null;
      notify();
    });
    root.querySelector("#dd-locate")?.addEventListener("click", () => locateAnimalOnMap(dev.cattleId));
    root.querySelector("#dd-profile")?.addEventListener("click", () => openAnimalProfile(dev.cattleId));
    root.querySelector("#dd-go-fw")?.addEventListener("click", () => navigate("diagnostics"));
    root.querySelector("#dd-pair-now")?.addEventListener("click", () => openConnectDeviceModal(dev));
    root.querySelector("#dd-assign")?.addEventListener("click", () => openAssignDeviceModal(dev));

    root.querySelector("#dd-ping")?.addEventListener("click", async () => {
      try {
        await apiRequest(`/api/devices/${encodeURIComponent(dev.id)}`, { method: "PATCH", body: { ping: true } });
        await loadBootstrap(state.activeFarm.id);
        showToast(dev.online ? `Simulated diagnostic ping acknowledged by ${dev.id}.` : `Simulated ping timed out — ${dev.id} is offline.`, dev.online ? "success" : "warning");
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    root.querySelector("#dd-clear-attn")?.addEventListener("click", () => {
      confirmDialog({
        title: `Clear Attention Flag on ${dev.id}?`,
        message: "Confirm you physically checked the collar strap, buckle, and housing before clearing this attention warning.",
        confirmLabel: "Confirm Physical Check",
        onConfirm: async () => {
          try {
            await apiRequest(`/api/devices/${encodeURIComponent(dev.id)}`, { method: "PATCH", body: { clearAttention: true } });
            await loadBootstrap(state.activeFarm.id);
            showToast(`Cleared attention flag on ${dev.id}.`);
          } catch (err) {
            showToast(err.message, "error");
          }
        },
      });
    });

    root.querySelector("#dd-interval-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const mins = Number(root.querySelector("#dd-interval").value || 15);
      try {
        await apiRequest(`/api/devices/${encodeURIComponent(dev.id)}`, { method: "PATCH", body: { reportingIntervalMin: mins } });
        await loadBootstrap(state.activeFarm.id);
        showToast(`Reporting interval updated to every ${mins} minutes (Simulated).`);
      } catch (err) {
        showToast(err.message, "error");
      }
    });
    return;
  }

  root.querySelector("#dev-connect-btn")?.addEventListener("click", () => openConnectDeviceModal());

  const searchEl = root.querySelector("#dev-search");
  if (searchEl) {
    searchEl.addEventListener("input", () => {
      deviceSearch = searchEl.value;
      notify();
      const restored = document.querySelector("#dev-search");
      if (restored) {
        restored.focus();
        restored.setSelectionRange(restored.value.length, restored.value.length);
      }
    });
  }

  root.querySelector("#dev-type-filter")?.addEventListener("change", (e) => {
    deviceTypeFilter = e.target.value;
    notify();
  });

  root.querySelectorAll("[data-dev-state]").forEach((b) =>
    b.addEventListener("click", () => {
      deviceStateFilter = b.dataset.devState;
      notify();
    })
  );

  root.querySelectorAll("[data-dev-open]").forEach((b) =>
    b.addEventListener("click", () => {
      state.selectedDeviceId = b.dataset.devOpen;
      notify();
    })
  );

  root.querySelectorAll("[data-dev-cow]").forEach((b) =>
    b.addEventListener("click", () => openAnimalProfile(b.dataset.devCow))
  );

  root.querySelectorAll("[data-dev-pair]").forEach((b) =>
    b.addEventListener("click", () => {
      const dev = state.collars.find((c) => c.id === b.dataset.devPair);
      openConnectDeviceModal(dev || null);
    })
  );

  root.querySelectorAll("[data-dev-assign]").forEach((b) =>
    b.addEventListener("click", () => {
      const dev = state.collars.find((c) => c.id === b.dataset.devAssign);
      if (dev) openAssignDeviceModal(dev);
    })
  );
}
