// Runs the real landing-page script in jsdom against a running backend.
//   BASE_URL=http://127.0.0.1:8000 npm test          (backend must be up and migrated)
//   MOCK_USER=admin|user  simulates a signed-in header (mocks only /api/auth/me)
import { JSDOM, VirtualConsole } from "jsdom";
import assert from "node:assert/strict";

const BASE = process.env.BASE_URL || "http://127.0.0.1:8000";
const MOCK = process.env.MOCK_USER;
const DEAD = process.env.EXPECT_DOWN === "1"; // API calls are redirected to a dead port

const html = await (await fetch(BASE + "/index.html")).text(); // page itself always comes from the live server
const vc = new VirtualConsole(); vc.on("jsdomError", () => {}); // jsdom has no canvas
const dom = new JSDOM(html, { url: "http://localhost/index.html", virtualConsole: vc });
const { window } = dom;
Object.assign(globalThis, { window, document: window.document, location: window.location, Node: window.Node,
  HTMLElement: window.HTMLElement, matchMedia: () => ({ matches: false }), performance, requestAnimationFrame: () => 0, cancelAnimationFrame() {} });
window.matchMedia = globalThis.matchMedia;
const realFetch = globalThis.fetch;
globalThis.fetch = (url, opts) => {
  if (MOCK && String(url).endsWith("/api/auth/me")) {
    return Promise.resolve(new Response(JSON.stringify({ id: 1, email: "a@b.org", display_name: "Ada", role: MOCK, avatar_url: null, created_at: "2026-01-01T00:00:00Z" }),
      { status: 200, headers: { "content-type": "application/json" } }));
  }
  return realFetch(String(url).startsWith("/") ? BASE + url : url, opts);
};
if (DEAD) { const f = globalThis.fetch; globalThis.fetch = (u, o) => f(String(u).startsWith("/") ? "http://127.0.0.1:1" + u : u, o); }

await import("../assets/js/pages/landing.js");
await new Promise((r) => setTimeout(r, 1500));

const $$ = (s) => [...document.querySelectorAll(s)];
const text = (s) => $$(s).map((n) => n.textContent.trim());

// header: required links all present and pointing at the right pages
const nav = Object.fromEntries($$(".primary-nav a").map((a) => [a.textContent, a.getAttribute("href")]));
assert.deepEqual(nav, { Home: "index.html", "Mathematical Models": "models.html", Pricing: "pricing.html", Reviews: "reviews.html", "Our Team": "team.html" });
assert.equal(document.querySelector(".nav-actions a.btn-ghost").getAttribute("href"), "chat.html");
assert.equal(document.querySelector(".primary-nav a[aria-current=page]").textContent, "Home");
const footerLinks = text(".footer-grid a");
for (const l of ["About", "Documentation", "Contact", "Privacy Policy", "Terms of Service"]) assert.ok(footerLinks.includes(l), `footer missing ${l}`);

if (MOCK) {
  assert.ok(document.querySelector(".user-btn"), "user menu");
  assert.equal(document.querySelector(".user-name").textContent, "Ada");
  assert.equal(!!document.querySelector('.menu a[href="admin.html"]'), MOCK === "admin");
  assert.equal(document.querySelector("[data-auth-cta]").getAttribute("href"), "models.html");
  assert.equal(document.querySelector(".nav-actions a.btn-primary"), null, "no Login button when signed in");
  console.log(`OK signed-in header (${MOCK})`);
} else if (DEAD) {
  const errs = $$(".state.error");
  assert.ok(errs.length >= 1, "sections must show an error state");
  assert.equal($$(".model-card, .plan, .quote").length, 0, "no fabricated content when backend is down");
  assert.ok(errs.every((e) => e.querySelector("button")), "retry button present");
  console.log("OK backend-down states");
} else {
  assert.equal(document.querySelector(".nav-actions a.btn-primary").getAttribute("href"), "login.html");
  assert.equal($$("#models-grid .model-card").length, 8, "8 models from the API");
  assert.equal($$("#pricing-preview .plan").length, 3);
  assert.equal($$("#pricing-preview .is-featured").length, 1);
  assert.ok(document.getElementById("pricing-note")?.textContent.includes("placeholder"), "placeholder pricing disclosed");
  const q = $$("#reviews-preview .quote");
  assert.equal(q.length, 3);
  assert.ok(q.every((c) => c.querySelector(".badge-warn")), "demo reviews are labelled");
  assert.ok(q.every((c) => c.querySelector(".stars").getAttribute("aria-label").endsWith("out of 5 stars")));
  assert.ok($$("#models-grid .math").every((m) => m.textContent.length > 3), "equations rendered or shown as fallback text");
  assert.equal(document.querySelector("[data-auth-cta]").getAttribute("href"), "login.html?mode=register");
  assert.ok(document.querySelectorAll("svg.icon").length > 10, "icons hydrated");
  console.log("OK landing (anonymous): 8 models, 3 plans, 3 labelled demo reviews");
}
process.exit(0);
