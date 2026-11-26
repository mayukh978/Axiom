import { el, icon } from "./dom.js";

/**
 * Render untrusted Markdown (assistant output) into `node` safely:
 * marked -> DOMPurify (DOM fragment, strict URL allow-list) -> extra hardening -> append.
 * No innerHTML is used here. Falls back to plain text if the vendor libraries are missing.
 */
export function renderMarkdownInto(node, text, { onCopy } = {}) {
  const { marked, DOMPurify, hljs } = window;
  if (!marked || !DOMPurify) { node.textContent = text; node.style.whiteSpace = "pre-wrap"; return; }

  const html = marked.parse(text, { gfm: true, breaks: true, async: false });
  const frag = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    FORBID_TAGS: ["style", "form", "input", "button", "textarea", "select", "iframe", "object", "embed", "svg", "math"],
    FORBID_ATTR: ["style"],
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|#)/i,
  });
  frag.querySelectorAll("img").forEach((i) => i.remove()); // no remote images from model output (tracking / privacy)
  frag.querySelectorAll("a").forEach((a) => { a.target = "_blank"; a.rel = "noopener noreferrer nofollow"; });

  frag.querySelectorAll("pre").forEach((pre) => {
    const code = pre.querySelector("code");
    const lang = (code?.className.match(/language-([\w+-]+)/) || [])[1] || "code";
    if (code && hljs) { try { hljs.highlightElement(code); } catch { /* unknown language: leave plain */ } }
    const btn = el("button", { class: "copy-btn", type: "button", "aria-label": "Copy code" }, icon("copy"), "Copy");
    btn.addEventListener("click", () => onCopy?.(code ? code.textContent : pre.textContent));
    const block = el("div", { class: "code-block" }, el("div", { class: "code-head" }, el("span", {}, lang), btn));
    pre.replaceWith(block);
    block.append(pre);
  });
  node.replaceChildren(frag);
}
