import { api, ApiError } from "./api.js";

let userPromise = null;
const listeners = new Set();

/** Current user or null (cached). Rejects only on network/server failure. */
export function getUser(force = false) {
  if (force || !userPromise) {
    userPromise = api.get("/api/auth/me").catch((err) => {
      if (err instanceof ApiError && err.status === 401) return null;
      userPromise = null; // allow a retry after transient failures
      throw err;
    });
  }
  return userPromise;
}

function setUser(user) {
  userPromise = Promise.resolve(user);
  listeners.forEach((fn) => fn(user));
  return user;
}

export const onAuthChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const login = async (email, password) => setUser(await api.post("/api/auth/login", { email, password }));
export const register = async (email, password, display_name) =>
  setUser(await api.post("/api/auth/register", { email, password, display_name }));
export async function logout() { await api.post("/api/auth/logout"); setUser(null); }

/** Only allow redirects to our own pages ("models.html#history"), never arbitrary URLs. */
export function safeNext(raw, fallback = "index.html") {
  return typeof raw === "string" && /^[a-z0-9_-]+\.html(#[a-z0-9-]+)?$/i.test(raw) ? raw : fallback;
}

const here = () => (location.pathname.split("/").pop() || "index.html") + location.hash;

/** Guard for protected pages. Returns the user, or redirects and returns null. */
export async function requireAuth({ admin = false } = {}) {
  let user = null;
  try { user = await getUser(); } catch { location.replace("error.html?code=0"); return null; }
  if (!user) { location.replace("login.html?next=" + encodeURIComponent(here())); return null; }
  if (admin && user.role !== "admin") { location.replace("error.html?code=403"); return null; }
  return user;
}
