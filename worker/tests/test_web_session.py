from types import SimpleNamespace

from fastapi.testclient import TestClient

import melodify.server as server
import melodify.web_session as session


ORIGIN = "https://app.example.test"
HEADERS = {"Origin": ORIGIN}


def setup(tmp_path, monkeypatch):
    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "test-client")
    monkeypatch.setenv("MELODIFY_ALLOWED_DOMAIN", "*")
    monkeypatch.setenv("MELODIFY_CORS_ORIGINS", ORIGIN)
    claims = {
        "judge": {"sub": "111", "email": "judge@example.org", "email_verified": True,
                  "name": "Melodify Judge", "picture": "https://lh3.googleusercontent.com/avatar"},
        "renamed": {"sub": "111", "email": "new@example.org", "email_verified": True},
        "different": {"sub": "222", "email": "judge@example.org", "email_verified": True},
        "unverified": {"sub": "333", "email": "judge@example.org", "email_verified": False},
    }
    monkeypatch.setattr(server, "verify_google_claims", lambda token, *_: claims[token])
    client = TestClient(server.create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "no-web"),
                        base_url="https://api.example.test")
    return client


def login(client, credential="judge", remember=False):
    return client.post("/api/auth/session", headers=HEADERS, json={"credential": credential, "remember": remember})


def test_external_google_account_gets_opt_in_cookie_and_logout_preserves_projects(tmp_path, monkeypatch):
    client = setup(tmp_path, monkeypatch)
    assert login(client, "unverified").status_code == 401
    response = login(client, remember=True)
    assert response.json()["email"] == "judge@example.org"
    assert response.json()["name"] == "Melodify Judge"
    assert response.json()["picture"] == "https://lh3.googleusercontent.com/avatar"
    assert client.get("/api/auth/me").json() == response.json()
    first_session = {**HEADERS, "X-Melodify-Session": response.json()["session_id"]}
    cookie = response.headers["set-cookie"]
    for attribute in ("HttpOnly", "Secure", "SameSite=lax", "Max-Age=2592000"):
        assert attribute in cookie
    assert client.post("/api/projects", json={"name": "Test"}, headers=first_session).status_code == 201
    assert client.delete("/api/auth/session", headers={"Origin": "https://untrusted.test"}).status_code == 403
    assert client.delete("/api/auth/session", headers=first_session).status_code == 204
    assert client.get("/api/auth/me").status_code == 401
    different = login(client, "different")
    assert different.status_code == 200
    assert client.get("/api/projects", headers=first_session).status_code == 401
    assert client.get("/api/projects", headers={"X-Melodify-Session": different.json()["session_id"]}).json() == []
    renamed = login(client, "renamed")
    assert renamed.json()["email"] == "new@example.org"
    assert client.get("/api/projects", headers={"X-Melodify-Session": renamed.json()["session_id"]}).json()[0]["name"] == "Test"


def test_expiry_and_browser_session_cookie(tmp_path, monkeypatch):
    client = setup(tmp_path, monkeypatch)
    now = 1000
    monkeypatch.setattr(session, "time", SimpleNamespace(time=lambda: now))
    response = login(client)
    assert response.status_code == 200
    assert "Max-Age" not in response.headers["set-cookie"]
    assert client.get("/api/auth/me").status_code == 200
    now += session.BROWSER_SECONDS
    assert client.get("/api/auth/me").status_code == 401
    assert login(client, remember=True).status_code == 200
    now += session.REMEMBER_SECONDS - 1
    assert client.get("/api/auth/me").status_code == 200
    now += 1
    assert client.get("/api/auth/me").status_code == 401
