import { el } from "../assets/js/dom.js";
import { APP_NAME } from "../assets/js/config.js";

const COLS = [
  ["Product", [["Mathematical Models", "models.html"], ["Pricing", "pricing.html"], ["Reviews", "reviews.html"], ["OpenChat", "chat.html"]]],
  ["Company", [["About", "legal.html#about"], ["Our Team", "team.html"], ["Contact", "legal.html#contact"]]],
  ["Resources", [["Documentation", "/docs"], ["Privacy Policy", "legal.html#privacy"], ["Terms of Service", "legal.html#terms"]]],
];

export function mountFooter(root) {
  root.replaceChildren(el("div", { class: "container" },
    el("div", { class: "footer-grid" },
      el("div", {}, el("strong", { style: "color:var(--text);font-size:1.1rem" }, APP_NAME),
        el("p", { class: "muted", style: "max-width:34ch;margin-top:.6rem" },
          "Mathematical modelling, statistical analysis and machine learning in one workspace. Computed with scikit-learn.")),
      COLS.map(([title, links]) => el("div", {}, el("h4", {}, title),
        el("ul", {}, links.map(([label, href]) => el("li", {}, el("a", { href }, label))))))),
    el("div", { class: "footer-bottom" },
      el("span", {}, `© ${new Date().getFullYear()} ${APP_NAME}. All rights reserved.`),
      el("span", {}, "Built with FastAPI · scikit-learn · vanilla JavaScript"))));
}
