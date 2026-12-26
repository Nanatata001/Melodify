from __future__ import annotations

import datetime as dt
import json
import sys
import threading

import pytest
from fastapi.testclient import TestClient

import melodify.server as server
from melodify.jobs import JobQueue
from melodify.server import Store, create_app, _email_from_google_claims


def _job_values(owner: str, sha: str, cache_key: str, *, store_audio: bool = True, keep_days: int = 30):
    return {
        "filename": "clip.wav", "sha": sha, "ext": ".wav", "start_s": 0.0, "end_s": 10.0,
        "instrument": "phin", "lai": "yai", "tuning": None, "cache_key": cache_key,
        "owner_email": owner, "keep_audio_days": keep_days, "consent_audio": True,
        "consent_store_audio": store_audio, "consent_version": "pilot-v1",
        "consent_at": dt.datetime.now(dt.timezone.utc).isoformat(),
    }


def test_google_claims_require_verified_email_and_matching_workspace():
    claims = {"email": "teacher@msu.ac.th", "email_verified": True, "hd": "msu.ac.th"}
    assert _email_from_google_claims(claims, "msu.ac.th") == "teacher@msu.ac.th"
    claims["email_verified"] = False
    with pytest.raises(ValueError):
        _email_from_google_claims(claims, "msu.ac.th")
    claims["email_verified"] = True
    claims["hd"] = "gmail.com"
    with pytest.raises(ValueError):
        _email_from_google_claims(claims, "msu.ac.th")


def test_api_fails_closed_without_oauth_client_and_health_is_public(tmp_path, monkeypatch):
    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "")
    app = create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "nodist")
    client = TestClient(app)
    assert client.get("/api/health").status_code == 200
    assert client.get("/api/jobs").status_code == 503


def test_shared_view_is_anonymous_but_copy_requires_login(tmp_path, monkeypatch):
    from melodify.projects import ProjectStore
    from melodify.shares import ShareStore

    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "web-client-id")
    app = create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "nodist")
    projects = ProjectStore(app.state.store.db_path)
    project = projects.create_project("teacher@msu.ac.th", "ลายพิณ")
    token = ShareStore(projects).create_share("teacher@msu.ac.th", project["id"])["token"]
    client = TestClient(app)
    assert client.get(f"/api/share/{token}").status_code == 200
    assert client.post(f"/api/share/{token}/copy").status_code == 401
    assert client.get("/api/projects").status_code == 401


def test_api_requires_bearer_and_rejects_invalid_token(tmp_path, monkeypatch):
    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "web-client-id")

    def verify(token, audience, domain):
        assert (audience, domain) == ("web-client-id", "msu.ac.th")
        if token != "valid":
            raise ValueError("invalid token")
        return "teacher@msu.ac.th"

    monkeypatch.setattr(server, "verify_google_id_token", verify)
    client = TestClient(create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "nodist"))
    assert client.get("/api/jobs").status_code == 401
    assert client.get("/api/jobs", headers={"Authorization": "Bearer invalid"}).status_code == 401
    assert client.get("/api/jobs", headers={"Authorization": "Bearer valid"}).status_code == 200
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/auth/me", headers={"Authorization": "Bearer invalid"}).status_code == 401
    assert client.get("/api/auth/me", headers={"Authorization": "Bearer valid"}).json() == {"email": "teacher@msu.ac.th"}


def test_legacy_sync_endpoint_is_disabled_by_default(tmp_path, monkeypatch):
    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "web-client-id")
    monkeypatch.delenv("MELODIFY_ENABLE_SYNC_API", raising=False)
    monkeypatch.setattr(server, "verify_google_id_token", lambda *_args: "teacher@msu.ac.th")
    client = TestClient(create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "nodist"))
    headers = {"Authorization": "Bearer valid"}
    data = {"consent_audio": "true", "consent_store_audio": "false",
            "consent_version": "pilot-v1", "consent_at": dt.datetime.now(dt.timezone.utc).isoformat()}
    assert client.post("/api/transcribe", data=data, headers=headers).status_code == 410


def test_queue_requires_explicit_processing_consent(tmp_path, monkeypatch):
    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "web-client-id")
    monkeypatch.setattr(server, "verify_google_id_token", lambda *_args: "teacher@msu.ac.th")
    client = TestClient(create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "nodist"))
    headers = {"Authorization": "Bearer valid"}
    data = {"consent_audio": "false", "consent_store_audio": "false",
            "consent_version": "pilot-v1", "consent_at": dt.datetime.now(dt.timezone.utc).isoformat()}
    assert client.post("/api/queue/jobs", data=data, headers=headers).status_code == 403
    assert client.post("/api/queue/jobs", data={}, headers=headers).status_code == 422


def test_history_and_audio_are_scoped_to_owner(tmp_path, monkeypatch):
    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "web-client-id")
    monkeypatch.setattr(server, "verify_google_id_token", lambda token, *_args: f"{token}@msu.ac.th")
    app = create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "nodist")
    sha = "a" * 64
    audio = app.state.store.upload_path(sha, ".wav")
    audio.write_bytes(b"audio")
    job_id = app.state.store.add_job(**_job_values("alice@msu.ac.th", sha, "cache-a"))
    client = TestClient(app)
    alice = {"Authorization": "Bearer alice"}
    bob = {"Authorization": "Bearer bob"}
    assert len(client.get("/api/jobs", headers=alice).json()) == 1
    assert client.get("/api/jobs", headers=bob).json() == []
    assert client.get(f"/api/jobs/{job_id}", headers=bob).status_code == 404
    assert client.get(f"/api/audio/{sha}", headers=bob).status_code == 404
    assert client.post("/api/queue/jobs", headers=bob, data={**_consent_form(), "sha": sha}).status_code == 404
    assert client.get(f"/api/audio/{sha}", headers=alice).status_code == 200


def test_queue_status_is_scoped_to_owner(tmp_path, monkeypatch):
    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "web-client-id")
    monkeypatch.setattr(server, "verify_google_id_token", lambda token, *_args: f"{token}@msu.ac.th")
    app = create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "nodist")
    queued = app.state.queue.submit({"name": "unused"}, owner="alice@msu.ac.th")
    client = TestClient(app)
    assert client.get(f"/api/queue/jobs/{queued.id}", headers={"Authorization": "Bearer bob"}).status_code == 404
    assert client.get(f"/api/queue/jobs/{queued.id}", headers={"Authorization": "Bearer alice"}).status_code == 200


def test_queue_delete_cancels_only_owned_queued_and_running_jobs(tmp_path, monkeypatch):
    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "web-client-id")
    monkeypatch.setattr(server, "verify_google_id_token", lambda token, *_args: f"{token}@msu.ac.th")
    app = create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "nodist")
    started, release = threading.Event(), threading.Event()

    def run(job, step):
        started.set()
        release.wait(5)
        step("transcribe")
        return {"job_id": 1}

    queue = app.state.queue = JobQueue(run)
    running = queue.submit({}, owner="alice@msu.ac.th")
    assert started.wait(2)
    queued = queue.submit({}, owner="alice@msu.ac.th")
    client = TestClient(app)
    alice = {"Authorization": "Bearer alice"}
    bob = {"Authorization": "Bearer bob"}
    try:
        path = f"/api/queue/jobs/{queued.id}"
        assert client.delete(path, headers=bob).status_code == 404
        assert client.delete(path, headers=alice).status_code == 204
        assert client.get(path, headers=alice).json()["step"] == "cancelled"
        assert client.delete(f"/api/queue/jobs/{running.id}", headers=alice).status_code == 204
    finally:
        release.set()
    assert queue.wait(running.id, timeout=5).step == "cancelled"
    assert queue.stats()["queued"] == 0


def test_history_deduplicates_and_clears_previous_edit_snapshot(tmp_path):
    store = Store(tmp_path / "data")
    first = store.add_job(**_job_values("alice@msu.ac.th", "b" * 64, "same-cache"))
    store.set_edited(first, {"events": [{"midi": 60}], "meta": {}, "edit_ops": [{"op": "change"}]})
    again = store.add_job(**_job_values("alice@msu.ac.th", "b" * 64, "same-cache", store_audio=False))
    assert again == first
    row = store.job(first, "alice@msu.ac.th")
    assert row["edited"] is None
    assert row["consent_store_audio"] == 0
    assert len(json.loads(row["consent_log"])) == 2


def test_retention_deletes_unconsented_and_expired_audio_but_keeps_live_consent(tmp_path):
    store = Store(tmp_path / "data")
    no_consent_sha = "c" * 64
    no_consent_path = store.upload_path(no_consent_sha, ".wav")
    no_consent_path.write_bytes(b"private")
    store.add_job(**_job_values("alice@msu.ac.th", no_consent_sha, "no-consent", store_audio=False))
    assert store.sweep_expired_audio() == 1
    assert not no_consent_path.exists()

    retained_sha = "d" * 64
    retained_path = store.upload_path(retained_sha, ".wav")
    retained_path.write_bytes(b"consented")
    job_id = store.add_job(**_job_values("alice@msu.ac.th", retained_sha, "retained", keep_days=30))
    assert store.sweep_expired_audio() == 0
    with store._db() as db:
        db.execute("update jobs set audio_expires=? where id=?",
                   ((dt.datetime.now(dt.timezone.utc) - dt.timedelta(seconds=1)).isoformat(), job_id))
    assert store.sweep_expired_audio() == 1
    assert not retained_path.exists()


def test_delete_job_removes_its_patches_and_only_unreferenced_cache(tmp_path):
    store = Store(tmp_path / "data")
    job_id = store.add_job(**_job_values("alice@msu.ac.th", "e" * 64, "shared-cache"))
    other_id = store.add_job(**_job_values("bob@msu.ac.th", "f" * 64, "shared-cache"))
    cache = store.data / "cache" / "shared-cache.json"
    cache.write_text("{}", encoding="utf-8")
    store.append_correction({"job_id": job_id, "owner_email": "alice@msu.ac.th", "patch_id": "delete-me"})
    store.append_correction({"job_id": other_id, "owner_email": "bob@msu.ac.th", "patch_id": "keep-me"})

    store.delete_job(job_id, "alice@msu.ac.th")
    assert store.job(other_id, "bob@msu.ac.th")["owner_email"] == "bob@msu.ac.th"
    assert cache.exists()
    patches = [json.loads(line) for line in (store.data / "corrections.jsonl").read_text(encoding="utf-8").splitlines()]
    assert [patch["patch_id"] for patch in patches] == ["keep-me"]

    store.delete_job(other_id, "bob@msu.ac.th")
    assert not cache.exists()


def _consent_form() -> dict[str, str]:
    return {
        "consent_audio": "true",
        "consent_store_audio": "false",
        "consent_version": "pilot-v1",
        "consent_at": dt.datetime.now(dt.timezone.utc).isoformat(),
    }


def test_cors_preflight_allows_put_and_capacitor_origins(tmp_path, monkeypatch):
    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "web-client-id")
    monkeypatch.setenv("MELODIFY_CORS_ORIGINS", "capacitor://localhost,https://localhost")
    client = TestClient(create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "nodist"))
    for origin in ("capacitor://localhost", "https://localhost"):
        r = client.options(
            "/api/projects/abc",
            headers={
                "Origin": origin,
                "Access-Control-Request-Method": "PUT",
                "Access-Control-Request-Headers": "Authorization, Content-Type",
            },
        )
        assert r.status_code == 200
        assert r.headers.get("access-control-allow-origin") == origin
        assert "PUT" in r.headers.get("access-control-allow-methods", "")


def test_health_readiness_payload_and_unavailable_device(tmp_path, monkeypatch):
    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "secret-client-id")
    monkeypatch.setenv("MELODIFY_HMAC_SECRET", "super-secret-hmac" * 2)
    monkeypatch.setenv("MELODIFY_PRIORITY_EMAILS", "vip@msu.ac.th")
    app = create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "nodist")
    client = TestClient(app)

    r = client.get("/api/health")
    assert r.status_code == 200
    body = r.json()
    assert set(body) == {
        "ok",
        "auth_configured",
        "dev_login",
        "queue",
        "device",
        "youtube_import_enabled",
        "separation",
        "max_segment_s",
        "saved_data",
    }
    assert body["ok"] is True
    assert body["auth_configured"] is True
    assert set(body["queue"]) == {"queued", "running", "workers", "avg_job_s"}
    assert body["device"] in ("cpu", "cuda")
    for sensitive in ("secret-client-id", "super-secret-hmac", "vip@msu.ac.th", str(tmp_path)):
        assert sensitive not in r.text

    monkeypatch.setattr(server, "resolve_device", lambda _pref: (_ for _ in ()).throw(RuntimeError("no gpu")))
    monkeypatch.setitem(sys.modules, "demucs", None)  # not installed
    r2 = client.get("/api/health")
    assert r2.status_code == 200
    assert r2.json()["device"] == "unavailable"
    assert r2.json()["separation"] is False


def test_queue_segment_and_upload_size_caps(tmp_path, monkeypatch):
    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "web-client-id")
    monkeypatch.setenv("MELODIFY_MAX_UPLOAD_MB", "1")
    monkeypatch.setenv("MELODIFY_MAX_SEGMENT_S", "30")
    monkeypatch.setattr(server, "verify_google_id_token", lambda *_args: "teacher@msu.ac.th")

    client = TestClient(create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "nodist"))
    headers = {"Authorization": "Bearer valid"}

    over_seg = client.post(
        "/api/queue/jobs",
        headers=headers,
        data={**_consent_form(), "start": "0", "end": "31", "sha": "a" * 64},
    )
    assert over_seg.status_code == 422

    too_big = b"\x00" * (1024 * 1024 + 1)
    over_size = client.post(
        "/api/queue/jobs",
        headers=headers,
        files={"file": ("big.wav", too_big, "audio/wav")},
        data={**_consent_form(), "start": "0", "end": "5"},
    )
    assert over_size.status_code == 413
    assert "1 MB" in over_size.json()["detail"]


def test_queue_active_per_user_cap(tmp_path, monkeypatch):
    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "web-client-id")
    monkeypatch.setenv("MELODIFY_MAX_ACTIVE_PER_USER", "2")
    monkeypatch.setenv("MELODIFY_RATE_LIMIT_PER_MIN", "0")
    monkeypatch.setattr(server, "verify_google_id_token", lambda token, *_args: f"{token}@msu.ac.th")

    app = create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "nodist")
    gate = threading.Event()
    app.state.queue = JobQueue(lambda _job, _step: (gate.wait(5), {"ok": True})[1], workers=1)
    sha = "a" * 64
    app.state.store.upload_path(sha, ".wav").write_bytes(b"audio")
    app.state.store.add_job(**_job_values("alice@msu.ac.th", sha, "owned-alice"))
    app.state.store.add_job(**_job_values("bob@msu.ac.th", sha, "owned-bob"))
    client = TestClient(app)
    alice = {"Authorization": "Bearer alice"}
    bob = {"Authorization": "Bearer bob"}
    form = {**_consent_form(), "sha": sha, "start": "0", "end": "5"}

    try:
        assert client.post("/api/queue/jobs", headers=alice, data=form).status_code == 200
        assert client.post("/api/queue/jobs", headers=alice, data=form).status_code == 200
        blocked = client.post("/api/queue/jobs", headers=alice, data=form)
        assert blocked.status_code == 429
        assert blocked.json()["detail"] == "Queue full"
        # Cap is per-user: Bob can still submit.
        assert client.post("/api/queue/jobs", headers=bob, data=form).status_code == 200
    finally:
        gate.set()


def test_queue_sliding_window_rate_limit(tmp_path, monkeypatch):
    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "web-client-id")
    monkeypatch.setenv("MELODIFY_MAX_ACTIVE_PER_USER", "0")
    monkeypatch.setenv("MELODIFY_RATE_LIMIT_PER_MIN", "3")
    monkeypatch.setattr(server, "verify_google_id_token", lambda token, *_args: f"{token}@msu.ac.th")

    app = create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "nodist")
    app.state.queue = JobQueue(lambda _job, _step: {"ok": True}, workers=1)
    sha = "b" * 64
    app.state.store.upload_path(sha, ".wav").write_bytes(b"audio")
    app.state.store.add_job(**_job_values("alice@msu.ac.th", sha, "owned-alice"))
    app.state.store.add_job(**_job_values("bob@msu.ac.th", sha, "owned-bob"))
    client = TestClient(app)
    alice = {"Authorization": "Bearer alice"}
    bob = {"Authorization": "Bearer bob"}
    form = {**_consent_form(), "sha": sha, "start": "0", "end": "5"}

    for _ in range(3):
        assert client.post("/api/queue/jobs", headers=alice, data=form).status_code == 200
    limited = client.post("/api/queue/jobs", headers=alice, data=form)
    assert limited.status_code == 429
    assert limited.json()["detail"] == "Rate limit exceeded"
    assert client.post("/api/queue/jobs", headers=bob, data=form).status_code == 200


def test_corrections_hmac_anonymization_and_deletion(tmp_path, monkeypatch):
    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "web-client-id")
    monkeypatch.delenv("MELODIFY_HMAC_SECRET", raising=False)
    monkeypatch.setattr(server, "verify_google_id_token", lambda token, *_args: f"{token}@msu.ac.th")

    data_dir = tmp_path / "data"
    app = create_app(data_dir=data_dir, web_dist=tmp_path / "nodist")
    key_file = data_dir / ".hmac_key"
    assert key_file.is_file()
    persisted_key = key_file.read_text(encoding="utf-8").strip()
    assert len(persisted_key) == 64

    reopened = Store(data_dir)
    assert reopened.owner_hmac("Alice@MSU.ac.th") == app.state.store.owner_hmac("alice@msu.ac.th")

    alice_job = app.state.store.add_job(**_job_values("alice@msu.ac.th", "c" * 64, "k-alice"))
    bob_job = app.state.store.add_job(**_job_values("bob@msu.ac.th", "d" * 64, "k-bob"))
    client = TestClient(app)
    payload = {
        "raw_events": [{"midi": 60}],
        "edited_events": [{"midi": 62}],
        "edit_ops": [{"op": "pitch", "index": 0}],
        "meta": {"lai": "yai"},
    }
    assert client.post(f"/api/jobs/{alice_job}/corrections", headers={"Authorization": "Bearer alice"}, json=payload).status_code == 200
    assert client.post(f"/api/jobs/{bob_job}/corrections", headers={"Authorization": "Bearer bob"}, json=payload).status_code == 200

    corrections_file = data_dir / "corrections.jsonl"
    raw_text = corrections_file.read_text(encoding="utf-8")
    assert "alice@msu.ac.th" not in raw_text
    assert "bob@msu.ac.th" not in raw_text
    rows = [json.loads(line) for line in raw_text.splitlines()]
    assert len(rows) == 2
    assert all("owner_hmac" in row and "owner_email" not in row for row in rows)
    assert rows[0]["owner_hmac"] == app.state.store.owner_hmac("alice@msu.ac.th")

    # Add a legacy plaintext row for the same job and verify delete_job removes both HMAC and legacy rows.
    app.state.store.append_correction({"job_id": alice_job, "owner_email": "alice@msu.ac.th", "patch_id": "legacy-job"})
    app.state.store.delete_job(alice_job, "alice@msu.ac.th")
    remaining = [json.loads(line) for line in corrections_file.read_text(encoding="utf-8").splitlines()]
    assert [row["job_id"] for row in remaining] == [bob_job]

    # Verify delete_owner_corrections removes both HMAC and legacy rows for an owner while preserving others.
    app.state.store.append_correction({"job_id": 999, "owner_hmac": app.state.store.owner_hmac("alice@msu.ac.th"), "patch_id": "hmac-acct"})
    app.state.store.append_correction({"job_id": 998, "owner_email": "alice@msu.ac.th", "patch_id": "legacy-acct"})
    app.state.store.delete_owner_corrections("alice@msu.ac.th")
    final_rows = [json.loads(line) for line in corrections_file.read_text(encoding="utf-8").splitlines()]
    assert [row["job_id"] for row in final_rows] == [bob_job]


def test_dev_login_only_from_private_network(tmp_path, monkeypatch):
    monkeypatch.delenv("MELODIFY_GOOGLE_CLIENT_ID", raising=False)
    monkeypatch.setenv("MELODIFY_DEV_LOGIN_EMAIL", "Kan@msu.ac.th")
    client = TestClient(create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "nodist"))
    dev = {"Authorization": "Bearer dev-login"}

    assert client.get("/api/health").json()["dev_login"] is True
    # TestClient's host is not an IP address, so it counts as outside the home network.
    assert client.get("/api/jobs", headers=dev).status_code == 403
    monkeypatch.setattr(server, "_is_private_client", lambda _host: True)
    assert client.get("/api/jobs", headers=dev).status_code == 200
    # Any other token still needs Google, which is not configured here.
    assert client.get("/api/jobs", headers={"Authorization": "Bearer other"}).status_code == 503


def test_dev_login_off_by_default(tmp_path, monkeypatch):
    monkeypatch.delenv("MELODIFY_DEV_LOGIN_EMAIL", raising=False)
    monkeypatch.delenv("MELODIFY_GOOGLE_CLIENT_ID", raising=False)
    monkeypatch.setattr(server, "_is_private_client", lambda _host: True)
    client = TestClient(create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "nodist"))
    assert client.get("/api/health").json()["dev_login"] is False
    assert client.get("/api/jobs", headers={"Authorization": "Bearer dev-login"}).status_code == 503


def test_private_client_check():
    assert server._is_private_client("127.0.0.1")
    assert server._is_private_client("192.168.1.20")
    assert server._is_private_client("::1")
    assert not server._is_private_client("8.8.8.8")
    assert not server._is_private_client("testclient")
