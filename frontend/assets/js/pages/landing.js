import { initLayout, initReveal } from "../layout.js";
import { api } from "../api.js";
import { el, icon, stars, avatar } from "../dom.js";
import { renderMath } from "../math.js";
import { loadInto, showEmpty } from "../states.js";
import { fmtDate, money } from "../format.js";
import { startHeroCanvas } from "../hero-canvas.js";

const KIND_LABEL = { regression: "Regression", classification: "Classification", clustering: "Clustering", dimensionality: "Dimensionality reduction" };

function modelCard(m) {
  const eq = el("div", { class: "math", "aria-label": `Equation for ${m.name}` });
  renderMath(eq, m.math[0]);
  return el("article", { class: "card hoverable model-card" },
    el("span", { class: "badge badge-cyan" }, KIND_LABEL[m.kind] || m.kind),
    el("h3", {}, m.name),
    el("p", { class: "summary" }, m.summary),
    eq,
    el("a", { class: "more", href: `models.html#${m.slug}` }, "Open in workspace", icon("arrow", { size: 16 })));
}

function reviewCard(r) {
  return el("article", { class: "card quote" },
    el("div", { style: "display:flex;justify-content:space-between;align-items:center;gap:.5rem" },
      stars(r.rating), r.is_demo && el("span", { class: "badge badge-warn" }, "Demo content")),
    el("blockquote", {}, r.text),
    el("footer", {}, avatar(r.display_name, r.avatar_url),
      el("div", {}, el("strong", {}, r.display_name), el("span", { class: "muted" }, fmtDate(r.created_at)))));
}

function planCard(p, currency) {
  return el("article", { class: `card plan${p.is_recommended ? " is-featured" : ""}` },
    p.is_recommended && el("span", { class: "badge" }, "Recommended"),
    el("h3", {}, p.name),
    el("div", { class: "price" }, money(p.monthly_price_cents, currency),
      p.monthly_price_cents ? el("small", {}, " / month") : null),
    el("ul", {}, (p.features || []).map((f) => el("li", {}, icon("check"), f))));
}

function renderPricing(data, container) {
  data.plans.forEach((p) => container.append(planCard(p, data.currency)));
  if (data.placeholder_notice) container.after(el("p", { class: "note", id: "pricing-note" }, data.placeholder_notice));
}

function renderReviews(data, container) {
  const top = data.reviews.slice(0, 3);
  if (!top.length) return showEmpty(container, "No reviews yet. Be the first to share your experience.",
    el("a", { class: "btn btn-ghost btn-sm", href: "reviews.html" }, "Write a review"));
  top.forEach((r) => container.append(reviewCard(r)));
  if (top.some((r) => r.is_demo)) container.after(el("p", { class: "note" }, data.demo_notice));
}

async function main() {
  const user = await initLayout();
  const cta = document.querySelectorAll("[data-auth-cta]");
  cta.forEach((a) => {
    a.href = user ? "models.html" : "login.html?mode=register";
    a.firstChild.textContent = user ? "Open workspace" : "Get Started";
  });

  const canvas = document.getElementById("hero-canvas");
  if (canvas) startHeroCanvas(canvas);
  initReveal();

  await Promise.all([
    loadInto(document.getElementById("models-grid"), () => api.get("/api/models"),
      (d, c) => d.models.forEach((m) => c.append(modelCard(m))), 4),
    loadInto(document.getElementById("reviews-preview"), () => api.get("/api/reviews?sort=highest&limit=3"), renderReviews, 3),
    loadInto(document.getElementById("pricing-preview"), () => api.get("/api/pricing"), renderPricing, 3),
  ]);
}

main();
