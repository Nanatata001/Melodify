"""Resumable, multi-store account deletion.

Each step is idempotent. The current step is persisted in SQLite so a failed run
(or a crash) continues from where it stopped, either on a later call or when the
server restarts. Logs never contain the owner identity, only step and error class.
"""
from __future__ import annotations

import logging
import sqlite3
import threading
import time
from typing import Any, Callable

log = logging.getLogger("melodify.account_deletion")

# Order matters: revoke first so the account cannot be used while data is erased,
# and drop the identity mapping last so a failed run never frees the identity early.
STEPS = ("revoke", "queue", "local_data", "cloud", "audio", "identity")


class AccountDeletion:
    def __init__(self, db_path, *, sessions, store, projects, shares, community, queue: Callable[[], Any]):
        self._path = str(db_path)
        self._sessions = sessions
        self._store = store
        self._projects = projects
        self._shares = shares
        self._community = community
        self._queue = queue  # callable: the queue is attached to app.state after creation
        self._lock = threading.Lock()
        with self._connect() as db:
            db.execute("""CREATE TABLE IF NOT EXISTS account_deletions (
                owner TEXT PRIMARY KEY, step TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
                updated_at REAL NOT NULL)""")

    def _connect(self) -> sqlite3.Connection:
        db = sqlite3.connect(self._path, timeout=10)
        db.execute("PRAGMA busy_timeout=10000")
        return db

    def pending_owners(self) -> list[str]:
        with self._connect() as db:
            return [row[0] for row in db.execute("SELECT owner FROM account_deletions ORDER BY updated_at")]

    def is_pending(self, owner: str) -> bool:
        with self._connect() as db:
            return db.execute("SELECT 1 FROM account_deletions WHERE owner=?", (owner,)).fetchone() is not None

    def _record(self, owner: str, step: str, *, failed: bool) -> None:
        with self._connect() as db:
            db.execute("""INSERT INTO account_deletions(owner,step,attempts,updated_at) VALUES(?,?,?,?)
                ON CONFLICT(owner) DO UPDATE SET step=excluded.step,
                  attempts=account_deletions.attempts + excluded.attempts, updated_at=excluded.updated_at""",
                       (owner, step, 1 if failed else 0, time.time()))

    def _stored_step(self, owner: str) -> str:
        with self._connect() as db:
            row = db.execute("SELECT step FROM account_deletions WHERE owner=?", (owner,)).fetchone()
        return row[0] if row and row[0] in STEPS else STEPS[0]

    def run(self, owner: str) -> dict[str, Any]:
        with self._lock:
            start = self._stored_step(owner)
            counts: dict[str, Any] = {"deleted_jobs": 0, "cancelled_queue_jobs": 0}
            for step in STEPS[STEPS.index(start):]:
                self._record(owner, step, failed=False)
                try:
                    getattr(self, f"_step_{step}")(owner, counts)
                except Exception as exc:
                    self._record(owner, step, failed=True)
                    log.error("account deletion step failed: step=%s error=%s", step, type(exc).__name__)
                    return {"status": "pending", "step": step}
            with self._connect() as db:
                db.execute("DELETE FROM account_deletions WHERE owner=?", (owner,))
            return {"status": "deleted", **counts}

    def resume_all(self) -> None:
        """Best-effort resume of every pending deletion (used at startup)."""
        try:
            owners = self.pending_owners()
        except Exception as exc:
            log.error("account deletion resume failed: error=%s", type(exc).__name__)
            return
        for owner in owners:
            try:
                self.run(owner)
            except Exception as exc:
                log.error("account deletion resume failed: error=%s", type(exc).__name__)

    def _step_revoke(self, owner: str, counts: dict) -> None:
        self._sessions.revoke_owner(owner)

    def _step_queue(self, owner: str, counts: dict) -> None:
        counts["cancelled_queue_jobs"] = self._queue().cancel_owner(owner)

    def _step_local_data(self, owner: str, counts: dict) -> None:
        self._shares.delete_owner_shares(owner)
        self._community.delete_owner(owner)
        for project in self._projects.list_projects(owner):
            self._projects.delete_project(owner, project["id"])
        self._projects.delete_v13_tombstones(owner)
        jobs = self._store.jobs(owner, limit=1_000_000)
        for job in jobs:
            self._store.delete_job(job["id"], owner)
        counts["deleted_jobs"] = len(jobs)
        self._store.delete_owner_corrections(owner)

    def _step_cloud(self, owner: str, counts: dict) -> None:
        # D1 project snapshots can only exist for owners of the durable (D1) session
        # backend, because cloud backups require it. The SQLite backend's
        # delete_owner_storage is a no-op for that reason.
        self._sessions.delete_owner_storage(owner)

    def _step_audio(self, owner: str, counts: dict) -> None:
        self._store.sweep_orphan_caches()
        self._store.sweep_expired_audio(self._queue().active_uploads())

    def _step_identity(self, owner: str, counts: dict) -> None:
        self._sessions.delete_identity(owner)
