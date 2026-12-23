/** Formatting, unit conversion (metric/imperial), and safe HTML escaping utilities. */

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatRelativeTime(isoString) {
  if (!isoString) return "Never";
  const ts = Date.parse(isoString);
  if (Number.isNaN(ts)) return isoString;
  const diffSec = Math.round((Date.now() - ts) / 1000);
  if (diffSec < 45) return "Just now";
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  return `${days}d ago`;
}

export function formatDateTime(isoString) {
  if (!isoString) return "—";
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatDate(dateStr) {
  if (!dateStr) return "—";
  const d = new Date(dateStr.length === 10 ? `${dateStr}T12:00:00Z` : dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function daysUntil(dateStr) {
  if (!dateStr) return null;
  const target = new Date(dateStr.length === 10 ? `${dateStr}T23:59:59Z` : dateStr);
  if (Number.isNaN(target.getTime())) return null;
  return Math.ceil((target.getTime() - Date.now()) / 86400000);
}

export function formatWeight(kg, units = "metric") {
  const n = Number(kg || 0);
  if (units === "imperial") return `${Math.round(n * 2.20462)} lb`;
  return `${Math.round(n)} kg`;
}

export function formatMilk(liters, units = "metric") {
  const n = Number(liters || 0);
  if (units === "imperial") return `${(n * 0.264172).toFixed(1)} gal`;
  return `${n.toFixed(1)} L`;
}

export function formatSpeed(kmh, units = "metric") {
  const n = Number(kmh || 0);
  if (units === "imperial") return `${(n * 0.621371).toFixed(1)} mph`;
  return `${n.toFixed(1)} km/h`;
}

export function formatDistance(meters, units = "metric") {
  const m = Number(meters || 0);
  if (units === "imperial") {
    const feet = m * 3.28084;
    if (feet >= 2640) return `${(m / 1609.344).toFixed(2)} mi`;
    return `${Math.round(feet)} ft`;
  }
  if (m >= 1000) return `${(m / 1000).toFixed(2)} km`;
  return `${Math.round(m)} m`;
}

export function formatArea(ha, units = "metric") {
  const n = Number(ha || 0);
  if (units === "imperial") return `${(n * 2.47105).toFixed(1)} ac`;
  return `${n.toFixed(1)} ha`;
}

export function formatTemp(celsius, units = "metric") {
  const c = Number(celsius || 0);
  if (units === "imperial") return `${Math.round((c * 9) / 5 + 32)}°F`;
  return `${c.toFixed(1)}°C`;
}

export function formatAge(months) {
  const m = Number(months || 0);
  const yrs = Math.floor(m / 12);
  const rem = m % 12;
  if (yrs === 0) return `${rem} mo`;
  if (rem === 0) return `${yrs} yr`;
  return `${yrs} yr ${rem} mo`;
}

export function roleLabel(role) {
  if (role === "owner") return "Owner";
  if (role === "vet") return "Veterinarian";
  return "Farm Worker";
}

export function statusBadge(status) {
  if (status === "alert") return `<span class="badge badge-critical">Alert</span>`;
  if (status === "attention") return `<span class="badge badge-warning">Attention</span>`;
  if (status === "offline") return `<span class="badge badge-neutral">Offline</span>`;
  return `<span class="badge badge-ok">Healthy</span>`;
}

export function severityBadge(severity) {
  if (severity === "critical") return `<span class="badge badge-critical">Critical</span>`;
  if (severity === "warning") return `<span class="badge badge-warning">Warning</span>`;
  return `<span class="badge badge-info">Info</span>`;
}
