/** Installable Progressive Web App (PWA) dialog:
 * - Triggers the browser's native install prompt when supported (beforeinstallprompt)
 * - Explains browser-specific menu steps when manual installation is required (iOS Safari, etc.)
 * - Honestly describes PWA capabilities, offline cache hygiene, and HTTPS requirements
 */

import { openModal } from "./modal.js";
import { showToast } from "./toast.js";
import {
  getManualInstallGuide,
  getPwaState,
  promptNativePwaInstall,
} from "../services/pwaService.js";
import { t } from "../i18n/index.js";
import { escapeHtml } from "../utils/format.js";

export function openInstallAppModal() {
  const pwa = getPwaState();
  const guide = getManualInstallGuide(pwa.platform);

  openModal({
    title: t("pwa.modalTitle"),
    subtitle: t("pwa.modalSubtitle"),
    bodyHtml: `
      <div style="display:grid;gap:14px;">
        ${
          pwa.isInstalled
            ? `<div class="notice notice-ok" role="status">
                <div>
                  <strong>${escapeHtml(t("pwa.installedBadge"))}:</strong> ${escapeHtml(t("pwa.installedDesc"))}
                </div>
              </div>`
            : pwa.canPromptInstall
              ? `<div class="notice notice-ok" role="status">
                  <div>
                    <strong>${escapeHtml(t("pwa.readyTitle"))}</strong> ${escapeHtml(t("pwa.readyDesc"))}
                  </div>
                </div>`
              : `<div class="notice notice-info" role="note">
                  <div>
                    <strong>${escapeHtml(guide.browserLabel)}:</strong> ${escapeHtml(t("pwa.menuHint"))}
                  </div>
                </div>`
        }

        ${
          !pwa.isSecureContext
            ? `<div class="notice notice-warning" role="alert">
                <div>
                  <strong>HTTPS Required for Publishing:</strong> Browsers only enable PWA installation and Service Workers on <strong>HTTPS</strong> origins (or <code>localhost</code> during local testing). Publish HerdGuard over HTTPS so farmers can install it from your website.
                </div>
              </div>`
            : ""
        }

        <div class="card-subtle" style="display:grid;gap:10px;">
          <div style="display:flex;align-items:center;gap:12px;">
            <img src="./icons/icon-192.png" alt="HerdGuard app icon" width="52" height="52" style="border-radius:12px;border:1px solid var(--border-subtle);flex-shrink:0;" />
            <div>
              <strong>HerdGuard (Progressive Web App)</strong>
              <div style="font-size:0.84rem;color:var(--ink-secondary);">
                Runs full-screen in standalone mode with touch, mouse, and keyboard support plus offline access to cached herd records.
              </div>
            </div>
          </div>

          ${
            !pwa.isInstalled
              ? `<div>
                  <strong style="font-size:0.86rem;">How to install in ${escapeHtml(guide.browserLabel)}:</strong>
                  <ol style="margin:6px 0 0;padding-inline-start:20px;display:grid;gap:5px;font-size:0.88rem;color:var(--ink-secondary);">
                    ${guide.steps.map((s) => `<li>${escapeHtml(s)}</li>`).join("")}
                  </ol>
                </div>`
              : ""
          }
        </div>

        <div class="card-subtle" style="display:grid;gap:6px;font-size:0.84rem;color:var(--ink-secondary);">
          <strong style="color:var(--ink-primary);">Offline &amp; Privacy Guarantees</strong>
          <ul style="margin:0;padding-inline-start:18px;display:grid;gap:4px;">
            <li>App shell &amp; essential farm data stay available offline; queued changes sync automatically when connectivity returns.</li>
            <li>Passwords and authentication tokens are <strong>never</strong> cached by the Service Worker.</li>
            <li>Signing out or switching accounts clears cached farm snapshots and pending local queues from this device.</li>
            <li>HerdGuard is an installable web app (PWA) installed directly from this website — it is not distributed as a native app-store app unless separately packaged and published later.</li>
          </ul>
        </div>
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>${escapeHtml(t("common.close"))}</button>
      ${
        pwa.canPromptInstall && !pwa.isInstalled
          ? `<button type="button" class="btn btn-primary" id="pwa-trigger-install">${escapeHtml(t("pwa.installNowBtn"))}</button>`
          : ""
      }
    `,
    onMount(panel, close) {
      panel.querySelector("#pwa-trigger-install")?.addEventListener("click", async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        const res = await promptNativePwaInstall();
        if (res.outcome === "accepted") {
          showToast(t("pwa.installedToast"));
          close();
        } else if (res.outcome === "dismissed") {
          showToast(t("pwa.dismissedToast"), "info");
          close();
        } else {
          btn.disabled = false;
          showToast("Use the browser menu steps shown above to install HerdGuard.", "info");
        }
      });
    },
  });
}
