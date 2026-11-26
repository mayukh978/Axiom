import assert from "node:assert/strict";
import { visit, until, finish } from "./harness.mjs";

const code = process.argv[2];
const expect = {
  "404": { title: /not found/i, retry: false, shown: "404" }, "403": { title: /access denied/i, retry: false, shown: "403", login: true },
  "500": { title: /went wrong/i, retry: true, shown: "500" }, "0": { title: /can't reach the server/i, retry: true, shown: "0" },
  "422": { title: /invalid request/i, retry: false, shown: "422" }, "<script>alert(1)</script>": { title: /unexpected error/i, retry: false, shown: "Error" },
}[code];
const { $, $$ } = await visit("error.html", { search: "?code=" + encodeURIComponent(code) });
await import("../assets/js/pages/error.js");
await until(() => $(".status-pill.ok") || $(".status-pill.down"), 4000, "health check");

assert.match($("#error-root h1").textContent, expect.title);
assert.equal($(".error-code").textContent, expect.shown);
assert.equal($("#error-root .error-actions a[href='index.html']").textContent.trim(), "Return Home");
assert.equal(!!$("#error-root .error-actions button"), expect.retry, "Retry only where it makes sense");
assert.equal(!!$("#error-root .error-actions a[href='login.html']"), !!expect.login);
assert.ok($(".status-pill.ok"), "reports backend online");
assert.ok(!$("#error-root").innerHTML.includes("<script"), "raw code parameter never rendered as HTML");
assert.ok(!/Traceback|File "|stack/i.test($("#error-root").textContent), "no technical details");
console.log(`OK error page (${code})`);
finish();
