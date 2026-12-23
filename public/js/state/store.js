/** Central reactive application store with offline cache, pending sync queue,
 * optimistic updates, and conflict resolution.
 */

import { apiRequest, getBackendMode, isEffectivelyOffline, setSimulatedOffline } from "../services/apiClient.js";
import { configureSupabase } from "../services/supabaseService.js";
import { configureMapProvider } from "../services/mapService.js";
import { authService } from "../services/authService.js";
import { clearAllOfflineUserData, loadOfflineItem, saveOfflineItem } from "../services/storageService.js";
import { stepSimulatedTelemetry } from "../services/sensorService.js";
import { showToast } from "../components/toast.js";

const listeners = new Set();

export const state = {
  booting: true,
  loadingFarm: false,
  error: null,
  demoMode: true,
  standaloneDemo: false,
  demoAccounts: [],
  user: null,
  farms: [],
  activeFarm: null,
  cattle: [],
  collars: [],
  collarAssignments: [],
  alerts: [],
  zones: [],
  records: [],
  followups: [],
  team: [],
  auditLogs: [],

  // Navigation & UI state
  route: "overview", // overview | map | fencing | health | repro | herd | diagnostics | reports
  showSetupWizard: false,
  selectedAnimalId: null,
  herdProfileId: null,
  selectedDeviceId: null,
  mobileDrawerOpen: false,
  notifPanelOpen: false,
  userMenuOpen: false,

  // Map view state
  mapLayer: "satellite", // satellite | terrain | street
  mapHeatmap: false,
  mapTrailRange: "none", // none | 24h | 7d | 30d
  mapSearch: "",
  mapGroup: "ALL",
  mapStatus: "ALL",
  telemetryLive: true,
  lastTelemetryTick: new Date().toISOString(),

  // Connectivity & Offline Sync
  simulatedOffline: false,
  browserOnline: typeof navigator !== "undefined" ? navigator.onLine : true,
  reconnecting: false,
  lastSyncAt: null,
  pendingQueue: [],
  syncConflicts: [],
  syncing: false,
};

let telemetryTimer = null;
let networkListenersBound = false;

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notify() {
  listeners.forEach((fn) => fn(state));
}

export function isOffline() {
  return state.simulatedOffline || !state.browserOnline;
}

export function can(permission) {
  return Boolean(state.user && state.user.permissions && state.user.permissions[permission]);
}

function sanitizeUserForOfflineCache(user) {
  if (!user) return null;
  // Never persist passwords, auth tokens, or sensitive credentials in offline storage
  return {
    id: user.id,
    name: user.name,
    role: user.role,
    activeFarmId: user.activeFarmId || null,
    onboardingComplete: Boolean(user.onboardingComplete),
    permissions: user.permissions ? { ...user.permissions } : {},
  };
}

function notifySwClearUserCaches() {
  try {
    if (typeof navigator !== "undefined" && navigator.serviceWorker && navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage({ type: "CLEAR_USER_CACHES" });
    }
  } catch {}
}

async function ensureOfflineOwnerMatches(userId) {
  if (!userId) return;
  const cachedOwner = await loadOfflineItem("cached_user_id", null);
  if (cachedOwner && cachedOwner !== userId) {
    // Account changed — purge prior user's cached farm data & pending edits
    await clearAllOfflineUserData();
    notifySwClearUserCaches();
    state.pendingQueue = [];
    state.syncConflicts = [];
  }
  await saveOfflineItem("cached_user_id", userId);
}

async function persistSnapshot() {
  if (!state.activeFarm || !state.user) return;
  const snapshot = {
    savedAt: new Date().toISOString(),
    userId: state.user.id,
    user: sanitizeUserForOfflineCache(state.user),
    farms: state.farms,
    activeFarm: state.activeFarm,
    cattle: state.cattle,
    collars: state.collars,
    collarAssignments: state.collarAssignments,
    alerts: state.alerts,
    zones: state.zones,
    records: state.records,
    followups: state.followups,
    team: state.team,
    auditLogs: state.auditLogs,
  };
  await saveOfflineItem("cached_user_id", state.user.id);
  await saveOfflineItem("last_snapshot", snapshot);
  await saveOfflineItem("pending_queue", state.pendingQueue);
  await saveOfflineItem("sync_conflicts", state.syncConflicts);
}

function startTelemetryTicker() {
  if (telemetryTimer) clearInterval(telemetryTimer);
  telemetryTimer = setInterval(() => {
    if (!state.user || !state.activeFarm || !state.telemetryLive || state.cattle.length === 0) return;
    state.cattle = stepSimulatedTelemetry(state.cattle);
    state.lastTelemetryTick = new Date().toISOString();
    // Only notify live map or overview lightly via custom event so forms don't lose focus
    window.dispatchEvent(new CustomEvent("hg:telemetry-tick"));
  }, 10000);
}

export async function bootApp() {
  state.booting = true;
  state.error = null;
  state.pendingQueue = (await loadOfflineItem("pending_queue", [])) || [];
  state.syncConflicts = (await loadOfflineItem("sync_conflicts", [])) || [];

  // Honor PWA manifest shortcut hash routes (#map, #devices, #herd, etc.)
  const hashRoute = (typeof location !== "undefined" ? location.hash.replace(/^#/, "") : "").trim();
  if (["overview", "map", "fencing", "health", "repro", "herd", "devices", "diagnostics", "reports"].includes(hashRoute)) {
    state.route = hashRoute;
  }
  notify();

  if (!networkListenersBound) {
    networkListenersBound = true;
    window.addEventListener("online", async () => {
      state.browserOnline = true;
      state.reconnecting = true;
      notify();
      try {
        if (!state.simulatedOffline && state.user) {
          if (state.pendingQueue.length > 0) {
            await syncPendingChanges();
          } else {
            await loadBootstrap(state.activeFarm ? state.activeFarm.id : null);
          }
        }
      } finally {
        state.reconnecting = false;
        notify();
      }
    });
    window.addEventListener("offline", () => {
      state.browserOnline = false;
      state.reconnecting = false;
      notify();
      showToast("Connection lost — HerdGuard switched to offline cached mode.", "warning");
    });
  }

  try {
    const me = await authService.me();
    if (me.supabase) configureSupabase(me.supabase);
    if (me.maps) configureMapProvider(me.maps);
    state.demoMode = Boolean(me.demoMode);
    state.standaloneDemo = Boolean(me.standaloneDemo) || getBackendMode() === "standalone";
    state.demoAccounts = me.demoAccounts || [];
    state.user = me.user || null;
    if (state.user) {
      await ensureOfflineOwnerMatches(state.user.id);
      await loadBootstrap();
    } else {
      // Signed out on server — clear any lingering cached farm snapshot from a prior session
      await clearAllOfflineUserData();
      state.pendingQueue = [];
      state.syncConflicts = [];
    }
  } catch (err) {
    // Attempt offline cached restoration if server unreachable
    const cached = await loadOfflineItem("last_snapshot", null);
    if (cached && cached.user) {
      Object.assign(state, {
        user: cached.user,
        farms: cached.farms || [],
        activeFarm: cached.activeFarm,
        cattle: cached.cattle || [],
        collars: cached.collars || [],
        collarAssignments: cached.collarAssignments || [],
        alerts: cached.alerts || [],
        zones: cached.zones || [],
        records: cached.records || [],
        followups: cached.followups || [],
        team: cached.team || [],
        auditLogs: cached.auditLogs || [],
        lastSyncAt: cached.savedAt,
      });
      showToast("Loaded offline cached farm snapshot.", "warning");
    } else {
      state.error = err.message || "Could not connect to HerdGuard server.";
    }
  } finally {
    state.booting = false;
    startTelemetryTicker();
    notify();
  }
}

export async function loadBootstrap(farmId = null) {
  state.loadingFarm = true;
  notify();
  try {
    const qs = farmId ? `?farmId=${encodeURIComponent(farmId)}` : "";
    const data = await apiRequest(`/api/bootstrap${qs}`);
    if (data.user && data.user.id) {
      await ensureOfflineOwnerMatches(data.user.id);
    }
    state.user = data.user;
    state.farms = data.farms || [];
    state.activeFarm = data.activeFarm || null;
    state.cattle = data.cattle || [];
    state.collars = data.collars || [];
    state.collarAssignments = data.collarAssignments || [];
    state.alerts = data.alerts || [];
    state.zones = data.zones || [];
    state.records = data.records || [];
    state.followups = data.followups || [];
    state.team = data.team || [];
    state.auditLogs = data.auditLogs || [];
    state.demoMode = Boolean(data.demoMode);
    state.lastSyncAt = data.serverTime || new Date().toISOString();
    state.showSetupWizard = !state.activeFarm || !state.user.onboardingComplete;
    state.error = null;
    await persistSnapshot();
  } catch (err) {
    if (err.isOffline) {
      showToast("Offline mode active — displaying cached farm records.", "warning");
    } else {
      state.error = err.message;
      showToast(err.message, "error");
    }
  } finally {
    state.loadingFarm = false;
    notify();
  }
}

export function navigate(route, opts = {}) {
  state.route = route;
  state.mobileDrawerOpen = false;
  state.notifPanelOpen = false;
  state.userMenuOpen = false;
  if (opts.selectedAnimalId !== undefined) {
    state.selectedAnimalId = opts.selectedAnimalId;
  }
  if (opts.herdProfileId !== undefined) {
    state.herdProfileId = opts.herdProfileId;
  }
  notify();
  window.scrollTo({ top: 0, behavior: "instant" });
}

export function locateAnimalOnMap(cattleId) {
  state.selectedAnimalId = cattleId;
  state.route = "map";
  state.mobileDrawerOpen = false;
  state.notifPanelOpen = false;
  notify();
}

export function openAnimalProfile(cattleId) {
  state.herdProfileId = cattleId;
  state.route = "herd";
  state.mobileDrawerOpen = false;
  state.notifPanelOpen = false;
  notify();
}

export function openDeviceDetail(deviceId) {
  state.selectedDeviceId = deviceId;
  state.route = "devices";
  state.mobileDrawerOpen = false;
  state.notifPanelOpen = false;
  notify();
}

export async function selectFarm(farmId) {
  if (isOffline()) {
    showToast("Reconnect to switch farms.", "warning");
    return;
  }
  try {
    await apiRequest(`/api/farms/${encodeURIComponent(farmId)}/select`, { method: "POST" });
    state.selectedAnimalId = null;
    state.herdProfileId = null;
    await loadBootstrap(farmId);
    showToast(`Switched to ${state.activeFarm ? state.activeFarm.name : "farm"}.`);
  } catch (err) {
    showToast(err.message, "error");
  }
}

export async function toggleSimulatedOffline() {
  state.simulatedOffline = !state.simulatedOffline;
  setSimulatedOffline(state.simulatedOffline);
  if (state.simulatedOffline) {
    state.reconnecting = false;
    notify();
    showToast("Offline mode simulated. Edits will queue locally until reconnected.", "warning");
  } else {
    state.reconnecting = true;
    notify();
    showToast("Reconnecting — checking pending sync queue…", "info");
    try {
      if (state.pendingQueue.length > 0) {
        await syncPendingChanges();
      } else {
        await loadBootstrap(state.activeFarm ? state.activeFarm.id : null);
      }
    } finally {
      state.reconnecting = false;
      notify();
    }
  }
}

async function enqueueMutation(mutation) {
  state.pendingQueue = [
    ...state.pendingQueue,
    {
      id: `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      queuedAt: new Date().toISOString(),
      ...mutation,
    },
  ];
  await persistSnapshot();
  notify();
}

/** Offline-aware alert acknowledgement / assignment. */
export async function updateAlert(alertId, patch) {
  const existing = state.alerts.find((a) => a.id === alertId);
  if (!existing) return;

  if (isOffline()) {
    Object.assign(existing, patch, {
      acknowledgedBy: patch.status && patch.status !== "active" ? state.user.name : existing.acknowledgedBy,
      acknowledgedAt: patch.status && patch.status !== "active" ? new Date().toISOString() : existing.acknowledgedAt,
    });
    await enqueueMutation({
      action: "patch_alert",
      targetId: alertId,
      label: `${existing.earTag || ""} ${existing.title}`.trim(),
      expectedVersion: existing.version,
      payload: patch,
    });
    showToast("Saved alert update offline — queued for sync.", "warning");
    return;
  }

  try {
    const res = await apiRequest(`/api/alerts/${encodeURIComponent(alertId)}`, {
      method: "PATCH",
      body: { ...patch, expectedVersion: existing.version },
    });
    state.alerts = state.alerts.map((a) => (a.id === alertId ? res.alert : a));
    await persistSnapshot();
    notify();
    showToast(`Alert marked ${res.alert.status}.`);
  } catch (err) {
    showToast(err.message, "error");
    throw err;
  }
}

/** Offline-aware animal profile update. */
export async function updateAnimal(cattleId, patch) {
  const existing = state.cattle.find((c) => c.id === cattleId);
  if (!existing) return;

  if (isOffline()) {
    Object.assign(existing, patch, { updatedAt: new Date().toISOString() });
    await enqueueMutation({
      action: "patch_cattle",
      targetId: cattleId,
      label: `${existing.earTag} ${existing.name}`,
      expectedVersion: existing.version,
      payload: patch,
    });
    showToast(`Saved edits to ${existing.earTag} ${existing.name} offline — waiting to sync.`, "warning");
    return existing;
  }

  const res = await apiRequest(`/api/cattle/${encodeURIComponent(cattleId)}`, {
    method: "PATCH",
    body: { ...patch, expectedVersion: existing.version },
  });
  state.cattle = state.cattle.map((c) => (c.id === cattleId ? res.animal : c));
  await persistSnapshot();
  notify();
  showToast(`Updated ${res.animal.earTag} ${res.animal.name}.`);
  return res.animal;
}

/** Offline-aware health / breeding / daily record creation. */
export async function createRecord(payload) {
  const cow = state.cattle.find((c) => c.id === payload.cattleId);
  if (isOffline()) {
    const tempRec = {
      id: `offline-rec-${Date.now()}`,
      farmId: state.activeFarm.id,
      cattleId: payload.cattleId,
      earTag: cow ? cow.earTag : "",
      animalName: cow ? cow.name : "",
      recordType: payload.recordType,
      title: payload.title,
      details: payload.details || "",
      medication: payload.medication || "",
      dosage: payload.dosage || "",
      milkWithdrawalDays: Number(payload.milkWithdrawalDays || 0),
      meatWithdrawalDays: Number(payload.meatWithdrawalDays || 0),
      milkWithdrawalUntil: "",
      meatWithdrawalUntil: "",
      milkYieldL: payload.milkYieldL ? Number(payload.milkYieldL) : null,
      sireId: payload.sireId || "",
      pregResult: payload.pregResult || "",
      expectedDueDate: payload.expectedDueDate || "",
      recordedBy: state.user.name + " (Queued offline)",
      recordedRole: state.user.role,
      recordedAt: new Date().toISOString(),
      version: 1,
    };
    state.records = [tempRec, ...state.records];
    await enqueueMutation({
      action: "create_record",
      targetId: payload.cattleId,
      label: `${cow ? cow.earTag : ""} · ${payload.title}`,
      payload,
    });
    showToast("Record saved offline — queued for sync when reconnected.", "warning");
    return tempRec;
  }

  const res = await apiRequest("/api/records", { method: "POST", body: payload });
  await loadBootstrap(state.activeFarm.id);
  showToast(`Saved ${payload.recordType.replace("_", " ")} record for ${res.record.earTag}.`);
  return res.record;
}

export async function createFollowup(payload) {
  if (isOffline()) {
    showToast("Reconnect to assign team follow-ups.", "warning");
    return null;
  }
  const res = await apiRequest("/api/followups", {
    method: "POST",
    body: { ...payload, farmId: state.activeFarm.id },
  });
  await loadBootstrap(state.activeFarm.id);
  showToast(`Follow-up assigned to ${res.followup.assignedTo}.`);
  return res.followup;
}

export async function syncPendingChanges() {
  if (isOffline() || state.syncing) return;
  if (state.pendingQueue.length === 0) {
    await loadBootstrap(state.activeFarm ? state.activeFarm.id : null);
    showToast("All records are already up to date.");
    return;
  }
  state.syncing = true;
  notify();
  try {
    const res = await apiRequest("/api/sync", {
      method: "POST",
      body: { mutations: state.pendingQueue },
    });
    const appliedIds = new Set((res.applied || []).map((a) => a.mutationId));
    const conflictIds = new Set((res.conflicts || []).map((c) => c.mutationId));
    const errIds = new Set((res.errors || []).map((e) => e.mutationId));

    // Merge newly discovered conflicts into syncConflicts
    if (res.conflicts && res.conflicts.length > 0) {
      const existingIds = new Set(state.syncConflicts.map((c) => c.mutationId));
      const fresh = res.conflicts.filter((c) => !existingIds.has(c.mutationId));
      state.syncConflicts = [...state.syncConflicts, ...fresh];
    }

    // Remove applied, conflicted (moved to conflict review), or invalid errors from pending queue
    state.pendingQueue = state.pendingQueue.filter(
      (m) => !appliedIds.has(m.id) && !conflictIds.has(m.id) && !errIds.has(m.id)
    );
    state.lastSyncAt = res.serverTime || new Date().toISOString();
    await persistSnapshot();
    await loadBootstrap(state.activeFarm ? state.activeFarm.id : null);

    if (res.conflicts && res.conflicts.length > 0) {
      showToast(`Synced ${appliedIds.size} change(s). ${res.conflicts.length} conflict(s) need review in Offline & Diagnostics.`, "warning", 6000);
    } else if (res.errors && res.errors.length > 0) {
      showToast(`Synced ${appliedIds.size} change(s); ${res.errors.length} failed: ${res.errors[0].error}`, "error", 6000);
    } else {
      showToast(`Synced ${appliedIds.size} offline change(s) successfully.`);
    }
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    state.syncing = false;
    notify();
  }
}

export async function resolveSyncConflict(mutationId, strategy, customPayload = null) {
  const conflict = state.syncConflicts.find((c) => c.mutationId === mutationId);
  if (!conflict) return;
  if (strategy === "server") {
    state.syncConflicts = state.syncConflicts.filter((c) => c.mutationId !== mutationId);
    await persistSnapshot();
    await loadBootstrap(state.activeFarm.id);
    showToast(`Kept server version for ${conflict.label}.`);
    return;
  }
  const payloadToApply = strategy === "merge" && customPayload ? customPayload : conflict.localPayload;
  try {
    await apiRequest("/api/sync", {
      method: "POST",
      body: {
        mutations: [
          {
            id: mutationId,
            action: conflict.action,
            targetId: conflict.targetId,
            payload: payloadToApply,
            force: true,
          },
        ],
      },
    });
    state.syncConflicts = state.syncConflicts.filter((c) => c.mutationId !== mutationId);
    await persistSnapshot();
    await loadBootstrap(state.activeFarm.id);
    showToast(`Resolved conflict for ${conflict.label} (${strategy === "merge" ? "Merged" : "Kept local"}).`);
  } catch (err) {
    showToast(err.message, "error");
  }
}

export async function logoutUser() {
  try {
    if (!isOffline()) {
      await authService.logout();
    }
  } catch {}
  // Clear all cached farm data, pending sync edits, and user caches on sign-out
  await clearAllOfflineUserData();
  notifySwClearUserCaches();
  state.user = null;
  state.activeFarm = null;
  state.farms = [];
  state.cattle = [];
  state.collars = [];
  state.collarAssignments = [];
  state.alerts = [];
  state.zones = [];
  state.records = [];
  state.followups = [];
  state.team = [];
  state.auditLogs = [];
  state.pendingQueue = [];
  state.syncConflicts = [];
  state.lastSyncAt = null;
  state.selectedAnimalId = null;
  state.herdProfileId = null;
  state.selectedDeviceId = null;
  state.showSetupWizard = false;
  state.userMenuOpen = false;
  state.notifPanelOpen = false;
  state.mobileDrawerOpen = false;
  notify();
  showToast("Signed out safely and cleared cached farm data from this device.");
}
