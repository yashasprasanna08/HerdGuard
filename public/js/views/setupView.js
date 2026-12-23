/** Guided Farm Setup Wizard shown to new accounts or when adding another farm. */

import { state, loadBootstrap, notify } from "../state/store.js";
import { apiRequest } from "../services/apiClient.js";
import { bindLanguageSelectors, renderLanguageSelectHtml, t } from "../i18n/index.js";
import { showToast } from "../components/toast.js";
import { escapeHtml, roleLabel } from "../utils/format.js";

const REGION_PRESETS = [
  { label: "Willamette Valley, Oregon (44.92, -123.15)", location: "Willamette Valley, Oregon, USA", lat: 44.9182, lng: -123.1452 },
  { label: "Gallatin Valley, Montana (45.68, -111.04)", location: "Gallatin Valley, Montana, USA", lat: 45.6768, lng: -111.0429 },
  { label: "Waikato Pastures, New Zealand (-37.78, 175.28)", location: "Waikato Region, New Zealand", lat: -37.787, lng: 175.2793 },
  { label: "Devon Grazing Hills, UK (50.72, -3.53)", location: "Devon, United Kingdom", lat: 50.7184, lng: -3.5339 },
  { label: "Karnataka Dairy Belt, India (12.97, 77.59)", location: "Mandya / Bengaluru Rural, India", lat: 12.9716, lng: 77.5946 },
];

let wizardStep = 1;
let draft = {
  name: "",
  location: "Willamette Valley, Oregon, USA",
  centerLat: 44.9182,
  centerLng: -123.1452,
  herdSize: 12,
  units: "metric",
  inApp: true,
  push: true,
  sms: true,
  phone: false,
  quietHoursEnabled: true,
};

export function renderSetupView() {
  const canCancel = Boolean(state.activeFarm && state.user.onboardingComplete);
  return `
    <div class="setup-page" id="main-content">
      <div class="setup-card">
        <div class="lang-bar">
          <label for="setup-lang-select" style="font-size:0.86rem;font-weight:750;color:var(--forest-900);">🌐 ${escapeHtml(t("lang.label"))}</label>
          ${renderLanguageSelectHtml({ id: "setup-lang-select", compact: true })}
        </div>

        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;">
          <div>
            <span class="badge badge-info">${escapeHtml(t("setup.badge", { role: roleLabel(state.user.role) }))}</span>
            <h1 style="margin-top:8px;">${escapeHtml(t("setup.title"))}</h1>
            <p class="page-subtitle">${escapeHtml(t("setup.sub"))}</p>
          </div>
          ${canCancel ? `<button type="button" class="btn btn-secondary btn-sm" id="setup-cancel">${escapeHtml(t("common.cancel"))}</button>` : ""}
        </div>

        <div class="wizard-steps" role="list" aria-label="Setup steps">
          <div class="wizard-step ${wizardStep === 1 ? "active" : wizardStep > 1 ? "done" : ""}">${escapeHtml(t("setup.step1"))}</div>
          <div class="wizard-step ${wizardStep === 2 ? "active" : wizardStep > 2 ? "done" : ""}">${escapeHtml(t("setup.step2"))}</div>
          <div class="wizard-step ${wizardStep === 3 ? "active" : ""}">${escapeHtml(t("setup.step3"))}</div>
        </div>

        <form id="hg-setup-form" class="form-grid">
          ${
            wizardStep === 1
              ? `
              <div class="field">
                <label for="st-name">${escapeHtml(t("setup.farmName"))}</label>
                <input id="st-name" class="input" required value="${escapeHtml(draft.name)}" placeholder="${escapeHtml(t("setup.farmNamePlaceholder"))}" />
              </div>
              <div class="field">
                <label for="st-preset">${escapeHtml(t("setup.regionPreset"))}</label>
                <select id="st-preset" class="select">
                  ${REGION_PRESETS.map((p, idx) => `<option value="${idx}" ${draft.location === p.location ? "selected" : ""}>${escapeHtml(p.label)}</option>`).join("")}
                </select>
              </div>
              <div class="form-row-2">
                <div class="field">
                  <label for="st-location">${escapeHtml(t("setup.locationLabel"))}</label>
                  <input id="st-location" class="input" required value="${escapeHtml(draft.location)}" placeholder="${escapeHtml(t("setup.locationLabel"))}" />
                </div>
                <div class="field">
                  <label for="st-size">${escapeHtml(t("setup.herdSize"))}</label>
                  <input id="st-size" type="number" min="1" max="50000" class="input tabular" required value="${draft.herdSize}" />
                </div>
              </div>
            `
              : wizardStep === 2
              ? `
              <div class="field">
                <label>${escapeHtml(t("setup.unitsLabel"))}</label>
                <div class="form-row-2" style="margin-top:6px;">
                  <label class="card-subtle" style="cursor:pointer;border:2px solid ${draft.units === "metric" ? "var(--forest-800)" : "var(--border-subtle)"};display:grid;gap:6px;">
                    <div style="display:flex;align-items:center;gap:8px;">
                      <input type="radio" name="st-units" value="metric" ${draft.units === "metric" ? "checked" : ""} />
                      <strong>${escapeHtml(t("setup.metricTitle"))}</strong>
                    </div>
                    <span class="field-hint">${escapeHtml(t("setup.metricDesc"))}</span>
                  </label>
                  <label class="card-subtle" style="cursor:pointer;border:2px solid ${draft.units === "imperial" ? "var(--forest-800)" : "var(--border-subtle)"};display:grid;gap:6px;">
                    <div style="display:flex;align-items:center;gap:8px;">
                      <input type="radio" name="st-units" value="imperial" ${draft.units === "imperial" ? "checked" : ""} />
                      <strong>${escapeHtml(t("setup.imperialTitle"))}</strong>
                    </div>
                    <span class="field-hint">${escapeHtml(t("setup.imperialDesc"))}</span>
                  </label>
                </div>
              </div>
            `
              : `
              <div style="display:grid;gap:10px;">
                <label class="toggle-row">
                  <div><strong>${escapeHtml(t("setup.inApp"))}</strong><div class="field-hint">${escapeHtml(t("setup.inAppHint"))}</div></div>
                  <span class="switch"><input id="st-inapp" type="checkbox" ${draft.inApp ? "checked" : ""} /><span class="switch-slider"></span></span>
                </label>
                <label class="toggle-row">
                  <div><strong>${escapeHtml(t("setup.push"))}</strong><div class="field-hint">${escapeHtml(t("setup.pushHint"))}</div></div>
                  <span class="switch"><input id="st-push" type="checkbox" ${draft.push ? "checked" : ""} /><span class="switch-slider"></span></span>
                </label>
                <label class="toggle-row">
                  <div><strong>${escapeHtml(t("setup.sms"))}</strong><div class="field-hint">${escapeHtml(t("setup.smsHint"))}</div></div>
                  <span class="switch"><input id="st-sms" type="checkbox" ${draft.sms ? "checked" : ""} /><span class="switch-slider"></span></span>
                </label>
                <label class="toggle-row">
                  <div><strong>${escapeHtml(t("setup.phone"))}</strong><div class="field-hint">${escapeHtml(t("setup.phoneHint"))}</div></div>
                  <span class="switch"><input id="st-phone" type="checkbox" ${draft.phone ? "checked" : ""} /><span class="switch-slider"></span></span>
                </label>
                <label class="toggle-row">
                  <div><strong>${escapeHtml(t("setup.quietHours"))}</strong><div class="field-hint">${escapeHtml(t("setup.quietHoursHint"))}</div></div>
                  <span class="switch"><input id="st-quiet" type="checkbox" ${draft.quietHoursEnabled ? "checked" : ""} /><span class="switch-slider"></span></span>
                </label>
              </div>
            `
          }

          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:10px;margin-top:8px;padding-top:14px;border-top:1px solid var(--border-subtle);">
            <div>
              ${wizardStep > 1 ? `<button type="button" class="btn btn-secondary" id="setup-back">← ${escapeHtml(t("common.back"))}</button>` : `<button type="button" class="btn btn-soft" id="setup-join-demo">${escapeHtml(t("setup.joinDemo"))}</button>`}
            </div>
            <div>
              ${
                wizardStep < 3
                  ? `<button type="button" class="btn btn-primary" id="setup-next">${escapeHtml(t("common.continue"))} →</button>`
                  : `<button type="submit" class="btn btn-primary" id="setup-finish">${escapeHtml(t("setup.finishBtn"))}</button>`
              }
            </div>
          </div>
        </form>
      </div>
    </div>
  `;
}

export function mountSetupView(root) {
  bindLanguageSelectors(root, (meta) => {
    showToast(t("lang.changedToast", { name: meta.nativeName }));
  });

  root.querySelector("#setup-cancel")?.addEventListener("click", () => {
    state.showSetupWizard = false;
    wizardStep = 1;
    notify();
  });

  const presetSel = root.querySelector("#st-preset");
  if (presetSel) {
    presetSel.addEventListener("change", () => {
      const p = REGION_PRESETS[Number(presetSel.value)];
      if (p) {
        draft.location = p.location;
        draft.centerLat = p.lat;
        draft.centerLng = p.lng;
        const locEl = root.querySelector("#st-location");
        if (locEl) locEl.value = p.location;
      }
    });
  }

  root.querySelectorAll("input[name='st-units']").forEach((r) => {
    r.addEventListener("change", () => {
      draft.units = r.value;
      notify();
    });
  });

  const syncCurrentStep = () => {
    if (wizardStep === 1) {
      draft.name = root.querySelector("#st-name").value.trim();
      draft.location = root.querySelector("#st-location").value.trim();
      draft.herdSize = Math.max(1, Number(root.querySelector("#st-size").value || 12));
    } else if (wizardStep === 3) {
      draft.inApp = root.querySelector("#st-inapp").checked;
      draft.push = root.querySelector("#st-push").checked;
      draft.sms = root.querySelector("#st-sms").checked;
      draft.phone = root.querySelector("#st-phone").checked;
      draft.quietHoursEnabled = root.querySelector("#st-quiet").checked;
    }
  };

  root.querySelector("#setup-next")?.addEventListener("click", () => {
    syncCurrentStep();
    if (wizardStep === 1 && draft.name.length < 2) {
      showToast(t("setup.valFarmName"), "error");
      return;
    }
    wizardStep += 1;
    notify();
  });

  root.querySelector("#setup-back")?.addEventListener("click", () => {
    syncCurrentStep();
    wizardStep -= 1;
    notify();
  });

  root.querySelector("#setup-join-demo")?.addEventListener("click", async (e) => {
    e.target.disabled = true;
    try {
      const res = await apiRequest("/api/farms", { method: "POST", body: { joinDemoFarm: true } });
      state.showSetupWizard = false;
      wizardStep = 1;
      showToast(res.message);
      await loadBootstrap("farm-1");
    } catch (err) {
      showToast(err.message, "error");
      e.target.disabled = false;
    }
  });

  root.querySelector("#hg-setup-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    syncCurrentStep();
    const btn = root.querySelector("#setup-finish");
    if (btn) {
      btn.disabled = true;
      btn.textContent = t("setup.settingUp");
    }
    try {
      const res = await apiRequest("/api/farms", {
        method: "POST",
        body: {
          name: draft.name,
          location: draft.location,
          centerLat: draft.centerLat,
          centerLng: draft.centerLng,
          herdSize: draft.herdSize,
          units: draft.units,
          notifications: {
            inApp: draft.inApp,
            push: draft.push,
            sms: draft.sms,
            phone: draft.phone,
            quietHoursEnabled: draft.quietHoursEnabled,
          },
        },
      });
      state.showSetupWizard = false;
      wizardStep = 1;
      draft.name = "";
      showToast(res.message);
      await loadBootstrap(res.farm.id);
    } catch (err) {
      showToast(err.message, "error");
      if (btn) {
        btn.disabled = false;
        btn.textContent = "Finish Farm Setup";
      }
    }
  });
}
