// jsdom harness: runs the REAL page scripts against a REAL backend, with a real cookie jar.
// One page lifetime per process; share a session between processes via the JAR env file.
import { JSDOM, VirtualConsole } from "jsdom";
import fs from "node:fs";

export const BASE = process.env.BASE_URL || "http://127.0.0.1:8000";
const JAR = process.env.JAR;
const rawFetch = globalThis.fetch;
export const jar = new Map(JAR && fs.existsSync(JAR) ? JSON.parse(fs.readFileSync(JAR, "utf8")) : []);
export const calls = [];
export const navs = [];
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

process.on("unhandledRejection", (e) => { console.error("UNHANDLED REJECTION:", e); process.exit(1); });

export async function until(fn, ms = 4000, label = "condition") {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { if (fn()) return; } catch { /* keep polling */ } await sleep(25); }
  throw new Error(`Timed out waiting for ${label}`);
}

export async function jarFetch(url, opts = {}) {
  const full = String(url).startsWith("/") ? BASE + url : url;
  calls.push(`${(opts.method || "GET")} ${String(url).replace(BASE, "")}`);
  const headers = new Headers(opts.headers || {});
  if (jar.size) headers.set("cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
  const res = await rawFetch(full, { ...opts, headers, redirect: "manual" });
  for (const sc of res.headers.getSetCookie?.() || []) {
    const [pair] = sc.split(";"), i = pair.indexOf("="), k = pair.slice(0, i).trim(), v = pair.slice(i + 1);
    if (/max-age=0/i.test(sc) || v === "" || v === '""') jar.delete(k); else jar.set(k, v);
  }
  return res;
}

export async function visit(page, { search = "", hash = "", vendor = [] } = {}) {
  const html = await (await rawFetch(`${BASE}/${page}`)).text();
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => { if (!/Not implemented/.test(e.message)) console.error("jsdomError:", e.message); });
  vc.on("error", (...a) => console.error("page console.error:", ...a));
  const dom = new JSDOM(html, { url: `http://localhost/${page}${search}${hash}`, runScripts: "outside-only", pretendToBeVisual: true, virtualConsole: vc });
  const { window } = dom;
  for (const v of vendor) window.eval(fs.readFileSync(new URL(`../assets/vendor/${v}`, import.meta.url), "utf8"));
  const u = new URL(window.location.href);
  const fakeLocation = {
    get pathname() { return u.pathname; }, get search() { return u.search; }, get hash() { return u.hash; }, get href() { return u.href; },
    set href(v) { navs.push(String(v)); }, assign(v) { navs.push(String(v)); }, replace(v) { navs.push(String(v)); }, reload() { navs.push("reload"); },
  };
  Object.assign(globalThis, { window, document: window.document, location: fakeLocation, Node: window.Node, HTMLElement: window.HTMLElement,
    localStorage: window.localStorage, getComputedStyle: window.getComputedStyle.bind(window), FileReader: window.FileReader, File: window.File, matchMedia: () => ({ matches: false }), requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    history: { length: 2, back() { navs.push("back"); } }, fetch: jarFetch });
  window.matchMedia = globalThis.matchMedia;
  return { window, document: window.document, $: (s) => window.document.querySelector(s), $$: (s) => [...window.document.querySelectorAll(s)] };
}

export const finish = () => { if (JAR) fs.writeFileSync(JAR, JSON.stringify([...jar])); process.exit(0); };
export const fire = (window, node, type, init = {}) => node.dispatchEvent(new window.Event(type, { bubbles: true, cancelable: true, ...init }));
export const key = (window, node, k, init = {}) => node.dispatchEvent(new window.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init }));

export const SKIP = (why) => { console.log("SKIP:", why); process.exit(3); };
export async function loginAs(email, password) {
  const r = await jarFetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
  if (r.status !== 200) throw new Error(`login as ${email} failed: ${r.status}`);
}
export async function registerFresh(prefix, name = "Test User") {
  const email = `${prefix}${Date.now()}${Math.floor(Math.random() * 1e4)}@mathmail.org`;
  const r = await jarFetch("/api/auth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: "correct-horse-1", display_name: name }) });
  if (r.status !== 201) throw new Error("register failed " + r.status);
  return email;
}
