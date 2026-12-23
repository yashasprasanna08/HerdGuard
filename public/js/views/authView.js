/** Sign In, Create Account, Forgot Password, and server-backed Demo Role entry.
 * Keeps secrets and credentials strictly out of client-side code.
 */

import { state, loadBootstrap, notify } from "../state/store.js";
import { authService } from "../services/authService.js";
import { showToast } from "../components/toast.js";
import { escapeHtml } from "../utils/format.js";

let authTab = "signin"; // signin | register | forgot
let authBanner = null; // { type: 'error' | 'ok' | 'info', text: string }
let resetStep = 1; // 1 = request code, 2 = apply code
let resetEmail = "";
let resetDemoCode = "";

export function renderAuthView() {
  return `
    <div class="auth-page">
      <section class="auth-hero">
        <div>
          <div class="brand-mark">
            <div class="brand-mark-icon" style="width:52px;height:52px;">
              <svg width="32" height="32" viewBox="0 0 64 64" aria-hidden="true">
                <path d="M32 8L52 17V33C52 46 43 54 32 58C21 54 12 46 12 33V17L32 8Z" fill="#E8F0E8" fill-opacity="0.16" stroke="#F7F5EE" stroke-width="3.2"/>
                <circle cx="32" cy="31" r="7" fill="#E6B450"/>
                <path d="M21 23C18 19 17 16 19 14M43 23C46 19 47 16 45 14" stroke="#FFFDF9" stroke-width="3.5" stroke-linecap="round"/>
              </svg>
            </div>
            <div>
              <h1 style="color:#FFFDF9;font-size:1.75rem;">HerdGuard</h1>
              <div style="color:var(--ink-on-dark-muted);font-size:0.9rem;">Cattle Location, Virtual Fencing &amp; Herd Care</div>
            </div>
          </div>

          <p style="margin-top:24px;font-size:1.05rem;line-height:1.55;color:#E7EFEA;">
            Built for clear outdoor readability in pastures and barns. Monitor cattle locations, catch escapes and theft risks early, track health indicators, and keep records synced even when signal drops.
          </p>

          <ul class="auth-feature-list">
            <li><span class="auth-feature-dot"></span><span><strong>Live Map &amp; Anti-Theft Alerts:</strong> Geofences, keep-out hazards, vehicle-speed and collar tamper alerts.</span></li>
            <li><span class="auth-feature-dot"></span><span><strong>Health &amp; Calving Indicators:</strong> Activity budgets, baseline deviations, estrus windows, and withdrawal tracking.</span></li>
            <li><span class="auth-feature-dot"></span><span><strong>Offline-Ready Field Records:</strong> Cache essential profiles locally and resolve sync conflicts cleanly.</span></li>
          </ul>
        </div>

        <div style="padding:14px 16px;border-radius:12px;background:rgba(255,253,249,0.09);border:1px solid rgba(255,253,249,0.18);font-size:0.86rem;color:#E4EDE7;">
          <strong>Honest Demo Mode:</strong> Explore HerdGuard immediately with realistic simulated collar telemetry — no GPS collars required. Simulated readings are always labeled clearly.
        </div>
      </section>

      <main class="auth-main" id="main-content">
        <div class="auth-card">
          <div class="pill-group" role="tablist" style="width:100%;margin-bottom:20px;">
            <button type="button" role="tab" aria-selected="${authTab === "signin"}" class="pill-btn ${authTab === "signin" ? "active" : ""}" style="flex:1;" data-auth-tab="signin">Sign In</button>
            <button type="button" role="tab" aria-selected="${authTab === "register"}" class="pill-btn ${authTab === "register" ? "active" : ""}" style="flex:1;" data-auth-tab="register">Create Account</button>
          </div>

          ${
            authBanner
              ? `<div class="notice notice-${authBanner.type === "error" ? "critical" : authBanner.type}" role="${authBanner.type === "error" ? "alert" : "status"}" style="margin-bottom:16px;">
                  <div>${escapeHtml(authBanner.text)}</div>
                </div>`
              : ""
          }

          ${authTab === "signin" ? renderSignInForm() : authTab === "register" ? renderRegisterForm() : renderForgotForm()}

          ${
            state.demoMode
              ? `
              <div style="margin-top:22px;padding-top:18px;border-top:1.5px solid var(--border-subtle);">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                  <strong style="font-size:0.9rem;">Explore Demo Farm by Role</strong>
                  <span class="badge badge-demo">Simulated Data</span>
                </div>
                <p style="font-size:0.82rem;color:var(--ink-muted);margin-top:4px;">
                  Creates a secure server session for a pre-seeded demo account (no credentials stored in browser code).
                </p>
                <div class="demo-role-grid">
                  <button type="button" class="demo-role-btn" data-demo-role="owner">
                    <strong>Owner</strong>
                    <span>Full farm &amp; fences</span>
                  </button>
                  <button type="button" class="demo-role-btn" data-demo-role="worker">
                    <strong>Farm Worker</strong>
                    <span>Field checks &amp; notes</span>
                  </button>
                  <button type="button" class="demo-role-btn" data-demo-role="vet">
                    <strong>Veterinarian</strong>
                    <span>Clinical &amp; breeding</span>
                  </button>
                </div>
              </div>
            `
              : ""
          }
        </div>
      </main>
    </div>
  `;
}

function renderSignInForm() {
  return `
    <form id="hg-signin-form" class="form-grid" novalidate>
      <div>
        <h2>Sign in to HerdGuard</h2>
        <p class="page-subtitle">Enter your farm account email and password.</p>
      </div>
      <div class="field">
        <label for="si-email">Email Address</label>
        <input id="si-email" type="email" class="input" autocomplete="email" required placeholder="you@yourfarm.com" />
        <span class="field-error" id="si-email-err" aria-live="polite"></span>
      </div>
      <div class="field">
        <label for="si-password">Password</label>
        <div class="input-password-wrap">
          <input id="si-password" type="password" class="input" autocomplete="current-password" required placeholder="Enter your password" />
          <button type="button" class="password-toggle" data-toggle-pw="si-password" aria-label="Show password">Show</button>
        </div>
        <span class="field-error" id="si-pw-err" aria-live="polite"></span>
      </div>
      <div style="display:flex;justify-content:flex-end;">
        <button type="button" class="btn btn-sm" style="background:transparent;color:var(--forest-800);padding:4px 6px;min-height:36px;" data-auth-tab="forgot">Forgot password?</button>
      </div>
      <button type="submit" class="btn btn-primary btn-block" id="si-submit">Sign In</button>
    </form>
  `;
}

function renderRegisterForm() {
  return `
    <form id="hg-register-form" class="form-grid" novalidate>
      <div>
        <h2>Create your HerdGuard account</h2>
        <p class="page-subtitle">Choose your role — you'll set up your farm right after.</p>
      </div>
      <div class="field">
        <label for="reg-name">Full Name</label>
        <input id="reg-name" type="text" class="input" autocomplete="name" required placeholder="e.g., Jordan Ramirez" />
        <span class="field-error" id="reg-name-err"></span>
      </div>
      <div class="field">
        <label for="reg-email">Email Address</label>
        <input id="reg-email" type="email" class="input" autocomplete="email" required placeholder="jordan@greenpasture.farm" />
        <span class="field-error" id="reg-email-err"></span>
      </div>
      <div class="field">
        <label for="reg-role">Role</label>
        <select id="reg-role" class="select">
          <option value="owner">Owner — Full farm, fencing, team, and record permissions</option>
          <option value="worker">Farm Worker — Locate cattle, acknowledge alerts, log daily notes &amp; milk yield</option>
          <option value="vet">Veterinarian — Clinical treatments, vaccinations, pregnancy checks &amp; withdrawal tracking</option>
        </select>
      </div>
      <div class="field">
        <label for="reg-password">Password</label>
        <div class="input-password-wrap">
          <input id="reg-password" type="password" class="input" autocomplete="new-password" required placeholder="At least 8 characters with letters &amp; numbers" />
          <button type="button" class="password-toggle" data-toggle-pw="reg-password" aria-label="Show password">Show</button>
        </div>
        <span class="field-hint">Stored on the server using salted PBKDF2-SHA256 hashing.</span>
        <span class="field-error" id="reg-pw-err"></span>
      </div>
      <button type="submit" class="btn btn-primary btn-block" id="reg-submit">Create Account &amp; Continue</button>
    </form>
  `;
}

function renderForgotForm() {
  if (resetStep === 1) {
    return `
      <form id="hg-forgot-form" class="form-grid" novalidate>
        <div>
          <h2>Reset your password</h2>
          <p class="page-subtitle">Enter the email address for your HerdGuard account to generate a 6-digit reset code.</p>
        </div>
        <div class="field">
          <label for="fp-email">Account Email</label>
          <input id="fp-email" type="email" class="input" required value="${escapeHtml(resetEmail)}" placeholder="you@yourfarm.com" />
        </div>
        <button type="submit" class="btn btn-primary btn-block" id="fp-submit">Send Reset Code</button>
        <button type="button" class="btn btn-secondary btn-block" data-auth-tab="signin">Back to Sign In</button>
      </form>
    `;
  }
  return `
    <form id="hg-reset-form" class="form-grid" novalidate>
      <div>
        <h2>Enter reset code &amp; new password</h2>
        <p class="page-subtitle">Account: <strong>${escapeHtml(resetEmail)}</strong></p>
      </div>
      ${
        resetDemoCode
          ? `<div class="notice notice-demo">
              <div><strong>Simulated Email Reset Code:</strong> <span class="tabular" style="font-size:1.1rem;font-weight:800;">${escapeHtml(resetDemoCode)}</span><br/><span style="font-size:0.82rem;">Production deployments send this code via an external email/SMTP service.</span></div>
            </div>`
          : ""
      }
      <div class="field">
        <label for="rs-code">6-Digit Reset Code</label>
        <input id="rs-code" type="text" inputmode="numeric" maxlength="6" class="input tabular" required value="${escapeHtml(resetDemoCode)}" placeholder="123456" />
      </div>
      <div class="field">
        <label for="rs-password">New Password</label>
        <div class="input-password-wrap">
          <input id="rs-password" type="password" class="input" required placeholder="Min 8 chars, letters &amp; numbers" />
          <button type="button" class="password-toggle" data-toggle-pw="rs-password" aria-label="Show password">Show</button>
        </div>
      </div>
      <button type="submit" class="btn btn-primary btn-block">Update Password</button>
      <button type="button" class="btn btn-secondary btn-block" data-auth-tab="signin">Back to Sign In</button>
    </form>
  `;
}

export function mountAuthView(root) {
  root.querySelectorAll("[data-auth-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      authTab = btn.dataset.authTab;
      authBanner = null;
      resetStep = 1;
      resetDemoCode = "";
      notify();
    });
  });

  root.querySelectorAll("[data-toggle-pw]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const inp = root.querySelector(`#${btn.dataset.togglePw}`);
      if (!inp) return;
      const showing = inp.type === "text";
      inp.type = showing ? "password" : "text";
      btn.textContent = showing ? "Show" : "Hide";
      btn.setAttribute("aria-label", showing ? "Show password" : "Hide password");
    });
  });

  root.querySelectorAll("[data-demo-role]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        const res = await authService.demoLogin(btn.dataset.demoRole);
        state.user = res.user;
        authBanner = null;
        showToast(res.message);
        await loadBootstrap();
      } catch (err) {
        authBanner = { type: "error", text: err.message };
        notify();
      }
    });
  });

  const siForm = root.querySelector("#hg-signin-form");
  if (siForm) {
    siForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = siForm.querySelector("#si-email").value.trim();
      const pw = siForm.querySelector("#si-password").value;
      siForm.querySelector("#si-email-err").textContent = !email.includes("@") ? "Enter a valid email address." : "";
      siForm.querySelector("#si-pw-err").textContent = !pw ? "Enter your password." : "";
      if (!email.includes("@") || !pw) return;

      const submitBtn = siForm.querySelector("#si-submit");
      submitBtn.disabled = true;
      submitBtn.textContent = "Signing in…";
      try {
        const res = await authService.login(email, pw);
        state.user = res.user;
        authBanner = null;
        showToast(res.message);
        await loadBootstrap();
      } catch (err) {
        authBanner = { type: "error", text: err.message };
        notify();
      }
    });
  }

  const regForm = root.querySelector("#hg-register-form");
  if (regForm) {
    regForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = regForm.querySelector("#reg-name").value.trim();
      const email = regForm.querySelector("#reg-email").value.trim();
      const role = regForm.querySelector("#reg-role").value;
      const password = regForm.querySelector("#reg-password").value;

      let valid = true;
      regForm.querySelector("#reg-name-err").textContent = name.length < 2 ? "Enter at least 2 characters." : "";
      if (name.length < 2) valid = false;
      regForm.querySelector("#reg-email-err").textContent = !email.includes("@") ? "Enter a valid email address." : "";
      if (!email.includes("@")) valid = false;
      const strongPw = password.length >= 8 && /[A-Za-z]/.test(password) && /\d/.test(password);
      regForm.querySelector("#reg-pw-err").textContent = !strongPw ? "Use at least 8 characters with letters and numbers." : "";
      if (!strongPw) valid = false;
      if (!valid) return;

      const submitBtn = regForm.querySelector("#reg-submit");
      submitBtn.disabled = true;
      submitBtn.textContent = "Creating account…";
      try {
        const res = await authService.register({ name, email, password, role });
        state.user = res.user;
        authBanner = null;
        showToast(res.message);
        await loadBootstrap();
      } catch (err) {
        authBanner = { type: "error", text: err.message };
        notify();
      }
    });
  }

  const fpForm = root.querySelector("#hg-forgot-form");
  if (fpForm) {
    fpForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      resetEmail = fpForm.querySelector("#fp-email").value.trim();
      try {
        const res = await authService.forgotPassword(resetEmail);
        resetDemoCode = res.demoResetCode || "";
        resetStep = 2;
        authBanner = { type: "ok", text: res.message };
        notify();
      } catch (err) {
        authBanner = { type: "error", text: err.message };
        notify();
      }
    });
  }

  const rsForm = root.querySelector("#hg-reset-form");
  if (rsForm) {
    rsForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const code = rsForm.querySelector("#rs-code").value.trim();
      const newPassword = rsForm.querySelector("#rs-password").value;
      try {
        const res = await authService.resetPassword({ email: resetEmail, code, newPassword });
        authTab = "signin";
        resetStep = 1;
        resetDemoCode = "";
        authBanner = { type: "ok", text: res.message };
        notify();
      } catch (err) {
        authBanner = { type: "error", text: err.message };
        notify();
      }
    });
  }
}
