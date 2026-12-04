"""Run a transcription system over the eval set and score it (CLI: eval/run.py)."""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from .audio import to_wav
from .heldout import load_manifest, validate
from .separate import isolate
from .report import write_report
from .scoring import ClipScore, Counts, aggregate, median_abs_onset_ms, score_clip
from .systems import UI_HINT_KEYS, get_system
from .truth import TruthClip, TruthFormatError, load_truth

# Minimum test-set size before a pass/fail verdict counts (docs/PLAN.md P1).
TEST_TARGETS = {"phin": {"clips": 4, "notes": 250}, "guitar": {"clips": 2, "notes": 100}}
HISTORY_FIELDS = [
    "time", "commit", "system", "instrument", "split", "clips", "n_truth", "n_pred",
    "precision", "recall", "f1", "ner", "octave_rate", "drone_extra", "tag_accuracy",
    "hp_precision", "hp_recall", "hp_f1", "hp_fp_rate",
    "hp_sure_precision", "hp_sure_recall", "hp_sure_fp_rate",
    "chain_exact_f1", "chain_len3_4_recall",
    "tremolo_precision", "tremolo_recall", "tremolo_f1", "tremolo_false_collapse_rate",
    "max_weighted_slots_per_bar", "max_beat_slots",
    "pass", "test_complete",
]


def _fmt_opt_pct(x: float | None) -> str:
    return "n/a" if x is None else f"{x:.1%}"


def _write_csv_atomic(path: Path, fieldnames: list[str], rows: list[dict]) -> None:
    """Write a whole CSV to a temp file in the same directory, then os.replace it in,
    so a crash mid-write never leaves a truncated history.csv."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=fieldnames, extrasaction="ignore")
            w.writeheader()
            w.writerows(rows)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_name, path)
    except BaseException:
        Path(tmp_name).unlink(missing_ok=True)
        raise


def _append_history(hist: Path, new_rows: list[dict]) -> None:
    """Append rows to history.csv, gracefully preserving/upgrading existing CSV columns."""
    if not new_rows:
        return
    if not hist.exists() or hist.stat().st_size == 0:
        _write_csv_atomic(hist, HISTORY_FIELDS, new_rows)
        return

    with open(hist, "r", newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        existing_fields = list(reader.fieldnames or [])
        existing_rows = list(reader) if existing_fields != HISTORY_FIELDS else None

    if existing_fields == HISTORY_FIELDS:
        with open(hist, "a", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=HISTORY_FIELDS, extrasaction="ignore")
            w.writerows(new_rows)
        return

    merged_fields = existing_fields + [k for k in HISTORY_FIELDS if k not in existing_fields]
    kept_rows = [{k: v for k, v in row.items() if k is not None} for row in existing_rows or []]
    _write_csv_atomic(hist, merged_fields, kept_rows + new_rows)


def _git_commit(root: Path) -> str:
    try:
        sha = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=root, capture_output=True, text=True, check=True).stdout.strip()
        dirty = subprocess.run(["git", "status", "--porcelain", "--", "worker"], cwd=root, capture_output=True, text=True).stdout.strip()
        return sha + ("+dirty" if dirty else "")
    except (subprocess.CalledProcessError, FileNotFoundError):
        return "none"


def load_eval_set(eval_dir: Path) -> tuple[list[tuple[TruthClip, str]], list[str]]:
    """Return [(truth, split)] and warnings. Files starting with '_' are examples and skipped."""
    split_file = eval_dir / "split.json"
    splits: dict[str, str] = json.loads(split_file.read_text(encoding="utf-8")) if split_file.exists() else {}
    splits = {k: v for k, v in splits.items() if not k.startswith("_")}
    warnings: list[str] = []
    out: list[tuple[TruthClip, str]] = []
    for path in sorted((eval_dir / "truth").glob("*")):
        if path.name.startswith("_") or path.suffix not in (".txt", ".json"):
            continue
        try:
            clip = load_truth(path)
        except (TruthFormatError, KeyError, ValueError) as e:
            warnings.append(f"{path.name}: อ่านเฉลยไม่ได้ ({e})")
            continue
        split = splits.get(clip.clip_id)
        if split not in ("dev", "test"):
            warnings.append(f"{clip.clip_id}: ไม่มีใน split.json ใช้เป็น dev")
            split = "dev"
        out.append((clip, split))
    return out, warnings


def test_set_warnings(items: list[tuple[TruthClip, str]]) -> dict[str, bool]:
    complete = {}
    for inst, target in TEST_TARGETS.items():
        test = [c for c, s in items if s == "test" and c.instrument == inst]
        complete[inst] = len(test) >= target["clips"] and sum(len(c.notes) for c in test) >= target["notes"]
    return complete


def release_input_errors(eval_dir: Path, items: list[tuple[TruthClip, str]], instrument: str) -> list[str]:
    """Verify the manifest and truth before an independent release evaluation."""
    errors = []
    try:
        rows = load_manifest(eval_dir / "heldout.json")
        splits = json.loads((eval_dir / "split.json").read_text(encoding="utf-8"))
        if not isinstance(splits, dict):
            raise ValueError("split.json must be an object")
        manifest_errors, _ = validate(rows)
    except (OSError, ValueError, TypeError, AttributeError) as exc:
        return [f"Cannot read release manifest or split: {exc}"]
    errors.extend(manifest_errors)
    by_id = {clip.clip_id: (clip, split) for clip, split in items}
    truth_files = [p.stem for p in (eval_dir / "truth").glob("*")
                   if p.suffix in (".json", ".txt") and not p.name.startswith("_")]
    if len(truth_files) != len(set(truth_files)):
        errors.append("Duplicate truth clip IDs")
    for row in rows:
        clip_id = row.get("clip", "")
        item = by_id.get(clip_id)
        if not item:
            errors.append(f"{clip_id}: manifest truth missing or unreadable")
            continue
        clip, split = item
        if splits.get(clip_id) != row.get("split") or split != row.get("split"):
            errors.append(f"{clip_id}: split disagrees with manifest")
        if clip.instrument != row.get("instrument") or clip.meta.get("source", "").strip() != row.get("source"):
            errors.append(f"{clip_id}: instrument or source disagrees with manifest")
        if split == "test" and clip.instrument == instrument:
            try:
                tonic = clip.tonic_midi
            except (TruthFormatError, ValueError):
                tonic = None
            if not clip.timed or tonic is None or clip.meta.get("tonic_verified") != "yes":
                errors.append(f"{clip_id}: test needs timed notes and tonic_verified: yes")
    manifest_ids = {row.get("clip") for row in rows}
    for clip, split in items:
        if clip.clip_id not in manifest_ids:
            errors.append(f"{clip.clip_id}: truth absent from manifest")
    for clip_id in splits:
        if not clip_id.startswith("_") and clip_id not in manifest_ids:
            errors.append(f"{clip_id}: split absent from manifest")
    if not test_set_warnings(items).get(instrument):
        errors.append(f"{instrument}: insufficient held-out clips or notes")
    return errors


def run(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Score a transcription system on eval/ (docs/PLAN.md P1)")
    ap.add_argument("--system", default="baseline")
    ap.add_argument("--split", choices=["dev", "test", "all"], default="dev", help="tune on dev; use test only to check the gate")
    ap.add_argument("--instrument", choices=["phin", "guitar", "all"], default="all")
    ap.add_argument("--clip", action="append", help="only these clip ids (repeatable)")
    ap.add_argument("--eval-dir", type=Path, default=Path(__file__).resolve().parents[2] / "eval")
    ap.add_argument("--no-history", action="store_true", help="do not append to eval/history.csv")
    ap.add_argument("--set", action="append", default=[], metavar="KEY=VALUE", help="pipeline setting override, e.g. drone_filter=false")
    ap.add_argument("--separation", help="override every clip's separation, e.g. none or htdemucs_6s:guitar+other")
    ap.add_argument("--phin-lai", action="store_true", help="measure phin lai suggestions instead of note accuracy")
    ap.add_argument("--release-gate", action="store_true", help="fail closed for a single instrument's held-out note accuracy")
    args = ap.parse_args(argv)
    overrides = dict(s.split("=", 1) for s in args.set)
    if args.release_gate and (args.split != "test" or args.instrument == "all" or args.phin_lai
                              or args.clip or args.separation or overrides):
        ap.error("--release-gate requires --split test, a single --instrument, and the full default evaluation")
    if args.phin_lai:
        if args.system != "melodify" or args.instrument == "guitar":
            ap.error("--phin-lai requires --system melodify and phin clips")
        if args.split == "test" and (overrides or args.clip or args.separation):
            ap.error("use the full held-out set and default settings for the phin lai release check")
        overrides["check_phin_lai"] = "true"
    label = args.system + "".join(f" {k}={v}" for k, v in overrides.items())
    if args.separation:
        label += f" sep={args.separation}"

    eval_dir: Path = args.eval_dir
    root = eval_dir.parent
    try:
        items, warnings = load_eval_set(eval_dir)
    except (OSError, ValueError, TypeError, AttributeError) as exc:
        if not args.release_gate:
            raise
        print(f"Cannot read evaluation inputs: {exc}")
        return 1
    if args.release_gate:
        errors = release_input_errors(eval_dir, items, args.instrument)
        if errors:
            for error in errors:
                print(f"✖ {error}")
            return 1
    if args.phin_lai:
        if args.split == "test":
            dev_sources = {c.meta.get("source", "").strip() for c, s in items if s == "dev"}
            for c, s in items:
                if s == "test" and c.instrument == "phin":
                    source = c.meta.get("source", "").strip()
                    if not source or source in dev_sources or c.meta.get("lai_verified") != "yes":
                        print(f"{c.clip_id}: held-out lai needs an independent source and lai_verified: yes")
                        return 1
        items = [(c, s) for c, s in items if c.instrument == "phin" and c.meta.get("lai") in ("yai", "noi", "other")]
    complete = test_set_warnings(items)
    for inst, ok in complete.items():
        if not ok:
            t = TEST_TARGETS[inst]
            warnings.append(f"ชุด {inst}-test ยังไม่ครบ (ต้อง ≥ {t['clips']} คลิป, ≥ {t['notes']} โน้ต) ผลผ่าน/ไม่ผ่านยังใช้ตัดสินไม่ได้")

    items = [
        (c, s) for c, s in items
        if (args.split == "all" or s == args.split)
        and (args.instrument == "all" or c.instrument == args.instrument)
        and (not args.clip or c.clip_id in args.clip)
    ]
    if not items:
        print("ไม่มีคลิปให้วัด: ใส่เฉลยใน eval/truth/ และไฟล์เสียงใน eval/clips/ ก่อน (ดู eval/README.md)")
        for w in warnings:
            print("  ⚠", w)
        return 1

    system = get_system(args.system)
    cache = eval_dir / ".cache" / "wav"
    results: list[tuple[ClipScore, str, Path | None, dict]] = []
    lai_results: list[tuple[str, str | None]] = []
    for clip, split in items:
        audio = eval_dir / "clips" / clip.audio_name
        if not audio.exists():  # same name, any extension (.mp4/.m4a/.webm/...)
            stem = Path(clip.audio_name).stem
            audio = next((p for p in sorted((eval_dir / "clips").glob(stem + ".*"))), audio)
        if not audio.exists():
            warnings.append(f"{clip.clip_id}: ไม่พบไฟล์เสียง {audio.name}")
            continue
        t0 = time.perf_counter()
        sep = args.separation or clip.meta.get("separation", "none")  # a UI choice, like lai/tuning
        wav = to_wav(audio, cache) if sep == "none" else isolate(audio, eval_dir / ".cache" / "sep", sep)
        t1 = time.perf_counter()
        hints = {k: clip.meta[k] for k in UI_HINT_KEYS if k in clip.meta}
        hints.setdefault("instrument", clip.instrument)
        if args.phin_lai:
            hints.update(lai="yai", tuning="yai")
        if overrides:
            hints["config"] = overrides
        result = system(wav, hints)
        if args.phin_lai:
            expected = clip.meta["lai"]
            detected = result.detected_phin_lai
            target = result if detected == "yai" else result.alternate_phin_result
            suggestion = detected if target and target.events else None
            lai_results.append((expected, suggestion))
            print(f"{clip.clip_id:32s} {split:4s} expected={expected} detected={suggestion or 'abstain'}")
            continue
        t2 = time.perf_counter()
        timings = {"decode": (t1 - t0) * 1000, "transcribe": (t2 - t1) * 1000}
        score = score_clip(clip, result)
        results.append((score, split, audio, timings))
        c = score.counts
        print(f"{clip.clip_id:32s} {split:4s} F1 {c.f1:6.1%}  P {c.precision:6.1%}  R {c.recall:6.1%}  NER {c.ner:6.1%}  {timings['transcribe']:6.0f} ms")

    if args.phin_lai:
        known = [(actual, detected) for actual, detected in lai_results if actual != "other"]
        correct = sum(actual == detected for actual, detected in known)
        false_warning = sum(detected is not None and detected != actual for actual, detected in known)
        other_count = sum(actual == "other" for actual, _ in lai_results)
        other_warning = sum(actual == "other" and detected is not None for actual, detected in lai_results)
        suggestions = correct + false_warning + other_warning
        precision = correct / suggestions if suggestions else None

        def rate(numerator: int, denominator: int) -> str:
            return f"{numerator}/{denominator} ({numerator / denominator:.1%})" if denominator else "n/a"

        print(f"\nSuggestion precision: {rate(correct, suggestions)}")
        print(f"False warnings with the correct selection: {rate(false_warning, len(known))}")
        print(f"Wrong selections corrected: {rate(correct, len(known))}")
        print(f"Warnings on other tunings: {rate(other_warning, other_count)}")
        for lai in ("yai", "noi"):
            examples = [detected for actual, detected in known if actual == lai]
            print(f"Corrected to {lai}: {rate(examples.count(lai), len(examples))}")
        if args.split != "test":
            print("Exploratory scores only. Use the held-out split for the release check.")
            return 0 if lai_results else 1
        if len(lai_results) != len(items) or {actual for actual, _ in lai_results} != {"yai", "noi", "other"}:
            print("Held-out results incomplete. Need recordings of both lai and other tunings.")
            return 1
        if precision is None or precision < 0.95:
            print("Held-out suggestion precision is below the 95% release target or no suggestions were made.")
            return 1
        print("Held-out precision target met. Review sample sizes and per-lai coverage before enabling the flag.")
        return 0

    groups: dict[str, tuple[Counts, int]] = {}
    for inst in ("phin", "guitar"):
        for split in ("dev", "test"):
            sel = [s for s, sp, _, _ in results if s.instrument == inst and sp == split]
            if sel:
                groups[f"{inst} · {split}"] = (aggregate(sel), len(sel))

    now = dt.datetime.now().replace(microsecond=0)
    commit = _git_commit(root)
    print()
    for group, (c, n) in groups.items():
        inst, split = group.split(" · ")
        verdict ="ผ่าน" if c.passes_gate() else "ไม่ผ่าน"
        if split == "test" and not complete.get(inst, False):
            verdict += " (ชุด test ยังไม่ครบ)"
        print(f"{group:14s} clips {n:3d}  F1 {c.f1:6.1%}  P {c.precision:6.1%}  R {c.recall:6.1%}  NER {c.ner:6.1%}  octave {c.octave_rate:5.1%}  → {verdict}")
        inst_split = [s for s, sp, _, _ in results if f"{s.instrument} · {sp}" == group]
        onset_med = median_abs_onset_ms(inst_split)
        if onset_med is not None:  # timed clips only
            print(f"{'':14s} onset |error| median {onset_med:5.1f} ms (matched notes, timed clips)")
        if any(v is not None for v in (c.hp_f1, c.hp_fp_rate, c.hp_sure_precision, c.hp_sure_recall, c.chain_exact_f1)):
            print(
                f"{'':14s} H/P F1 {_fmt_opt_pct(c.hp_f1)}  FPR {_fmt_opt_pct(c.hp_fp_rate)} (+{c.hp_fp_extra} on extras)  "
                f"sure P/R/FPR {_fmt_opt_pct(c.hp_sure_precision)}/{_fmt_opt_pct(c.hp_sure_recall)}/{_fmt_opt_pct(c.hp_sure_fp_rate)}  "
                f"chain F1 {_fmt_opt_pct(c.chain_exact_f1)}  3-4R {_fmt_opt_pct(c.chain_len3_4_recall)}"
            )
        if any(v is not None for v in (c.tremolo_f1, c.tremolo_false_collapse_rate)):
            print(
                f"{'':14s} tremolo P/R/F1 {_fmt_opt_pct(c.tremolo_precision)}/{_fmt_opt_pct(c.tremolo_recall)}/{_fmt_opt_pct(c.tremolo_f1)}  "
                f"false_collapse {_fmt_opt_pct(c.tremolo_false_collapse_rate)} (+{c.tremolo_fp_extra} on extras)"
            )
        if c.max_beat_slots > 0:
            print(f"{'':14s} bar density max_weighted_slots {c.max_weighted_slots_per_bar:.1f}  max_beat_slots {c.max_beat_slots}")
    for w in warnings:
        print("⚠", w)

    reports = eval_dir / "reports"
    out = reports / f"{now:%Y%m%d-%H%M%S}-{args.system}.html"
    meta = {"time": now.isoformat(), "commit": commit, "system": label, "split": args.split}
    write_report(out, label, groups, results, warnings, meta)
    (reports / "latest.html").write_text(out.read_text(encoding="utf-8"), encoding="utf-8")
    print(f"\nรายงาน: {out}")

    if not args.no_history:
        hist = eval_dir / "history.csv"
        history_rows = []
        for group, (c, n) in groups.items():
            inst, split = group.split(" · ")
            s = c.summary()
            history_rows.append({
                "time": now.isoformat(), "commit": commit, "system": label, "instrument": inst,
                "split": split, "clips": n, "n_truth": c.n_truth, "n_pred": c.n_pred,
                "precision": s["precision"], "recall": s["recall"], "f1": s["f1"], "ner": s["ner"],
                "octave_rate": s["octave_rate"], "drone_extra": c.drone_extra, "tag_accuracy": s["tag_accuracy"],
                "hp_precision": s["hp_precision"], "hp_recall": s["hp_recall"], "hp_f1": s["hp_f1"],
                "hp_fp_rate": s["hp_fp_rate"],
                "hp_sure_precision": s["hp_sure_precision"], "hp_sure_recall": s["hp_sure_recall"],
                "hp_sure_fp_rate": s["hp_sure_fp_rate"],
                "chain_exact_f1": s["chain_exact_f1"], "chain_len3_4_recall": s["chain_len3_4_recall"],
                "tremolo_precision": s["tremolo_precision"], "tremolo_recall": s["tremolo_recall"],
                "tremolo_f1": s["tremolo_f1"], "tremolo_false_collapse_rate": s["tremolo_false_collapse_rate"],
                "max_weighted_slots_per_bar": s["max_weighted_slots_per_bar"], "max_beat_slots": s["max_beat_slots"],
                "pass": s["pass"], "test_complete": complete.get(inst, False) if split == "test" else "",
            })
        _append_history(hist, history_rows)
    if args.release_gate:
        group = groups.get(f"{args.instrument} · test")
        if len(results) != len(items) or group is None or not group[0].passes_gate():
            print("Release gate failed: missing scored clips or accuracy below target.")
            return 1
        print("Release gate passed for the requested instrument.")
    return 0


if __name__ == "__main__":
    sys.exit(run())
