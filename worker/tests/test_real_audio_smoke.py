"""A required, opt-in real decoder/model smoke; run with MELODIFY_REAL_AUDIO_SMOKE=1."""

import datetime as dt
import os
import time

import pytest
from fastapi.testclient import TestClient

import melodify.server as server
from melodify.synth import render, write_wav
from melodify.tools import find_ffmpeg


@pytest.mark.skipif(os.environ.get("MELODIFY_REAL_AUDIO_SMOKE") != "1",
                    reason="explicit real-model smoke lane only")
def test_real_audio_through_queue_and_retention(tmp_path, monkeypatch):
    # Missing FFmpeg or Basic Pitch is a failure in this lane, never a skip.
    assert find_ffmpeg(), "real-model lane requires ffmpeg"
    import basic_pitch  # noqa: F401

    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "fixture-client")
    monkeypatch.setattr(server, "verify_google_id_token", lambda *_: "fixture@msu.ac.th")
    app = server.create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "no-web")
    audio = tmp_path / "fixture.wav"
    melody = [(0.4 + i * 0.35, pitch) for i, pitch in enumerate([64, 67, 69, 72, 69, 67, 64, 62])]
    write_wav(audio, render(melody, 4.0))
    headers = {"Authorization": "Bearer fixture"}
    form = {
        "consent_audio": "true",
        "consent_store_audio": "false",
        "consent_version": "test",
        "consent_at": dt.datetime.now(dt.timezone.utc).isoformat(),
        "start": "0.2",
        "end": "3.5",
        "instrument": "phin",
        "lai": "yai",
        "tuning": "yai",
        "separation": "none",
    }
    with TestClient(app) as client:
        submitted = client.post("/api/queue/jobs", headers=headers, data=form,
                                files={"file": ("fixture.wav", audio.read_bytes(), "audio/wav")})
        assert submitted.status_code == 200, submitted.text
        queue_id = submitted.json()["queue_id"]
        deadline = time.monotonic() + 90
        while time.monotonic() < deadline:
            response = client.get(f"/api/queue/jobs/{queue_id}", headers=headers)
            assert response.status_code == 200
            status = response.json()
            if status["status"] in ("done", "error"):
                break
            time.sleep(0.1)
        else:
            pytest.fail("real-model queue timed out")
        assert status["status"] == "done", status
        result = status["result"]
        notes = result["result"]["events"]
        assert len(notes) >= 4
        assert all(0 <= event["start_ms"] <= event["end_ms"] <= 3300 for event in notes)
        assert any(event["midi_pitch"] in (64, 67, 69, 72) for event in notes)
        job = client.get(f"/api/jobs/{result['job_id']}", headers=headers).json()
        assert (job["start_s"], job["end_s"], job["audio_available"]) == (0.2, 3.5, False)
        assert client.get(f"/api/audio/{result['sha']}", headers=headers).status_code == 404


@pytest.mark.skipif(os.environ.get("MELODIFY_REAL_AUDIO_SMOKE") != "1",
                    reason="explicit real-model smoke lane only")
def test_guitar_capo_through_real_queue_and_model(tmp_path, monkeypatch):
    assert find_ffmpeg(), "real-model lane requires ffmpeg"
    import basic_pitch  # noqa: F401
    import numpy as np
    from melodify.synth import SR, pluck

    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "fixture-client")
    monkeypatch.setattr(server, "verify_google_id_token", lambda *_: "fixture@msu.ac.th")
    app = server.create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "no-web")
    audio = tmp_path / "guitar.wav"
    y = np.zeros(3 * SR)
    for pitch in (55, 59, 62):
        y[SR // 2:3 * SR // 2] += pluck(pitch, 1, decay=0.999)
    write_wav(audio, y / np.max(np.abs(y)) * 0.8)
    headers = {"Authorization": "Bearer fixture"}
    form = {
        "consent_audio": "true", "consent_store_audio": "false",
        "consent_version": "test", "consent_at": dt.datetime.now(dt.timezone.utc).isoformat(),
        "start": "0", "end": "3", "instrument": "guitar", "lai": "auto",
        "tuning": "standard", "capo": "2", "separation": "none",
    }
    with TestClient(app) as client:
        response = client.post(
            "/api/queue/jobs", headers=headers, data=form,
            files={"file": ("guitar.wav", audio.read_bytes(), "audio/wav")},
        )
        assert response.status_code == 200, response.text
        queue_id = response.json()["queue_id"]
        deadline = time.monotonic() + 90
        while time.monotonic() < deadline:
            status = client.get(f"/api/queue/jobs/{queue_id}", headers=headers).json()
            if status["status"] in ("done", "error"):
                break
            time.sleep(0.1)
        else:
            pytest.fail("real-model guitar queue timed out")
        assert status["status"] == "done", status
        job = status["result"]
        notes = job["result"]["events"]
        assert job["result"]["capo"] == 2
        assert len({n["midi_pitch"] for n in notes if n["midi_pitch"] in (55, 59, 62)}) >= 2
        saved = client.get(f"/api/jobs/{job['job_id']}", headers=headers).json()
        assert saved["result"]["capo"] == 2
        assert saved["audio_available"] is False
