# Axiom: mathematical modelling SaaS

A working full-stack web application for mathematical modelling, statistics and machine learning, with an
AI-chat interface that is ready for (but does not bundle) an LLM provider.

* **Frontend:** vanilla HTML5 / CSS3 / ES-module JavaScript. No frameworks, no build step.
* **Backend:** Python 3.11+, FastAPI, SQLAlchemy 2, Alembic, Pydantic, SQLite.
* **ML layer:** scikit-learn, NumPy, pandas. Every metric shown is computed from the user's data.
* **Self-contained:** KaTeX, Chart.js, marked, DOMPurify, highlight.js and the fonts are vendored in
  `frontend/assets/vendor`, so the Content-Security-Policy allows no third-party origins.

## Pages (all backed by the real API)

| Page | File | Notes |
|---|---|---|
| Landing | `index.html` | Hero, features, how it works; models, reviews and pricing preview load from the API |
| Login / sign-up | `login.html` | Validation, password toggle, lockout messages, safe `?next=` redirects |
| ChatPage | `chat.html` | Saved conversations, search, Markdown + syntax highlighting, copy, clear, settings |
| Reviews | `reviews.html` | Star rating, sort, pagination, SQL-computed statistics, demo content clearly labelled |
| Pricing | `pricing.html` | Monthly/yearly toggle, comparison table, placeholder prices, modular payments |
| Mathematical Models | `models.html` | 8 scikit-learn models, CSV upload, KaTeX equations, Chart.js charts, history |
| Error | `error.html` | 400/401/403/404/422/500/502/503 and backend-unreachable; Retry where it makes sense |
| Our Team | `team.html` | Shows "No members yet!" when empty; admin add/edit/remove |
| Admin | `admin.html` | Overview, users, chat monitoring, logs, model runs, content, system |
| Info (extra) | `legal.html` | About, Contact, Privacy, Terms (draft text describing actual behaviour) |

## Quick start (local)

```bash
cd backend
python -m venv .venv && source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt

cp ../.env.example .env                                   # then edit .env (see below)
python -c "import secrets; print(secrets.token_urlsafe(48))"   # paste the output as JWT_SECRET

alembic upgrade head                                      # create the database
python -m app.core.create_admin                           # create the first admin (needs ADMIN_EMAIL / ADMIN_PASSWORD in .env)
uvicorn app.main:app --reload                             # http://localhost:8000
```

* Website: <http://localhost:8000> (the backend serves the `frontend/` folder, so everything is same-origin)
* Swagger UI: <http://localhost:8000/docs>
* Default placeholder pricing plans and demo reviews are seeded automatically on first start.
* Sign in with the admin account, then open **Admin dashboard** from the user menu.

### Creating the initial administrator

Admin credentials are **never hard-coded**. Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` (12+ characters) in `.env` and run
`python -m app.core.create_admin`. It is idempotent: re-running does nothing if that admin exists, and promotes an
existing user if the email already registered. Remove `ADMIN_PASSWORD` from `.env` afterwards if you like.

### Docker (untested in the development environment)

```bash
cp .env.example .env          # set JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD; set COOKIE_SECURE=true behind HTTPS
docker compose up --build     # http://localhost:8000, SQLite stored in the axiom-data volume
```

## Configuration (`backend/.env`, see `.env.example`)

| Variable | Default | Purpose |
|---|---|---|
| `APP_ENV` | `development` | `production` refuses to start with an insecure `JWT_SECRET` |
| `DATABASE_URL` | `sqlite:///./app.db` | SQLAlchemy URL |
| `JWT_SECRET` | dev placeholder | Signs session tokens. **Set a long random value** |
| `ACCESS_TOKEN_MINUTES` | `60` | Session lifetime |
| `COOKIE_SECURE` | `false` | Set `true` when served over HTTPS (also enables HSTS) |
| `CORS_ORIGINS` | `http://localhost:8000` | Only needed if the frontend is hosted on a different origin |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | empty | Used by `create_admin` only |
| `MAX_FAILED_LOGINS` / `LOCKOUT_MINUTES` | `5` / `15` | Brute-force protection |
| `CONTACT_EMAIL` | empty | Shown on the Contact section; empty shows "not configured" |
| `LLM_PROVIDER` | `none` | See *Connecting an LLM* |
| `PAYMENT_PROVIDER` | `none` | See *Payments* |
| `FRONTEND_DIR` | `../frontend` | Location of the static site |

## Architecture

```
frontend/   Presentation only: static pages + ES modules; talks to the API with fetch()
backend/app/
  routers/    HTTP layer (auth, chat, models, content, billing, admin, site)
  services/   Business logic (auth + lockout, model execution + quotas, logging, LLM + payment interfaces)
  ml/         catalog.py (docs + parameter specs) and engine.py (pure scikit-learn functions, no web/DB code)
  models/     SQLAlchemy entities (9 tables)      schemas/   Pydantic request/response models
  core/       config, security (Argon2id, JWT), dependencies (auth + RBAC), seed, create_admin
backend/migrations/   Alembic        backend/tests/   pytest        frontend/tests/   jsdom end-to-end tests
```

Design decisions worth knowing:

* **Auth:** Argon2id hashes; JWT in an `HttpOnly`, `SameSite=Lax` cookie. The role is read from the database on every
  request, so deactivation and role changes apply immediately. Login errors are identical for unknown email and wrong
  password; accounts lock after repeated failures.
* **RBAC:** all `/api/admin/*` routes sit behind one router-level `require_admin` dependency, and the test suite checks
  every admin endpoint for 401 (anonymous) / 403 (user).
* **Models:** one catalogue drives the documentation shown in the UI *and* the parameter validation, so they cannot
  drift apart. Supervised models are scored on a held-out test split next to the training score, with a fixed `random_state`.
  Undefined metrics are returned as `null`, never invented. Datasets are processed in memory and are **not stored**.
* **No fabricated data:** pages show loading, empty and error-with-retry states; demo reviews and placeholder prices are labelled.
* **Frontend safety:** no `innerHTML` with data (one static logo excepted), assistant Markdown goes through DOMPurify with a
  strict URL allow-list, strict CSP, no inline event handlers.

### Admin privacy policy (implemented, and published on `legal.html`)

Admins see account info, conversation **metadata** (owner, counts, timestamps) and logs. Conversation titles are hidden
because they are taken from the user's first message. Message content can be opened only through an explicit
"reveal" action that requires a written reason; each reveal is written to the audit log (the content itself is not).

### Connecting an LLM

Subclass `LLMProvider` (`backend/app/services/llm.py`), call `register_provider("name", factory)` at import time, and set
`LLM_PROVIDER=name`. Until then the chat honestly says no model is connected. The modelling tools never depend on it.

### Payments

No payment processing exists. Subclass `PaymentProvider` (`services/payments.py`), register it, set `PAYMENT_PROVIDER`.
Until then the free plan can be selected, and paid plans return `501 Billing is not configured`. Prices in the database are
flagged `is_placeholder` and shown as placeholders until an admin unticks that flag (Admin → Content → Pricing).

## API overview

Full interactive documentation is at `/docs`. Groups: `/api/auth`, `/api/chat`, `/api/models` (catalogue, 8 model
endpoints, `parse-csv`, `history`), `/api/reviews`, `/api/pricing`, `/api/billing`, `/api/team`, `/api/site-config`,
`/api/health`, and `/api/admin/*` (dashboard, system, users, conversations, messages, logs, model-executions, reviews, pricing, team).
Errors are always `{"error": {"code", "message", "fields"?}}`; 500s never include stack traces.

## Tests

```bash
cd backend && pytest                      # 104 tests: auth, lockout, RBAC matrix, chat isolation, all 8 models, billing, admin, privacy
cd frontend && npm install                # installs jsdom (dev only)
# start the backend on a FRESH database (alembic upgrade head; create the admin), then:
BASE_URL=http://127.0.0.1:8000 ADMIN_EMAIL=... ADMIN_PASSWORD=... npm test
```

The browser-side suite runs the real page scripts in jsdom against the live API with a real cookie jar: forms, validation,
dialogs, KaTeX rendering, chart configuration, and the full admin flow. It is not a real browser, so visual layout,
animations and the mobile sidebar slide-in were not checked automatically. Without `ADMIN_EMAIL`/`ADMIN_PASSWORD` the
admin steps are skipped.

## Known limitations

* Chat replies are not streamed, so there is no Stop button; the LLM interface is a stub by design.
* No payment processing, email verification, password reset, or avatar upload.
* Lockout is per account (an attacker can temporarily lock a known victim account); no per-IP throttling yet.
* The request-size limit trusts `Content-Length`; also enforce limits in your reverse proxy. Terminate HTTPS at a proxy and set `COOKIE_SECURE=true`.
* SQLite suits a single node; use PostgreSQL (change `DATABASE_URL`) for more.
* CSRF protection relies on `SameSite=Lax` cookies and JSON-only write endpoints.
* The Docker setup has not been run in the development environment.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `no such table` / pages show errors | Run `alembic upgrade head` from `backend/` |
| Server won't start in production | Set a strong `JWT_SECRET` (values starting `change-me`/`dev-only` are rejected) |
| `create_admin` says "ADMIN_EMAIL must be set…" | Fill `ADMIN_EMAIL` and a 12+ character `ADMIN_PASSWORD` in `backend/.env` |
| Locked out after failed logins | Wait `LOCKOUT_MINUTES`, or clear `locked_until` in the `users` table |
| Logged out immediately on HTTP | Keep `COOKIE_SECURE=false` unless you serve HTTPS |
| Blank equations / charts | The page works without them; check the browser console and that `assets/vendor/**` was served |
| `429 Daily model execution limit` | Plan limit; raise it in Admin → Content → Pricing (`Runs/day`) |
| Browser tests fail on "empty"/counts | They expect a fresh database; recreate it and rerun |
| Import errors running pytest | Run it from `backend/` (`pytest.ini` sets the path) |
#   A x i o m  
 