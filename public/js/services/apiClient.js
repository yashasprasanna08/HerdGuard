/** HTTP API client with clean error normalization and simulated-offline support. */

let simulatedOffline = false;

export function setSimulatedOffline(flag) {
  simulatedOffline = Boolean(flag);
}

export function isEffectivelyOffline() {
  return simulatedOffline || (typeof navigator !== "undefined" && navigator.onLine === false);
}

export class ApiClientError extends Error {
  constructor(message, status = 0, data = null) {
    super(message);
    this.status = status;
    this.data = data;
    this.isOffline = status === 0;
  }
}

export async function apiRequest(path, { method = "GET", body = null } = {}) {
  if (isEffectivelyOffline()) {
    throw new ApiClientError("You are currently offline.", 0, { offline: true });
  }
  const opts = {
    method,
    credentials: "same-origin",
    headers: { Accept: "application/json" },
  };
  if (body !== null) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, opts);
  } catch {
    throw new ApiClientError("Unable to reach the HerdGuard server. Working from cached offline data.", 0, { offline: true });
  }
  let data = null;
  const ctype = res.headers.get("content-type") || "";
  if (ctype.includes("application/json")) {
    try {
      data = await res.json();
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    throw new ApiClientError((data && data.error) || `Request failed (${res.status})`, res.status, data);
  }
  return data;
}
