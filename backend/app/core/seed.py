"""Idempotent default data. Prices and reviews are labelled placeholders/demo content."""
from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import PricingPlan, Review
from app.utils.timeutil import utcnow

PLANS = [
    dict(slug="free", name="Free", monthly_price_cents=0, yearly_price_cents=0, sort_order=1,
         features=["Basic mathematical models", "Limited model executions", "Basic chat functionality"],
         limits={"model_runs_per_day": 20}),
    dict(slug="pro", name="Pro", monthly_price_cents=1500, yearly_price_cents=14400, sort_order=2,
         is_recommended=True,
         features=["Advanced mathematical models", "Increased execution limits",
                   "Advanced statistical analysis", "Model history", "More computational resources"],
         limits={"model_runs_per_day": 500}),
    dict(slug="enterprise", name="Enterprise", monthly_price_cents=4900, yearly_price_cents=47040,
         sort_order=3,
         features=["Higher usage limits", "Advanced analytics", "Dedicated support", "Custom integrations"],
         limits={"model_runs_per_day": 10000}),
]

DEMO_REVIEWS = [
    ("Demo Reviewer A", 5, "Sample testimonial: clear model explanations and clean charts."),
    ("Demo Reviewer B", 4, "Sample testimonial: handy for quickly comparing regression models."),
    ("Demo Reviewer C", 5, "Sample testimonial: CSV upload and metrics worked as expected."),
    ("Demo Reviewer D", 3, "Sample testimonial: good start, would like more model options."),
]


def seed_defaults(db: Session) -> None:
    if not db.scalar(select(func.count(PricingPlan.id))):
        db.add_all(PricingPlan(is_placeholder=True, **p) for p in PLANS)
    if not db.scalar(select(func.count(Review.id))):
        now = utcnow()
        db.add_all(Review(display_name=n, rating=r, text=t, is_demo=True,
                          created_at=now - timedelta(days=i * 9 + 2))
                   for i, (n, r, t) in enumerate(DEMO_REVIEWS))
    db.commit()
