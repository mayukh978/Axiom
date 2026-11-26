from fastapi import APIRouter

from app.core.config import get_settings
from app.services.llm import get_provider

router = APIRouter(prefix="/api", tags=["system"])


@router.get("/site-config")
def site_config():
    """Non-secret, public settings the frontend needs."""
    try:
        llm = get_provider().configured
    except RuntimeError:  # misconfigured LLM_PROVIDER: report "not configured" rather than failing the page
        llm = False
    return {"contact_email": get_settings().contact_email or None, "llm_configured": llm}
