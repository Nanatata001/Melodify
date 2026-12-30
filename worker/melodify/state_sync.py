"""Keep the API's small tables in Cloudflare D1, because the server's disk is wiped on every restart.

SQLite stays the working copy. Triggers note every changed row in ``state_outbox``; one thread sends those
rows to the Cloudflare Worker (``app/d1-server-state.mjs``) and reads them all back when the server starts.
Transcription results, audio, and the unread ``community_versions`` history are not kept.
"""

from __future__ import annotations

import base64
import json
import logging
import sqlite3
import threading
import time
import urllib.request
import zlib
from contextlib import closing

from .d1_sessions import _NoRedirect

log = logging.getLogger("melodify.state_sync")

# Browser sessions are left out: signed tokens work without a row, and revocations are kept.
TABLES = ("google_members", "revoked_sessions", "revoked_owners", "account_deletions",
          "projects", "project_sections", "v13_project_snapshots", "project_shares",
          "community_profiles", "community_publications", "community_likes", "community_suggestions")
# Requests that would read or overwrite this data wait until it has been read back.
NEEDS_STATE = ("/api/account", "/api/community", "/api/projects", "/api/share")
_BATCH_CHARS = 1_000_000
_MAX_ROW_CHARS = 1_800_000
_PULL_S = 60.0  # during a deploy the old server still saves for a while after the new one has started
_GAP_S = 5.0  # between two sends, to stay far inside the free daily limits


class StateSync:
    def __init__(self, db_path, url: str, secret: str):
        self._path = str(db_path)
        self._url = url.rstrip("/") + "/api/server-state"
        self._secret = secret
        self._cursor = 0
        self._pulled_at = 0.0
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self.wake = threading.Event()
        self.ready = False
        self._tables: dict[str, tuple[list[str], list[str]]] = {}  # name -> (all columns, primary key)
        with closing(self._connect()) as db, db:
            db.execute("""CREATE TABLE IF NOT EXISTS state_outbox (
                id INTEGER PRIMARY KEY AUTOINCREMENT, tbl TEXT NOT NULL, key TEXT NOT NULL, UNIQUE(tbl, key))""")
            for table in TABLES:
                info = db.execute(f"PRAGMA table_info({table})").fetchall()
                if not info:  # the D1 session backend has no local session tables
                    continue
                key = [row["name"] for row in sorted(info, key=lambda row: row["pk"]) if row["pk"]]
                self._tables[table] = ([row["name"] for row in info], key)
                for event, row in (("INSERT", "NEW"), ("UPDATE", "NEW"), ("DELETE", "OLD")):
                    value = f"json_array({', '.join(f'{row}.{column}' for column in key)})"
                    # Not INSERT OR REPLACE: the statement that fires a trigger overrides its conflict rule.
                    db.execute(f"""CREATE TRIGGER IF NOT EXISTS state_{table}_{event} AFTER {event} ON {table} BEGIN
                        DELETE FROM state_outbox WHERE tbl='{table}' AND key={value};
                        INSERT INTO state_outbox(tbl,key) VALUES('{table}',{value});
                    END""")

    def _connect(self) -> sqlite3.Connection:
        db = sqlite3.connect(self._path, timeout=10)
        db.row_factory = sqlite3.Row
        return db

    def _call(self, query: str = "", body: bytes | None = None) -> dict:
        request = urllib.request.Request(self._url + query, data=body, headers={
            "Authorization": f"Bearer {self._secret}", "Content-Type": "application/json", "User-Agent": "melodify-api/1.0"})
        with urllib.request.build_opener(_NoRedirect()).open(request, timeout=15) as response:
            return json.loads(response.read())

    def _where(self, table: str) -> str:
        return " AND ".join(f"{column}=?" for column in self._tables[table][1])

    def _pull(self) -> None:
        while rows := self._call(f"?after={self._cursor}")["rows"]:
            with closing(self._connect()) as db, db:
                db.execute("BEGIN IMMEDIATE")
                unsent = {tuple(row) for row in db.execute("SELECT tbl,key FROM state_outbox")}
                for row in rows:
                    table, key = row["tbl"], row["key"]
                    if table not in self._tables or (table, key) in unsent:  # a newer local change wins
                        continue
                    if row["data"] is None:
                        db.execute(f"DELETE FROM {table} WHERE {self._where(table)}", json.loads(key))
                    else:
                        values = json.loads(zlib.decompress(base64.b64decode(row["data"])))
                        columns = [column for column in self._tables[table][0] if column in values]
                        db.execute(f"INSERT OR REPLACE INTO {table}({','.join(columns)}) VALUES({','.join('?' * len(columns))})",
                                   [values[column] for column in columns])
                    db.execute("DELETE FROM state_outbox WHERE tbl=? AND key=?", (table, key))  # do not send it back
            self._cursor = rows[-1]["seq"]
        self._pulled_at = time.monotonic()

    def _push(self) -> None:
        while True:
            ids, batch, size = [], [], 0
            with closing(self._connect()) as db:
                for change in db.execute("SELECT id,tbl,key FROM state_outbox ORDER BY id LIMIT 500").fetchall():
                    table, key = change["tbl"], change["key"]
                    row = db.execute(f"SELECT * FROM {table} WHERE {self._where(table)}", json.loads(key)).fetchone()
                    data = None if row is None else base64.b64encode(
                        zlib.compress(json.dumps(dict(row), ensure_ascii=False).encode())).decode()
                    if data and len(data) > _MAX_ROW_CHARS:
                        log.error("a %s row is too large to keep", table)
                        ids.append(change["id"])
                        continue
                    length = len(data or "") + len(key.encode()) + 100
                    if batch and size + length > _BATCH_CHARS:
                        break
                    ids.append(change["id"])
                    batch.append([table, key, data])
                    size += length
            if not ids:
                return
            if batch:
                self._call(body=json.dumps(batch, ensure_ascii=False).encode())
            with closing(self._connect()) as db, db:
                # A row that changed again meanwhile has a new id, so it stays and is sent again.
                db.executemany("DELETE FROM state_outbox WHERE id=?", [(change_id,) for change_id in ids])

    def sync(self) -> bool:
        """Read back what is missing, then send what changed. False when the storage could not be reached."""
        try:
            if not self.ready:
                self._pull()
                self.ready = True
            self._push()
            if time.monotonic() - self._pulled_at > _PULL_S:
                self._pull()
            return True
        except Exception as exc:  # noqa: BLE001 - never stop saving; the detail could hold account data
            log.error("server state sync failed: %s %s", type(exc).__name__, getattr(exc, "code", ""))
            return False

    def _loop(self) -> None:
        while not self._stop.is_set():
            self.wake.wait(_PULL_S)
            self.wake.clear()
            if not self.sync():
                self.wake.set()
            self._stop.wait(_GAP_S)
        self.sync()  # last changes before the server stops

    def start(self) -> None:
        if not self.sync():
            self.wake.set()
        self._thread = threading.Thread(target=self._loop, name="melodify-state-sync", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        self.wake.set()
        if self._thread:
            self._thread.join(timeout=20)
