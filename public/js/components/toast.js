/** Accessible live-region toast notifications. */

import { escapeHtml } from "../utils/format.js";

export function showToast(message, type = "success", durationMs = 4200) {
  const root = document.getElementById("toast-root");
  if (!root) return;
  const el = document.createElement("div");
  el.className = `toast toast-${type}`;
  el.setAttribute("role", type === "error" ? "alert" : "status");
  el.innerHTML = `
    <span>${escapeHtml(message)}</span>
    <button type="button" class="btn btn-sm" style="min-height:32px;padding:4px 8px;background:rgba(255,255,255,0.14);color:#fff;" aria-label="Dismiss notification">✕</button>
  `;
  const remove = () => {
    if (el.parentNode) el.parentNode.removeChild(el);
  };
  el.querySelector("button").addEventListener("click", remove);
  root.appendChild(el);
  if (durationMs > 0) {
    setTimeout(remove, durationMs);
  }
}
