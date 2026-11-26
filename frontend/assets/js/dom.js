/** Tiny DOM helpers. Text is always inserted as text nodes (never innerHTML) to prevent XSS. */
const SVG_NS = "http://www.w3.org/2000/svg";

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "dataset") Object.assign(node.dataset, v);
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
    else node.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

export const clear = (node) => { node.replaceChildren(); return node; };

const ICONS = {
  sigma: "M18 7V4H6l6 8-6 8h12v-3",
  chart: "M3 3v18h18 M8 17V9 M13 17V5 M18 17v-6",
  trend: "M3 17l6-6 4 4 8-8 M15 7h6v6",
  cpu: "M9 3v2 M15 3v2 M9 19v2 M15 19v2 M3 9h2 M3 15h2 M19 9h2 M19 15h2 M8 6h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z",
  terminal: "M4 17l6-6-6-6 M12 19h8",
  activity: "M22 12h-4l-3 9L9 3l-3 9H2",
  menu: "M4 6h16 M4 12h16 M4 18h16",
  close: "M6 6l12 12 M18 6L6 18",
  arrow: "M5 12h14 M13 6l6 6-6 6",
  check: "M5 13l4 4L19 7",
  star: "M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z",
  upload: "M12 16V4 M7 9l5-5 5 5 M4 20h16",
  sliders: "M4 6h10 M18 6h2 M4 12h4 M12 12h8 M4 18h12 M14 4v4 M8 10v4 M16 16v4",
  server: "M4 5h16v6H4z M4 13h16v6H4z M8 8h.01 M8 16h.01",
  chat: "M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z",
  chevron: "M6 9l6 6 6-6",
  logout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4 M16 17l5-5-5-5 M21 12H9",
  refresh: "M21 12a9 9 0 1 1-3-6.7 M21 4v5h-5",
  trash: "M3 6h18 M8 6V4h8v2 M6 6l1 14h10l1-14 M10 11v6 M14 11v6",
  copy: "M9 9h11v11H9z M5 15H4V4h11v1",
  plus: "M12 5v14 M5 12h14",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  "eye-off": "M3 3l18 18 M10.6 6.1A9.8 9.8 0 0 1 12 6c6 0 10 6 10 6a17 17 0 0 1-3.2 3.9 M6.6 6.7C3.9 8.5 2 12 2 12s4 7 10 7a9.7 9.7 0 0 0 4.4-1 M9.9 9.9a3 3 0 0 0 4.2 4.2",
  send: "M22 2L11 13 M22 2l-7 20-4-9-9-4 20-7z",
  home: "M3 11l9-8 9 8 M5 10v10h14V10",
  edit: "M12 20h9 M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M3 12h18 M12 3a14 14 0 0 1 0 18 M12 3a14 14 0 0 0 0 18",
  github: "M9 19c-4.3 1.4-4.3-2.5-6-3 M15 22v-3.9a3.4 3.4 0 0 0-.9-2.6c3-.3 6.1-1.5 6.1-6.6a5.1 5.1 0 0 0-1.4-3.5 4.7 4.7 0 0 0-.1-3.5s-1.1-.3-3.6 1.4a12.3 12.3 0 0 0-6.4 0C6.1 2.7 5 3 5 3a4.7 4.7 0 0 0-.1 3.5A5.1 5.1 0 0 0 3.5 10c0 5.1 3.1 6.3 6.1 6.6a3.4 3.4 0 0 0-.9 2.6V22",
  linkedin: "M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6z M2 9h4v12H2z M4 2a2 2 0 1 1 0 4 2 2 0 0 1 0-4z",
  twitter: "M4 4l16 16 M20 4L4 20",
  minus: "M5 12h14",
};

export function icon(name, { size } = {}) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  if (size) { svg.setAttribute("width", size); svg.setAttribute("height", size); }
  for (const d of (ICONS[name] || "").split(" M")) {
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", d.startsWith("M") ? d : "M" + d);
    svg.append(p);
  }
  return svg;
}

/** Replace <span data-icon="name"> placeholders with SVG icons. */
export function hydrateIcons(root = document) {
  root.querySelectorAll("[data-icon]").forEach((n) => n.replaceChildren(icon(n.dataset.icon)));
}

export function stars(rating) {
  const wrap = el("span", { class: "stars", role: "img", "aria-label": `${rating} out of 5 stars` });
  for (let i = 1; i <= 5; i++) { const s = icon("star"); if (i <= rating) s.classList.add("on"); wrap.append(s); }
  return wrap;
}

export const avatar = (name, url) =>
  el("span", { class: "avatar", "aria-hidden": "true" },
    url ? el("img", { src: url, alt: "", loading: "lazy" }) : (name || "?").trim().charAt(0).toUpperCase());
