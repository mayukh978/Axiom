import pytest
from sqlalchemy import select

from app.core.create_admin import create_admin
from app.core.seed import seed_defaults
from app.models import PricingPlan, Review, User


def test_create_admin_requires_credentials(db):
    with pytest.raises(ValueError):
        create_admin(db, "", "")
    with pytest.raises(ValueError):
        create_admin(db, "root@mathmail.org", "short")


def test_create_admin_idempotent(db):
    assert create_admin(db, "root@mathmail.org", "a-long-secure-pass") == "created"
    assert create_admin(db, "root@mathmail.org", "a-long-secure-pass") == "exists"
    u = db.scalar(select(User))
    assert u.role == "admin" and u.password_hash.startswith("$argon2")


def test_seed_idempotent_and_flagged(db):
    seed_defaults(db); seed_defaults(db)
    plans = db.scalars(select(PricingPlan)).all()
    assert len(plans) == 3 and all(p.is_placeholder for p in plans)
    assert all(r.is_demo for r in db.scalars(select(Review)))
