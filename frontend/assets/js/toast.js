import { el } from "./dom.js";

export function toast(message, { kind = "ok", ms = 2400 } = {}) {
  let host = document.getElementById("toasts");
  if (!host) { host = el("div", { class: "toasts", id: "toasts", role: "status", "aria-live": "polite" }); document.body.append(host); }
  const t = el("div", { class: `toast ${kind}` }, message);
  host.append(t);
  setTimeout(() => t.remove(), ms);
}
