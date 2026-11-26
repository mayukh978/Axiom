import assert from "node:assert/strict";
import { makeSample } from "../assets/js/samples.js";
import { visit, until, sleep, calls, navs, jarFetch, registerFresh, fire, finish } from "./harness.mjs";

const step = process.argv[2];
if (step === "user") await registerFresh("models", "Model Tester");
const { window, $, $$ } = await visit("models.html", { hash: step === "anon" ? "#kmeans" : "#linear-regression", vendor: ["katex/katex.min.js"] });
const charts = [];
window.Chart = class { constructor(canvas, config) { this.config = config; charts.push(config); } destroy() {} };
window.Chart.defaults = { font: {} };
await import("../assets/js/pages/models.js");
const txt = (n) => n.textContent.replace(/\s+/g, " ").trim();
const navBtn = (slug) => $(`#model-nav button[data-slug=${slug}]`);

// catalogue is public: 8 models, documentation and REAL KaTeX rendering
assert.equal($$("#model-nav button").length, 8);
assert.equal($("#model-nav [aria-current=true]").dataset.slug, step === "anon" ? "kmeans" : "linear-regression", "#slug in the URL selects the model");
assert.match(txt($("#model-info")), /Assumptions/); assert.match(txt($("#model-info")), /Mathematical foundation/);
assert.ok($$("#model-info .katex").length >= 1, "equations rendered by KaTeX");

if (step === "anon") {
  assert.equal($("#dataset-gate").hidden, false); assert.equal($("#dataset-body").hidden, true);
  assert.equal($("#run").disabled, true);
  assert.match(txt($("#config-body")), /Log in/); assert.match(txt($("#history-body")), /Log in to keep a history/);
  navBtn("svr").click();
  assert.equal($("#model-nav [aria-current=true]").dataset.slug, "svr"); assert.match(txt($("#model-info h2")), /Support Vector/);
  console.log("OK models (anonymous): 8 models documented, KaTeX equations, #hash routing, upload/run gated behind login");
  finish();
}

const submitRun = async () => { $("#run").click(); await until(() => !$("#run-status").textContent && !$("#run").disabled, 8000, "run to finish"); };
const useSample = async (slug) => {
  navBtn(slug).click();
  $$("#source-tabs [role=radio]")[2].click();
  assert.equal($("#panel-sample").hidden, false); assert.match(txt($("#sample-note")), /Synthetic data/);
  $("#sample-use").click();
  const name = makeSample(slug).name;   // a previous dataset may still be loaded: wait for THIS one
  await until(() => $("#config-form") && $("#dataset-summary strong")?.textContent === name, 4000, `dataset ${name} parsed`);
};

// ---- linear regression on the synthetic sample
await useSample("linear-regression");
assert.match(txt($("#dataset-summary")), /synthetic_linear\.csv · 120 rows · 2 columns/);
assert.deepEqual($$("#features input:checked").map((i) => i.value), ["x"]); assert.equal($("#target").value, "y");
assert.equal($("#run").disabled, false);
await submitRun();
assert.equal($("#results").hidden, false);
const r2 = Number(txt($$(".metric-group")[0].querySelector(".metric .v")));
assert.ok(r2 > 0.9, `test R² shown (${r2})`);
assert.match(txt($("#results-body")), /Test set \(24 rows\)/); assert.match(txt($("#results-body")), /Training set \(96 rows\)/);
assert.ok($("#results-body .equation .katex"), "fitted equation rendered");
assert.deepEqual(charts.map((c) => c.type), ["scatter", "scatter", "bar", "bar"], "fit, prediction comparison, R², errors");
assert.equal(charts[0].data.datasets[1].data.length, 24, "test points plotted");
assert.equal($$("#charts canvas[role=img]").length, 4); assert.ok($$("#charts canvas")[0].getAttribute("aria-label").includes("Fitted model"));
await until(() => $$("#history-table tbody tr").length === 1, 4000, "history row");
assert.match(txt($("#quota")), /^1 \/ 20 runs today/);

// ---- client-side validation and server error surfacing
navBtn("kmeans").click(); await sleep(20);
assert.equal($("#results").hidden, true, "results cleared on model change");
$("#param-n_clusters").value = "11"; await submitRun();
assert.equal($("#run-error").hidden, false); assert.match($("#run-error").textContent, /between 2 and 10/, "server validation message shown");
$("#param-n_clusters").value = "abc"; assert.equal($("#param-n_clusters").value, "", "number input rejects text");
navBtn("polynomial-regression").click();
$$("#features input").forEach((b) => { b.checked = false; }); fire(window, $("#features"), "change");
await submitRun(); assert.match($("#run-error").textContent, /exactly 1 feature/);
$("#random-state") && ($("#random-state").value = "-3"); $$("#features input")[0].checked = true; fire(window, $("#features"), "change");
await submitRun(); assert.match($("#run-error").textContent, /Random seed/);

// ---- classification: confusion matrix + labelled scatter
await useSample("logistic-regression");
assert.equal($("#target").value, "class"); assert.deepEqual($$("#features input:checked").map((i) => i.value), ["feature_1", "feature_2"]);
await submitRun();
const cm = $$(".cm tbody td").map((t) => Number(t.textContent)); assert.equal(cm.reduce((a, b) => a + b, 0), 24, "confusion matrix covers the whole test set");
assert.ok(charts.at(-1).data.datasets.length >= 1 && charts.some((c) => c.data.datasets.some((d) => /correct/.test(d.label || ""))));
assert.match(txt($("#results-body")), /stratified/); assert.ok($("#results-body .equation .katex"), "z = … and P(y=1|x) equations");

// ---- clustering with predictions for new rows
await useSample("kmeans");
assert.equal($("#target"), null, "K-Means has no target"); $("#predict-rows").value = "0,0\n6,6\n3"; await submitRun();
assert.match($("#run-error").textContent, /Prediction row 3 needs 2/);
$("#predict-rows").value = "0,0\n6,6"; await submitRun();
assert.equal($$("#new-predictions tbody tr").length, 2); assert.match(txt($("#results-body")), /no train\/test split/);
assert.ok(charts.at(-2).data.datasets.length === 4 || charts.some((c) => c.data.datasets.some((d) => d.label === "Centroids")));
assert.ok(charts.some((c) => c.type === "line"), "elbow chart");

// ---- PCA
await useSample("pca");
assert.equal($("#target").value, "group", "group column offered as optional colouring");
await submitRun();
assert.ok($$(".detail-grid table").length >= 2, "variance + loadings tables"); assert.ok(charts.slice(-2).some((c) => c.type === "bar"));

// ---- dataset input paths: paste (errors), file upload
$$("#source-tabs [role=radio]")[1].click();
$("#paste-input").value = "   "; $("#paste-use").click(); await sleep(30); assert.match($("#dataset-error").textContent, /empty/);
$("#paste-input").value = "a,b\n1,2\n3,4"; $("#paste-use").click(); await until(() => /pasted data · 2 rows/.test(txt($("#dataset-summary"))), 3000);
assert.equal($("#dataset-error").textContent, "");
const input = $("#file-input"); const file = new window.File(["p,q\n1,2\n2,4\n3,6"], "upload.csv", { type: "text/csv" });
Object.defineProperty(input, "files", { value: [file] }); fire(window, input, "change");
await until(() => /upload\.csv · 3 rows/.test(txt($("#dataset-summary"))), 3000, "file read via FileReader");

// ---- history details dialog
$("#history-table button").click(); assert.match(txt($(".modal")), /Datasets are not stored/); assert.ok($(".modal pre.json").textContent.includes("feature_columns"));
console.log("OK models (signed in): sample data, parse, run 5 model types, KaTeX results, chart wiring, validation, server errors, predictions, paste/file input, history");
finish();
