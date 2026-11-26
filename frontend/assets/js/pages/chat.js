import { initLayout } from "../layout.js";
import { api, ApiError, errorMessage } from "../api.js";
import { logout } from "../auth.js";
import { el, icon, clear, avatar } from "../dom.js";
import { renderMarkdownInto } from "../markdown.js";
import { parseDate, fmtDateTime } from "../format.js";
import { toast } from "../toast.js";
import { openModal, confirmDialog } from "../modal.js";
import { getPrefs, setPref } from "../prefs.js";

const $ = (id) => document.getElementById(id);
const MAX_LEN = 8000;
const SUGGESTIONS = ["Explain the assumptions of linear regression", "When should I use PCA instead of K-Means?", "Compare random forest and support vector regression"];
const state = { user: null, convId: null, sending: false, query: "" };

// ---------------------------------------------------------------- helpers
const sameDay = (a, b) => a.toDateString() === b.toDateString();
function stamp(iso) {
  const d = parseDate(iso);
  return sameDay(d, new Date()) ? new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(d) : fmtDateTime(iso);
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast("Copied to clipboard"); return; } catch { /* fall back */ }
  const ta = el("textarea", { style: "position:fixed;opacity:0", "aria-hidden": "true" }); ta.value = text;
  document.body.append(ta); ta.select();
  let ok = false; try { ok = document.execCommand("copy"); } catch { /* ignore */ }
  ta.remove();
  toast(ok ? "Copied to clipboard" : "Couldn't copy. Select the text and copy manually.", { kind: ok ? "ok" : "error" });
}
const unauthorised = (err) => err instanceof ApiError && err.status === 401 && (location.replace("login.html?next=chat.html"), true);

// ---------------------------------------------------------------- messages
const messagesEl = $("messages");
const scrollDown = () => { messagesEl.scrollTop = messagesEl.scrollHeight; };

function messageEl(m) {
  const isUser = m.role === "user";
  const body = el("div", { class: "msg-body" });
  if (isUser) body.textContent = m.content;
  else renderMarkdownInto(body, m.content, { onCopy: copyText });
  const meta = el("div", { class: "msg-meta" },
    el("time", { datetime: m.created_at, title: fmtDateTime(m.created_at) }, stamp(m.created_at)),
    !isUser && el("button", { class: "copy-btn", type: "button", "aria-label": "Copy response", onClick: () => copyText(m.content) }, icon("copy"), "Copy"));
  return el("article", { class: `msg msg-${m.role}`, dataset: { id: String(m.id) } },
    isUser ? avatar(state.user.display_name, state.user.avatar_url) : el("span", { class: "avatar", "aria-hidden": "true" }, "Σ"),
    el("div", { class: "msg-main" }, body, meta));
}

function showWelcome() {
  clear(messagesEl).append(el("div", { class: "welcome", id: "welcome" },
    el("h2", {}, "How can I help you model today?"),
    el("p", {}, "Ask about mathematical models, assumptions and results, or open the Models page to run one on your data."),
    el("div", { class: "chips" }, SUGGESTIONS.map((s) => el("button", { class: "chip", type: "button", onClick: () => { $("input").value = s; autosize(); $("input").focus(); } }, s)))));
}

function renderMessages(list) {
  if (!list.length) return showWelcome();
  clear(messagesEl).append(...list.map(messageEl));
  scrollDown();
}

function typingEl() {
  return el("article", { class: "msg msg-assistant", id: "typing", "aria-label": "Assistant is thinking" },
    el("span", { class: "avatar", "aria-hidden": "true" }, "Σ"),
    el("div", { class: "msg-main" }, el("div", { class: "msg-body" }, el("span", { class: "typing" }, el("i"), el("i"), el("i")))));
}

// ---------------------------------------------------------------- conversations
const listEl = $("conv-list");

async function loadConversations() {
  try {
    const q = state.query ? `?q=${encodeURIComponent(state.query)}` : "";
    renderConversations(await api.get("/api/chat/conversations" + q));
  } catch (err) {
    if (unauthorised(err)) return;
    clear(listEl).append(el("p", { class: "list-note", role: "alert" }, errorMessage(err),
      el("br"), el("button", { class: "btn btn-ghost btn-sm", type: "button", style: "margin-top:.6rem", onClick: loadConversations }, "Retry")));
  }
}

function renderConversations(items) {
  clear(listEl);
  if (!items.length) {
    listEl.append(el("p", { class: "list-note" }, state.query ? "No conversations match your search." : "No conversations yet. Start a new chat!"));
    return;
  }
  items.forEach((c) => listEl.append(el("div", { class: "conv-row", dataset: { active: String(c.id === state.convId), id: String(c.id) } },
    el("button", { class: "conv", type: "button", "aria-current": c.id === state.convId ? "true" : null, onClick: () => openConversation(c.id) },
      el("span", { class: "conv-title" }, c.title), el("span", { class: "conv-date" }, stamp(c.updated_at))),
    el("button", { class: "icon-btn conv-del", type: "button", "aria-label": `Delete conversation: ${c.title}`, onClick: () => removeConversation(c.id, c.title) }, icon("trash")))));
}

async function openConversation(id) {
  if (state.sending) return;
  try {
    const c = await api.get(`/api/chat/conversations/${id}`);
    state.convId = c.id;
    $("chat-title").textContent = c.title;
    renderMessages(c.messages);
    closeSidebar();
    loadConversations();
  } catch (err) {
    if (unauthorised(err)) return;
    toast(errorMessage(err), { kind: "error" });
    if (err instanceof ApiError && err.status === 404) { newChat(); loadConversations(); }
  }
}

function newChat() {
  if (state.sending) return;
  state.convId = null;
  $("chat-title").textContent = "New chat";
  showWelcome();
  $("input").value = ""; autosize();
  closeSidebar();
  $("input").focus();
  listEl.querySelectorAll(".conv-row").forEach((r) => { r.dataset.active = "false"; r.querySelector(".conv").removeAttribute("aria-current"); });
}

async function removeConversation(id, title) {
  const ok = await confirmDialog({ title: "Delete conversation?", message: `“${title}” and all its messages will be permanently deleted.`, confirmLabel: "Delete", danger: true });
  if (!ok) return;
  try {
    await api.del(`/api/chat/conversations/${id}`);
    if (id === state.convId) newChat();
    toast("Conversation deleted");
    loadConversations();
  } catch (err) { if (!unauthorised(err)) toast(errorMessage(err), { kind: "error" }); }
}

// ---------------------------------------------------------------- sending
const input = $("input"), sendBtn = $("send");

function autosize() {
  input.style.height = "auto";
  input.style.height = Math.min(input.scrollHeight, 200) + "px";
  const n = input.value.length;
  $("count").textContent = n > MAX_LEN * 0.85 ? `${n}/${MAX_LEN}` : "";
  sendBtn.disabled = state.sending || !input.value.trim();
}

function setSending(on) {
  state.sending = on;
  sendBtn.disabled = on || !input.value.trim();
  sendBtn.setAttribute("aria-busy", String(on));
  messagesEl.setAttribute("aria-busy", String(on));
}

async function send(text) {
  if (!text || state.sending) return;
  $("welcome")?.remove();
  const optimistic = { id: "pending", role: "user", content: text, created_at: new Date().toISOString() };
  const userNode = messageEl(optimistic);
  const typing = typingEl();
  messagesEl.append(userNode, typing);
  scrollDown();
  setSending(true);
  try {
    const r = await api.post("/api/chat", { conversation_id: state.convId, message: text });
    state.convId = r.conversation.id;
    $("chat-title").textContent = r.conversation.title;
    typing.remove();
    userNode.replaceWith(messageEl(r.user_message));
    messagesEl.append(messageEl(r.assistant_message));
    $("llm-banner").hidden = r.llm_configured;
    scrollDown();
    loadConversations();
  } catch (err) {
    typing.remove();
    if (unauthorised(err)) return;
    const retry = el("button", { class: "btn btn-ghost btn-sm", type: "button", style: "margin-top:.6rem" }, icon("refresh"), "Retry");
    const errNode = el("article", { class: "msg msg-assistant msg-error", role: "alert" },
      el("span", { class: "avatar", "aria-hidden": "true" }, "!"),
      el("div", { class: "msg-main" }, el("div", { class: "msg-body" }, el("p", {}, errorMessage(err)), retry)));
    retry.addEventListener("click", () => { userNode.remove(); errNode.remove(); send(text); });
    messagesEl.append(errNode);
    scrollDown();
  } finally {
    setSending(false);
    input.focus();
  }
}

$("composer").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text || text.length > MAX_LEN) return;
  input.value = ""; autosize();
  send(text);
});
input.addEventListener("input", autosize);
input.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing || e.shiftKey) return;
  const modified = e.ctrlKey || e.metaKey;
  // enterToSend: plain Enter sends. Otherwise only Ctrl/Cmd+Enter sends and plain Enter inserts a newline.
  if (getPrefs().enterToSend || modified) { e.preventDefault(); $("composer").requestSubmit(); }
});

// ---------------------------------------------------------------- chrome: sidebar, settings, banner
const app = $("chat-app");
const closeSidebar = () => app.classList.remove("sb-open");

function applyPrefs() {
  const p = getPrefs();
  document.body.classList.toggle("no-anim", !p.animations);
  $("hint").textContent = p.enterToSend ? "Enter to send · Shift+Enter for a new line" : "Ctrl/⌘+Enter to send · Enter for a new line";
}

function openSettings() {
  const p = getPrefs();
  const row = (id, label, checked, name) => el("label", { class: "switch-row", for: id }, el("span", {}, label),
    el("input", { type: "checkbox", id, checked: checked || null, onChange: (e) => { setPref(name, e.target.checked); applyPrefs(); } }));
  const m = openModal({
    title: "Settings",
    body: el("div", {},
      el("dl", { class: "kv" }, el("dt", {}, "Name"), el("dd", {}, state.user.display_name), el("dt", {}, "Email"), el("dd", {}, state.user.email), el("dt", {}, "Role"), el("dd", {}, state.user.role)),
      row("pref-enter", "Send with Enter", p.enterToSend, "enterToSend"),
      row("pref-anim", "Animated background", p.animations, "animations"),
      el("p", { class: "hint", style: "margin-top:.8rem" }, "Preferences are saved in this browser only. ", el("a", { href: "legal.html#privacy" }, "Privacy policy"))),
    actions: [el("button", { class: "btn btn-primary", type: "button", "data-autofocus": true, onClick: () => m.close() }, "Done")],
  });
}

function start(u) {
  state.user = u;
  $("profile").replaceChildren(avatar(u.display_name, u.avatar_url),
    el("div", { class: "profile-info" }, el("strong", {}, u.display_name), el("span", {}, u.email)));
  applyPrefs();
  showWelcome();
  autosize();

  $("new-chat").addEventListener("click", newChat);
  $("sb-open").addEventListener("click", () => app.classList.add("sb-open"));
  $("sb-close").addEventListener("click", closeSidebar);
  $("backdrop").addEventListener("click", closeSidebar);
  $("open-settings").addEventListener("click", openSettings);
  $("logout").addEventListener("click", async () => { try { await logout(); } catch { /* already signed out */ } location.href = "index.html"; });
  $("clear-chat").addEventListener("click", async () => {
    if (!state.convId) { newChat(); return; }
    const ok = await confirmDialog({ title: "Clear conversation?", message: "This permanently deletes this conversation and all its messages.", confirmLabel: "Clear", danger: true });
    if (!ok) return;
    try { await api.del(`/api/chat/conversations/${state.convId}`); newChat(); toast("Conversation cleared"); loadConversations(); }
    catch (err) { if (!unauthorised(err)) toast(errorMessage(err), { kind: "error" }); }
  });
  let t;
  $("search").addEventListener("input", (e) => { clearTimeout(t); t = setTimeout(() => { state.query = e.target.value.trim(); loadConversations(); }, 250); });

  loadConversations();
  api.get("/api/site-config").then((c) => { $("llm-banner").hidden = c.llm_configured; }).catch(() => {});
}

// Bootstrap last: start() relies on the module-level consts declared above.
const user = await initLayout({ requireLogin: true });
if (user) start(user);
