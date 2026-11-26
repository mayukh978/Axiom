from sqlalchemy import select

from app.core.seed import seed_defaults
from app.models import PricingPlan, UserSubscription
from app.services import payments
from app.services.model_service import plan_limits
from tests.conftest import register


def setup(client, db):
    seed_defaults(db)
    register(client)


def test_billing_requires_auth(client, db):
    seed_defaults(db)
    assert client.get("/api/billing/subscription").status_code == 401
    assert client.post("/api/billing/checkout", json={"plan_slug": "free"}).status_code == 401


def test_default_subscription_is_free(client, db):
    setup(client, db)
    j = client.get("/api/billing/subscription").json()
    assert j["plan_slug"] == "free" and j["is_default"] is True


def test_free_plan_activation_is_idempotent_and_recorded(client, db):
    setup(client, db)
    r = client.post("/api/billing/checkout", json={"plan_slug": "free", "billing_period": "yearly"})
    assert r.status_code == 200 and r.json()["status"] == "activated"
    assert client.post("/api/billing/checkout", json={"plan_slug": "free"}).json()["status"] == "already_active"
    assert db.query(UserSubscription).filter_by(status="active").count() == 1
    assert client.get("/api/billing/subscription").json()["is_default"] is False


def test_paid_plans_are_not_purchasable_without_a_provider(client, db):
    setup(client, db)
    r = client.post("/api/billing/checkout", json={"plan_slug": "pro", "billing_period": "monthly"})
    assert r.status_code == 501 and "not configured" in r.json()["error"]["message"]
    assert db.query(UserSubscription).count() == 0, "no subscription may be created without payment"


def test_checkout_validation(client, db):
    setup(client, db)
    assert client.post("/api/billing/checkout", json={"plan_slug": "nope"}).status_code == 404
    assert client.post("/api/billing/checkout", json={"plan_slug": "pro", "billing_period": "weekly"}).status_code == 422
    assert client.post("/api/billing/checkout", json={"plan_slug": "../x"}).status_code == 422


def test_inactive_plan_cannot_be_chosen(client, db):
    setup(client, db)
    db.scalar(select(PricingPlan).where(PricingPlan.slug == "free")).is_active = False
    db.commit()
    assert client.post("/api/billing/checkout", json={"plan_slug": "free"}).status_code == 404


def test_pluggable_provider_returns_checkout_url_and_rejects_unsafe_urls(client, db, monkeypatch):
    setup(client, db)
    from app.core.config import get_settings

    class Fake(payments.PaymentProvider):
        name = "fake"
        url = "https://pay.example.test/session/1"
        def create_checkout(self, user, plan, period):
            return Fake.url

    payments.register_payment_provider("fake", Fake)
    monkeypatch.setenv("PAYMENT_PROVIDER", "fake"); get_settings.cache_clear()
    try:
        r = client.post("/api/billing/checkout", json={"plan_slug": "pro"})
        assert r.status_code == 200 and r.json()["checkout_url"] == Fake.url
        Fake.url = "javascript:alert(1)"
        assert client.post("/api/billing/checkout", json={"plan_slug": "pro"}).status_code == 502
    finally:
        monkeypatch.delenv("PAYMENT_PROVIDER"); get_settings.cache_clear()


def test_active_subscription_drives_quota_limits(client, db):
    setup(client, db)
    from app.models import User
    user = db.scalar(select(User))
    assert plan_limits(db, user)["model_runs_per_day"] == 20
    pro = db.scalar(select(PricingPlan).where(PricingPlan.slug == "pro"))
    db.add(UserSubscription(user_id=user.id, plan_id=pro.id)); db.commit()
    assert plan_limits(db, user)["model_runs_per_day"] == 500
