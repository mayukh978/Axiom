"""Administrator API. Every route requires the admin role, enforced here on the backend
(router-level dependency), so no endpoint can be reached by a regular user or anonymous caller.

Privacy policy (also published on legal.html): listings expose metadata only. Message
content can be opened solely through POST /messages/{id}/reveal with a stated reason,
and every reveal is written to the audit log.
"""
import platform
import time
from datetime import date, datetime, timedelta, timezone
from importlib.metadata import version

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, or_, select, text
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.deps import require_admin
from app.database import Base, engine, get_db
from app.ml.catalog import CATALOG  # noqa: F401
from app.models import (Conversation, Message, ModelExecution, PricingPlan, Review, SystemLog, TeamMember, User)
from app.routers import content
from app.schemas.admin import PlanUpdate, RevealIn, ReviewModerate, UserAdminUpdate
from app.schemas.content import PlanOut, TeamIn, TeamOut
from app.services.llm import get_provider
from app.services.logging_service import log_event
from app.services.payments import PaymentsNotConfigured, get_payment_provider
from app.utils.timeutil import as_utc, utcnow

router = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(require_admin)])
_STARTED = time.time()
Limit = Query(25, ge=1, le=100)


def _iso(dt):
    dt = as_utc(dt)
    return dt.isoformat().replace("+00:00", "Z") if dt else None


def _user_row(u: User) -> dict:
    locked = as_utc(u.locked_until)
    return {"id": u.id, "email": u.email, "display_name": u.display_name, "role": u.role, "is_active": u.is_active,
            "created_at": _iso(u.created_at), "last_login_at": _iso(u.last_login_at),
            "locked": bool(locked and locked > utcnow())}


def _day_bounds(d_from: date | None, d_to: date | None):
    lo = datetime(d_from.year, d_from.month, d_from.day, tzinfo=timezone.utc) if d_from else None
    hi = datetime(d_to.year, d_to.month, d_to.day, tzinfo=timezone.utc) + timedelta(days=1) if d_to else None
    return lo, hi


# ------------------------------------------------------------------ overview
@router.get("/dashboard")
def dashboard(db: Session = Depends(get_db)):
    n = lambda stmt: db.scalar(stmt) or 0
    since = utcnow() - timedelta(hours=24)
    by_type = dict(db.execute(select(SystemLog.event_type, func.count(SystemLog.id)).where(SystemLog.created_at >= since)
                              .group_by(SystemLog.event_type)).all())
    recent = db.execute(select(SystemLog, User.email).outerjoin(User, User.id == SystemLog.user_id)
                        .order_by(SystemLog.id.desc()).limit(10)).all()
    return {
        "totals": {"users": n(select(func.count(User.id))), "active_users": n(select(func.count(User.id)).where(User.is_active.is_(True))),
                   "admins": n(select(func.count(User.id)).where(User.role == "admin")),
                   "conversations": n(select(func.count(Conversation.id))), "messages": n(select(func.count(Message.id))),
                   "model_executions": n(select(func.count(ModelExecution.id))), "reviews": n(select(func.count(Review.id))),
                   "team_members": n(select(func.count(TeamMember.id)))},
        "last_24h": {k: by_type.get(k, 0) for k in ("register", "login", "login_failed", "model_run", "api_error", "admin_action")},
        "recent_activity": [{"id": l.id, "level": l.level, "event_type": l.event_type, "message": l.message, "user_email": email,
                             "created_at": _iso(l.created_at)} for l, email in recent],
        "status": {"database": "ok", "llm_configured": _llm().configured, "payments_configured": _payments_configured()},
    }


def _llm():
    try:
        return get_provider()
    except RuntimeError:
        from app.services.llm import NullProvider
        return NullProvider()


def _payments_configured() -> bool:
    try:
        return get_payment_provider().configured
    except PaymentsNotConfigured:
        return False


@router.get("/system")
def system(db: Session = Depends(get_db)):
    db.execute(text("SELECT 1"))
    size = None
    if engine.url.get_backend_name() == "sqlite" and engine.url.database not in (None, "", ":memory:"):
        import os
        try:
            size = os.path.getsize(engine.url.database)
        except OSError:
            size = None
    tables = {t.name: db.scalar(select(func.count()).select_from(t)) for t in Base.metadata.sorted_tables}
    s = get_settings()
    return {"status": "ok", "environment": s.app_env, "server_time": _iso(utcnow()), "uptime_seconds": int(time.time() - _STARTED),
            "database": {"ok": True, "engine": engine.url.get_backend_name(), "size_bytes": size, "tables": tables},
            "llm_provider": {"name": _llm().name, "configured": _llm().configured},
            "payment_provider": {"configured": _payments_configured()},
            "versions": {"python": platform.python_version(), "fastapi": version("fastapi"), "sqlalchemy": version("sqlalchemy"),
                         "scikit-learn": version("scikit-learn")}}


# --------------------------------------------------------------------- users
@router.get("/users")
def list_users(q: str | None = None, role: str | None = Query(None, pattern="^(user|admin)$"), active: bool | None = None,
               limit: int = Limit, offset: int = Query(0, ge=0), db: Session = Depends(get_db)):
    where = []
    if q:
        where.append(or_(User.email.contains(q.lower(), autoescape=True), User.display_name.contains(q, autoescape=True)))
    if role:
        where.append(User.role == role)
    if active is not None:
        where.append(User.is_active.is_(active))
    total = db.scalar(select(func.count(User.id)).where(*where))
    rows = db.scalars(select(User).where(*where).order_by(User.id.desc()).limit(limit).offset(offset)).all()
    return {"total": total, "items": [_user_row(u) for u in rows]}


@router.get("/users/{user_id}")
def user_detail(user_id: int, db: Session = Depends(get_db)):
    u = db.get(User, user_id)
    if not u:
        raise HTTPException(404, "User not found")
    convs = db.scalar(select(func.count(Conversation.id)).where(Conversation.user_id == u.id)) or 0
    msgs = db.scalar(select(func.count(Message.id)).join(Conversation).where(Conversation.user_id == u.id)) or 0
    runs = db.scalar(select(func.count(ModelExecution.id)).where(ModelExecution.user_id == u.id)) or 0
    return {**_user_row(u), "failed_login_count": u.failed_login_count, "locked_until": _iso(u.locked_until),
            "counts": {"conversations": convs, "messages": msgs, "model_executions": runs}}


@router.put("/users/{user_id}")
def update_user(user_id: int, body: UserAdminUpdate, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    u = db.get(User, user_id)
    if not u:
        raise HTTPException(404, "User not found")
    changes = body.model_dump(exclude_none=True)
    if not changes:
        raise HTTPException(422, "Nothing to update")
    removes_admin = u.role == "admin" and u.is_active and (changes.get("role") == "user" or changes.get("is_active") is False)
    if removes_admin:
        if u.id == admin.id:
            raise HTTPException(400, "You can't demote or deactivate your own account")
        if db.scalar(select(func.count(User.id)).where(User.role == "admin", User.is_active.is_(True))) <= 1:
            raise HTTPException(400, "At least one active administrator must remain")
    for k, v in changes.items():
        setattr(u, k, v)
    db.commit()
    log_event(db, "admin_action", "User updated", user_id=admin.id, details={"target_user_id": u.id, "changes": changes})
    return _user_row(u)


# ----------------------------------------------------- chat monitoring (metadata only)
@router.get("/conversations")
def list_conversations(q: str | None = Query(None, max_length=100), user_id: int | None = None, limit: int = Limit,
                       offset: int = Query(0, ge=0), db: Session = Depends(get_db)):
    """Metadata only. Titles are deliberately omitted: they are the first words of the user's first
    message, so showing or searching them would expose private content outside the audited reveal."""
    count = select(func.count(Message.id)).where(Message.conversation_id == Conversation.id).correlate(Conversation).scalar_subquery()
    base = select(Conversation, User.email, count).join(User, User.id == Conversation.user_id)
    where = []
    if user_id:
        where.append(Conversation.user_id == user_id)
    if q:  # owner email only
        where.append(User.email.contains(q.lower(), autoescape=True))
    total = db.scalar(select(func.count(Conversation.id)).join(User, User.id == Conversation.user_id).where(*where))
    rows = db.execute(base.where(*where).order_by(Conversation.updated_at.desc(), Conversation.id.desc()).limit(limit).offset(offset)).all()
    return {"total": total, "items": [{"id": c.id, "user_id": c.user_id, "user_email": email, "message_count": n,
                                       "created_at": _iso(c.created_at), "updated_at": _iso(c.updated_at)} for c, email, n in rows]}


@router.get("/messages")
def list_messages(conversation_id: int | None = None, user_id: int | None = None, role: str | None = Query(None, pattern="^(user|assistant|system)$"),
                  date_from: date | None = None, date_to: date | None = None, limit: int = Limit, offset: int = Query(0, ge=0),
                  db: Session = Depends(get_db)):
    where = []
    if conversation_id:
        where.append(Message.conversation_id == conversation_id)
    if user_id:
        where.append(Conversation.user_id == user_id)
    if role:
        where.append(Message.role == role)
    lo, hi = _day_bounds(date_from, date_to)
    if lo:
        where.append(Message.created_at >= lo)
    if hi:
        where.append(Message.created_at < hi)
    j = select(Message.id, Message.conversation_id, Conversation.user_id, User.email, Message.role,
               func.length(Message.content), Message.created_at).join(Conversation, Conversation.id == Message.conversation_id).join(User, User.id == Conversation.user_id)
    total = db.scalar(select(func.count(Message.id)).join(Conversation, Conversation.id == Message.conversation_id).where(*where))
    rows = db.execute(j.where(*where).order_by(Message.id.desc()).limit(limit).offset(offset)).all()
    return {"total": total, "content_policy": "Message content is not included. Use the reveal action with a stated reason; it is audit-logged.",
            "items": [{"id": i, "conversation_id": c, "user_id": uid, "user_email": e, "role": r, "chars": ch, "created_at": _iso(t)} for i, c, uid, e, r, ch, t in rows]}


@router.post("/messages/{message_id}/reveal")
def reveal_message(message_id: int, body: RevealIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    m = db.get(Message, message_id)
    if not m:
        raise HTTPException(404, "Message not found")
    conv = db.get(Conversation, m.conversation_id)
    log_event(db, "admin_action", "Private message content accessed", user_id=admin.id, level="warning",
              details={"message_id": m.id, "conversation_id": conv.id, "owner_user_id": conv.user_id, "reason": body.reason})
    return {"id": m.id, "conversation_id": conv.id, "user_id": conv.user_id, "role": m.role, "content": m.content,
            "created_at": _iso(m.created_at), "notice": "This access has been recorded in the audit log."}


# ----------------------------------------------------------------- logs & runs
@router.get("/logs")
def list_logs(event_type: str | None = Query(None, max_length=30), level: str | None = Query(None, pattern="^(info|warning|error)$"),
              user_id: int | None = None, q: str | None = Query(None, max_length=100), limit: int = Limit, offset: int = Query(0, ge=0),
              db: Session = Depends(get_db)):
    where = []
    if event_type:
        where.append(SystemLog.event_type == event_type)
    if level:
        where.append(SystemLog.level == level)
    if user_id:
        where.append(SystemLog.user_id == user_id)
    if q:
        where.append(SystemLog.message.contains(q, autoescape=True))
    total = db.scalar(select(func.count(SystemLog.id)).where(*where))
    rows = db.execute(select(SystemLog, User.email).outerjoin(User, User.id == SystemLog.user_id).where(*where)
                      .order_by(SystemLog.id.desc()).limit(limit).offset(offset)).all()
    return {"total": total, "items": [{"id": l.id, "level": l.level, "event_type": l.event_type, "message": l.message, "details": l.details,
                                       "user_id": l.user_id, "user_email": e, "ip_address": l.ip_address, "created_at": _iso(l.created_at)} for l, e in rows]}


@router.get("/model-executions")
def list_executions(user_id: int | None = None, model_type: str | None = Query(None, max_length=40),
                    status: str | None = Query(None, pattern="^(success|error)$"), limit: int = Limit, offset: int = Query(0, ge=0),
                    db: Session = Depends(get_db)):
    where = []
    if user_id:
        where.append(ModelExecution.user_id == user_id)
    if model_type:
        where.append(ModelExecution.model_type == model_type)
    if status:
        where.append(ModelExecution.status == status)
    total = db.scalar(select(func.count(ModelExecution.id)).where(*where))
    rows = db.execute(select(ModelExecution, User.email).outerjoin(User, User.id == ModelExecution.user_id).where(*where)
                      .order_by(ModelExecution.id.desc()).limit(limit).offset(offset)).all()
    return {"total": total, "items": [{"id": x.id, "user_id": x.user_id, "user_email": e, "model_type": x.model_type, "status": x.status,
                                       "n_rows": x.n_rows, "duration_ms": x.duration_ms, "error": x.error, "metrics": x.metrics,
                                       "created_at": _iso(x.created_at)} for x, e in rows]}


# ------------------------------------------------------------ content management
@router.get("/reviews")
def admin_reviews(limit: int = Limit, offset: int = Query(0, ge=0), db: Session = Depends(get_db)):
    total = db.scalar(select(func.count(Review.id)))
    rows = db.scalars(select(Review).order_by(Review.id.desc()).limit(limit).offset(offset)).all()
    return {"total": total, "items": [{"id": r.id, "display_name": r.display_name, "rating": r.rating, "text": r.text, "is_demo": r.is_demo,
                                       "is_visible": r.is_visible, "created_at": _iso(r.created_at)} for r in rows]}


def _review(db, rid):
    r = db.get(Review, rid)
    if not r:
        raise HTTPException(404, "Review not found")
    return r


@router.put("/reviews/{review_id}")
def moderate_review(review_id: int, body: ReviewModerate, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    r = _review(db, review_id)
    r.is_visible = body.is_visible
    db.commit()
    log_event(db, "admin_action", "Review visibility changed", user_id=admin.id, details={"review_id": r.id, "is_visible": r.is_visible})
    return {"id": r.id, "is_visible": r.is_visible}


@router.delete("/reviews/{review_id}", status_code=204)
def delete_review(review_id: int, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    r = _review(db, review_id)
    db.delete(r)
    db.commit()
    log_event(db, "admin_action", "Review deleted", user_id=admin.id, details={"review_id": review_id})


@router.get("/pricing")
def admin_pricing(db: Session = Depends(get_db)):
    return {"plans": [PlanOut.model_validate(p).model_dump() | {"is_active": p.is_active} for p in db.scalars(select(PricingPlan).order_by(PricingPlan.sort_order))]}


@router.put("/pricing/{slug}")
def update_plan(slug: str, body: PlanUpdate, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    p = db.scalar(select(PricingPlan).where(PricingPlan.slug == slug))
    if not p:
        raise HTTPException(404, "Plan not found")
    changes = body.model_dump(exclude_none=True)
    if slug == "free" and changes.get("is_active") is False:
        raise HTTPException(400, "The free plan is the default plan and cannot be deactivated")
    if slug == "free" and (changes.get("monthly_price_cents") or changes.get("yearly_price_cents")):
        raise HTTPException(400, "The free plan must stay free")
    if changes.get("is_recommended"):
        for other in db.scalars(select(PricingPlan).where(PricingPlan.id != p.id)):
            other.is_recommended = False
    for k, v in changes.items():
        setattr(p, k, v)
    db.commit()
    log_event(db, "admin_action", "Pricing plan updated", user_id=admin.id, details={"plan": slug, "changes": changes})
    return PlanOut.model_validate(p).model_dump() | {"is_active": p.is_active}


@router.post("/team", response_model=TeamOut, status_code=201)
def admin_add_team(body: TeamIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    return content.add_member(body, admin, db)


@router.delete("/team/{member_id}", status_code=204)
def admin_remove_team(member_id: int, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    return content.delete_member(member_id, admin, db)
