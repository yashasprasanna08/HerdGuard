/** Accessible modal and confirmation dialog manager with Escape and backdrop dismissal. */

import { escapeHtml } from "../utils/format.js";

let activeCleanup = null;

export function closeModal() {
  const root = document.getElementById("modal-root");
  if (activeCleanup) {
    activeCleanup();
    activeCleanup = null;
  }
  if (root) root.innerHTML = "";
}

export function openModal({ title, subtitle = "", bodyHtml, footerHtml = "", large = false, onMount = null, onClose = null }) {
  closeModal();
  const root = document.getElementById("modal-root");
  if (!root) return;

  const prevFocus = document.activeElement;
  root.innerHTML = `
    <div class="modal-backdrop" role="presentation">
      <div class="modal-panel ${large ? "modal-lg" : ""}" role="dialog" aria-modal="true" aria-labelledby="hg-modal-title">
        <div class="modal-header">
          <div>
            <h2 id="hg-modal-title">${escapeHtml(title)}</h2>
            ${subtitle ? `<p class="page-subtitle" style="margin-top:4px;">${escapeHtml(subtitle)}</p>` : ""}
          </div>
          <button type="button" class="icon-btn" data-modal-close aria-label="Close dialog">✕</button>
        </div>
        <div class="modal-body">${bodyHtml}</div>
        ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ""}
      </div>
    </div>
  `;

  const backdrop = root.querySelector(".modal-backdrop");
  const panel = root.querySelector(".modal-panel");

  const handleClose = () => {
    closeModal();
    if (onClose) onClose();
    if (prevFocus && typeof prevFocus.focus === "function") {
      try { prevFocus.focus(); } catch {}
    }
  };

  const onKeyDown = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      handleClose();
    }
  };

  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) handleClose();
  });
  root.querySelectorAll("[data-modal-close]").forEach((btn) => {
    btn.addEventListener("click", handleClose);
  });
  document.addEventListener("keydown", onKeyDown);

  activeCleanup = () => {
    document.removeEventListener("keydown", onKeyDown);
  };

  if (onMount) {
    onMount(panel, handleClose);
  }

  const firstFocusable = panel.querySelector("input, select, textarea, button:not([data-modal-close])") || panel.querySelector("button");
  if (firstFocusable) firstFocusable.focus();
}

export function confirmDialog({ title, message, confirmLabel = "Confirm", danger = false, onConfirm }) {
  openModal({
    title,
    bodyHtml: `<p style="color:var(--ink-secondary);line-height:1.55;">${escapeHtml(message)}</p>`,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Cancel</button>
      <button type="button" class="btn ${danger ? "btn-danger" : "btn-primary"}" id="hg-confirm-ok">${escapeHtml(confirmLabel)}</button>
    `,
    onMount(panel, close) {
      panel.querySelector("#hg-confirm-ok").addEventListener("click", async () => {
        close();
        if (onConfirm) await onConfirm();
      });
    },
  });
}
