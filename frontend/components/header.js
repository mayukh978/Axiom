import { el, icon, avatar } from "../assets/js/dom.js";
import { APP_NAME } from "../assets/js/config.js";

const NAV = [
  ["index.html", "Home"], ["models.html", "Mathematical Models"], ["pricing.html", "Pricing"],
  ["reviews.html", "Reviews"], ["team.html", "Our Team"],
];

const current = () => location.pathname.split("/").pop() || "index.html";

function logo() {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 40 40");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = '<defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1d4ed8"/><stop offset=".6" stop-color="#3b82f6"/><stop offset="1" stop-color="#22d3ee"/></linearGradient></defs>' +
    '<rect width="40" height="40" rx="11" fill="url(#lg)"/><path d="M26 11H14l6 9-6 9h12" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>';
  return svg; // static, trusted markup only
}

/** Builds the site header into `root`; returns { setUser(user|null) }. */
export function mountHeader(root, { onLogout }) {
  const nav = el("nav", { class: "primary-nav", id: "primary-nav", "aria-label": "Primary" },
    NAV.map(([href, label]) => el("a", { href, "aria-current": current() === href ? "page" : null }, label)));
  const slot = el("div", { class: "auth-slot" });
  const toggle = el("button", { class: "nav-toggle", type: "button", "aria-label": "Toggle navigation", "aria-expanded": "false",
    "aria-controls": "primary-nav" }, icon("menu"));
  toggle.addEventListener("click", () => {
    const open = nav.dataset.open !== "true";
    nav.dataset.open = String(open);
    toggle.setAttribute("aria-expanded", String(open));
  });
  nav.addEventListener("click", (e) => { if (e.target.closest("a")) { nav.dataset.open = "false"; toggle.setAttribute("aria-expanded", "false"); } });

  root.replaceChildren(el("div", { class: "nav-wrap container" },
    el("a", { class: "brand", href: "index.html", "aria-label": `${APP_NAME} home` }, logo(), el("span", {}, APP_NAME)),
    nav,
    el("div", { class: "nav-actions" },
      el("a", { class: "btn btn-ghost btn-sm", href: "chat.html" }, icon("chat"), "OpenChat"), slot),
    toggle));

  const closeMenus = (e) => document.querySelectorAll(".user-menu").forEach((m) => {
    if (e.type === "keydown" ? e.key === "Escape" : !m.contains(e.target)) setMenu(m, false);
  });
  document.addEventListener("click", closeMenus);
  document.addEventListener("keydown", closeMenus);

  function setMenu(wrap, open) {
    wrap.querySelector(".menu").hidden = !open;
    wrap.querySelector(".user-btn").setAttribute("aria-expanded", String(open));
  }

  function setUser(user) {
    if (!user) {
      const next = current() === "index.html" ? "" : "?next=" + encodeURIComponent(current() + location.hash);
      slot.replaceChildren(el("a", { class: "btn btn-primary btn-sm", href: "login.html" + next }, "Login"));
      return;
    }
    const btn = el("button", { class: "user-btn", type: "button", "aria-haspopup": "menu", "aria-expanded": "false" },
      avatar(user.display_name, user.avatar_url), el("span", { class: "user-name" }, user.display_name), icon("chevron", { size: 16 }));
    const menu = el("div", { class: "menu", role: "menu", hidden: true },
      el("div", { class: "menu-head" },
        el("strong", {}, user.display_name), el("span", { class: "muted" }, user.email), el("span", { class: "badge" }, user.role)),
      el("a", { role: "menuitem", href: "models.html#history" }, "Model history"),
      user.role === "admin" && el("a", { role: "menuitem", href: "admin.html" }, "Admin dashboard"),
      el("button", { role: "menuitem", type: "button", onClick: onLogout }, "Log out"));
    const wrap = el("div", { class: "user-menu" }, btn, menu);
    btn.addEventListener("click", () => setMenu(wrap, menu.hidden));
    slot.replaceChildren(wrap);
  }

  setUser(null);
  return { setUser };
}
