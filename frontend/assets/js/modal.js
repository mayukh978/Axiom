import { el } from "./dom.js";

let seq = 0;

/** Accessible modal: focus moves in, Tab is trapped, Escape/backdrop dismiss, focus is restored on close. */
export function openModal({ title, body, actions = [], onDismiss }) {
  const prev = document.activeElement;
  const id = `modal-title-${++seq}`;
  const modal = el("div", { class: "modal", role: "dialog", "aria-modal": "true", "aria-labelledby": id },
    el("h2", { id }, title), body, el("div", { class: "modal-actions" }, actions));
  const backdrop = el("div", { class: "modal-backdrop" }, modal);

  const close = () => { document.removeEventListener("keydown", onKey, true); backdrop.remove(); prev?.focus?.(); };
  const dismiss = () => { close(); onDismiss?.(); };
  function onKey(e) {
    if (e.key === "Escape") { e.stopPropagation(); dismiss(); return; }
    if (e.key !== "Tab") return;
    const f = [...modal.querySelectorAll("button, [href], input, select, textarea")].filter((n) => !n.disabled);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  document.addEventListener("keydown", onKey, true);
  backdrop.addEventListener("mousedown", (e) => { if (e.target === backdrop) dismiss(); });
  document.body.append(backdrop);
  (modal.querySelector("[data-autofocus]") || modal.querySelector("button, input"))?.focus();
  return { close, modal };
}

export function confirmDialog({ title, message, confirmLabel = "Confirm", danger = false }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; m.close(); resolve(v); };
    const m = openModal({
      title, body: el("p", {}, message), onDismiss: () => finish(false),
      actions: [
        el("button", { class: "btn btn-ghost", type: "button", "data-autofocus": true, onClick: () => finish(false) }, "Cancel"),
        el("button", { class: `btn ${danger ? "btn-danger" : "btn-primary"}`, type: "button", "data-confirm": true, onClick: () => finish(true) }, confirmLabel),
      ],
    });
  });
}
