/** Synthetic sample datasets (generated in the browser, clearly labelled as synthetic) so models can be tried without a CSV. */
const rng = (seed) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const normal = (r) => () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const csv = (header, rows) => [header.join(","), ...rows.map((r) => r.map((v) => (typeof v === "number" ? r4(v) : v)).join(","))].join("\n");

export function makeSample(slug, n = 120) {
  const r = rng(2024), g = normal(r);
  const xs = (a, b) => Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));
  switch (slug) {
    case "linear-regression": return { name: "synthetic_linear.csv", csv: csv(["x", "y"], xs(0, 40).map((x) => [x, 2.5 * x + 4 + 3 * g()])) };
    case "polynomial-regression": return { name: "synthetic_quadratic.csv", csv: csv(["x", "y"], xs(-5, 8).map((x) => [x, 0.5 * x * x - 2 * x + 3 + 1.5 * g()])) };
    case "decision-tree": case "random-forest": case "svr":
      return { name: "synthetic_wave.csv", csv: csv(["x", "y"], xs(0, 10).map((x) => [x, 5 * Math.sin(x) + 0.5 * x + 0.6 * g()])) };
    case "logistic-regression": {
      const rows = Array.from({ length: n }, (_, i) => (i % 2 ? [3 + g(), 3 + g(), "positive"] : [g(), g(), "negative"]));
      return { name: "synthetic_two_classes.csv", csv: csv(["feature_1", "feature_2", "class"], rows) };
    }
    case "kmeans": {
      const centers = [[0, 0], [6, 6], [0, 6]];
      return { name: "synthetic_three_clusters.csv", csv: csv(["a", "b"], Array.from({ length: n }, (_, i) => { const c = centers[i % 3]; return [c[0] + 0.8 * g(), c[1] + 0.8 * g()]; })) };
    }
    case "pca": {
      return { name: "synthetic_correlated.csv", csv: csv(["f1", "f2", "f3", "f4", "group"], Array.from({ length: n }, (_, i) => { const z = g() + (i % 2 ? 2 : -2), w = g(); return [z, 2 * z + 0.3 * g(), w, -z + 0.5 * w + 0.3 * g(), i % 2 ? "B" : "A"]; })) };
    }
    default: return null;
  }
}
