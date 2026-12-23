/** HTTP API client with automatic static-deployment fallback, retry on transient
 * cold-start failures, and simulated-offline support.
 */

import { handleLocalDemoRequest } from "./localDemoApi.js";
import { handleSupabaseRequest, hasActiveSupabaseSession } from "./supabaseService.js";

let simulatedOffline = false;
let backendMode = "unknown"; // unknown | server | standalone

export function setSimulatedOffline(flag) {
  simulatedOffline = Boolean(flag);
}

export function getBackendMode() {
  return backendMode;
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

async function fetchWithTimeout(url, opts, timeoutMs = 12000) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetch(url, controller ? { ...opts, signal: controller.signal } : opts);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function normalizeError(err) {
  if (err instanceof ApiClientError) return err;
  return new ApiClientError(err.message || "Request failed.", err.status || 500, err.data || null);
}

export async function apiRequest(path, { method = "GET", body = null } = {}) {
  if (isEffectivelyOffline()) {
    throw new ApiClientError("You are currently offline.", 0, { offline: true });
  }

  if (backendMode === "standalone") {
    try {
      // When on static hosting: real Supabase Auth sessions route to Supabase Postgres;
      // one-click Demo Role sessions route cleanly to localDemoApi.
      const useSupabase =
        hasActiveSupabaseSession() ||
        (method === "POST" && (path === "/api/auth/register" || path === "/api/auth/login"));
      if (useSupabase && path !== "/api/auth/demo-login") {
        try {
          return await handleSupabaseRequest(path, { method, body });
        } catch (sbErr) {
          // If user hasn't signed up in Supabase yet or route isn't mapped, fall back cleanly on 404
          if (sbErr.status !== 404) throw sbErr;
        }
      }
      return await handleLocalDemoRequest(path, { method, body });
    } catch (err) {
      throw normalizeError(err);
    }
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

  let res = null;
  let lastNetworkErr = null;
  const maxAttempts = backendMode === "server" ? 2 : 1;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      res = await fetchWithTimeout(path, opts);
      lastNetworkErr = null;
      if (res.status >= 502 && res.status <= 504 && attempt + 1 < maxAttempts) {
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }
      break;
    } catch (err) {
      lastNetworkErr = err;
      if (attempt + 1 < maxAttempts) {
        await new Promise((r) => setTimeout(r, 400));
      }
    }
  }

  if (lastNetworkErr || !res) {
    // If initial probe fails while browser is online (static host / no backend server),
    // seamlessly run the built-in browser demo backend instead of locking on Connection Issue.
    if (backendMode === "unknown") {
      backendMode = "standalone";
      try {
        return await handleLocalDemoRequest(path, { method, body });
      } catch (err) {
        throw normalizeError(err);
      }
    }
    throw new ApiClientError("Unable to reach the HerdGuard server. Working from cached offline data.", 0, { offline: true });
  }

  const ctype = (res.headers.get("content-type") || "").toLowerCase();
  const isJson = ctype.includes("application/json");
  let data = null;
  if (isJson) {
    try {
      data = await res.json();
    } catch {
      data = null;
    }
  }

  // Detect static hosting (SPA HTML rewrite returning 200 text/html, or 404/405/502/503 without JSON API)
  const missingStaticBackend =
    backendMode === "unknown" &&
    (!isJson || data === null || res.status === 404 || res.status === 405 || res.status >= 500);

  if (missingStaticBackend) {
    backendMode = "standalone";
    try {
      return await handleLocalDemoRequest(path, { method, body });
    } catch (err) {
      throw normalizeError(err);
    }
  }

  if (isJson && data !== null) {
    backendMode = "server";
  }

  if (!res.ok) {
    throw new ApiClientError((data && data.error) || `Request failed (${res.status})`, res.status, data);
  }
  return data;
}
