/** Progressive Web App (PWA) installation & Service Worker lifecycle service.
 *
 * - Captures beforeinstallprompt cleanly for supported Chromium browsers
 * - Detects standalone installed state, secure HTTPS context, and browser menu-install flows
 * - Registers ./sw.js and tracks Service Worker readiness & waiting updates
 * - Clearly frames HerdGuard as an installable Progressive Web App (not a native store app)
 */

const listeners = new Set();

const pwaState = {
  initialized: false,
  deferredPrompt: null,
  isInstalled: false,
  isSecureContext: typeof window !== "undefined" ? Boolean(window.isSecureContext) : true,
  swStatus: "idle", // idle | ready | update_waiting | unsupported | error
  swWaitingWorker: null,
  platform: "other",
};

function emit() {
  const snap = getPwaState();
  listeners.forEach((fn) => {
    try {
      fn(snap);
    } catch {}
  });
}

function detectPlatform() {
  if (typeof navigator === "undefined") return "other";
  const ua = navigator.userAgent || "";
  const isIOS =
    /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === "MacIntel" && (navigator.maxTouchPoints || 0) > 1);
  const isAndroid = /Android/i.test(ua);
  const isFirefox = /Firefox|FxiOS/i.test(ua);
  const isEdge = /Edg|EdgA|EdgiOS/i.test(ua);
  const isChrome = /Chrome|CriOS/i.test(ua) && !isEdge;
  const isSafari = /Safari/i.test(ua) && !isChrome && !isEdge && !isFirefox;

  if (isIOS && isSafari) return "ios_safari";
  if (isIOS) return "ios_other";
  if (isAndroid && isFirefox) return "android_firefox";
  if (isAndroid) return "android_chromium";
  if (isSafari) return "desktop_safari";
  if (isFirefox) return "desktop_firefox";
  if (isChrome || isEdge) return "desktop_chromium";
  return "other";
}

function checkStandalone() {
  if (typeof window === "undefined") return false;
  try {
    if (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) {
      return true;
    }
    if (window.navigator && window.navigator.standalone === true) {
      return true;
    }
  } catch {}
  return false;
}

export function onPwaChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getPwaState() {
  return {
    isInstalled: pwaState.isInstalled,
    canPromptInstall: Boolean(pwaState.deferredPrompt) && !pwaState.isInstalled,
    isSecureContext: pwaState.isSecureContext,
    swStatus: pwaState.swStatus,
    hasUpdate: pwaState.swStatus === "update_waiting" && Boolean(pwaState.swWaitingWorker),
    platform: pwaState.platform,
  };
}

export function initPwa() {
  if (pwaState.initialized || typeof window === "undefined") return;
  pwaState.initialized = true;
  pwaState.platform = detectPlatform();
  pwaState.isInstalled = checkStandalone();
  pwaState.isSecureContext = Boolean(window.isSecureContext);

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    pwaState.deferredPrompt = e;
    emit();
  });

  window.addEventListener("appinstalled", () => {
    pwaState.deferredPrompt = null;
    pwaState.isInstalled = true;
    emit();
  });

  if (window.matchMedia) {
    const mq = window.matchMedia("(display-mode: standalone)");
    const onMq = (ev) => {
      pwaState.isInstalled = Boolean(ev.matches) || checkStandalone();
      if (pwaState.isInstalled) pwaState.deferredPrompt = null;
      emit();
    };
    if (mq.addEventListener) mq.addEventListener("change", onMq);
  }

  if ("serviceWorker" in navigator) {
    const registerSw = async () => {
      try {
        const reg = await navigator.serviceWorker.register("./sw.js", { scope: "./" });
        pwaState.swStatus = reg.waiting ? "update_waiting" : "ready";
        pwaState.swWaitingWorker = reg.waiting || null;
        emit();

        reg.addEventListener("updatefound", () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener("statechange", () => {
            if (installing.state === "installed" && navigator.serviceWorker.controller) {
              pwaState.swStatus = "update_waiting";
              pwaState.swWaitingWorker = installing;
              emit();
            }
          });
        });
      } catch {
        pwaState.swStatus = "error";
        emit();
      }
    };

    if (document.readyState === "complete") {
      registerSw();
    } else {
      window.addEventListener("load", registerSw, { once: true });
    }
  } else {
    pwaState.swStatus = "unsupported";
    emit();
  }
}

export async function promptNativePwaInstall() {
  if (!pwaState.deferredPrompt) {
    return { outcome: "unavailable" };
  }
  const promptEv = pwaState.deferredPrompt;
  pwaState.deferredPrompt = null;
  emit();
  try {
    await promptEv.prompt();
    const choice = await promptEv.userChoice;
    if (choice && choice.outcome === "accepted") {
      pwaState.isInstalled = true;
    }
    emit();
    return { outcome: (choice && choice.outcome) || "dismissed" };
  } catch {
    emit();
    return { outcome: "unavailable" };
  }
}

export function applyServiceWorkerUpdate() {
  if (pwaState.swWaitingWorker) {
    pwaState.swWaitingWorker.postMessage({ type: "SKIP_WAITING" });
    window.location.reload();
  }
}

/** Browser-tailored menu instructions when the browser does not expose beforeinstallprompt. */
export function getManualInstallGuide(platform = pwaState.platform) {
  if (platform === "ios_safari") {
    return {
      browserLabel: "Safari on iPhone / iPad",
      steps: [
        "Tap the Share button (square with upward arrow) in Safari’s toolbar.",
        "Scroll down the share sheet and tap “Add to Home Screen”.",
        "Confirm the name “HerdGuard” and tap “Add” to install it as a standalone web app.",
      ],
    };
  }
  if (platform === "ios_other") {
    return {
      browserLabel: "iOS Browser (Chrome / Firefox / Edge)",
      steps: [
        "On iPhone and iPad, tap the Share icon and choose “Add to Home Screen” (or open this site in Safari if the option is hidden).",
        "Tap “Add” to place HerdGuard on your home screen.",
      ],
    };
  }
  if (platform === "desktop_safari") {
    return {
      browserLabel: "Safari on macOS",
      steps: [
        "Open the Safari menu bar and choose File → “Add to Dock…” (or click the Share button → Add to Dock).",
        "Click “Add” to run HerdGuard in its own app window.",
      ],
    };
  }
  if (platform === "android_firefox") {
    return {
      browserLabel: "Firefox on Android",
      steps: [
        "Tap the three-dot menu (⋮) in Firefox.",
        "Tap “Install” (or “Add to Home screen”).",
        "Confirm to add HerdGuard to your phone’s home screen.",
      ],
    };
  }
  if (platform === "android_chromium") {
    return {
      browserLabel: "Chrome / Edge / Samsung Internet on Android",
      steps: [
        "Tap the browser menu (⋮) in the upper-right corner.",
        "Tap “Install app” or “Add to Home screen”.",
        "Confirm “Install” to launch HerdGuard in full-screen standalone mode.",
      ],
    };
  }
  if (platform === "desktop_firefox") {
    return {
      browserLabel: "Firefox on Desktop",
      steps: [
        "Firefox desktop does not include a built-in one-click PWA installer on all operating systems.",
        "For standalone desktop installation, open HerdGuard in Chrome or Microsoft Edge over HTTPS and click the Install icon in the address bar.",
      ],
    };
  }
  return {
    browserLabel: "Chrome / Edge / Chromium Desktop",
    steps: [
      "Look for the Install App icon (monitor with downward arrow) at the right end of your browser’s address bar.",
      "Or open the browser menu (⋮) → “Cast, save, and share” / “Apps” → “Install HerdGuard”.",
      "Click “Install” to run HerdGuard in a dedicated standalone window.",
    ],
  };
}
