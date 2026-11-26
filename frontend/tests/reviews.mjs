import assert from "node:assert/strict";
import { visit, until, sleep, calls, jar, jarFetch, registerFresh, fire, finish } from "./harness.mjs";

const step = process.argv[2];
const txt = (n) => n.textContent.replace(/\s+/g, " ").trim();
const post = (rating, text) => jarFetch("/api/reviews", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rating, text }) });

if (step === "many") {
  for (let i = 0; i < 8; i++) { await registerFresh("many", `Reviewer ${i}`); assert.equal((await post(3 + (i % 3), `Generated review number ${i} for pagination.`)).status, 201); }
  jar.clear();
}
if (step === "user") await registerFresh("rev", "Review Tester");
const { window, $, $$ } = await visit("reviews.html");
await import("../assets/js/pages/reviews.js");
const api0 = await (await jarFetch("/api/reviews?limit=10")).json();
await until(() => $$("#review-list .review").length === api0.reviews.length, 4000, "first page of reviews");
const ratings = () => $$("#review-list .review .stars").map((s) => Number(s.getAttribute("aria-label")[0]));

if (step === "anon") {
  assert.ok($$("#review-list .review .badge-warn").length > 0, "demo reviews labelled");
  assert.ok($$(".bar-row").length === 5 && $$(".bar[aria-label]").length === 5);
  assert.equal(txt($("#demo-note")).includes("demonstration"), true);
  const caption = txt($(".big-rating small"));
  assert.ok(api0.real_count === 0 ? /Demonstration content only/.test(caption) : /user-submitted/.test(caption));
  $("#sort").value = "highest"; fire(window, $("#sort"), "change");
  await until(() => calls.some((c) => c.includes("sort=highest")), 2000);
  await sleep(300);
  const r = ratings(); assert.deepEqual(r, [...r].sort((a, b) => b - a), "highest-rated first");
  assert.equal($("#review-form-box a.btn-primary").getAttribute("href"), "login.html?next=reviews.html");
  assert.equal($("#review-form"), null, "no form for anonymous visitors");
  console.log("OK reviews (anonymous): demo labelling, distribution, sort, login prompt");
}

if (step === "user") {
  assert.match(txt($("#review-form-box")), /Posting as Review Tester/);
  const posts = () => calls.filter((c) => c.startsWith("POST /api/reviews")).length;
  fire(window, $("#review-form"), "submit");
  assert.match($("#rating-error").textContent, /Choose a rating/); assert.match($("#text-error").textContent, /at least 10/);
  assert.equal(posts(), 0, "invalid form sends nothing");
  $("#rate-4").click();                                   // radio -> change event -> stars painted
  assert.equal($$(".rating-input label.on").length, 4);
  $("#review-text").value = "too short"; fire(window, $("#review-text"), "input");
  fire(window, $("#review-form"), "submit");
  assert.equal(posts(), 0); assert.match($("#text-error").textContent, /at least 10/);
  $("#review-text").value = "  Clear explanations and the metrics matched my own calculations.  "; fire(window, $("#review-text"), "input");
  assert.match($(".counter").textContent, /\d+ \/ 1000/);
  fire(window, $("#review-form"), "submit");
  await until(() => posts() === 1 && $("#review-list .review .who strong")?.textContent === "Review Tester", 4000, "new review at top");
  const first = $("#review-list .review");
  assert.equal(first.querySelector(".badge-warn"), null, "user review is not demo content");
  assert.equal(first.querySelector("p").textContent, "Clear explanations and the metrics matched my own calculations.", "text trimmed");
  assert.match(txt($(".big-rating small")), /1 user-submitted review/);
  assert.equal($(".big-rating .num").textContent, "4.0", "headline rating uses real reviews only");
  assert.equal($("#review-text").value, "", "form reset");
  // a second review by the same user is refused with a clear message
  $("#rate-5").click(); $("#review-text").value = "Trying to post a second review now."; fire(window, $("#review-text"), "input");
  fire(window, $("#review-form"), "submit");
  await until(() => !$("#review-alert").hidden, 3000, "duplicate message");
  assert.match($("#review-alert").textContent, /already submitted/i);
  assert.equal($("#review-submit").disabled, false);
  console.log("OK reviews (signed in): validation, star input, submit, ordering, real-only rating, duplicate refused");
}

if (step === "many") {
  const total = api0.count;
  assert.ok(total > 10, "enough reviews to paginate");
  assert.equal($$("#review-list .review").length, 10);
  assert.equal($("#load-more").hidden, false);
  $("#load-more").click();
  await until(() => $$("#review-list .review").length === total, 4000, "second page appended");
  assert.equal($("#load-more").hidden, true);
  assert.equal(new Set($$("#review-list .review").map((r) => r.dataset.id)).size, total, "no duplicates across pages");
  console.log(`OK reviews (pagination): 10 then ${total}, no duplicates`);
}
finish();
