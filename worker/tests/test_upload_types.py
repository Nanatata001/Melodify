import pytest
from fastapi.testclient import TestClient

import melodify.server as server


@pytest.mark.parametrize("endpoint", ["/api/transcribe", "/api/queue/jobs"])
@pytest.mark.parametrize("name,content", [
    ("list.m3u", b"#EXTM3U\nfile:///etc/passwd"),
    ("fake.wav", b"<html>not audio</html>"),
    ("fake.mp3", b"#EXTM3U\nfile:///etc/passwd"),
])
def test_rejects_unsupported_and_mismatched_uploads(tmp_path, monkeypatch, endpoint, name, content):
    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "web-client-id")
    monkeypatch.setenv("MELODIFY_ENABLE_SYNC_API", "true")
    monkeypatch.setattr(server, "verify_google_id_token", lambda *_: "teacher@msu.ac.th")
    app = server.create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "nodist")
    with TestClient(app) as client:
        response = client.post(endpoint, headers={"Authorization": "Bearer valid"},
            files={"file": (name, content, "audio/wav")},
            data={"consent_audio": "true", "consent_store_audio": "false",
                  "consent_version": "test", "consent_at": "2026-11-26T00:00:00Z"})
    assert response.status_code == 415
    assert list((tmp_path / "data" / "uploads").iterdir()) == []


@pytest.mark.parametrize("extension,signature", [
    (".wav", b"RIFF\x04\x00\x00\x00WAVE"),
    (".mp3", b"ID3\x04\x00\x00"),
    (".mp4", b"\x00\x00\x00\x10ftypisom"),
    (".webm", b"\x1a\x45\xdf\xa3"),
])
def test_accepts_known_audio_video_signatures(tmp_path, extension, signature):
    path = tmp_path / ("test" + extension)
    path.write_bytes(signature)
    server._check_upload_type(path, extension)
