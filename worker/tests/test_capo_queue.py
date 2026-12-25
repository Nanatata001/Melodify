"""Queue boundary regression for capo propagation, cache separation and account isolation."""

import time

from fastapi.testclient import TestClient

import melodify.server as server
from melodify.events import PitchContourEvent, TranscriptionResult
from test_isolation_e2e import _auth_headers, _consent_form, _setup_isolated_app, _write_deterministic_wav


def test_submission_id_deduplicates_by_owner_and_validates(tmp_path, monkeypatch):
    monkeypatch.setenv("MELODIFY_RATE_LIMIT_PER_MIN", "1")
    app, data_dir, _ = _setup_isolated_app(tmp_path, monkeypatch)
    data = {**_consent_form(store_audio=False), "submission_id": "submission_123"}
    audio = _write_deterministic_wav(tmp_path / "input.wav")
    with TestClient(app) as client:
        def send(owner, fields=data):
            return client.post('/api/queue/jobs', headers=_auth_headers(owner), data=fields,
                               files={'file': ('input.wav', audio, 'audio/wav')})

        first = send('alice')
        repeat = send('alice')
        other = send('bob')
        assert first.status_code == repeat.status_code == other.status_code == 200
        assert first.json()['queue_id'] == repeat.json()['queue_id']
        assert other.json()['queue_id'] != first.json()['queue_id']
        for invalid in ('', 'short', 'bad id!!!', 'a' * 65):
            assert send('alice', {**data, 'submission_id': invalid}).status_code == 422
        assert not list((data_dir / 'uploads').glob('incoming-*'))


def test_capo_is_validated_propagated_and_cached_per_fret(tmp_path, monkeypatch):
    app, data_dir, _ = _setup_isolated_app(tmp_path, monkeypatch)
    calls = []

    def fake_transcribe(_wav, instrument, lai, tuning, cfg):
        calls.append((instrument, lai, tuning, cfg.capo))
        return TranscriptionResult(
            events=[PitchContourEvent(0, 200, 64)],
            instrument=instrument,
            capo=cfg.capo,
        )

    monkeypatch.setattr(server, "transcribe", fake_transcribe)
    data = {
        **_consent_form(store_audio=False),
        "start": "0", "end": "1", "instrument": "guitar",
        "lai": "auto", "tuning": "standard", "separation": "none",
    }
    audio = _write_deterministic_wav(tmp_path / "audio.wav")
    alice, bob = _auth_headers("alice"), _auth_headers("bob")

    with TestClient(app) as client:
        for invalid in ("-1", "8", "2.5"):
            response = client.post(
                "/api/queue/jobs", headers=alice, data={**data, "capo": invalid},
                files={"file": ("audio.wav", audio, "audio/wav")},
            )
            assert response.status_code == 422
        response = client.post(
            "/api/queue/jobs", headers=alice, data={**data, "instrument": "phin", "capo": "2"},
            files={"file": ("audio.wav", audio, "audio/wav")},
        )
        assert response.status_code == 422
        assert list((data_dir / "uploads").iterdir()) == []

        for capo, expected_cached in ((2, False), (3, False), (2, True)):
            submitted = client.post(
                "/api/queue/jobs", headers=alice, data={**data, "capo": str(capo)},
                files={"file": ("audio.wav", audio, "audio/wav")},
            )
            assert submitted.status_code == 200
            queue_id = submitted.json()["queue_id"]
            assert client.get(f"/api/queue/jobs/{queue_id}", headers=bob).status_code == 404
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline:
                response = client.get(f"/api/queue/jobs/{queue_id}", headers=alice).json()
                if response["status"] in ("done", "error"):
                    break
                time.sleep(0.02)
            assert response["status"] == "done", response
            assert response["result"]["cached"] is expected_cached
            assert response["result"]["result"]["capo"] == capo
            job_id = response["result"]["job_id"]
            assert client.get(f"/api/jobs/{job_id}", headers=alice).json()["result"]["capo"] == capo
            assert client.get(f"/api/jobs/{job_id}", headers=bob).status_code == 404

    assert calls == [
        ("guitar", "auto", "standard", 2),
        ("guitar", "auto", "standard", 3),
    ]
