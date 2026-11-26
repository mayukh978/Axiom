// chartSpecs() against REAL backend results for all 8 models: verifies data wiring, not Chart.js rendering.
import assert from "node:assert/strict";
import { jarFetch, registerFresh, finish } from "./harness.mjs";
import { chartSpecs } from "../assets/js/charts.js";
import { makeSample } from "../assets/js/samples.js";

await registerFresh("charts");
const post = async (slug, body) => { const r = await jarFetch(`/api/models/${slug}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); assert.equal(r.status, 200, `${slug}: ${await r.clone().text()}`); return r.json(); };
const run = (slug, features, target, extra = {}) => post(slug, { csv_text: makeSample(slug).csv, feature_columns: features, ...(target ? { target_column: target } : {}), ...extra });
const ids = (r) => chartSpecs(r).map((s) => s.id);
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const allFinite = (specs) => specs.forEach((s) => s.config.data.datasets.forEach((d) => d.data.forEach((p) => { if (p !== null) (typeof p === "object" ? [p.x, p.y] : [p]).forEach((n) => assert.ok(isNum(n), `${s.id}: non-finite value ${n}`)); })));

let r = await run("linear-regression", ["x"], "y");
let sp = chartSpecs(r); assert.deepEqual(ids(r), ["fit", "avp", "r2", "err"]); allFinite(sp);
const fit = sp[0].config.data.datasets;
assert.equal(fit[0].data.length, r.split.train_size); assert.equal(fit[1].data.length, r.split.test_size); assert.equal(fit[2].data.length, 100);
assert.equal(sp[2].config.data.datasets[1].data[0], r.metrics.test.r2, "bar shows the server's test R², not a recomputed value");

r = await run("polynomial-regression", ["x"], "y", { params: { degree: 2 } }); assert.deepEqual(ids(r), ["fit", "avp", "r2", "err"]);
for (const slug of ["decision-tree", "random-forest", "svr"]) { r = await run(slug, ["x"], "y"); sp = chartSpecs(r); assert.ok(ids(r).includes("avp") && ids(r).includes("fit")); allFinite(sp); if (slug !== "svr") assert.ok(ids(r).includes("imp")); }

r = await run("logistic-regression", ["feature_1", "feature_2"], "class"); sp = chartSpecs(r);
assert.deepEqual(ids(r), ["fit", "perf"]); allFinite(sp);
const nPts = sp[0].config.data.datasets.reduce((a, d) => a + d.data.length, 0); assert.equal(nPts, r.split.test_size, "every test point is plotted once");
assert.ok(sp[0].config.data.datasets.every((d) => /\((correct|misclassified)\)/.test(d.label)));
assert.equal(sp[1].config.data.datasets[1].data[0], r.metrics.test.accuracy);
r = await run("logistic-regression", ["feature_1"], "class"); assert.equal(chartSpecs(r)[0].id, "fit"); assert.ok(chartSpecs(r)[0].config.data.datasets.length === 2, "1-feature logistic draws a probability curve");

r = await run("kmeans", ["a", "b"], null, { params: { n_clusters: 3 } }); sp = chartSpecs(r); assert.deepEqual(ids(r), ["clusters", "elbow"]);
assert.equal(sp[0].config.data.datasets.length, 4, "3 clusters + centroids"); assert.equal(sp[0].config.data.datasets.slice(0, 3).reduce((a, d) => a + d.data.length, 0), r.n_rows_used);
assert.ok(sp[1].config.data.labels.length >= 5); allFinite(sp);

r = await run("pca", ["f1", "f2", "f3", "f4"], "group", { params: { n_components: 2 } }); sp = chartSpecs(r); assert.deepEqual(ids(r), ["scores", "scree"]);
assert.equal(sp[0].config.data.datasets.length, 2, "coloured by the two groups"); allFinite(sp);
const cum = sp[1].config.data.datasets[1].data; assert.ok(Math.abs(cum.at(-1) - 1) < 1e-9, "full scree cumulative reaches 1");
console.log("OK charts: all 8 models produce correctly wired chart specs from real backend results");
finish();
