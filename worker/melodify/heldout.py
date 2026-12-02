"""Validate a held-out manifest for the accuracy gate (docs/ACCURACY-GATE.md).

CLI:  .venv\\Scripts\\python.exe -m melodify.heldout ..\\eval\\heldout.json [--strict]

Manifest = JSON (a list of rows, or {"clips": [...]}) or CSV with a header row.
Each row uses the same keys as a truth file header where they overlap:
    clip        truth/clip id (file name without extension), must be unique
    instrument  phin | guitar
    source      recording the clip was cut from (URL or id); used for overlap checks
    split       dev | test   (required on every row)
    category    solo | band_mix | fast_lam_sing | slow | noisy_phone

Errors (exit 1): missing required field, bad split/category/instrument, duplicate clip,
or the same source recording used in both dev and test.
Warnings: category counts below target. With --strict they also exit 2.
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
from collections import Counter
from pathlib import Path

REQUIRED = ("clip", "instrument", "source", "split", "category")
SPLITS = ("dev", "test")
INSTRUMENTS = ("phin", "guitar")

# Proposed minimum clip counts per category in the TEST split (see docs/ACCURACY-GATE.md).
# Confirm with the user before treating these as final.
TEST_TARGETS = {
    "solo": 4,
    "band_mix": 3,
    "fast_lam_sing": 3,
    "slow": 3,
    "noisy_phone": 3,
}
CATEGORY_LABELS = {
    "solo": "พิณเดี่ยว",
    "band_mix": "พิณ + วงผสม",
    "fast_lam_sing": "ลำซิ่ง เร็ว",
    "slow": "ช้า",
    "noisy_phone": "อัดด้วยมือถือ มีเสียงรบกวน",
}


def load_manifest(path: Path) -> list[dict[str, str]]:
    text = path.read_text(encoding="utf-8-sig")
    if path.suffix.lower() == ".csv":
        return [{k.strip().lower(): (v or "").strip() for k, v in row.items() if k} for row in csv.DictReader(text.splitlines())]
    data = json.loads(text)
    rows = data.get("clips", []) if isinstance(data, dict) else data
    if not isinstance(rows, list):
        raise ValueError("manifest JSON must be a list or {\"clips\": [...]}")
    return [{str(k).strip().lower(): str(v).strip() for k, v in row.items()} for row in rows]


def validate(rows: list[dict[str, str]]) -> tuple[list[str], list[str]]:
    """Return (errors, warnings)."""
    errors: list[str] = []
    seen: set[str] = set()
    source_splits: dict[str, set[str]] = {}
    for i, row in enumerate(rows, 1):
        where = row.get("clip") or f"row {i}"
        for key in REQUIRED:
            if not row.get(key):
                errors.append(f"{where}: missing '{key}'" if key != "split" else f"{where}: missing 'split' field (dev or test)")
        if row.get("split") and row["split"] not in SPLITS:
            errors.append(f"{where}: split must be dev or test, got {row['split']!r}")
        if row.get("instrument") and row["instrument"] not in INSTRUMENTS:
            errors.append(f"{where}: instrument must be phin or guitar, got {row['instrument']!r}")
        if row.get("category") and row["category"] not in CATEGORY_LABELS:
            errors.append(f"{where}: unknown category {row['category']!r}")
        clip = row.get("clip", "")
        if clip:
            if clip in seen:
                errors.append(f"{where}: duplicate clip id")
            seen.add(clip)
        if row.get("source") and row.get("split") in SPLITS:
            source_splits.setdefault(row["source"], set()).add(row["split"])

    for source, splits in sorted(source_splits.items()):
        if len(splits) > 1:
            errors.append(f"source recording used in both dev and test (leak): {source}")

    warnings: list[str] = []
    test_rows = [r for r in rows if r.get("split") == "test"]
    counts = Counter(r.get("category", "") for r in test_rows)
    for cat, target in TEST_TARGETS.items():
        n = counts.get(cat, 0)
        if n < target:
            warnings.append(f"{cat} ({CATEGORY_LABELS[cat]}): test {n}/{target}")
    return errors, warnings


def print_counts(rows: list[dict[str, str]]) -> None:
    counts = Counter(r.get("category", "") for r in rows if r.get("split") == "test")
    print(f"{'category':16s} {'test':>5s} {'target':>7s}  label")
    for cat, target in TEST_TARGETS.items():
        print(f"{cat:16s} {counts.get(cat, 0):5d} {target:7d}  {CATEGORY_LABELS[cat]}")
    dev = sum(1 for r in rows if r.get("split") == "dev")
    print(f"dev clips: {dev}   test clips: {len(test_rows_of(rows))}")


def test_rows_of(rows: list[dict[str, str]]) -> list[dict[str, str]]:
    return [r for r in rows if r.get("split") == "test"]


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Validate a held-out manifest for the accuracy gate")
    ap.add_argument("manifest", type=Path, help="JSON or CSV manifest")
    ap.add_argument("--strict", action="store_true", help="exit 2 when category targets are not met")
    args = ap.parse_args(argv)

    try:
        rows = load_manifest(args.manifest)
    except (OSError, ValueError, json.JSONDecodeError) as e:
        print(f"อ่านไฟล์ไม่ได้: {e}")
        return 1

    errors, warnings = validate(rows)
    print_counts(rows)
    for w in warnings:
        print("⚠", w)
    for e in errors:
        print("✖", e)
    if errors:
        print("manifest ไม่ผ่านการตรวจ")
        return 1
    if warnings:
        print("ยังไม่ครบเป้าหมาย: ผลผ่าน/ไม่ผ่านของ accuracy gate ยังตัดสินไม่ได้")
        return 2 if args.strict else 0
    print("manifest ครบตามเป้าหมาย")
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
