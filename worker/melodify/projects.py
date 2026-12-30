"""Owner-scoped SQLite persistence for projects and named section snapshots.

Sections contain a self-contained JSON snapshot and optional job metadata. The
store deliberately has no audio-file lifecycle hooks: deleting a section or
project never deletes a job, upload, or cached audio.
"""

from __future__ import annotations

import json
import math
import sqlite3
import uuid
from pathlib import Path
from typing import Any

# Sections may be any length the user picks, up to the same ceiling as one transcription.
MAX_SECTION_S = 600.0
MAX_PROJECTS = 300  # per account
MAX_ACCOUNT_BYTES = 30_000_000  # all project content of one account


class ProjectError(ValueError):
    """Invalid project or section data, or a resource not owned by the caller."""


class ProjectConflict(Exception):
    def __init__(self, current: dict | None, unchanged: bool):
        self.current = current
        self.unchanged = unchanged


class ProjectStore:
    def __init__(self, path: str | Path):
        self.path = str(path)
        if self.path != ":memory:":
            Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        with self._connect() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS projects (
                    id TEXT PRIMARY KEY,
                    owner TEXT NOT NULL,
                    name TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
                    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
                );
                CREATE INDEX IF NOT EXISTS projects_owner_idx ON projects(owner, updated_at DESC);
                CREATE TABLE IF NOT EXISTS project_sections (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    position INTEGER NOT NULL,
                    name TEXT NOT NULL,
                    start_s REAL NOT NULL,
                    end_s REAL NOT NULL,
                    speed REAL NOT NULL,
                    loop_start_s REAL,
                    loop_end_s REAL,
                    content_json TEXT NOT NULL,
                    job_id TEXT,
                    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
                    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
                    UNIQUE(project_id, position)
                );
                CREATE INDEX IF NOT EXISTS sections_project_idx ON project_sections(project_id, position);
                CREATE TABLE IF NOT EXISTS v13_project_snapshots (
                    owner TEXT NOT NULL,
                    client_id TEXT NOT NULL,
                    project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
                    updated_at INTEGER NOT NULL,
                    snapshot TEXT NOT NULL,
                    revision TEXT NOT NULL DEFAULT 'initial',
                    PRIMARY KEY(owner, client_id)
                );
            """)
            db.execute("BEGIN IMMEDIATE")
            if not any(row["name"] == "revision" for row in db.execute("PRAGMA table_info(v13_project_snapshots)")):
                db.execute("ALTER TABLE v13_project_snapshots ADD COLUMN revision TEXT NOT NULL DEFAULT 'initial'")

    def _connect(self) -> sqlite3.Connection:
        db = sqlite3.connect(self.path, timeout=10, isolation_level="DEFERRED")
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        return db

    @staticmethod
    def _owner(owner: str) -> str:
        if not isinstance(owner, str) or not owner.strip():
            raise ProjectError("owner is required")
        return owner

    @staticmethod
    def _name(name: str) -> str:
        if not isinstance(name, str) or not name.strip() or len(name.strip()) > 120:
            raise ProjectError("name must contain 1 to 120 characters")
        return name.strip()

    @staticmethod
    def _number(value: Any, field: str) -> float:
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
            raise ProjectError(f"{field} must be a finite number")
        return float(value)

    @classmethod
    def _section_values(cls, *, name: str, start_s: float, end_s: float,
                        speed: float, loop_start_s: float | None,
                        loop_end_s: float | None, content: Any, job_id: str | None) -> tuple:
        name = cls._name(name)
        start = cls._number(start_s, "start_s")
        end = cls._number(end_s, "end_s")
        rate = cls._number(speed, "speed")
        duration = end - start
        if start < 0 or end <= start or duration > MAX_SECTION_S:
            raise ProjectError(f"section must have positive times and duration no greater than {MAX_SECTION_S:g} seconds")
        if not 0.5 <= rate <= 1.25:
            raise ProjectError("speed must be between 0.5 and 1.25")
        if (loop_start_s is None) != (loop_end_s is None):
            raise ProjectError("loop_start_s and loop_end_s must be provided together")
        loop_start = loop_end = None
        if loop_start_s is not None:
            loop_start = cls._number(loop_start_s, "loop_start_s")
            loop_end = cls._number(loop_end_s, "loop_end_s")
            if loop_start < 0 or loop_end <= loop_start or loop_end > duration:
                raise ProjectError("loop bounds must be within the section duration")
        if not isinstance(content, dict):
            raise ProjectError("content must be a JSON object snapshot")
        try:
            content_json = json.dumps(content, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        except (TypeError, ValueError) as exc:
            raise ProjectError("content must be JSON serializable") from exc
        if job_id is not None and (not isinstance(job_id, str) or not job_id.strip()):
            raise ProjectError("job_id must be a non-empty string or null")
        return name, start, end, rate, loop_start, loop_end, content_json, job_id

    @staticmethod
    def _project(row: sqlite3.Row, include_sections: bool = False) -> dict:
        out = {key: row[key] for key in ("id", "name", "created_at", "updated_at")}
        if include_sections:
            out["sections"] = []
        return out

    @staticmethod
    def _section(row: sqlite3.Row) -> dict:
        return {
            "id": row["id"], "name": row["name"], "position": row["position"],
            "start_s": row["start_s"], "end_s": row["end_s"], "duration_s": row["end_s"] - row["start_s"],
            "speed": row["speed"], "loop_start_s": row["loop_start_s"], "loop_end_s": row["loop_end_s"],
            "content": json.loads(row["content_json"]), "job_id": row["job_id"],
            "created_at": row["created_at"], "updated_at": row["updated_at"],
        }

    @staticmethod
    def _check_quota(db: sqlite3.Connection, owner: str) -> None:
        if db.execute("SELECT COUNT(*) FROM projects WHERE owner=?", (owner,)).fetchone()[0] >= MAX_PROJECTS:
            raise ProjectError(f"an account can hold at most {MAX_PROJECTS} projects")

    @staticmethod
    def _check_size(db: sqlite3.Connection, owner: str, replaced_id: str | None, content: str) -> None:
        used = db.execute("""SELECT
            (SELECT COALESCE(SUM(LENGTH(CAST(snapshot AS BLOB))),0) FROM v13_project_snapshots WHERE owner=? AND client_id IS NOT ?) +
            (SELECT COALESCE(SUM(LENGTH(CAST(s.content_json AS BLOB))),0) FROM project_sections s
                JOIN projects p ON p.id=s.project_id WHERE p.owner=? AND s.id IS NOT ?)""",
                          (owner, replaced_id, owner, replaced_id)).fetchone()[0]
        if used + len(content.encode("utf-8")) > MAX_ACCOUNT_BYTES:
            raise ProjectError("this account's projects are too large together")

    def create_project(self, owner: str, name: str) -> dict:
        owner, name, project_id = self._owner(owner), self._name(name), str(uuid.uuid4())
        with self._connect() as db:
            self._check_quota(db, owner)
            db.execute("INSERT INTO projects(id,owner,name) VALUES(?,?,?)", (project_id, owner, name))
            row = db.execute("SELECT * FROM projects WHERE id=?", (project_id,)).fetchone()
            return self._project(row, True)

    def list_v13_projects(self, owner: str) -> list[dict]:
        with self._connect() as db:
            rows = db.execute(
                "SELECT project_id, snapshot, revision FROM v13_project_snapshots WHERE owner=?",
                (self._owner(owner),),
            ).fetchall()
        return [self._v13_snapshot(row) for row in rows]

    @staticmethod
    def _v13_snapshot(row: sqlite3.Row) -> dict:
        return {"id": row["project_id"], "snapshot": json.loads(row["snapshot"]), "revision": row["revision"]}

    def put_v13_project(self, owner: str, client_id: str, snapshot: dict, base_revision: str | None = None) -> dict:
        owner = self._owner(owner)
        try:
            encoded = json.dumps(snapshot, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        except (ValueError, RecursionError) as exc:
            raise ProjectError("Invalid project snapshot") from exc
        if len(encoded.encode("utf-8")) > 2_000_000:
            raise ProjectError("Project snapshot exceeds 2 MB")
        updated_at = snapshot["updatedAt"]
        with self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(
                "SELECT project_id, snapshot, revision FROM v13_project_snapshots WHERE owner=? AND client_id=?",
                (owner, client_id),
            ).fetchone()
            current = self._v13_snapshot(row) if row else None
            unchanged = row is not None and row["snapshot"] == encoded
            if base_revision != (current["revision"] if current else None):
                raise ProjectConflict(current, unchanged)
            if unchanged:
                return current
            previous_id = row["project_id"] if row else None
            project_id = None
            revision = uuid.uuid4().hex
            if not snapshot.get("deleted"):
                self._check_size(db, owner, client_id, encoded)
                name = snapshot["title"].strip()[:120] or "Melodify"
                if not previous_id:
                    self._check_quota(db, owner)
                project_id = previous_id or str(uuid.uuid4())
                db.execute("""
                    INSERT INTO projects(id,owner,name) VALUES(?,?,?)
                    ON CONFLICT(id) DO UPDATE SET name=excluded.name, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
                    """, (project_id, owner, name))
            db.execute("""
                INSERT INTO v13_project_snapshots(owner, client_id, project_id, updated_at, snapshot, revision)
                VALUES(?,?,?,?,?,?)
                ON CONFLICT(owner, client_id) DO UPDATE SET project_id=excluded.project_id,
                    updated_at=excluded.updated_at, snapshot=excluded.snapshot, revision=excluded.revision
                """, (owner, client_id, project_id, updated_at, encoded, revision))
            if project_id is None and previous_id is not None:
                db.execute("DELETE FROM projects WHERE id=?", (previous_id,))
        return {"id": project_id, "snapshot": snapshot, "revision": revision}

    def delete_v13_tombstones(self, owner: str) -> None:
        with self._connect() as db:
            db.execute("DELETE FROM v13_project_snapshots WHERE owner=? AND project_id IS NULL", (self._owner(owner),))

    def list_projects(self, owner: str) -> list[dict]:
        owner = self._owner(owner)
        with self._connect() as db:
            projects = db.execute("SELECT * FROM projects WHERE owner=? ORDER BY updated_at DESC,id", (owner,)).fetchall()
            result = []
            for row in projects:
                project = self._project(row, True)
                project["sections"] = [self._section(s) for s in db.execute(
                    "SELECT * FROM project_sections WHERE project_id=? ORDER BY position", (row["id"],)
                ).fetchall()]
                result.append(project)
            return result

    def get_project(self, owner: str, project_id: str) -> dict | None:
        owner = self._owner(owner)
        with self._connect() as db:
            row = db.execute("SELECT * FROM projects WHERE id=? AND owner=?", (project_id, owner)).fetchone()
            if row is None:
                return None
            project = self._project(row, True)
            project["sections"] = [self._section(s) for s in db.execute(
                "SELECT * FROM project_sections WHERE project_id=? ORDER BY position", (project_id,)
            ).fetchall()]
            return project

    def update_project(self, owner: str, project_id: str, *, name: str) -> dict | None:
        owner, name = self._owner(owner), self._name(name)
        with self._connect() as db:
            cursor = db.execute("UPDATE projects SET name=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND owner=?",
                                (name, project_id, owner))
            if not cursor.rowcount:
                return None
            row = db.execute("SELECT * FROM projects WHERE id=?", (project_id,)).fetchone()
            project = self._project(row, True)
            project["sections"] = [self._section(s) for s in db.execute(
                "SELECT * FROM project_sections WHERE project_id=? ORDER BY position", (project_id,)
            ).fetchall()]
            return project

    def delete_project(self, owner: str, project_id: str) -> bool:
        owner = self._owner(owner)
        with self._connect() as db:
            return db.execute("DELETE FROM projects WHERE id=? AND owner=?", (project_id, owner)).rowcount > 0

    def add_section(self, owner: str, project_id: str, *, name: str, start_s: float, end_s: float,
                    content: dict, speed: float = 1.0, loop_start_s: float | None = None,
                    loop_end_s: float | None = None, job_id: str | None = None) -> dict:
        owner = self._owner(owner)
        values = self._section_values(name=name, start_s=start_s, end_s=end_s, speed=speed,
                                      loop_start_s=loop_start_s, loop_end_s=loop_end_s,
                                      content=content, job_id=job_id)
        section_id = str(uuid.uuid4())
        with self._connect() as db:
            if not db.execute("SELECT 1 FROM projects WHERE id=? AND owner=?", (project_id, owner)).fetchone():
                raise ProjectError("project not found")
            self._check_size(db, owner, None, values[6])
            position = db.execute("SELECT COALESCE(MAX(position)+1,0) FROM project_sections WHERE project_id=?", (project_id,)).fetchone()[0]
            db.execute("""INSERT INTO project_sections(id,project_id,position,name,start_s,end_s,speed,loop_start_s,loop_end_s,content_json,job_id)
                          VALUES(?,?,?,?,?,?,?,?,?,?,?)""", (section_id, project_id, position, *values))
            db.execute("UPDATE projects SET updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?", (project_id,))
            return self._section(db.execute("SELECT * FROM project_sections WHERE id=?", (section_id,)).fetchone())

    def update_section(self, owner: str, project_id: str, section_id: str, *, name: str, start_s: float,
                       end_s: float, content: dict, speed: float = 1.0,
                       loop_start_s: float | None = None, loop_end_s: float | None = None,
                       job_id: str | None = None) -> dict | None:
        owner = self._owner(owner)
        values = self._section_values(name=name, start_s=start_s, end_s=end_s, speed=speed,
                                      loop_start_s=loop_start_s, loop_end_s=loop_end_s,
                                      content=content, job_id=job_id)
        with self._connect() as db:
            if not db.execute("SELECT 1 FROM projects WHERE id=? AND owner=?", (project_id, owner)).fetchone():
                return None
            self._check_size(db, owner, section_id, values[6])
            cursor = db.execute("""UPDATE project_sections SET name=?,start_s=?,end_s=?,speed=?,loop_start_s=?,loop_end_s=?,content_json=?,job_id=?,
                                updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND project_id=?""",
                                (*values, section_id, project_id))
            if not cursor.rowcount:
                return None
            db.execute("UPDATE projects SET updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?", (project_id,))
            return self._section(db.execute("SELECT * FROM project_sections WHERE id=?", (section_id,)).fetchone())

    def delete_section(self, owner: str, project_id: str, section_id: str) -> bool:
        owner = self._owner(owner)
        with self._connect() as db:
            if not db.execute("SELECT 1 FROM projects WHERE id=? AND owner=?", (project_id, owner)).fetchone():
                return False
            row = db.execute("SELECT position FROM project_sections WHERE id=? AND project_id=?", (section_id, project_id)).fetchone()
            if row is None:
                return False
            db.execute("DELETE FROM project_sections WHERE id=?", (section_id,))
            remaining = db.execute("SELECT COUNT(*) FROM project_sections WHERE project_id=?", (project_id,)).fetchone()[0]
            db.execute("UPDATE project_sections SET position=position+? WHERE project_id=?", (remaining + 1, project_id))
            for position, section in enumerate(db.execute("SELECT id FROM project_sections WHERE project_id=? ORDER BY position", (project_id,))):
                db.execute("UPDATE project_sections SET position=? WHERE id=?", (position, section["id"]))
            db.execute("UPDATE projects SET updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?", (project_id,))
            return True

    def reorder_sections(self, owner: str, project_id: str, section_ids: list[str]) -> list[dict] | None:
        owner = self._owner(owner)
        if not isinstance(section_ids, list) or len(set(section_ids)) != len(section_ids):
            raise ProjectError("section_ids must be a list of distinct section IDs")
        with self._connect() as db:
            if not db.execute("SELECT 1 FROM projects WHERE id=? AND owner=?", (project_id, owner)).fetchone():
                return None
            current = [r["id"] for r in db.execute("SELECT id FROM project_sections WHERE project_id=? ORDER BY position", (project_id,))]
            if set(section_ids) != set(current) or len(section_ids) != len(current):
                raise ProjectError("section_ids must include every section in this project exactly once")
            # A temporary offset avoids collisions with UNIQUE(project_id, position).
            db.execute("UPDATE project_sections SET position=position+? WHERE project_id=?", (len(current) + 1, project_id))
            for position, section_id in enumerate(section_ids):
                db.execute("UPDATE project_sections SET position=? WHERE id=? AND project_id=?", (position, section_id, project_id))
            db.execute("UPDATE projects SET updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?", (project_id,))
            return [self._section(r) for r in db.execute("SELECT * FROM project_sections WHERE project_id=? ORDER BY position", (project_id,))]
