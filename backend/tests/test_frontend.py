"""Serving, security headers and static integrity of the frontend."""
import re
from pathlib import Path

from app.main import FRONTEND_DIR
from tests.conftest import register

# Pages planned for Phase 5; remove names from this set as they are built.
PENDING = set()


def test_index_served_with_strict_security_headers(client):
    r = client.get("/")
    assert r.status_code == 200 and "text/html" in r.headers["content-type"]
    csp = r.headers["content-security-policy"]
    assert "default-src 'self'" in csp and "script-src 'self'" in csp and "frame-ancestors 'none'" in csp
    assert "cdn" not in csp and "googleapis" not in csp  # everything is self-hosted
    assert r.headers["x-content-type-options"] == "nosniff" and r.headers["x-frame-options"] == "DENY"


def test_swagger_docs_not_blocked_by_csp(client):
    r = client.get("/docs")
    assert r.status_code == 200 and "content-security-policy" not in r.headers


def test_assets_have_correct_types(client):
    assert "text/css" in client.get("/assets/css/tokens.css").headers["content-type"]
    assert "javascript" in client.get("/assets/js/api.js").headers["content-type"]
    assert client.get("/assets/vendor/katex/katex.min.js").status_code == 200
    assert client.get("/assets/vendor/fonts/inter-latin-wght-normal.woff2").status_code == 200


def test_path_traversal_blocked(client):
    for p in ["/..%2f..%2fapp%2fmain.py", "/../app/main.py", "/assets/..%2f..%2f..%2f.env"]:
        r = client.get(p)
        assert r.status_code in (400, 404) and "FastAPI(" not in r.text


def test_unknown_page_returns_json_404_for_api_and_never_500(client):
    assert client.get("/api/does-not-exist").json()["error"]["code"] == 404
    assert client.get("/nope.html").status_code in (303, 404)


def test_site_config_has_no_secrets(client):
    j = client.get("/api/site-config").json()
    assert set(j) == {"contact_email", "llm_configured"} and j["llm_configured"] is False


def test_api_timestamps_are_explicit_utc(client):
    r = register(client)
    assert r.json()["created_at"].endswith(("Z", "+00:00"))
    client.post("/api/chat", json={"message": "hi"})
    c = client.get("/api/chat/conversations").json()[0]
    assert c["created_at"].endswith(("Z", "+00:00")) and c["updated_at"].endswith(("Z", "+00:00"))


def _local(ref: str):
    ref = ref.split("#")[0].split("?")[0]
    if not ref or ref.startswith(("http://", "https://", "mailto:", "/api", "/docs", "data:", "javascript:")):
        return None
    return ref.lstrip("/")


def test_every_html_reference_resolves():
    broken = []
    for page in FRONTEND_DIR.glob("*.html"):
        text = page.read_text()
        for ref in re.findall(r'(?:href|src)="([^"]+)"', text):
            path = _local(ref)
            if path and path not in PENDING and not (FRONTEND_DIR / path).exists():
                broken.append((page.name, ref))
    assert not broken, broken


def test_every_js_import_and_component_path_resolves():
    broken = []
    for f in list(FRONTEND_DIR.glob("assets/js/**/*.js")) + list(FRONTEND_DIR.glob("components/*.js")):
        for ref in re.findall(r'from\s+"(\.[^"]+)"', f.read_text()):
            if not (f.parent / ref).resolve().exists():
                broken.append((f.name, ref))
    assert not broken, broken


def test_footer_and_nav_targets_are_known_pages():
    """Every page the shared header/footer links to is either built or on the Phase-5 list."""
    built = {p.name for p in FRONTEND_DIR.glob("*.html")}
    targets = set()
    for f in ("components/header.js", "components/footer.js"):
        targets |= set(re.findall(r'"([a-z]+\.html)(?:#[a-z-]+)?"', (FRONTEND_DIR / f).read_text()))
    assert targets and targets <= built | PENDING, targets - built - PENDING


def test_no_inline_event_handlers_or_innerhtml_with_data():
    for f in list(FRONTEND_DIR.glob("assets/js/**/*.js")) + list(FRONTEND_DIR.glob("components/*.js")):
        text = f.read_text()
        assert "eval(" not in text and "document.write" not in text, f.name
    for page in FRONTEND_DIR.glob("*.html"):
        assert not re.search(r"\son[a-z]+=", page.read_text()), page.name  # CSP-friendly: no inline handlers
    # innerHTML is allowed only in the static logo markup
    uses = [f.name for f in FRONTEND_DIR.glob("**/*.js") if "node_modules" not in str(f) and "vendor" not in str(f) and ".innerHTML" in f.read_text()]
    assert uses == ["header.js"], uses


def test_unknown_page_redirects_browsers_to_error_page_but_apis_get_json(client):
    r = client.get("/nope.html", headers={"accept": "text/html"}, follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"] == "/error.html?code=404"
    assert client.get("/error.html").status_code == 200
    j = client.get("/api/nope", headers={"accept": "text/html"}, follow_redirects=False)
    assert j.status_code == 404 and j.json()["error"]["code"] == 404  # API paths never redirect
