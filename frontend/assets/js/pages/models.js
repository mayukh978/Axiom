import { initLayout } from "../layout.js";
import { api, ApiError, errorMessage } from "../api.js";
import { el, icon, clear } from "../dom.js";
import { renderMath } from "../math.js";
import { fmtDateTime } from "../format.js";
import { showLoading, showError } from "../states.js";
import { toast } from "../toast.js";
import { openModal } from "../modal.js";
import { chartSpecs, drawCharts, destroyCharts } from "../charts.js";
import { makeSample } from "../samples.js";

const $ = (id) => document.getElementById(id);
const user = await initLayout();
const state = { catalog: [], spec: null, dataset: null, busy: false, histOffset: 0 };
const KIND = { regression: "Regression", classification: "Classification", clustering: "Clustering", dimensionality: "Dimensionality reduction" };
const HIST_PAGE = 10;
const STANDARDIZE_APPLIES = new Set(["logistic-regression", "kmeans", "pca"]);

const fnum = (v, d = 4) => (v == null ? "–" : Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(d))));
const table = (head, rows, caption) => el("div", { class: "table-wrap" }, el("table", { class: "data" }, caption && el("caption", { class: "sr-only" }, caption),
  el("thead", {}, el("tr", {}, head.map((h) => el("th", { scope: "col" }, h)))),
  el("tbody", {}, rows.map((r) => el("tr", {}, r.map((c, i) => (i === 0 ? el("th", { scope: "row" }, c) : el("td", {}, c))))))));
const facts = (pairs) => el("dl", { class: "facts" }, pairs.filter(Boolean).flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, String(v))]));
const scrollTo = (n) => n?.scrollIntoView?.({ behavior: "smooth", block: "start" });

// ---------------------------------------------------------------- model selection
function buildNav() {
  clear($("model-nav")).append(...state.catalog.map((m) => el("button", { type: "button", dataset: { slug: m.slug }, onClick: () => selectModel(m.slug) }, m.name, el("small", {}, KIND[m.kind]))));
}

function renderInfo() {
  const s = state.spec;
  clear($("model-info")).append(el("span", { class: "badge badge-cyan" }, KIND[s.kind]), el("h2", { style: "margin-top:.6rem" }, s.name), el("p", { class: "lead" }, s.summary),
    el("div", { class: "info-grid" },
      el("div", {}, el("h3", {}, "Assumptions"), el("ul", {}, s.assumptions.map((a) => el("li", {}, a)))),
      el("div", {}, el("h3", {}, "Mathematical foundation"), s.math.map((m) => { const d = el("div", { class: "equation", style: "margin-bottom:.5rem" }); renderMath(d, m, { display: true }); return d; }))));
}

function selectModel(slug) {
  const spec = state.catalog.find((m) => m.slug === slug) || state.catalog[0];
  state.spec = spec;
  history.replaceState?.(null, "", "#" + spec.slug);
  document.querySelectorAll("#model-nav button").forEach((b) => b.setAttribute("aria-current", String(b.dataset.slug === spec.slug)));
  renderInfo();
  $("sample-note").textContent = `Synthetic data generated in your browser, shaped for ${spec.name}. It is for trying the tool, not real measurements.`;
  renderConfig();
  $("results").hidden = true; $("run-error").hidden = true; destroyCharts();
}

function routeHash() {
  const h = location.hash.slice(1);
  if (h === "history") { scrollTo($("history")); return; }
  if (state.catalog.some((m) => m.slug === h) && state.spec?.slug !== h) selectModel(h);
}

// ---------------------------------------------------------------- dataset
const setDatasetError = (msg) => { $("dataset-error").textContent = msg || ""; };

async function useCsv(text, name) {
  setDatasetError("");
  if (!text.trim()) return setDatasetError("The data is empty.");
  if (text.length > 1_000_000) return setDatasetError("The data is larger than the 1 MB limit.");
  try {
    const info = await api.post("/api/models/parse-csv", { csv_text: text });
    state.dataset = { csv: text, name, ...info };
    renderDatasetSummary();
    renderConfig();
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) { location.href = "login.html?next=models.html"; return; }
    setDatasetError(errorMessage(err));
  }
}

function renderDatasetSummary() {
  const d = state.dataset;
  clear($("dataset-summary")).append(
    el("p", { style: "margin:0" }, el("strong", {}, d.name), ` · ${d.n_rows} rows · ${d.columns.length} columns`),
    el("div", {}, el("h3", {}, "Columns"), table(["Column", "Type", "Missing", "Unique values"], d.columns.map((c) => [c.name, c.type, c.n_missing, c.n_unique]), "Detected columns")),
    el("div", {}, el("h3", {}, "Preview (first 5 rows)"), table(d.columns.map((c) => c.name), d.preview.map((r) => r.map((v) => (v == null ? "" : String(v)))), "Data preview")));
}

function bindDataset() {
  if (!user) { $("dataset-gate").hidden = false; $("dataset-body").hidden = true; return; }
  document.querySelectorAll("#source-tabs [role=radio]").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll("#source-tabs [role=radio]").forEach((x) => x.setAttribute("aria-checked", String(x === b)));
    ["upload", "paste", "sample"].forEach((p) => { $(`panel-${p}`).hidden = p !== b.dataset.panel; });
  }));
  $("file-input").addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1_000_000) return setDatasetError("That file is larger than the 1 MB limit.");
    const reader = new FileReader();
    reader.onload = () => useCsv(String(reader.result), file.name);
    reader.onerror = () => setDatasetError("Couldn't read that file.");
    reader.readAsText(file);
  });
  $("paste-use").addEventListener("click", () => useCsv($("paste-input").value, "pasted data"));
  $("sample-use").addEventListener("click", () => { const s = makeSample(state.spec.slug); useCsv(s.csv, s.name); });
}

// ---------------------------------------------------------------- configuration form
function autoSelect(spec, cols) {
  const num = cols.filter((c) => c.type === "numeric").map((c) => c.name);
  const cap = (a) => a.slice(0, spec.max_features);
  if (spec.kind === "regression") { const target = num.at(-1); return { target, features: cap(spec.max_features === 1 ? num.filter((n) => n !== target).slice(0, 1) : num.filter((n) => n !== target)) }; }
  if (spec.kind === "classification") {
    const cand = [...cols].reverse().find((c) => c.type === "text" && c.n_unique <= 10) || [...cols].reverse().find((c) => c.n_unique <= 10 && c.n_unique >= 2) || cols.at(-1);
    return { target: cand?.name, features: cap(num.filter((n) => n !== cand?.name)) };
  }
  const group = cols.find((c) => c.type === "text" && c.n_unique <= 10)?.name;
  return { target: spec.slug === "pca" ? group || "" : "", features: cap(num) };
}

function paramField(p) {
  const id = `param-${p.name}`;
  let input;
  if (p.type === "choice") input = el("select", { class: "input", id, dataset: { param: p.name } }, p.options.map((o) => el("option", { value: o, selected: o === p.default || null }, o)));
  else if (p.type === "gamma") input = el("input", { class: "input", id, type: "text", placeholder: "scale", dataset: { param: p.name } });
  else input = el("input", { class: "input", id, type: "number", step: p.type === "float" ? "any" : "1", min: p.min, max: p.max, placeholder: p.default == null ? "unlimited" : String(p.default), dataset: { param: p.name } });
  const range = p.min != null ? ` (${p.min}–${p.max})` : "";
  return el("div", { class: "field" }, el("label", { for: id }, `${p.name}${range}`), input, el("span", { class: "hint" }, p.description));
}

function renderConfig() {
  const body = $("config-body"), spec = state.spec;
  if (!user) { body.replaceChildren(el("p", { class: "muted" }, "Log in to configure and run models.")); $("run").disabled = true; return; }
  if (!state.dataset) { body.replaceChildren(el("p", { class: "muted" }, "Add a dataset first.")); $("run").disabled = true; return; }
  const cols = state.dataset.columns, sel = autoSelect(spec, cols);
  const numeric = cols.filter((c) => c.type === "numeric");
  const limitText = spec.min_features === spec.max_features ? `exactly ${spec.min_features}` : `${spec.min_features}–${spec.max_features}`;

  const boxes = el("fieldset", { class: "checks", id: "features" }, el("legend", {}, `Feature columns (${limitText})`),
    numeric.length ? numeric.map((c) => el("label", { class: "check" }, el("input", { type: "checkbox", name: "feature", value: c.name, checked: sel.features.includes(c.name) || null }), el("span", {}, c.name + (c.n_missing ? ` (${c.n_missing} missing)` : ""))))
      : el("span", { class: "muted" }, "No numeric columns were found in this dataset."));
  const enforce = (e) => {
    const all = [...boxes.querySelectorAll("input")], on = all.filter((b) => b.checked);
    if (spec.max_features === 1 && on.length > 1) all.forEach((b) => { if (b !== e?.target) b.checked = false; });
    else all.forEach((b) => { b.disabled = !b.checked && on.length >= spec.max_features; });
  };
  boxes.addEventListener("change", enforce);

  const targetOptions = spec.kind === "regression" ? numeric : cols;
  const targetField = (spec.needs_target || spec.slug === "pca") ? el("div", { class: "field" },
    el("label", { for: "target" }, spec.needs_target ? "Target column" : "Label column (optional, colours the plot only)"),
    el("select", { class: "input", id: "target" }, !spec.needs_target && el("option", { value: "" }, "(none)"),
      targetOptions.map((c) => el("option", { value: c.name, selected: c.name === sel.target || null }, c.name)))) : null;

  const adv = el("details", { class: "advanced" }, el("summary", {}, "Advanced options"), el("div", { class: "form-grid" },
    !spec.unsupervised && el("div", { class: "field" }, el("label", { for: "test-size" }, "Test split: ", el("output", { id: "test-size-out" }, "20%")),
      el("input", { id: "test-size", type: "range", min: "10", max: "50", step: "5", value: "20", onInput: (e) => { $("test-size-out").textContent = e.target.value + "%"; } }),
      el("span", { class: "hint" }, "Share of rows held out to evaluate the model.")),
    el("div", { class: "field" }, el("label", { for: "random-state" }, "Random seed"), el("input", { class: "input", id: "random-state", type: "number", min: "0", step: "1", value: "42" }),
      el("span", { class: "hint" }, "Same seed gives identical results.")),
    el("div", { class: "field" }, el("label", { for: "missing" }, "Missing values"), el("select", { class: "input", id: "missing" },
      el("option", { value: "drop" }, "Drop rows with missing values"), el("option", { value: "error" }, "Reject the dataset"))),
    STANDARDIZE_APPLIES.has(spec.slug) ? el("label", { class: "check", style: "align-self:center" }, el("input", { type: "checkbox", id: "standardize", checked: true }), el("span", {}, "Standardise features")) : null),
    spec.slug === "svr" ? el("p", { class: "hint" }, "Features and target are always standardised for SVR.") : null,
    el("div", { class: "field", style: "margin-top:.6rem" }, el("label", { for: "predict-rows" }, "Predict new rows (optional)"),
      el("textarea", { class: "input mono", id: "predict-rows", rows: "3", placeholder: "One row per line, comma-separated, in feature order" })));

  body.replaceChildren(el("form", { id: "config-form", novalidate: true, onSubmit: (e) => e.preventDefault() }, boxes, targetField,
    spec.params.length ? el("div", { class: "form-grid" }, spec.params.map(paramField)) : el("p", { class: "muted" }, "This model has no tunable parameters."), adv));
  enforce();
  $("run").disabled = false;
}

function readConfig() {
  const spec = state.spec, form = $("config-form");
  const features = [...form.querySelectorAll("input[name=feature]:checked")].map((i) => i.value);
  if (features.length < spec.min_features || features.length > spec.max_features) throw new Error(`${spec.name} needs ${spec.min_features === spec.max_features ? "exactly " + spec.min_features : "between " + spec.min_features + " and " + spec.max_features} feature column(s).`);
  const target = form.querySelector("#target")?.value || "";
  if (spec.needs_target && !target) throw new Error("Choose a target column.");
  if (target && features.includes(target)) throw new Error("The target column can't also be a feature. Untick it under feature columns.");

  const params = {};
  for (const p of spec.params) {
    const raw = form.querySelector(`[data-param="${p.name}"]`).value.trim();
    if (raw === "") continue;
    if (p.type === "choice") params[p.name] = raw;
    else if (p.type === "gamma") params[p.name] = raw === "scale" || raw === "auto" ? raw : Number(raw);
    else params[p.name] = Number(raw);
    if (typeof params[p.name] === "number" && !Number.isFinite(params[p.name])) throw new Error(`${p.name} must be a number.`);
  }
  const seed = Number(form.querySelector("#random-state").value);
  if (!Number.isInteger(seed) || seed < 0) throw new Error("Random seed must be a whole number, 0 or more.");
  const payload = { csv_text: state.dataset.csv, feature_columns: features, params, random_state: seed, missing: form.querySelector("#missing").value };
  if (target) payload.target_column = target;
  const ts = form.querySelector("#test-size"); if (ts) payload.test_size = Number(ts.value) / 100;
  const sd = form.querySelector("#standardize"); if (sd) payload.standardize = sd.checked;
  const rowsText = form.querySelector("#predict-rows").value.trim();
  if (rowsText) {
    payload.predict_rows = rowsText.split("\n").filter((l) => l.trim()).map((l, i) => {
      const nums = l.split(/[,\s;]+/).filter(Boolean).map(Number);
      if (nums.length !== features.length || nums.some((n) => !Number.isFinite(n))) throw new Error(`Prediction row ${i + 1} needs ${features.length} numeric value(s).`);
      return nums;
    });
  }
  return payload;
}

// ---------------------------------------------------------------- running + results
async function run() {
  if (state.busy) return;
  $("run-error").hidden = true;
  let payload;
  try { payload = readConfig(); } catch (e) { $("run-error").textContent = e.message; $("run-error").hidden = false; return; }
  state.busy = true; $("run").disabled = true; $("run-status").textContent = "Running…";
  try {
    const res = await api.post(`/api/models/${state.spec.slug}`, payload);
    renderResults(res);
    loadHistory(true);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) { location.href = "login.html?next=models.html"; return; }
    $("run-error").textContent = errorMessage(err); $("run-error").hidden = false;
    if (err instanceof ApiError && err.status === 429) loadHistory(true);
  } finally { state.busy = false; $("run").disabled = false; $("run-status").textContent = ""; }
}

const METRIC_DEFS = {
  regression: [["r2", "R²", "Share of variance explained. 1 is perfect and it can be negative on test data."], ["mae", "MAE", "Mean absolute error, in target units."], ["rmse", "RMSE", "Root mean squared error, in target units."]],
  classification: [["accuracy", "Accuracy"], ["precision", "Precision"], ["recall", "Recall"], ["f1", "F1"], ["roc_auc", "ROC AUC"]],
};
function metricCards(obj, defs) {
  return el("div", { class: "metrics" }, defs.filter(([k]) => k in obj).map(([k, label, hint]) => el("div", { class: `metric${obj[k] == null ? " na" : ""}`, title: obj[k] == null ? "Undefined for this data (for example a constant target or a single class)." : hint || "" },
    el("span", { class: "v" }, fnum(obj[k])), el("span", { class: "l" }, label))));
}

function renderMetrics(res) {
  const m = res.metrics;
  if (res.kind === "regression" || res.kind === "classification") {
    const defs = METRIC_DEFS[res.kind];
    return el("div", { class: "metric-groups" },
      el("div", { class: "metric-group" }, el("h3", {}, `Test set (${m.test.n} rows)`), metricCards(m.test, defs)),
      el("div", { class: "metric-group" }, el("h3", {}, `Training set (${m.train.n} rows)`), metricCards(m.train, defs)));
  }
  const defs = res.kind === "clustering"
    ? [["inertia", "Inertia (within-cluster SS)"], ["silhouette", "Silhouette score"], ["n_iter", "Iterations"]]
    : [["explained_variance_ratio_kept", "Variance explained (kept)"], ["reconstruction_mse", "Reconstruction MSE"]];
  return el("div", { class: "metric-group" }, el("h3", {}, `All ${m.n} rows (unsupervised: no train/test split)`), metricCards(m, defs));
}

function kvTable(obj, head = ["Term", "Value"]) { return table(head, Object.entries(obj).map(([k, v]) => [k, fnum(v)])); }

function renderDetails(res) {
  const d = res.details, out = [];
  const box = (title, node) => el("div", {}, el("h3", {}, title), node);
  if (d.coefficients) out.push(box("Coefficients", table(["Term", "Coefficient"], [["intercept", fnum(d.intercept)], ...Object.entries(d.coefficients).map(([k, v]) => [k, fnum(v)])])));
  if (d.per_class) d.per_class.forEach((c) => out.push(box(`Coefficients: class “${c.class}”`, table(["Term", "Coefficient"], [["intercept", fnum(c.intercept)], ...Object.entries(c.coefficients).map(([k, v]) => [k, fnum(v)])]))));
  if (d.confusion_matrix) {
    const { labels, matrix } = d.confusion_matrix;
    out.push(box("Confusion matrix (test set)", el("div", { class: "table-wrap" }, el("table", { class: "data cm" }, el("caption", { class: "sr-only" }, "Rows are actual classes, columns are predicted"),
      el("thead", {}, el("tr", {}, el("th", {}, "actual \\ predicted"), labels.map((l) => el("th", { scope: "col" }, l)))),
      el("tbody", {}, matrix.map((row, i) => el("tr", {}, el("th", { scope: "row" }, labels[i]), row.map((v, j) => el("td", { class: i === j ? "diag" : "" }, String(v))))))))));
  }
  if (d.feature_importances) out.push(box("Feature importances", kvTable(d.feature_importances, ["Feature", "Importance"])));
  if (d.centroids) out.push(box("Cluster centroids", table(["Cluster", "Size", ...res.feature_columns], d.centroids.map((c) => [`Cluster ${c.cluster}`, c.size, ...res.feature_columns.map((f) => fnum(c.center[f]))]))));
  if (d.loadings) {
    out.push(box("Explained variance", table(["Component", "Variance ratio", "Cumulative"], d.explained_variance_ratio.map((v, i) => [`PC${i + 1}`, fnum(v), fnum(d.cumulative_explained_variance[i])]))));
    out.push(box("Loadings", table(["Component", ...res.feature_columns], d.loadings.map((l) => [l.component, ...res.feature_columns.map((f) => fnum(l.loadings[f]))]))));
  }
  const extra = [d.depth != null && ["Tree depth", d.depth], d.n_leaves != null && ["Leaves", d.n_leaves], d.n_estimators != null && ["Trees", d.n_estimators], d.n_support_vectors != null && ["Support vectors", d.n_support_vectors]].filter(Boolean);
  if (extra.length) out.push(box("Model structure", facts(extra)));
  return out;
}

function renderPredictions(res) {
  const out = [];
  const cls = res.kind === "classification", reg = res.kind === "regression";
  if (res.test_predictions?.length) {
    const rows = res.test_predictions.slice(0, 25);
    out.push(el("div", {}, el("h3", {}, `Test predictions (first ${rows.length} of ${res.test_predictions.length})`),
      table(cls ? ["Actual", "Predicted", "P(predicted)"] : ["Actual", "Predicted", "Residual"], rows.map((r) => cls ? [r.actual, r.predicted, fnum(r.probabilities[r.predicted])] : [fnum(r.actual), fnum(r.predicted), fnum(r.residual)]), "Test predictions")));
  }
  if (res.predictions?.length) {
    out.push(el("div", { id: "new-predictions" }, el("h3", {}, "Predictions for your rows"), table(["Input", reg ? "Prediction" : cls ? "Prediction" : res.kind === "clustering" ? "Cluster" : "Components"],
      res.predictions.map((p) => [p.input.map(fnum).join(", "), p.components ? p.components.map((c) => fnum(c)).join(", ") : p.cluster != null ? `Cluster ${p.cluster}` : cls ? `${p.prediction} (P=${fnum(p.probabilities[p.prediction])})` : fnum(p.prediction)]))));
  }
  return out;
}

function renderResults(res) {
  const s = res.split;
  const body = clear($("results-body"));
  body.append(
    el("div", { class: "chips-row" }, el("span", { class: "badge badge-cyan" }, res.name), el("span", { class: "badge" }, `${res.n_rows_used} rows used`),
      res.n_rows_dropped ? el("span", { class: "badge badge-warn" }, `${res.n_rows_dropped} dropped (missing)`) : null,
      s ? el("span", { class: "badge" }, `train ${s.train_size} / test ${s.test_size}${s.stratified ? " · stratified" : ""}`) : null,
      el("span", { class: "badge" }, `seed ${res.random_state}`), el("span", { class: "badge" }, `${res.duration_ms} ms`)),
    el("div", { class: "card" }, renderMetrics(res), el("p", { class: "hint", style: "margin:.8rem 0 0" }, `Preprocessing: ${res.preprocessing}.`)));
  if (res.equation_latex?.length) body.append(el("div", { class: "card" }, el("h3", { style: "margin-top:0" }, "Fitted equation"),
    res.equation_latex.map((t) => { const d = el("div", { class: "equation", style: "margin-bottom:.5rem" }); renderMath(d, t, { display: true }); return d; }),
    el("p", { class: "hint", style: "margin:.4rem 0 0" }, "Variables x₁, x₂… follow the order of the selected feature columns: " + res.feature_columns.map((f, i) => `x${i + 1} = ${f}`).join(", "))));
  const charts = el("div", { class: "charts", id: "charts" });
  body.append(charts);
  drawCharts(charts, chartSpecs(res), { el });
  const details = renderDetails(res);
  if (details.length) body.append(el("div", { class: "detail-grid" }, details));
  const preds = renderPredictions(res);
  if (preds.length) body.append(el("div", { class: "detail-grid" }, preds));
  $("results").hidden = false;
  scrollTo($("results"));
}

// ---------------------------------------------------------------- history
function keyResult(x) {
  if (x.status === "error") return el("span", { class: "err-text" }, (x.error || "error").slice(0, 70));
  const m = x.metrics || {};
  const v = m.test?.r2 ?? m.test?.accuracy ?? m.silhouette ?? m.explained_variance_ratio_kept;
  const label = m.test?.r2 !== undefined ? "test R²" : m.test?.accuracy !== undefined ? "test accuracy" : m.silhouette !== undefined ? "silhouette" : "variance kept";
  return `${label} ${fnum(v)}`;
}

async function loadHistory(reset = false) {
  const body = $("history-body"), pager = $("history-pager");
  if (!user) { body.replaceChildren(el("div", { class: "state" }, el("p", {}, "Log in to keep a history of your model runs."), el("a", { class: "btn btn-primary btn-sm", href: "login.html?next=models.html%23history" }, "Log in"))); return; }
  if (reset) state.histOffset = 0;
  try {
    const h = await api.get(`/api/models/history?limit=${HIST_PAGE}&offset=${state.histOffset}`);
    $("quota").hidden = false;
    $("quota").textContent = `${h.runs_today}${h.daily_limit != null ? ` / ${h.daily_limit}` : ""} runs today`;
    if (!h.items.length) { body.replaceChildren(el("p", { class: "muted" }, "No runs yet. Your executions will appear here.")); pager.hidden = true; return; }
    body.replaceChildren(el("div", { class: "table-wrap" }, el("table", { class: "data", id: "history-table" }, el("caption", { class: "sr-only" }, "Your model executions"),
      el("thead", {}, el("tr", {}, ["When", "Model", "Rows", "Status", "Result", "Time", ""].map((t) => el("th", { scope: "col" }, t)))),
      el("tbody", {}, h.items.map((x) => el("tr", { dataset: { id: String(x.id) } }, el("td", {}, fmtDateTime(x.created_at)), el("td", {}, state.catalog.find((m) => m.slug === x.model_type)?.name || x.model_type),
        el("td", {}, x.n_rows ?? "–"), el("td", {}, el("span", { class: x.status === "success" ? "ok-text" : "err-text" }, x.status)), el("td", {}, keyResult(x)),
        el("td", {}, x.duration_ms != null ? `${Math.round(x.duration_ms)} ms` : "–"),
        el("td", {}, el("button", { class: "btn btn-ghost btn-sm", type: "button", onClick: () => showRun(x) }, "Details"))))))));
    const from = state.histOffset + 1, to = state.histOffset + h.items.length;
    pager.hidden = h.total <= HIST_PAGE;
    pager.replaceChildren(el("span", {}, `${from}–${to} of ${h.total}`),
      el("button", { class: "btn btn-ghost btn-sm", type: "button", disabled: state.histOffset === 0 || null, onClick: () => { state.histOffset = Math.max(0, state.histOffset - HIST_PAGE); loadHistory(); } }, "Previous"),
      el("button", { class: "btn btn-ghost btn-sm", type: "button", disabled: to >= h.total || null, onClick: () => { state.histOffset += HIST_PAGE; loadHistory(); } }, "Next"));
  } catch (err) { showError(body, err, () => loadHistory()); }
}

function showRun(x) {
  const m = openModal({ title: `Run #${x.id}`, body: el("div", {},
    facts([["Model", x.model_type], ["When", fmtDateTime(x.created_at)], ["Status", x.status], x.error && ["Error", x.error]]),
    el("h3", {}, "Parameters"), el("pre", { class: "json" }, JSON.stringify(x.parameters, null, 2)),
    x.metrics && [el("h3", {}, "Metrics"), el("pre", { class: "json" }, JSON.stringify(x.metrics, null, 2))],
    el("p", { class: "hint" }, "Datasets are not stored, so charts can't be reopened. Re-run the model with your data to see them again.")),
    actions: [el("button", { class: "btn btn-primary", type: "button", "data-autofocus": true, onClick: () => m.close() }, "Close")] });
  m.modal.classList.add("wide");
}

// ---------------------------------------------------------------- start
$("run").addEventListener("click", run);
window.addEventListener("hashchange", routeHash);
bindDataset();
try {
  state.catalog = (await api.get("/api/models")).models;
  buildNav();
  selectModel(state.catalog.some((m) => m.slug === location.hash.slice(1)) ? location.hash.slice(1) : state.catalog[0].slug);
} catch (err) {
  showError($("model-info"), err, () => location.reload());
}
await loadHistory();
if (location.hash === "#history") scrollTo($("history"));
