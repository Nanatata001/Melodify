"""End-to-end: synthetic clip -> eval/run -> report + history. Uses the real baseline."""

import csv
import importlib.util
import json

import pytest

from melodify.evalrun import run
from melodify.synth import render, write_wav

needs_basic_pitch = pytest.mark.skipif(importlib.util.find_spec("basic_pitch") is None, reason="basic-pitch not installed")

TONIC = 57  # ด = A3
MELODY = [0, 2, 4, 7, 9, 7, 4, 2, 0, 4, 7, 12]  # ด ร ม ซ ล ซ ม ร ด ม ซ ด'
TOKENS = "ด ร ม ซ ล ซ ม ร ด ม ซ ด'"


def make_eval(tmp_path, drone=None):
    ev = tmp_path / "eval"
    notes = [(0.5 + 0.4 * i, TONIC + r) for i, r in enumerate(MELODY)]
    write_wav(ev / "clips" / "synth.wav", render(notes, 6.0, drone=drone))
    (ev / "truth").mkdir(parents=True)
    (ev / "truth" / "synth.txt").write_text(
        f"clip: synth.wav\ninstrument: guitar\ntonic: A3\nbpm: 150\nstart: 0.5\ndrone: E3\n---\n{TOKENS}\n", encoding="utf-8"
    )
    (ev / "split.json").write_text(json.dumps({"synth": "dev"}), encoding="utf-8")
    return ev


@needs_basic_pitch
def test_baseline_end_to_end_clean(tmp_path):
    ev = make_eval(tmp_path)
    assert run(["--eval-dir", str(ev), "--system", "baseline"]) == 0
    assert (ev / "reports" / "latest.html").exists()
    rows = list(csv.DictReader((ev / "history.csv").read_text(encoding="utf-8").splitlines()))
    assert rows[0]["instrument"] == "guitar" and rows[0]["split"] == "dev"
    # A clean synthetic monophonic melody should be easy; this guards the pipeline, not the model.
    assert float(rows[0]["recall"]) >= 0.8


@needs_basic_pitch
def test_drone_shows_up_as_extra_notes(tmp_path):
    ev = make_eval(tmp_path, drone=[52])  # E3 drone
    run(["--eval-dir", str(ev), "--system", "baseline"])
    row = next(csv.DictReader((ev / "history.csv").read_text(encoding="utf-8").splitlines()))
    # Raw basic-pitch transcribes the drone as notes: this is the failure P2 must fix.
    assert int(row["drone_extra"]) > 0
    assert float(row["precision"]) < 0.85


def test_no_clips_message(tmp_path, capsys):
    (tmp_path / "eval" / "truth").mkdir(parents=True)
    assert run(["--eval-dir", str(tmp_path / "eval")]) == 1
    assert "ไม่มีคลิปให้วัด" in capsys.readouterr().out
