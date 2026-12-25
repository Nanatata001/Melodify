import threading

from fastapi.testclient import TestClient

from melodify import server
from melodify.server import create_app


def test_expo_web_routes_fall_back_to_index_but_missing_files_stay_404(tmp_path):
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<html>melodify</html>", encoding="utf-8")
    client = TestClient(create_app(data_dir=tmp_path / "data", web_dist=dist))
    assert client.get("/studio").text == "<html>melodify</html>"
    assert client.get("/_expo/static/js/missing.js").status_code == 404
    assert client.get("/api/no-such-route").status_code != 200


def test_hashed_files_are_cached_for_good_and_pages_are_not(tmp_path):
    js = tmp_path / "dist" / "_expo" / "static" / "js"
    js.mkdir(parents=True)
    (js / "entry-abc.js").write_text("1", encoding="utf-8")
    (tmp_path / "dist" / "index.html").write_text("<html>melodify</html>", encoding="utf-8")
    client = TestClient(create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "dist"))
    assert "immutable" in client.get("/_expo/static/js/entry-abc.js").headers["cache-control"]
    assert client.get("/").headers["cache-control"] == "no-cache"
    assert client.get("/studio").headers["cache-control"] == "no-cache"


def test_warm_up_runs_only_when_asked(tmp_path, monkeypatch):
    calls = []
    done = threading.Event()
    monkeypatch.setattr(server, "warm_up", lambda: (calls.append(1), done.set()))
    monkeypatch.delenv("MELODIFY_WARM_UP", raising=False)
    with TestClient(create_app(data_dir=tmp_path / "a")):
        pass
    assert calls == []
    monkeypatch.setenv("MELODIFY_WARM_UP", "1")
    with TestClient(create_app(data_dir=tmp_path / "b")):
        assert done.wait(5)
    assert calls == [1]
