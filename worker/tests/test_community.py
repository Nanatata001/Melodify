from melodify.community import CommunityStore

from test_web_session import setup


def test_public_score_like_and_note_suggestion_with_two_accounts(tmp_path, monkeypatch):
    with setup(tmp_path, monkeypatch) as client:
        def sign_in(credential):
            response = client.post("/api/auth/native/session", json={"credential": credential})
            assert response.status_code == 200
            return {"Authorization": f"Bearer {response.json()['token']}"}

        creator = sign_in("judge")
        contributor = sign_in("different")
        projects = "/api/community/projects"
        publication = client.put(projects, headers=creator, json={
            "client_project_id": "phin-demo",
            "title": "Phin demo",
            "instrument": "phin",
            "display_name": "Creator",
            "snapshot": {"sections": [{
                "id": "intro", "name": "Intro", "bpm": 90, "bars": 1, "state": "ok",
                "notes": [{"id": 1, "midi": 60, "s": 1, "beat": 0, "dur": 1}],
            }]},
        })
        assert publication.status_code == 200
        publication_id = publication.json()["id"]
        public_url = f"{projects}/{publication_id}"
        assert client.get(projects, params={"q": "Phin"}).json()[0]["id"] == publication_id
        assert client.post(f"{public_url}/like", headers=contributor).json() == {"liked": True, "likes": 1}

        proposal = client.post(f"{public_url}/suggestions", headers=contributor, json={
            "section_id": "intro", "note_id": 1, "proposed": {"midi": 62},
            "reason": "The first note is D.",
        })
        assert proposal.status_code == 201
        suggestion_id = proposal.json()["id"]
        accept_url = f"{public_url}/suggestions/{suggestion_id}/accept"
        assert client.get(public_url).json()["snapshot"]["sections"][0]["notes"][0]["midi"] == 60
        assert client.get("/api/community/profile", headers=contributor).json()["rank"]["accepted_edits"] == 0
        assert client.post(accept_url, headers=contributor).status_code == 404

        accepted = client.post(accept_url, headers=creator)
        assert accepted.status_code == 200
        assert accepted.json()["suggestion"]["status"] == "accepted"
        assert client.get(public_url).json()["snapshot"]["sections"][0]["notes"][0]["midi"] == 62
        rank = client.get("/api/community/profile", headers=contributor).json()["rank"]
        assert rank["accepted_edits"] == 1
        assert rank["name"] == "นักแกะลาย"

        assert client.delete(public_url, headers=contributor).status_code == 404
        assert client.delete(public_url, headers=creator).status_code == 204
        assert client.get(public_url).status_code == 404


def test_anonymous_list_is_cached_until_a_change(tmp_path, monkeypatch):
    store = CommunityStore(tmp_path / "community.sqlite3")
    reads = []
    real = store._list_public
    monkeypatch.setattr(store, "_list_public", lambda actor, *args: reads.append(actor) or real(actor, *args))
    snapshot = {"sections": [{"id": "a", "name": "A", "bpm": 90, "bars": 1, "state": "ok",
                              "notes": [{"id": 1, "midi": 60, "s": 1, "beat": 0, "dur": 1}]}]}
    assert store.list_public() == []
    first = store.publish("owner", "p1", "Song", "phin", "Creator", snapshot)
    listed = store.list_public()
    assert [item["id"] for item in listed] == [first["id"]]
    listed.clear()
    assert len(store.list_public()) == 1
    assert reads == [None, None]
    store.list_public(actor="owner")
    store.list_public(actor="owner")
    assert reads[2:] == ["owner", "owner"]
    store.unpublish("owner", first["id"])
    assert store.list_public() == []
