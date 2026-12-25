"""Unlisted, read-only project shares backed by the project SQLite database."""

from __future__ import annotations

import hashlib
import json
import secrets
import time
import uuid
from typing import Any

from .projects import ProjectError, ProjectStore


# Public snapshots are intentionally an allowlist. Unknown fields in persisted
# editor JSON (which may contain private/internal metadata) never cross the
# share boundary.
_CONTENT_KEYS = {
    "notes", "events", "bars", "measures", "tempo", "bpm", "meter",
    "time_signature", "tuning", "capo", "profile", "start_ms", "end_ms",
    "midi_pitch", "pitch", "confidence", "legato_marker",
    "legato_confidence", "legato_source", "string_hint",
    "tremolo", "tremolo_confidence", "tremolo_source", "tremolo_rate_hz",
    "tremolo_strokes", "legato_group_id", "legato_cluster",
    "duration_ms", "velocity", "string", "fret", "beat", "duration_beats",
    # Complete editor snapshots used to reopen a saved section. These names
    # are still allowlisted recursively; arbitrary metadata remains private.
    "result", "edited_events", "edit_ops", "instrument", "lai", "title",
    "free", "offset", "manual", "manualOptions", "meta",
    "event", "op", "type", "index", "from", "to", "value",
    "instrument_name", "key", "scale", "octave", "label", "enabled",
    "estimated_bpm", "detected_root_midi", "timings_ms", "before", "after", "t",
    "version", "beatsPerBar", "subdivision",
}
_SCALAR = (str, int, float, bool, type(None))
_V13_SCORE_FIELDS = {"bpm", "instrument", "tuning", "capo", "strings", "musicalKey"}
_V13_ITEM_FIELDS = {
    "id", "type", "midi", "dur", "stringIdx", "fret", "fingerLocked", "tag", "slide",
    "accent", "tuplet", "tremolo", "startMs", "endMs", "chord",
}


def _v13_score(snapshot: dict) -> dict:
    return {
        "title": snapshot["title"],
        **{key: value for key, value in snapshot.items()
           if key in _V13_SCORE_FIELDS and isinstance(value, _SCALAR)},
        "compositionItems": [
            {key: value for key, value in item.items()
             if key in _V13_ITEM_FIELDS and isinstance(value, _SCALAR)}
            for item in snapshot["compositionItems"]
            if item.get("type") in ("rest", "chord")
            or (item.get("type") == "note" and type(item.get("midi")) in (int, float)
                and 0 <= item["midi"] <= 127 and item["midi"] % 1 == 0)
        ],
    }


def _safe_value(value: Any) -> Any:
    """Copy only JSON-like musical values, dropping all unrecognized keys."""
    if isinstance(value, dict):
        return {key: _safe_value(item) for key, item in value.items()
                if isinstance(key, str) and key in _CONTENT_KEYS}
    if isinstance(value, list):
        return [_safe_value(item) for item in value if isinstance(item, (dict, list, *_SCALAR))]
    if isinstance(value, _SCALAR):
        return value
    return None


class ShareStore:
    """Create and revoke owner-managed share links, and resolve guest views.

    V13 tokens are recoverable for the owner's share list. Legacy links retain
    their digest-only storage.
    """

    DEFAULT_EXPIRY_SECONDS = 7 * 24 * 60 * 60
    MAX_EXPIRY_SECONDS = 90 * 24 * 60 * 60

    def __init__(self, projects: ProjectStore):
        self.projects = projects
        with projects._connect() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS project_shares (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    token_hash TEXT NOT NULL UNIQUE,
                    expires_at REAL NOT NULL,
                    revoked_at REAL,
                    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
                );
                CREATE INDEX IF NOT EXISTS project_shares_project_idx
                    ON project_shares(project_id);
            """)
            db.execute("BEGIN IMMEDIATE")
            if not any(row["name"] == "v13_token" for row in db.execute("PRAGMA table_info(project_shares)")):
                db.execute("ALTER TABLE project_shares ADD COLUMN v13_token TEXT")

    @classmethod
    def _expiry(cls, expires_in_seconds: int | float) -> int:
        if (isinstance(expires_in_seconds, bool)
                or not isinstance(expires_in_seconds, (int, float))
                or not float(expires_in_seconds).is_integer()
                or not 1 <= expires_in_seconds <= cls.MAX_EXPIRY_SECONDS):
            raise ProjectError(f"expires_in_seconds must be an integer from 1 to {cls.MAX_EXPIRY_SECONDS}")
        return int(expires_in_seconds)

    def create_share(self, owner: str, project_id: str,
                     expires_in_seconds: int | None = DEFAULT_EXPIRY_SECONDS) -> dict:
        owner = self.projects._owner(owner)
        expiry = -1 if expires_in_seconds is None else time.time() + self._expiry(expires_in_seconds)
        token = secrets.token_urlsafe(32)
        share_id = str(uuid.uuid4())
        with self.projects._connect() as db:
            inserted = db.execute("""INSERT INTO project_shares(id,project_id,token_hash,expires_at,v13_token)
                SELECT ?, p.id, ?, ?, CASE WHEN v.project_id IS NOT NULL THEN ? END FROM projects p
                LEFT JOIN v13_project_snapshots v ON v.project_id=p.id AND v.owner=p.owner
                WHERE p.id=? AND p.owner=?""", (share_id, hashlib.sha256(token.encode("ascii")).hexdigest(),
                                                 expiry, token, project_id, owner))
            if not inserted.rowcount:
                raise ProjectError("project not found")
        return {"id": share_id, "token": token, "expires_at": None if expiry == -1 else expiry}

    def revoke_share(self, owner: str, share_id: str) -> bool:
        owner = self.projects._owner(owner)
        with self.projects._connect() as db:
            cursor = db.execute("""UPDATE project_shares SET revoked_at=?, v13_token=NULL
                WHERE id=? AND revoked_at IS NULL AND project_id IN
                    (SELECT id FROM projects WHERE owner=?)""", (time.time(), share_id, owner))
            return cursor.rowcount > 0

    def list_shares(self, owner: str, project_id: str) -> list[dict]:
        """List active links by server project ID or the owner's V13 client ID."""
        owner = self.projects._owner(owner)
        with self.projects._connect() as db:
            project = db.execute("""SELECT id FROM projects WHERE owner=? AND (
                    id=? OR id=(SELECT project_id FROM v13_project_snapshots WHERE owner=? AND client_id=?))
                ORDER BY id=? DESC LIMIT 1""", (owner, project_id, owner, project_id, project_id)).fetchone()
            if project is None:
                raise ProjectError("project not found")
            rows = db.execute("""SELECT sh.id, sh.expires_at, sh.created_at, sh.v13_token
                FROM project_shares sh JOIN projects p ON p.id=sh.project_id
                WHERE sh.project_id=? AND p.owner=? AND sh.revoked_at IS NULL
                    AND (sh.expires_at=-1 OR sh.expires_at>?)
                ORDER BY sh.created_at, sh.id""", (project["id"], owner, time.time())).fetchall()
        return [{"id": row["id"], "created_at": row["created_at"],
                 "expires_at": None if row["expires_at"] == -1 else row["expires_at"],
                 **({"token": row["v13_token"]} if row["v13_token"] else {})} for row in rows]

    def resolve(self, token: str) -> dict | None:
        if not isinstance(token, str) or not token:
            return None
        digest = hashlib.sha256(token.encode("utf-8")).hexdigest()
        now = time.time()
        with self.projects._connect() as db:
            row = db.execute("""SELECT p.name, v.snapshot, s.id AS section_id, s.name AS section_name,
                    s.position, s.start_s, s.end_s, s.speed, s.loop_start_s,
                    s.loop_end_s, s.content_json
                FROM project_shares sh
                JOIN projects p ON p.id=sh.project_id
                LEFT JOIN v13_project_snapshots v ON v.project_id=p.id AND v.owner=p.owner
                LEFT JOIN project_sections s ON s.project_id=p.id
                WHERE sh.token_hash=? AND sh.revoked_at IS NULL AND (sh.expires_at=-1 OR sh.expires_at>?)
                ORDER BY s.position""", (digest, now)).fetchall()
        if not row:
            return None
        if row[0]["snapshot"] is not None:
            return {"version": "v13", "snapshot": _v13_score(json.loads(row[0]["snapshot"]))}
        sections = []
        for item in row:
            if item["section_id"] is None:
                continue
            sections.append({
                "name": item["section_name"], "position": item["position"],
                "start_s": item["start_s"], "end_s": item["end_s"],
                "duration_s": item["end_s"] - item["start_s"], "speed": item["speed"],
                "loop_start_s": item["loop_start_s"], "loop_end_s": item["loop_end_s"],
                "content": _safe_value(json.loads(item["content_json"])),
            })
        return {"name": row[0]["name"], "sections": sections}

    def resolve_copy_sources(self, token: str) -> dict | None:
        """Resolve sanitized share snapshot plus internal owner/job_id for copy.

        Never expose this return value directly to guests. Callers use it only
        to validate retained section audio for an authenticated copy recipient.
        """
        if not isinstance(token, str) or not token:
            return None
        digest = hashlib.sha256(token.encode("utf-8")).hexdigest()
        now = time.time()
        with self.projects._connect() as db:
            rows = db.execute("""SELECT p.name, p.owner, s.id AS section_id,
                    s.name AS section_name, s.position, s.start_s, s.end_s,
                    s.speed, s.loop_start_s, s.loop_end_s, s.content_json,
                    s.job_id
                FROM project_shares sh
                JOIN projects p ON p.id=sh.project_id
                LEFT JOIN project_sections s ON s.project_id=p.id
                WHERE sh.token_hash=? AND sh.revoked_at IS NULL AND (sh.expires_at=-1 OR sh.expires_at>?)
                    AND NOT EXISTS (SELECT 1 FROM v13_project_snapshots v WHERE v.project_id=p.id)
                ORDER BY s.position""", (digest, now)).fetchall()
        if not rows:
            return None
        sections = []
        for item in rows:
            if item["section_id"] is None:
                continue
            sections.append({
                "name": item["section_name"], "position": item["position"],
                "start_s": item["start_s"], "end_s": item["end_s"],
                "duration_s": item["end_s"] - item["start_s"], "speed": item["speed"],
                "loop_start_s": item["loop_start_s"], "loop_end_s": item["loop_end_s"],
                "content": _safe_value(json.loads(item["content_json"])),
                "job_id": item["job_id"],
            })
        return {"name": rows[0]["name"], "owner": rows[0]["owner"], "sections": sections}

    def resolve_audio_target(self, token: str, position: int) -> dict | None:
        """Resolve one share section to private audio metadata, never to guests.

        The bearer digest, revocation, expiry, project and section position are
        checked together on every request so a stale/revoked share cannot use
        a previously learned target.
        """
        if not isinstance(token, str) or not token or isinstance(position, bool) or not 0 <= position < 2**63:
            return None
        digest = hashlib.sha256(token.encode("utf-8")).hexdigest()
        with self.projects._connect() as db:
            row = db.execute("""SELECT p.owner, s.job_id, s.start_s, s.end_s
                FROM project_shares sh
                JOIN projects p ON p.id=sh.project_id
                JOIN project_sections s ON s.project_id=p.id
                WHERE sh.token_hash=? AND sh.revoked_at IS NULL AND (sh.expires_at=-1 OR sh.expires_at>?)
                  AND NOT EXISTS (SELECT 1 FROM v13_project_snapshots v WHERE v.project_id=p.id)
                  AND s.position=?""", (digest, time.time(), position)).fetchone()
        if row is None or row["job_id"] is None:
            return None
        return {"owner": row["owner"], "job_id": row["job_id"],
                "start_s": row["start_s"], "end_s": row["end_s"]}

    def delete_owner_shares(self, owner: str) -> int:
        """Delete every share link of the owner's projects (idempotent)."""
        owner = self.projects._owner(owner)
        with self.projects._connect() as db:
            return db.execute("""DELETE FROM project_shares WHERE project_id IN
                (SELECT id FROM projects WHERE owner=?)""", (owner,)).rowcount
