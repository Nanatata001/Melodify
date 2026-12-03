from test_web_session import login, setup


def test_storage_identity_requires_web_session_digest_and_uses_stable_owner(tmp_path, monkeypatch):
    client = setup(tmp_path, monkeypatch)
    first = login(client)
    digest = first.json()["session_id"]
    assert client.get("/api/auth/storage-identity").status_code == 401
    assert client.get("/api/auth/storage-identity", headers={"X-Melodify-Session": "bad"}).status_code == 401
    res = client.get("/api/auth/storage-identity", headers={"X-Melodify-Session": digest})
    assert res.json() == {"owner": "google:111", "kind": "cookie"}
    assert res.headers["cache-control"] == "no-store"
    renamed = login(client, "renamed")
    res = client.get("/api/auth/storage-identity", headers={"X-Melodify-Session": renamed.json()["session_id"]})
    assert res.json()["owner"] == "google:111"
    different = login(client, "different")
    res = client.get("/api/auth/storage-identity", headers={"X-Melodify-Session": different.json()["session_id"]})
    assert res.json()["owner"] == "google:222"


def test_storage_identity_supports_native_session_not_raw_google_token(tmp_path, monkeypatch):
    client = setup(tmp_path, monkeypatch)
    assert client.get("/api/auth/storage-identity", headers={"Authorization": "Bearer judge"}).status_code == 401
    login_response = client.post('/api/auth/native/session', json={'credential': 'judge', 'remember': True})
    token = login_response.json()["token"]
    headers = {"Authorization": f"Bearer {token}"}
    assert client.get("/api/auth/storage-identity", headers=headers).json() == {"owner": "google:111", "kind": "native"}
    assert client.delete('/api/auth/native/session', headers=headers).status_code == 204
    assert client.get("/api/auth/storage-identity", headers=headers).status_code == 401
