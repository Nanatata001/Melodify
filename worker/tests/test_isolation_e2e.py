from __future__ import annotations

import datetime as dt
import hashlib
import json
import math
import struct
import subprocess
import tempfile
import threading
import time
import uuid
import wave
from pathlib import Path
from types import SimpleNamespace

from fastapi.testclient import TestClient

from melodify.events import PitchContourEvent, TranscriptionResult
import melodify.separate as separate
import melodify.server as server
import melodify.share_routes as share_routes
from melodify.jobs import JobQueue
from melodify.server import create_app


TOKENS = {
    "alice": "alice@msu.ac.th",
    "bob": "bob@msu.ac.th",
}


def _auth_headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _consent_form(*, store_audio: bool = True) -> dict[str, str]:
    return {
        "consent_audio": "true",
        "consent_store_audio": "true" if store_audio else "false",
        "consent_version": "pilot-v1",
        "consent_at": dt.datetime.now(dt.timezone.utc).isoformat(),
    }


def _write_deterministic_wav(path: Path, *, duration_s: float = 1.0, freq_hz: float = 440.0, sample_rate: int = 8000) -> bytes:
    n_frames = max(1, int(round(duration_s * sample_rate)))
    samples = [int(16000 * math.sin(2.0 * math.pi * freq_hz * i / sample_rate)) for i in range(n_frames)]
    pcm = struct.pack(f"<{n_frames}h", *samples)
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm)
    return path.read_bytes()


def _setup_isolated_app(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "web-client-id")
    monkeypatch.setenv("MELODIFY_ALLOWED_DOMAIN", "msu.ac.th")
    monkeypatch.delenv("MELODIFY_HMAC_SECRET", raising=False)
    monkeypatch.delenv("MELODIFY_ENABLE_SYNC_API", raising=False)

    def fake_verify(token: str, audience: str, domain: str) -> str:
        assert (audience, domain) == ("web-client-id", "msu.ac.th")
        email = TOKENS.get(token)
        if email is None:
            raise ValueError("invalid token")
        return email

    monkeypatch.setattr(server, "verify_google_id_token", fake_verify)

    def fake_to_wav(src: Path, wav_dir: Path, start_s: float | None = None, end_s: float | None = None, max_s: float | None = None) -> Path:
        wav_dir.mkdir(parents=True, exist_ok=True)
        out = wav_dir / f"{src.stem}-{uuid.uuid4().hex[:8]}.wav"
        out.write_bytes(src.read_bytes())
        return out

    def fake_isolate(src: Path, wav_dir: Path, method: str, start_s: float | None = None, end_s: float | None = None, device: str = "cpu") -> Path:
        return fake_to_wav(src, wav_dir, start_s, end_s)

    def fake_transcribe(wav: Path, instrument: str, lai: str | None = None, tuning: str | None = None, cfg=None):
        return SimpleNamespace(
            to_json=lambda: {
                "instrument": instrument,
                "lai": lai,
                "estimated_bpm": 120,
                "detected_root_midi": 62,
                "events": [
                    {"start_ms": 100, "end_ms": 400, "midi_pitch": 62, "confidence": 0.95},
                    {"start_ms": 450, "end_ms": 800, "midi_pitch": 64, "confidence": 0.91},
                ],
            }
        )

    def fake_render_audio_segment(source: Path, start_s: float, end_s: float) -> Path:
        digest = hashlib.sha256(source.read_bytes() + f"|{start_s:.3f}|{end_s:.3f}".encode("utf-8")).digest()
        freq = 220.0 + (digest[0] % 400)
        handle = tempfile.NamedTemporaryFile(prefix="melodify-e2e-seg-", suffix=".wav", delete=False)
        target = Path(handle.name)
        handle.close()
        _write_deterministic_wav(target, duration_s=max(0.2, end_s - start_s), freq_hz=freq)
        return target

    orig_subprocess_run = subprocess.run

    def fake_subprocess_run(cmd, *args, **kwargs):
        if cmd and "ffmpeg" in Path(str(cmd[0])).name.lower():
            dst = Path(cmd[-1])
            src_hint = ""
            if "-i" in cmd:
                src_hint = cmd[cmd.index("-i") + 1]
            freq = 330.0 + (sum(src_hint.encode("utf-8")) % 200)
            _write_deterministic_wav(dst, duration_s=0.5, freq_hz=freq)
            return subprocess.CompletedProcess(cmd, 0, b"", b"")
        return orig_subprocess_run(cmd, *args, **kwargs)

    monkeypatch.setattr(server, "to_wav", fake_to_wav)
    monkeypatch.setattr(separate, "isolate", fake_isolate)
    monkeypatch.setattr(server, "transcribe", fake_transcribe)
    monkeypatch.setattr(share_routes, "_render_audio_segment", fake_render_audio_segment)
    monkeypatch.setattr(server.subprocess, "run", fake_subprocess_run)

    data_dir = tmp_path / "data"
    eval_dir = tmp_path / "eval"
    app = create_app(data_dir=data_dir, web_dist=tmp_path / "nodist", eval_dir=eval_dir)
    return app, data_dir, eval_dir


def _submit_and_wait(
    client: TestClient,
    headers: dict[str, str],
    wav_bytes: bytes,
    *,
    filename: str = "clip.wav",
    start: float = 0.0,
    end: float = 8.0,
    store_audio: bool = True,
) -> tuple[str, int, str]:
    submitted = client.post(
        "/api/queue/jobs",
        headers=headers,
        files={"file": (filename, wav_bytes, "audio/wav")},
        data={
            **_consent_form(store_audio=store_audio),
            "start": str(start),
            "end": str(end),
            "instrument": "phin",
            "lai": "yai",
            "separation": "none",
        },
    )
    assert submitted.status_code == 200, submitted.text
    queue_id = submitted.json()["queue_id"]

    deadline = time.monotonic() + 10.0
    while time.monotonic() < deadline:
        polled = client.get(f"/api/queue/jobs/{queue_id}", headers=headers)
        assert polled.status_code == 200, polled.text
        status_body = polled.json()
        if status_body["status"] == "done":
            result = status_body["result"]
            return queue_id, int(result["job_id"]), str(result["sha"])
        if status_body["status"] == "error":
            raise AssertionError(f"queued job failed: {status_body}")
        time.sleep(0.02)
    raise AssertionError("timed out waiting for queued job")


def test_e2e_accept_phin_lai_without_reanalysis_or_retained_audio(tmp_path, monkeypatch):
    monkeypatch.setenv("MELODIFY_PHIN_LAI_SUGGESTIONS", "true")
    app, _data, _eval = _setup_isolated_app(tmp_path, monkeypatch)
    calls = []

    def fake_transcribe(_wav, instrument, lai, _tuning, cfg):
        assert (instrument, lai, cfg.check_phin_lai) == ("phin", "yai", True)
        calls.append(lai)
        return TranscriptionResult(
            events=[PitchContourEvent(0, 200, 62)], detected_phin_lai="noi", detected_root_midi=60,
            alternate_phin_result=TranscriptionResult(events=[PitchContourEvent(0, 200, 65)], detected_root_midi=70),
        )

    monkeypatch.setattr(server, "transcribe", fake_transcribe)
    alice, bob = _auth_headers("alice"), _auth_headers("bob")
    wav = _write_deterministic_wav(tmp_path / "phin.wav")
    with TestClient(app) as client:
        queue_id, job_id, _sha = _submit_and_wait(client, alice, wav, store_audio=False)
        response = client.get(f"/api/queue/jobs/{queue_id}", headers=alice).json()["result"]
        assert response["suggested_phin_lai"] == "noi"
        assert response["result"]["events"][0]["midi_pitch"] == 62
        assert "alternate_phin_result" not in response["result"]

        job_url = f"/api/jobs/{job_id}"
        assert client.post(f"{job_url}/phin-lai/noi", headers=bob).status_code == 404
        for _ in range(2):  # A lost response can be retried without creating another job.
            response = client.post(f"{job_url}/phin-lai/noi", headers=alice)
            assert response.status_code == 200
            assert response.json()["events"][0]["midi_pitch"] == 65
        saved = client.get(job_url, headers=alice).json()
        assert (saved["lai"], saved["tuning"], saved["audio_available"]) == ("noi", "noi", False)
        assert saved["result"]["events"][0]["midi_pitch"] == 65

        _, second_id, _ = _submit_and_wait(client, alice, wav, store_audio=False)
        assert second_id != job_id  # Resubmitting the old choice cannot revert the prior section.
        assert client.get(job_url, headers=alice).json()["lai"] == "noi"
        assert calls == ["yai"]


def test_invalid_submission_never_queues_or_retains_audio(tmp_path, monkeypatch):
    app, data_dir, _ = _setup_isolated_app(tmp_path, monkeypatch)
    audio = _write_deterministic_wav(tmp_path / "fixture.wav")
    headers = _auth_headers("alice")
    base = {**_consent_form(), "start": "0", "end": "1", "separation": "none"}
    cases = [
        ({**base, "consent_audio": "false"}, 403),
        ({**base, "instrument": "flute"}, 422),
        ({**base, "start": "2", "end": "1"}, 422),
        ({**base, "separation": "unknown"}, 422),
    ]
    with TestClient(app) as client:
        for data, code in cases:
            response = client.post("/api/queue/jobs", headers=headers, data=data,
                                   files={"file": ("fixture.wav", audio, "audio/wav")})
            assert response.status_code == code, response.text
        assert client.get("/api/jobs", headers=headers).json() == []
        assert list((data_dir / "uploads").iterdir()) == []
        assert app.state.queue.stats()["queued"] == 0


def test_e2e_jobs_audio_queue_and_corrections_isolation(tmp_path, monkeypatch):
    app, data_dir, _eval_dir = _setup_isolated_app(tmp_path, monkeypatch)
    alice = _auth_headers("alice")
    bob = _auth_headers("bob")
    alice_wav = _write_deterministic_wav(tmp_path / "alice-src.wav", duration_s=1.5, freq_hz=440.0)

    with TestClient(app) as client:
        assert client.get("/api/health").status_code == 200
        assert client.get("/api/jobs").status_code == 401
        assert client.post("/api/transcribe", headers=alice, data=_consent_form()).status_code == 410

        queue_id, alice_job_id, alice_sha = _submit_and_wait(
            client, alice, alice_wav, filename="alice-phin.wav", start=0.0, end=8.0
        )

        # Alice can inspect her job, audio, and queue status, and submit corrections.
        alice_jobs = client.get("/api/jobs", headers=alice)
        assert alice_jobs.status_code == 200
        assert [j["id"] for j in alice_jobs.json()] == [alice_job_id]
        assert alice_jobs.json()[0]["audio_available"] is True

        alice_job_detail = client.get(f"/api/jobs/{alice_job_id}", headers=alice)
        assert alice_job_detail.status_code == 200
        assert alice_job_detail.json()["result"]["events"]

        alice_audio = client.get(f"/api/audio/{alice_sha}", headers=alice)
        assert alice_audio.status_code == 200
        assert alice_audio.content == alice_wav

        correction_payload = {
            "raw_events": [{"start_ms": 100, "end_ms": 400, "midi_pitch": 62}],
            "edited_events": [{"start_ms": 100, "end_ms": 400, "midi_pitch": 64}],
            "edit_ops": [{"op": "pitch", "index": 0, "to": 64}],
            "all_edit_ops": [{"op": "pitch", "index": 0, "to": 64}],
            "meta": {"lai": "yai"},
            "seconds_spent": 4.2,
        }
        corr_res = client.post(f"/api/jobs/{alice_job_id}/corrections", headers=alice, json=correction_payload)
        assert corr_res.status_code == 200
        assert corr_res.json() == {"ok": True, "edit_count": 1}

        # Verify corrections.jsonl uses HMAC and never stores plaintext owner email.
        corrections_file = data_dir / "corrections.jsonl"
        raw_corrections = corrections_file.read_text(encoding="utf-8")
        assert "alice@msu.ac.th" not in raw_corrections
        parsed = [json.loads(line) for line in raw_corrections.splitlines()]
        assert len(parsed) == 1
        assert parsed[0]["owner_hmac"] == app.state.store.owner_hmac("alice@msu.ac.th")
        assert "owner_email" not in parsed[0]

        # Bob cannot list, get, delete, correct, export truth from, read audio of, or poll Alice's job.
        bob_jobs = client.get("/api/jobs", headers=bob)
        assert bob_jobs.status_code == 200
        assert bob_jobs.json() == []

        assert client.get(f"/api/jobs/{alice_job_id}", headers=bob).status_code == 404
        assert client.delete(f"/api/jobs/{alice_job_id}", headers=bob).status_code == 404
        assert client.post(f"/api/jobs/{alice_job_id}/corrections", headers=bob, json=correction_payload).status_code == 404
        assert client.post(
            f"/api/jobs/{alice_job_id}/use-as-truth",
            headers=bob,
            json={"events": correction_payload["edited_events"], "tonic_midi": 60, "name": "stolen"},
        ).status_code == 404
        assert client.get(f"/api/audio/{alice_sha}", headers=bob).status_code == 404
        assert client.get(f"/api/queue/jobs/{queue_id}", headers=bob).status_code == 404

        # Alice's job, audio, and correction remain intact after Bob's unauthorized probes.
        assert client.get(f"/api/jobs/{alice_job_id}", headers=alice).status_code == 200
        assert client.get(f"/api/audio/{alice_sha}", headers=alice).status_code == 200

        # Alice can delete her own job (and its correction patch / unreferenced upload & cache).
        assert client.delete(f"/api/jobs/{alice_job_id}", headers=alice).status_code == 200
        assert client.get(f"/api/jobs/{alice_job_id}", headers=alice).status_code == 404
        assert client.get(f"/api/audio/{alice_sha}", headers=alice).status_code == 404
        assert corrections_file.read_text(encoding="utf-8") == ""


def test_e2e_projects_sections_share_copy_and_account_deletion(tmp_path, monkeypatch):
    app, data_dir, _eval_dir = _setup_isolated_app(tmp_path, monkeypatch)
    alice = _auth_headers("alice")
    bob = _auth_headers("bob")
    alice_wav = _write_deterministic_wav(tmp_path / "alice-lesson.wav", duration_s=2.0, freq_hz=523.25)

    with TestClient(app) as client:
        _qid, alice_job_id, alice_sha = _submit_and_wait(
            client, alice, alice_wav, filename="lesson.wav", start=0.0, end=10.0
        )
        alice_job_detail = client.get(f"/api/jobs/{alice_job_id}", headers=alice).json()
        alice_cache_file = data_dir / "cache" / f"{alice_job_detail['cache_key']}.json"
        assert alice_cache_file.is_file()

        # Alice posts a correction on her retained job.
        assert client.post(
            f"/api/jobs/{alice_job_id}/corrections",
            headers=alice,
            json={
                "raw_events": [{"start_ms": 100, "end_ms": 400, "midi_pitch": 62}],
                "edited_events": [{"start_ms": 100, "end_ms": 400, "midi_pitch": 65}],
                "edit_ops": [{"op": "pitch", "index": 0, "to": 65}],
                "meta": {"lai": "yai"},
            },
        ).status_code == 200

        # Scenario 2: Alice creates a project with 2 sections (retained + manual).
        proj_res = client.post("/api/projects", headers=alice, json={"name": "Phin Lesson 1"})
        assert proj_res.status_code == 201
        alice_project_id = proj_res.json()["id"]

        sec1_res = client.post(
            f"/api/projects/{alice_project_id}/sections",
            headers=alice,
            json={
                "name": "Intro",
                "start_s": 1.0,
                "end_s": 4.5,
                "speed": 0.75,
                "loop_start_s": 0.5,
                "loop_end_s": 2.0,
                "content": {
                    "events": [{"midi_pitch": 62, "legato_marker": "slide", "private_secret": "drop-me"}],
                },
                "job_id": str(alice_job_id),
            },
        )
        assert sec1_res.status_code == 201
        sec1_id = sec1_res.json()["id"]

        sec2_res = client.post(
            f"/api/projects/{alice_project_id}/sections",
            headers=alice,
            json={
                "name": "Manual Drill",
                "start_s": 0.0,
                "end_s": 2.0,
                "content": {"notes": [{"pitch": 67}]},
                "job_id": None,
            },
        )
        assert sec2_res.status_code == 201
        sec2_id = sec2_res.json()["id"]

        # Verify GET /api/projects enriches audio_available correctly.
        alice_projects = client.get("/api/projects", headers=alice)
        assert alice_projects.status_code == 200
        assert len(alice_projects.json()) == 1
        enriched_sections = alice_projects.json()[0]["sections"]
        assert enriched_sections[0]["audio_available"] is True
        assert enriched_sections[0]["audio_expires"] is not None
        assert enriched_sections[1]["audio_available"] is False
        assert enriched_sections[1]["audio_expires"] is None

        # Verify Bob cannot access or mutate Alice's project, sections, or shares (all 404).
        assert client.get("/api/projects", headers=bob).json() == []
        assert client.get(f"/api/projects/{alice_project_id}", headers=bob).status_code == 404
        assert client.put(f"/api/projects/{alice_project_id}", headers=bob, json={"name": "Stolen"}).status_code == 404
        assert client.delete(f"/api/projects/{alice_project_id}", headers=bob).status_code == 404
        assert client.post(
            f"/api/projects/{alice_project_id}/sections",
            headers=bob,
            json={"name": "X", "start_s": 0.0, "end_s": 1.0, "content": {}},
        ).status_code == 404
        assert client.put(
            f"/api/projects/{alice_project_id}/sections/{sec1_id}",
            headers=bob,
            json={"name": "X", "start_s": 0.0, "end_s": 1.0, "content": {}},
        ).status_code == 404
        assert client.put(
            f"/api/projects/{alice_project_id}/sections/order",
            headers=bob,
            json={"section_ids": [sec2_id, sec1_id]},
        ).status_code == 404
        assert client.delete(f"/api/projects/{alice_project_id}/sections/{sec1_id}", headers=bob).status_code == 404
        assert client.post(f"/api/projects/{alice_project_id}/shares", headers=bob, json={}).status_code == 404
        assert client.get(f"/api/projects/{alice_project_id}/shares", headers=bob).status_code == 404

        # Verify Bob cannot link Alice's job_id into Bob's own project section (422).
        bob_probe_proj = client.post("/api/projects", headers=bob, json={"name": "Bob Probe"}).json()["id"]
        link_create = client.post(
            f"/api/projects/{bob_probe_proj}/sections",
            headers=bob,
            json={"name": "Linked", "start_s": 0.0, "end_s": 2.0, "content": {}, "job_id": str(alice_job_id)},
        )
        assert link_create.status_code == 422
        bob_manual_sec = client.post(
            f"/api/projects/{bob_probe_proj}/sections",
            headers=bob,
            json={"name": "Legit", "start_s": 0.0, "end_s": 2.0, "content": {}},
        ).json()["id"]
        link_update = client.put(
            f"/api/projects/{bob_probe_proj}/sections/{bob_manual_sec}",
            headers=bob,
            json={"name": "Legit", "start_s": 0.0, "end_s": 2.0, "content": {}, "job_id": str(alice_job_id)},
        )
        assert link_update.status_code == 422
        assert client.delete(f"/api/projects/{bob_probe_proj}", headers=bob).status_code == 204

        # Exercise Alice's own project/section mutations (get, rename, update, reorder, delete section).
        assert client.get(f"/api/projects/{alice_project_id}", headers=alice).status_code == 200
        assert client.put(f"/api/projects/{alice_project_id}", headers=alice, json={"name": "Phin Lesson Renamed"}).status_code == 200
        temp_sec_id = client.post(
            f"/api/projects/{alice_project_id}/sections",
            headers=alice,
            json={"name": "Temp Section", "start_s": 0.0, "end_s": 1.0, "content": {}},
        ).json()["id"]
        assert client.delete(f"/api/projects/{alice_project_id}/sections/{temp_sec_id}", headers=alice).status_code == 204
        assert client.put(
            f"/api/projects/{alice_project_id}/sections/{sec2_id}",
            headers=alice,
            json={"name": "Manual Drill v2", "start_s": 0.0, "end_s": 2.0, "content": {"notes": [{"pitch": 69}]}},
        ).status_code == 200
        assert client.put(
            f"/api/projects/{alice_project_id}/sections/order",
            headers=alice,
            json={"section_ids": [sec2_id, sec1_id]},
        ).status_code == 200
        assert client.put(
            f"/api/projects/{alice_project_id}/sections/order",
            headers=alice,
            json={"section_ids": [sec1_id, sec2_id]},
        ).status_code == 200

        # Scenario 3: Share lifecycle, copy-with-audio, and account deletion isolation.
        share_res = client.post(f"/api/projects/{alice_project_id}/shares", headers=alice, json={})
        assert share_res.status_code == 201
        share_id = share_res.json()["id"]
        share_token = share_res.json()["token"]

        listed_shares = client.get(f"/api/projects/{alice_project_id}/shares", headers=alice)
        assert listed_shares.status_code == 200
        assert [s["id"] for s in listed_shares.json()] == [share_id]
        assert share_token not in listed_shares.text

        # Guest can view share and play section 0 audio without leaking job_id or owner; cannot copy.
        guest_view = client.get(f"/api/share/{share_token}")
        assert guest_view.status_code == 200
        assert "job_id" not in guest_view.text
        assert "owner" not in guest_view.text
        assert "alice@msu.ac.th" not in guest_view.text
        assert "private_secret" not in guest_view.text
        assert alice_sha not in guest_view.text
        assert len(guest_view.json()["sections"]) == 2

        guest_audio_0 = client.get(f"/api/share/{share_token}/sections/0/audio")
        assert guest_audio_0.status_code == 200
        assert guest_audio_0.content.startswith(b"RIFF")
        assert client.get(f"/api/share/{share_token}/sections/1/audio").status_code == 404
        assert client.post(f"/api/share/{share_token}/copy").status_code == 401

        # Bob copies the shared project and receives his own independent job + audio.
        bob_copy_res = client.post(f"/api/share/{share_token}/copy", headers=bob)
        assert bob_copy_res.status_code == 201
        bob_copy = bob_copy_res.json()
        bob_project_id = bob_copy["id"]
        assert bob_project_id != alice_project_id
        assert bob_copy["copied_audio_sections"] == 1
        assert bob_copy["skipped_audio_sections"] == 1

        bob_copied_sec0 = bob_copy["sections"][0]
        bob_copied_sec1 = bob_copy["sections"][1]
        assert bob_copied_sec0["job_id"] is not None
        assert bob_copied_sec1["job_id"] is None
        bob_job_id = int(bob_copied_sec0["job_id"])
        assert bob_job_id != alice_job_id

        bob_job_detail = client.get(f"/api/jobs/{bob_job_id}", headers=bob)
        assert bob_job_detail.status_code == 200
        bob_sha = bob_job_detail.json()["sha"]
        assert bob_sha != alice_sha

        bob_audio_res = client.get(f"/api/audio/{bob_sha}", headers=bob)
        assert bob_audio_res.status_code == 200
        assert bob_audio_res.content.startswith(b"RIFF")
        assert client.get(f"/api/audio/{alice_sha}", headers=bob).status_code == 404

        # Bob saves a correction on his copied job.
        assert client.post(
            f"/api/jobs/{bob_job_id}/corrections",
            headers=bob,
            json={
                "raw_events": [{"start_ms": 0, "end_ms": 300, "midi_pitch": 62}],
                "edited_events": [{"start_ms": 0, "end_ms": 300, "midi_pitch": 60}],
                "edit_ops": [{"op": "pitch", "index": 0, "to": 60}],
                "meta": {"lai": "yai"},
            },
        ).status_code == 200

        # Bob cannot revoke Alice's share (404).
        assert client.delete(f"/api/shares/{share_id}", headers=bob).status_code == 404

        # Alice revokes her share -> guest gets 404, Bob's copied project and audio still work.
        assert client.delete(f"/api/shares/{share_id}", headers=alice).status_code == 204
        assert client.get(f"/api/share/{share_token}").status_code == 404
        assert client.get(f"/api/share/{share_token}/sections/0/audio").status_code == 404
        bob_proj_after_revoke = client.get(f"/api/projects/{bob_project_id}", headers=bob)
        assert bob_proj_after_revoke.status_code == 200
        assert bob_proj_after_revoke.json()["sections"][0]["audio_available"] is True
        assert client.get(f"/api/audio/{bob_sha}", headers=bob).status_code == 200

        # Create a live share + queued job for Alice so DELETE /api/account also proves share/queue cleanup.
        live_share = client.post(f"/api/projects/{alice_project_id}/shares", headers=alice, json={}).json()
        live_token = live_share["token"]
        assert client.get(f"/api/share/{live_token}").status_code == 200

        gate = threading.Event()
        original_queue = app.state.queue
        app.state.queue = JobQueue(lambda _job, _step: (gate.wait(5), {"ok": True})[1], workers=1)
        try:
            queued_alice = app.state.queue.submit({"name": "pending"}, owner="alice@msu.ac.th")
            delete_acct = client.delete("/api/account", headers=alice)
            assert delete_acct.status_code == 200
            assert delete_acct.json()["deleted_jobs"] >= 1
            assert delete_acct.json()["cancelled_queue_jobs"] >= 1
            assert client.get(f"/api/queue/jobs/{queued_alice.id}", headers=alice).status_code == 404
        finally:
            gate.set()
            app.state.queue = original_queue

        # Alice's jobs, projects, shares, uploads, caches, and HMAC correction lines are gone.
        assert client.get("/api/jobs", headers=alice).json() == []
        assert client.get(f"/api/jobs/{alice_job_id}", headers=alice).status_code == 404
        assert client.get(f"/api/audio/{alice_sha}", headers=alice).status_code == 404
        assert client.get("/api/projects", headers=alice).json() == []
        assert client.get(f"/api/projects/{alice_project_id}", headers=alice).status_code == 404
        assert client.get(f"/api/share/{live_token}").status_code == 404
        assert not (data_dir / "uploads" / f"{alice_sha}.wav").exists()
        assert not alice_cache_file.exists()

        corrections_lines = [
            json.loads(line)
            for line in (data_dir / "corrections.jsonl").read_text(encoding="utf-8").splitlines()
            if line.strip()
        ]
        alice_hmac = app.state.store.owner_hmac("alice@msu.ac.th")
        bob_hmac = app.state.store.owner_hmac("bob@msu.ac.th")
        assert all(row.get("owner_hmac") != alice_hmac for row in corrections_lines)
        assert [row["job_id"] for row in corrections_lines] == [bob_job_id]
        assert corrections_lines[0]["owner_hmac"] == bob_hmac

        # Bob's project, copied job, copied audio, and corrections remain 100% intact.
        bob_proj_final = client.get(f"/api/projects/{bob_project_id}", headers=bob)
        assert bob_proj_final.status_code == 200
        assert bob_proj_final.json()["sections"][0]["audio_available"] is True
        assert client.get(f"/api/jobs/{bob_job_id}", headers=bob).status_code == 200
        assert client.get(f"/api/audio/{bob_sha}", headers=bob).status_code == 200
        assert (data_dir / "uploads" / f"{bob_sha}.wav").is_file()


def test_e2e_use_as_truth_collision_protection(tmp_path, monkeypatch):
    app, _data_dir, eval_dir = _setup_isolated_app(tmp_path, monkeypatch)
    alice = _auth_headers("alice")
    bob = _auth_headers("bob")
    alice_wav = _write_deterministic_wav(tmp_path / "alice-truth.wav", duration_s=1.0, freq_hz=440.0)
    bob_wav = _write_deterministic_wav(tmp_path / "bob-truth.wav", duration_s=1.0, freq_hz=587.33)

    with TestClient(app) as client:
        _, alice_job_id, _ = _submit_and_wait(client, alice, alice_wav, filename="a.wav")
        _, bob_job_id, _ = _submit_and_wait(client, bob, bob_wav, filename="b.wav")

        alice_truth = client.post(
            f"/api/jobs/{alice_job_id}/use-as-truth",
            headers=alice,
            json={
                "events": [{"start_ms": 100, "end_ms": 400, "midi_pitch": 62}],
                "tonic_midi": 60,
                "split": "dev",
                "name": "shared-clip",
            },
        )
        assert alice_truth.status_code == 200
        assert alice_truth.json() == {"ok": True, "clip_id": "shared-clip", "split": "dev"}

        # Bob cannot overwrite Alice's exported truth clip "shared-clip" (409).
        bob_collision = client.post(
            f"/api/jobs/{bob_job_id}/use-as-truth",
            headers=bob,
            json={
                "events": [{"start_ms": 100, "end_ms": 400, "midi_pitch": 67}],
                "tonic_midi": 62,
                "split": "test",
                "name": "shared-clip",
            },
        )
        assert bob_collision.status_code == 409

        # Alice's truth JSON and split remain intact, and Alice can still update her own clip.
        truth_json = json.loads((eval_dir / "truth" / "shared-clip.json").read_text(encoding="utf-8"))
        assert truth_json["meta"]["owner_email"] == "alice@msu.ac.th"
        assert truth_json["meta"]["tonic"] == "60"
        assert json.loads((eval_dir / "split.json").read_text(encoding="utf-8"))["shared-clip"] == "dev"

        alice_update = client.post(
            f"/api/jobs/{alice_job_id}/use-as-truth",
            headers=alice,
            json={
                "events": [{"start_ms": 100, "end_ms": 450, "midi_pitch": 62}],
                "tonic_midi": 60,
                "split": "dev",
                "name": "shared-clip",
            },
        )
        assert alice_update.status_code == 200

        # Bob can export under his own distinct name.
        bob_own = client.post(
            f"/api/jobs/{bob_job_id}/use-as-truth",
            headers=bob,
            json={
                "events": [{"start_ms": 100, "end_ms": 400, "midi_pitch": 67}],
                "tonic_midi": 62,
                "split": "test",
                "name": "bob-clip",
            },
        )
        assert bob_own.status_code == 200
        assert bob_own.json() == {"ok": True, "clip_id": "bob-clip", "split": "test"}
