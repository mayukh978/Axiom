"""Create the initial administrator from ADMIN_EMAIL / ADMIN_PASSWORD env vars.

Usage (from backend/):  python -m app.core.create_admin
"""
import sys

from sqlalchemy import select

from app.core.config import get_settings
from app.core.security import hash_password
from app.database import SessionLocal
from app.models import User
from app.services.logging_service import log_event


def create_admin(db, email: str, password: str, display_name: str = "Administrator") -> str:
    email = email.strip().lower()
    if not email or len(password) < 12:
        raise ValueError("ADMIN_EMAIL must be set and ADMIN_PASSWORD must be at least 12 characters")
    user = db.scalar(select(User).where(User.email == email))
    if user and user.role == "admin":
        return "exists"
    if user:
        user.role = "admin"
        db.commit()
        log_event(db, "admin_action", "Existing user promoted to admin via setup", user_id=user.id)
        return "promoted"
    user = User(email=email, display_name=display_name, password_hash=hash_password(password), role="admin")
    db.add(user)
    db.commit()
    log_event(db, "admin_action", "Initial admin created via setup", user_id=user.id)
    return "created"


def main() -> int:
    s = get_settings()
    try:
        with SessionLocal() as db:
            print(f"Admin {create_admin(db, s.admin_email, s.admin_password)}: {s.admin_email}")
        return 0
    except ValueError as e:
        print(f"Error: {e}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
