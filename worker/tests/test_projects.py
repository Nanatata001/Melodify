import json

import pytest

from melodify.projects import ProjectError, ProjectStore


@pytest.fixture
def store(tmp_path):
    return ProjectStore(tmp_path / "projects.sqlite3")


def section(store, owner, project, name="Verse", **kwargs):
    args = dict(name=name, start_s=2, end_s=12, content={"notes": [{"pitch": 4}]})
    args.update(kwargs)
    return store.add_section(owner, project["id"], **args)


def test_project_crud_is_owner_scoped_and_ids_are_stable(store):
    project = store.create_project("alice", "Song A")
    assert project["id"] and project["sections"] == []
    assert store.get_project("bob", project["id"]) is None
    assert store.update_project("bob", project["id"], name="steal") is None
    assert not store.delete_project("bob", project["id"])
    changed = store.update_project("alice", project["id"], name="Song B")
    assert changed["id"] == project["id"] and changed["name"] == "Song B"
    assert [p["id"] for p in store.list_projects("alice")] == [project["id"]]
    assert store.list_projects("bob") == []
    assert store.delete_project("alice", project["id"])
    assert store.get_project("alice", project["id"]) is None


def test_sections_are_independent_snapshots_and_reorder(store):
    p = store.create_project("alice", "Song")
    one = section(store, "alice", p, content={"notes": [1, 2]})
    two = section(store, "alice", p, "Chorus", start_s=0, end_s=5, content={"notes": [8]}, job_id="job-123")
    assert (one["position"], two["position"]) == (0, 1)
    assert store.reorder_sections("alice", p["id"], [two["id"], one["id"]])[0]["id"] == two["id"]
    changed = store.update_section("alice", p["id"], one["id"], name="Verse 2", start_s=1, end_s=4,
                                   content={"notes": [3]}, speed=0.8, loop_start_s=0.5, loop_end_s=2)
    assert changed["id"] == one["id"] and changed["content"] == {"notes": [3]}
    assert changed["duration_s"] == 3 and changed["loop_end_s"] == 2
    fetched = store.get_project("alice", p["id"])
    assert [s["id"] for s in fetched["sections"]] == [two["id"], one["id"]]
    assert fetched["sections"][0]["content"] == {"notes": [8]}
    assert fetched["sections"][0]["job_id"] == "job-123"
    assert store.delete_section("alice", p["id"], two["id"])
    assert store.get_project("alice", p["id"])["sections"][0]["position"] == 0
    assert not store.delete_section("bob", p["id"], one["id"])


def test_section_may_be_longer_than_30_seconds(store):
    p = store.create_project("alice", "Song")
    s = store.add_section("alice", p["id"], name="ทั้งเพลง", start_s=0, end_s=134, content={})
    assert s["end_s"] - s["start_s"] == 134


@pytest.mark.parametrize("fields", [
    {"name": " "},
    {"start_s": -1},
    {"end_s": 601},
    {"end_s": 0},
    {"speed": 0.49},
    {"speed": 1.26},
    {"loop_start_s": 1},
    {"loop_start_s": 0, "loop_end_s": 11},
    {"content": [1]},
    {"content": {"x": float("nan")}},
])
def test_section_validation(store, fields):
    p = store.create_project("alice", "Song")
    args = dict(name="Verse", start_s=0, end_s=10, content={})
    args.update(fields)
    with pytest.raises(ProjectError):
        store.add_section("alice", p["id"], **args)
    assert store.get_project("alice", p["id"])["sections"] == []


def test_missing_resource_and_reorder_validation_are_safe(store):
    with pytest.raises(ProjectError):
        store.add_section("alice", "missing", name="x", start_s=0, end_s=1, content={})
    p = store.create_project("alice", "Song")
    a = section(store, "alice", p)
    with pytest.raises(ProjectError):
        store.reorder_sections("alice", p["id"], ["foreign-id"])
    assert store.update_section("bob", p["id"], a["id"], name="x", start_s=0, end_s=1, content={}) is None
    assert json.loads(json.dumps(store.get_project("alice", p["id"])["sections"][0]["content"])) == {"notes": [{"pitch": 4}]}
