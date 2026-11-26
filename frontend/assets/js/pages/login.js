import { initLayout } from "../layout.js";
import { login, register, safeNext } from "../auth.js";
import { ApiError, errorMessage } from "../api.js";
import { el, icon } from "../dom.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const next = safeNext(params.get("next"));
let mode = params.get("mode") === "register" ? "register" : "login";
let busy = false;

const user = await initLayout();
if (user) { location.replace(next); }

const form = $("auth-form"), alertBox = $("form-alert");
const fields = { email: $("email"), password: $("password"), display_name: $("display_name") };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function setError(name, msg) {
  const input = fields[name], out = $(`${name}-error`);
  out.textContent = msg || "";
  if (msg) { input.setAttribute("aria-invalid", "true"); input.setAttribute("aria-describedby", `${name}-error`); }
  else { input.removeAttribute("aria-invalid"); input.removeAttribute("aria-describedby"); }
}
const clearErrors = () => { Object.keys(fields).forEach((k) => setError(k, "")); alertBox.hidden = true; alertBox.textContent = ""; };
function showAlert(msg) { alertBox.textContent = msg; alertBox.hidden = false; }

function validate() {
  const v = Object.fromEntries(Object.entries(fields).map(([k, i]) => [k, i.value]));
  const errs = {};
  if (!EMAIL_RE.test(v.email.trim())) errs.email = "Enter a valid email address.";
  if (!v.password) errs.password = "Enter your password.";
  else if (mode === "register" && (v.password.length < 8 || v.password.length > 128)) errs.password = "Use 8 to 128 characters.";
  if (mode === "register" && !v.display_name.trim()) errs.display_name = "Enter a display name.";
  else if (v.display_name.trim().length > 80) errs.display_name = "Use at most 80 characters.";
  return { v, errs };
}

function setBusy(on) {
  busy = on;
  const btn = $("submit-btn");
  btn.disabled = on;
  btn.replaceChildren(...(on ? [el("span", { class: "spinner", "aria-hidden": "true" }), mode === "register" ? " Creating account…" : " Signing in…"]
    : [mode === "register" ? "Create account" : "Log in"]));
}

function applyMode(m) {
  mode = m;
  clearErrors();
  const reg = m === "register";
  $("name-field").hidden = !reg;
  $("title").textContent = reg ? "Create your account" : "Welcome back";
  $("subtitle").textContent = reg ? "Start modelling in minutes." : "Log in to run models and chat.";
  fields.password.autocomplete = reg ? "new-password" : "current-password";
  $("password-hint").hidden = !reg;
  document.querySelectorAll('[role="tab"]').forEach((t) => t.setAttribute("aria-selected", String(t.dataset.mode === m)));
  document.title = `${reg ? "Sign up" : "Log in"} | Axiom`;
  setBusy(false);
}

document.querySelectorAll('[role="tab"]').forEach((t) => t.addEventListener("click", () => { if (!busy) applyMode(t.dataset.mode); }));

const toggle = $("toggle-password");
toggle.append(icon("eye"));
toggle.addEventListener("click", () => {
  const show = fields.password.type === "password";
  fields.password.type = show ? "text" : "password";
  toggle.setAttribute("aria-pressed", String(show));
  toggle.setAttribute("aria-label", show ? "Hide password" : "Show password");
  toggle.replaceChildren(icon(show ? "eye-off" : "eye"));
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (busy) return;
  clearErrors();
  const { v, errs } = validate();
  if (Object.keys(errs).length) {
    Object.entries(errs).forEach(([k, m]) => setError(k, m));
    fields[Object.keys(errs)[0]].focus();
    return;
  }
  setBusy(true);
  try {
    if (mode === "register") await register(v.email.trim(), v.password, v.display_name.trim());
    else await login(v.email.trim(), v.password);
    location.href = next;
  } catch (err) {
    setBusy(false);
    if (err instanceof ApiError && err.status === 422 && err.fields?.length) {
      let any = false;
      err.fields.forEach(({ field, message }) => { if (fields[field]) { setError(field, message); any = true; } });
      if (!any) showAlert(err.message);
    } else showAlert(errorMessage(err));
  }
});

// Returning via Back after a successful login can restore this page from the bfcache with the button still busy.
window.addEventListener("pageshow", (e) => { if (e.persisted) { busy = false; applyMode(mode); } });

applyMode(mode);
