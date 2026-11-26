import assert from "node:assert/strict";
import { visit, until, navs, jarFetch, registerFresh, finish } from "./harness.mjs";

const step = process.argv[2];
const { window, $, $$ } = await (async () => { if (step === "user") await registerFresh("price", "Price Tester"); return visit("pricing.html"); })();
await import("../assets/js/pages/pricing.js");
await until(() => $$("#plans .plan").length === 3, 4000, "3 plan cards");
const card = (slug) => $(`.plan[data-plan=${slug}]`);
const txt = (n) => n.textContent.replace(/\s+/g, " ").trim();

assert.deepEqual($$("#plans .plan h3").map((h) => h.textContent), ["Free", "Pro", "Enterprise"]);
assert.ok(card("pro").classList.contains("is-featured") && /Recommended/.test(txt(card("pro"))));
assert.equal($$(".plan.is-featured").length, 1);
assert.match($("#notice").textContent, /placeholder/i);
assert.match(txt(card("free").querySelector(".price")), /^Free/);
assert.match(txt(card("pro").querySelector(".price")), /\$15 \/ month/);
assert.match(txt(card("pro").querySelector(".limit")), /500 model runs per day/);

// billing toggle: yearly shows the per-month equivalent, the yearly total and the saving
const radios = $$(".seg [role=radio]");
assert.equal(radios[0].getAttribute("aria-checked"), "true");
assert.match(radios[1].textContent, /Save 20%/);
radios[1].click();
assert.equal($$(".seg [role=radio]")[1].getAttribute("aria-checked"), "true");
assert.match(txt(card("pro").querySelector(".price")), /\$12 \/ month/);
assert.match(txt(card("pro").querySelector(".per")), /Billed \$144 yearly/);
assert.match(txt(card("free").querySelector(".price")), /^Free/, "free stays free");
$$(".seg [role=radio]")[0].click();
assert.match(txt(card("pro").querySelector(".price")), /\$15/);

// comparison table is data driven and accessible
const heads = $$("#compare-table thead th").map((t) => t.textContent);
assert.deepEqual(heads, ["Feature", "Free", "Pro", "Enterprise"]);
const row = (label) => $$("#compare-table tbody tr").find((r) => r.querySelector("th").textContent === label);
assert.ok(row("Model runs per day") && /20/.test(row("Model runs per day").textContent));
assert.match(row("Basic mathematical models").textContent, /Included.*Not included.*Not included/);
assert.match(row("Dedicated support").textContent, /Not included.*Not included.*Included/);
assert.ok($("#compare-table .sr-only"), "icons have text alternatives");
assert.equal(card("enterprise").querySelector("a.btn-primary").getAttribute("href"), "legal.html#contact");

if (step === "anon") {
  assert.equal(card("free").querySelector("a.btn-primary").getAttribute("href"), "login.html?mode=register&next=pricing.html");
  [...card("pro").querySelectorAll("button")].find((b) => /Choose Pro/.test(b.textContent)).click();
  await until(() => navs.length, 1000);
  assert.deepEqual(navs, ["login.html?next=pricing.html"], "paid plan requires login");
  console.log("OK pricing (anonymous): cards, recommended, placeholder notice, billing toggle + savings, comparison table, CTAs");
} else {
  assert.ok(card("free").classList.contains("is-current"));
  const cur = card("free").querySelector("button");
  assert.ok(cur.disabled && /Current plan/.test(cur.textContent));
  [...card("pro").querySelectorAll("button")].find((b) => /Choose Pro/.test(b.textContent)).click();
  await until(() => $(".modal"), 3000, "billing-unavailable dialog");
  assert.match($(".modal").textContent, /Billing isn't available yet/);
  assert.match($(".modal").textContent, /not configured/i);
  $(".modal button").click();
  assert.equal($(".modal"), null);
  const sub = await (await jarFetch("/api/billing/subscription")).json();
  assert.equal(sub.plan_slug, "free"); assert.equal(sub.is_default, true, "no subscription created without payment");
  assert.ok(!card("pro").classList.contains("is-current"));
  console.log("OK pricing (signed in): current plan marked, paid checkout explains billing is unconfigured, nothing activated");
}
finish();
