import { API_BASE } from "./config.js";

export class ApiError extends Error {
  /** @param {number} status 0 = network failure */
  constructor(status, message, fields = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.fields = fields; // [{field, message}] from 422 responses
  }
}

async function request(method, path, body, { signal } = {}) {
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let res;
  try {
    res = await fetch(API_BASE + path, {
      method, credentials: "include", headers, signal,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    if (e?.name === "AbortError") throw e;
    throw new ApiError(0, "Cannot reach the server. Check your connection and try again.");
  }
  if (res.status === 204) return null;
  let data = null;
  if ((res.headers.get("content-type") || "").includes("json")) {
    try { data = await res.json(); } catch { /* ignore malformed body */ }
  }
  if (!res.ok) {
    const e = data?.error;
    throw new ApiError(res.status, e?.message || `Request failed (${res.status})`, e?.fields || null);
  }
  return data;
}

export const api = {
  get: (path, opts) => request("GET", path, undefined, opts),
  post: (path, body = {}, opts) => request("POST", path, body, opts),
  put: (path, body = {}, opts) => request("PUT", path, body, opts),
  del: (path, opts) => request("DELETE", path, undefined, opts),
};

/** User-facing message for any thrown value. */
export const errorMessage = (e) => (e instanceof ApiError ? e.message : "Something went wrong. Please try again.");
