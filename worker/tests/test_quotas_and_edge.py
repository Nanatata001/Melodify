"""Per-account quotas, community list metadata, and the optional edge secret."""

import json
import sqlite3

import pytest
from fastapi.testclient import TestClient

from melodify import community, projects
from melodify.community import CommunityError, CommunityStore
from melodify.projects import ProjectError, ProjectStore
from melodify.server import create_app


def _snapshot(midi=60, state="ok"):
    note = {"id": 1, "midi": midi, "beat": 0, "dur": 1, "s": 1, "tag": None}
    return {"sections": [{"id": "s1", "name": "A", "bpm": 100, "bars": 1, "state": state, "notes": [note]}]}


def test_publication_quota_and_version_history_are_bounded(tmp_path, monkeypatch):
    monkeypatch.setattr(community, "_MAX_PUBLICATIONS", 2)
    monkeypatch.setattr(community, "_MAX_VERSIONS", 3)
    store = CommunityStore(tmp_path / "c.sqlite")
    for midi in range(60, 70):
        store.publish("a", "p1", "Song", "phin", "Alice", _snapshot(midi))
    with sqlite3.connect(store.path) as db:
        kept = [json.loads(r[0])["sections"][0]["notes"][0]["midi"]
                for r in db.execute("SELECT snapshot_json FROM community_versions ORDER BY rowid")]
    assert kept == [66, 67, 68]  # the newest earlier versions
    store.publish("a", "p2", "Song", "phin", "Alice", _snapshot())
    with pytest.raises(CommunityError, match="at most"):
        store.publish("a", "p3", "Song", "phin", "Alice", _snapshot())
    store.publish("a", "p1", "Renamed", "phin", "Alice", _snapshot())  # updating still works
    store.publish("b", "p1", "Song", "phin", "Bobby", _snapshot())  # other accounts are not affected


def test_list_metadata_is_filled_in_for_a_database_from_before_the_columns(tmp_path):
    path = tmp_path / "c.sqlite"
    CommunityStore(path).publish("a", "p1", "Song", "phin", "Alice", _snapshot(state="edit"))
    with sqlite3.connect(path) as db:
        db.execute("ALTER TABLE community_publications DROP COLUMN section_count")
        db.execute("ALTER TABLE community_publications DROP COLUMN edited")
    item, = CommunityStore(path).list_public()
    assert (item["section_count"], item["status"]) == (1, "creator_edited")


def test_project_quota(tmp_path, monkeypatch):
    monkeypatch.setattr(projects, "MAX_PROJECTS", 2)
    store = ProjectStore(tmp_path / "p.sqlite")
    snapshot = {"title": "Song", "updatedAt": 1}
    saved = store.put_v13_project("a", "c1", snapshot)
    store.create_project("a", "two")
    with pytest.raises(ProjectError, match="at most"):
        store.create_project("a", "three")
    with pytest.raises(ProjectError, match="at most"):
        store.put_v13_project("a", "c2", snapshot)
    store.put_v13_project("a", "c1", {**snapshot, "updatedAt": 2}, saved["revision"])  # saving still works


def test_edge_secret_closes_the_direct_way_in(tmp_path, monkeypatch, caplog):
    monkeypatch.setenv("MELODIFY_EDGE_SECRET", "edge-value")
    client = TestClient(create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "missing"))
    assert client.get("/api/health").status_code == 200  # keep-alive and Render's own check
    assert client.get("/api/community/projects").status_code == 403
    assert client.get("/api/community/projects", headers={"X-Melodify-Edge": "wrong"}).status_code == 403
    assert client.get("/api/community/projects", headers={"X-Melodify-Edge": "edge-value"}).status_code == 200
    assert "Rejected request: 403" in caplog.text and "edge-value" not in caplog.text
