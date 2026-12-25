import json
import os
import subprocess
import time
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from melodify.server import MEDIA_LINK_TTL_S, create_app
from melodify.youtube_import import (
    YoutubeBotCheckError,
    YoutubeImportError,
    YoutubeInvalidUrlError,
    YtdlpUnavailableError,
    download_youtube_audio,
    preview_youtube,
    validate_youtube_url,
)


def _auth_env(monkeypatch, *, youtube_enabled: bool):
    monkeypatch.setenv("MELODIFY_DEV_LOGIN_EMAIL", "dev@msu.ac.th")
    monkeypatch.setenv("MELODIFY_SESSION_BACKEND", "sqlite")
    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "")
    monkeypatch.setenv("MELODIFY_YOUTUBE_IMPORT_ENABLED", "1" if youtube_enabled else "0")


AUTH_HEADERS = {"Authorization": "Bearer dev-login"}


def test_validate_youtube_url_accepts_supported_hosts():
    assert validate_youtube_url("https://www.youtube.com/watch?v=dQw4w9WgXcQ") == "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
    assert validate_youtube_url("https://youtu.be/dQw4w9WgXcQ") == "https://youtu.be/dQw4w9WgXcQ"
    assert validate_youtube_url("https://music.youtube.com/watch?v=dQw4w9WgXcQ") == "https://music.youtube.com/watch?v=dQw4w9WgXcQ"
    assert validate_youtube_url("https://youtube.com/shorts/abc123") == "https://youtube.com/shorts/abc123"


@pytest.mark.parametrize(
    "url",
    [
        "https://www.facebook.com/watch/?v=1234567890",
        "https://fb.watch/abcDEF123/",
        "https://www.tiktok.com/@artist/video/7212345678901234567",
        "https://vt.tiktok.com/ZSabc123/",
    ],
)
def test_validate_accepts_other_platform_posts(url):
    assert validate_youtube_url(url) == url


@pytest.mark.parametrize(
    "bad_url",
    [
        "https://www.tiktok.com/",
        "https://x.com/artist/status/1712345678901234567",
        "https://www.instagram.com/reel/Cabc123xyz/",
        "https://www.facebook.com.evil.com/watch/?v=1",
        "",
        "   ",
        "-o /tmp/evil https://youtube.com/watch?v=123",
        "file:///etc/passwd",
        "https://evil.com/watch?v=dQw4w9WgXcQ",
        "https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ",
        "https://youtube.com/watch",
        "https://youtu.be/",
        "https://youtube.com/watch?v=abc;rm -rf /",
    ],
)
def test_validate_youtube_url_rejects_invalid_urls(bad_url):
    with pytest.raises(YoutubeInvalidUrlError):
        validate_youtube_url(bad_url)


def test_preview_youtube_success():
    payload = {
        "title": "Phin Lai Yai Demo",
        "duration": 125.5,
        "thumbnail": "https://i.ytimg.com/vi/abc/hqdefault.jpg",
        "url": "https://rr1---sn.googlevideo.com/audio",
    }
    completed = subprocess.CompletedProcess(args=["yt-dlp"], returncode=0, stdout=json.dumps(payload), stderr="")
    with patch("melodify.youtube_import.shutil.which", return_value="/usr/bin/yt-dlp"), patch(
        "melodify.youtube_import.subprocess.run", return_value=completed
    ) as mock_run:
        info = preview_youtube("https://www.youtube.com/watch?v=dQw4w9WgXcQ")

    assert info == {
        "title": "Phin Lai Yai Demo",
        "duration_sec": 125.5,
        "thumbnail_url": "https://i.ytimg.com/vi/abc/hqdefault.jpg",
        "audio_url": "https://rr1---sn.googlevideo.com/audio",
    }
    called_args = mock_run.call_args[0][0]
    assert "--no-playlist" in called_args
    assert "--dump-single-json" in called_args
    assert called_args[-2:] == ["--", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"]


@pytest.mark.parametrize(
    "stderr",
    [
        "ERROR: [youtube] abc: Sign in to confirm you're not a bot. This helps protect our community.",
        "ERROR: Please confirm you are not a bot",
        "ERROR: unable to download video data: HTTP Error 429: Too Many Requests",
        "ERROR: Blocked by captcha challenge",
    ],
)
def test_preview_youtube_detects_bot_check(stderr):
    failed = subprocess.CompletedProcess(args=["yt-dlp"], returncode=1, stdout="", stderr=stderr)
    with patch("melodify.youtube_import.shutil.which", return_value="/usr/bin/yt-dlp"), patch(
        "melodify.youtube_import.subprocess.run", return_value=failed
    ):
        with pytest.raises(YoutubeBotCheckError):
            preview_youtube("https://youtu.be/dQw4w9WgXcQ")


def test_preview_youtube_missing_ytdlp():
    with patch("melodify.youtube_import.shutil.which", return_value=None):
        with pytest.raises(YtdlpUnavailableError):
            preview_youtube("https://youtu.be/dQw4w9WgXcQ")


def test_download_youtube_audio_with_trim(tmp_path):
    def fake_run(cmd, **_kwargs):
        exe = Path(cmd[0]).name
        if "yt-dlp" in exe:
            out_template = cmd[cmd.index("-o") + 1]
            raw_file = Path(out_template.replace("%(ext)s", "webm"))
            raw_file.write_bytes(b"fake-audio-bytes")
            return subprocess.CompletedProcess(args=cmd, returncode=0, stdout=str(raw_file) + "\n", stderr="")
        if "ffmpeg" in exe:
            dst = Path(cmd[-1])
            dst.write_bytes(b"RIFF-trimmed-wav")
            return subprocess.CompletedProcess(args=cmd, returncode=0, stdout="", stderr="")
        raise AssertionError(f"unexpected command: {cmd}")

    with patch("melodify.youtube_import.shutil.which", return_value="yt-dlp"), patch(
        "melodify.youtube_import.find_ffmpeg", return_value="ffmpeg"
    ), patch("melodify.youtube_import.subprocess.run", side_effect=fake_run) as mock_run:
        out = download_youtube_audio("https://youtu.be/dQw4w9WgXcQ", tmp_path, start_sec=5.0, end_sec=15.0)

    assert out.exists()
    assert out.suffix == ".wav"
    assert out.read_bytes() == b"RIFF-trimmed-wav"
    assert mock_run.call_count == 2
    yt_cmd = mock_run.call_args_list[0][0][0]
    ff_cmd = mock_run.call_args_list[1][0][0]
    assert "--concurrent-fragments" in yt_cmd
    assert "-ss" in ff_cmd and "5.000" in ff_cmd
    assert "-t" in ff_cmd and "10.000" in ff_cmd


def test_health_exposes_youtube_import_flag(tmp_path, monkeypatch):
    _auth_env(monkeypatch, youtube_enabled=False)
    with TestClient(create_app(data_dir=tmp_path / "d1")) as client:
        res = client.get("/api/health")
        assert res.status_code == 200
        assert res.json()["youtube_import_enabled"] is False

    _auth_env(monkeypatch, youtube_enabled=True)
    with TestClient(create_app(data_dir=tmp_path / "d2")) as client:
        res = client.get("/api/health")
        assert res.status_code == 200
        assert res.json()["youtube_import_enabled"] is True


def test_youtube_routes_disabled_returns_403(tmp_path, monkeypatch):
    _auth_env(monkeypatch, youtube_enabled=False)
    with TestClient(create_app(data_dir=tmp_path / "data"), client=("127.0.0.1", 50000)) as client:
        r1 = client.post("/api/youtube/preview", json={"url": "https://youtu.be/dQw4w9WgXcQ"}, headers=AUTH_HEADERS)
        assert r1.status_code == 403
        assert r1.json()["error"] == "YOUTUBE_IMPORT_DISABLED"

        r2 = client.post("/api/youtube/import", json={"url": "https://youtu.be/dQw4w9WgXcQ"}, headers=AUTH_HEADERS)
        assert r2.status_code == 403
        assert r2.json()["error"] == "YOUTUBE_IMPORT_DISABLED"


def _preview_job(client, url):
    """Preview runs as a background job: POST answers 202, then the job holds the outcome."""
    started = client.post("/api/youtube/preview", json={"url": url}, headers=AUTH_HEADERS)
    assert started.status_code == 202
    return client.get(f"/api/media/jobs/{started.json()['job_id']}", headers=AUTH_HEADERS).json()


def test_media_retention_after_restart(tmp_path, monkeypatch):
    _auth_env(monkeypatch, youtube_enabled=True)
    media = tmp_path / "data" / "media-fetch"
    expired, fresh = media / "expired", media / "fresh"
    for folder in (expired, fresh):
        folder.mkdir(parents=True)
        (folder / "audio.webm").write_bytes(b"audio")
    old = time.time() - MEDIA_LINK_TTL_S - 1
    os.utime(expired, (old, old))
    with TestClient(create_app(data_dir=tmp_path / "data")):
        deadline = time.monotonic() + 3
        while expired.exists() and time.monotonic() < deadline:
            time.sleep(0.05)
        assert not expired.exists()
        assert (fresh / "audio.webm").exists()


def test_youtube_preview_shares_media_fetch_limit(tmp_path, monkeypatch):
    _auth_env(monkeypatch, youtube_enabled=True)
    monkeypatch.setenv("MELODIFY_RATE_LIMIT_PER_MIN", "1")
    with TestClient(create_app(data_dir=tmp_path / "data"), client=("127.0.0.1", 50000)) as client:
        first = client.post("/api/media/fetch", json={"url": "http://127.0.0.1/a.mp3"}, headers=AUTH_HEADERS)
        assert first.status_code == 202
        response = client.post("/api/youtube/preview", json={"url": "https://example.com/v"}, headers=AUTH_HEADERS)
        assert response.status_code == 429
        assert response.json()["detail"] == "Rate limit exceeded"


def test_youtube_preview_route_responses(tmp_path, monkeypatch):
    _auth_env(monkeypatch, youtube_enabled=True)
    with TestClient(create_app(data_dir=tmp_path / "data"), client=("127.0.0.1", 50000)) as client:
        # Invalid URL -> failed job INVALID_YOUTUBE_URL
        bad = _preview_job(client, "https://example.com/v")
        assert bad["status"] == "failed" and bad["error"] == "INVALID_YOUTUBE_URL"

        # yt-dlp missing -> failed job YTDLP_UNAVAILABLE
        with patch("melodify.youtube_import.shutil.which", return_value=None):
            missing = _preview_job(client, "https://youtu.be/dQw4w9WgXcQ")
        assert missing["status"] == "failed" and missing["error"] == "YTDLP_UNAVAILABLE"

        # Bot check -> failed job YOUTUBE_BOT_CHECK
        bot_proc = subprocess.CompletedProcess(
            args=["yt-dlp"], returncode=1, stdout="", stderr="ERROR: Sign in to confirm you're not a bot"
        )
        with patch("melodify.youtube_import.shutil.which", return_value="yt-dlp"), patch(
            "melodify.youtube_import.subprocess.run", return_value=bot_proc
        ):
            bot = _preview_job(client, "https://youtu.be/dQw4w9WgXcQ")
        assert bot["status"] == "failed" and bot["error"] == "YOUTUBE_BOT_CHECK"

        # Success -> 200
        ok_proc = subprocess.CompletedProcess(
            args=["yt-dlp"],
            returncode=0,
            stdout=json.dumps({"title": "Test Song", "duration": 42, "thumbnail": "https://img/1.jpg"}),
            stderr="",
        )
        audio = tmp_path / "dl" / "yt-1.webm"
        audio.parent.mkdir()
        audio.write_bytes(b"fake-audio")
        with patch("melodify.youtube_import.shutil.which", return_value="yt-dlp"), patch(
            "melodify.youtube_import.subprocess.run", return_value=ok_proc
        ), patch("melodify.server.download_youtube_audio", return_value=audio):
            ok = _preview_job(client, "https://youtu.be/dQw4w9WgXcQ")
        assert ok["status"] == "done"
        result = ok["result"]
        assert result["title"] == "Test Song"
        assert result["duration_sec"] == 42.0
        assert result["duration_s"] == 42.0
        # The browser fetches the preview audio without auth headers.
        served = client.get(result["audio_url"])
        assert served.status_code == 200 and served.content == b"fake-audio"
        assert client.get("/api/youtube/audio/" + "x" * 32).status_code == 404

        long_proc = subprocess.CompletedProcess(args=["yt-dlp"], returncode=0, stdout=json.dumps({"title": "Long", "duration": 3600}), stderr="")
        with patch("melodify.youtube_import.shutil.which", return_value="yt-dlp"), patch(
            "melodify.youtube_import.subprocess.run", return_value=long_proc
        ):
            too_long = _preview_job(client, "https://youtu.be/dQw4w9WgXcQ")
        assert too_long["status"] == "failed" and too_long["error"] == "YOUTUBE_TOO_LONG"


def test_youtube_import_route_submits_job_and_handles_bot_check(tmp_path, monkeypatch):
    _auth_env(monkeypatch, youtube_enabled=True)
    with TestClient(create_app(data_dir=tmp_path / "data"), client=("127.0.0.1", 50000)) as client:
        # Bot check -> 422 YOUTUBE_BOT_CHECK
        bot_proc = subprocess.CompletedProcess(
            args=["yt-dlp"], returncode=1, stdout="", stderr="HTTP Error 429: Too Many Requests"
        )
        with patch("melodify.youtube_import.shutil.which", return_value="yt-dlp"), patch(
            "melodify.youtube_import.subprocess.run", return_value=bot_proc
        ):
            bot = client.post(
                "/api/youtube/import",
                json={"url": "https://youtu.be/dQw4w9WgXcQ", "instrument": "phin"},
                headers=AUTH_HEADERS,
            )
        assert bot.status_code == 422
        assert bot.json()["error"] == "YOUTUBE_BOT_CHECK"

        # Success -> submits queue job
        def fake_download(url, out_dir, start_sec=None, end_sec=None):
            p = Path(out_dir) / "clip.wav"
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(b"RIFF0000WAVE")
            return p

        class FakeQueued:
            id = "q-yt-123"
            owner = "dev@msu.ac.th"

        with patch("melodify.server.download_youtube_audio", side_effect=fake_download), patch.object(
            client.app.state.queue, "submit", return_value=FakeQueued()
        ) as mock_submit, patch.object(
            client.app.state.queue, "get", return_value=FakeQueued()
        ), patch.object(
            client.app.state.queue,
            "status",
            return_value={"status": "queued", "position": 1},
        ):
            res = client.post(
                "/api/youtube/import",
                json={
                    "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                    "start_sec": 10.0,
                    "end_sec": 30.0,
                    "instrument": "phin",
                    "display_filename": "Phin YT Clip",
                },
                headers=AUTH_HEADERS,
            )

        assert res.status_code == 200
        body = res.json()
        assert body["queue_id"] == "q-yt-123"
        assert body["status"] == "queued"
        assert "sha" in body
        submitted_payload = mock_submit.call_args[0][0]
        assert submitted_payload["filename"] == "Phin YT Clip"
        assert submitted_payload["instrument"] == "phin"


def test_tool_output_goes_to_the_log_not_the_message(caplog):
    failed = subprocess.CompletedProcess(args=["yt-dlp"], returncode=1, stdout="", stderr="ERROR: internal detail")
    with patch("melodify.youtube_import.shutil.which", return_value="yt-dlp"), patch(
        "melodify.youtube_import.subprocess.run", return_value=failed
    ), pytest.raises(YoutubeImportError) as error:
        preview_youtube("https://youtu.be/dQw4w9WgXcQ")
    assert "internal detail" not in str(error.value)
    assert "internal detail" in caplog.text


@pytest.mark.parametrize(
    ("stderr", "hint"),
    [
        ("ERROR: [TikTok] 1: Your IP address is blocked from accessing this post", "บล็อก"),
        ("ERROR: [Instagram] C3: Instagram sent an empty media response. use --cookies-from-browser", "ล็อกอิน"),
        ("ERROR: [twitter] 1: No video could be found in this tweet", "ล็อกอิน"),
    ],
)
def test_platform_failures_get_actionable_messages(stderr, hint):
    failed = subprocess.CompletedProcess(args=["yt-dlp"], returncode=1, stdout="", stderr=stderr)
    with patch("melodify.youtube_import.shutil.which", return_value="yt-dlp"), patch(
        "melodify.youtube_import.subprocess.run", return_value=failed
    ):
        with pytest.raises(YoutubeImportError) as exc:
            preview_youtube("https://www.tiktok.com/@a/video/1")
    assert hint in str(exc.value)
