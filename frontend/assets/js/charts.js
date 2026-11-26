/**
 * Chart definitions. chartSpecs() is a PURE function: backend result in, Chart.js configs out.
 * Nothing here computes statistics; it only arranges numbers the server already calculated.
 */
const C = { blue: "#3b82f6", cyan: "#22d3ee", light: "#93c5fd", amber: "#fbbf24", violet: "#a78bfa", rose: "#fb7185", green: "#34d399", grey: "#64748b" };
export const PALETTE = [C.blue, C.cyan, C.amber, C.violet, C.rose, C.green, "#f97316", "#e879f9", "#84cc16", "#38bdf8"];
const GRID = "rgba(148,163,184,.14)", TICK = "#9fb0c9";

const axis = (title, extra = {}) => ({ title: { display: !!title, text: title, color: TICK }, grid: { color: GRID }, ticks: { color: TICK }, ...extra });
const options = (xTitle, yTitle, extra = {}) => ({
  responsive: true, maintainAspectRatio: false, animation: { duration: 500 },
  plugins: { legend: { labels: { color: "#cbd5e1", usePointStyle: true, boxWidth: 8 } }, tooltip: { mode: "nearest", intersect: true } },
  scales: { x: axis(xTitle), y: axis(yTitle) }, ...extra,
});
const pts = (arr) => arr.map((p) => ({ x: p.x, y: p.y }));
const dot = (label, data, color, extra = {}) => ({ label, data, backgroundColor: color + "cc", borderColor: color, pointRadius: 3.5, pointHoverRadius: 6, ...extra });
const line = (label, data, color) => ({ label, data, showLine: true, pointRadius: 0, borderColor: color, backgroundColor: color, borderWidth: 2.5, tension: 0 });
const bar = (label, data, color) => ({ label, data, backgroundColor: color + "bb", borderColor: color, borderWidth: 1, borderRadius: 4 });
const scatter = (datasets, xt, yt) => ({ type: "scatter", data: { datasets }, options: options(xt, yt) });
const spec = (id, title, description, config) => ({ id, title, description, config });
const extent = (arr, k) => [Math.min(...arr.map((p) => p[k])), Math.max(...arr.map((p) => p[k]))];

export function chartSpecs(res) {
  const out = [], v = res.visualization || {}, m = res.metrics || {}, d = res.details || {};

  switch (v.kind) {
    case "regression_curve":
      out.push(spec("fit", "Fitted model", "Training and test points with the fitted curve.",
        scatter([dot("Train", pts(v.train), C.blue), dot("Test", pts(v.test), C.amber), line("Model", pts(v.curve), C.cyan)], v.x_label, v.y_label)));
      break;
    case "actual_vs_predicted":
      break; // drawn below for every regression result
    case "logistic_curve":
      out.push(spec("fit", "Predicted probability", `Test points (0/1) and the fitted probability of the positive class.`,
        scatter([dot("Test observations", pts(v.points), C.amber), line("P(positive)", pts(v.curve), C.cyan)], v.x_label, v.y_label)));
      break;
    case "classification_scatter": {
      const by = new Map();
      v.points.forEach((p) => {
        const ok = p.actual === p.predicted, key = `${p.actual}|${ok}`;
        if (!by.has(key)) by.set(key, { cls: p.actual, ok, data: [] });
        by.get(key).data.push({ x: p.x, y: p.y, actual: p.actual, predicted: p.predicted });
      });
      const classes = [...new Set(v.points.map((p) => p.actual))].sort();
      const sets = [...by.values()].sort((a, b) => a.cls.localeCompare(b.cls) || b.ok - a.ok).map((g) => {
        const color = PALETTE[classes.indexOf(g.cls) % PALETTE.length];
        return g.ok ? dot(`${g.cls} (correct)`, g.data, color) : dot(`${g.cls} (misclassified)`, g.data, color, { pointStyle: "crossRot", pointRadius: 8, borderWidth: 2.5, backgroundColor: "transparent" });
      });
      out.push(spec("fit", "Test set classification", v.note || "Colour = true class; crosses are misclassified points.", scatter(sets, v.x_label, v.y_label)));
      break;
    }
    case "clusters": {
      const k = new Set(v.points.map((p) => p.cluster)).size;
      const sets = [];
      for (let c = 0; c < Math.max(k, ...v.points.map((p) => p.cluster + 1)); c++) {
        const data = v.points.filter((p) => p.cluster === c);
        if (data.length) sets.push(dot(`Cluster ${c}`, pts(data), PALETTE[c % PALETTE.length]));
      }
      sets.push({ label: "Centroids", data: pts(v.centroids), pointStyle: "rectRot", pointRadius: 10, borderWidth: 2.5, borderColor: "#fff", backgroundColor: "#0b1220" });
      out.push(spec("clusters", "Cluster assignments", v.projection === "pca" ? "Projected onto the first two principal components." : "Original feature space.", scatter(sets, v.x_label, v.y_label)));
      if (v.elbow?.length) out.push(spec("elbow", "Elbow chart", "Within-cluster sum of squares for each K; look for the bend.", {
        type: "line", data: { labels: v.elbow.map((e) => e.k), datasets: [{ ...line("Inertia", v.elbow.map((e) => e.inertia), C.cyan), pointRadius: 4 }] }, options: options("K", "Inertia") }));
      break;
    }
    case "pca_scatter": {
      const groups = [...new Set(v.points.map((p) => p.group))];
      const sets = groups.map((g, i) => dot(g ?? "Observations", pts(v.points.filter((p) => p.group === g)), PALETTE[i % PALETTE.length]));
      out.push(spec("scores", "Principal component scores", "Each point is an observation projected onto the first components.", scatter(sets, v.x_label, v.y_label)));
      out.push(spec("scree", "Scree plot", "Variance explained by each component and cumulatively.", {
        type: "bar", data: { labels: v.scree.map((s) => s.component), datasets: [bar("Explained variance ratio", v.scree.map((s) => s.variance_ratio), C.blue),
          { ...line("Cumulative", v.scree.map((s) => s.cumulative), C.cyan), type: "line", pointRadius: 4 }] },
        options: options("Component", "Proportion of variance", { scales: { x: axis("Component"), y: axis("Proportion of variance", { min: 0, max: 1 }) } }) }));
      break;
    }
    default: break;
  }

  if (res.kind === "regression") {
    const tp = res.test_predictions || [];
    const [lo, hi] = tp.length ? [Math.min(...tp.flatMap((t) => [t.actual, t.predicted])), Math.max(...tp.flatMap((t) => [t.actual, t.predicted]))] : [0, 1];
    out.push(spec("avp", "Prediction comparison (test set)", "Points on the diagonal are perfect predictions.",
      scatter([dot("Test observations", tp.map((t) => ({ x: t.actual, y: t.predicted })), C.amber), line("Perfect prediction", [{ x: lo, y: lo }, { x: hi, y: hi }], C.grey)], `Actual ${res.target_column}`, `Predicted ${res.target_column}`)));
    const r2 = [m.train?.r2, m.test?.r2];
    out.push(spec("r2", "Goodness of fit (R²)", "Compare training and test R² to spot overfitting.", { type: "bar", data: { labels: ["R²"], datasets: [bar("Train", [r2[0]], C.blue), bar("Test", [r2[1]], C.amber)] }, options: options("", "R²") }));
    out.push(spec("err", "Prediction error", "Mean absolute error and root-mean-square error.", {
      type: "bar", data: { labels: ["MAE", "RMSE"], datasets: [bar("Train", [m.train?.mae, m.train?.rmse], C.blue), bar("Test", [m.test?.mae, m.test?.rmse], C.amber)] }, options: options("", res.target_column) }));
  }
  if (res.kind === "classification") {
    out.push(spec("perf", "Classification performance", "Test metrics; training accuracy shown for comparison.", {
      type: "bar", data: { labels: ["Accuracy", "Precision", "Recall", "F1", "ROC AUC"], datasets: [
        bar("Train", [m.train?.accuracy, null, null, null, null], C.blue),
        bar("Test", [m.test?.accuracy, m.test?.precision, m.test?.recall, m.test?.f1, m.test?.roc_auc], C.amber)] },
      options: options("", "Score", { scales: { x: axis(""), y: axis("Score", { min: 0, max: 1 }) } }) }));
  }
  const imp = d.feature_importances;
  if (imp) {
    const ent = Object.entries(imp).sort((a, b) => b[1] - a[1]);
    out.push(spec("imp", "Feature importances", "Impurity-based importance; values sum to 1.", {
      type: "bar", data: { labels: ent.map((e) => e[0]), datasets: [bar("Importance", ent.map((e) => e[1]), C.cyan)] }, options: options("Importance", "", { indexAxis: "y" }) }));
  }
  return out;
}

let live = [];
export function destroyCharts() { live.forEach((c) => { try { c.destroy(); } catch { /* already gone */ } }); live = []; }

/** Draws specs into `container`. Without Chart.js (blocked/missing) it says so instead of failing silently. */
export function drawCharts(container, specs, { el }) {
  destroyCharts();
  container.replaceChildren();
  if (!window.Chart) { container.append(el("p", { class: "muted", role: "status" }, "Charts are unavailable because the chart library failed to load.")); return; }
  window.Chart.defaults.font.family = getComputedStyle(document.body).fontFamily || "sans-serif";
  specs.forEach((s) => {
    const canvas = el("canvas", { role: "img", "aria-label": `${s.title}. ${s.description}` });
    container.append(el("figure", { class: "chart-card", dataset: { chart: s.id } }, el("figcaption", {}, el("strong", {}, s.title), el("span", {}, s.description)), el("div", { class: "chart-box" }, canvas)));
    live.push(new window.Chart(canvas, s.config));
  });
}
