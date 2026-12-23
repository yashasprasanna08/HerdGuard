/** Offline & Collar Diagnostics view:
 * - Collar online/offline, battery, solar charging, signal strength, firmware status
 * - Offline cache summary, last sync time, changes waiting to sync, Simulate Offline toggle
 * - Sync conflict review screen (Keep Local / Keep Server / Merge) + Demo Conflict tester
 * - Staged firmware update workflow with battery/online safety checks and confirmation
 */

import {
  state,
  can,
  isOffline,
  toggleSimulatedOffline,
  syncPendingChanges,
  resolveSyncConflict,
  updateAnimal,
  loadBootstrap,
  openAnimalProfile,
  openDeviceDetail,
  navigate,
  notify,
} from "../state/store.js";
import { apiRequest } from "../services/apiClient.js";
import { confirmDialog } from "../components/modal.js";
import { showToast } from "../components/toast.js";
import { escapeHtml, formatDateTime, formatRelativeTime } from "../utils/format.js";

let selectedFirmwareCollars = new Set();

export function renderDiagnosticsView() {
  const offline = isOffline();
  const onlineCount = state.collars.filter((c) => c.online).length;
  const lowBatCount = state.collars.filter((c) => c.batteryPct < 25).length;
  const outdatedCollars = state.collars.filter((c) => c.firmwareStatus !== "up_to_date");
  const canFirmware = can("manage_firmware");

  return `
    <div class="page-head">
      <div>
        <h1>Offline Sync &amp; Collar Diagnostics</h1>
        <p class="page-subtitle">Monitor collar power, solar charging, signal strength, staged firmware rollouts, and offline sync integrity.</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" class="btn btn-soft" id="diag-open-devices">Manage GPS Devices</button>
        <button type="button" class="btn ${state.simulatedOffline ? "btn-primary" : "btn-secondary"}" id="diag-toggle-offline">
          ${state.simulatedOffline ? "Reconnect (Exit Offline Sim)" : "Simulate Offline Mode"}
        </button>
        <button type="button" class="btn btn-soft" id="diag-sync-now" ${offline || state.syncing ? "disabled" : ""}>
          ${state.syncing ? "Syncing…" : `Sync Now (${state.pendingQueue.length})`}
        </button>
      </div>
    </div>

    <div class="grid-2" style="margin-bottom:18px;">
      <section class="card" style="display:grid;gap:12px;">
        <div class="card-header" style="margin-bottom:0;">
          <div>
            <h2>Offline Cache &amp; Sync Status</h2>
            <p class="page-subtitle">Essential profiles, recent map positions, zones, and pending edits remain available offline.</p>
          </div>
          <span class="badge ${offline ? "badge-warning" : "badge-ok"}">${offline ? "Offline (Cached)" : "Online"}</span>
        </div>

        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;">
          <div class="card-subtle">
            <div class="kpi-label">Last Sync</div>
            <div style="font-weight:800;font-size:0.98rem;">${formatRelativeTime(state.lastSyncAt)}</div>
            <div style="font-size:0.76rem;color:var(--ink-muted);">${formatDateTime(state.lastSyncAt)}</div>
          </div>
          <div class="card-subtle">
            <div class="kpi-label">Waiting to Sync</div>
            <div class="tabular" style="font-weight:800;font-size:1.35rem;color:${state.pendingQueue.length > 0 ? "var(--warn-text)" : "var(--ok-text)"};">${state.pendingQueue.length}</div>
            <div style="font-size:0.76rem;color:var(--ink-muted);">Queued local changes</div>
          </div>
          <div class="card-subtle">
            <div class="kpi-label">Cached Locally</div>
            <div class="tabular" style="font-weight:800;font-size:1.35rem;">${state.cattle.length}</div>
            <div style="font-size:0.76rem;color:var(--ink-muted);">Profiles + map snapshot</div>
          </div>
        </div>

        ${
          state.pendingQueue.length > 0
            ? `<div>
                <strong style="font-size:0.88rem;">Changes Waiting to Sync:</strong>
                <ul style="margin:6px 0 0;padding-left:18px;display:grid;gap:4px;font-size:0.86rem;color:var(--ink-secondary);">
                  ${state.pendingQueue
                    .map(
                      (m) => `<li><strong>${escapeHtml(m.label || m.action)}</strong> — queued ${formatRelativeTime(m.queuedAt)}</li>`
                    )
                    .join("")}
                </ul>
              </div>`
            : `<div class="notice notice-ok"><div>All local changes are synced with the HerdGuard server.</div></div>`
        }

        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
          <button type="button" class="btn btn-secondary btn-sm" id="diag-demo-conflict" ${offline ? "disabled" : ""}>
            Test Sync Conflict Review Scenario
          </button>
          <span style="font-size:0.8rem;color:var(--ink-muted);">Simulates a concurrent edit while offline so you can test conflict resolution.</span>
        </div>
      </section>

      <section class="card" style="display:grid;gap:12px;">
        <div class="card-header" style="margin-bottom:0;">
          <div>
            <h2>Sync Conflict Review (${state.syncConflicts.length})</h2>
            <p class="page-subtitle">Resolve differences when an animal or alert changed both offline and on the server.</p>
          </div>
          ${state.syncConflicts.length > 0 ? `<span class="badge badge-critical">Action Needed</span>` : `<span class="badge badge-ok">No Conflicts</span>`}
        </div>

        ${
          state.syncConflicts.length === 0
            ? `<div class="empty-state" style="padding:24px;"><h3>No sync conflicts</h3><p>When offline edits clash with newer updates from teammates, side-by-side comparison appears here.</p></div>`
            : `<div style="display:grid;gap:12px;">
                ${state.syncConflicts
                  .map(
                    (c) => `
                    <div class="card-subtle" style="border:1.5px solid var(--crit-border);background:#FFFDFC;">
                      <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                        <strong>${escapeHtml(c.label)}</strong>
                        <span class="badge badge-critical">Version Conflict (Server v${c.serverVersion})</span>
                      </div>
                      <div class="conflict-diff">
                        <div class="conflict-pane">
                          <div style="font-weight:750;color:var(--forest-900);margin-bottom:4px;">Your Offline Edit</div>
                          <div>${escapeHtml(c.localPayload.notes || JSON.stringify(c.localPayload))}</div>
                        </div>
                        <div class="conflict-pane">
                          <div style="font-weight:750;color:var(--earth-clay);margin-bottom:4px;">Current Server Record</div>
                          <div>${escapeHtml((c.serverRecord && c.serverRecord.notes) || "Updated on server")}</div>
                        </div>
                      </div>
                      <div style="display:flex;flex-wrap:wrap;gap:8px;">
                        <button type="button" class="btn btn-primary btn-sm" data-conf-resolve="${escapeHtml(c.mutationId)}" data-conf-mode="merge">Merge Both Notes</button>
                        <button type="button" class="btn btn-soft btn-sm" data-conf-resolve="${escapeHtml(c.mutationId)}" data-conf-mode="local">Keep My Offline Edit</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-conf-resolve="${escapeHtml(c.mutationId)}" data-conf-mode="server">Keep Server Version</button>
                      </div>
                    </div>
                  `
                  )
                  .join("")}
              </div>`
        }
      </section>
    </div>

    <section class="card" style="margin-bottom:18px;">
      <div class="card-header">
        <div>
          <h2>Staged Collar Firmware Updates</h2>
          <p class="page-subtitle">Latest stable collar firmware: <strong>v3.4.2</strong> · ${outdatedCollars.length} collar(s) eligible for update. Collars offline or below 35% battery are safely skipped.</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <span class="badge badge-demo">Simulated OTA Gateway</span>
          ${
            canFirmware
              ? `<button type="button" class="btn btn-primary btn-sm" id="fw-stage-btn" ${selectedFirmwareCollars.size === 0 || offline ? "disabled" : ""}>
                  Stage &amp; Deploy Firmware (${selectedFirmwareCollars.size})
                </button>`
              : `<span class="badge badge-neutral">Owner Managed</span>`
          }
        </div>
      </div>

      <div style="display:flex;flex-wrap:wrap;gap:14px;margin-bottom:12px;font-size:0.88rem;">
        <span><strong>Online Collars:</strong> ${onlineCount} / ${state.collars.length}</span>
        <span><strong>Low Battery (&lt;25%):</strong> ${lowBatCount}</span>
        <span><strong>Pending Firmware Update:</strong> ${outdatedCollars.length}</span>
      </div>

      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              ${canFirmware ? `<th>Select</th>` : ""}
              <th>Collar ID</th>
              <th>Animal</th>
              <th>Status</th>
              <th>Battery</th>
              <th>Solar Charging</th>
              <th>Signal Strength</th>
              <th>Firmware</th>
              <th>Last Heartbeat</th>
            </tr>
          </thead>
          <tbody class="tabular">
            ${state.collars
              .map((cl) => {
                const eligible = cl.firmwareStatus !== "up_to_date" && cl.online && cl.batteryPct >= 35;
                return `
                  <tr>
                    ${
                      canFirmware
                        ? `<td>
                            <input type="checkbox" data-fw-chk="${escapeHtml(cl.id)}" ${selectedFirmwareCollars.has(cl.id) ? "checked" : ""} ${!eligible ? "disabled" : ""} aria-label="Select collar ${escapeHtml(cl.id)} for firmware update" />
                          </td>`
                        : ""
                    }
                    <td>
                      <button type="button" class="btn btn-sm" style="background:transparent;padding:2px 4px;min-height:32px;color:var(--forest-900);font-weight:800;text-decoration:underline;" data-diag-dev="${escapeHtml(cl.id)}">${escapeHtml(cl.id)}</button>
                    </td>
                    <td>
                      <button type="button" class="btn btn-sm" style="background:transparent;padding:2px 4px;min-height:32px;color:var(--forest-800);text-decoration:underline;" data-diag-cow="${escapeHtml(cl.cattleId)}">
                        ${escapeHtml(cl.earTag)} ${escapeHtml(cl.animalName)}
                      </button>
                    </td>
                    <td><span class="badge ${cl.online ? "badge-ok" : "badge-critical"}">${cl.online ? "Online" : "Offline"}</span></td>
                    <td>
                      <strong style="color:${cl.batteryPct < 20 ? "var(--crit-text)" : cl.batteryPct < 40 ? "var(--warn-text)" : "var(--ok-text)"};">${cl.batteryPct}%</strong>
                    </td>
                    <td>${escapeHtml(cl.solarStatus)} <span style="color:var(--ink-muted);">(${cl.solarMw} mW)</span></td>
                    <td>
                      <strong>${escapeHtml(cl.signalQuality)}</strong>
                      <div style="font-size:0.78rem;color:var(--ink-muted);">${cl.signalRssi} dBm · ${escapeHtml(cl.networkType)}</div>
                    </td>
                    <td>
                      <strong>${escapeHtml(cl.firmwareVersion)}</strong>
                      <div>
                        <span class="badge ${
                          cl.firmwareStatus === "up_to_date"
                            ? "badge-ok"
                            : cl.firmwareStatus === "staged" || cl.firmwareStatus === "updating"
                            ? "badge-info"
                            : "badge-warning"
                        }">${escapeHtml(cl.firmwareStatus.replace("_", " "))}</span>
                      </div>
                    </td>
                    <td>${formatRelativeTime(cl.lastHeartbeat)}</td>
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

export function mountDiagnosticsView(root) {
  root.querySelector("#diag-open-devices")?.addEventListener("click", () => navigate("devices"));
  root.querySelector("#diag-toggle-offline")?.addEventListener("click", () => toggleSimulatedOffline());
  root.querySelector("#diag-sync-now")?.addEventListener("click", () => syncPendingChanges());

  root.querySelectorAll("[data-diag-dev]").forEach((b) =>
    b.addEventListener("click", () => openDeviceDetail(b.dataset.diagDev))
  );

  root.querySelectorAll("[data-diag-cow]").forEach((b) =>
    b.addEventListener("click", () => openAnimalProfile(b.dataset.diagCow))
  );

  root.querySelector("#diag-demo-conflict")?.addEventListener("click", async () => {
    const cow = state.cattle[0];
    if (!cow) return;
    try {
      // 1. Bump record on server without refreshing local version yet
      await apiRequest("/api/sync/simulate-conflict", { method: "POST", body: { cattleId: cow.id } });
      // 2. Switch offline, save an offline note edit using the stale local version, then go back online to trigger conflict!
      await toggleSimulatedOffline();
      await updateAnimal(cow.id, {
        notes: `[Offline field note by ${state.user.name}] Observed grazing near North Gate; water trough full.`,
      });
      await toggleSimulatedOffline();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  root.querySelectorAll("[data-conf-resolve]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const mid = btn.dataset.confResolve;
      const mode = btn.dataset.confMode;
      const conflict = state.syncConflicts.find((c) => c.mutationId === mid);
      if (!conflict) return;
      if (mode === "merge") {
        const mergedNote = `${(conflict.serverRecord && conflict.serverRecord.notes) || ""}\n---\n${conflict.localPayload.notes || ""}`.trim();
        await resolveSyncConflict(mid, "merge", { ...conflict.localPayload, notes: mergedNote });
      } else {
        await resolveSyncConflict(mid, mode);
      }
    });
  });

  root.querySelectorAll("[data-fw-chk]").forEach((chk) => {
    chk.addEventListener("change", () => {
      if (chk.checked) selectedFirmwareCollars.add(chk.dataset.fwChk);
      else selectedFirmwareCollars.delete(chk.dataset.fwChk);
      const btn = root.querySelector("#fw-stage-btn");
      if (btn) {
        btn.disabled = selectedFirmwareCollars.size === 0 || isOffline();
        btn.textContent = `Stage & Deploy Firmware (${selectedFirmwareCollars.size})`;
      }
    });
  });

  root.querySelector("#fw-stage-btn")?.addEventListener("click", () => {
    const ids = [...selectedFirmwareCollars];
    confirmDialog({
      title: `Confirm Staged Firmware Rollout (${ids.length} collar${ids.length > 1 ? "s" : ""})`,
      message: `Collars ${ids.join(", ")} will be staged for v3.4.2 OTA update (simulated). Brief 90-second GPS telemetry pause occurs during collar reboot. Proceed?`,
      confirmLabel: "Start Staged Rollout",
      onConfirm: async () => {
        try {
          await apiRequest("/api/collars/firmware", { method: "POST", body: { collarIds: ids, stage: "staged" } });
          await loadBootstrap(state.activeFarm.id);
          showToast(`Staged firmware v3.4.2 on ${ids.length} collar(s). Updating…`);
          setTimeout(async () => {
            try {
              await apiRequest("/api/collars/firmware", { method: "POST", body: { collarIds: ids, stage: "up_to_date" } });
              selectedFirmwareCollars.clear();
              await loadBootstrap(state.activeFarm.id);
              showToast(`Firmware v3.4.2 verified and installed on ${ids.length} collar(s) (Simulated OTA).`);
            } catch {}
          }, 1500);
        } catch (err) {
          showToast(err.message, "error");
        }
      },
    });
  });
}
