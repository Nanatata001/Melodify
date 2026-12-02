import hashlib

import pytest

from melodify.projects import ProjectError, ProjectStore
from melodify.shares import ShareStore


@pytest.fixture
def stores(tmp_path):
    projects = ProjectStore(tmp_path / "projects.sqlite3")
    return projects, ShareStore(projects)


def test_share_token_is_hashed_and_guest_projection_is_whitelisted(stores):
    projects, shares = stores
    project = projects.create_project("alice", "My song")
    projects.add_section("alice", project["id"], name="Verse", start_s=2, end_s=5,
                         content={"notes": [{"midi_pitch": 64, "confidence": 0.9,
                                              "private_email": "secret@example.com"}],
                                  "private_metadata": "do not expose"}, job_id="internal-job")

    created = shares.create_share("alice", project["id"])
    assert created["token"]
    with projects._connect() as db:
        row = db.execute("SELECT token_hash FROM project_shares WHERE id=?", (created["id"],)).fetchone()
    assert row["token_hash"] == hashlib.sha256(created["token"].encode()).hexdigest()
    assert created["token"] not in row["token_hash"]

    public = shares.resolve(created["token"])
    assert public == {
        "name": "My song",
        "sections": [{
            "name": "Verse", "position": 0, "start_s": 2.0, "end_s": 5.0,
            "duration_s": 3.0, "speed": 1.0, "loop_start_s": None, "loop_end_s": None,
            "content": {"notes": [{"midi_pitch": 64, "confidence": 0.9}]},
        }],
    }
    assert "owner" not in public and "job_id" not in public and "id" not in public


def test_share_creation_and_revocation_are_owner_scoped(stores):
    projects, shares = stores
    project = projects.create_project("alice", "Song")
    with pytest.raises(ProjectError, match="project not found"):
        shares.create_share("bob", project["id"])
    created = shares.create_share("alice", project["id"])
    assert not shares.revoke_share("bob", created["id"])
    assert shares.resolve(created["token"]) is not None
    assert shares.revoke_share("alice", created["id"])
    assert not shares.revoke_share("alice", created["id"])
    assert shares.resolve(created["token"]) is None


def test_owner_lists_active_metadata_without_bearer_secret(stores):
    projects, shares = stores
    project = projects.create_project("alice", "Song")
    other = projects.create_project("bob", "Other")
    active = shares.create_share("alice", project["id"])
    expired = shares.create_share("alice", project["id"])
    revoked = shares.create_share("alice", project["id"])
    with projects._connect() as db:
        db.execute("UPDATE project_shares SET expires_at=0 WHERE id=?", (expired["id"],))
    shares.revoke_share("alice", revoked["id"])
    metadata = shares.list_shares("alice", project["id"])
    assert metadata == [{"id": active["id"], "expires_at": active["expires_at"], "created_at": metadata[0]["created_at"]}]
    assert set(metadata[0]) == {"id", "expires_at", "created_at"}
    assert active["token"] not in str(metadata)
    with pytest.raises(ProjectError, match="project not found"):
        shares.list_shares("alice", other["id"])


def test_expired_shares_are_not_resolvable(stores):
    projects, shares = stores
    project = projects.create_project("alice", "Song")
    created = shares.create_share("alice", project["id"], expires_in_seconds=60)
    with projects._connect() as db:
        db.execute("UPDATE project_shares SET expires_at=0 WHERE id=?", (created["id"],))
    assert shares.resolve(created["token"]) is None


@pytest.mark.parametrize("lifetime", [0, -1, 1.5, True, ShareStore.MAX_EXPIRY_SECONDS + 1])
def test_expiry_lifetime_is_validated(stores, lifetime):
    projects, shares = stores
    project = projects.create_project("alice", "Song")
    with pytest.raises(ProjectError, match="expires_in_seconds"):
        shares.create_share("alice", project["id"], expires_in_seconds=lifetime)


def test_content_allowlist_preserves_legato_metadata_and_drops_unknown_keys(stores):
    projects, shares = stores
    project = projects.create_project("alice", "Legato tune")
    projects.add_section(
        "alice",
        project["id"],
        name="Phrase",
        start_s=0,
        end_s=4,
        content={
            "events": [{
                "midi_pitch": 64,
                "legato_marker": "hammer_on",
                "legato_confidence": 0.87,
                "legato_source": "auto",
                "private_note": "must-drop",
            }],
            "internal_only": True,
        },
        job_id="99",
    )

    created = shares.create_share("alice", project["id"])
    public = shares.resolve(created["token"])
    assert public == {
        "name": "Legato tune",
        "sections": [{
            "name": "Phrase",
            "position": 0,
            "start_s": 0.0,
            "end_s": 4.0,
            "duration_s": 4.0,
            "speed": 1.0,
            "loop_start_s": None,
            "loop_end_s": None,
            "content": {
                "events": [{
                    "midi_pitch": 64,
                    "legato_marker": "hammer_on",
                    "legato_confidence": 0.87,
                    "legato_source": "auto",
                }],
            },
        }],
    }


def test_resolve_copy_sources_returns_internal_owner_and_job_id_without_leaking_in_resolve(stores):
    projects, shares = stores
    project = projects.create_project("alice@msu.ac.th", "Lesson")
    projects.add_section(
        "alice@msu.ac.th",
        project["id"],
        name="WithAudio",
        start_s=1.5,
        end_s=4.5,
        speed=0.75,
        loop_start_s=0.5,
        loop_end_s=2.0,
        content={"events": [{"midi_pitch": 62, "legato_confidence": 0.9, "legato_source": "manual", "secret": "x"}]},
        job_id="42",
    )
    projects.add_section(
        "alice@msu.ac.th",
        project["id"],
        name="Manual",
        start_s=0,
        end_s=2,
        content={"notes": []},
        job_id=None,
    )

    created = shares.create_share("alice@msu.ac.th", project["id"])
    public = shares.resolve(created["token"])
    assert "owner" not in public
    assert all("job_id" not in sec for sec in public["sections"])

    internal = shares.resolve_copy_sources(created["token"])
    assert internal == {
        "name": "Lesson",
        "owner": "alice@msu.ac.th",
        "sections": [
            {
                "name": "WithAudio",
                "position": 0,
                "start_s": 1.5,
                "end_s": 4.5,
                "duration_s": 3.0,
                "speed": 0.75,
                "loop_start_s": 0.5,
                "loop_end_s": 2.0,
                "content": {"events": [{"midi_pitch": 62, "legato_confidence": 0.9, "legato_source": "manual"}]},
                "job_id": "42",
            },
            {
                "name": "Manual",
                "position": 1,
                "start_s": 0.0,
                "end_s": 2.0,
                "duration_s": 2.0,
                "speed": 1.0,
                "loop_start_s": None,
                "loop_end_s": None,
                "content": {"notes": []},
                "job_id": None,
            },
        ],
    }

    assert shares.resolve_copy_sources("") is None
    assert shares.resolve_copy_sources("unknown-token") is None

    with projects._connect() as db:
        db.execute("UPDATE project_shares SET expires_at=0 WHERE id=?", (created["id"],))
    assert shares.resolve_copy_sources(created["token"]) is None

    with projects._connect() as db:
        db.execute("UPDATE project_shares SET expires_at=? WHERE id=?", (created["expires_at"], created["id"]))
    assert shares.revoke_share("alice@msu.ac.th", created["id"])
    assert shares.resolve_copy_sources(created["token"]) is None
def test_shared_guitar_capo_survives_sanitization(stores):
    projects, shares = stores
    project = projects.create_project("alice@msu.ac.th", "Guitar")
    projects.add_section(
        "alice@msu.ac.th", project["id"], name="Capo",
        start_s=0, end_s=2,
        content={
            "instrument": "guitar", "lai": "auto", "tuning": "standard",
            "capo": 2, "result": {"capo": 2, "events": [{"midi_pitch": 66}]},
            "secret": "hidden",
        },
    )
    created = shares.create_share("alice@msu.ac.th", project["id"])
    content = shares.resolve(created["token"])["sections"][0]["content"]
    assert content["capo"] == 2
    assert content["result"]["capo"] == 2
    assert "secret" not in content
    copied = shares.resolve_copy_sources(created["token"])["sections"][0]["content"]
    assert copied["capo"] == 2
    assert copied["result"]["capo"] == 2
    assert "secret" not in copied
