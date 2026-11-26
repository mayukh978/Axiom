
from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.deps import get_current_user
from app.database import get_db
from app.models import PricingPlan, User, UserSubscription
from app.schemas.content import CheckoutIn
from app.services.logging_service import log_event
from app.services.payments import PaymentsNotConfigured, get_payment_provider
from app.utils.timeutil import utcnow

router = APIRouter(prefix="/api/billing", tags=["billing"])


def _active(db: Session, user: User) -> UserSubscription | None:
    return db.scalar(select(UserSubscription).where(UserSubscription.user_id == user.id, UserSubscription.status == "active")
                     .order_by(UserSubscription.started_at.desc(), UserSubscription.id.desc()))


@router.get("/subscription")
def my_subscription(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    sub = _active(db, user)
    if sub is None:  # everyone is on the free plan unless they hold an active subscription
        return {"plan_slug": "free", "billing_period": None, "status": "active", "is_default": True}
    plan = db.get(PricingPlan, sub.plan_id)
    return {"plan_slug": plan.slug, "billing_period": sub.billing_period, "status": sub.status, "is_default": False}


@router.post("/checkout")
def checkout(body: CheckoutIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    plan = db.scalar(select(PricingPlan).where(PricingPlan.slug == body.plan_slug, PricingPlan.is_active.is_(True)))
    if plan is None:
        raise HTTPException(404, "Plan not found")
    ip = request.client.host if request.client else None

    if plan.monthly_price_cents == 0 and plan.yearly_price_cents == 0:  # free: no payment needed
        current = _active(db, user)
        if current and current.plan_id == plan.id:
            return {"status": "already_active", "plan_slug": plan.slug}
        for s in db.scalars(select(UserSubscription).where(UserSubscription.user_id == user.id, UserSubscription.status == "active")):
            s.status, s.ends_at = "cancelled", utcnow()
        db.add(UserSubscription(user_id=user.id, plan_id=plan.id, billing_period=body.billing_period))
        db.commit()
        log_event(db, "billing", f"Switched to plan {plan.slug}", user_id=user.id, ip=ip)
        return {"status": "activated", "plan_slug": plan.slug}

    try:
        url = get_payment_provider().create_checkout(user, plan, body.billing_period)
    except PaymentsNotConfigured:
        raise HTTPException(501, "Billing is not configured on this server yet. Displayed prices are placeholders.")
    if not url.startswith("https://"):
        raise HTTPException(502, "The payment provider returned an invalid checkout address")
    log_event(db, "billing", f"Checkout started for {plan.slug}", user_id=user.id, ip=ip)
    return {"status": "checkout", "checkout_url": url}
