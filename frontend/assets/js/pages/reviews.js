import { initLayout } from "../layout.js";
import { api, ApiError, errorMessage } from "../api.js";
import { el, icon, clear, stars, avatar } from "../dom.js";
import { fmtDate } from "../format.js";
import { showLoading, showError, showEmpty } from "../states.js";
import { toast } from "../toast.js";

const $ = (id) => document.getElementById(id);
const PAGE = 10;
const state = { sort: "newest", offset: 0, busy: false };
const user = await initLayout();

function reviewCard(r) {
  return el("article", { class: "card review", dataset: { id: String(r.id) } },
    el("header", {}, el("div", { class: "who" }, avatar(r.display_name, r.avatar_url), el("div", {}, el("strong", {}, r.display_name), el("span", {}, fmtDate(r.created_at)))),
      el("div", { style: "display:flex;align-items:center;gap:.6rem" }, stars(r.rating), r.is_demo && el("span", { class: "badge badge-warn" }, "Demo content"))),
    el("p", {}, r.text));
}

function renderSummary(d) {
  const real = d.real_count > 0;
  const avg = real ? d.real_average_rating : d.average_rating;
  const caption = !d.count ? "No reviews yet"
    : real ? `${d.real_count} user-submitted review${d.real_count === 1 ? "" : "s"}`
      : "Demonstration content only. No customer reviews yet.";
  const bars = [5, 4, 3, 2, 1].map((n) => {
    const c = d.distribution[String(n)] ?? 0, pct = d.count ? Math.round((c / d.count) * 100) : 0;
    return el("div", { class: "bar-row" }, el("span", {}, `${n} ★`), el("div", { class: "bar", role: "img", "aria-label": `${c} reviews rated ${n} stars` }, el("i", { style: `width:${pct}%` })), el("span", {}, String(c)));
  });
  clear($("summary")).append(el("div", { class: "summary card" },
    el("div", { class: "big-rating" }, el("div", { class: "num", "aria-label": `Average rating ${avg ?? "none"} out of 5` }, avg != null ? avg.toFixed(1) : "–"),
      avg != null ? stars(Math.round(avg)) : null, el("small", {}, caption)),
    el("div", {}, el("div", { class: "bars" }, bars),
      real ? el("p", { class: "hint", style: "margin:.8rem 0 0" }, `Including demonstration samples: ${d.average_rating?.toFixed(1)} across ${d.count} reviews.`) : null)));
  $("demo-note").hidden = !d.reviews.some((r) => r.is_demo) && !(d.count - d.real_count);
  $("demo-note").textContent = d.demo_notice;
}

async function load(reset) {
  if (state.busy) return;
  state.busy = true;
  const list = $("review-list"), more = $("load-more");
  if (reset) { state.offset = 0; showLoading(list, 3); more.hidden = true; }
  try {
    const d = await api.get(`/api/reviews?sort=${state.sort}&limit=${PAGE}&offset=${state.offset}`);
    list.removeAttribute("aria-busy");
    if (reset) { clear(list); renderSummary(d); }
    if (!d.count) showEmpty(list, "No reviews yet. Be the first to share your experience!");
    d.reviews.forEach((r) => list.append(reviewCard(r)));
    state.offset += d.reviews.length;
    more.hidden = !d.has_more;
  } catch (err) {
    if (reset) showError(list, err, () => { state.busy = false; load(true); }); else toast(errorMessage(err), { kind: "error" });
  } finally { state.busy = false; }
}

// ---------------------------------------------------------------- form
function buildForm() {
  const box = $("review-form-box");
  if (!user) {
    box.replaceChildren(el("div", { class: "card form-card" }, el("h2", { style: "font-size:1.3rem" }, "Share your experience"),
      el("p", { class: "muted" }, "Log in to write a review."), el("a", { class: "btn btn-primary", href: "login.html?next=reviews.html" }, "Log in")));
    return;
  }
  let rating = 0;
  const labels = [];
  const row = el("div", { class: "row" });
  const paint = (n) => labels.forEach((l, i) => l.classList.toggle("on", i < n));
  for (let i = 1; i <= 5; i++) {
    const input = el("input", { type: "radio", name: "rating", id: `rate-${i}`, value: String(i), class: "sr-only", required: true });
    const label = el("label", { for: `rate-${i}`, title: `${i} star${i > 1 ? "s" : ""}` }, icon("star"), el("span", { class: "sr-only" }, `${i} star${i > 1 ? "s" : ""}`));
    input.addEventListener("change", () => { rating = i; paint(i); $("rating-error").textContent = ""; });
    label.addEventListener("mouseenter", () => paint(i));
    label.addEventListener("mouseleave", () => paint(rating));
    labels.push(label); row.append(input, label);
  }
  const text = el("textarea", { class: "input", id: "review-text", rows: "5", maxlength: "1000", placeholder: "What did you use the platform for? What worked well?" });
  const counter = el("div", { class: "counter", "aria-live": "off" }, "0 / 1000");
  text.addEventListener("input", () => { counter.textContent = `${text.value.length} / 1000`; $("text-error").textContent = ""; });
  const alertBox = el("div", { class: "alert alert-error", role: "alert", hidden: true, id: "review-alert" });
  const submit = el("button", { class: "btn btn-primary btn-block", type: "submit", id: "review-submit" }, "Submit review");
  const form = el("form", { novalidate: true, id: "review-form" },
    el("fieldset", { class: "rating-input" }, el("legend", {}, "Your rating"), row, el("div", { class: "field-error", id: "rating-error" })),
    el("div", { class: "field" }, el("label", { for: "review-text" }, "Your review"), text, counter, el("span", { class: "field-error", id: "text-error" })),
    alertBox, submit);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    alertBox.hidden = true;
    const body = text.value.trim();
    let bad = false;
    if (!rating) { $("rating-error").textContent = "Choose a rating from 1 to 5."; bad = true; }
    if (body.length < 10) { $("text-error").textContent = "Write at least 10 characters."; bad = true; }
    if (bad) return;
    submit.disabled = true; submit.replaceChildren(el("span", { class: "spinner" }), " Submitting…");
    try {
      await api.post("/api/reviews", { rating, text: body });
      toast("Thanks for your review!");
      form.reset(); rating = 0; paint(0); counter.textContent = "0 / 1000";
      await load(true);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) { location.href = "login.html?next=reviews.html"; return; }
      if (err instanceof ApiError && err.status === 422 && err.fields?.length) {
        err.fields.forEach(({ field, message }) => { const t = $(`${field}-error`); if (t) t.textContent = message; });
      } else { alertBox.textContent = errorMessage(err); alertBox.hidden = false; }
    } finally { submit.disabled = false; submit.replaceChildren("Submit review"); }
  });
  box.replaceChildren(el("div", { class: "card form-card" }, el("h2", { style: "font-size:1.3rem" }, "Write a review"),
    el("p", { class: "muted" }, `Posting as ${user.display_name}.`), form));
}

$("sort").addEventListener("change", (e) => { state.sort = e.target.value; load(true); });
$("load-more").addEventListener("click", () => load(false));
buildForm();
await load(true);
