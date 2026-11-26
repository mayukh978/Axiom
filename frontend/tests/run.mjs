// Runs every browser-side test against a live backend:  BASE_URL=http://127.0.0.1:8000 npm test
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE = process.env.BASE_URL || "http://127.0.0.1:8000";
try { if (!(await fetch(BASE + "/api/health")).ok) throw 0; } catch { console.error(`Backend not reachable at ${BASE}. Start it first (see README).`); process.exit(2); }
const dir = mkdtempSync(join(tmpdir(), "axiom-jar-"));
const jar = (n) => join(dir, n);
const steps = [
  ["smoke.mjs", [], {}], ["smoke.mjs", [], { MOCK_USER: "user" }], ["smoke.mjs", [], { MOCK_USER: "admin" }], ["smoke.mjs", [], { EXPECT_DOWN: "1" }],
  ["markdown.mjs", [], {}], ["login.mjs", [], {}],
  ...["404", "403", "500", "0", "422", "<script>alert(1)</script>"].map((c) => ["error.mjs", [c], {}]),
  ["chat.mjs", ["anon"], {}], ["chat.mjs", ["send"], { JAR: jar("chat") }], ["chat.mjs", ["reload"], { JAR: jar("chat") }],
  ["pricing.mjs", ["anon"], {}], ["pricing.mjs", ["user"], {}],
  ["reviews.mjs", ["anon"], {}], ["reviews.mjs", ["user"], {}], ["reviews.mjs", ["many"], {}],
  // team steps share one database: run in this order (admin steps need ADMIN_EMAIL / ADMIN_PASSWORD)
  ...["empty", "admin-add", "public", "user", "admin-edit-delete"].map((st) => ["team.mjs", [st], {}]),
  ["models.mjs", ["anon"], {}], ["models.mjs", ["user"], {}], ["charts.mjs", [], {}],
  ...["anon", "user", "admin"].map((st) => ["admin.mjs", [st], {}]),
];
let failed = 0, skipped = 0;
for (const [file, args, env] of steps) {
  const r = spawnSync("node", [join(import.meta.dirname, file), ...args], { env: { ...process.env, BASE_URL: BASE, ...env }, encoding: "utf8" });
  const out = (r.stdout + r.stderr).trim().split("\n").filter(Boolean);
  if (r.status === 3) { skipped++; console.log("-", file, args.join(" "), "SKIPPED:", out.at(-1)); continue; }
  if (r.status === 0) console.log("✓", out.at(-1)); else { failed++; console.log("✗", file, args.join(" "), "\n  " + out.slice(-8).join("\n  ")); }
}
rmSync(dir, { recursive: true, force: true });
console.log(failed ? `\n${failed} step(s) failed` : `\n${steps.length - skipped} browser-side steps passed${skipped ? `, ${skipped} skipped` : ""}`);
process.exit(failed ? 1 : 0);
