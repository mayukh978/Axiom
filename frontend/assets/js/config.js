/** Frontend configuration. The API is same-origin by default (FastAPI serves this folder). */
export const APP_NAME = "Axiom";
export const API_BASE = document.querySelector('meta[name="api-base"]')?.content ?? "";
