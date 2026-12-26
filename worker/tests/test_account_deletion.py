import datetime as dt
import logging

from fastapi.testclient import TestClient

from melodify.account_deletion import AccountDeletion
from melodify.community import CommunityStore
from melodify.d1_sessions import D1Sessions
from melodify.projects import ProjectStore
from melodify.server import Store
from melodify.shares import ShareStore
from melodify.web_session import WebSessions
from test_d1_server import MemoryD1, make_app

OWNER = "alice.secret@msu.ac.th"
OTHER = "bob@msu.ac.th"
SNAPSHOT = {"sections": [{"id": "intro", "name": "Intro", "bpm": 90, "bars": 1, "state": "ok",
                          "notes": [{"id": 1, "midi": 60, "s": 1, "beat": 0, "dur": 1}]}]}


class StubQueue:
    def __init__(self):
        self.cancelled = []

    def cancel_owner(self, owner):
        self.cancelled.append(owner)
        return 2

    def unless_active(self, sha, action, exclude_job_id=None):
        action()


class CloudD1(MemoryD1):
    """MemoryD1 plus the project tables, recording every statement."""

    def __init__(self):
        super().__init__()
        self.db.executescript("""
            CREATE TABLE private_project_snapshots (owner TEXT NOT NULL, id TEXT, updated_at TEXT);
            CREATE TABLE private_project_rate_limits (owner TEXT NOT NULL, n INTEGER);
        """)
        self.statements = []

    def batch(self, statements):
        self.statements.extend(sql for sql, _ in statements)
        return super().batch(statements)


def _job(owner, sha, cache_key):
    return dict(filename="c.wav", sha=sha, ext=".wav", start_s=0.0, end_s=10.0, instrument="phin", lai="yai",
                tuning=None, cache_key=cache_key, owner_email=owner, keep_audio_days=30, consent_audio=True,
                consent_store_audio=True, consent_version="pilot-v1",
                consent_at=dt.datetime.now(dt.timezone.utc).isoformat())


def build(tmp_path, sessions=None):
    store = Store(tmp_path / "data")
    projects = ProjectStore(store.db_path)
    shares = ShareStore(projects)
    community = CommunityStore(projects.path)
    sessions = sessions or WebSessions(store.db_path, "policy", secret="s" * 40)
    queue = StubQueue()
    deletion = AccountDeletion(store.db_path, sessions=sessions, store=store, projects=projects, shares=shares,
                               community=community, queue=lambda: queue)
    return store, projects, shares, community, sessions, queue, deletion


def populate(store, projects, shares, community):
    for owner in (OWNER, OTHER):
        project = projects.create_project(owner, "p-" + owner[:3])
        shares.create_share(owner, project["id"])
        community.publish(owner, "c1", "Title", "phin", "Name", SNAPSHOT)
        store.add_job(**_job(owner, ("a" if owner == OWNER else "b") * 64, "k-" + owner[:3]))
    pub = community.list_public()[0]["id"]
    community.set_like(OWNER, pub, True)
    community.set_like(OTHER, pub, True)


def counts(store, projects, community, owner):
    with store._db() as db:
        mapping = db.execute("select count(*) from google_members where owner=?", (owner,)).fetchone()[0]
    with community._connect() as db:
        pubs = db.execute("select count(*) from community_publications where owner=?", (owner,)).fetchone()[0]
        likes = db.execute("select count(*) from community_likes where actor=?", (owner,)).fetchone()[0]
        profiles = db.execute("select count(*) from community_profiles where owner=?", (owner,)).fetchone()[0]
    with projects._connect() as db:
        shares = db.execute("select count(*) from project_shares sh join projects p on p.id=sh.project_id "
                            "where p.owner=?", (owner,)).fetchone()[0]
    return dict(projects=len(projects.list_projects(owner)), jobs=len(store.jobs(owner)), mapping=mapping,
                pubs=pubs, likes=likes, profiles=profiles, shares=shares)


def test_sqlite_full_deletion_removes_every_store_and_keeps_others(tmp_path):
    store, projects, shares, community, sessions, queue, deletion = build(tmp_path)
    sessions.owner("sub-alice", OWNER, "msu.ac.th")
    sessions.owner("sub-bob", OTHER, "msu.ac.th")
    populate(store, projects, shares, community)
    (store.data / "corrections.jsonl").write_text(
        '{"owner_hmac": "%s", "patch_id": "x"}\n{"owner_hmac": "%s", "patch_id": "y"}\n'
        % (store.owner_hmac(OWNER), store.owner_hmac(OTHER)), encoding="utf-8")
    before = counts(store, projects, community, OWNER)
    assert all(before[k] for k in before)

    result = deletion.run(OWNER)

    assert result == {"status": "deleted", "deleted_jobs": 1, "cancelled_queue_jobs": 2}
    assert all(v == 0 for v in counts(store, projects, community, OWNER).values())
    assert all(counts(store, projects, community, OTHER).values())
    assert "patch_id\": \"y" in (store.data / "corrections.jsonl").read_text(encoding="utf-8")
    assert "\"x\"" not in (store.data / "corrections.jsonl").read_text(encoding="utf-8")
    assert deletion.pending_owners() == []
    # The person can sign up again with a fresh identity.
    assert sessions.owner("sub-alice", OWNER, "msu.ac.th") == OWNER


def test_failure_in_cloud_step_is_recorded_and_rerun_resumes(tmp_path, monkeypatch):
    store, projects, shares, community, sessions, queue, deletion = build(tmp_path)
    sessions.owner("sub-alice", OWNER, "msu.ac.th")
    populate(store, projects, shares, community)
    attempts = {"n": 0}

    def flaky(owner):
        attempts["n"] += 1
        if attempts["n"] == 1:
            raise RuntimeError("cloud down")

    monkeypatch.setattr(sessions, "delete_owner_storage", flaky)

    assert deletion.run(OWNER) == {"status": "pending", "step": "cloud"}
    assert deletion.pending_owners() == [OWNER]
    with deletion._connect() as db:
        assert db.execute("select step, attempts from account_deletions").fetchone() == ("cloud", 1)
    assert counts(store, projects, community, OWNER)["mapping"] == 1  # identity kept until the end
    queue.cancelled.clear()

    result = deletion.run(OWNER)

    assert result["status"] == "deleted"
    assert queue.cancelled == []  # earlier steps were not repeated
    assert deletion.pending_owners() == []
    assert all(v == 0 for v in counts(store, projects, community, OWNER).values())


def test_resume_all_finishes_pending_deletions(tmp_path):
    store, projects, shares, community, sessions, queue, deletion = build(tmp_path)
    populate(store, projects, shares, community)
    deletion._record(OWNER, "local_data", failed=True)
    deletion.resume_all()
    assert deletion.pending_owners() == []
    assert counts(store, projects, community, OWNER)["projects"] == 0


def test_d1_backend_issues_expected_delete_statements(tmp_path):
    d1 = CloudD1()
    sessions = D1Sessions("policy", secret="s" * 40, client=d1)
    owner = sessions.owner("123", "u@example.org", "*")
    d1.db.execute("insert into private_project_snapshots values (?, 'p', 't')", (owner,))
    d1.db.execute("insert into private_project_snapshots values ('google:other', 'p', 't')")
    d1.db.execute("insert into private_project_rate_limits values (?, 1)", (owner,))
    store, projects, shares, community, _, queue, deletion = build(tmp_path, sessions)
    d1.statements.clear()

    assert deletion.run(owner)["status"] == "deleted"

    joined = "\n".join(d1.statements)
    assert "UPDATE auth_members SET disabled=1 WHERE owner=?" in joined
    assert "DELETE FROM private_project_snapshots WHERE owner=?" in joined
    assert "DELETE FROM private_project_rate_limits WHERE owner=?" in joined
    assert "DELETE FROM auth_members WHERE owner=?" in joined
    assert d1.statements.index("UPDATE auth_members SET disabled=1 WHERE owner=?") == 0
    assert d1.db.execute("select count(*) from private_project_snapshots").fetchone()[0] == 1
    assert d1.db.execute("select count(*) from private_project_rate_limits").fetchone()[0] == 0
    assert d1.db.execute("select count(*) from auth_members").fetchone()[0] == 0
    assert sessions.owner("123", "u@example.org", "*") == owner  # fresh sign-up works


def test_logs_never_contain_owner_identity(tmp_path, monkeypatch, caplog):
    store, projects, shares, community, sessions, queue, deletion = build(tmp_path)

    def boom(owner):
        raise RuntimeError(f"failed for {owner}")

    monkeypatch.setattr(sessions, "delete_owner_storage", boom)
    with caplog.at_level(logging.DEBUG):
        deletion.run(OWNER)
    assert "alice" not in caplog.text and OWNER not in caplog.text
    assert "step=cloud" in caplog.text and "RuntimeError" in caplog.text


def test_api_delete_account_d1_success_and_pending(tmp_path, monkeypatch):
    d1 = CloudD1()
    client = TestClient(make_app(tmp_path, monkeypatch, d1), base_url="https://api.example.test")
    token = client.post("/api/auth/native/session", json={"credential": "test", "remember": True}).json()["token"]
    headers = {"Authorization": f"Bearer {token}"}
    real = D1Sessions.delete_owner_storage
    calls = {"n": 0}

    def flaky(self, owner):
        calls["n"] += 1
        if calls["n"] == 1:
            raise RuntimeError("down")
        return real(self, owner)

    monkeypatch.setattr(D1Sessions, "delete_owner_storage", flaky)

    first = client.delete("/api/account", headers=headers)
    assert first.status_code == 202 and first.json() == {"ok": False, "status": "pending"}
    assert client.get("/api/auth/me", headers=headers).status_code == 401  # revoked in step 1
    # Startup-style resume finishes the deletion.
    client.app.state.account_deletion.resume_all()
    assert d1.db.execute("select count(*) from auth_members").fetchone()[0] == 0



def test_api_delete_account_d1_success_response_keys(tmp_path, monkeypatch):
    d1 = CloudD1()
    client = TestClient(make_app(tmp_path, monkeypatch, d1), base_url="https://api.example.test")
    token = client.post("/api/auth/native/session", json={"credential": "test", "remember": True}).json()["token"]
    response = client.delete("/api/account", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 200
    body = response.json()
    assert body["ok"] is True and body["deleted_jobs"] == 0 and body["cancelled_queue_jobs"] == 0


def test_pending_deletion_blocks_relogin_and_active_requests(tmp_path, monkeypatch):
    from melodify import server as srv
    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "cid.apps.googleusercontent.com")
    monkeypatch.setenv("MELODIFY_ALLOWED_DOMAIN", "msu.ac.th")
    monkeypatch.setenv("MELODIFY_CORS_ORIGINS", "https://api.example.test")
    monkeypatch.setenv("MELODIFY_SESSION_BACKEND", "sqlite")
    monkeypatch.setenv("MELODIFY_HMAC_SECRET", "s" * 40)
    monkeypatch.setattr(srv, "verify_google_claims",
                        lambda *_a, **_kw: {"sub": "sub-alice", "email": OWNER, "hd": "msu.ac.th", "email_verified": True})
    app = srv.create_app(data_dir=tmp_path / "data")
    client = TestClient(app, base_url="https://api.example.test")

    login = client.post("/api/auth/native/session", json={"credential": "tok", "remember": True})
    assert login.status_code == 200
    token = login.json()["token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Simulate step 1 (revoke) failing so the token would still be valid in WebSessions alone.
    real_revoke = app.state.account_deletion._sessions.revoke_owner
    def fail_revoke(_owner):
        raise RuntimeError("transient error")

    monkeypatch.setattr(app.state.account_deletion._sessions, "revoke_owner", fail_revoke)
    res = client.delete("/api/account", headers=headers)
    assert res.status_code == 202 and res.json() == {"ok": False, "status": "pending"}
    assert app.state.account_deletion.is_pending(OWNER) is True

    # Active token must fail closed while deletion is pending.
    assert client.get("/api/auth/me", headers=headers).status_code == 401
    # Re-login (native and web) must be rejected with 409 while deletion is pending.
    assert client.post("/api/auth/native/session", json={"credential": "tok", "remember": True}).status_code == 409
    assert client.post("/api/auth/session", json={"credential": "tok", "remember": True},
                       headers={"Origin": "https://api.example.test"}).status_code == 409

    # Once deletion completes, fresh login succeeds.
    monkeypatch.setattr(app.state.account_deletion._sessions, "revoke_owner", real_revoke)
    app.state.account_deletion.resume_all()
    assert app.state.account_deletion.is_pending(OWNER) is False
    again = client.post("/api/auth/native/session", json={"credential": "tok", "remember": True})
    assert again.status_code == 200


def test_lifespan_periodic_loop_resumes_pending_deletion(tmp_path, monkeypatch):
    import time
    d1 = CloudD1()
    app = make_app(tmp_path, monkeypatch, d1)
    owner = app.state.account_deletion._sessions.owner("123", "u@example.org", "*")
    app.state.account_deletion._record(owner, "cloud", failed=True)
    assert app.state.account_deletion.is_pending(owner) is True

    with TestClient(app, base_url="https://api.example.test"):
        deadline = time.monotonic() + 3.0
        while app.state.account_deletion.is_pending(owner) and time.monotonic() < deadline:
            time.sleep(0.05)

    assert app.state.account_deletion.is_pending(owner) is False
    assert d1.db.execute("select count(*) from auth_members").fetchone()[0] == 0
