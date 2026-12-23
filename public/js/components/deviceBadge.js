/** Reusable device connection status badges and data-freshness indicators
 * rendered consistently wherever GPS collar or sensor readings appear across HerdGuard.
 */

import { escapeHtml, formatRelativeTime } from "../utils/format.js";
import { t } from "../i18n/index.js";

export const DEVICE_STATE_META = {
  available: { label: "Available", badge: "badge-info", dot: "#1D5A6E", summary: "Discovered / ready to pair" },
  connecting: { label: "Connecting…", badge: "badge-info", dot: "#1D5A6E", summary: "Handshake in progress" },
  connected: { label: "Connected", badge: "badge-ok", dot: "#1E6B45", summary: "Reporting on schedule" },
  offline: { label: "Offline", badge: "badge-critical", dot: "#B42318", summary: "No recent heartbeat" },
  low_battery: { label: "Low Battery", badge: "badge-warning", dot: "#B4690E", summary: "Battery ≤ 20% — check solar" },
  needs_attention: { label: "Needs Attention", badge: "badge-critical", dot: "#B42318", summary: "Tamper, signal, or sensor fault" },
  unassigned: { label: "Unassigned", badge: "badge-neutral", dot: "#56675D", summary: "Paired spare — no animal assigned" },
};

export function getEffectiveDeviceState(collar) {
  if (!collar) return "offline";
  if (collar.connectionStatus && DEVICE_STATE_META[collar.connectionStatus]) {
    return collar.connectionStatus;
  }
  if (!collar.online) return "offline";
  if (!collar.cattleId) return "unassigned";
  if (Number(collar.batteryPct) <= 20) return "low_battery";
  return "connected";
}

export function renderDeviceStateBadge(collar) {
  const st = getEffectiveDeviceState(collar);
  const meta = DEVICE_STATE_META[st] || DEVICE_STATE_META.connected;
  const label = t(`device.state.${st}`);
  const simSuffix = collar && collar.isSimulated !== false && st === "connected" ? ` (${t("demo.badge")})` : "";
  return `<span class="badge ${meta.badge}"><span style="width:7px;height:7px;border-radius:50%;background:${meta.dot};display:inline-block;"></span>${escapeHtml(label)}${escapeHtml(simSuffix)}</span>`;
}

export function getDataFreshnessInfo(timestampIso) {
  if (!timestampIso) return { label: t("device.noUpdates"), stale: true, badge: "badge-critical" };
  const ageMin = Math.max(0, Math.round((Date.now() - Date.parse(timestampIso)) / 60000));
  if (Number.isNaN(ageMin)) return { label: "—", stale: true, badge: "badge-neutral" };
  if (ageMin <= 20) return { label: t("device.fresh", { time: formatRelativeTime(timestampIso) }), stale: false, badge: "badge-ok" };
  if (ageMin <= 90) return { label: t("device.delayed", { time: formatRelativeTime(timestampIso) }), stale: false, badge: "badge-warning" };
  return { label: t("device.stale", { time: formatRelativeTime(timestampIso) }), stale: true, badge: "badge-critical" };
}

/** Compact strip showing collar ID, connection status, data freshness, and honest demo label. */
export function renderDeviceFreshnessStrip(collar, { compact = false } = {}) {
  if (!collar) {
    return `
      <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:0.8rem;">
        <span class="badge badge-neutral">${escapeHtml(t("device.noCollar"))}</span>
      </div>
    `;
  }
  const fresh = getDataFreshnessInfo(collar.lastLocationAt || collar.lastHeartbeat);
  return `
    <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:0.8rem;">
      ${renderDeviceStateBadge(collar)}
      <span class="badge ${fresh.badge}">${escapeHtml(fresh.label)}</span>
      ${!compact ? `<span class="badge badge-neutral tabular">${escapeHtml(collar.id)} · ${collar.batteryPct}%</span>` : ""}
      ${collar.isSimulated !== false ? `<span class="badge badge-demo">${escapeHtml(t("demo.badge"))}</span>` : `<span class="badge badge-ok">Live</span>`}
    </div>
  `;
}
