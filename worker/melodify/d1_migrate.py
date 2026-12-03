"""Export legacy SQLite owner mappings as D1 auth_members SQL.

Owners must survive the switch byte-for-byte: "google:<subject>" for new
accounts, the verified MSU email for legacy ones. The source database is
opened read-only and only counts are printed, never subjects or owners.
"""
from __future__ import annotations

import argparse
import sqlite3
import sys
from pathlib import Path

from .d1_sessions import _SUBJECT

_INSERT = "INSERT INTO auth_members(subject,owner,disabled) VALUES({},{},0) ON CONFLICT(subject) DO NOTHING;\n"


def _literal(value: str) -> str:
    if "\x00" in value:
        raise ValueError("NUL in value")
    return "'" + value.replace("'", "''") + "'"


def read_rows(db: Path) -> list[tuple[object, object]]:
    """Read google_members through a read-only SQLite URI connection."""
    uri = db.resolve().as_uri() + "?mode=ro"
    conn = sqlite3.connect(uri, uri=True)
    try:
        return conn.execute("select subject, owner from google_members").fetchall()
    finally:
        conn.close()


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Export google_members as D1 auth_members SQL")
    ap.add_argument("--db", type=Path, required=True, help="SQLite database holding google_members")
    ap.add_argument("--out", type=Path, required=True, help="SQL file to write")
    ap.add_argument("--dry-run", action="store_true", help="print counts without writing the file")
    args = ap.parse_args(argv)

    try:
        rows = read_rows(args.db)
    except (OSError, sqlite3.Error):
        print("cannot read database", file=sys.stderr)
        return 2

    valid: list[tuple[str, str]] = []
    invalid = 0
    for subject, owner in rows:
        if (not isinstance(subject, str) or not _SUBJECT.fullmatch(subject)
                or not isinstance(owner, str) or "\x00" in owner):
            invalid += 1
            continue
        valid.append((subject, owner))
    valid.sort(key=lambda row: row[0])

    seen: set[str] = set()
    duplicates = 0
    for _, owner in valid:
        if owner in seen:
            duplicates += 1
        else:
            seen.add(owner)

    if not args.dry_run:
        try:
            args.out.write_text("".join(_INSERT.format(_literal(s), _literal(o)) for s, o in valid),
                                encoding="utf-8", newline="\n")
        except (OSError, ValueError):
            print("cannot write output", file=sys.stderr)
            return 2

    print(f"rows: {len(rows)}")
    print(f"written: {len(valid)}")
    print(f"invalid: {invalid}")
    print(f"duplicates: {duplicates}")
    return 1 if duplicates else 0


if __name__ == "__main__":
    sys.exit(main())
