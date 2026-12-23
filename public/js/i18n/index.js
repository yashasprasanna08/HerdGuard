/** HerdGuard Localization (i18n) Engine:
 * - Organized language packs under ./locales/ (English, Kannada, Arabic RTL)
 * - Auto-detects browser/device language on first run with honest fallback labeling
 * - Persists user language choice & independent user measurement unit preference
 * - Updates <html lang="..." dir="ltr|rtl"> cleanly without touching animal/farm records
 */

import en from "./locales/en.js";
import kn from "./locales/kn.js";
import ar from "./locales/ar.js";

const LANG_STORAGE_KEY = "hg_language_pref_v1";
const UNITS_STORAGE_KEY = "hg_user_units_pref_v1";

export const AVAILABLE_LANGUAGES = [
  {
    code: "en",
    name: "English",
    nativeName: "English",
    bcp47: "en-US",
    dir: "ltr",
    fallbackCode: "en",
    messages: en,
  },
  {
    code: "kn",
    name: "Kannada",
    nativeName: "ಕನ್ನಡ",
    bcp47: "kn-IN",
    dir: "ltr",
    fallbackCode: "en",
    messages: kn,
  },
  {
    code: "ar",
    name: "Arabic",
    nativeName: "العربية",
    bcp47: "ar-SA",
    dir: "rtl",
    fallbackCode: "en",
    messages: ar,
  },
];

const LANG_BY_CODE = Object.fromEntries(AVAILABLE_LANGUAGES.map((l) => [l.code, l]));
const BASE_KEYS = Object.keys(en);

let activeCode = "en";
let fallbackInfo = null; // { detectedTag, activeCode } when browser preferred an untranslated language
let userUnitsPref = "farm"; // "farm" | "metric" | "imperial"
const changeListeners = new Set();

function readStorage(key) {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(key, value);
  } catch {}
}

function detectInitialLanguage() {
  const saved = readStorage(LANG_STORAGE_KEY);
  if (saved && LANG_BY_CODE[saved]) {
    fallbackInfo = null;
    return saved;
  }
  if (typeof navigator !== "undefined") {
    const candidates = Array.isArray(navigator.languages) && navigator.languages.length
      ? navigator.languages
      : navigator.language
        ? [navigator.language]
        : [];
    for (const raw of candidates) {
      const base = String(raw || "").toLowerCase().split("-")[0];
      if (LANG_BY_CODE[base]) {
        fallbackInfo = null;
        return base;
      }
    }
    if (candidates.length > 0 && candidates[0]) {
      fallbackInfo = { detectedTag: String(candidates[0]), activeCode: "en" };
    }
  }
  return "en";
}

function loadUserUnitsPref() {
  const saved = readStorage(UNITS_STORAGE_KEY);
  if (saved === "metric" || saved === "imperial" || saved === "farm") return saved;
  return "farm";
}

export function applyDocumentLocale() {
  if (typeof document === "undefined") return;
  const lang = getLanguageMeta();
  document.documentElement.lang = lang.code;
  document.documentElement.dir = lang.dir;
  document.title = `${t("app.name")} — ${t("app.tagline")}`;
}

export function initI18n() {
  activeCode = detectInitialLanguage();
  userUnitsPref = loadUserUnitsPref();
  applyDocumentLocale();
}

export function onLocaleChange(fn) {
  changeListeners.add(fn);
  return () => changeListeners.delete(fn);
}

function emitLocaleChange() {
  changeListeners.forEach((fn) => {
    try {
      fn(activeCode, userUnitsPref);
    } catch {}
  });
}

export function getLanguageCode() {
  return activeCode;
}

export function getLanguageMeta(code = activeCode) {
  return LANG_BY_CODE[code] || LANG_BY_CODE.en;
}

export function getLocaleBcp47() {
  return getLanguageMeta().bcp47;
}

export function getLanguageCoverage(code) {
  const meta = LANG_BY_CODE[code];
  if (!meta) return { translated: 0, total: BASE_KEYS.length, pct: 0, complete: false };
  let translated = 0;
  for (const k of BASE_KEYS) {
    if (typeof meta.messages[k] === "string" && meta.messages[k].trim().length > 0) {
      translated += 1;
    }
  }
  const pct = BASE_KEYS.length ? Math.round((translated / BASE_KEYS.length) * 100) : 100;
  return { translated, total: BASE_KEYS.length, pct, complete: translated === BASE_KEYS.length };
}

export function getFallbackNotice() {
  const meta = getLanguageMeta();
  const cov = getLanguageCoverage(meta.code);
  if (!cov.complete) {
    return {
      kind: "partial_language",
      text: t("lang.partialBadge", { pct: cov.pct, fallback: LANG_BY_CODE[meta.fallbackCode || "en"].name }),
    };
  }
  if (fallbackInfo) {
    return {
      kind: "unsupported_browser",
      text: t("lang.fallbackBanner", {
        detected: fallbackInfo.detectedTag,
        active: meta.nativeName,
      }),
    };
  }
  return null;
}

export function setLanguage(code) {
  if (!LANG_BY_CODE[code]) return false;
  activeCode = code;
  fallbackInfo = null;
  writeStorage(LANG_STORAGE_KEY, code);
  applyDocumentLocale();
  emitLocaleChange();
  return true;
}

export function getUserUnitsPref() {
  return userUnitsPref;
}

export function setUserUnitsPref(pref) {
  if (!["farm", "metric", "imperial"].includes(pref)) return false;
  userUnitsPref = pref;
  writeStorage(UNITS_STORAGE_KEY, pref);
  emitLocaleChange();
  return true;
}

/** Resolve measurement units independently of display language.
 * Users can override the farm default with their own personal metric/imperial choice.
 */
export function getEffectiveUnits(farm = null) {
  if (userUnitsPref === "metric" || userUnitsPref === "imperial") return userUnitsPref;
  return (farm && farm.units === "imperial") ? "imperial" : "metric";
}

export function t(key, vars = null) {
  const meta = getLanguageMeta();
  let template =
    (meta.messages && meta.messages[key] !== undefined ? meta.messages[key] : undefined) ??
    en[key] ??
    key;
  if (vars && typeof vars === "object") {
    for (const [k, v] of Object.entries(vars)) {
      template = template.replace(new RegExp(`\\{${k}\\}`, "g"), String(v ?? ""));
    }
  }
  return template;
}

export function renderLanguageSelectHtml({ id = "hg-lang-select", compact = false } = {}) {
  const opts = AVAILABLE_LANGUAGES.map((l) => {
    const cov = getLanguageCoverage(l.code);
    const dirNote = l.dir === "rtl" ? " · RTL" : "";
    const statusNote = cov.complete ? "" : ` (${cov.pct}% · EN fallback)`;
    const label = l.nativeName === l.name ? `${l.nativeName}${dirNote}${statusNote}` : `${l.nativeName} (${l.name}${dirNote}${statusNote})`;
    return `<option value="${l.code}" ${l.code === activeCode ? "selected" : ""}>${label}</option>`;
  }).join("");

  return `
    <select id="${id}" data-hg-lang-select class="select" aria-label="${t("lang.choose")}" style="${compact ? "min-height:40px;width:auto;padding:5px 10px;font-size:0.86rem;max-width:190px;" : ""}">
      ${opts}
    </select>
  `;
}

export function bindLanguageSelectors(root, onChanged = null) {
  if (!root) return;
  root.querySelectorAll("[data-hg-lang-select]").forEach((sel) => {
    sel.addEventListener("change", () => {
      const code = sel.value;
      if (setLanguage(code) && typeof onChanged === "function") {
        onChanged(getLanguageMeta(code));
      }
    });
  });
}

// Initialize immediately on module import so <html lang dir> is ready before first render
initI18n();
