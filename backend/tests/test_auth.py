from sqlalchemy import select

from app.core.deps import require_admin
from app.main import app
from app.models import SystemLog, User
from tests.conftest import PW, make_client, register


def test_register_hashes_password_and_sets_httponly_cookie(client, db):
    r = register(client)
    assert r.status_code == 201
    assert "password" not in r.json()
    assert "httponly" in r.headers["set-cookie"].lower()
    u = db.scalar(select(User))
    assert u.password_hash.startswith("$argon2") and PW not in u.password_hash
    assert u.role == "user"


def test_duplicate_email_and_weak_password(client):
    register(client)
    assert register(client, email="ALICE@mathmail.org").status_code == 409
    assert register(client, email="b@mathmail.org", password="short").status_code == 422


def test_validation_error_does_not_echo_password(client):
    r = client.post("/api/auth/register", json={"email": "bad", "password": "secretvalue99", "display_name": "x"})
    assert r.status_code == 422 and "secretvalue99" not in r.text


def test_login_me_logout(client):
    register(client)
    c = make_client()
    assert c.get("/api/auth/me").status_code == 401
    assert c.post("/api/auth/login", json={"email": "alice@mathmail.org", "password": PW}).status_code == 200
    assert c.get("/api/auth/me").json()["email"] == "alice@mathmail.org"
    assert c.post("/api/auth/logout").status_code == 204
    assert c.get("/api/auth/me").status_code == 401


def test_wrong_password_and_unknown_email_look_identical(client):
    register(client)
    a = make_client().post("/api/auth/login", json={"email": "alice@mathmail.org", "password": "wrong-wrong-1"})
    b = make_client().post("/api/auth/login", json={"email": "nobody@mathmail.org", "password": "wrong-wrong-1"})
    assert a.status_code == b.status_code == 401 and a.json() == b.json()


def test_lockout_after_repeated_failures(client, db):
    register(client)
    c = make_client()
    for _ in range(5):
        assert c.post("/api/auth/login", json={"email": "alice@mathmail.org", "password": "nope-nope-1"}).status_code == 401
    r = c.post("/api/auth/login", json={"email": "alice@mathmail.org", "password": PW})
    assert r.status_code == 429  # even the correct password is refused while locked
    assert db.scalars(select(SystemLog).where(SystemLog.event_type == "login_failed")).all()


def test_deactivated_user_loses_access_immediately(client, db):
    register(client)
    u = db.scalar(select(User))
    u.is_active = False
    db.commit()
    assert client.get("/api/auth/me").status_code == 401


def test_logs_never_contain_password(client, db):
    register(client)
    make_client().post("/api/auth/login", json={"email": "alice@mathmail.org", "password": "nope-nope-1"})
    assert all("nope-nope-1" not in (l.message + str(l.details)) for l in db.scalars(select(SystemLog)))


def test_require_admin_enforced_on_backend(client, db):
    from fastapi import Depends
    app.add_api_route("/api/_t/admin", lambda: {"ok": True}, dependencies=[Depends(require_admin)])
    app.router.routes.insert(0, app.router.routes.pop())  # must precede the static-files mount at "/"
    assert client.get("/api/_t/admin").status_code == 401
    register(client)
    assert client.get("/api/_t/admin").status_code == 403
    u = db.scalar(select(User))
    u.role = "admin"
    db.commit()
    assert client.get("/api/_t/admin").status_code == 200
