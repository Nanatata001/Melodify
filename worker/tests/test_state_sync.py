"""Data kept in D1 has to survive a wiped disk; the D1 side is faked with the same contract."""

import json
import sqlite3

import pytest
from fastapi.testclient import TestClient

from melodify import community, projects, state_sync
from melodify.community import CommunityError
from melodify.projects import ProjectError, ProjectStore
from melodify.server import create_app

SECRET = "s" * 40
SNAPSHOT = {"sections": [{"id": "s1", "name": "ลาย", "bpm": 100, "bars": 1, "state": "ok",
                          "notes": [{"id": 1, "midi": 60, "beat": 0, "dur": 1, "s": 1, "tag": None}]}]}


@pytest.fixture
def cloud(monkeypatch):
    class Cloud:
        rows, seq, down, during_save = {}, 0, False, None

        def call(self, _sync, query="", body=None):
            if self.down:
                raise OSError("unreachable")
            if body is None:
                after = int(query.split("=")[1])
                found = sorted(((seq, *key, data) for key, (seq, data) in self.rows.items() if seq > after))
                return {"rows": [{"seq": s, "tbl": t, "key": k, "data": d} for s, t, k, d in found[:3]]}
            for table, key, data in json.loads(body):
                self.seq += 1
                self.rows[table, key] = (self.seq, data)
            if self.during_save:
                self.during_save, action = None, self.during_save
                action()
            return {"ok": True}

    fake = Cloud()
    fake.rows = {}
    monkeypatch.setattr(state_sync.StateSync, "_call", lambda self, query="", body=None: fake.call(self, query, body))
    monkeypatch.setenv("MELODIFY_STATE_SECRET", SECRET)
    monkeypatch.setenv("MELODIFY_HMAC_SECRET", "h" * 40)
    return fake


def _server(path):
    app = create_app(data_dir=path, web_dist=path / "missing")
    return app, app.state.account_deletion, app.state.state_sync


def test_everything_that_matters_survives_a_wiped_disk(tmp_path, cloud):
    _, parts, sync = _server(tmp_path / "one")
    assert sync.sync()
    owner = parts._sessions.owner("sub-1", "a@msu.ac.th", "msu.ac.th")
    logged_out = parts._sessions.create(owner, "a@msu.ac.th", True, None)
    kept = parts._sessions.create(owner, "a@msu.ac.th", True, None)
    parts._sessions.revoke(logged_out)
    saved = parts._projects.put_v13_project(owner, "c1", {"title": "เพลง", "updatedAt": 1, "compositionItems": []})
    share = parts._shares.create_share(owner, saved["id"], None)
    publication = parts._community.publish(owner, "c1", "เพลง", "phin", "Alice", SNAPSHOT)
    parts._community.set_like("b", publication["id"], True)
    parts._community.set_like("b", publication["id"], True)  # INSERT OR IGNORE
    gone = parts._community.publish(owner, "c2", "ลบ", "phin", "Alice", SNAPSHOT)
    assert sync.sync()
    with sqlite3.connect(sync._path) as db:
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("DELETE FROM community_publications WHERE id=?", (gone["id"],))
    assert sync.sync()

    _, parts, sync = _server(tmp_path / "two")
    assert sync.sync()
    assert parts._sessions.lookup(logged_out) is None
    assert parts._sessions.lookup(kept)[0] == owner == parts._sessions.owner("sub-1", "changed@x.com", "")
    assert parts._projects.list_v13_projects(owner) == [saved]
    assert parts._shares.resolve(share["token"]) is not None
    item, = parts._community.list_public("b")
    assert (item["id"], item["likes"], item["liked"]) == (publication["id"], 1, True)
    with sqlite3.connect(sync._path) as db:
        assert db.execute("SELECT COUNT(*) FROM state_outbox").fetchone() == (0,)  # nothing is sent back

    assert parts.run(owner)["status"] == "deleted"
    assert sync.sync()
    _, parts, sync = _server(tmp_path / "three")
    assert sync.sync()
    assert parts._sessions.lookup(kept) is None
    assert parts._projects.list_v13_projects(owner) == [] == parts._community.list_public("b")


def test_a_newer_local_change_is_never_lost(tmp_path, cloud):
    _, old, old_sync = _server(tmp_path / "old")
    _, new, new_sync = _server(tmp_path / "new")
    assert old_sync.sync() and new_sync.sync()
    old._community.set_profile("a", "Before")
    cloud.during_save = lambda: old._community.set_profile("a", "During")
    assert old_sync.sync()  # changed again while it was being sent
    new._community.set_profile("a", "Newest")
    new_sync._pull()
    assert new._community.get_profile("a")["display_name"] == "Newest"
    assert new_sync.sync()
    old_sync._pull()
    assert old._community.get_profile("a")["display_name"] == "Newest"


def test_saved_data_routes_wait_until_it_is_loaded(tmp_path, cloud):
    cloud.down = True
    app, parts, sync = _server(tmp_path / "data")
    with TestClient(app) as client:
        assert client.get("/api/health").json()["saved_data"] == "loading"
        assert client.get("/api/community/projects").status_code == 503
        cloud.down = False
        assert sync.sync()
        assert client.get("/api/health").json()["saved_data"] == "ready"
        assert client.get("/api/community/projects").status_code == 200
        parts._community.set_profile("a", "Last")
    assert ("community_profiles", '["a"]') in cloud.rows  # sent while stopping


def test_a_short_secret_is_refused_and_no_secret_means_off(tmp_path, monkeypatch):
    monkeypatch.setenv("MELODIFY_STATE_SECRET", "short")
    with pytest.raises(ValueError, match="MELODIFY_STATE_SECRET"):
        create_app(data_dir=tmp_path / "a", web_dist=tmp_path / "missing")
    monkeypatch.setenv("MELODIFY_STATE_SECRET", "")
    app = create_app(data_dir=tmp_path / "a", web_dist=tmp_path / "missing")
    assert app.state.state_sync is None
    assert TestClient(app).get("/api/health").json()["saved_data"] == "off"


def test_one_account_cannot_fill_the_storage(tmp_path, monkeypatch):
    monkeypatch.setattr(community, "_MAX_ACCOUNT_BYTES", 300)
    store = community.CommunityStore(tmp_path / "c.sqlite")
    store.publish("a", "p1", "Song", "phin", "Alice", SNAPSHOT)
    store.publish("a", "p1", "Again", "phin", "Alice", SNAPSHOT)
    with pytest.raises(CommunityError, match="too large together"):
        store.publish("a", "p2", "Song", "phin", "Alice", SNAPSHOT)
    monkeypatch.setattr(projects, "MAX_ACCOUNT_BYTES", 150)
    saved = ProjectStore(tmp_path / "p.sqlite")
    first = saved.put_v13_project("a", "c1", {"title": "Song", "updatedAt": 1, "x": "y" * 60})
    saved.put_v13_project("a", "c1", {"title": "Song", "updatedAt": 2, "x": "z" * 60}, first["revision"])
    with pytest.raises(ProjectError, match="too large together"):
        saved.put_v13_project("a", "c2", {"title": "Song", "updatedAt": 1, "x": "y" * 60})
