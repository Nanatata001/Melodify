import importlib.util
import json

import pytest
from fastapi.testclient import TestClient

import melodify.server as server
from melodify.server import create_app
from melodify.synth import render, write_wav
from melodify.truth import load_truth

pytestmark = pytest.mark.skipif(importlib.util.find_spec("basic_pitch") is None, reason="basic-pitch not installed")


@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "test-client-id")
    monkeypatch.setenv("MELODIFY_ENABLE_SYNC_API", "true")  # legacy compatibility endpoint is disabled by default
    monkeypatch.setattr(server, "verify_google_id_token", lambda token, client, domain: "teacher@msu.ac.th")
    wav = tmp_path / "in.wav"
    write_wav(wav, render([(0.3 + 0.4 * i, m) for i, m in enumerate([60, 62, 64, 67, 69, 67, 64, 62])], 4.0))
    app = create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "nodist", eval_dir=tmp_path / "eval")
    client = TestClient(app)
    client.headers.update({"Authorization": "Bearer test-token"})
    return client, wav, tmp_path


def upload(client, wav, **form):
    defaults = {"consent_audio": "true", "consent_store_audio": "true",
                "consent_version": "pilot-1", "consent_at": "2026-11-26T00:00:00Z"}
    with open(wav, "rb") as f:
        return client.post("/api/transcribe", files={"file": ("ลายใหญ่.wav", f, "audio/wav")},
                           data={"instrument": "phin", "lai": "yai", **defaults, **form})


def test_transcribe_cache_and_jobs(env):
    client, wav, _ = env
    r = upload(client, wav)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["cached"] is False and len(body["result"]["events"]) >= 6
    again = client.post("/api/transcribe", data={"sha": body["sha"], "instrument": "phin", "lai": "yai",
        "consent_audio": "true", "consent_store_audio": "true", "consent_version": "pilot-1",
        "consent_at": "2026-11-26T00:00:00Z"}).json()
    assert again["cached"] is True
    jobs = client.get("/api/jobs").json()
    assert [j["id"] for j in jobs] == [body["job_id"]]  # same owner + cache key reuses history row
    assert jobs[0]["filename"] == "ลายใหญ่.wav"  # retain the source title on a cache hit
    job = client.get(f"/api/jobs/{body['job_id']}").json()
    assert job["result"]["events"] and job["filename"] == "ลายใหญ่.wav"
    assert client.get(f"/api/audio/{body['sha']}").status_code == 200


def test_segment_limits(env):
    client, wav, _ = env
    # No fixed 30 s window any more: only the configurable ceiling (default 600 s) applies.
    assert upload(client, wav, start="0", end="601").status_code == 422
    assert upload(client, wav, start="0", end="45").status_code == 200
    r = upload(client, wav, start="1.0", end="3.0")
    assert r.status_code == 200
    assert all(e["start_ms"] < 2100 for e in r.json()["result"]["events"])


def test_transcribe_upload_size_cap(tmp_path, monkeypatch):
    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "test-client-id")
    monkeypatch.setenv("MELODIFY_ENABLE_SYNC_API", "true")
    monkeypatch.setenv("MELODIFY_MAX_UPLOAD_MB", "1")
    monkeypatch.setattr(server, "verify_google_id_token", lambda *_args: "teacher@msu.ac.th")
    client = TestClient(create_app(data_dir=tmp_path / "data", web_dist=tmp_path / "nodist"))
    client.headers.update({"Authorization": "Bearer test-token"})
    too_big = b"\x00" * (1024 * 1024 + 1)
    r = client.post(
        "/api/transcribe",
        files={"file": ("big.wav", too_big, "audio/wav")},
        data={
            "instrument": "phin",
            "consent_audio": "true",
            "consent_store_audio": "false",
            "consent_version": "pilot-1",
            "consent_at": "2026-11-26T00:00:00Z",
        },
    )
    assert r.status_code == 413
    assert "1 MB" in r.json()["detail"]


def test_bad_input(env):
    client, _, tmp = env
    bad = tmp / "bad.wav"
    bad.write_bytes(b"not audio")
    with open(bad, "rb") as f:
        r = client.post("/api/transcribe", files={"file": ("bad.wav", f)}, data={"instrument": "phin"})
    assert r.status_code == 422
    assert client.post("/api/transcribe", data={"instrument": "piano", "sha": "0" * 64}).status_code == 422
    assert client.post("/api/transcribe", data={"instrument": "phin", "sha": "0" * 64, "separation": "hpss"}).status_code == 422
    assert client.get("/api/audio/../../etc").status_code == 404


def test_corrections_and_use_as_truth(env):
    client, wav, tmp = env
    body = upload(client, wav).json()
    raw = body["result"]["events"]
    edited = raw[:-1]
    r = client.post(f"/api/jobs/{body['job_id']}/corrections", json={
        "raw_events": raw, "edited_events": edited, "edit_ops": [{"op": "delete", "index": len(raw) - 1}],
        "all_edit_ops": [{"op": "pitch", "index": 0, "t": 10}, {"op": "delete", "index": len(raw) - 1, "t": 20}],
        "meta": {"lai": "yai", "doMidi": 60}, "seconds_spent": 12.5,
    })
    assert r.json() == {"ok": True, "edit_count": 1}
    corrections_raw = (tmp / "data" / "corrections.jsonl").read_text(encoding="utf-8")
    assert "teacher@msu.ac.th" not in corrections_raw
    line = json.loads(corrections_raw.splitlines()[0])
    assert line["type"] == "TeacherCorrectionPatch" and line["seconds_spent"] == 12.5
    assert "owner_hmac" in line and "owner_email" not in line
    assert client.get(f"/api/jobs/{body['job_id']}").json()["edited"]["events"] == edited
    assert len(client.get(f"/api/jobs/{body['job_id']}").json()["edited"]["edit_ops"]) == 2

    r = client.post(f"/api/jobs/{body['job_id']}/use-as-truth", json={"events": edited, "tonic_midi": 60, "name": "Phin Yai 01"})
    assert r.json()["clip_id"] == "phin-yai-01"
    clip = load_truth(tmp / "eval" / "truth" / "phin-yai-01.json")
    assert clip.timed and len(clip.notes) == len(edited) and clip.tonic_midi == 60
    assert "separation" not in clip.meta  # solo job: no separation recorded
    assert (tmp / "eval" / "clips" / "phin-yai-01.wav").exists()
    assert json.loads((tmp / "eval" / "split.json").read_text(encoding="utf-8"))["phin-yai-01"] == "dev"


def test_port_owner_detection(monkeypatch):
    import io
    import json as _json
    import urllib.request

    import melodify.server as srv

    def fake(body):
        return lambda *_a, **_k: io.BytesIO(_json.dumps(body).encode())

    class Ctx(io.BytesIO):
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    monkeypatch.setattr(urllib.request, "urlopen", lambda *_a, **_k: Ctx(_json.dumps(
        {"ok": True, "auth_configured": False, "dev_login": False, "queue": {}, "device": "cpu"}).encode()))
    assert srv._is_melodify(8000)
    monkeypatch.setattr(urllib.request, "urlopen", lambda *_a, **_k: Ctx(b"<html>other app</html>"))
    assert not srv._is_melodify(8000)

    def refuse(*_a, **_k):
        raise OSError("connection refused")

    monkeypatch.setattr(urllib.request, "urlopen", refuse)
    assert not srv._is_melodify(8000)


def test_main_refuses_port_used_by_other_program(monkeypatch):
    import pytest as _pytest

    import melodify.server as srv

    monkeypatch.setenv("MELODIFY_PORT", "8000")
    monkeypatch.setattr(srv, "_port_in_use", lambda _p: True)
    monkeypatch.setattr(srv, "_is_melodify", lambda _p: False)
    with _pytest.raises(SystemExit) as e:
        srv.main()
    assert e.value.code == 1
