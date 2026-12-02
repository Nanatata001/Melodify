"""Runs the shared stage fixtures in eval/fixtures/stages/*.json (pure data, no audio).

The same files are meant to be consumed by the TypeScript port. Schema:

  {"stage": str, "fps": 86.1328125,
   "cases": [{"name": str, "cfg": {PipelineConfig overrides}, "profile": "phin"|"guitar",
              "lai": str|null, "tuning": str|null, "input_notes": [NOTE...],
              "inputs": {stage specific, see ARRAY_INPUTS}, "expected": [NOTE...]}]}

  NOTE = {start_ms, end_ms, pitch, amp, tag?: null|"h"|"p"|"~", legato_conf?: number|null,
          pair?: bool, paired?: bool}
  Times convert to basic-pitch frames with frame = round(ms * fps / 1000); outputs convert back
  with ms = round(frame * 1000 / fps). Fixture times are generated from whole frames, so the
  round trip is exact (avoid .5 ties). Posteriorgram inputs are sparse rectangles
  {pitch, start_ms, end_ms, value} painted on a zero (frames x 88) grid, column = pitch - 21.
"""

import json
from pathlib import Path

import numpy as np
import pytest

from melodify.pipeline import (
    FPS,
    MIDI_OFFSET,
    Note,
    PipelineConfig,
    drone_filter,
    fold_range,
    melody_line,
    merge_vibrato,
    octave_fix,
    scale_snap,
    tag_legato,
)
from melodify.profiles import resolve

STAGES = Path(__file__).resolve().parents[2] / "eval" / "fixtures" / "stages"
NOTE_DEFAULTS = {"tag": None, "legato_conf": None, "pair": False, "paired": False}


def to_frame(ms: float) -> int:
    return round(ms * FPS / 1000)


def to_ms(frame: int) -> int:
    return round(frame * 1000 / FPS)


def note_from_json(d: dict) -> Note:
    return Note(to_frame(d["start_ms"]), to_frame(d["end_ms"]), d["pitch"], d["amp"], None,
                d.get("tag"), d.get("legato_conf"), d.get("pair", False), d.get("paired", False))


def note_to_json(n: Note) -> dict:
    return {"start_ms": to_ms(n.start), "end_ms": to_ms(n.end), "pitch": n.pitch, "amp": round(n.amp, 3),
            "tag": n.tag, "legato_conf": n.legato_conf, "pair": n.pair, "paired": n.paired}


def grid(rects: list[dict] | None, notes: list[Note]) -> np.ndarray:
    rows = max([to_frame(r["end_ms"]) for r in rects or []] + [n.end for n in notes] + [1]) + 2
    g = np.zeros((rows, 88))
    for r in rects or []:
        g[to_frame(r["start_ms"]) : to_frame(r["end_ms"]), r["pitch"] - MIDI_OFFSET] = r["value"]
    return g


def frames_of(ms_list: list[float] | None) -> np.ndarray:
    return np.array([to_frame(t) for t in ms_list or []], dtype=int)


def run_case(stage: str, case: dict) -> list[dict]:
    cfg = PipelineConfig.from_overrides(case.get("cfg"))
    prof = resolve(case["profile"], case.get("lai"), case.get("tuning"))
    notes = [note_from_json(d) for d in case["input_notes"]]
    inp = case.get("inputs", {})
    act, onset = grid(inp.get("frame_activation"), notes), grid(inp.get("onset_activation"), notes)
    if stage == "fold_range":
        out = fold_range(notes, *prof["range"])
    elif stage == "drone_filter":
        out = drone_filter(notes, prof["drone_pitches"], cfg, onset)
    elif stage == "melody_line":
        out = melody_line(notes, prof["scale_pcs"], cfg, act, prof, onset)
    elif stage == "octave_fix":
        out = octave_fix(notes, act, prof["range"][0], cfg)
    elif stage == "merge_vibrato":
        out = merge_vibrato(notes, frames_of(inp.get("flux_pluck_ms")), cfg)
    elif stage == "tag_legato":
        reattack = frames_of(inp["reattack_ms"]) if inp.get("reattack_ms") is not None else None
        out = tag_legato(notes, frames_of(inp.get("flux_pluck_ms")), cfg, onset, prof["strings"],
                         prof["max_fret"], reattack)
    elif stage == "scale_snap":
        out = scale_snap(notes, act, prof["scale_pcs"], cfg)
    else:
        raise KeyError(stage)
    return [note_to_json(n) for n in out]


def _all_cases():
    for path in sorted(STAGES.glob("*.json")):
        doc = json.loads(path.read_text(encoding="utf-8"))
        for case in doc["cases"]:
            yield pytest.param(doc["stage"], case, id=f"{doc['stage']}:{case['name']}")


def test_fixture_dir_covers_required_stages():
    names = {p.stem for p in STAGES.glob("*.json")}
    assert {"melody_line", "octave_fix", "merge_vibrato", "tag_legato", "drone_filter", "fold_range"} <= names


@pytest.mark.parametrize("stage,case", list(_all_cases()))
def test_stage_fixture(stage, case):
    got = run_case(stage, case)
    want = [{**NOTE_DEFAULTS, **e} for e in case["expected"]]
    assert len(got) == len(want), got
    for g, w in zip(got, want):
        assert g == pytest.approx(w, abs=1e-3), (g, w)
