const CACHE_NAME = "herdguard-shell-v6";
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.json",
  "./styles/tokens.css",
  "./styles/base.css",
  "./styles/app.css",
  "./js/main.js",
  "./js/i18n/index.js",
  "./js/i18n/locales/en.js",
  "./js/i18n/locales/kn.js",
  "./js/i18n/locales/ar.js",
  "./js/state/store.js",
  "./js/services/apiClient.js",
  "./js/services/authService.js",
  "./js/services/localDemoApi.js",
  "./js/services/supabaseService.js",
  "./js/services/deviceProviderService.js",
  "./js/services/mapService.js",
  "./js/services/navigationService.js",
  "./js/services/notificationService.js",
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

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.pathname.includes("/api/")) {
    return;
  }
  if (url.origin !== self.location.origin) {
    return;
  }
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(event.request, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(event.request).then((hit) => hit || caches.match("./index.html")))
  );
});
