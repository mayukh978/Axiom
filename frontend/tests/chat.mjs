import assert from "node:assert/strict";
import { visit, until, sleep, calls, navs, jar, fire, key, jarFetch, finish } from "./harness.mjs";

const step = process.argv[2];
const text = (n) => n.textContent.trim();

if (step === "anon") {
  await visit("chat.html");
  await import("../assets/js/pages/chat.js");
  assert.deepEqual(navs, ["login.html?next=chat.html"]);
  console.log("OK chat (anonymous): redirected to login with next=chat.html");
  finish();
}

if (step === "send") {
  const email = `chat${Date.now()}@mathmail.org`;
  const r = await jarFetch("/api/auth/register", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "correct-horse-1", display_name: "Chat Tester" }) });
  assert.equal(r.status, 201);
  const { window, $, $$ } = await visit("chat.html");
  await import("../assets/js/pages/chat.js");
  await until(() => $("#conv-list .list-note"), 3000, "empty conversation list");

  assert.equal(text($(".profile-info strong")), "Chat Tester");
  assert.ok($("#welcome"), "welcome state with suggestions");
  assert.equal($$(".chip").length, 3);
  await until(() => !$("#llm-banner").hidden, 3000, "no-LLM banner");
  assert.equal($("#send").disabled, true, "send disabled when empty");

  const say = async (msg, via = "submit") => {
    const before = $$(".msg").length;
    $("#input").value = msg; fire(window, $("#input"), "input");
    assert.equal($("#send").disabled, false);
    if (via === "enter") key(window, $("#input"), "Enter"); else fire(window, $("#composer"), "submit");
    await until(() => $$(".msg").length >= before + 2 && !$("#typing") && !$("#send").getAttribute("aria-busy")?.includes("true"), 5000, "assistant reply");
  };

  const hostile = '<img src=x onerror="window.__xss=1"> **bold** text';
  await say(hostile);
  assert.equal($(".msg-user .msg-body").textContent, hostile, "user text shown literally");
  assert.equal($(".msg-user img"), null, "no HTML injected from user text");
  assert.equal(window.__xss, undefined);
  assert.match(text($(".msg-assistant .msg-body")), /No AI language model is configured/);
  assert.ok($(".msg-assistant .copy-btn") && $(".msg-user time[datetime]"));
  assert.equal($("#input").value, "", "input cleared");
  await until(() => $$("#conv-list .conv-row").length === 1, 3000, "conversation appears in the sidebar (refreshed asynchronously)");
  assert.equal(text($("#chat-title")), hostile.slice(0, 60));
  assert.equal($("#welcome"), null);

  // Shift+Enter must not send
  $("#input").value = "draft"; fire(window, $("#input"), "input");
  const n = calls.length; key(window, $("#input"), "Enter", { shiftKey: true }); await sleep(100);
  assert.equal(calls.length, n, "Shift+Enter inserts a newline instead of sending");
  $("#input").value = ""; fire(window, $("#input"), "input");

  // New chat + Enter-to-send => second conversation
  $("#new-chat").click();
  assert.ok($("#welcome")); assert.equal(text($("#chat-title")), "New chat");
  await say("Second topic about PCA", "enter");
  await until(() => $$("#conv-list .conv-row").length === 2, 3000, "two conversations");

  // search (debounced) filters by title/content
  $("#search").value = "bold"; fire(window, $("#search"), "input");
  await until(() => $$("#conv-list .conv-row").length === 1, 3000, "search hit");
  $("#search").value = "zzzzqq"; fire(window, $("#search"), "input");
  await until(() => /No conversations match/.test($("#conv-list").textContent), 3000, "search miss");
  console.log("OK chat send: profile, banner, bubbles, literal user text, Shift+Enter, Enter-send, new chat, search");
  finish();
}

if (step === "reload") {
  assert.ok(jar.has("access_token"), "session from previous step");
  const { window, $, $$ } = await visit("chat.html");
  await import("../assets/js/pages/chat.js");
  await until(() => $$("#conv-list .conv-row").length === 2, 3000, "conversations persisted across reload");

  // open one; history is restored from the database
  $("#conv-list .conv-row .conv").click();
  await until(() => $$(".msg").length === 2, 3000, "messages restored");
  assert.equal($$(".msg-user").length, 1); assert.equal($$(".msg-assistant").length, 1);

  // delete via confirm dialog: cancel first, then confirm
  $("#conv-list .conv-row .conv-del").click();
  assert.ok($(".modal"), "confirm dialog shown");
  assert.equal($(".modal").getAttribute("aria-modal"), "true");
  key(window, window.document, "Escape");
  assert.equal($(".modal"), null, "Escape cancels");
  assert.equal($$("#conv-list .conv-row").length, 2, "nothing deleted on cancel");
  $("#conv-list .conv-row .conv-del").click();
  $(".modal [data-confirm]").click();
  await until(() => $$("#conv-list .conv-row").length === 1, 3000, "conversation deleted");

  // clear the remaining conversation
  $("#conv-list .conv-row .conv").click();
  await until(() => $$(".msg").length === 2, 3000);
  $("#clear-chat").click(); $(".modal [data-confirm]").click();
  await until(() => /No conversations yet/.test($("#conv-list").textContent), 3000, "all cleared");
  assert.ok($("#welcome"));
  const left = await (await jarFetch("/api/chat/conversations")).json();
  assert.deepEqual(left, [], "server confirms deletion");

  // settings: account info, preference applied immediately, Escape closes
  $("#open-settings").click();
  assert.match($(".modal").textContent, /Chat Tester/);
  $("#pref-anim").click();
  assert.ok(window.document.body.classList.contains("no-anim"));
  key(window, window.document, "Escape");
  assert.equal($(".modal"), null);

  // logout
  $("#logout").click(); await until(() => navs.includes("index.html"), 3000, "logout redirect");
  assert.equal(jar.has("access_token"), false, "cookie cleared");
  console.log("OK chat reload: persistence, restore, confirm/cancel/Escape, delete, clear, settings, logout");
  finish();
}
throw new Error("unknown step " + step);
