import assert from "node:assert/strict";
import { visit, until, jar, jarFetch, loginAs, registerFresh, fire, finish, SKIP } from "./harness.mjs";

const step = process.argv[2];
const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
const txt = (n) => n.textContent.replace(/\s+/g, " ").trim();
const members = async () => (await (await jarFetch("/api/team")).json());

if (["admin-add", "admin-edit-delete"].includes(step)) { if (!ADMIN_EMAIL || !ADMIN_PASSWORD) SKIP("set ADMIN_EMAIL and ADMIN_PASSWORD to run admin steps"); await loginAs(ADMIN_EMAIL, ADMIN_PASSWORD); }
if (step === "user") await registerFresh("team", "Plain User");
if (step === "empty" && (await members()).length) SKIP("database already has team members; run against a fresh database");

const { window, $, $$ } = await visit("team.html");
await import("../assets/js/pages/team.js");
await until(() => $("#team-grid .card, #team-grid .state"), 4000, "team grid");
const field = (id, v) => { $(`#${id}`).value = v; };
const submit = () => fire(window, $("#member-form"), "submit");

if (step === "empty") {
  assert.equal(txt($("#empty-team strong")), "No members yet!");
  assert.equal($("#add-member"), null);
  assert.equal($$(".member").length, 0, "no fictional members");
  console.log("OK team (empty): shows 'No members yet!', no admin controls");
}

if (step === "admin-add") {
  assert.ok($("#add-member"), "admin sees Add member");
  $("#add-member").click();
  assert.ok($(".modal"));
  submit();
  assert.match($("#name-error").textContent, /Enter a name/); assert.match($("#role_title-error").textContent, /Enter a role/);
  field("name", "Ada Lovelace"); field("role_title", "Mathematician");
  field("image_url", "javascript:alert(1)"); submit();
  assert.match($("#image_url-error").textContent, /http\(s\)/, "unsafe image URL refused client-side");
  field("image_url", "/assets/images/favicon.svg"); field("social_github", "javascript:alert(1)"); submit();
  assert.match($("#social_github-error").textContent, /http\(s\)/);
  field("social_github", "https://github.com/ada"); field("social_twitter", "https://x.com/ada");
  field("bio", "First programmer.\nLoves analytical engines.");
  submit();
  await until(() => !$(".modal") && $$(".member").length === 1, 4000, "member added");
  const c = $(".member");
  assert.equal(c.querySelector("h3").textContent, "Ada Lovelace"); assert.equal(c.querySelector(".role").textContent, "Mathematician");
  assert.equal(c.querySelectorAll(".socials a").length, 2);
  assert.ok([...c.querySelectorAll(".socials a")].every((a) => a.rel.includes("noopener") && a.target === "_blank"));
  assert.ok(c.querySelector(".admin-tools"), "admin tools shown");
  assert.equal((await members()).length, 1, "persisted in the database");
  console.log("OK team (admin add): validation, unsafe URLs refused, card rendered, persisted");
}

if (step === "public") {
  const c = $(".member");
  assert.equal(c.querySelector("h3").textContent, "Ada Lovelace");
  assert.equal($(".admin-tools"), null); assert.equal($("#add-member"), null);
  assert.equal(c.querySelector(".photo img").getAttribute("src"), "/assets/images/favicon.svg");
  assert.ok(c.querySelector('.socials a[aria-label="Ada Lovelace on GitHub"]'));
  console.log("OK team (public): member visible, no admin controls, accessible social links");
}

if (step === "user") {
  assert.equal($("#add-member"), null); assert.equal($(".admin-tools"), null);
  const r = await jarFetch("/api/team", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "X", role_title: "Y" }) });
  assert.equal(r.status, 403, "server refuses non-admin writes");
  const id = (await members())[0].id;
  assert.equal((await jarFetch(`/api/team/${id}`, { method: "DELETE" })).status, 403);
  console.log("OK team (regular user): no controls and the API refuses writes (403)");
}

if (step === "admin-edit-delete") {
  $(".member .admin-tools button[aria-label^='Edit']").click();
  assert.equal($("#name").value, "Ada Lovelace"); assert.equal($("#social_github").value, "https://github.com/ada");
  field("role_title", "Analyst"); submit();
  await until(() => !$(".modal") && $(".member .role")?.textContent === "Analyst", 4000, "edit saved");
  $(".member .admin-tools button[aria-label^='Remove']").click();
  $(".modal [data-confirm]").click();
  await until(() => $("#empty-team"), 4000, "back to empty state");
  assert.equal(txt($("#empty-team strong")), "No members yet!");
  assert.deepEqual(await members(), []);
  console.log("OK team (admin edit/delete): prefilled form, update persisted, confirm-delete, empty state restored");
}
finish();
