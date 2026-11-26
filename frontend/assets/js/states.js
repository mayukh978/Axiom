import { el, clear, icon } from "./dom.js";
import { errorMessage } from "./api.js";

export function showLoading(container, n = 3) {
  clear(container).setAttribute("aria-busy", "true");
  for (let i = 0; i < n; i++) container.append(el("div", { class: "skeleton", "aria-hidden": "true" }));
}

export function showError(container, err, retry) {
  container.removeAttribute("aria-busy");
  clear(container).append(el("div", { class: "state error", role: "alert" },
    el("p", {}, errorMessage(err)),
    retry && el("button", { class: "btn btn-ghost btn-sm", type: "button", onClick: retry }, icon("refresh"), "Retry")));
}

export function showEmpty(container, message, action) {
  container.removeAttribute("aria-busy");
  clear(container).append(el("div", { class: "state" }, el("p", {}, message), action));
}

/** Load data into a container with loading / error+retry / render states. Never invents data. */
export async function loadInto(container, loader, render, skeletons = 3) {
  const run = async () => {
    showLoading(container, skeletons);
    try {
      const data = await loader();
      container.removeAttribute("aria-busy");
      clear(container);
      render(data, container);
    } catch (err) {
      showError(container, err, run);
    }
  };
  await run();
}
