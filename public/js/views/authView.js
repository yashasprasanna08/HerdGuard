/** Sign In, Create Account, Forgot Password, and server-backed Demo Role entry.
 * Keeps secrets and credentials strictly out of client-side code.
 */

import { state, loadBootstrap, notify } from "../state/store.js";
import { authService } from "../services/authService.js";
import { bindLanguageSelectors, getFallbackNotice, renderLanguageSelectHtml, t } from "../i18n/index.js";
import { getPwaState } from "../services/pwaService.js";
import { openInstallAppModal } from "../components/installModal.js";
import { showToast } from "../components/toast.js";
import { escapeHtml } from "../utils/format.js";

let authTab = "signin"; // signin | register | forgot
let authBanner = null; // { type: 'error' | 'ok' | 'info', text: string }
let resetStep = 1; // 1 = request code, 2 = apply code
let resetEmail = "";
let resetDemoCode = "";

export function renderAuthView() {
  const fallback = getFallbackNotice();
  const pwa = getPwaState();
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
              <h1 style="color:#FFFDF9;font-size:1.75rem;">${escapeHtml(t("app.name"))}</h1>
              <div style="color:var(--ink-on-dark-muted);font-size:0.9rem;">${escapeHtml(t("app.tagline"))}</div>
            </div>
          </div>

          <p style="margin-top:24px;font-size:1.05rem;line-height:1.55;color:#E7EFEA;">
            ${escapeHtml(t("auth.heroIntro"))}
          </p>

          <ul class="auth-feature-list">
            <li><span class="auth-feature-dot"></span><span><strong>${escapeHtml(t("auth.feat1Title"))}</strong> ${escapeHtml(t("auth.feat1Desc"))}</span></li>
            <li><span class="auth-feature-dot"></span><span><strong>${escapeHtml(t("auth.feat2Title"))}</strong> ${escapeHtml(t("auth.feat2Desc"))}</span></li>
            <li><span class="auth-feature-dot"></span><span><strong>${escapeHtml(t("auth.feat3Title"))}</strong> ${escapeHtml(t("auth.feat3Desc"))}</span></li>
          </ul>
        </div>

        <div style="padding:14px 16px;border-radius:12px;background:rgba(255,253,249,0.09);border:1px solid rgba(255,253,249,0.18);font-size:0.86rem;color:#E4EDE7;">
          <strong>${escapeHtml(t("auth.honestDemoTitle"))}</strong> ${escapeHtml(t("auth.honestDemoDesc"))}
        </div>
      </section>

      <main class="auth-main" id="main-content">
        <div class="auth-card">
          <div class="lang-bar">
            <label for="auth-lang-select" style="font-size:0.86rem;font-weight:750;color:var(--forest-900);">🌐 ${escapeHtml(t("lang.label"))}</label>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              ${renderLanguageSelectHtml({ id: "auth-lang-select", compact: true })}
              ${
                !pwa.isInstalled
                  ? `<button type="button" class="btn btn-sm ${pwa.canPromptInstall ? "btn-primary" : "btn-soft"}" style="min-height:40px;" id="auth-install-pwa">⬇ ${escapeHtml(t("pwa.installBtn"))}</button>`
                  : `<span class="badge badge-ok">${escapeHtml(t("pwa.installedBadge"))}</span>`
              }
            </div>
          </div>

          ${
            fallback
              ? `<div class="notice notice-info" role="status" style="margin-bottom:14px;font-size:0.84rem;">
                  <div>${escapeHtml(fallback.text)}</div>
                </div>`
              : ""
          }

          <div class="pill-group" role="tablist" style="width:100%;margin-bottom:20px;">
            <button type="button" role="tab" aria-selected="${authTab === "signin"}" class="pill-btn ${authTab === "signin" ? "active" : ""}" style="flex:1;" data-auth-tab="signin">${escapeHtml(t("auth.tabSignIn"))}</button>
            <button type="button" role="tab" aria-selected="${authTab === "register"}" class="pill-btn ${authTab === "register" ? "active" : ""}" style="flex:1;" data-auth-tab="register">${escapeHtml(t("auth.tabCreate"))}</button>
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
                  <strong style="font-size:0.9rem;">${escapeHtml(t("auth.demoExploreTitle"))}</strong>
                  <span class="badge badge-demo">${escapeHtml(t("demo.badgeData"))}</span>
                </div>
                <p style="font-size:0.82rem;color:var(--ink-muted);margin-top:4px;">
                  ${escapeHtml(t("auth.demoExploreHint"))}
                </p>
                <div class="demo-role-grid">
                  <button type="button" class="demo-role-btn" data-demo-role="owner">
                    <strong>${escapeHtml(t("role.owner"))}</strong>
                    <span>${escapeHtml(t("auth.demoOwnerDesc"))}</span>
                  </button>
                  <button type="button" class="demo-role-btn" data-demo-role="worker">
                    <strong>${escapeHtml(t("role.worker"))}</strong>
                    <span>${escapeHtml(t("auth.demoWorkerDesc"))}</span>
                  </button>
                  <button type="button" class="demo-role-btn" data-demo-role="vet">
                    <strong>${escapeHtml(t("role.vet"))}</strong>
                    <span>${escapeHtml(t("auth.demoVetDesc"))}</span>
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
        <h2>${escapeHtml(t("auth.signInTitle"))}</h2>
        <p class="page-subtitle">${escapeHtml(t("auth.signInSub"))}</p>
      </div>
      <div class="field">
        <label for="si-email">${escapeHtml(t("auth.emailLabel"))}</label>
        <input id="si-email" type="email" class="input" autocomplete="email" required placeholder="${escapeHtml(t("auth.emailPlaceholder"))}" />
        <span class="field-error" id="si-email-err" aria-live="polite"></span>
      </div>
      <div class="field">
        <label for="si-password">${escapeHtml(t("auth.passwordLabel"))}</label>
        <div class="input-password-wrap">
          <input id="si-password" type="password" class="input" autocomplete="current-password" required placeholder="${escapeHtml(t("auth.passwordPlaceholder"))}" />
          <button type="button" class="password-toggle" data-toggle-pw="si-password" aria-label="${escapeHtml(t("auth.showPw"))}">${escapeHtml(t("auth.showPw"))}</button>
        </div>
        <span class="field-error" id="si-pw-err" aria-live="polite"></span>
      </div>
      <div style="display:flex;justify-content:flex-end;">
        <button type="button" class="btn btn-sm" style="background:transparent;color:var(--forest-800);padding:4px 6px;min-height:36px;" data-auth-tab="forgot">${escapeHtml(t("auth.forgotLink"))}</button>
      </div>
      <button type="submit" class="btn btn-primary btn-block" id="si-submit">${escapeHtml(t("auth.signInBtn"))}</button>
    </form>
  `;
}

function renderRegisterForm() {
  return `
    <form id="hg-register-form" class="form-grid" novalidate>
      <div>
        <h2>${escapeHtml(t("auth.createTitle"))}</h2>
        <p class="page-subtitle">${escapeHtml(t("auth.createSub"))}</p>
      </div>
      <div class="field">
        <label for="reg-name">${escapeHtml(t("auth.fullNameLabel"))}</label>
        <input id="reg-name" type="text" class="input" autocomplete="name" required placeholder="${escapeHtml(t("auth.fullNamePlaceholder"))}" />
        <span class="field-error" id="reg-name-err"></span>
      </div>
      <div class="field">
        <label for="reg-email">${escapeHtml(t("auth.emailLabel"))}</label>
        <input id="reg-email" type="email" class="input" autocomplete="email" required placeholder="${escapeHtml(t("auth.emailPlaceholder"))}" />
        <span class="field-error" id="reg-email-err"></span>
      </div>
      <div class="field">
        <label for="reg-role">${escapeHtml(t("auth.roleLabel"))}</label>
        <select id="reg-role" class="select">
          <option value="owner">${escapeHtml(t("auth.roleOwnerOpt"))}</option>
          <option value="worker">${escapeHtml(t("auth.roleWorkerOpt"))}</option>
          <option value="vet">${escapeHtml(t("auth.roleVetOpt"))}</option>
        </select>
      </div>
      <div class="field">
        <label for="reg-password">${escapeHtml(t("auth.passwordLabel"))}</label>
        <div class="input-password-wrap">
          <input id="reg-password" type="password" class="input" autocomplete="new-password" required placeholder="${escapeHtml(t("auth.newPwPlaceholder"))}" />
          <button type="button" class="password-toggle" data-toggle-pw="reg-password" aria-label="${escapeHtml(t("auth.showPw"))}">${escapeHtml(t("auth.showPw"))}</button>
        </div>
        <span class="field-hint">${escapeHtml(t("auth.pwHashHint"))}</span>
        <span class="field-error" id="reg-pw-err"></span>
      </div>
      <button type="submit" class="btn btn-primary btn-block" id="reg-submit">${escapeHtml(t("auth.createBtn"))}</button>
    </form>
  `;
}

function renderForgotForm() {
  if (resetStep === 1) {
    return `
      <form id="hg-forgot-form" class="form-grid" novalidate>
        <div>
          <h2>${escapeHtml(t("auth.forgotTitle"))}</h2>
          <p class="page-subtitle">${escapeHtml(t("auth.forgotSub"))}</p>
        </div>
        <div class="field">
          <label for="fp-email">${escapeHtml(t("auth.emailLabel"))}</label>
          <input id="fp-email" type="email" class="input" required value="${escapeHtml(resetEmail)}" placeholder="${escapeHtml(t("auth.emailPlaceholder"))}" />
        </div>
        <button type="submit" class="btn btn-primary btn-block" id="fp-submit">${escapeHtml(t("auth.sendResetBtn"))}</button>
        <button type="button" class="btn btn-secondary btn-block" data-auth-tab="signin">${escapeHtml(t("auth.backToSignIn"))}</button>
      </form>
    `;
  }
  return `
    <form id="hg-reset-form" class="form-grid" novalidate>
      <div>
        <h2>${escapeHtml(t("auth.resetStep2Title"))}</h2>
        <p class="page-subtitle"><strong>${escapeHtml(resetEmail)}</strong></p>
      </div>
      ${
        resetDemoCode
          ? `<div class="notice notice-demo">
              <div><strong>${escapeHtml(t("demo.badge"))} Code:</strong> <span class="tabular" style="font-size:1.1rem;font-weight:800;">${escapeHtml(resetDemoCode)}</span></div>
            </div>`
          : ""
      }
      <div class="field">
        <label for="rs-code">${escapeHtml(t("auth.resetCodeLabel"))}</label>
        <input id="rs-code" type="text" inputmode="numeric" maxlength="6" class="input tabular" required value="${escapeHtml(resetDemoCode)}" placeholder="123456" />
      </div>
      <div class="field">
        <label for="rs-password">${escapeHtml(t("auth.newPasswordLabel"))}</label>
        <div class="input-password-wrap">
          <input id="rs-password" type="password" class="input" required placeholder="${escapeHtml(t("auth.newPwPlaceholder"))}" />
          <button type="button" class="password-toggle" data-toggle-pw="rs-password" aria-label="${escapeHtml(t("auth.showPw"))}">${escapeHtml(t("auth.showPw"))}</button>
        </div>
      </div>
      <button type="submit" class="btn btn-primary btn-block">${escapeHtml(t("auth.updatePwBtn"))}</button>
      <button type="button" class="btn btn-secondary btn-block" data-auth-tab="signin">${escapeHtml(t("auth.backToSignIn"))}</button>
    </form>
  `;
}

export function mountAuthView(root) {
  bindLanguageSelectors(root, (meta) => {
    showToast(t("lang.changedToast", { name: meta.nativeName }));
  });
  root.querySelector("#auth-install-pwa")?.addEventListener("click", () => openInstallAppModal());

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
      btn.textContent = showing ? t("auth.showPw") : t("auth.hidePw");
      btn.setAttribute("aria-label", showing ? t("auth.showPw") : t("auth.hidePw"));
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
      siForm.querySelector("#si-email-err").textContent = !email.includes("@") ? t("auth.valEmail") : "";
      siForm.querySelector("#si-pw-err").textContent = !pw ? t("auth.valPassword") : "";
      if (!email.includes("@") || !pw) return;

      const submitBtn = siForm.querySelector("#si-submit");
      submitBtn.disabled = true;
      submitBtn.textContent = t("auth.signingIn");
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
      regForm.querySelector("#reg-name-err").textContent = name.length < 2 ? t("auth.valName") : "";
      if (name.length < 2) valid = false;
      regForm.querySelector("#reg-email-err").textContent = !email.includes("@") ? t("auth.valEmail") : "";
      if (!email.includes("@")) valid = false;
      const strongPw = password.length >= 8 && /[A-Za-z]/.test(password) && /\d/.test(password);
      regForm.querySelector("#reg-pw-err").textContent = !strongPw ? t("auth.valStrongPw") : "";
      if (!strongPw) valid = false;
      if (!valid) return;

      const submitBtn = regForm.querySelector("#reg-submit");
      submitBtn.disabled = true;
      submitBtn.textContent = t("auth.creatingBtn");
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
