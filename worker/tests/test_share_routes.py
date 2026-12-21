import datetime as dt
import hashlib
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from melodify.project_routes import create_project_router
from melodify.projects import ProjectStore
from melodify.server import Store
from melodify.share_routes import create_share_router
from melodify.shares import ShareStore


class Jobs:
    def job(self, job_id, owner):
        raise AssertionError("guest endpoints must not resolve arbitrary jobs")


def setup_client(tmp_path):
    projects = ProjectStore(tmp_path / "projects.sqlite3")
    shares = ShareStore(projects)
    app = FastAPI()

    @app.middleware("http")
    async def identify(request: Request, call_next):
        request.state.user_email = request.headers.get("x-user")
        return await call_next(request)

    app.include_router(create_project_router(projects, Jobs()))
    app.include_router(create_share_router(shares, projects, Jobs()))
    return TestClient(app), projects


def test_guest_view_owner_controls_and_cache_policy(tmp_path):
    client, projects = setup_client(tmp_path)
    headers = {"x-user": "alice@example.com"}
    project = client.post("/api/projects", headers=headers, json={"name": "Tune"}).json()
    projects.add_section("alice@example.com", project["id"], name="A", start_s=0, end_s=5,
                         content={"notes": [{"pitch": 62, "private": "hidden"}]}, job_id="77")
    made = client.post(f"/api/projects/{project['id']}/shares", headers=headers, json={})
    assert made.status_code == 201
    token = made.json()["token"]
    assert "no-store" in made.headers["cache-control"]

    listed = client.get(f"/api/projects/{project['id']}/shares", headers=headers)
    assert listed.status_code == 200
    assert listed.headers["cache-control"] == "no-store, private"
    assert listed.json()[0]["id"] == made.json()["id"]
    assert "token" not in listed.text and made.json()["token"] not in listed.text
    assert client.get(f"/api/projects/{project['id']}/shares").status_code == 401
    assert client.get(f"/api/projects/{project['id']}/shares", headers={"x-user": "bob@example.com"}).status_code == 404

    guest = client.get(f"/api/share/{token}")
    assert guest.status_code == 200
    assert "no-store" in guest.headers["cache-control"]
    assert guest.json()["sections"][0]["content"] == {"notes": [{"pitch": 62}]}
    assert "job_id" not in guest.text and "77" not in guest.text
    assert client.get("/api/share/not-a-token").status_code == 404
    assert client.delete(f"/api/shares/{made.json()['id']}", headers={"x-user": "bob@example.com"}).status_code == 404
    # A fresh management lookup returns enough information to revoke without
    # having retained the bearer token in the browser session.
    listed_id = client.get(f"/api/projects/{project['id']}/shares", headers=headers).json()[0]["id"]
    assert client.delete(f"/api/shares/{listed_id}", headers=headers).status_code == 204
    assert client.get(f"/api/projects/{project['id']}/shares", headers=headers).json() == []
    assert client.get(f"/api/share/{token}").status_code == 404


def test_copy_requires_login_and_is_independent_without_job_binding(tmp_path):
    client, projects = setup_client(tmp_path)
    owner = {"x-user": "alice@example.com"}
    project = client.post("/api/projects", headers=owner, json={"name": "Song"}).json()
    projects.add_section("alice@example.com", project["id"], name="Verse", start_s=1, end_s=4,
                         content={"events": [{"midi_pitch": 64}]}, job_id="77")
    token = client.post(f"/api/projects/{project['id']}/shares", headers=owner, json={}).json()["token"]
    assert client.post(f"/api/share/{token}/copy").status_code == 401
    copied = client.post(f"/api/share/{token}/copy", headers={"x-user": "bob@example.com"})
    assert copied.status_code == 201
    new_project = copied.json()
    assert new_project["id"] != project["id"]
    assert new_project["sections"][0]["job_id"] is None
    assert client.put(f"/api/projects/{new_project['id']}", headers={"x-user": "bob@example.com"},
                      json={"name": "My copy"}).status_code == 200
    assert client.get(f"/api/projects/{project['id']}", headers={"x-user": "bob@example.com"}).status_code == 404


def test_permanent_share_is_listed_and_can_be_revoked(tmp_path):
    client, projects = setup_client(tmp_path)
    owner = {"x-user": "alice@example.com"}
    project_id = client.post("/api/projects", headers=owner, json={"name": "Song"}).json()["id"]
    path = f"/api/projects/{project_id}/shares"
    permanent = client.post(path, headers=owner, json={"expires_in_seconds": None}).json()
    limited = client.post(path, headers=owner, json={"expires_in_seconds": 30 * 86400}).json()
    with projects._connect() as db:
        db.execute("UPDATE project_shares SET expires_at=0 WHERE id=?", (limited["id"],))
    assert permanent["expires_at"] is None
    assert client.get(path, headers=owner).json()[0]["expires_at"] is None
    assert client.get(f"/api/share/{limited['token']}").status_code == 404
    assert client.get(f"/api/share/{permanent['token']}").status_code == 200
    assert client.delete(f"/api/shares/{permanent['id']}", headers=owner).status_code == 204
    assert client.get(f"/api/share/{permanent['token']}").status_code == 404


def test_v13_score_share_lifecycle_and_owner_isolation(tmp_path):
    client, projects = setup_client(tmp_path)
    owner = {"x-user": "alice@example.com"}
    foreign = {"x-user": "bob@example.com"}
    score = {"title": "Lai", "instrument": "phin", "bpm": 112, "tuning": "Am",
             "compositionItems": [{"id": "n1", "type": "note", "dur": 1, "midi": 64, "fret": 0}]}
    cloud_path = "/api/projects/v13/local-song"
    saved = client.put(cloud_path, headers=owner, json={
        **score, "id": "local-song", "updatedAt": 1,
        "layers": [{"clips": [{"uri": "local.wav"}]}], "sourceAudioUri": "private.wav",
        "compositionItems": [{**score["compositionItems"][0], "private": "secret"}],
    })
    assert saved.status_code == 200
    path = f"/api/projects/{saved.json()['id']}/shares"
    list_path = "/api/projects/local-song/shares"
    assert client.post(path, headers=foreign, json={}).status_code == 404
    assert client.get(list_path, headers=foreign).status_code == 404
    assert client.get(list_path).status_code == 401

    created = client.post(path, headers=owner, json={"expires_in_seconds": None})
    assert created.status_code == 201
    link = created.json()
    url = f"/api/share/{link['token']}"
    listing = client.get(list_path, headers=owner)
    assert listing.headers["cache-control"] == "no-store, private"
    assert listing.json() == [{**link, "created_at": listing.json()[0]["created_at"]}]
    assert client.get(url).json() == {"version": "v13", "snapshot": score}
    assert client.post(f"{url}/copy", headers=foreign).status_code == 404
    assert client.get(f"{url}/sections/0/audio").status_code == 404

    expiring = client.post(path, headers=owner, json={"expires_in_seconds": 1}).json()
    with projects._connect() as db:
        db.execute("UPDATE project_shares SET expires_at=0 WHERE id=?", (expiring["id"],))
    assert client.get(f"/api/share/{expiring['token']}").status_code == 404
    assert [row["id"] for row in client.get(list_path, headers=owner).json()] == [link["id"]]

    revoke_path = f"/api/shares/{link['id']}"
    assert client.delete(revoke_path, headers=foreign).status_code == 404
    assert client.delete(revoke_path, headers=owner).status_code == 204
    assert client.get(url).status_code == 404
    assert client.get(list_path, headers=owner).json() == []


def test_guest_audio_decodes_only_scoped_retained_section(monkeypatch, tmp_path):
    import melodify.share_routes as routes

    projects = ProjectStore(tmp_path / "projects.sqlite3")
    shares = ShareStore(projects)
    owner = "alice@example.com"
    project = projects.create_project(owner, "Tune")
    projects.add_section(owner, project["id"], name="A", start_s=2, end_s=5,
                         content={"events": []}, job_id="12")
    made = shares.create_share(owner, project["id"])
    source = tmp_path / "upload.wav"
    source.write_bytes(b"source audio")

    class ScopedJobs:
        def __init__(self): self.requested = []
        def job(self, job_id, email):
            self.requested.append((job_id, email))
            if (job_id, email) != (12, owner): raise AssertionError("unscoped job lookup")
            return {"sha": "private-sha", "ext": ".wav", "start_s": 0, "end_s": 8,
                    "consent_store_audio": 1, "audio_expires": "future"}
        def job_audio_available(self, job): return True
        def upload_path(self, sha, ext):
            assert sha == "private-sha" and ext == ".wav"
            return source

    jobs = ScopedJobs()
    app = FastAPI()
    app.include_router(create_share_router(shares, projects, jobs))
    captured = {}
    def fake_render(path, start, end):
        captured.update(path=path, start=start, end=end)
        output = tmp_path / "segment.wav"
        output.write_bytes(b"only segment")
        return output
    monkeypatch.setattr(routes, "_render_audio_segment", fake_render)
    client = TestClient(app)
    response = client.get(f"/api/share/{made['token']}/sections/0/audio")
    assert response.status_code == 200 and response.content == b"only segment"
    assert captured == {"path": source, "start": 2.0, "end": 5.0}
    assert jobs.requested == [(12, owner)]
    assert response.headers["cache-control"] == "no-store, private"
    assert response.headers["referrer-policy"] == "no-referrer"


def test_guest_audio_hides_unretained_expired_and_revoked_audio(tmp_path):
    projects = ProjectStore(tmp_path / "projects.sqlite3")
    shares = ShareStore(projects)
    owner = "alice@example.com"
    project = projects.create_project(owner, "Tune")
    projects.add_section(owner, project["id"], name="A", start_s=0, end_s=5,
                         content={}, job_id="12")
    made = shares.create_share(owner, project["id"])

    class RetentionJobs:
        retained = False
        expiry = "2099-01-01T00:00:00+00:00"
        def job(self, job_id, email):
            return {"sha": "x", "ext": ".wav", "consent_store_audio": int(self.retained),
                    "audio_expires": self.expiry}
        def job_audio_available(self, job):
            return bool(job["consent_store_audio"]) and dt.datetime.fromisoformat(job["audio_expires"]) > dt.datetime.now(dt.timezone.utc)
        def upload_path(self, sha, ext): raise AssertionError("should stop before path lookup")

    app = FastAPI()
    jobs = RetentionJobs()
    app.include_router(create_share_router(shares, projects, jobs))
    client = TestClient(app)
    url = f"/api/share/{made['token']}/sections/0/audio"
    # A valid share still cannot override the source job's retention deadline.
    assert client.get(url).status_code == 404
    jobs.retained = True
    jobs.expiry = "2000-01-01T00:00:00+00:00"
    assert client.get(url).status_code == 404
    with projects._connect() as db:
        db.execute("UPDATE project_shares SET expires_at=0 WHERE id=?", (made["id"],))
    assert client.get(url).status_code == 404
    with projects._connect() as db:
        db.execute("UPDATE project_shares SET expires_at=? WHERE id=?", (made["expires_at"], made["id"]))
    assert shares.revoke_share(owner, made["id"])
    assert client.get(url).status_code == 404


def _setup_real_store_client(tmp_path: Path):
    store = Store(tmp_path / "data")
    projects = ProjectStore(store.db_path)
    shares = ShareStore(projects)
    app = FastAPI()

    @app.middleware("http")
    async def identify(request: Request, call_next):
        request.state.user_email = request.headers.get("x-user")
        return await call_next(request)

    app.include_router(create_project_router(projects, store))
    app.include_router(create_share_router(shares, projects, store))
    return TestClient(app), store, projects, shares


def test_copy_clones_retained_audio_independently_and_survives_owner_deletion(monkeypatch, tmp_path):
    import melodify.share_routes as routes

    client, store, projects, shares = _setup_real_store_client(tmp_path)
    alice = "alice@msu.ac.th"
    bob = "bob@msu.ac.th"

    alice_bytes = b"ALICE-FULL-ORIGINAL-RECORDING-BYTES"
    alice_sha = hashlib.sha256(alice_bytes).hexdigest()
    alice_upload = store.upload_path(alice_sha, ".wav")
    alice_upload.write_bytes(alice_bytes)

    now_iso = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    alice_job_id = store.add_job(
        filename="alice-recording.wav",
        sha=alice_sha,
        ext=".wav",
        start_s=0.0,
        end_s=10.0,
        instrument="phin",
        lai="lai_yai",
        tuning="standard",
        cache_key="alice-cache-key-001",
        owner_email=alice,
        keep_audio_days=7,
        consent_audio=True,
        consent_store_audio=True,
        consent_version="v1",
        consent_at=now_iso,
    )
    alice_job = store.job(alice_job_id, alice)

    project = projects.create_project(alice, "Phin Lesson")
    projects.add_section(
        alice,
        project["id"],
        name="Intro",
        start_s=2.0,
        end_s=5.5,
        speed=0.75,
        loop_start_s=0.5,
        loop_end_s=2.5,
        content={
            "events": [{
                "midi_pitch": 62,
                "legato_marker": "slide",
                "legato_confidence": 0.91,
                "legato_source": "auto",
                "private_secret": "drop-me",
            }],
        },
        job_id=str(alice_job_id),
    )

    made = client.post(
        f"/api/projects/{project['id']}/shares",
        headers={"x-user": alice},
        json={},
    )
    assert made.status_code == 201
    share = made.json()

    segment_bytes = b"RIFF-DETERMINISTIC-SECTION-SEGMENT-ONLY"
    expected_bob_sha = hashlib.sha256(segment_bytes).hexdigest()
    render_calls: list[tuple[Path, float, float]] = []
    temp_files: list[Path] = []

    def fake_render(source: Path, start_s: float, end_s: float) -> Path:
        render_calls.append((source, start_s, end_s))
        out = tmp_path / f"rendered-{len(render_calls)}.wav"
        out.write_bytes(segment_bytes)
        temp_files.append(out)
        return out

    monkeypatch.setattr(routes, "_render_audio_segment", fake_render)

    copied = client.post(f"/api/share/{share['token']}/copy", headers={"x-user": bob})
    assert copied.status_code == 201
    assert copied.headers["cache-control"] == "no-store, private"
    body = copied.json()

    assert body["id"] != project["id"]
    assert body["name"] == "Phin Lesson"
    assert body["copied_audio_sections"] == 1
    assert body["skipped_audio_sections"] == 0
    assert render_calls == [(alice_upload, 2.0, 5.5)]
    assert len(temp_files) == 1 and not temp_files[0].exists()

    copied_section = body["sections"][0]
    assert copied_section["start_s"] == 0.0
    assert copied_section["end_s"] == 3.5
    assert copied_section["duration_s"] == 3.5
    assert copied_section["speed"] == 0.75
    assert copied_section["loop_start_s"] == 0.5
    assert copied_section["loop_end_s"] == 2.5
    assert copied_section["content"] == {
        "events": [{
            "midi_pitch": 62,
            "legato_marker": "slide",
            "legato_confidence": 0.91,
            "legato_source": "auto",
        }],
    }
    assert copied_section["job_id"] is not None
    bob_job_id = int(copied_section["job_id"])
    assert bob_job_id != alice_job_id

    bob_job = store.job(bob_job_id, bob)
    bob_sha = bob_job["sha"]
    assert bob_sha == expected_bob_sha
    assert bob_sha != alice_sha
    assert bob_job["owner_email"] == bob
    assert bob_job["filename"] == "Phin Lesson - Intro.wav"
    assert bob_job["ext"] == ".wav"
    assert bob_job["start_s"] == 0.0
    assert bob_job["end_s"] == 3.5
    assert bob_job["instrument"] == "phin"
    assert bob_job["lai"] == "lai_yai"
    assert bob_job["tuning"] == "standard"
    assert bob_job["consent_audio"] == 1
    assert bob_job["consent_store_audio"] == 1
    assert bob_job["consent_version"] == "shared-copy-v1"
    assert dt.datetime.fromisoformat(bob_job["audio_expires"]) <= dt.datetime.fromisoformat(alice_job["audio_expires"])
    assert store.has_owned_audio(bob, bob_sha) is True
    assert store.has_owned_audio(bob, alice_sha) is False

    # Alice revokes the share, deletes her project and job, and retention sweep runs.
    assert client.delete(f"/api/shares/{share['id']}", headers={"x-user": alice}).status_code == 204
    assert projects.delete_project(alice, project["id"]) is True
    store.delete_job(alice_job_id, alice)
    store.sweep_expired_audio()

    assert client.get(f"/api/share/{share['token']}").status_code == 404
    assert not alice_upload.exists()

    bob_upload = store.upload_path(bob_sha, ".wav")
    assert bob_upload.is_file()
    assert bob_upload.read_bytes() == segment_bytes
    assert store.job_audio_available(bob_job) is True
    assert store.has_owned_audio(bob, bob_sha) is True

    # Bob's copied project and its audio remain accessible and playable independently.
    bob_project_res = client.get(f"/api/projects/{body['id']}", headers={"x-user": bob})
    assert bob_project_res.status_code == 200
    assert bob_project_res.json()["sections"][0]["job_id"] == str(bob_job_id)

    bob_share = shares.create_share(bob, body["id"])
    playback = client.get(f"/api/share/{bob_share['token']}/sections/0/audio")
    assert playback.status_code == 200
    assert playback.content == segment_bytes
    assert render_calls[-1] == (bob_upload, 0.0, 3.5)


def test_copy_skips_unretained_and_expired_audio_sections(monkeypatch, tmp_path):
    import melodify.share_routes as routes

    client, store, projects, shares = _setup_real_store_client(tmp_path)
    alice = "alice@msu.ac.th"
    bob = "bob@msu.ac.th"
    now_iso = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")

    def fail_if_rendered(*_args, **_kwargs):
        raise AssertionError("unretained or expired audio must never be rendered")

    monkeypatch.setattr(routes, "_render_audio_segment", fail_if_rendered)

    # 1. Unretained job (consent_store_audio=False) even if upload file still exists on disk.
    unretained_sha = hashlib.sha256(b"unretained-audio").hexdigest()
    store.upload_path(unretained_sha, ".wav").write_bytes(b"unretained-audio")
    unretained_job_id = store.add_job(
        filename="unretained.wav",
        sha=unretained_sha,
        ext=".wav",
        start_s=0.0,
        end_s=8.0,
        instrument="phin",
        lai=None,
        tuning=None,
        cache_key="unretained-cache-001",
        owner_email=alice,
        keep_audio_days=7,
        consent_audio=True,
        consent_store_audio=False,
        consent_version="v1",
        consent_at=now_iso,
    )
    proj_unretained = projects.create_project(alice, "Unretained Song")
    projects.add_section(
        alice,
        proj_unretained["id"],
        name="Verse",
        start_s=1.0,
        end_s=4.0,
        content={"events": [{"midi_pitch": 60}]},
        job_id=str(unretained_job_id),
    )
    share_unretained = shares.create_share(alice, proj_unretained["id"])

    res_unretained = client.post(f"/api/share/{share_unretained['token']}/copy", headers={"x-user": bob})
    assert res_unretained.status_code == 201
    body_unretained = res_unretained.json()
    assert body_unretained["copied_audio_sections"] == 0
    assert body_unretained["skipped_audio_sections"] == 1
    assert body_unretained["sections"][0]["job_id"] is None
    assert body_unretained["sections"][0]["start_s"] == 1.0
    assert body_unretained["sections"][0]["end_s"] == 4.0
    assert store.jobs(bob) == []

    # 2. Expired job (consent_store_audio=True, audio_expires in the past).
    expired_sha = hashlib.sha256(b"expired-audio").hexdigest()
    store.upload_path(expired_sha, ".wav").write_bytes(b"expired-audio")
    expired_job_id = store.add_job(
        filename="expired.wav",
        sha=expired_sha,
        ext=".wav",
        start_s=0.0,
        end_s=8.0,
        instrument="guitar",
        lai=None,
        tuning=None,
        cache_key="expired-cache-001",
        owner_email=alice,
        keep_audio_days=7,
        consent_audio=True,
        consent_store_audio=True,
        consent_version="v1",
        consent_at=now_iso,
    )
    with store._db() as db:
        db.execute("UPDATE jobs SET audio_expires=? WHERE id=?", ("2000-01-01T00:00:00+00:00", expired_job_id))

    proj_expired = projects.create_project(alice, "Expired Song")
    projects.add_section(
        alice,
        proj_expired["id"],
        name="Chorus",
        start_s=2.0,
        end_s=5.0,
        content={"events": [{"midi_pitch": 67}]},
        job_id=str(expired_job_id),
    )
    share_expired = shares.create_share(alice, proj_expired["id"])

    res_expired = client.post(f"/api/share/{share_expired['token']}/copy", headers={"x-user": bob})
    assert res_expired.status_code == 201
    body_expired = res_expired.json()
    assert body_expired["copied_audio_sections"] == 0
    assert body_expired["skipped_audio_sections"] == 1
    assert body_expired["sections"][0]["job_id"] is None
    assert body_expired["sections"][0]["start_s"] == 2.0
    assert body_expired["sections"][0]["end_s"] == 5.0
    assert store.jobs(bob) == []


def test_copy_fails_closed_on_out_of_bounds_and_render_failure(monkeypatch, tmp_path):
    import melodify.share_routes as routes

    client, store, projects, shares = _setup_real_store_client(tmp_path)
    alice = "alice@msu.ac.th"
    bob = "bob@msu.ac.th"
    now_iso = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")

    sha = hashlib.sha256(b"bounded-audio").hexdigest()
    store.upload_path(sha, ".wav").write_bytes(b"bounded-audio")
    job_id = store.add_job(
        filename="bounded.wav",
        sha=sha,
        ext=".wav",
        start_s=1.0,
        end_s=4.0,
        instrument="phin",
        lai=None,
        tuning=None,
        cache_key="bounded-cache-001",
        owner_email=alice,
        keep_audio_days=7,
        consent_audio=True,
        consent_store_audio=True,
        consent_version="v1",
        consent_at=now_iso,
    )

    project = projects.create_project(alice, "Mixed")
    # Out of job bounds (job is 1..4, section is 0..5).
    projects.add_section(alice, project["id"], name="OutOfBounds", start_s=0.0, end_s=5.0,
                         content={"notes": []}, job_id=str(job_id))
    # In bounds, but renderer raises RuntimeError.
    projects.add_section(alice, project["id"], name="RenderFails", start_s=1.5, end_s=3.5,
                         content={"notes": []}, job_id=str(job_id))
    # Manual section with no job_id.
    projects.add_section(alice, project["id"], name="Manual", start_s=0.0, end_s=2.0,
                         content={"notes": []}, job_id=None)

    share = shares.create_share(alice, project["id"])
    attempted: list[tuple[float, float]] = []

    def failing_render(_source: Path, start_s: float, end_s: float) -> Path:
        attempted.append((start_s, end_s))
        raise RuntimeError("ffmpeg unavailable")

    monkeypatch.setattr(routes, "_render_audio_segment", failing_render)

    # Guest audio also rejects the out-of-bounds section fail-closed before calling renderer.
    assert client.get(f"/api/share/{share['token']}/sections/0/audio").status_code == 404
    assert attempted == []

    copied = client.post(f"/api/share/{share['token']}/copy", headers={"x-user": bob})
    assert copied.status_code == 201
    body = copied.json()
    assert body["copied_audio_sections"] == 0
    assert body["skipped_audio_sections"] == 3
    assert attempted == [(1.5, 3.5)]
    assert [s["job_id"] for s in body["sections"]] == [None, None, None]
    assert store.jobs(bob) == []
