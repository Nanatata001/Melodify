"""Instrument profiles shared with the web (profiles/*.json at the repo root)."""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

from .truth import parse_note_name

PROFILE_DIR = Path(__file__).resolve().parents[2] / "profiles"
_PC = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def pitch_class(name: str) -> int:
    pc = _PC[name[0].upper()] + (1 if name[1:] == "#" else -1 if name[1:] == "b" else 0)
    return pc % 12


@lru_cache(maxsize=None)
def load_profile(instrument: str) -> dict:
    path = PROFILE_DIR / f"{instrument}.json"
    if not path.exists():
        raise KeyError(f"no profile for instrument {instrument!r}")
    return json.loads(path.read_text(encoding="utf-8"))


def resolve(instrument: str, lai: str | None, tuning: str | None) -> dict:
    """Flatten a profile + UI choices into what the pipeline needs."""
    prof = load_profile(instrument)
    lai_id = lai if lai in prof["lai"] else prof["default_lai"]
    if instrument == "phin" and tuning in prof["lai"]:
        lai_id = tuning
    lai_def = prof["lai"][lai_id]
    tuning_id = tuning if tuning in prof["tunings"] else lai_def["tuning"]
    tun = prof["tunings"][tuning_id]
    strings = [parse_note_name(s) for s in tun["strings"]]
    reach = prof["fret_steps"][prof["max_fret"]] if "fret_steps" in prof else prof["max_fret"]
    return {
        "instrument": instrument,
        "lai": lai_id,
        "tuning": tuning_id,
        "strings": strings,
        # Exact MIDI pitches: the melody string's open note (e.g. E4) is a real melody note.
        "drone_pitches": {parse_note_name(s) for s in tun["drone"]},
        "do_pc": pitch_class(lai_def["do"]) if lai_def["do"] else None,
        "scale_pcs": {pitch_class(s) for s in lai_def["scale"]} if lai_def["scale"] else None,
        "range": (min(strings), max(strings) + reach) if instrument == "phin" else tuple(prof["range_midi"]),
        # Reach in semitones above the open string (phin frets follow the scale, so fret 15 = 24 semitones).
        "max_fret": reach,
    }
