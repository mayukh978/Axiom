/** UI-only preferences in localStorage (never sensitive data). Every access is guarded: storage can be blocked. */
const KEY = "axiom.prefs.v1";
const DEFAULTS = { enterToSend: true, animations: true };

export function getPrefs() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { return { ...DEFAULTS }; }
}
export function setPref(name, value) {
  const next = { ...getPrefs(), [name]: value };
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage unavailable: preference lasts this session only */ }
  return next;
}
