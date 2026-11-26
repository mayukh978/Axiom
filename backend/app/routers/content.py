"""Reviews, pricing and team endpoints."""
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.deps import get_current_user, require_admin
from app.database import get_db
from app.models import PricingPlan, Review, TeamMember, User
from app.schemas.content import PlanOut, ReviewIn, ReviewOut, TeamIn, TeamOut
from app.services.logging_service import log_event

reviews = APIRouter(prefix="/api/reviews", tags=["reviews"])
pricing = APIRouter(prefix="/api/pricing", tags=["pricing"])
team = APIRouter(prefix="/api/team", tags=["team"])


@reviews.get("")
def list_reviews(sort: Literal["newest", "highest"] = "newest", limit: int = Query(20, ge=1, le=100),
                 offset: int = Query(0, ge=0), db: Session = Depends(get_db)):
    vis = Review.is_visible.is_(True)
    stats = select(func.count(Review.id), func.avg(Review.rating))
    count, avg = db.execute(stats.where(vis)).one()
    real_count, real_avg = db.execute(stats.where(vis, Review.is_demo.is_(False))).one()
    dist = {i: 0 for i in range(1, 6)}
    dist.update(dict(db.execute(select(Review.rating, func.count(Review.id)).where(vis).group_by(Review.rating)).all()))
    q = select(Review).where(vis)
    q = q.order_by(Review.rating.desc(), Review.created_at.desc(), Review.id.desc()) if sort == "highest" \
        else q.order_by(Review.created_at.desc(), Review.id.desc())
    rows = db.scalars(q.limit(limit).offset(offset)).all()
    rnd = lambda v: round(float(v), 2) if v is not None else None
    return {"count": count, "average_rating": rnd(avg), "real_count": real_count, "real_average_rating": rnd(real_avg),
            "distribution": {str(k): v for k, v in dist.items()}, "has_more": offset + len(rows) < count,
            "demo_notice": "Reviews marked as demonstration content are samples, not real customer endorsements.",
            "reviews": [ReviewOut.model_validate(r) for r in rows]}


@reviews.post("", response_model=ReviewOut, status_code=201)
def create_review(body: ReviewIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if db.scalar(select(Review).where(Review.user_id == user.id)):
        raise HTTPException(409, "You have already submitted a review")
    r = Review(user_id=user.id, display_name=user.display_name, avatar_url=user.avatar_url,
               rating=body.rating, text=body.text, is_demo=False)  # name always comes from the account
    db.add(r)
    db.commit()
    return r


@pricing.get("")
def get_pricing(db: Session = Depends(get_db)):
    plans = db.scalars(select(PricingPlan).where(PricingPlan.is_active.is_(True))
                       .order_by(PricingPlan.sort_order)).all()
    return {"currency": "USD",
            "placeholder_notice": "Prices are placeholders until business pricing is configured. No payments are processed."
            if any(p.is_placeholder for p in plans) else None,
            "plans": [PlanOut.model_validate(p) for p in plans]}


def _member(db: Session, member_id: int) -> TeamMember:
    m = db.get(TeamMember, member_id)
    if m is None:
        raise HTTPException(404, "Team member not found")
    return m


@team.get("", response_model=list[TeamOut])
def list_team(db: Session = Depends(get_db)):
    return db.scalars(select(TeamMember).order_by(TeamMember.id)).all()


@team.post("", response_model=TeamOut, status_code=201)
def add_member(body: TeamIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    m = TeamMember(**body.model_dump())
    db.add(m)
    db.commit()
    log_event(db, "admin_action", "Team member added", user_id=admin.id, details={"member_id": m.id, "name": m.name})
    return m


@team.put("/{member_id}", response_model=TeamOut)
def update_member(member_id: int, body: TeamIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    m = _member(db, member_id)
    for k, v in body.model_dump().items():
        setattr(m, k, v)
    db.commit()
    log_event(db, "admin_action", "Team member updated", user_id=admin.id, details={"member_id": m.id})
    return m


@team.delete("/{member_id}", status_code=204)
def delete_member(member_id: int, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    m = _member(db, member_id)
    name = m.name
    db.delete(m)
    db.commit()
    log_event(db, "admin_action", "Team member removed", user_id=admin.id, details={"member_id": member_id, "name": name})
