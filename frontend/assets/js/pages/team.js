import { initLayout } from "../layout.js";
import { api, ApiError, errorMessage } from "../api.js";
import { el, icon, clear } from "../dom.js";
import { loadInto } from "../states.js";
import { openModal, confirmDialog } from "../modal.js";
import { toast } from "../toast.js";

const $ = (id) => document.getElementById(id);
const user = await initLayout();
const isAdmin = user?.role === "admin";
const SOCIAL = { github: ["GitHub", "github"], linkedin: ["LinkedIn", "linkedin"], twitter: ["X / Twitter", "twitter"], website: ["Website", "globe"] };
const httpUrl = (u) => typeof u === "string" && /^https?:\/\//i.test(u);

function photo(m) {
  const initial = (m.name || "?").trim().charAt(0).toUpperCase();
  const box = el("div", { class: "photo", "aria-hidden": "true" }, initial);
  if (m.image_url) {
    const img = el("img", { src: m.image_url, alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
    img.addEventListener("error", () => img.remove());   // falls back to the initial
    box.replaceChildren(img);
  }
  return box;
}

function memberCard(m) {
  const links = Object.entries(m.social_links || {}).filter(([k, u]) => SOCIAL[k] && httpUrl(u));
  return el("article", { class: "card member", dataset: { id: String(m.id) } },
    isAdmin && el("div", { class: "admin-tools" },
      el("button", { class: "icon-btn", type: "button", "aria-label": `Edit ${m.name}`, onClick: () => openForm(m) }, icon("edit")),
      el("button", { class: "icon-btn", type: "button", "aria-label": `Remove ${m.name}`, onClick: () => remove(m) }, icon("trash"))),
    photo(m), el("h3", {}, m.name), el("span", { class: "role" }, m.role_title),
    m.bio && el("p", { class: "bio" }, m.bio),
    links.length ? el("div", { class: "socials" }, links.map(([k, u]) =>
      el("a", { class: "icon-btn", href: u, target: "_blank", rel: "noopener noreferrer", "aria-label": `${m.name} on ${SOCIAL[k][0]}` }, icon(SOCIAL[k][1])))) : null);
}

function render(members, box) {
  if (!members.length) {
    box.append(el("div", { class: "state empty-team", id: "empty-team" }, el("strong", {}, "No members yet!"),
      isAdmin ? el("p", { class: "muted" }, "Use “Add member” to create the first profile.") : null));
    return;
  }
  members.forEach((m) => box.append(memberCard(m)));
}

const refresh = () => loadInto($("team-grid"), () => api.get("/api/team"), render, 3);

async function remove(m) {
  if (!await confirmDialog({ title: "Remove team member?", message: `${m.name} will be removed from the team page.`, confirmLabel: "Remove", danger: true })) return;
  try { await api.del(`/api/team/${m.id}`); toast("Team member removed"); refresh(); }
  catch (err) { toast(errorMessage(err), { kind: "error" }); }
}

function openForm(member = null) {
  const f = (id, label, attrs = {}, tag = "input") => el("div", { class: "field" }, el("label", { for: id }, label),
    el(tag, { class: "input", id, name: id, ...attrs }), el("span", { class: "field-error", id: `${id}-error` }));
  const alertBox = el("div", { class: "alert alert-error", role: "alert", hidden: true });
  const form = el("form", { id: "member-form", novalidate: true },
    f("name", "Name", { type: "text", maxlength: "120", required: true }),
    f("role_title", "Role", { type: "text", maxlength: "120", required: true }),
    f("bio", "Short biography", { rows: "3", maxlength: "1000" }, "textarea"),
    f("image_url", "Profile image URL (https:// or /assets/…)", { type: "text", inputmode: "url", maxlength: "500" }),
    ...Object.entries(SOCIAL).map(([k, [label]]) => f(`social_${k}`, `${label} URL`, { type: "text", inputmode: "url", maxlength: "500" })),
    alertBox);
  const q = (id) => form.querySelector(`#${id}`);
  if (member) {
    q("name").value = member.name; q("role_title").value = member.role_title; q("bio").value = member.bio || ""; q("image_url").value = member.image_url || "";
    Object.keys(SOCIAL).forEach((k) => { q(`social_${k}`).value = member.social_links?.[k] || ""; });
  }
  const submit = el("button", { class: "btn btn-primary", type: "submit", form: "member-form", id: "member-save" }, member ? "Save changes" : "Add member");
  const m = openModal({ title: member ? "Edit team member" : "Add team member", body: form,
    actions: [el("button", { class: "btn btn-ghost", type: "button", onClick: () => m.close() }, "Cancel"), submit] });
  m.modal.classList.add("wide");

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    form.querySelectorAll(".field-error").forEach((n) => { n.textContent = ""; }); alertBox.hidden = true;
    const v = (id) => q(id).value.trim();
    const errs = {};
    if (!v("name")) errs.name = "Enter a name.";
    if (!v("role_title")) errs.role_title = "Enter a role.";
    if (v("image_url") && !/^(https?:\/\/|\/assets\/)/i.test(v("image_url"))) errs.image_url = "Use an http(s) URL or a /assets/ path.";
    Object.keys(SOCIAL).forEach((k) => { if (v(`social_${k}`) && !httpUrl(v(`social_${k}`))) errs[`social_${k}`] = "Use an http(s) URL."; });
    if (Object.keys(errs).length) { Object.entries(errs).forEach(([id, msg]) => { q(`${id}-error`).textContent = msg; }); q(Object.keys(errs)[0]).focus(); return; }

    const social_links = Object.fromEntries(Object.keys(SOCIAL).filter((k) => v(`social_${k}`)).map((k) => [k, v(`social_${k}`)]));
    const body = { name: v("name"), role_title: v("role_title"), bio: v("bio") || null, image_url: v("image_url") || null, social_links: Object.keys(social_links).length ? social_links : null };
    submit.disabled = true; submit.replaceChildren(el("span", { class: "spinner" }), " Saving…");
    try {
      await (member ? api.put(`/api/team/${member.id}`, body) : api.post("/api/team", body));
      m.close(); toast(member ? "Changes saved" : "Team member added"); refresh();
    } catch (err) {
      submit.disabled = false; submit.replaceChildren(member ? "Save changes" : "Add member");
      if (err instanceof ApiError && err.status === 422 && err.fields?.length) {
        err.fields.forEach(({ field, message }) => {
          const id = field.startsWith("social_links") ? "social_github" : field;
          const t = q(`${id}-error`); if (t) t.textContent = message; else { alertBox.textContent = message; alertBox.hidden = false; }
        });
      } else { alertBox.textContent = errorMessage(err); alertBox.hidden = false; }
    }
  });
}

if (isAdmin) {
  const btn = el("button", { class: "btn btn-primary", type: "button", id: "add-member", onClick: () => openForm() }, icon("plus"), "Add member");
  $("team-tools").replaceChildren(btn);
}
await refresh();
