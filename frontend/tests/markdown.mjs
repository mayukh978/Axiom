import assert from "node:assert/strict";
import { visit, finish } from "./harness.mjs";

const { window, document } = await visit("index.html", { vendor: ["marked/marked.min.js", "dompurify/purify.min.js", "highlight/highlight.min.js"] });
const { renderMarkdownInto } = await import("../assets/js/markdown.js");
const render = (md) => { const n = document.createElement("div"); renderMarkdownInto(n, md, { onCopy: (t) => (window.__copied = t) }); return n; };

const evil = render([
  "# Title", "<script>window.__pwn=1</script>", '<img src=x onerror="window.__pwn=1">', '<a href="javascript:alert(1)" onclick="x()">js link</a>',
  "[data](data:text/html;base64,AAAA) [ok](https://example.org/path)", '<iframe src="https://evil.example"></iframe>', '<form action="/steal"><input name=p></form>',
  '<p style="position:fixed">styled</p>', "<svg onload=alert(1)></svg>", "![tracker](https://evil.example/pixel.gif)",
].join("\n\n"));
const html = evil.innerHTML;
for (const bad of ["<script", "onerror", "onclick", "onload", "javascript:", "<iframe", "<form", "<input", "<svg", "<img", "style=", "data:text"])
  assert.ok(!html.includes(bad), `sanitiser must remove: ${bad}\n${html}`);
assert.equal(window.__pwn, undefined);
const links = [...evil.querySelectorAll("a")].filter((a) => a.getAttribute("href"));
assert.ok(links.some((a) => a.href.startsWith("https://example.org")), "safe link kept");
assert.ok(links.every((a) => a.rel.includes("noopener") && a.target === "_blank"), "links hardened");
assert.ok(evil.querySelector("h1"), "benign markdown still rendered");

const code = render("Use this:\n\n```python\nimport numpy as np\nprint(np.pi)\n```\n\nand `inline`.");
assert.ok(code.querySelector(".code-block .code-head span").textContent === "python", "language label");
assert.ok(code.querySelector("pre code.hljs"), "syntax highlighted");
assert.ok(code.querySelector("pre code .hljs-keyword"), "highlight tokens present");
code.querySelector(".code-block .copy-btn").click();
assert.equal(window.__copied, "import numpy as np\nprint(np.pi)\n", "code copy uses raw code text");
assert.equal(code.querySelectorAll("p code").length, 1, "inline code kept");

const tbl = render("| a | b |\n|---|---|\n| 1 | 2 |\n\n- x\n- y\n\n> quote");
assert.ok(tbl.querySelector("table") && tbl.querySelectorAll("li").length === 2 && tbl.querySelector("blockquote"), "GFM tables, lists, quotes");

// graceful fallback if vendor libraries are missing
delete window.marked;
const plain = render("**not parsed** <b>x</b>");
assert.equal(plain.textContent, "**not parsed** <b>x</b>"); assert.equal(plain.querySelector("b"), null);
console.log("OK markdown: XSS vectors stripped, links hardened, images removed, code highlighted + copy, GFM, fallback");
finish();
