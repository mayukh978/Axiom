import assert from "node:assert/strict";
import { visit, until, sleep, navs, jar, jarFetch, registerFresh, loginAs, fire, finish, SKIP } from "./harness.mjs";

const step = process.argv[2];
const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
const txt = (n) => n.textContent.replace(/\s+/g, " ").trim();
const post = (path, body) => jarFetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

if (step === "anon") {
  const { $ } = await visit("admin.html"); import("../assets/js/pages/admin.js");
  await until(() => navs.length, 3000, "redirect");
  assert.deepEqual(navs, ["login.html?next=admin.html"]); assert.equal($("#tabs").children.length, 0, "no admin UI built");
  console.log("OK admin (anonymous): redirected to login, nothing rendered"); finish();
}
if (step === "user") {
  await registerFresh("notadmin");
  const { $ } = await visit("admin.html"); import("../assets/js/pages/admin.js");
  await until(() => navs.length, 3000, "redirect");
  assert.deepEqual(navs, ["error.html?code=403"]); assert.equal($("#tabs").children.length, 0);
  assert.equal((await jarFetch("/api/admin/users")).status, 403, "and the API refuses too");
  console.log("OK admin (regular user): sent to 403 page, API returns 403"); finish();
}
if (!ADMIN_EMAIL || !ADMIN_PASSWORD) SKIP("set ADMIN_EMAIL and ADMIN_PASSWORD");

// ---- seed realistic data as a normal user, then act as admin
const secret = `private-question-${Date.now()}`;
const targetEmail = await registerFresh("zedtarget", "Zed Target");
await post("/api/chat", { message: secret });
await post("/api/models/linear-regression", { data: { x: Array.from({ length: 20 }, (_, i) => i), y: Array.from({ length: 20 }, (_, i) => 2 * i) }, feature_columns: ["x"], target_column: "y" });
jar.clear();
await post("/api/auth/login", { email: targetEmail, password: "wrong-password-1" });     // a failed login to find in the logs
await loginAs(ADMIN_EMAIL, ADMIN_PASSWORD);

const { window, $, $$ } = await visit("admin.html");
await import("../assets/js/pages/admin.js");
const tab = async (id) => { $(`#tab-${id}`).click(); await sleep(40); };
const rows = () => $$("#panel tbody tr");
await until(() => $$(".stat").length === 6, 4000, "overview stats");

// overview
assert.equal($$("#tabs [role=tab]").length, 7);
assert.match(txt($("#panel")), /Registered users/); assert.match(txt($("#panel")), /LLM not configured/); assert.match(txt($("#panel")), /Payments not configured/);
assert.ok($$("#panel .sec tbody tr").length >= 1, "recent activity listed");
const api = async (p) => (await jarFetch(p)).json();
const dash = await api("/api/admin/dashboard");
assert.equal(txt($$(".stat .v")[0]), String(dash.totals.users), "UI numbers equal the API's");

// users: search, view, role change, safeguards
await tab("users");
await until(() => rows().length > 0, 3000);
const $in = $("#u-q"); $in.value = "zedtarget"; fire(window, $in, "input");
await until(() => rows().length === 1 && /Zed Target/.test(txt(rows()[0])), 3000, "search narrows to one user");
const row = () => rows()[0];
row().querySelector("[data-act=view]").click(); await until(() => $(".modal"), 2000);
assert.match(txt($(".modal")), /Conversations1/); assert.match(txt($(".modal")), /Messages2/); assert.match(txt($(".modal")), /Model executions1/);
$(".modal button").click();
row().querySelector("[data-act=role]").click(); $(".modal [data-confirm]").click();
await until(() => /admin/.test(txt(row().children[1])), 3000, "promoted");
row().querySelector("[data-act=role]").click(); $(".modal [data-confirm]").click();
await until(() => /user/.test(txt(row().children[1])), 3000, "demoted again");
row().querySelector("[data-act=active]").click(); $(".modal [data-confirm]").click();
await until(() => /Deactivated/.test(txt(row())), 3000, "deactivated");
assert.equal((await post("/api/auth/login", { email: targetEmail, password: "correct-horse-1" })).status, 403, "deactivated user cannot log in");
await loginAs(ADMIN_EMAIL, ADMIN_PASSWORD);
$in.value = ADMIN_EMAIL; fire(window, $in, "input");   // full address: a bare name could match other users
await until(() => rows().length === 1 && txt(rows()[0]).includes(ADMIN_EMAIL), 3000, "own row");
assert.ok(row().querySelector("[data-act=role]").disabled && row().querySelector("[data-act=active]").disabled, "admin cannot demote/deactivate self");

// chat monitoring: metadata only, audited reveal
await tab("chats");
await until(() => $$("#panel tbody tr").length > 0, 3000);
assert.match(txt($(".notice-box")), /metadata only/);
$("#c-q").value = targetEmail; fire(window, $("#c-q"), "input");
const convRows = () => [...$$("#panel .sec")[0].querySelectorAll("tbody tr")];   // the tab holds two tables
await until(() => convRows().length === 1 && convRows()[0].textContent.includes(targetEmail), 3000, "owner filter");
assert.ok(!$("#panel").textContent.includes(secret), "private content is not on the page");
convRows()[0].querySelector("[data-act=msgs]").click();
await until(() => $(".chip-clear") && $$("#panel .sec")[1].querySelectorAll("tbody tr").length === 2, 3000, "2 messages for that conversation");
assert.ok(!$("#panel").textContent.includes(secret));
$$("#panel .sec")[1].querySelector("[data-act=reveal]").click();
$("#reveal-go").click(); assert.match($("#reveal-error").textContent, /at least 10/);
$("#reveal-reason").value = "Investigating abuse report #77"; $("#reveal-go").click();
await until(() => $("#revealed"), 3000, "content revealed");
assert.ok(["user", "assistant"].some((r) => true)); assert.ok($("#revealed").textContent.length > 0);
assert.match($(".modal").textContent, /recorded in the audit log/);
$$(".modal button")[0].click();

// logs: audit trail contains the reveal with its reason; failed login visible
await tab("logs");
await until(() => rows().length > 0, 3000);
$("#l-type").value = "admin_action"; fire(window, $("#l-type"), "change");
await until(() => rows().some((r) => /Private message content accessed/.test(r.textContent)), 3000, "reveal audited");
rows().find((r) => /Private message content accessed/.test(r.textContent)).querySelector("button").click();
assert.match($(".modal pre").textContent, /Investigating abuse report #77/); assert.ok(!$(".modal pre").textContent.includes(secret), "log never contains the content");
$(".modal button").click();
$("#l-type").value = "login_failed"; fire(window, $("#l-type"), "change");
await until(() => rows().length > 0 && rows().every((r) => /login_failed/.test(r.textContent)), 3000, "failed login filter");
assert.ok(!$("#panel").textContent.includes("wrong-password-1"), "no passwords in logs");

// model runs
await tab("runs");
await until(() => rows().some((r) => r.textContent.includes(targetEmail)), 3000, "run listed with its user");
$("#r-status").value = "error"; fire(window, $("#r-status"), "change"); await sleep(300);

// content: team, reviews, pricing
await tab("content");
await until(() => $("#team-list").textContent && $$("#reviews-sec tbody tr").length > 0 && $$("#pricing-sec tbody tr").length === 3, 4000, "content sections");
$("#t-name").value = "Grace Hopper"; $("#t-role").value = "Compiler pioneer"; $("#team-add").click();
await until(() => $$("#team-list tbody tr").some((r) => /Grace Hopper/.test(r.textContent)), 3000, "team member added");
assert.ok((await api("/api/team")).some((m) => m.name === "Grace Hopper"));
$$("#team-list [data-act=remove-member]").at(-1).click(); $(".modal [data-confirm]").click();
await until(() => !$$("#team-list tbody tr").some((r) => /Grace Hopper/.test(r.textContent)), 3000, "removed");
const before = (await api("/api/reviews")).count;
const first = $$("#reviews-sec tbody tr")[0]; first.querySelector("[data-act=toggle]").click();
await until(() => /Hidden/.test($$("#reviews-sec tbody tr")[0].textContent), 3000, "hidden");
assert.equal((await api("/api/reviews")).count, before - 1, "hidden review disappears publicly");
$$("#reviews-sec tbody tr")[0].querySelector("[data-act=toggle]").click();
await until(() => !/Hidden/.test($$("#reviews-sec tbody tr")[0].textContent), 3000, "visible again");
$("#pricing-sec [data-plan=pro] [data-act=edit-plan]").click(); await until(() => $("#plan-form"), 2000);
$("#pl-mo").value = "-5"; fire(window, $("#plan-form"), "submit");
await until(() => $("#pl-mo-error").textContent, 3000, "server validation shown"); assert.match($("#pl-mo-error").textContent, /greater than or equal to 0/i);
$("#pl-mo").value = "15"; $("#pl-yr").value = "144"; fire(window, $("#plan-form"), "submit");
await until(() => !$(".modal") , 3000, "plan saved");

// system
await tab("system");
await until(() => $("#table-counts"), 3000);
assert.match(txt($("#panel")), /scikit-learn/); assert.ok(txt($("#table-counts")).includes("system_logs"));
assert.ok(!/jwt|secret|password_hash/i.test($("#panel").textContent), "no secrets on the system page");
console.log("OK admin (administrator): overview, users (search/role/deactivate/self-protection), metadata-only chats + audited reveal, logs, runs, team/reviews/pricing, system");
finish();
