import json

from fastapi.testclient import TestClient

from melodify.server import create_app


def test_client_errors_accept_guests_and_log_only_redacted_fields(tmp_path, caplog):
    client = TestClient(create_app(data_dir=tmp_path, web_dist=tmp_path / "nodist"))
    report = {
        "message": "Failed for private@example.com with Bearer short-secret",
        "stack": "Error\nCookie: private_cookie=value\n at /s/a-short-share-token\n at /bundle.js?token=private_query",
        "route": "/s/[token]",
        "appVersion": "1.3.0",
        "platform": "web",
    }
    response = client.post("/api/client-errors", headers={"Cookie": "unused=header-secret"}, json=report)
    assert response.status_code == 204
    line = next(record.getMessage() for record in caplog.records if record.getMessage().startswith("Client error: "))
    logged = json.loads(line.removeprefix("Client error: "))
    assert logged["message"] == "Failed for [redacted] with [redacted]"
    assert logged["route"] == "/s/[token]"
    assert logged["platform"] == "web"
    for value in ("private_cookie", "a-short-share-token", "private_query", "header-secret"):
        assert value not in caplog.text
    assert client.post("/api/client-errors", json={**report, "email": "other@example.com"}).status_code == 422
    assert "other@example.com" not in caplog.text


def test_client_errors_limit_stream_bytes_and_rate_per_ip(tmp_path, monkeypatch):
    monkeypatch.setenv("MELODIFY_RATE_LIMIT_PER_MIN", "2")
    app = create_app(data_dir=tmp_path, web_dist=tmp_path / "nodist")
    alice = TestClient(app, client=("192.0.2.1", 50000))
    bob = TestClient(app, client=("192.0.2.2", 50000))
    body = {"message": "a", "route": "/", "appVersion": "1.3.0", "platform": "web"}
    encoded = json.dumps(body).encode()
    at_limit = encoded.ljust(8192)
    assert alice.post("/api/client-errors", content=at_limit).status_code == 204
    assert alice.post("/api/client-errors", content=iter([at_limit, b" "])).status_code == 413
    response = alice.post("/api/client-errors", json=body)
    assert response.status_code == 429
    assert response.headers["Retry-After"] == "60"
    assert bob.post("/api/client-errors", json=body).status_code == 204
