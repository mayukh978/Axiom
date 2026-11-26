import { initLayout } from "../layout.js";
import { api, ApiError, errorMessage } from "../api.js";
import { el, icon, clear } from "../dom.js";
import { money } from "../format.js";
import { loadInto } from "../states.js";
import { toast } from "../toast.js";
import { openModal } from "../modal.js";

const $ = (id) => document.getElementById(id);
const user = await initLayout();
const state = { period: "monthly", data: null, current: null };

const isFree = (p) => p.monthly_price_cents === 0 && p.yearly_price_cents === 0;
const perMonth = (p) => (state.period === "yearly" ? Math.round(p.yearly_price_cents / 12) : p.monthly_price_cents);
const savings = (p) => (p.monthly_price_cents > 0 && p.yearly_price_cents > 0 ? Math.round((1 - p.yearly_price_cents / (p.monthly_price_cents * 12)) * 100) : 0);
const runs = (p) => (p.limits?.model_runs_per_day != null ? Number(p.limits.model_runs_per_day).toLocaleString() : "—");

function showBillingUnavailable(message) {
  const m = openModal({
    title: "Billing isn't available yet",
    body: el("div", {}, el("p", {}, message),
      el("p", { class: "muted" }, "The free plan is fully usable in the meantime. For other arrangements, get in touch via the ", el("a", { href: "legal.html#contact" }, "contact section"), ".")),
    actions: [el("button", { class: "btn btn-primary", type: "button", "data-autofocus": true, onClick: () => m.close() }, "Got it")],
  });
}

async function choose(plan) {
  if (!user) { location.href = "login.html?next=pricing.html"; return; }
  try {
    const r = await api.post("/api/billing/checkout", { plan_slug: plan.slug, billing_period: state.period });
    if (r.status === "checkout" && /^https:\/\//.test(r.checkout_url)) { location.href = r.checkout_url; return; }
    state.current = plan.slug;
    toast(r.status === "already_active" ? `You're already on ${plan.name}` : `Switched to ${plan.name}`);
    renderPlans();
  } catch (err) {
    if (err instanceof ApiError && err.status === 501) showBillingUnavailable(err.message);
    else if (err instanceof ApiError && err.status === 401) location.href = "login.html?next=pricing.html";
    else toast(errorMessage(err), { kind: "error" });
  }
}

function cta(p) {
  if (isFree(p)) {
    if (!user) return el("a", { class: "btn btn-primary", href: "login.html?mode=register&next=pricing.html" }, "Get started free");
    return state.current === p.slug
      ? el("button", { class: "btn btn-ghost", type: "button", disabled: true }, "Current plan")
      : el("button", { class: "btn btn-primary", type: "button", onClick: () => choose(p) }, "Switch to Free");
  }
  if (p.slug === "enterprise") return el("a", { class: "btn btn-primary", href: "legal.html#contact" }, "Contact sales");
  return state.current === p.slug
    ? el("button", { class: "btn btn-ghost", type: "button", disabled: true }, "Current plan")
    : el("button", { class: "btn btn-primary", type: "button", onClick: () => choose(p) }, `Choose ${p.name}`);
}

function planCard(p) {
  const yearly = state.period === "yearly" && p.yearly_price_cents > 0;
  const price = perMonth(p);
  return el("article", { class: `card plan${p.is_recommended ? " is-featured" : ""}${state.current === p.slug ? " is-current" : ""}`, dataset: { plan: p.slug } },
    p.is_recommended && el("span", { class: "badge" }, "Recommended"),
    el("h3", {}, p.name),
    el("div", { class: "price" }, money(price, state.data.currency), price ? el("small", {}, " / month") : null),
    el("p", { class: "per" }, yearly ? `Billed ${money(p.yearly_price_cents, state.data.currency)} yearly` : ""),
    el("p", { class: "limit" }, p.limits?.model_runs_per_day != null ? `${runs(p)} model runs per day` : ""),
    el("ul", {}, (p.features || []).map((f) => el("li", {}, icon("check"), f))),
    cta(p));
}

function compareTable(plans) {
  const features = [...new Set(plans.flatMap((p) => p.features || []))];
  const head = el("tr", {}, el("th", { scope: "col" }, "Feature"), plans.map((p) => el("th", { scope: "col", class: `center${p.is_recommended ? " hl" : ""}` }, p.name)));
  const cell = (p, v) => el("td", { class: `center${p.is_recommended ? " hl" : ""}` }, v);
  const rows = [
    el("tr", {}, el("th", { scope: "row" }, `Price per month (${state.period})`), plans.map((p) => cell(p, money(perMonth(p), state.data.currency)))),
    el("tr", {}, el("th", { scope: "row" }, "Model runs per day"), plans.map((p) => cell(p, runs(p)))),
    ...features.map((f) => el("tr", {}, el("th", { scope: "row" }, f), plans.map((p) => {
      const has = (p.features || []).includes(f);
      return cell(p, el("span", { class: has ? "yes" : "no" }, icon(has ? "check" : "minus"), el("span", { class: "sr-only" }, has ? "Included" : "Not included")));
    }))),
  ];
  return el("table", { class: "data" }, el("caption", { class: "sr-only" }, "Feature comparison between plans"), el("thead", {}, head), el("tbody", {}, rows));
}

function renderToggle() {
  const best = Math.max(0, ...state.data.plans.map(savings));
  const opt = (period, label, extra) => el("button", { type: "button", role: "radio", "aria-checked": String(state.period === period), onClick: () => { state.period = period; renderToggle(); renderPlans(); } }, label, extra);
  clear($("billing-toggle")).append(el("div", { class: "seg", role: "radiogroup", "aria-label": "Billing period" },
    opt("monthly", "Monthly"), opt("yearly", "Yearly", best ? el("span", { class: "save" }, `Save ${best}%`) : null)));
}

function renderPlans() {
  const box = $("plans");
  box.replaceChildren(...state.data.plans.map(planCard));
  clear($("compare-table")).append(compareTable(state.data.plans));
}

await loadInto($("plans"), async () => {
  const [data, sub] = await Promise.all([api.get("/api/pricing"), user ? api.get("/api/billing/subscription").catch(() => null) : null]);
  return { data, sub };
}, ({ data, sub }, box) => {
  state.data = data;
  state.current = user ? (sub?.plan_slug ?? "free") : null;
  $("notice").replaceChildren(...(data.placeholder_notice ? [el("div", { class: "alert alert-error", role: "note", style: "border-color:rgba(251,191,36,.4);background:rgba(251,191,36,.08);color:#fde68a" }, data.placeholder_notice)] : []));
  renderToggle();
  box.replaceChildren(...data.plans.map(planCard));
  clear($("compare-table")).append(compareTable(data.plans));
  $("compare").hidden = !data.plans.length;
}, 3);
