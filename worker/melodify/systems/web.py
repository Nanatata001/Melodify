"""The on-device TypeScript pipeline (web/src/ondevice), run in Node, scored like any system.

`eval/run.py --system web` must match `--system melodify` before the phone app can replace the server.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

from ..events import PitchContourEvent, TranscriptionResult

WEB = Path(__file__).resolve().parents[3] / "web"


def transcribe(wav: Path, hints: dict) -> TranscriptionResult:
    npx = shutil.which("npx") or shutil.which("npx.cmd")
    if not npx:
        raise RuntimeError("npx not found (install Node.js)")
    args = {k: hints[k] for k in ("instrument", "lai", "tuning", "config") if k in hints}
    if "config" in args:  # --set values arrive as strings
        args["config"] = {k: (v.lower() in ("1", "true", "yes", "on") if v.lower() in ("1", "0", "true", "false", "yes", "no", "on", "off") else float(v))
                          for k, v in args["config"].items()}
    out = subprocess.run([npx, "tsx", "scripts/transcribe-node.ts", str(wav), json.dumps(args)],
                         cwd=WEB, capture_output=True, text=True, encoding="utf-8", check=True).stdout
    r = json.loads(out)
    return TranscriptionResult(
        events=[PitchContourEvent(**e) for e in r["events"]],
        instrument=r["instrument"], estimated_bpm=r["estimated_bpm"],
        detected_root_midi=r["detected_root_midi"], timings_ms=r["timings_ms"],
    )
