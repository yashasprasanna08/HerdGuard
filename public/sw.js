/** HerdGuard HTTPS-ready Service Worker.
 *
 * Security & offline contract:
 * - Precaches the static app shell & PWA icons for instant offline startup.
 * - NEVER caches /api/*, auth endpoints, Authorization-bearing requests,
 *   passwords, tokens, or responses marked Cache-Control: no-store / private.
 * - Supports CLEAR_USER_CACHES messages on sign-out or account change.
 */

const CACHE_NAME = "herdguard-shell-v11";
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.json",
  "./icons/logo.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon-180.png",
  "./styles/tokens.css",
  "./styles/base.css",
  "./styles/app.css",
  "./js/main.js",
  "./js/i18n/index.js",
  "./js/i18n/locales/en.js",
  "./js/i18n/locales/kn.js",
  "./js/state/store.js",
  "./js/services/apiClient.js",
  "./js/services/authService.js",
  "./js/services/localDemoApi.js",
  "./js/services/supabaseService.js",
  "./js/services/deviceProviderService.js",
  "./js/services/mapService.js",
  "./js/services/navigationService.js",
  "./js/services/notificationService.js",
  "./js/services/pwaService.js",
  "./js/services/sensorService.js",
  "./js/services/storageService.js",
  "./js/utils/clientExport.js",
  "./js/utils/format.js",
  "./js/utils/cowArt.js",
  "./js/components/modal.js",
  "./js/components/toast.js",
  "./js/components/shell.js",
  "./js/components/liveMap.js",
  "./js/components/findCowModal.js",
  "./js/components/navigateAnimalModal.js",
  "./js/components/installModal.js",
  "./js/components/animalDrawer.js",
  "./js/components/deviceBadge.js",
  "./js/views/authView.js",
  "./js/views/setupView.js",
  "./js/views/overviewView.js",
  "./js/views/mapView.js",
  "./js/views/fencingView.js",
  "./js/views/healthView.js",
  "./js/views/reproView.js",
  "./js/views/herdView.js",
  "./js/views/devicesView.js",
  "./js/views/diagnosticsView.js",
  "./js/views/reportsTeamView.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type === "SKIP_WAITING") {
    self.skipWaiting();
    return;
  }
  if (data.type === "CLEAR_USER_CACHES") {
    event.waitUntil(
      caches.keys().then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
    );
  }
});

function isSensitiveOrDynamicRequest(request, url) {
  if (request.method !== "GET") return true;
  if (url.origin !== self.location.origin) return true;
  if (url.pathname.includes("/api/") || url.pathname.includes("/auth/")) return true;
  if (request.headers && request.headers.has("authorization")) return true;
  return false;
}

function isResponseCacheable(res) {
  if (!res || res.status !== 200 || res.type !== "basic") return false;
  const cc = (res.headers.get("cache-control") || "").toLowerCase();
  if (cc.includes("no-store") || cc.includes("private")) return false;
  if (res.headers.has("set-cookie")) return false;
  return true;
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (isSensitiveOrDynamicRequest(event.request, url)) {
    return;
  }

  // Navigation requests: network-first with cached app shell fallback for offline launches
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          if (isResponseCacheable(res)) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put("./index.html", clone)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match("./index.html"))
    );
    return;
  }

  // Static app-shell assets: network-first with immediate offline cache fallback
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (isResponseCacheable(res)) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(event.request, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(event.request).then((hit) => hit || caches.match("./index.html")))
  );
});
