"""FastAPI application entry point."""
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.config import get_settings
from app.core.seed import seed_defaults
from app.database import SessionLocal
from app.routers import admin, auth, billing, chat, content, models as models_router, site
from app.services.logging_service import log_event

logger = logging.getLogger("app")
settings = get_settings()
FRONTEND_DIR = Path(settings.frontend_dir) if settings.frontend_dir else Path(__file__).resolve().parents[2] / "frontend"

# Everything (scripts, styles, fonts) is self-hosted, so the policy can stay strict.
# 'unsafe-inline' for styles only: KaTeX and Chart.js set inline style attributes.
CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; "
       "img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'")
DOC_PATHS = ("/docs", "/redoc", "/openapi.json")  # Swagger UI needs CDN scripts, so no CSP here


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if settings.app_env == "production" and settings.jwt_secret.startswith(("dev-only", "change-me")):
        raise RuntimeError("Set a strong JWT_SECRET before running in production")
    try:
        with SessionLocal() as db:
            seed_defaults(db)
    except Exception:  # tables missing until `alembic upgrade head` has been run
        logger.warning("Seeding skipped; run `alembic upgrade head` first.")
    yield


app = FastAPI(title="MathModel SaaS API", version="1.0.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origin_list,
                   allow_credentials=True, allow_methods=["*"], allow_headers=["*"])


def _error(status: int, message: str, extra: dict | None = None) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": {"code": status, "message": message, **(extra or {})}})


MAX_BODY_BYTES = 2_000_000


@app.middleware("http")
async def security_headers(request: Request, call_next):
    resp = await call_next(request)
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    resp.headers.setdefault("X-Frame-Options", "DENY")
    if not request.url.path.startswith(DOC_PATHS):
        resp.headers.setdefault("Content-Security-Policy", CSP)
    if settings.cookie_secure:
        resp.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    return resp


def _wants_html_page(req: Request) -> bool:
    return not req.url.path.startswith("/api") and "text/html" in req.headers.get("accept", "") \
        and (FRONTEND_DIR / "error.html").exists()


@app.middleware("http")
async def limit_body_size(request: Request, call_next):
    cl = request.headers.get("content-length")
    if cl and cl.isdigit() and int(cl) > MAX_BODY_BYTES:
        return _error(413, "Request body too large")
    return await call_next(request)


@app.exception_handler(StarletteHTTPException)
async def http_exc_handler(req: Request, exc: StarletteHTTPException):
    if _wants_html_page(req) and exc.status_code in (401, 403, 404, 405, 500):
        return RedirectResponse(f"/error.html?code={exc.status_code}", status_code=303)
    return _error(exc.status_code, str(exc.detail))


@app.exception_handler(RequestValidationError)
async def validation_handler(_req: Request, exc: RequestValidationError):
    # Only location + message: never echo submitted values (could contain passwords).
    fields = [{"field": ".".join(str(p) for p in e["loc"] if p != "body"), "message": e["msg"]}
              for e in exc.errors()]
    return _error(422, "Invalid request", {"fields": fields})


@app.exception_handler(Exception)
async def unhandled_handler(req: Request, exc: Exception):
    logger.exception("Unhandled error on %s %s", req.method, req.url.path)
    try:
        with SessionLocal() as db:
            log_event(db, "api_error", f"{type(exc).__name__} on {req.method} {req.url.path}", level="error")
    except Exception:
        pass
    return _error(500, "Internal server error")  # no stack trace or details to the client


@app.get("/api/health", tags=["system"])
def health():
    return {"status": "ok"}


app.include_router(site.router)
app.include_router(auth.router)
app.include_router(chat.router)
app.include_router(models_router.router)
app.include_router(admin.router)
app.include_router(billing.router)
app.include_router(content.reviews)
app.include_router(content.pricing)
app.include_router(content.team)

# Must be mounted last so it never shadows /api routes.
if FRONTEND_DIR.is_dir():
    app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")
