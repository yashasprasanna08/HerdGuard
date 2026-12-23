/** Localized formatting, unit conversion (metric/imperial), and safe HTML escaping utilities.
 * Formats dates, times, relative times, numbers, and units using the active display locale
 * while keeping user measurement unit preferences completely independent from display language.
 */

import { getLocaleBcp47, t } from "../i18n/index.js";

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatNumber(value, opts = {}) {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value ?? "");
  try {
    return new Intl.NumberFormat(getLocaleBcp47(), opts).format(n);
  } catch {
    return String(n);
  }
}

export function formatRelativeTime(isoString) {
  if (!isoString) return t("common.never");
  const ts = Date.parse(isoString);
  if (Number.isNaN(ts)) return isoString;
  const diffSec = Math.round((Date.now() - ts) / 1000);
  if (Math.abs(diffSec) < 45) return t("common.justNow");
  const mins = Math.round(diffSec / 60);
  const hrs = Math.round(mins / 60);
  const days = Math.round(hrs / 24);

  try {
    if (typeof Intl !== "undefined" && Intl.RelativeTimeFormat) {
      const rtf = new Intl.RelativeTimeFormat(getLocaleBcp47(), { numeric: "auto", style: "short" });
      if (Math.abs(mins) < 60) return rtf.format(-mins, "minute");
      if (Math.abs(hrs) < 24) return rtf.format(-hrs, "hour");
      return rtf.format(-days, "day");
    }
  } catch {}

  if (mins < 60) return `${mins}m ago`;
  if (hrs < 24) return `${hrs}h ago`;
  return `${days}d ago`;
}

export function formatDateTime(isoString) {
  if (!isoString) return "—";
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  try {
    return new Intl.DateTimeFormat(getLocaleBcp47(), {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);
  } catch {
    return d.toLocaleString();
  }
}

export function formatDate(dateStr) {
  if (!dateStr) return "—";
  const d = new Date(dateStr.length === 10 ? `${dateStr}T12:00:00Z` : dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  try {
    return new Intl.DateTimeFormat(getLocaleBcp47(), {
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(d);
  } catch {
    return d.toLocaleDateString();
  }
}

export function daysUntil(dateStr) {
  if (!dateStr) return null;
  const target = new Date(dateStr.length === 10 ? `${dateStr}T23:59:59Z` : dateStr);
  if (Number.isNaN(target.getTime())) return null;
  return Math.ceil((target.getTime() - Date.now()) / 86400000);
}

export function formatWeight(kg, units = "metric") {
  const n = Number(kg || 0);
  if (units === "imperial") return `${formatNumber(Math.round(n * 2.20462))} ${t("unit.lb")}`;
  return `${formatNumber(Math.round(n))} ${t("unit.kg")}`;
}

export function formatMilk(liters, units = "metric") {
  const n = Number(liters || 0);
  if (units === "imperial") {
    return `${formatNumber(n * 0.264172, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ${t("unit.gal")}`;
  }
  return `${formatNumber(n, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ${t("unit.l")}`;
}

export function formatSpeed(kmh, units = "metric") {
  const n = Number(kmh || 0);
  if (units === "imperial") {
    return `${formatNumber(n * 0.621371, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ${t("unit.mph")}`;
  }
  return `${formatNumber(n, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ${t("unit.kmh")}`;
}

export function formatDistance(meters, units = "metric") {
  const m = Number(meters || 0);
  if (units === "imperial") {
    const feet = m * 3.28084;
    if (feet >= 2640) {
      return `${formatNumber(m / 1609.344, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${t("unit.mi")}`;
    }
    return `${formatNumber(Math.round(feet))} ${t("unit.ft")}`;
  }
  if (m >= 1000) {
    return `${formatNumber(m / 1000, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${t("unit.km")}`;
  }
  return `${formatNumber(Math.round(m))} ${t("unit.m")}`;
}

export function formatArea(ha, units = "metric") {
  const n = Number(ha || 0);
  if (units === "imperial") {
    return `${formatNumber(n * 2.47105, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ${t("unit.ac")}`;
  }
  return `${formatNumber(n, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ${t("unit.ha")}`;
}

export function formatTemp(celsius, units = "metric") {
  const c = Number(celsius || 0);
  if (units === "imperial") return `${formatNumber(Math.round((c * 9) / 5 + 32))}°F`;
  return `${formatNumber(c, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}°C`;
}

export function formatAge(months) {
  const m = Number(months || 0);
  const yrs = Math.floor(m / 12);
  const rem = m % 12;
  if (yrs === 0) return `${formatNumber(rem)} ${t("unit.mo")}`;
  if (rem === 0) return `${formatNumber(yrs)} ${t("unit.yr")}`;
  return `${formatNumber(yrs)} ${t("unit.yr")} ${formatNumber(rem)} ${t("unit.mo")}`;
}

export function roleLabel(role) {
  if (role === "owner") return t("role.owner");
  if (role === "vet") return t("role.vet");
  return t("role.worker");
}

/** Display localized label for standard herd groups without altering stored DB group strings. */
export function groupLabel(groupName) {
  if (groupName === "Lactating Cows") return t("group.lactating");
  if (groupName === "Dry Cows") return t("group.dry");
  if (groupName === "Heifers") return t("group.heifers");
  if (groupName === "Sick Pen") return t("group.sickPen");
  return groupName || "";
}

export function statusBadge(status) {
  if (status === "alert") return `<span class="badge badge-critical">${escapeHtml(t("status.alert"))}</span>`;
  if (status === "attention") return `<span class="badge badge-warning">${escapeHtml(t("status.attention"))}</span>`;
  if (status === "offline") return `<span class="badge badge-neutral">${escapeHtml(t("status.offline"))}</span>`;
  return `<span class="badge badge-ok">${escapeHtml(t("status.healthy"))}</span>`;
}

export function severityBadge(severity) {
  if (severity === "critical") return `<span class="badge badge-critical">${escapeHtml(t("severity.critical"))}</span>`;
  if (severity === "warning") return `<span class="badge badge-warning">${escapeHtml(t("severity.warning"))}</span>`;
  return `<span class="badge badge-info">${escapeHtml(t("severity.info"))}</span>`;
}
