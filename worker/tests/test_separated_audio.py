"""GET /api/jobs/{job_id}/separated-audio: owner-gated download of the cached demucs wav."""

import hashlib
import importlib.util
import json

import pytest
from fastapi.testclient import TestClient

import melodify.server as server
from melodify.server import create_app
from melodify.synth import render, write_wav

pytestmark = pytest.mark.skipif(importlib.util.find_spec("basic_pitch") is None, reason="basic-pitch not installed")

SEPARATION = "htdemucs:other"


@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "test-client-id")
    monkeypatch.setenv("MELODIFY_ENABLE_SYNC_API", "true")  # legacy synchronous endpoint is opt-in
    emails = {"token-teacher": "teacher@msu.ac.th", "token-other": "other@msu.ac.th"}
    monkeypatch.setattr(server, "verify_google_id_token", lambda token, client, domain: emails[token])
    wav = tmp_path / "in.wav"
    write_wav(wav, render([(0.3 + 0.4 * i, m) for i, m in enumerate([60, 62, 64, 67, 69, 67, 64, 62])], 4.0))
    data = tmp_path / "data"
    app = create_app(data_dir=data, web_dist=tmp_path / "nodist", eval_dir=tmp_path / "eval")
    owner = TestClient(app)
    owner.headers.update({"Authorization": "Bearer token-teacher"})
    stranger = TestClient(app)
    stranger.headers.update({"Authorization": "Bearer token-other"})
    return owner, stranger, wav, data


def upload(client, wav):
    with open(wav, "rb") as f:
        return client.post(
            "/api/transcribe",
            files={"file": ("ลายใหญ่.wav", f, "audio/wav")},
            data={
                "instrument": "phin", "lai": "yai", "separation": "none",
                "consent_audio": "true", "consent_store_audio": "true",
                "consent_version": "pilot-1", "consent_at": "2026-11-26T00:00:00Z",
            },
        )


def separated_wav(data, job):
    """Same naming as separate.isolate(): seg from the job window, tag from the method name."""
    seg = f"_{job['start_s'] or 0:.2f}_{job['end_s']:.2f}" if job["end_s"] is not None else ""
    tag = hashlib.sha1(SEPARATION.encode()).hexdigest()[:8]
    return data / "wav" / f"{job['sha']}{seg}_sep{tag}.wav"


def mark_separated(data, job):
    cache_file = data / "cache" / f"{job['cache_key']}.json"
    result = json.loads(cache_file.read_text(encoding="utf-8"))
    result["separation"] = SEPARATION
    cache_file.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")


def test_separated_audio_rejects_non_owner(env):
    owner, stranger, wav, data = env
    body = upload(owner, wav).json()
    job = owner.get(f"/api/jobs/{body['job_id']}").json()
    mark_separated(data, job)
    separated_wav(data, job).write_bytes(b"RIFF-fake-wav")

    r = stranger.get(f"/api/jobs/{body['job_id']}/separated-audio")
    assert r.status_code == 404


def test_separated_audio_404_when_not_separated(env):
    owner, _, wav, _ = env
    body = upload(owner, wav).json()

    r = owner.get(f"/api/jobs/{body['job_id']}/separated-audio")
    assert r.status_code == 404
    assert r.json()["detail"] == "Separated audio unavailable"
    assert owner.get(f"/api/jobs/{body['job_id']}").json()["separated_audio_available"] is False


def test_separated_audio_200_when_cached(env):
    owner, _, wav, data = env
    body = upload(owner, wav).json()
    job = owner.get(f"/api/jobs/{body['job_id']}").json()
    mark_separated(data, job)
    payload = b"RIFF\x24\x00\x00\x00WAVEfmt "
    separated_wav(data, job).write_bytes(payload)

    r = owner.get(f"/api/jobs/{body['job_id']}/separated-audio")
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("audio/wav")
    assert r.content == payload
    assert f"separated_{body['job_id']}.wav" in r.headers.get("content-disposition", "")

    again = owner.get(f"/api/jobs/{body['job_id']}").json()
    assert again["separated_audio_available"] is True
    assert again["audio_available"] is True  # existing keys untouched
