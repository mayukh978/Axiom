import { initLayout } from "../layout.js";
import { api } from "../api.js";
import { el } from "../dom.js";

await initLayout();

const target = document.getElementById("contact-email");
try {
  const { contact_email } = await api.get("/api/site-config");
  target.replaceChildren(contact_email
    ? el("a", { href: `mailto:${contact_email}` }, contact_email)
    : "No public contact address has been configured yet. The site operator can set CONTACT_EMAIL.");
} catch {
  target.textContent = "Contact details are unavailable right now.";
}
