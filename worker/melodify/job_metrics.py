"""Summarize existing job logs without retaining or exposing job identifiers.

This offline report does not instrument requests, send data anywhere, or make
Render's ephemeral filesystem durable. Only existing job log entries are read.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import math
from collections import Counter, defaultdict
from pathlib import Path
from typing import Iterable


def _bucket(value: object) -> str:
    if isinstance(value, bool) or not isinstance(value, (float, int)) or not math.isfinite(value) or value < 0:
        return "unknown"
    if value < 10:
        return "under_10s"
    if value < 30:
        return "10_to_30s"
    if value < 60:
        return "30_to_60s"
    return "60s_or_more"


def summarize(lines: Iterable[str]) -> dict:
    """Group completed records by UTC date and status using fixed time buckets."""
    groups: dict[tuple[str, str], Counter[str]] = defaultdict(Counter)
    skipped = 0
    for line in lines:
        try:
            record = json.loads(line)
            if not isinstance(record, dict):
                raise ValueError("not an object")
            timestamp = record.get("created")
            if isinstance(timestamp, bool) or not isinstance(timestamp, (int, float)) or not math.isfinite(timestamp):
                raise ValueError("invalid timestamp")
            day = dt.datetime.fromtimestamp(timestamp, dt.timezone.utc).date().isoformat()
            status = record.get("status")
            if status not in ("done", "error"):
                raise ValueError("unknown status")
        except (TypeError, ValueError, OverflowError, OSError, json.JSONDecodeError):
            skipped += 1
            continue
        row = groups[(day, status)]
        row["count"] += 1
        row["wait_" + _bucket(record.get("wait_s"))] += 1
        row["run_" + _bucket(record.get("run_s"))] += 1
    return {"days": [{"date_utc": day, "status": status, **dict(counts)}
                     for (day, status), counts in sorted(groups.items())], "skipped_records": skipped}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("joblog", type=Path, help="existing joblog.jsonl path")
    args = parser.parse_args()
    with args.joblog.open(encoding="utf-8") as stream:
        print(json.dumps(summarize(stream), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
