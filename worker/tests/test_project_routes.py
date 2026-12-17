import json
import sqlite3

from fastapi import FastAPI, HTTPException, Request
from fastapi.testclient import TestClient

from melodify.project_routes import create_project_router
from melodify.projects import ProjectStore
from melodify.server import Store


class Jobs:
    def job(self, job_id, owner):
        if job_id != 42 or owner != "alice@example.com":
            raise HTTPException(404, "missing")
        return {"id": job_id}


def client(tmp_path):
    projects = ProjectStore(tmp_path / "projects.sqlite3")
    app = FastAPI()

    @app.middleware("http")
    async def set_user(request: Request, call_next):
        request.state.user_email = request.headers.get("x-user")
        return await call_next(request)

    app.include_router(create_project_router(projects, Jobs()))
    return TestClient(app)


def test_owner_project_and_section_routes(tmp_path):
    c = client(tmp_path)
    p = c.post("/api/projects", headers={"x-user": "alice@example.com"}, json={"name": "Song"})
    assert p.status_code == 201
    project_id = p.json()["id"]
    section = c.post(f"/api/projects/{project_id}/sections", headers={"x-user": "alice@example.com"}, json={
        "name": "Verse", "start_s": 0, "end_s": 8, "content": {"notes": [1]}, "job_id": "42"
    })
    assert section.status_code == 201
    section_id = section.json()["id"]
    assert section.json()["job_id"] == "42"
    assert c.get(f"/api/projects/{project_id}", headers={"x-user": "bob@example.com"}).status_code == 404
    assert c.put(f"/api/projects/{project_id}/sections/order", headers={"x-user": "alice@example.com"},
                 json={"section_ids": [section_id]}).status_code == 200
    assert c.delete(f"/api/projects/{project_id}", headers={"x-user": "bob@example.com"}).status_code == 404
    assert c.delete(f"/api/projects/{project_id}", headers={"x-user": "alice@example.com"}).status_code == 204


def test_section_job_id_must_be_numeric_and_owned(tmp_path):
    c = client(tmp_path)
    project_id = c.post("/api/projects", headers={"x-user": "alice@example.com"}, json={"name": "Song"}).json()["id"]
    body = {"name": "Verse", "start_s": 0, "end_s": 8, "content": {}}
    for job_id in ("not-a-number", "43"):
        response = c.post(f"/api/projects/{project_id}/sections", headers={"x-user": "alice@example.com"},
                          json={**body, "job_id": job_id})
        assert response.status_code == 422
    assert c.get("/api/projects",).status_code == 401


def test_v13_snapshots_reject_stale_writes_and_keep_tombstones(tmp_path):
    c = client(tmp_path)
    alice = {"x-user": "alice@example.com"}
    bob = {"x-user": "bob@example.com"}
    path = "/api/projects/v13/proj_123"
    snapshot = {"id": "proj_123", "title": "Song", "updatedAt": 10, "layers": [],
                "compositionItems": [{"type": "note", "midi": 64}], "lyrics": "private"}
    assert c.put(path, json=snapshot).status_code == 401
    assert c.put(path, headers=alice, json={**snapshot, "id": "other"}).status_code == 422
    created = c.put(path, headers=alice, json=snapshot).json()
    assert created["snapshot"] == snapshot
    assert c.get("/api/projects/v13", headers=bob).json() == []
    assert c.put(path, headers=bob, json=snapshot).json()["id"] != created["id"]
    newer = {**snapshot, "title": "Version 2", "updatedAt": 9}
    saved = c.put(path, headers=alice, json={**newer, "baseRevision": created["revision"]}).json()
    assert saved["id"] == created["id"]
    assert saved["snapshot"] == newer
    assert saved["revision"] != created["revision"]
    for base in (None, created["revision"]):
        stale = c.put(path, headers=alice, json={**snapshot, "updatedAt": 100, "baseRevision": base})
        assert stale.status_code == 409
        assert stale.json() == {"current": saved, "unchanged": False}
    retry = c.put(path, headers=alice, json={**newer, "baseRevision": created["revision"]})
    assert retry.status_code == 409
    assert retry.json() == {"current": saved, "unchanged": True}
    assert c.get("/api/projects/v13", headers=alice).json() == [saved]
    tombstone = {"id": snapshot["id"], "updatedAt": 12, "deleted": True}
    assert c.put(path, headers=alice, json={**tombstone, "baseRevision": created["revision"]}).status_code == 409
    deleted = c.put(path, headers=alice, json={**tombstone, "baseRevision": saved["revision"]}).json()
    assert deleted["id"] is None
    assert deleted["snapshot"] == tombstone
    assert c.put(path, headers=alice, json={**newer, "baseRevision": saved["revision"]}).json()["current"] == deleted
    assert c.get(f"/api/projects/{created['id']}", headers=alice).status_code == 404
    assert c.get("/api/projects/v13", headers=bob).json()[0]["snapshot"] == snapshot


def test_v13_snapshot_migration_keeps_saved_data_and_adds_a_revision(tmp_path):
    path = tmp_path / "projects.sqlite3"
    snapshot = {"id": "archived", "updatedAt": 12, "deleted": True}
    with sqlite3.connect(path) as db:
        db.execute("""CREATE TABLE v13_project_snapshots (
            owner TEXT NOT NULL, client_id TEXT NOT NULL, project_id TEXT,
            updated_at INTEGER NOT NULL, snapshot TEXT NOT NULL, PRIMARY KEY(owner, client_id)
        )""")
        db.execute("INSERT INTO v13_project_snapshots VALUES (?, ?, NULL, ?, ?)",
                   ("alice", snapshot["id"], snapshot["updatedAt"], json.dumps(snapshot)))
    store = ProjectStore(path)
    assert store.list_v13_projects("alice") == [{"id": None, "revision": "initial", "snapshot": snapshot}]
    restored = {**snapshot, "deleted": False, "title": "Restored"}
    saved = store.put_v13_project("alice", snapshot["id"], restored, "initial")
    assert saved["revision"] != "initial"
    assert ProjectStore(path).list_v13_projects("alice") == [saved]


def test_project_routes_enrich_section_audio_status(tmp_path):
    store = Store(tmp_path / "data")
    projects = ProjectStore(store.db_path)
    owner = "alice@msu.ac.th"
    live_sha = "1" * 64
    store.upload_path(live_sha, ".wav").write_bytes(b"audio")
    live_job_id = store.add_job(
        filename="live.wav", sha=live_sha, ext=".wav", start_s=0.0, end_s=10.0,
        instrument="phin", lai="yai", tuning=None, cache_key="c-live",
        owner_email=owner, keep_audio_days=30, consent_audio=True,
        consent_store_audio=True, consent_version="pilot-v1",
        consent_at="2026-11-26T00:00:00+00:00",
    )
    live_expires = store.job(live_job_id, owner)["audio_expires"]
    no_audio_job_id = store.add_job(
        filename="temp.wav", sha="2" * 64, ext=".wav", start_s=0.0, end_s=10.0,
        instrument="phin", lai="yai", tuning=None, cache_key="c-temp",
        owner_email=owner, keep_audio_days=30, consent_audio=True,
        consent_store_audio=False, consent_version="pilot-v1",
        consent_at="2026-11-26T00:00:00+00:00",
    )

    app = FastAPI()

    @app.middleware("http")
    async def set_user(request: Request, call_next):
        request.state.user_email = request.headers.get("x-user")
        return await call_next(request)

    app.include_router(create_project_router(projects, store))
    c = TestClient(app)
    headers = {"x-user": owner}

    pid = c.post("/api/projects", headers=headers, json={"name": "Phin"}).json()["id"]
    s1 = c.post(f"/api/projects/{pid}/sections", headers=headers, json={
        "name": "Intro", "start_s": 0, "end_s": 5, "content": {}, "job_id": str(live_job_id),
    })
    assert s1.status_code == 201
    assert s1.json()["audio_available"] is True
    assert s1.json()["audio_expires"] == live_expires

    s2 = c.post(f"/api/projects/{pid}/sections", headers=headers, json={
        "name": "NoAudio", "start_s": 0, "end_s": 5, "content": {}, "job_id": str(no_audio_job_id),
    })
    assert s2.status_code == 201
    assert s2.json()["audio_available"] is False
    assert s2.json()["audio_expires"] is None

    s3 = c.post(f"/api/projects/{pid}/sections", headers=headers, json={
        "name": "Detached", "start_s": 0, "end_s": 5, "content": {},
    })
    assert s3.status_code == 201
    assert s3.json()["audio_available"] is False
    assert s3.json()["audio_expires"] is None

    listed = c.get("/api/projects", headers=headers).json()
    assert [(s["name"], s["audio_available"], s["audio_expires"]) for s in listed[0]["sections"]] == [
        ("Intro", True, live_expires),
        ("NoAudio", False, None),
        ("Detached", False, None),
    ]

    fetched = c.get(f"/api/projects/{pid}", headers=headers).json()
    assert fetched["sections"][0]["audio_available"] is True
    assert fetched["sections"][0]["audio_expires"] == live_expires

    renamed = c.put(f"/api/projects/{pid}", headers=headers, json={"name": "Phin 2"}).json()
    assert renamed["sections"][0]["audio_available"] is True
    assert renamed["sections"][1]["audio_available"] is False

    updated = c.put(f"/api/projects/{pid}/sections/{s2.json()['id']}", headers=headers, json={
        "name": "NowLive", "start_s": 0, "end_s": 5, "content": {}, "job_id": str(live_job_id),
    }).json()
    assert updated["audio_available"] is True
    assert updated["audio_expires"] == live_expires

    reordered = c.put(f"/api/projects/{pid}/sections/order", headers=headers, json={
        "section_ids": [s3.json()["id"], s2.json()["id"], s1.json()["id"]],
    }).json()
    assert [(s["name"], s["audio_available"]) for s in reordered] == [
        ("Detached", False),
        ("NowLive", True),
        ("Intro", True),
    ]

    # Deleting the backing job degrades cleanly instead of failing the project read.
    store.delete_job(live_job_id, owner)
    after_delete = c.get(f"/api/projects/{pid}", headers=headers).json()
    assert all(s["audio_available"] is False and s["audio_expires"] is None for s in after_delete["sections"])

