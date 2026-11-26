import { initLayout } from "../layout.js";
import { api, ApiError } from "../api.js";
import { safeNext } from "../auth.js";
import { el, icon } from "../dom.js";

// Fixed, safe copy only: the ?code= value selects an entry and is never echoed into the page.
const ERRORS = {
  400: ["Invalid request", "That request couldn't be processed. Go back and check what you entered.", false],
  401: ["Sign in required", "You need to log in to view this page.", false],
  403: ["Access denied", "You don't have permission to view this page.", false],
  404: ["Page not found", "The page you're looking for doesn't exist or has moved.", false],
  422: ["Invalid request", "Some of the information sent wasn't valid. Go back and check your input.", false],
  500: ["Something went wrong", "An unexpected error occurred on our side. It has been logged. Please try again in a moment.", true],
  502: ["Bad gateway", "An upstream service didn't respond correctly. Please try again shortly.", true],
  503: ["Service unavailable", "The service is temporarily unavailable. Please try again shortly.", true],
  0: ["Can't reach the server", "The backend isn't responding. Check your connection, then try again.", true],
};
const FALLBACK = ["Unexpected error", "Something unexpected happened. You can return to the home page.", false];

const params = new URLSearchParams(location.search);
const raw = params.get("code");
const code = /^\d{1,3}$/.test(raw ?? "") ? Number(raw) : null;
const [title, message, canRetry] = (code !== null && ERRORS[code]) || FALLBACK;
const shown = code !== null && ERRORS[code] ? String(code) : "Error";

function art() {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 460 130"); svg.setAttribute("role", "img"); svg.setAttribute("aria-label", "A curve that breaks off in the middle");
  const mk = (tag, attrs) => { const n = document.createElementNS(ns, tag); Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v)); return n; };
  svg.append(
    mk("path", { class: "err-draw", d: "M10 90 C 60 20, 110 20, 160 70 S 215 105, 225 80", fill: "none", stroke: "#3b82f6", "stroke-width": 3, "stroke-linecap": "round" }),
    mk("path", { d: "M235 76 L 262 76", fill: "none", stroke: "#475569", "stroke-width": 3, "stroke-dasharray": "2 8", "stroke-linecap": "round" }),
    mk("path", { class: "err-draw", d: "M272 80 C 300 100, 340 110, 370 60 S 430 10, 450 40", fill: "none", stroke: "#22d3ee", "stroke-width": 3, "stroke-linecap": "round", style: "animation-delay:.5s" }));
  [[40, 70], [90, 38], [140, 52], [190, 86], [310, 104], [360, 76], [405, 38]].forEach(([x, y], i) =>
    svg.append(mk("circle", { cx: x, cy: y, r: 3.2, fill: i < 4 ? "#93c5fd" : "#67e8f9", opacity: 0.8 })));
  return svg;
}

const user = await initLayout();
document.title = `${shown} · ${title} | Axiom`;

const actions = el("div", { class: "error-actions" }, el("a", { class: "btn btn-primary", href: "index.html" }, icon("home"), "Return Home"));
const status = el("div", { class: "status-pill", "aria-live": "polite" }, el("i"), el("span", {}, "Checking backend…"));
const note = el("p", { class: "muted", role: "status", style: "margin-top:1rem;min-height:1.4em" });

if (canRetry) {
  const btn = el("button", { class: "btn btn-ghost", type: "button" }, icon("refresh"), "Retry");
  btn.addEventListener("click", async () => {
    btn.disabled = true; note.textContent = "Checking…";
    try {
      await api.get("/api/health");
      const back = safeNext(params.get("from"), null);
      if (back) location.href = back; else if (history.length > 1) history.back(); else location.href = "index.html";
    } catch (e) {
      note.textContent = e instanceof ApiError && e.status === 0 ? "Still can't reach the server. Please try again shortly." : "The server responded with an error. Please try again shortly.";
      btn.disabled = false;
    }
  });
  actions.append(btn);
}
if ((code === 401 || code === 403) && !user) actions.append(el("a", { class: "btn btn-ghost", href: "login.html" }, "Log in"));

document.getElementById("error-root").replaceChildren(
  el("div", { class: "error-art" }, art()),
  el("p", { class: "error-code", "aria-hidden": "true" }, shown),
  el("h1", {}, title), el("p", { class: "lead" }, message), actions, note, status);

try {
  await api.get("/api/health");
  status.className = "status-pill ok"; status.lastChild.textContent = "Backend online";
} catch {
  status.className = "status-pill down"; status.lastChild.textContent = "Backend unreachable";
}
