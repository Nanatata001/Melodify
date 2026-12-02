"""The data contract between the worker (Python) and NoteMapper (TypeScript).

Mirrored in web/src/events.ts. Keep both in sync.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Literal

LegatoMarker = Literal["h", "p", "~"] | None
PhinLai = Literal["yai", "noi"]
LEGATO_MARKERS = ("h", "p", "~")
VOICE_ROLES = ("pair",)
OPTIONAL_EVENT_KEYS = ("part", "voice_role")  # serialized only when set


@dataclass
class PitchContourEvent:
    start_ms: int
    end_ms: int
    midi_pitch: int
    confidence: float = 1.0
    legato_marker: LegatoMarker = None
    legato_confidence: float | None = None
    legato_source: Literal["ai", "user"] | None = None
    part: int | None = None  # which player/voice (two-guitar clips); omitted from JSON when None
    voice_role: Literal["pair"] | None = None  # "pair" = octave double-stop partner

    def __post_init__(self) -> None:
        if self.end_ms < self.start_ms:
            raise ValueError(f"end_ms {self.end_ms} < start_ms {self.start_ms}")
        if self.legato_marker not in (None, *LEGATO_MARKERS):
            raise ValueError(f"bad legato_marker {self.legato_marker!r}")
        if self.legato_confidence is not None and not (0.0 <= self.legato_confidence <= 1.0):
            raise ValueError(f"bad legato_confidence {self.legato_confidence!r}")
        if self.legato_source not in (None, "ai", "user"):
            raise ValueError(f"bad legato_source {self.legato_source!r}")
        if self.part is not None and (isinstance(self.part, bool) or not isinstance(self.part, int) or self.part < 0):
            raise ValueError(f"bad part {self.part!r}")
        if self.voice_role not in (None, *VOICE_ROLES):
            raise ValueError(f"bad voice_role {self.voice_role!r}")

    def to_json(self) -> dict:
        data = asdict(self)
        for key in OPTIONAL_EVENT_KEYS:
            if data[key] is None:
                data.pop(key)
        return data


@dataclass
class TranscriptionResult:
    events: list[PitchContourEvent]
    instrument: str = "phin"
    estimated_bpm: float | None = None
    detected_root_midi: int | None = None
    timings_ms: dict[str, float] = field(default_factory=dict)
    capo: int = 0
    detected_phin_lai: PhinLai | None = None
    alternate_phin_result: TranscriptionResult | None = None

    def to_json(self) -> dict:
        result = asdict(self)
        result["events"] = [e.to_json() for e in self.events]
        if not self.capo:
            result.pop("capo")
        if self.alternate_phin_result is None:
            result.pop("alternate_phin_result")
        else:
            result["alternate_phin_result"] = self.alternate_phin_result.to_json()
        if self.detected_phin_lai is None:
            result.pop("detected_phin_lai")
        return result

    @classmethod
    def from_json(cls, data: dict) -> TranscriptionResult:
        events = [PitchContourEvent(**e) for e in data.get("events", [])]
        rest = {k: v for k, v in data.items() if k != "events"}
        if rest.get("alternate_phin_result") is not None:
            rest["alternate_phin_result"] = cls.from_json(rest["alternate_phin_result"])
        return cls(events=events, **rest)
