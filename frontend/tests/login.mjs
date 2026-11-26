import assert from "node:assert/strict";
import { visit, until, sleep, calls, navs, jar, fire, finish } from "./harness.mjs";

const email = `e2e${Date.now()}@mathmail.org`, pw = "correct-horse-1";
const { window, $, $$ } = await visit("login.html", { search: "?mode=register&next=models.html" });
await import("../assets/js/pages/login.js");

// register mode from ?mode=register
assert.equal($('[role=tab][aria-selected=true]').dataset.mode, "register");
assert.equal($("#name-field").hidden, false);
assert.equal($("#password-hint").hidden, false);

const submit = async () => { fire(window, $("#auth-form"), "submit"); await sleep(30); await until(() => !$("#submit-btn").disabled, 5000, "request to finish"); };
const authCalls = () => calls.filter((c) => c.includes("/api/auth/") && !c.includes("/me")).length;

// client-side validation: nothing is sent, errors are announced inline and linked via aria
await submit();
assert.equal(authCalls(), 0, "no request while the form is invalid");
assert.match($("#email-error").textContent, /valid email/i);
assert.match($("#password-error").textContent, /password/i);
assert.match($("#display_name-error").textContent, /display name/i);
assert.equal($("#email").getAttribute("aria-invalid"), "true");
assert.equal($("#email").getAttribute("aria-describedby"), "email-error");

$("#email").value = email; $("#display_name").value = "E2E Tester"; $("#password").value = "short";
await submit();
assert.match($("#password-error").textContent, /8 to 128/);
assert.equal(authCalls(), 0);

// password visibility toggle
$("#toggle-password").click();
assert.equal($("#password").type, "text"); assert.equal($("#toggle-password").getAttribute("aria-pressed"), "true");
$("#toggle-password").click();
assert.equal($("#password").type, "password");

// successful registration: cookie set, redirected to the validated ?next= page
$("#password").value = pw;
fire(window, $("#auth-form"), "submit");
await until(() => navs.includes("models.html"), 5000, "redirect to ?next page");
assert.equal(authCalls(), 1);
assert.ok(jar.has("access_token"), "session cookie stored");
assert.equal($("#form-alert").hidden, true);
assert.equal($("#submit-btn").disabled, true, "button stays busy while navigating away");
// Back-button restore from the bfcache must not leave a stuck spinner
const ev = new window.Event("pageshow"); Object.defineProperty(ev, "persisted", { value: true }); window.dispatchEvent(ev);
assert.equal($("#submit-btn").disabled, false, "bfcache restore re-enables the form");

// duplicate email: server message, no redirect side effects
navs.length = 0;
await submit();
assert.equal($("#form-alert").hidden, false);
assert.match($("#form-alert").textContent, /already exists/i);
assert.equal(navs.length, 0);

// server-side validation errors map onto fields (client check bypassed with a value the client accepts but server rejects)
$("#email").value = "a@b..com"; // passes the loose client regex; the server rejects consecutive dots
await submit();
assert.ok($("#email-error").textContent.length > 0 || !$("#form-alert").hidden, "server validation surfaced");

// login mode: generic failure message, then lockout
$('[role=tab][data-mode=login]').click();
assert.equal($("#name-field").hidden, true);
$("#email").value = email;
$("#password").value = "wrong-password-1";
await submit();
assert.match($("#form-alert").textContent, /invalid email or password/i);
for (let i = 0; i < 4; i++) await submit();
$("#password").value = pw;           // even the right password is refused while locked
await submit();
assert.match($("#form-alert").textContent, /too many failed attempts/i);

// redirect safety: only same-site pages are accepted
const { safeNext } = await import("../assets/js/auth.js");
for (const bad of ["https://evil.example", "//evil.example", "javascript:alert(1)", "../x.html", "models.html?x=1", ""]) assert.equal(safeNext(bad), "index.html", bad);
assert.equal(safeNext("models.html#history"), "models.html#history");

console.log("OK login/register E2E: validation, aria, toggle, register+cookie, duplicate, lockout, safe redirects");
finish();
