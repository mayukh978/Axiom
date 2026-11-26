import { initLayout } from "../layout.js";
import { api, ApiError, errorMessage } from "../api.js";
import { el, clear } from "../dom.js";
import { fmtDateTime } from "../format.js";
import { showLoading, showError } from "../states.js";
import { toast } from "../toast.js";
import { openModal, confirmDialog } from "../modal.js";

const $ = (id) => document.getElementById(id);
const me = await initLayout({ requireAdmin: true });
if (!me) await new Promise(() => {});   // requireAdmin has already redirected: stop here without console errors

const TABS = [["overview", "Overview"], ["users", "Users"], ["chats", "Chat monitoring"], ["logs", "System logs"], ["runs", "Model runs"], ["content", "Content"], ["system", "System"]];
const EVENT_TYPES = ["register", "login", "login_failed", "logout", "admin_action", "model_run", "billing", "api_error", "server"];
const q = (obj) => new URLSearchParams(Object.entries(obj).filter(([, v]) => v !== "" && v != null)).toString();
const th = (cols) => el("thead", {}, el("tr", {}, cols.map((c) => el("th", { scope: "col" }, c))));
const dollars = (c) => (c / 100).toFixed(2);

function field(label, input, id) { input.id = id; return el("div", { class: "field" }, el("label", { for: id }, label), input); }
const sel = (opts) => el("select", { class: "input" }, opts.map(([v, t]) => el("option", { value: v }, t)));
const inp = (type = "text", extra = {}) => el("input", { class: "input", type, ...extra });

/** Paginated table with loading / error+retry / empty states. fetchPage(offset, size) -> {total, items}. */
function paged(container, fetchPage, cols, row, { size = 25, empty = "Nothing to show." } = {}) {
  let offset = 0;
  const body = el("div"), pager = el("div", { class: "pager" });
  container.append(body, pager);
  async function load(reset) {
    if (reset) offset = 0;
    showLoading(body, 1);
    try {
      const d = await fetchPage(offset, size);
      body.removeAttribute("aria-busy");
      if (!d.items.length) { body.replaceChildren(el("div", { class: "state" }, el("p", { style: "margin:0" }, empty))); pager.replaceChildren(); return; }
      body.replaceChildren(el("div", { class: "table-wrap" }, el("table", { class: "data" }, th(cols), el("tbody", {}, d.items.map(row)))));
      const to = offset + d.items.length;
      pager.replaceChildren(el("span", {}, `${offset + 1}–${to} of ${d.total}`),
        el("button", { class: "btn btn-ghost btn-sm", type: "button", disabled: offset === 0 || null, onClick: () => { offset = Math.max(0, offset - size); load(); } }, "Previous"),
        el("button", { class: "btn btn-ghost btn-sm", type: "button", disabled: to >= d.total || null, onClick: () => { offset += size; load(); } }, "Next"));
    } catch (err) { showError(body, err, () => load()); }
  }
  load(true);
  return { reload: () => load(true), refresh: () => load() };
}

const fail = (err) => toast(errorMessage(err), { kind: "error" });

// ------------------------------------------------------------------ overview
async function overview(p) {
  showLoading(p, 1);
  try {
    const d = await api.get("/api/admin/dashboard");
    const t = d.totals, s = d.status;
    const stat = (v, l) => el("div", { class: "stat" }, el("span", { class: "v" }, String(v)), el("span", { class: "l" }, l));
    p.replaceChildren(
      el("div", { class: "stats" }, stat(t.users, `Registered users (${t.active_users} active)`), stat(t.conversations, "Conversations"), stat(t.messages, "Messages"), stat(t.model_executions, "Model executions"), stat(t.reviews, "Reviews"), stat(t.team_members, "Team members")),
      el("div", { class: "pills", "aria-label": "System status" }, el("span", { class: "pill-ok" }, "Database online"),
        el("span", { class: s.llm_configured ? "pill-ok" : "pill-off" }, s.llm_configured ? "LLM connected" : "LLM not configured"),
        el("span", { class: s.payments_configured ? "pill-ok" : "pill-off" }, s.payments_configured ? "Payments connected" : "Payments not configured")),
      el("div", { class: "sec" }, el("h2", {}, "Last 24 hours"), el("div", { class: "pills" }, Object.entries(d.last_24h).map(([k, v]) => el("span", { class: k === "login_failed" && v ? "pill-warn" : k === "api_error" && v ? "pill-warn" : "pill-off" }, `${k.replace("_", " ")}: ${v}`)))),
      el("div", { class: "sec" }, el("h2", {}, "Recent activity"), el("div", { class: "table-wrap" }, el("table", { class: "data" }, th(["When", "Event", "User", "Message"]),
        el("tbody", {}, d.recent_activity.map((a) => el("tr", {}, el("td", {}, fmtDateTime(a.created_at)), el("td", {}, el("span", { class: `lvl-${a.level}` }, a.event_type)), el("td", {}, a.user_email || "–"), el("td", {}, a.message))))))));
  } catch (err) { showError(p, err, () => overview(p)); }
}

// --------------------------------------------------------------------- users
function users(p) {
  const qIn = inp("search", { placeholder: "Name or email" }), role = sel([["", "All roles"], ["user", "Users"], ["admin", "Admins"]]), act = sel([["", "Any status"], ["true", "Active"], ["false", "Deactivated"]]);
  const bar = el("div", { class: "toolbar-row" }, field("Search", qIn, "u-q"), field("Role", role, "u-role"), field("Status", act, "u-act"));
  p.append(bar);
  const change = async (u, body, title, message, label) => {
    if (!await confirmDialog({ title, message, confirmLabel: label, danger: body.is_active === false })) return;
    try { await api.put(`/api/admin/users/${u.id}`, body); toast("User updated"); view.refresh(); } catch (err) { fail(err); }
  };
  const view = paged(p, (o, n) => api.get("/api/admin/users?" + q({ q: qIn.value.trim(), role: role.value, active: act.value, limit: n, offset: o })),
    ["User", "Role", "Status", "Joined", "Last login", "Actions"], (u) => {
      const self = u.id === me.id;
      return el("tr", { dataset: { id: String(u.id) } },
        el("td", {}, u.display_name, el("span", { class: "row-muted" }, u.email)), el("td", {}, el("span", { class: "badge" }, u.role)),
        el("td", {}, u.is_active ? (u.locked ? el("span", { class: "pill-warn" }, "Locked") : el("span", { class: "pill-ok" }, "Active")) : el("span", { class: "pill-off" }, "Deactivated")),
        el("td", {}, fmtDateTime(u.created_at)), el("td", {}, u.last_login_at ? fmtDateTime(u.last_login_at) : "never"),
        el("td", {}, el("div", { class: "actions" },
          el("button", { class: "btn btn-ghost btn-sm", type: "button", dataset: { act: "view" }, onClick: () => viewUser(u) }, "View"),
          el("button", { class: "btn btn-ghost btn-sm", type: "button", dataset: { act: "role" }, disabled: self || null, title: self ? "You can't change your own role" : null,
            onClick: () => change(u, { role: u.role === "admin" ? "user" : "admin" }, "Change role?", `${u.email} will become ${u.role === "admin" ? "a regular user" : "an administrator"}.`, "Change role") }, u.role === "admin" ? "Make user" : "Make admin"),
          el("button", { class: "btn btn-ghost btn-sm", type: "button", dataset: { act: "active" }, disabled: self || null, title: self ? "You can't deactivate yourself" : null,
            onClick: () => change(u, { is_active: !u.is_active }, u.is_active ? "Deactivate account?" : "Reactivate account?", u.is_active ? `${u.email} will be signed out and unable to log in.` : `${u.email} will be able to log in again.`, u.is_active ? "Deactivate" : "Reactivate") }, u.is_active ? "Deactivate" : "Activate"))));
    }, { empty: "No users match these filters." });
  let t; [qIn, role, act].forEach((c) => c.addEventListener(c === qIn ? "input" : "change", () => { clearTimeout(t); t = setTimeout(view.reload, c === qIn ? 250 : 0); }));
}

async function viewUser(u) {
  try {
    const d = await api.get(`/api/admin/users/${u.id}`);
    const m = openModal({ title: d.display_name, body: el("div", {}, el("dl", { class: "facts" },
      [["Email", d.email], ["Role", d.role], ["Status", d.is_active ? "Active" : "Deactivated"], ["Joined", fmtDateTime(d.created_at)], ["Last login", d.last_login_at ? fmtDateTime(d.last_login_at) : "never"],
        ["Failed logins (current streak)", d.failed_login_count], ["Locked until", d.locked_until ? fmtDateTime(d.locked_until) : "–"], ["Conversations", d.counts.conversations], ["Messages", d.counts.messages], ["Model executions", d.counts.model_executions]]
        .flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, String(v))]))),
      actions: [el("button", { class: "btn btn-primary", type: "button", "data-autofocus": true, onClick: () => m.close() }, "Close")] });
  } catch (err) { fail(err); }
}

// ------------------------------------------------------------ chat monitoring
function chats(p) {
  p.append(el("div", { class: "notice-box", role: "note" }, "Privacy policy: this view shows metadata only. Conversation titles are hidden because they come from the user's first message. Opening message content requires a stated reason, and every access is written to the audit log."));
  const state = { conv: null };
  const own = inp("search", { placeholder: "Owner email" });
  const convSec = el("div", { class: "sec" }, el("h2", {}, "Conversations"), el("div", { class: "toolbar-row" }, field("Owner", own, "c-q")));
  p.append(convSec);
  const convView = paged(convSec, (o, n) => api.get("/api/admin/conversations?" + q({ q: own.value.trim(), limit: n, offset: o })), ["ID", "Owner", "Messages", "Started", "Last activity", ""],
    (c) => el("tr", { dataset: { id: String(c.id) } }, el("td", {}, `#${c.id}`), el("td", {}, c.user_email), el("td", {}, c.message_count), el("td", {}, fmtDateTime(c.created_at)), el("td", {}, fmtDateTime(c.updated_at)),
      el("td", {}, el("button", { class: "btn btn-ghost btn-sm", type: "button", dataset: { act: "msgs" }, onClick: () => { state.conv = c.id; syncChip(); msgView.reload(); } }, "Messages"))), { empty: "No conversations." });
  let ct; own.addEventListener("input", () => { clearTimeout(ct); ct = setTimeout(convView.reload, 250); });

  const userId = inp("number", { min: "1", placeholder: "User ID" }), role = sel([["", "Any role"], ["user", "User"], ["assistant", "Assistant"]]);
  const from = inp("date"), to = inp("date"), chip = el("span");
  const syncChip = () => chip.replaceChildren(...(state.conv ? [el("button", { class: "chip-clear", type: "button", onClick: () => { state.conv = null; syncChip(); msgView.reload(); } }, `Conversation #${state.conv} ✕`)] : []));
  const msgSec = el("div", { class: "sec" }, el("h2", {}, "Messages (metadata)"), el("div", { class: "toolbar-row" }, field("User ID", userId, "m-user"), field("Role", role, "m-role"), field("From", from, "m-from"), field("To", to, "m-to"), chip));
  p.append(msgSec);
  const msgView = paged(msgSec, (o, n) => api.get("/api/admin/messages?" + q({ conversation_id: state.conv, user_id: userId.value, role: role.value, date_from: from.value, date_to: to.value, limit: n, offset: o })),
    ["ID", "Conversation", "User", "Role", "Length", "Sent", ""], (m) => el("tr", { dataset: { id: String(m.id) } }, el("td", {}, `#${m.id}`), el("td", {}, `#${m.conversation_id}`), el("td", {}, m.user_email), el("td", {}, m.role),
      el("td", {}, `${m.chars} chars`), el("td", {}, fmtDateTime(m.created_at)), el("td", {}, el("button", { class: "btn btn-ghost btn-sm", type: "button", dataset: { act: "reveal" }, onClick: () => reveal(m) }, "Reveal content"))), { empty: "No messages match these filters." });
  [userId, role, from, to].forEach((c) => c.addEventListener("change", msgView.reload));
}

function reveal(m) {
  const reason = el("textarea", { class: "input", id: "reveal-reason", rows: "3", maxlength: "300", placeholder: "e.g. Investigating abuse report #123 about this message" });
  const err = el("span", { class: "field-error", id: "reveal-error" });
  const out = el("div");
  const go = el("button", { class: "btn btn-danger", type: "button", id: "reveal-go" }, "Reveal and log access");
  const mod = openModal({ title: `Open message #${m.id}`, body: el("div", {}, el("p", { class: "muted" }, `This is a private ${m.role} message from ${m.user_email}. State why you need to read it; the access is recorded in the audit log together with your reason.`),
    el("div", { class: "field" }, el("label", { for: "reveal-reason" }, "Reason (10–300 characters)"), reason, err), out),
    actions: [el("button", { class: "btn btn-ghost", type: "button", onClick: () => mod.close() }, "Close"), go] });
  mod.modal.classList.add("wide");
  go.addEventListener("click", async () => {
    err.textContent = "";
    if (reason.value.trim().length < 10) { err.textContent = "Enter a reason of at least 10 characters."; reason.focus(); return; }
    go.disabled = true;
    try {
      const r = await api.post(`/api/admin/messages/${m.id}/reveal`, { reason: reason.value.trim() });
      out.replaceChildren(el("h3", {}, "Content"), el("div", { class: "revealed", id: "revealed" }, r.content), el("p", { class: "hint" }, r.notice));
      go.hidden = true;
    } catch (e) { go.disabled = false; err.textContent = errorMessage(e); }
  });
}

// ---------------------------------------------------------------------- logs
function logs(p) {
  const type = sel([["", "All events"], ...EVENT_TYPES.map((t) => [t, t.replace("_", " ")])]), level = sel([["", "All levels"], ["info", "Info"], ["warning", "Warning"], ["error", "Error"]]), text = inp("search", { placeholder: "Search message" });
  p.append(el("div", { class: "toolbar-row" }, field("Event", type, "l-type"), field("Level", level, "l-level"), field("Message", text, "l-q")));
  const view = paged(p, (o, n) => api.get("/api/admin/logs?" + q({ event_type: type.value, level: level.value, q: text.value.trim(), limit: n, offset: o })), ["When", "Level", "Event", "User", "Message", "IP", ""],
    (l) => el("tr", {}, el("td", {}, fmtDateTime(l.created_at)), el("td", {}, el("span", { class: `lvl-${l.level}` }, l.level)), el("td", {}, l.event_type), el("td", {}, l.user_email || "–"), el("td", {}, l.message), el("td", {}, l.ip_address || "–"),
      el("td", {}, l.details ? el("button", { class: "btn btn-ghost btn-sm", type: "button", onClick: () => { const m = openModal({ title: `Log #${l.id}`, body: el("pre", { class: "json" }, JSON.stringify(l.details, null, 2)), actions: [el("button", { class: "btn btn-primary", type: "button", "data-autofocus": true, onClick: () => m.close() }, "Close")] }); } }, "Details") : "")),
    { empty: "No log entries match." });
  let t; [type, level].forEach((c) => c.addEventListener("change", view.reload)); text.addEventListener("input", () => { clearTimeout(t); t = setTimeout(view.reload, 250); });
}

// ---------------------------------------------------------------- model runs
async function runs(p) {
  let slugs = [];
  try { slugs = (await api.get("/api/models")).models.map((m) => [m.slug, m.name]); } catch { /* filter simply stays empty */ }
  const model = sel([["", "All models"], ...slugs]), status = sel([["", "Any status"], ["success", "Success"], ["error", "Error"]]);
  p.append(el("div", { class: "toolbar-row" }, field("Model", model, "r-model"), field("Status", status, "r-status")));
  const view = paged(p, (o, n) => api.get("/api/admin/model-executions?" + q({ model_type: model.value, status: status.value, limit: n, offset: o })), ["When", "User", "Model", "Rows", "Status", "Time", "Result"],
    (x) => el("tr", {}, el("td", {}, fmtDateTime(x.created_at)), el("td", {}, x.user_email || "–"), el("td", {}, x.model_type), el("td", {}, x.n_rows ?? "–"), el("td", {}, el("span", { class: x.status === "success" ? "lvl-info" : "lvl-error" }, x.status)),
      el("td", {}, x.duration_ms != null ? `${Math.round(x.duration_ms)} ms` : "–"), el("td", {}, x.status === "error" ? x.error : (x.metrics?.test?.r2 ?? x.metrics?.test?.accuracy ?? x.metrics?.silhouette ?? x.metrics?.explained_variance_ratio_kept ?? "–").toString().slice(0, 8))),
    { empty: "No model executions yet." });
  [model, status].forEach((c) => c.addEventListener("change", view.reload));
}

// ------------------------------------------------------------------- content
function content(p) {
  // Team
  const teamBox = el("div", { class: "sec", id: "team-sec" }, el("h2", {}, "Team members"));
  const name = inp("text", { maxlength: "120" }), roleT = inp("text", { maxlength: "120" }), bio = inp("text", { maxlength: "1000" }), terr = el("span", { class: "field-error", id: "team-error" });
  const add = el("button", { class: "btn btn-primary btn-sm", type: "button", id: "team-add" }, "Add member");
  teamBox.append(el("div", { class: "toolbar-row" }, field("Name", name, "t-name"), field("Role", roleT, "t-role"), field("Short bio (optional)", bio, "t-bio"), add), terr,
    el("p", { class: "hint" }, "Images and social links can be added from the ", el("a", { href: "team.html" }, "Team page"), "."));
  const teamList = el("div", { id: "team-list" });
  teamBox.append(teamList);
  const loadTeam = async () => {
    try {
      const list = await api.get("/api/team");
      teamList.replaceChildren(list.length ? el("div", { class: "table-wrap" }, el("table", { class: "data" }, th(["Name", "Role", ""]), el("tbody", {}, list.map((m) => el("tr", { dataset: { id: String(m.id) } }, el("td", {}, m.name), el("td", {}, m.role_title),
        el("td", {}, el("button", { class: "btn btn-ghost btn-sm", type: "button", dataset: { act: "remove-member" }, onClick: async () => { if (!await confirmDialog({ title: "Remove team member?", message: `${m.name} will be removed.`, confirmLabel: "Remove", danger: true })) return; try { await api.del(`/api/admin/team/${m.id}`); toast("Removed"); loadTeam(); } catch (e) { fail(e); } } }, "Remove"))))))) : el("p", { class: "muted" }, "No members yet!"));
    } catch (e) { showError(teamList, e, loadTeam); }
  };
  add.addEventListener("click", async () => {
    terr.textContent = "";
    if (!name.value.trim() || !roleT.value.trim()) { terr.textContent = "Name and role are required."; return; }
    try { await api.post("/api/admin/team", { name: name.value.trim(), role_title: roleT.value.trim(), bio: bio.value.trim() || null }); name.value = roleT.value = bio.value = ""; toast("Member added"); loadTeam(); }
    catch (e) { terr.textContent = errorMessage(e); }
  });
  loadTeam();

  // Reviews
  const revBox = el("div", { class: "sec", id: "reviews-sec" }, el("h2", {}, "Reviews"));
  const rv = paged(revBox, (o, n) => api.get(`/api/admin/reviews?limit=${n}&offset=${o}`), ["Author", "Rating", "Review", "Visibility", ""], (r) => el("tr", { dataset: { id: String(r.id) } },
    el("td", {}, r.display_name, r.is_demo ? el("span", { class: "row-muted" }, "demo content") : null), el("td", {}, `${r.rating} ★`), el("td", {}, r.text.length > 90 ? r.text.slice(0, 90) + "…" : r.text),
    el("td", {}, r.is_visible ? "Visible" : el("span", { class: "lvl-warning" }, "Hidden")),
    el("td", {}, el("div", { class: "actions" },
      el("button", { class: "btn btn-ghost btn-sm", type: "button", dataset: { act: "toggle" }, onClick: async () => { try { await api.put(`/api/admin/reviews/${r.id}`, { is_visible: !r.is_visible }); rv.refresh(); } catch (e) { fail(e); } } }, r.is_visible ? "Hide" : "Show"),
      el("button", { class: "btn btn-ghost btn-sm", type: "button", dataset: { act: "delete" }, onClick: async () => { if (!await confirmDialog({ title: "Delete review?", message: "This permanently deletes the review.", confirmLabel: "Delete", danger: true })) return; try { await api.del(`/api/admin/reviews/${r.id}`); rv.refresh(); } catch (e) { fail(e); } } }, "Delete")))), { empty: "No reviews." });

  // Pricing
  const prBox = el("div", { class: "sec", id: "pricing-sec" }, el("h2", {}, "Pricing configuration"));
  const prList = el("div");
  prBox.append(el("p", { class: "hint" }, "Prices are stored in cents. Untick “placeholder” only when the prices are real. No payments are processed by this software."), prList);
  const loadPricing = async () => {
    try {
      const { plans } = await api.get("/api/admin/pricing");
      prList.replaceChildren(el("div", { class: "table-wrap" }, el("table", { class: "data" }, th(["Plan", "Monthly", "Yearly", "Runs/day", "Flags", ""]), el("tbody", {}, plans.map((pl) => el("tr", { dataset: { plan: pl.slug } },
        el("td", {}, pl.name, el("span", { class: "row-muted" }, pl.slug)), el("td", {}, `$${dollars(pl.monthly_price_cents)}`), el("td", {}, `$${dollars(pl.yearly_price_cents)}`), el("td", {}, pl.limits?.model_runs_per_day ?? "–"),
        el("td", {}, [pl.is_recommended && "recommended", pl.is_placeholder && "placeholder", !pl.is_active && "inactive"].filter(Boolean).join(", ") || "–"),
        el("td", {}, el("button", { class: "btn btn-ghost btn-sm", type: "button", dataset: { act: "edit-plan" }, onClick: () => editPlan(pl, loadPricing) }, "Edit"))))))));
    } catch (e) { showError(prList, e, loadPricing); }
  };
  loadPricing();
  p.append(teamBox, revBox, prBox);
}

function editPlan(pl, done) {
  const f = (id, label, input) => el("div", { class: "field" }, el("label", { for: id }, label), Object.assign(input, { id }), el("span", { class: "field-error", id: `${id}-error` }));
  const name = inp("text", { value: pl.name, maxlength: "60" }), mo = inp("number", { step: "0.01", min: "0", value: dollars(pl.monthly_price_cents) }), yr = inp("number", { step: "0.01", min: "0", value: dollars(pl.yearly_price_cents) });
  const runsIn = inp("number", { step: "1", min: "0", value: pl.limits?.model_runs_per_day ?? "" }), feats = el("textarea", { class: "input", rows: "5" }); feats.value = (pl.features || []).join("\n");
  const chk = (id, label, on) => el("label", { class: "check", style: "margin-right:1rem" }, el("input", { type: "checkbox", id, checked: on || null }), el("span", {}, label));
  const alertBox = el("div", { class: "alert alert-error", role: "alert", hidden: true });
  const form = el("form", { id: "plan-form", novalidate: true }, f("pl-name", "Name", name), el("div", { class: "form-grid", style: "display:grid;grid-template-columns:1fr 1fr;gap:0 1rem" }, f("pl-mo", "Monthly price (USD)", mo), f("pl-yr", "Yearly price (USD)", yr)),
    f("pl-runs", "Model runs per day", runsIn), f("pl-feats", "Features (one per line)", feats),
    el("div", {}, chk("pl-rec", "Recommended", pl.is_recommended), chk("pl-act", "Active", pl.is_active), chk("pl-ph", "Placeholder pricing", pl.is_placeholder)), alertBox);
  const save = el("button", { class: "btn btn-primary", type: "submit", form: "plan-form", id: "plan-save" }, "Save plan");
  const m = openModal({ title: `Edit ${pl.name}`, body: form, actions: [el("button", { class: "btn btn-ghost", type: "button", onClick: () => m.close() }, "Cancel"), save] });
  m.modal.classList.add("wide");
  form.addEventListener("submit", async (e) => {
    e.preventDefault(); alertBox.hidden = true;
    const limits = { ...(pl.limits || {}) };
    if (runsIn.value !== "") limits.model_runs_per_day = Number(runsIn.value); else delete limits.model_runs_per_day;
    const body = { name: name.value.trim(), monthly_price_cents: Math.round(Number(mo.value) * 100), yearly_price_cents: Math.round(Number(yr.value) * 100),
      features: feats.value.split("\n").map((s) => s.trim()).filter(Boolean), limits, is_recommended: $("pl-rec").checked, is_active: $("pl-act").checked, is_placeholder: $("pl-ph").checked };
    try { await api.put(`/api/admin/pricing/${pl.slug}`, body); m.close(); toast("Plan saved"); done(); }
    catch (err) {
      if (err instanceof ApiError && err.fields?.length) err.fields.forEach(({ field: fl, message }) => { const t = document.getElementById(`pl-${{ monthly_price_cents: "mo", yearly_price_cents: "yr", features: "feats", name: "name", limits: "runs" }[fl.split(".")[0]]}-error`); if (t) t.textContent = message; else { alertBox.textContent = message; alertBox.hidden = false; } });
      else { alertBox.textContent = errorMessage(err); alertBox.hidden = false; }
    }
  });
}

// -------------------------------------------------------------------- system
async function system(p) {
  showLoading(p, 1);
  try {
    const s = await api.get("/api/admin/system");
    const up = s.uptime_seconds, uptime = `${Math.floor(up / 3600)}h ${Math.floor((up % 3600) / 60)}m ${up % 60}s`;
    const kv = (pairs) => el("dl", { class: "facts" }, pairs.flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, String(v))]));
    p.replaceChildren(
      el("div", { class: "pills" }, el("span", { class: "pill-ok" }, `Backend ${s.status}`), el("span", { class: s.database.ok ? "pill-ok" : "pill-warn" }, "Database " + (s.database.ok ? "reachable" : "unreachable"))),
      el("div", { class: "detail-grid", style: "display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:1.5rem" },
        el("div", {}, el("h2", { style: "font-size:1.2rem" }, "Server"), kv([["Environment", s.environment], ["Server time", fmtDateTime(s.server_time)], ["Uptime", uptime], ["LLM provider", `${s.llm_provider.name} (${s.llm_provider.configured ? "configured" : "not configured"})`],
          ["Payments", s.payment_provider.configured ? "configured" : "not configured"], ...Object.entries(s.versions).map(([k, v]) => [k, v])])),
        el("div", {}, el("h2", { style: "font-size:1.2rem" }, "Database"), kv([["Engine", s.database.engine], ["File size", s.database.size_bytes != null ? `${(s.database.size_bytes / 1024).toFixed(1)} KiB` : "n/a"]]),
          el("div", { class: "table-wrap", id: "table-counts" }, el("table", { class: "data" }, th(["Table", "Rows"]), el("tbody", {}, Object.entries(s.database.tables).map(([k, v]) => el("tr", {}, el("td", {}, k), el("td", {}, v)))))))),
      el("p", {}, el("button", { class: "btn btn-ghost btn-sm", type: "button", onClick: () => system(p) }, "Refresh")));
  } catch (err) { showError(p, err, () => system(p)); }
}

// ------------------------------------------------------------------- routing
const RENDER = { overview, users, chats, logs, runs, content, system };
function show(id) {
  const key = RENDER[id] ? id : "overview";
  document.querySelectorAll("#tabs [role=tab]").forEach((t) => { t.setAttribute("aria-selected", String(t.dataset.tab === key)); t.tabIndex = t.dataset.tab === key ? 0 : -1; });
  const panel = clear($("panel"));
  panel.setAttribute("aria-labelledby", `tab-${key}`);
  RENDER[key](panel);
  history.replaceState?.(null, "", "#" + key);
}
$("tabs").replaceChildren(...TABS.map(([id, label]) => el("button", { type: "button", role: "tab", id: `tab-${id}`, dataset: { tab: id }, "aria-selected": "false", "aria-controls": "panel", onClick: () => show(id) }, label)));
$("tabs").addEventListener("keydown", (e) => {
  if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
  const ids = TABS.map((t) => t[0]), cur = ids.indexOf(document.querySelector("#tabs [aria-selected=true]")?.dataset.tab), next = ids[(cur + (e.key === "ArrowRight" ? 1 : ids.length - 1)) % ids.length];
  show(next); $(`tab-${next}`).focus();
});
window.addEventListener("hashchange", () => show(location.hash.slice(1)));
show(location.hash.slice(1));
