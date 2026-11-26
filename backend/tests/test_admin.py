import pytest
from sqlalchemy import select

from app.core.seed import seed_defaults
from app.models import Message, PricingPlan, Review, SystemLog, User
from tests.conftest import PW, make_client, register

ALL = [
    ("GET", "/api/admin/dashboard", None), ("GET", "/api/admin/system", None), ("GET", "/api/admin/users", None),
    ("GET", "/api/admin/users/1", None), ("PUT", "/api/admin/users/1", {"is_active": True}), ("GET", "/api/admin/conversations", None),
    ("GET", "/api/admin/messages", None), ("POST", "/api/admin/messages/1/reveal", {"reason": "investigating abuse report"}),
    ("GET", "/api/admin/logs", None), ("GET", "/api/admin/model-executions", None), ("GET", "/api/admin/reviews", None),
    ("PUT", "/api/admin/reviews/1", {"is_visible": False}), ("DELETE", "/api/admin/reviews/1", None), ("GET", "/api/admin/pricing", None),
    ("PUT", "/api/admin/pricing/free", {"name": "Free"}), ("POST", "/api/admin/team", {"name": "A", "role_title": "B"}),
    ("DELETE", "/api/admin/team/1", None),
]


def make_admin(db, email="root@mathmail.org"):
    c = make_client()
    register(c, email=email, name="Root")
    u = db.scalar(select(User).where(User.email == email)); u.role = "admin"; db.commit()
    return c


@pytest.mark.parametrize("method,path,body", ALL)
def test_every_admin_endpoint_enforces_roles_on_the_backend(client, db, method, path, body):
    seed_defaults(db)
    assert client.request(method, path, json=body).status_code == 401                    # anonymous
    register(client)
    assert client.request(method, path, json=body).status_code == 403                    # regular user
    assert make_admin(db, "a@mathmail.org").request(method, path, json=body).status_code != 403  # admin passes the gate


def test_dashboard_counts_and_recent_activity(client, db):
    seed_defaults(db)
    admin = make_admin(db)
    register(client, email="u1@mathmail.org", name="U1")
    client.post("/api/chat", json={"message": "hello"})
    j = admin.get("/api/admin/dashboard").json()
    assert j["totals"]["users"] == 2 and j["totals"]["admins"] == 1 and j["totals"]["conversations"] == 1 and j["totals"]["messages"] == 2
    assert j["last_24h"]["register"] == 2 and j["recent_activity"] and j["status"]["llm_configured"] is False


def test_user_listing_search_and_detail(client, db):
    admin = make_admin(db)
    register(client, email="zoe@mathmail.org", name="Zoe Q")
    client.post("/api/chat", json={"message": "hi"})
    assert [u["email"] for u in admin.get("/api/admin/users", params={"q": "zoe"}).json()["items"]] == ["zoe@mathmail.org"]
    assert admin.get("/api/admin/users", params={"role": "admin"}).json()["total"] == 1
    zid = admin.get("/api/admin/users", params={"q": "zoe"}).json()["items"][0]["id"]
    d = admin.get(f"/api/admin/users/{zid}").json()
    assert d["counts"] == {"conversations": 1, "messages": 2, "model_executions": 0} and "password_hash" not in d
    assert admin.get("/api/admin/users/9999").status_code == 404


def test_role_change_deactivation_and_safeguards(client, db):
    admin = make_admin(db)
    register(client, email="bob@mathmail.org", name="Bob")
    bob = db.scalar(select(User).where(User.email == "bob@mathmail.org"))
    me = db.scalar(select(User).where(User.email == "root@mathmail.org"))
    assert admin.put(f"/api/admin/users/{bob.id}", json={"is_active": False}).json()["is_active"] is False
    assert client.get("/api/auth/me").status_code == 401, "deactivated users lose access immediately"
    assert admin.put(f"/api/admin/users/{me.id}", json={"role": "user"}).status_code == 400, "cannot demote yourself"
    assert admin.put(f"/api/admin/users/{me.id}", json={"is_active": False}).status_code == 400
    assert admin.put(f"/api/admin/users/{bob.id}", json={}).status_code == 422
    assert admin.put(f"/api/admin/users/{bob.id}", json={"role": "superuser"}).status_code == 422
    assert admin.put(f"/api/admin/users/{bob.id}", json={"role": "admin", "is_active": True}).json()["role"] == "admin"
    other = db.scalar(select(User).where(User.email == "bob@mathmail.org"))
    # with two admins, one may demote the other; the last admin can never be removed
    assert admin.put(f"/api/admin/users/{other.id}", json={"role": "user"}).status_code == 200
    log = db.scalars(select(SystemLog).where(SystemLog.event_type == "admin_action")).all()
    assert len(log) >= 3 and all("password" not in str(l.details) for l in log)


def test_last_admin_cannot_be_removed(db):
    a1 = make_admin(db, "a1@mathmail.org")
    a2 = make_admin(db, "a2@mathmail.org")
    ids = {u.email: u.id for u in db.scalars(select(User))}
    assert a1.put(f"/api/admin/users/{ids['a2@mathmail.org']}", json={"is_active": False}).status_code == 200
    # a1 is now the only active admin; a2 (deactivated) can no longer act, and a1 cannot remove self
    assert a1.put(f"/api/admin/users/{ids['a1@mathmail.org']}", json={"role": "user"}).status_code == 400


def test_chat_monitoring_never_exposes_content_without_audited_reveal(client, db):
    admin = make_admin(db)
    register(client, email="eve@mathmail.org", name="Eve")
    secret = "my-private-medical-question-12345"
    client.post("/api/chat", json={"message": secret})
    convs = admin.get("/api/admin/conversations").json()
    assert convs["items"][0]["message_count"] == 2 and convs["items"][0]["user_email"] == "eve@mathmail.org"
    assert secret not in admin.get("/api/admin/conversations").text
    assert "title" not in convs["items"][0], "titles are derived from message text, so they are hidden too"
    assert admin.get("/api/admin/conversations", params={"q": "private-medical"}).json()["total"] == 0, "content/title is not searchable"
    assert admin.get("/api/admin/conversations", params={"q": "eve@"}).json()["total"] == 1
    msgs = admin.get("/api/admin/messages", params={"user_id": convs["items"][0]["user_id"]}).json()
    assert msgs["total"] == 2 and secret not in str(msgs) and all("content" not in m and m["chars"] > 0 for m in msgs["items"])
    mid = msgs["items"][-1]["id"]
    assert admin.post(f"/api/admin/messages/{mid}/reveal", json={"reason": "short"}).status_code == 422
    assert admin.post(f"/api/admin/messages/{mid}/reveal", json={}).status_code == 422
    r = admin.post(f"/api/admin/messages/{mid}/reveal", json={"reason": "Abuse report #42 from another user"})
    assert r.status_code == 200 and r.json()["content"] == secret and "audit log" in r.json()["notice"]
    audit = db.scalars(select(SystemLog).where(SystemLog.message == "Private message content accessed")).all()
    assert len(audit) == 1 and audit[0].details["reason"].startswith("Abuse report") and audit[0].details["message_id"] == mid
    assert secret not in str(audit[0].details), "the content itself is never written to the log"
    assert admin.post("/api/admin/messages/99999/reveal", json={"reason": "valid reason here"}).status_code == 404


def test_message_filters_by_date_role_and_user(client, db):
    admin = make_admin(db)
    register(client, email="d@mathmail.org", name="D")
    client.post("/api/chat", json={"message": "one"})
    assert admin.get("/api/admin/messages", params={"role": "user"}).json()["total"] == 1
    today = db.scalar(select(Message.created_at).limit(1)).date().isoformat()
    assert admin.get("/api/admin/messages", params={"date_from": today, "date_to": today}).json()["total"] == 2
    assert admin.get("/api/admin/messages", params={"date_from": "2999-01-01"}).json()["total"] == 0
    assert admin.get("/api/admin/messages", params={"date_to": "2000-01-01"}).json()["total"] == 0
    assert admin.get("/api/admin/messages", params={"date_from": "not-a-date"}).status_code == 422


def test_logs_show_failed_logins_without_secrets_and_support_filters(client, db):
    admin = make_admin(db)
    register(client, email="v@mathmail.org", name="V")
    make_client().post("/api/auth/login", json={"email": "v@mathmail.org", "password": "wrong-pass-123"})
    j = admin.get("/api/admin/logs", params={"event_type": "login_failed"}).json()
    assert j["total"] == 1 and j["items"][0]["level"] == "warning" and "wrong-pass-123" not in str(j)
    assert admin.get("/api/admin/logs", params={"level": "warning"}).json()["total"] >= 1
    assert admin.get("/api/admin/logs", params={"q": "registered"}).json()["total"] >= 2
    assert admin.get("/api/admin/logs", params={"level": "fatal"}).status_code == 422


def test_model_execution_monitoring_filters(client, db):
    admin = make_admin(db)
    register(client, email="m@mathmail.org", name="M")
    ok = {"data": {"x": list(range(20)), "y": [2.0 * i for i in range(20)]}, "feature_columns": ["x"], "target_column": "y"}
    client.post("/api/models/linear-regression", json=ok)
    client.post("/api/models/linear-regression", json={**ok, "feature_columns": ["zz"]})
    j = admin.get("/api/admin/model-executions").json()
    assert j["total"] == 2 and {x["status"] for x in j["items"]} == {"success", "error"}
    assert admin.get("/api/admin/model-executions", params={"status": "error"}).json()["total"] == 1
    assert admin.get("/api/admin/model-executions", params={"model_type": "svr"}).json()["total"] == 0


def test_review_moderation_and_deletion_reflect_publicly(client, db):
    seed_defaults(db)
    admin = make_admin(db)
    rid = admin.get("/api/admin/reviews").json()["items"][0]["id"]
    assert admin.put(f"/api/admin/reviews/{rid}", json={"is_visible": False}).status_code == 200
    assert client.get("/api/reviews").json()["count"] == 3
    assert admin.get("/api/admin/reviews").json()["total"] == 4, "admins still see hidden reviews"
    assert admin.delete(f"/api/admin/reviews/{rid}").status_code == 204
    assert admin.delete(f"/api/admin/reviews/{rid}").status_code == 404
    assert db.query(Review).count() == 3


def test_pricing_management_validation_and_public_effect(client, db):
    seed_defaults(db)
    admin = make_admin(db)
    r = admin.put("/api/admin/pricing/pro", json={"monthly_price_cents": 2500, "yearly_price_cents": 24000, "is_placeholder": False,
                                                   "features": ["Everything in Free", "Priority queue"], "limits": {"model_runs_per_day": 750}})
    assert r.status_code == 200
    pro = [p for p in client.get("/api/pricing").json()["plans"] if p["slug"] == "pro"][0]
    assert pro["monthly_price_cents"] == 2500 and pro["limits"]["model_runs_per_day"] == 750 and pro["is_placeholder"] is False
    assert admin.put("/api/admin/pricing/enterprise", json={"is_recommended": True}).status_code == 200
    rec = [p["slug"] for p in admin.get("/api/admin/pricing").json()["plans"] if p["is_recommended"]]
    assert rec == ["enterprise"], "only one recommended plan"
    for bad in ({"monthly_price_cents": -1}, {"limits": {"bogus": 1}}, {"limits": {"model_runs_per_day": "many"}},
                {"limits": {"allowed_models": ["nope"]}}, {"features": [""]}, {"unknown": 1}):
        assert admin.put("/api/admin/pricing/pro", json=bad).status_code == 422, bad
    assert admin.put("/api/admin/pricing/free", json={"is_active": False}).status_code == 400
    assert admin.put("/api/admin/pricing/free", json={"monthly_price_cents": 500}).status_code == 400
    assert admin.put("/api/admin/pricing/nope", json={"name": "x"}).status_code == 404
    hidden = admin.put("/api/admin/pricing/enterprise", json={"is_active": False})
    assert hidden.status_code == 200 and [p["slug"] for p in client.get("/api/pricing").json()["plans"]] == ["free", "pro"]


def test_admin_team_endpoints_and_system_health(client, db):
    admin = make_admin(db)
    r = admin.post("/api/admin/team", json={"name": "Ada", "role_title": "Engineer"})
    assert r.status_code == 201 and client.get("/api/team").json()[0]["name"] == "Ada"
    assert admin.delete(f"/api/admin/team/{r.json()['id']}").status_code == 204
    s = admin.get("/api/admin/system").json()
    assert s["status"] == "ok" and s["database"]["ok"] and set(s["database"]["tables"]) >= {"users", "messages", "system_logs"}
    assert s["llm_provider"]["configured"] is False and s["versions"]["scikit-learn"]
    assert "jwt" not in str(s).lower() and "secret" not in str(s).lower()
