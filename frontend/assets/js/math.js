/** Render LaTeX with the self-hosted KaTeX; fall back to readable source text if it is unavailable. */
export function renderMath(node, latex, { display = false } = {}) {
  node.classList.add("math");
  if (window.katex) {
    try {
      window.katex.render(latex, node, { displayMode: display, throwOnError: false, strict: "ignore", trust: false });
      return;
    } catch { /* fall through */ }
  }
  node.textContent = latex;
  node.classList.add("math-fallback");
}
