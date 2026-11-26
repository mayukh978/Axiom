"""Registration and authentication, including brute-force lockout."""
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import DUMMY_HASH, hash_password, verify_password
from app.models import User
from app.services.logging_service import log_event
from app.utils.timeutil import as_utc, utcnow


class AuthError(Exception):
    def __init__(self, status_code: int, detail: str):
        self.status_code, self.detail = status_code, detail


def register_user(db: Session, email: str, password: str, display_name: str,
                  ip: str | None = None, role: str = "user") -> User:
    email = email.strip().lower()
    if db.scalar(select(User).where(User.email == email)):
        raise AuthError(409, "An account with this email already exists")
    user = User(email=email, display_name=display_name.strip(),
                password_hash=hash_password(password), role=role)
    db.add(user)
    db.commit()
    log_event(db, "register", "User registered", user_id=user.id, ip=ip)
    return user


def authenticate(db: Session, email: str, password: str, ip: str | None = None) -> User:
    s = get_settings()
    email = email.strip().lower()
    user = db.scalar(select(User).where(User.email == email))
    generic = AuthError(401, "Invalid email or password")

    if user is None:
        verify_password(password, DUMMY_HASH)  # equalise timing
        log_event(db, "login_failed", "Login failed: unknown account", level="warning", ip=ip)
        raise generic

    locked_until = as_utc(user.locked_until)
    if locked_until and locked_until > utcnow():
        log_event(db, "login_failed", "Login blocked: account locked", user_id=user.id,
                  level="warning", ip=ip)
        raise AuthError(429, "Too many failed attempts. Try again later.")

    if not verify_password(password, user.password_hash):
        user.failed_login_count += 1
        if user.failed_login_count >= s.max_failed_logins:
            user.locked_until = utcnow() + timedelta(minutes=s.lockout_minutes)
            user.failed_login_count = 0
        db.commit()
        log_event(db, "login_failed", "Login failed: wrong password", user_id=user.id,
                  level="warning", ip=ip)
        raise generic

    if not user.is_active:
        raise AuthError(403, "This account has been deactivated")

    user.failed_login_count = 0
    user.locked_until = None
    user.last_login_at = utcnow()
    db.commit()
    log_event(db, "login", "User logged in", user_id=user.id, ip=ip)
    return user
