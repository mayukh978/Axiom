import { mountHeader } from "../../components/header.js";
import { mountFooter } from "../../components/footer.js";
import { getUser, logout, onAuthChange, requireAuth } from "./auth.js";
import { hydrateIcons } from "./dom.js";

/** Shared page bootstrap: header, footer, auth state, scroll-reveal. Returns the user (or null). */
export async function initLayout({ requireLogin = false, requireAdmin = false } = {}) {
  const header = document.getElementById("site-header");
  const footer = document.getElementById("site-footer");
  const protectedPage = requireLogin || requireAdmin;

  const bar = header && mountHeader(header, {
    onLogout: async () => { try { await logout(); } catch { /* cookie may already be gone */ } if (protectedPage) location.href = "index.html"; },
  });
  if (footer) mountFooter(footer);
  hydrateIcons();
  onAuthChange((u) => bar?.setUser(u));

  if (protectedPage) {
    const user = await requireAuth({ admin: requireAdmin });
    bar?.setUser(user);
    return user;
  }
  let user = null;
  try { user = await getUser(); } catch { /* backend down: stay in logged-out UI */ }
  bar?.setUser(user);
  return user;
}

export function initReveal(root = document) {
  const items = root.querySelectorAll(".reveal");
  if (!("IntersectionObserver" in window)) { items.forEach((i) => i.classList.add("is-visible")); return; }
  const io = new IntersectionObserver((entries) => entries.forEach((e) => {
    if (e.isIntersecting) { e.target.classList.add("is-visible"); io.unobserve(e.target); }
  }), { threshold: 0.12 });
  items.forEach((i) => io.observe(i));
}
