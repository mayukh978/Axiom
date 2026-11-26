"""Persist audit/system events. Secrets are scrubbed before storage."""
from sqlalchemy.orm import Session

from app.models import SystemLog

_SENSITIVE = ("password", "token", "secret", "authorization", "cookie", "api_key")


def scrub(details: dict | None) -> dict | None:
    if not details:
        return details
    return {k: ("[redacted]" if any(s in k.lower() for s in _SENSITIVE) else v)
            for k, v in details.items()}


def log_event(db: Session, event_type: str, message: str, *, user_id: int | None = None,
              level: str = "info", details: dict | None = None, ip: str | None = None) -> None:
    db.add(SystemLog(event_type=event_type, message=message[:500], user_id=user_id,
                     level=level, details=scrub(details), ip_address=ip))
    db.commit()
