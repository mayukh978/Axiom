from sqlalchemy import select

from app.core.seed import seed_defaults
from app.models import SystemLog, User
from tests.conftest import make_client, register


def admin_client(db):
    c = make_client()
    register(c, email="root@mathmail.org", name="Root")
    u = db.scalar(select(User).where(User.email == "root@mathmail.org"))
    u.role = "admin"
    db.commit()
    return c


def test_pricing_has_three_labelled_placeholder_plans(client, db):
    seed_defaults(db)
    j = client.get("/api/pricing").json()
    assert [p["slug"] for p in j["plans"]] == ["free", "pro", "enterprise"]
    assert j["placeholder_notice"] and all(p["is_placeholder"] for p in j["plans"])
    assert sum(p["is_recommended"] for p in j["plans"]) == 1


def test_reviews_listing_sorting_and_demo_labelling(client, db):
    seed_defaults(db)
    j = client.get("/api/reviews").json()
    assert j["count"] == 4 and j["real_count"] == 0 and j["real_average_rating"] is None
    assert all(r["is_demo"] for r in j["reviews"]) and j["average_rating"] == 4.25
    dates = [r["created_at"] for r in j["reviews"]]
    assert dates == sorted(dates, reverse=True)
    top = client.get("/api/reviews", params={"sort": "highest"}).json()["reviews"]
    assert [r["rating"] for r in top] == sorted((r["rating"] for r in top), reverse=True)
    assert client.get("/api/reviews", params={"sort": "bogus"}).status_code == 422


def test_review_submission_rules(client, db):
    seed_defaults(db)
    body = {"rating": 5, "text": "Works really well for my coursework."}
    assert client.post("/api/reviews", json=body).status_code == 401
    register(client, name="Alice")
    assert client.post("/api/reviews", json={**body, "rating": 6}).status_code == 422
    assert client.post("/api/reviews", json={**body, "text": "short"}).status_code == 422
    r = client.post("/api/reviews", json={**body, "display_name": "Impostor"})
    assert r.status_code == 201 and r.json()["display_name"] == "Alice" and r.json()["is_demo"] is False
    assert client.post("/api/reviews", json=body).status_code == 409
    j = client.get("/api/reviews").json()
    assert j["real_count"] == 1 and j["real_average_rating"] == 5


def test_team_empty_by_default_and_admin_only_mutations(client, db):
    assert client.get("/api/team").json() == []
    member = {"name": "Ada", "role_title": "Engineer", "bio": "Builds things"}
    assert client.post("/api/team", json=member).status_code == 401
    register(client)
    assert client.post("/api/team", json=member).status_code == 403
    admin = admin_client(db)
    r = admin.post("/api/team", json={**member, "social_links": {"github": "https://github.com/ada"}})
    assert r.status_code == 201
    mid = r.json()["id"]
    assert client.put(f"/api/team/{mid}", json=member).status_code == 403
    assert client.delete(f"/api/team/{mid}").status_code == 403
    assert admin.put(f"/api/team/{mid}", json={**member, "name": "Ada L."}).json()["name"] == "Ada L."
    assert [m["name"] for m in client.get("/api/team").json()] == ["Ada L."]
    assert admin.delete(f"/api/team/{mid}").status_code == 204
    assert client.get("/api/team").json() == [] and admin.delete(f"/api/team/{mid}").status_code == 404
    actions = db.scalars(select(SystemLog).where(SystemLog.event_type == "admin_action")).all()
    assert len(actions) == 3


def test_team_rejects_unsafe_urls(db):
    admin = admin_client(db)
    base = {"name": "X", "role_title": "Y"}
    assert admin.post("/api/team", json={**base, "image_url": "javascript:alert(1)"}).status_code == 422
    assert admin.post("/api/team", json={**base, "social_links": {"github": "javascript:alert(1)"}}).status_code == 422
    assert admin.post("/api/team", json={**base, "social_links": {"myspace": "https://x.org"}}).status_code == 422
    assert admin.post("/api/team", json={**base, "image_url": "/assets/images/ada.png"}).status_code == 201


def test_review_pagination_and_sql_statistics(client, db):
    seed_defaults(db)
    j = client.get("/api/reviews", params={"limit": 2}).json()
    assert len(j["reviews"]) == 2 and j["count"] == 4 and j["has_more"] is True
    rest = client.get("/api/reviews", params={"limit": 2, "offset": 2}).json()
    assert len(rest["reviews"]) == 2 and rest["has_more"] is False
    ids = [r["id"] for r in j["reviews"] + rest["reviews"]]
    assert len(set(ids)) == 4, "pages must not overlap"
    assert sum(j["distribution"].values()) == 4 and j["distribution"]["5"] == 2 and j["distribution"]["1"] == 0
    assert client.get("/api/reviews", params={"limit": 1000}).status_code == 422
    assert client.get("/api/reviews", params={"offset": -1}).status_code == 422
