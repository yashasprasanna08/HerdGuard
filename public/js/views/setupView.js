/** Guided Farm Setup Wizard shown to new accounts or when adding another farm. */

import { state, loadBootstrap, notify } from "../state/store.js";
import { apiRequest } from "../services/apiClient.js";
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
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;">
          <div>
            <span class="badge badge-info">${escapeHtml(roleLabel(state.user.role))} Setup</span>
            <h1 style="margin-top:8px;">Set up your farm</h1>
            <p class="page-subtitle">Configure your pastures, measurement units, and alert channels. Starter simulated telemetry will be added so you can explore right away.</p>
          </div>
          ${canCancel ? `<button type="button" class="btn btn-secondary btn-sm" id="setup-cancel">Cancel</button>` : ""}
        </div>

        <div class="wizard-steps" role="list" aria-label="Setup steps">
          <div class="wizard-step ${wizardStep === 1 ? "active" : wizardStep > 1 ? "done" : ""}">1. Farm Details</div>
          <div class="wizard-step ${wizardStep === 2 ? "active" : wizardStep > 2 ? "done" : ""}">2. Units</div>
          <div class="wizard-step ${wizardStep === 3 ? "active" : ""}">3. Notifications</div>
        </div>

        <form id="hg-setup-form" class="form-grid">
          ${
            wizardStep === 1
              ? `
              <div class="field">
                <label for="st-name">Farm Name</label>
                <input id="st-name" class="input" required value="${escapeHtml(draft.name)}" placeholder="e.g., Oak Ridge Grazing Co." />
              </div>
              <div class="field">
                <label for="st-preset">Quick Region Coordinates (optional)</label>
                <select id="st-preset" class="select">
                  ${REGION_PRESETS.map((p, idx) => `<option value="${idx}" ${draft.location === p.location ? "selected" : ""}>${escapeHtml(p.label)}</option>`).join("")}
                </select>
              </div>
              <div class="form-row-2">
                <div class="field">
                  <label for="st-location">Location / Region</label>
                  <input id="st-location" class="input" required value="${escapeHtml(draft.location)}" placeholder="County, State or Region" />
                </div>
                <div class="field">
                  <label for="st-size">Approximate Herd Size</label>
                  <input id="st-size" type="number" min="1" max="50000" class="input tabular" required value="${draft.herdSize}" />
                </div>
              </div>
            `
              : wizardStep === 2
              ? `
              <div class="field">
                <label>Preferred Measurement Units</label>
                <div class="form-row-2" style="margin-top:6px;">
                  <label class="card-subtle" style="cursor:pointer;border:2px solid ${draft.units === "metric" ? "var(--forest-800)" : "var(--border-subtle)"};display:grid;gap:6px;">
                    <div style="display:flex;align-items:center;gap:8px;">
                      <input type="radio" name="st-units" value="metric" ${draft.units === "metric" ? "checked" : ""} />
                      <strong>Metric (Recommended)</strong>
                    </div>
                    <span class="field-hint">Kilometers (km), Hectares (ha), Kilograms (kg), Liters (L), Celsius (°C)</span>
                  </label>
                  <label class="card-subtle" style="cursor:pointer;border:2px solid ${draft.units === "imperial" ? "var(--forest-800)" : "var(--border-subtle)"};display:grid;gap:6px;">
                    <div style="display:flex;align-items:center;gap:8px;">
                      <input type="radio" name="st-units" value="imperial" ${draft.units === "imperial" ? "checked" : ""} />
                      <strong>Imperial (US)</strong>
                    </div>
                    <span class="field-hint">Miles (mi), Acres (ac), Pounds (lb), Gallons (gal), Fahrenheit (°F)</span>
                  </label>
                </div>
              </div>
            `
              : `
              <div style="display:grid;gap:10px;">
                <label class="toggle-row">
                  <div><strong>In-App Alerts</strong><div class="field-hint">Always active inside HerdGuard.</div></div>
                  <span class="switch"><input id="st-inapp" type="checkbox" ${draft.inApp ? "checked" : ""} /><span class="switch-slider"></span></span>
                </label>
                <label class="toggle-row">
                  <div><strong>Push Notifications</strong><div class="field-hint">Browser/mobile push (requires VAPID/FCM provider for background delivery).</div></div>
                  <span class="switch"><input id="st-push" type="checkbox" ${draft.push ? "checked" : ""} /><span class="switch-slider"></span></span>
                </label>
                <label class="toggle-row">
                  <div><strong>SMS Alerts</strong><div class="field-hint">Instant text alerts for escapes &amp; theft risks (requires Twilio/Vonage integration).</div></div>
                  <span class="switch"><input id="st-sms" type="checkbox" ${draft.sms ? "checked" : ""} /><span class="switch-slider"></span></span>
                </label>
                <label class="toggle-row">
                  <div><strong>Phone Call Escalation</strong><div class="field-hint">Voice call if a critical theft or calving alert goes unacknowledged (requires Voice API).</div></div>
                  <span class="switch"><input id="st-phone" type="checkbox" ${draft.phone ? "checked" : ""} /><span class="switch-slider"></span></span>
                </label>
                <label class="toggle-row">
                  <div><strong>Quiet Hours (22:00–05:30)</strong><div class="field-hint">Silences routine reminders at night while still letting critical escape/theft alerts through.</div></div>
                  <span class="switch"><input id="st-quiet" type="checkbox" ${draft.quietHoursEnabled ? "checked" : ""} /><span class="switch-slider"></span></span>
                </label>
              </div>
            `
          }

          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:10px;margin-top:8px;padding-top:14px;border-top:1px solid var(--border-subtle);">
            <div>
              ${wizardStep > 1 ? `<button type="button" class="btn btn-secondary" id="setup-back">← Back</button>` : `<button type="button" class="btn btn-soft" id="setup-join-demo">Or explore Meadowbrook Demo Farm</button>`}
            </div>
            <div>
              ${
                wizardStep < 3
                  ? `<button type="button" class="btn btn-primary" id="setup-next">Continue →</button>`
                  : `<button type="submit" class="btn btn-primary" id="setup-finish">Finish Farm Setup</button>`
              }
            </div>
          </div>
        </form>
      </div>
    </div>
  `;
}

export function mountSetupView(root) {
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
      showToast("Please enter a farm name before continuing.", "error");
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
      btn.textContent = "Setting up farm…";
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
