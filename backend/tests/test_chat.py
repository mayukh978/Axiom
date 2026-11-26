from tests.conftest import make_client, register


def test_chat_requires_auth(client):
    assert client.post("/api/chat", json={"message": "hi"}).status_code == 401
    assert client.get("/api/chat/conversations").status_code == 401


def test_chat_flow_and_honest_null_provider(client):
    register(client)
    r = client.post("/api/chat", json={"message": "What is PCA?"})
    assert r.status_code == 200
    d = r.json()
    assert d["llm_configured"] is False
    assert "No AI language model is configured" in d["assistant_message"]["content"]
    cid = d["conversation"]["id"]
    client.post("/api/chat", json={"conversation_id": cid, "message": "And SVR?"})
    detail = client.get(f"/api/chat/conversations/{cid}").json()
    assert [m["role"] for m in detail["messages"]] == ["user", "assistant", "user", "assistant"]
    assert len(client.get("/api/chat/conversations").json()) == 1


def test_search_and_delete(client):
    register(client)
    a = client.post("/api/chat", json={"message": "alpha topic"}).json()["conversation"]["id"]
    client.post("/api/chat", json={"message": "beta topic"})
    assert [c["id"] for c in client.get("/api/chat/conversations", params={"q": "alpha"}).json()] == [a]
    assert client.delete(f"/api/chat/conversations/{a}").status_code == 204
    assert client.get(f"/api/chat/conversations/{a}").status_code == 404


def test_users_cannot_access_each_others_conversations(client):
    register(client)
    cid = client.post("/api/chat", json={"message": "private"}).json()["conversation"]["id"]
    other = make_client()
    register(other, email="bob@mathmail.org", name="Bob")
    assert other.get(f"/api/chat/conversations/{cid}").status_code == 404
    assert other.delete(f"/api/chat/conversations/{cid}").status_code == 404
    assert other.post("/api/chat", json={"conversation_id": cid, "message": "hijack"}).status_code == 404
    assert other.get("/api/chat/conversations").json() == []


def test_empty_message_rejected(client):
    register(client)
    assert client.post("/api/chat", json={"message": "   "}).status_code == 422


def test_provider_receives_each_turn_exactly_once(client, monkeypatch):
    from app.services import llm
    seen = []

    class Rec(llm.LLMProvider):
        name = "rec"
        def generate(self, messages):
            seen.append([(m.role, m.content) for m in messages])
            return "ok"

    llm.register_provider("rec", Rec)
    monkeypatch.setenv("LLM_PROVIDER", "rec")
    from app.core.config import get_settings
    get_settings.cache_clear()
    try:
        register(client)
        cid = client.post("/api/chat", json={"message": "one"}).json()["conversation"]["id"]
        client.post("/api/chat", json={"conversation_id": cid, "message": "two"})
    finally:
        monkeypatch.delenv("LLM_PROVIDER"); get_settings.cache_clear()
    assert seen[0] == [("user", "one")]
    assert seen[1] == [("user", "one"), ("assistant", "ok"), ("user", "two")]
