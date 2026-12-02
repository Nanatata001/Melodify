import json

import pytest

from melodify import evalrun
from melodify.events import PitchContourEvent, TranscriptionResult


def setup_eval(tmp_path, monkeypatch):
    ev = tmp_path / "eval"
    (ev / "truth").mkdir(parents=True)
    (ev / "clips").mkdir()
    monkeypatch.setitem(evalrun.TEST_TARGETS, "phin", {"clips": 1, "notes": 3})
    rows = []
    splits = {}
    for clip, split, source in [("develop", "dev", "recording-a"), ("heldout", "test", "recording-b")]:
        (ev / "truth" / f"{clip}.txt").write_text(
            f"clip: {clip}.wav\ninstrument: phin\nsource: {source}\ntonic: C4\n"
            "tonic_verified: yes\nbpm: 120\nstart: 0\n---\nด ร ม\n", encoding="utf-8"
        )
        (ev / "clips" / f"{clip}.wav").write_bytes(b"fixture")
        rows.append({"clip": clip, "split": split, "instrument": "phin", "source": source, "category": "solo"})
        splits[clip] = split
    (ev / "heldout.json").write_text(json.dumps(rows), encoding="utf-8")
    (ev / "split.json").write_text(json.dumps(splits), encoding="utf-8")
    monkeypatch.setattr(evalrun, "to_wav", lambda audio, _cache: audio)
    monkeypatch.setattr(evalrun, "get_system", lambda _name: lambda _wav, _hints: TranscriptionResult(
        events=[PitchContourEvent(i * 500, i * 500 + 400, pitch)
                for i, pitch in enumerate([60, 62, 64])], instrument="phin"))
    return ev


def args(ev):
    return ["--eval-dir", str(ev), "--system", "melodify", "--split", "test",
            "--instrument", "phin", "--release-gate", "--no-history"]


def test_release_gate_accepts_complete_independent_scored_input(tmp_path, monkeypatch):
    ev = setup_eval(tmp_path, monkeypatch)
    assert evalrun.run(args(ev)) == 0


@pytest.mark.parametrize("defect", [
    "no_audio", "no_tonic_verified", "untimed", "leak", "missing_truth", "split",
    "bad_manifest_json", "bad_manifest_row", "bad_split_json", "bad_split_type", "bad_tonic",
])
def test_release_gate_rejects_incomplete_or_leaking_input(tmp_path, monkeypatch, defect):
    ev = setup_eval(tmp_path, monkeypatch)
    truth = ev / "truth" / "heldout.txt"
    if defect == "no_audio":
        (ev / "clips" / "heldout.wav").unlink()
    elif defect == "no_tonic_verified":
        truth.write_text(truth.read_text(encoding="utf-8").replace("tonic_verified: yes", ""), encoding="utf-8")
    elif defect == "untimed":
        truth.write_text(truth.read_text(encoding="utf-8").replace("bpm: 120", ""), encoding="utf-8")
    elif defect == "leak":
        rows = json.loads((ev / "heldout.json").read_text())
        rows[1]["source"] = "recording-a"
        (ev / "heldout.json").write_text(json.dumps(rows))
        truth.write_text(truth.read_text(encoding="utf-8").replace("recording-b", "recording-a"), encoding="utf-8")
    elif defect == "missing_truth":
        truth.unlink()
    elif defect == "split":
        (ev / "split.json").write_text(json.dumps({"develop": "dev", "heldout": "dev"}))
    elif defect == "bad_manifest_json":
        (ev / "heldout.json").write_text("{")
    elif defect == "bad_manifest_row":
        (ev / "heldout.json").write_text('[1]')
    elif defect == "bad_split_json":
        (ev / "split.json").write_text("{")
    elif defect == "bad_split_type":
        (ev / "split.json").write_text("[]")
    elif defect == "bad_tonic":
        truth.write_text(truth.read_text(encoding="utf-8").replace("tonic: C4", "tonic: wrong"), encoding="utf-8")
    assert evalrun.run(args(ev)) == 1


def test_release_gate_rejects_bad_transcription_and_filtered_runs(tmp_path, monkeypatch):
    ev = setup_eval(tmp_path, monkeypatch)
    monkeypatch.setattr(evalrun, "get_system", lambda _name: lambda _wav, _hints: TranscriptionResult(
        events=[PitchContourEvent(0, 400, 48)], instrument="phin"))
    assert evalrun.run(args(ev)) == 1
    with pytest.raises(SystemExit):
        evalrun.run(args(ev) + ["--clip", "heldout"])
