import datetime as dt
import shutil
import socket
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import suppress

import numpy as np
import pytest
import soundfile as sf
from fastapi.testclient import TestClient

from melodify import audio, server, url_fetch
from melodify.audio import check_media, to_wav
from melodify.separate import _decode_stereo
from melodify.server import create_app
from melodify.share_routes import _render_audio_segment
from melodify.tools import find_ffmpeg
from melodify.url_fetch import MediaFetchError


def test_signing_secret_minimum_bytes(tmp_path, monkeypatch):
    monkeypatch.setenv("MELODIFY_HMAC_SECRET", "short-secret")
    with pytest.raises(ValueError, match="at least 32 bytes") as error:
        create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "missing")
    assert "short-secret" not in str(error.value)
    monkeypatch.setenv("MELODIFY_HMAC_SECRET", "é" * 16)
    create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "missing")
    monkeypatch.setenv("MELODIFY_HMAC_SECRET", "")
    create_app(data_dir=tmp_path / "other", web_dist=tmp_path / "missing")


def test_unhandled_error_does_not_expose_details(tmp_path, monkeypatch, caplog):
    monkeypatch.setenv("MELODIFY_HMAC_SECRET", "")
    app = create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "missing")

    @app.get("/api/health")
    def fail():
        raise RuntimeError("private diagnostic")

    # Use a fresh route because /api/health is already registered.
    app.router.routes.insert(0, app.router.routes.pop())
    response = TestClient(app, raise_server_exceptions=False).get("/api/health")
    assert response.status_code == 500
    assert "private diagnostic" not in response.text
    assert "private diagnostic" in caplog.text
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["content-security-policy"] == "sandbox"


def test_api_security_headers_include_early_auth_errors(tmp_path, monkeypatch):
    monkeypatch.setenv("MELODIFY_HMAC_SECRET", "")
    app = create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "missing")
    client = TestClient(app)
    for path in ("/api/health", "/api/projects"):
        response = client.get(path)
        assert response.headers["x-content-type-options"] == "nosniff"
        assert response.headers["content-security-policy"] == "sandbox"


def _tone(path, seconds):
    sf.write(path, 0.2 * np.sin(np.arange(int(22050 * seconds)) * 0.06), 22050, subtype="PCM_16")
    return path


def test_decoding_accepts_only_self_contained_media(tmp_path):
    tone = _tone(tmp_path / "tone.wav", 2)
    for ext in ("mp3", "m4a", "mp4", "ogg", "flac", "aac", "webm", "mkv", "avi", "mov", "ts", "aiff", "caf"):
        out = tmp_path / f"in.{ext}"
        made = subprocess.run([find_ffmpeg(), "-loglevel", "error", "-y", "-i", str(tone), str(out)], capture_output=True)
        assert made.returncode == 0, made.stderr
        check_media(out)
        assert sf.info(to_wav(out, tmp_path / "wav")).duration > 1.8
        assert _decode_stereo(out, None, None).shape[0] == 2
    playlist = tmp_path / "list.mp3"
    playlist.write_text(f"ffconcat version 1.0\nfile {tone.name}\n", encoding="utf-8")
    page = tmp_path / "page.mp3"
    page.write_text("<html>" + "hello " * 500, encoding="utf-8")
    for bad in (playlist, page):
        for decode in (check_media, lambda p: to_wav(p, tmp_path / "wav"), lambda p: _decode_stereo(p, None, None),
                       lambda p: _render_audio_segment(p, 0, 1)):
            with pytest.raises(subprocess.CalledProcessError):
                decode(bad)
    assert not list((tmp_path / "wav").glob("*.tmp.wav"))


def test_decode_cap_and_timeout(tmp_path, monkeypatch):
    tone = _tone(tmp_path / "tone.wav", 5)
    assert sf.info(to_wav(tone, tmp_path / "wav", max_s=2)).duration == pytest.approx(3, abs=0.1)

    def slow(cmd, **kwargs):
        raise subprocess.TimeoutExpired(cmd, kwargs["timeout"])

    monkeypatch.setattr(audio.subprocess, "run", slow)
    with pytest.raises(subprocess.CalledProcessError):
        to_wav(tone, tmp_path / "other")


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("MELODIFY_HMAC_SECRET", "")
    monkeypatch.setenv("MELODIFY_DEV_LOGIN_EMAIL", "dev@msu.ac.th")
    monkeypatch.setenv("MELODIFY_SESSION_BACKEND", "sqlite")
    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "client")
    monkeypatch.setenv("MELODIFY_ALLOWED_DOMAIN", "*")
    monkeypatch.setenv("MELODIFY_MAX_SEGMENT_S", "2")
    app = create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "missing")
    with TestClient(app, base_url="http://localhost", client=("127.0.0.1", 50000),
                    headers={"Authorization": "Bearer dev-login"}, raise_server_exceptions=False) as c:
        yield c


def test_whole_file_over_the_limit_is_rejected_and_not_kept(client, tmp_path):
    with open(_tone(tmp_path / "long.wav", 5), "rb") as f:
        response = client.post("/api/transcribe", files={"file": ("long.wav", f)}, data={"instrument": "guitar"})
    assert response.status_code == 422, response.text
    assert not list((tmp_path / "data" / "wav").iterdir())


def test_queued_file_over_the_limit_tells_the_user_the_limit(client, tmp_path):
    consent = {"consent_audio": "true", "consent_store_audio": "false", "consent_version": "pilot-v1",
               "consent_at": dt.datetime.now(dt.timezone.utc).isoformat()}
    with open(_tone(tmp_path / "long.wav", 5), "rb") as f:
        queued = client.post("/api/queue/jobs", files={"file": ("long.wav", f)}, data={"instrument": "guitar", **consent})
    assert queued.status_code == 200, queued.text
    job = client.app.state.queue.wait(queued.json()["queue_id"], timeout=20)
    assert (job.status, job.error) == ("error", "Segment exceeds 2 s")


def test_out_of_range_ids_are_not_found(client):
    for job_id in (0, -1, 2**63, 10**30):
        assert client.get(f"/api/jobs/{job_id}").status_code == 404
        assert client.delete(f"/api/jobs/{job_id}").status_code == 404
        assert client.get(f"/api/share/token/sections/{job_id}/audio").status_code == 404


def test_login_body_is_bounded_and_token_shape_checked_first(client, monkeypatch):
    from google.oauth2 import id_token

    asked = []
    monkeypatch.setattr(id_token, "verify_oauth2_token", lambda *a, **k: asked.append(a) or {})
    for path in ("/api/auth/session", "/api/auth/native/session"):
        def post(**kw):
            return client.post(path, headers={"Origin": "http://localhost", "Content-Type": "application/json"}, **kw)

        assert post(content=iter([b" " * 10_000] * 3)).status_code == 413
        assert post(content=b"not json").status_code == 422
        assert post(json={"credential": "not-a-token"}).status_code == 401
        assert asked == []
        post(json={"credential": "a.b.c"})
        assert len(asked) == 1
        asked.clear()


def _fetch(client, monkeypatch, name, source):
    monkeypatch.setattr(server, "fetch_url_to_file", lambda _url, dst: (
        dst.parent.mkdir(parents=True), shutil.copyfile(source, dst))[1])
    job_id = client.post("/api/media/fetch", json={"url": f"https://media.example/{name}"}).json()["job_id"]
    return client.get(f"/api/media/jobs/{job_id}").json()


def test_links_only_serve_media(client, tmp_path, monkeypatch):
    tone = _tone(tmp_path / "tone.wav", 1)
    for name in ("song.wav", "song", "song.html"):
        job = _fetch(client, monkeypatch, name, tone)
        assert job["status"] == "done", job
        served = client.get(job["result"]["audio_url"])
        assert served.headers["content-type"].startswith("audio/")
    page = tmp_path / "page"
    page.write_text("<html>" + "hello " * 500, encoding="utf-8")
    before = len(list((tmp_path / "data" / "media-fetch").iterdir()))
    assert _fetch(client, monkeypatch, "song.mp3", page)["status"] == "failed"
    assert len(list((tmp_path / "data" / "media-fetch").iterdir())) == before


def test_unexpected_download_error_ends_the_job(client, monkeypatch):
    def broken(*_args):
        raise subprocess.TimeoutExpired("tool", 1)

    monkeypatch.setattr(server, "fetch_url_to_file", broken)
    job_id = client.post("/api/media/fetch", json={"url": "https://media.example/a.mp3"}).json()["job_id"]
    assert client.get(f"/api/media/jobs/{job_id}").json()["status"] == "failed"


def test_downloads_are_capped_per_user_and_by_disk(client, tmp_path, monkeypatch):
    release = threading.Event()
    waiters = []

    def waiting(*_args):
        waiters.append(1)
        release.wait(20)
        raise MediaFetchError("stopped")

    monkeypatch.setattr(server, "fetch_url_to_file", waiting)

    def start():
        return client.post("/api/media/fetch", json={"url": "https://media.example/a.mp3"}).status_code

    with ThreadPoolExecutor(2) as pool:
        running = [pool.submit(start) for _ in range(2)]
        try:
            deadline = time.monotonic() + 10
            while len(waiters) < 2 and time.monotonic() < deadline:
                time.sleep(0.02)
            assert start() == 429
        finally:
            release.set()
        assert [r.result() for r in running] == [202, 202]
    monkeypatch.setattr(server, "MEDIA_MAX_DISK_BYTES", 1)
    assert start() == 429


@pytest.mark.parametrize("headers_first", [True, False])
def test_slow_server_is_cut_off_at_the_total_deadline(tmp_path, monkeypatch, headers_first):
    listener = socket.create_server(("127.0.0.1", 0))
    done = threading.Event()

    def drip():
        while not done.is_set():
            try:
                conn, _ = listener.accept()
            except OSError:
                return
            with conn, suppress(OSError):
                conn.sendall(b"HTTP/1.1 200 OK\r\n" + (b"\r\n" if headers_first else b""))
                while not done.is_set():
                    conn.sendall(b"x")
                    time.sleep(0.05)

    threading.Thread(target=drip, daemon=True).start()
    monkeypatch.setattr(url_fetch, "_is_public_ip", lambda _ip: True)
    started = time.monotonic()
    try:
        with pytest.raises(MediaFetchError):
            url_fetch.fetch_url_to_file(f"http://127.0.0.1:{listener.getsockname()[1]}/a.mp3", tmp_path / "a.mp3", total_s=0.5)
    finally:
        done.set()
        listener.close()
    assert time.monotonic() - started < 3
