from fastapi.testclient import TestClient

from melodify.server import create_app


def test_expo_web_routes_fall_back_to_index_but_missing_files_stay_404(tmp_path):
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<html>melodify</html>", encoding="utf-8")
    client = TestClient(create_app(data_dir=tmp_path / "data", web_dist=dist))
    assert client.get("/studio").text == "<html>melodify</html>"
    assert client.get("/_expo/static/js/missing.js").status_code == 404
    assert client.get("/api/no-such-route").status_code != 200
