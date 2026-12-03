"""Verify that a D1 REST batch is atomic against the real database.

Usage (from worker/, with the worker venv and a narrowly scoped D1 token):
    .venv\\Scripts\\python.exe scripts\\d1_batch_check.py

Requires MELODIFY_D1_ACCOUNT_ID, MELODIFY_D1_DATABASE_ID and MELODIFY_D1_TOKEN.
Exit codes: 0 = atomic, 1 = not atomic, 2 = configuration or network error.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

WORKER_ROOT = Path(__file__).resolve().parents[1]
if str(WORKER_ROOT) not in sys.path:
    sys.path.insert(0, str(WORKER_ROOT))

from melodify.d1_sessions import D1RestClient, SessionRegistryUnavailable  # noqa: E402

TABLE = "d1_batch_check_tmp"


def main() -> int:
    try:
        client = D1RestClient(
            os.environ.get("MELODIFY_D1_ACCOUNT_ID", ""),
            os.environ.get("MELODIFY_D1_DATABASE_ID", ""),
            os.environ.get("MELODIFY_D1_TOKEN", ""),
            timeout=10,
        )
    except ValueError:
        print("ERROR: set MELODIFY_D1_ACCOUNT_ID, MELODIFY_D1_DATABASE_ID and MELODIFY_D1_TOKEN", file=sys.stderr)
        return 2

    # Plain table (not TEMP): each REST call is a separate D1 session, so a
    # temporary table would not survive to the next request. Always dropped.
    try:
        client.batch([(f"DROP TABLE IF EXISTS {TABLE}", ()), (f"CREATE TABLE {TABLE}(id INTEGER PRIMARY KEY)", ())])
    except SessionRegistryUnavailable:
        print("ERROR: cannot reach D1 or create the check table", file=sys.stderr)
        return 2

    try:
        try:
            client.batch([(f"INSERT INTO {TABLE}(id) VALUES(1)", ()), (f"INSERT INTO {TABLE}(id) VALUES(1)", ())])
            failed_as_expected = False
        except SessionRegistryUnavailable:
            # The duplicate primary key is the expected failure; D1 must roll back the whole batch.
            failed_as_expected = True
        present = bool(client.batch([(f"SELECT id FROM {TABLE} WHERE id=1", ())])[0])
    except SessionRegistryUnavailable:
        print("ERROR: cannot reach D1 to read the check table", file=sys.stderr)
        return 2
    finally:
        try:
            client.batch([(f"DROP TABLE IF EXISTS {TABLE}", ())])
        except SessionRegistryUnavailable:
            print(f"WARNING: could not drop {TABLE}; drop it manually", file=sys.stderr)

    if present:
        print("FAIL: batch not atomic")
        return 1
    if not failed_as_expected:
        print("FAIL: duplicate insert was accepted")
        return 1
    print("PASS: batch is atomic")
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
