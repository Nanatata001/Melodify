"""Public score snapshots and community feedback backed by the project SQLite DB.

Only musical score data is stored here. Source audio, account email addresses,
and private project metadata never enter the public snapshot.
"""

from __future__ import annotations

import copy
import json
import math
import sqlite3
import threading
import time
import uuid
from functools import wraps
from pathlib import Path
from typing import Any


class CommunityError(ValueError):
    """Invalid public score or community action."""


_NOTE_KEYS = {
    "id", "midi", "beat", "dur", "tag", "tagUnsure", "unsure", "s",
    "startMs", "endMs", "vib", "guitarTechnique", "vibUnsure", "tagBy", "scaleOk",
}
_MAX_PUBLICATIONS = 100  # per account, unpublished ones included
_MAX_ACCOUNT_BYTES = 10_000_000  # all public scores of one account
_MAX_VERSIONS = 20  # older snapshots kept per publication
_MAX_PENDING_SUGGESTIONS = 100  # per account, over all projects
_PROPOSED_KEYS = {"midi", "s", "tag", "dur", "guitarTechnique"}
_INSTRUMENTS = {"phin": 3, "guitar": 6}
_RANKS = (
    (0, "มือใหม่"),
    (1, "นักแกะลาย"),
    (5, "ผู้ขัดเกลา"),
    (15, "เซียนโน้ต"),
    (40, "ตำนานลาย"),
)


def _finite(value: Any, label: str, low: float, high: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise CommunityError(f"{label} must be a finite number")
    number = float(value)
    if number < low or number > high:
        raise CommunityError(f"{label} must be from {low:g} to {high:g}")
    return number


def _integer(value: Any, label: str, low: int, high: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise CommunityError(f"{label} must be an integer from {low} to {high}")
    return value


def _text(value: Any, label: str, low: int, high: int) -> str:
    if not isinstance(value, str) or not low <= len(value.strip()) <= high:
        raise CommunityError(f"{label} must contain {low} to {high} characters")
    return value.strip()


def _note(value: Any, strings: int) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise CommunityError("each note must be an object")
    note_id = value.get("id")
    if isinstance(note_id, bool) or not isinstance(note_id, int) or note_id < 1:
        raise CommunityError("note id must be a positive integer")
    midi = _integer(value.get("midi"), "note midi", 0, 127)
    beat = _finite(value.get("beat"), "note beat", 0, 4000)
    dur = _finite(value.get("dur"), "note duration", 0.0625, 64)
    string = _integer(value.get("s"), "note string", 1, strings)
    tag = value.get("tag")
    if tag not in (None, "h", "p"):
        raise CommunityError("note tag must be h, p, or null")
    out = {key: value[key] for key in _NOTE_KEYS if key in value}
    out.update({"id": note_id, "midi": midi, "beat": beat, "dur": dur, "s": string, "tag": tag})
    for key in ("tagUnsure", "unsure", "vib", "vibUnsure", "scaleOk"):
        if key in out and not isinstance(out[key], bool):
            raise CommunityError(f"{key} must be boolean")
    if "startMs" in out:
        out["startMs"] = _finite(out["startMs"], "note startMs", 0, 86_400_000)
    if "endMs" in out:
        out["endMs"] = _finite(out["endMs"], "note endMs", 0, 86_400_000)
    if "tagBy" in out and out["tagBy"] not in ("ai", "user"):
        raise CommunityError("tagBy must be ai or user")
    if "guitarTechnique" in out and out["guitarTechnique"] not in (None, "slide", "bend"):
        raise CommunityError("unsupported guitar technique")
    return out


def normalize_snapshot(value: Any, instrument: str) -> dict[str, Any]:
    """Validate and allowlist a score snapshot before it can become public."""
    if instrument not in _INSTRUMENTS or not isinstance(value, dict):
        raise CommunityError("instrument or score snapshot is invalid")
    sections = value.get("sections")
    if not isinstance(sections, list) or not 1 <= len(sections) <= 80:
        raise CommunityError("a public project must contain 1 to 80 sections")
    normalized = []
    seen_sections: set[str] = set()
    for section in sections:
        if not isinstance(section, dict):
            raise CommunityError("each section must be an object")
        section_id = _text(section.get("id"), "section id", 1, 80)
        if section_id in seen_sections:
            raise CommunityError("section ids must be unique")
        seen_sections.add(section_id)
        name = _text(section.get("name"), "section name", 1, 120)
        bpm = _finite(section.get("bpm"), "bpm", 20, 300)
        bars = _integer(section.get("bars"), "bars", 1, 1000)
        notes_value = section.get("notes")
        if not isinstance(notes_value, list) or len(notes_value) > 5000:
            raise CommunityError("section notes must be a list of at most 5000 notes")
        notes = [_note(note, _INSTRUMENTS[instrument]) for note in notes_value]
        ids = [note["id"] for note in notes]
        if len(set(ids)) != len(ids):
            raise CommunityError("note ids must be unique within a section")
        if any(note["beat"] + note["dur"] > bars * 4 + 1e-6 for note in notes):
            raise CommunityError("notes must fit within the section bars")
        state = section.get("state")
        if state not in ("ok", "edit", "exp", "none"):
            raise CommunityError("section state is invalid")
        normalized.append({
            "id": section_id, "name": name, "bpm": bpm, "bars": bars,
            "state": state, "notes": notes,
        })
    snapshot = {"instrument": instrument, "sections": normalized}
    if not any(section["notes"] for section in normalized):
        raise CommunityError("a public project must contain at least one note")
    encoded = json.dumps(snapshot, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    if len(encoded.encode("utf-8")) > 2_000_000:
        raise CommunityError("public score is too large")
    return snapshot


def _listing(snapshot: dict[str, Any]) -> tuple[int, int]:
    """(section count, edited by its creator): stored beside the snapshot so listing never reads whole scores."""
    return len(snapshot["sections"]), int(any(section["state"] == "edit" for section in snapshot["sections"]))


def _invalidates_list(method):
    @wraps(method)
    def wrapped(self, *args, **kwargs):
        with self._cache_lock:
            try:
                return method(self, *args, **kwargs)
            finally:
                self._list_cache.clear()
    return wrapped


class CommunityStore:
    """Store public score snapshots, likes, suggestions, and accepted revisions."""

    def __init__(self, path: str | Path):
        self.path = str(path)
        self._cache_lock = threading.RLock()
        self._list_cache = {}
        if self.path != ":memory:":
            Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        with self._connect() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS community_publications (
                    id TEXT PRIMARY KEY,
                    owner TEXT NOT NULL,
                    client_project_id TEXT NOT NULL,
                    title TEXT NOT NULL,
                    instrument TEXT NOT NULL,
                    display_name TEXT NOT NULL,
                    snapshot_json TEXT NOT NULL,
                    published INTEGER NOT NULL DEFAULT 1,
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL,
                    UNIQUE(owner, client_project_id)
                );
                CREATE INDEX IF NOT EXISTS community_public_idx
                    ON community_publications(published, updated_at DESC);
                CREATE TABLE IF NOT EXISTS community_profiles (
                    owner TEXT PRIMARY KEY,
                    display_name TEXT NOT NULL,
                    updated_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS community_likes (
                    publication_id TEXT NOT NULL REFERENCES community_publications(id) ON DELETE CASCADE,
                    actor TEXT NOT NULL,
                    created_at REAL NOT NULL,
                    PRIMARY KEY(publication_id, actor)
                );
                CREATE TABLE IF NOT EXISTS community_suggestions (
                    id TEXT PRIMARY KEY,
                    publication_id TEXT NOT NULL REFERENCES community_publications(id) ON DELETE CASCADE,
                    author TEXT NOT NULL,
                    section_id TEXT NOT NULL,
                    note_id INTEGER NOT NULL,
                    original_json TEXT NOT NULL,
                    proposed_json TEXT NOT NULL,
                    reason TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'pending',
                    reviewer TEXT,
                    created_at REAL NOT NULL,
                    reviewed_at REAL
                );
                CREATE INDEX IF NOT EXISTS community_suggestion_project_idx
                    ON community_suggestions(publication_id, status, created_at DESC);
                CREATE INDEX IF NOT EXISTS community_suggestion_author_idx
                    ON community_suggestions(author, status);
                CREATE TABLE IF NOT EXISTS community_versions (
                    id TEXT PRIMARY KEY,
                    publication_id TEXT NOT NULL REFERENCES community_publications(id) ON DELETE CASCADE,
                    snapshot_json TEXT NOT NULL,
                    editor TEXT NOT NULL,
                    suggestion_id TEXT NOT NULL,
                    created_at REAL NOT NULL
                );
                CREATE INDEX IF NOT EXISTS community_version_idx
                    ON community_versions(publication_id, created_at DESC);
            """)
            db.execute("BEGIN IMMEDIATE")
            if not any(row["name"] == "section_count" for row in db.execute("PRAGMA table_info(community_publications)")):
                db.execute("ALTER TABLE community_publications ADD COLUMN section_count INTEGER")
                db.execute("ALTER TABLE community_publications ADD COLUMN edited INTEGER")
                for row in db.execute("SELECT id,snapshot_json FROM community_publications").fetchall():
                    db.execute("UPDATE community_publications SET section_count=?,edited=? WHERE id=?",
                               (*_listing(json.loads(row["snapshot_json"])), row["id"]))

    def _connect(self) -> sqlite3.Connection:
        db = sqlite3.connect(self.path, timeout=10, isolation_level="DEFERRED")
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        return db

    @staticmethod
    def _owner(owner: str) -> str:
        if not isinstance(owner, str) or not owner.strip():
            raise CommunityError("authentication required")
        return owner.strip().lower()

    @classmethod
    def _rank(cls, db: sqlite3.Connection, email: str) -> dict[str, Any]:
        accepted = db.execute(
            "SELECT COUNT(*) FROM community_suggestions WHERE author=? AND status='accepted'", (email,),
        ).fetchone()[0]
        level, name = _RANKS[0]
        next_rank = None
        for threshold, title in _RANKS:
            if accepted >= threshold:
                level, name = threshold, title
            elif next_rank is None:
                next_rank = {"accepted_edits": threshold, "name": title}
        return {"level": _RANKS.index((level, name)) + 1, "name": name,
                "accepted_edits": accepted, "next": next_rank}

    @staticmethod
    def _like_count(db: sqlite3.Connection, publication_id: str) -> int:
        return int(db.execute("SELECT COUNT(*) FROM community_likes WHERE publication_id=?", (publication_id,)).fetchone()[0])

    @staticmethod
    def _pending_count(db: sqlite3.Connection, publication_id: str) -> int:
        return int(db.execute("SELECT COUNT(*) FROM community_suggestions WHERE publication_id=? AND status='pending'", (publication_id,)).fetchone()[0])

    @staticmethod
    def _keep_version(db: sqlite3.Connection, publication_id: str, snapshot: str, editor: str, suggestion_id: str, now: float) -> None:
        db.execute("INSERT INTO community_versions(id,publication_id,snapshot_json,editor,suggestion_id,created_at) VALUES(?,?,?,?,?,?)",
                   (str(uuid.uuid4()), publication_id, snapshot, editor, suggestion_id, now))
        db.execute("""DELETE FROM community_versions WHERE publication_id=? AND id NOT IN (SELECT id FROM community_versions
                   WHERE publication_id=? ORDER BY created_at DESC, rowid DESC LIMIT ?)""", (publication_id, publication_id, _MAX_VERSIONS))

    @_invalidates_list
    def publish(self, owner: str, client_project_id: str, title: str, instrument: str,
                display_name: str, snapshot: Any) -> dict[str, Any]:
        owner = self._owner(owner)
        client_id = _text(client_project_id, "project id", 1, 120)
        title = _text(title, "project title", 1, 120)
        display = _text(display_name, "public display name", 2, 32)
        normalized = normalize_snapshot(snapshot, instrument)
        encoded = json.dumps(normalized, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        now = time.time()
        with self._connect() as db:
            others = db.execute("""SELECT COALESCE(SUM(LENGTH(CAST(snapshot_json AS BLOB))),0) FROM community_publications
                WHERE owner=? AND client_project_id<>?""", (owner, client_id)).fetchone()[0]
            if others + len(encoded.encode("utf-8")) > _MAX_ACCOUNT_BYTES:
                raise CommunityError("this account's public scores are too large together")
            db.execute("""INSERT INTO community_profiles(owner,display_name,updated_at) VALUES(?,?,?)
                ON CONFLICT(owner) DO UPDATE SET display_name=excluded.display_name,updated_at=excluded.updated_at""",
                       (owner, display, now))
            row = db.execute("SELECT id,created_at FROM community_publications WHERE owner=? AND client_project_id=?", (owner, client_id)).fetchone()
            if row:
                publication_id = row["id"]
                previous = db.execute("SELECT snapshot_json FROM community_publications WHERE id=?", (publication_id,)).fetchone()["snapshot_json"]
                if previous != encoded:
                    self._keep_version(db, publication_id, previous, owner, "owner-update", now)
                db.execute("""UPDATE community_publications SET title=?,instrument=?,display_name=?,snapshot_json=?,section_count=?,edited=?,published=1,updated_at=?
                    WHERE id=? AND owner=?""", (title, instrument, display, encoded, *_listing(normalized), now, publication_id, owner))
            else:
                if db.execute("SELECT COUNT(*) FROM community_publications WHERE owner=?", (owner,)).fetchone()[0] >= _MAX_PUBLICATIONS:
                    raise CommunityError(f"an account can publish at most {_MAX_PUBLICATIONS} projects")
                publication_id = str(uuid.uuid4())
                db.execute("""INSERT INTO community_publications
                    (id,owner,client_project_id,title,instrument,display_name,snapshot_json,section_count,edited,published,created_at,updated_at)
                    VALUES(?,?,?,?,?,?,?,?,?,1,?,?)""", (publication_id, owner, client_id, title, instrument, display, encoded, *_listing(normalized), now, now))
            return self._public(db, publication_id, owner)

    @_invalidates_list
    def set_profile(self, owner: str, display_name: str) -> dict[str, Any]:
        owner = self._owner(owner)
        display = _text(display_name, "public display name", 2, 32)
        with self._connect() as db:
            db.execute("""INSERT INTO community_profiles(owner,display_name,updated_at) VALUES(?,?,?)
                ON CONFLICT(owner) DO UPDATE SET display_name=excluded.display_name,updated_at=excluded.updated_at""",
                       (owner, display, time.time()))
            return {"display_name": display, "rank": self._rank(db, owner)}

    def get_profile(self, owner: str) -> dict[str, Any]:
        owner = self._owner(owner)
        with self._connect() as db:
            row = db.execute("SELECT display_name FROM community_profiles WHERE owner=?", (owner,)).fetchone()
            return {"display_name": row["display_name"] if row else None, "rank": self._rank(db, owner)}

    @_invalidates_list
    def unpublish(self, owner: str, publication_id: str) -> bool:
        owner = self._owner(owner)
        with self._connect() as db:
            cursor = db.execute("UPDATE community_publications SET published=0,updated_at=? WHERE id=? AND owner=? AND published=1",
                                (time.time(), publication_id, owner))
            return bool(cursor.rowcount)

    def list_public(self, actor: str | None = None, query: str = "", instrument: str | None = None,
                    sort: str = "recent", limit: int = 30, offset: int = 0) -> list[dict[str, Any]]:
        if actor is not None:
            return self._list_public(actor, query, instrument, sort, limit, offset)
        key = (query.strip()[:80], instrument, sort, limit, offset)
        with self._cache_lock:
            now = time.monotonic()
            entry = self._list_cache.get(key)
            if entry and now - entry[0] < 30:
                return copy.deepcopy(entry[1])
            result = self._list_public(None, query, instrument, sort, limit, offset)
            if len(self._list_cache) >= 128:
                self._list_cache.pop(next(iter(self._list_cache)))
            self._list_cache[key] = (now, copy.deepcopy(result))
            return result

    def _list_public(self, actor, query, instrument, sort, limit, offset):
        if instrument not in (None, "phin", "guitar") or sort not in ("recent", "liked"):
            raise CommunityError("invalid community filter")
        query = query.strip()[:80]
        clauses = ["published=1"]
        args: list[Any] = []
        if instrument:
            clauses.append("instrument=?")
            args.append(instrument)
        if query:
            clauses.append("(lower(title) LIKE ? OR lower(display_name) LIKE ?)")
            args.extend([f"%{query.lower()}%", f"%{query.lower()}%"])
        order = "like_count DESC, updated_at DESC" if sort == "liked" else "updated_at DESC"
        with self._connect() as db:
            rows = db.execute(f"""SELECT p.id,p.owner,p.title,p.instrument,p.display_name,p.section_count,p.edited,p.updated_at,
                    (SELECT COUNT(*) FROM community_likes l WHERE l.publication_id=p.id) AS like_count,
                    (SELECT COUNT(*) FROM community_suggestions s WHERE s.publication_id=p.id AND s.status='pending') AS pending_count,
                    EXISTS(SELECT 1 FROM community_likes l WHERE l.publication_id=p.id AND l.actor=?) AS liked
                FROM community_publications p WHERE {' AND '.join(clauses)}
                ORDER BY {order} LIMIT ? OFFSET ?""", [actor or "", *args, min(max(limit, 1), 50), max(offset, 0)]).fetchall()
            return [self._summary(db, row, bool(row["liked"])) for row in rows]

    def get_public(self, publication_id: str, actor: str | None = None) -> dict[str, Any] | None:
        with self._connect() as db:
            return self._public(db, publication_id, actor) if db.execute(
                "SELECT 1 FROM community_publications WHERE id=? AND published=1", (publication_id,),
            ).fetchone() else None

    def get_mine(self, owner: str, publication_id: str) -> dict[str, Any] | None:
        owner = self._owner(owner)
        with self._connect() as db:
            row = db.execute("SELECT * FROM community_publications WHERE id=? AND owner=?", (publication_id, owner)).fetchone()
            if not row:
                return None
            return self._public(db, publication_id, owner)

    def _summary(self, db: sqlite3.Connection, row: sqlite3.Row, liked: bool = False) -> dict[str, Any]:
        return {
            "id": row["id"], "title": row["title"], "instrument": row["instrument"],
            "author_name": row["display_name"], "author_rank": self._rank(db, row["owner"]),
            "likes": self._like_count(db, row["id"]), "liked": liked,
            "pending_suggestions": self._pending_count(db, row["id"]),
            "section_count": row["section_count"], "status": "creator_edited" if row["edited"] else "ai_transcribed",
            "updated_at": row["updated_at"],
        }

    def _public(self, db: sqlite3.Connection, publication_id: str, actor: str | None = None) -> dict[str, Any]:
        row = db.execute("SELECT * FROM community_publications WHERE id=? AND published=1", (publication_id,)).fetchone()
        if not row:
            raise CommunityError("public project not found")
        summary = self._summary(db, row, bool(actor and db.execute(
            "SELECT 1 FROM community_likes WHERE publication_id=? AND actor=?", (publication_id, actor),
        ).fetchone()))
        return {**summary, "snapshot": json.loads(row["snapshot_json"])}

    @_invalidates_list
    def set_like(self, owner: str, publication_id: str, liked: bool) -> dict[str, Any] | None:
        owner = self._owner(owner)
        with self._connect() as db:
            if not db.execute("SELECT 1 FROM community_publications WHERE id=? AND published=1", (publication_id,)).fetchone():
                return None
            if liked:
                db.execute("INSERT OR IGNORE INTO community_likes(publication_id,actor,created_at) VALUES(?,?,?)",
                           (publication_id, owner, time.time()))
            else:
                db.execute("DELETE FROM community_likes WHERE publication_id=? AND actor=?", (publication_id, owner))
            return {"liked": liked, "likes": self._like_count(db, publication_id)}

    @_invalidates_list
    def create_suggestion(self, author: str, publication_id: str, section_id: str,
                          note_id: int, proposed: Any, reason: str) -> dict[str, Any] | None:
        author = self._owner(author)
        section_id = _text(section_id, "section id", 1, 80)
        if isinstance(note_id, bool) or not isinstance(note_id, int) or note_id < 1:
            raise CommunityError("note id must be a positive integer")
        reason = _text(reason, "reason", 5, 400)
        if not isinstance(proposed, dict) or not proposed or set(proposed) - _PROPOSED_KEYS:
            raise CommunityError("proposal contains unsupported note fields")
        clean: dict[str, Any] = {}
        if "midi" in proposed:
            clean["midi"] = _integer(proposed["midi"], "midi", 0, 127)
        if "s" in proposed:
            clean["s"] = _integer(proposed["s"], "string", 1, 6)
        if "dur" in proposed:
            clean["dur"] = _finite(proposed["dur"], "duration", 0.0625, 64)
        if "tag" in proposed:
            if proposed["tag"] not in (None, "h", "p"):
                raise CommunityError("tag must be h, p, or null")
            clean["tag"] = proposed["tag"]
        if "guitarTechnique" in proposed:
            if proposed["guitarTechnique"] not in (None, "slide", "bend"):
                raise CommunityError("unsupported guitar technique")
            clean["guitarTechnique"] = proposed["guitarTechnique"]
        with self._connect() as db:
            row = db.execute("SELECT owner,snapshot_json FROM community_publications WHERE id=? AND published=1", (publication_id,)).fetchone()
            if not row:
                return None
            if row["owner"] == author:
                raise CommunityError("you cannot suggest edits to your own publication")
            snapshot = json.loads(row["snapshot_json"])
            section = next((item for item in snapshot["sections"] if item["id"] == section_id), None)
            note = next((item for item in section["notes"] if item["id"] == note_id), None) if section else None
            if not note:
                raise CommunityError("target note not found")
            current = {key: note.get(key) for key in ("midi", "s", "tag", "dur", "guitarTechnique") if key in note}
            if all(current.get(key) == value for key, value in clean.items()):
                raise CommunityError("proposal must change at least one note value")
            if "s" in clean and clean["s"] > _INSTRUMENTS[snapshot["instrument"]]:
                raise CommunityError("string is not available on this instrument")
            if db.execute("SELECT COUNT(*) FROM community_suggestions WHERE publication_id=? AND author=? AND status='pending'",
                          (publication_id, author)).fetchone()[0] >= 10:
                raise CommunityError("too many pending suggestions for this project")
            if db.execute("SELECT COUNT(*) FROM community_suggestions WHERE author=? AND status='pending'",
                          (author,)).fetchone()[0] >= _MAX_PENDING_SUGGESTIONS:
                raise CommunityError("too many pending suggestions")
            suggestion_id = str(uuid.uuid4())
            db.execute("""INSERT INTO community_suggestions
                (id,publication_id,author,section_id,note_id,original_json,proposed_json,reason,status,created_at)
                VALUES(?,?,?,?,?,?,?,?, 'pending',?)""",
                       (suggestion_id, publication_id, author, section_id, note_id,
                        json.dumps(current, separators=(",", ":")), json.dumps(clean, separators=(",", ":")), reason, time.time()))
            return self._suggestion(db, suggestion_id)

    def list_suggestions(self, owner: str, publication_id: str, status: str = "pending") -> list[dict[str, Any]] | None:
        owner = self._owner(owner)
        if status not in ("pending", "accepted", "rejected", "all"):
            raise CommunityError("invalid suggestion status")
        with self._connect() as db:
            if not db.execute("SELECT 1 FROM community_publications WHERE id=? AND owner=?", (publication_id, owner)).fetchone():
                return None
            if status == "all":
                ids = db.execute("SELECT id FROM community_suggestions WHERE publication_id=? ORDER BY created_at DESC LIMIT 100", (publication_id,)).fetchall()
            else:
                ids = db.execute("SELECT id FROM community_suggestions WHERE publication_id=? AND status=? ORDER BY created_at DESC LIMIT 100", (publication_id, status)).fetchall()
            return [self._suggestion(db, row["id"]) for row in ids]

    @_invalidates_list
    def review_suggestion(self, owner: str, publication_id: str, suggestion_id: str, accept: bool) -> dict[str, Any] | None:
        owner = self._owner(owner)
        now = time.time()
        with self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            pub = db.execute("SELECT * FROM community_publications WHERE id=? AND owner=? AND published=1", (publication_id, owner)).fetchone()
            sug = db.execute("SELECT * FROM community_suggestions WHERE id=? AND publication_id=?", (suggestion_id, publication_id)).fetchone()
            if not pub or not sug:
                return None
            if sug["status"] != "pending":
                raise CommunityError("suggestion has already been reviewed")
            if accept:
                snapshot = json.loads(pub["snapshot_json"])
                section = next((item for item in snapshot["sections"] if item["id"] == sug["section_id"]), None)
                note = next((item for item in section["notes"] if item["id"] == sug["note_id"]), None) if section else None
                if not note:
                    raise CommunityError("target note no longer exists")
                current = {key: note.get(key) for key in ("midi", "s", "tag", "dur", "guitarTechnique") if key in note}
                if current != json.loads(sug["original_json"]):
                    raise CommunityError("target note changed since this suggestion was submitted")
                self._keep_version(db, publication_id, pub["snapshot_json"], owner, suggestion_id, now)
                note.update(json.loads(sug["proposed_json"]))
                note["tagBy"] = "user"
                note["unsure"] = False
                note["tagUnsure"] = False
                section["state"] = "edit"
                encoded = json.dumps(snapshot, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
                db.execute("UPDATE community_publications SET snapshot_json=?,section_count=?,edited=?,updated_at=? WHERE id=?",
                           (encoded, *_listing(snapshot), now, publication_id))
            db.execute("UPDATE community_suggestions SET status=?,reviewer=?,reviewed_at=? WHERE id=?",
                       ("accepted" if accept else "rejected", owner, now, suggestion_id))
            return {"suggestion": self._suggestion(db, suggestion_id), "publication": self._public(db, publication_id, owner)}

    def _suggestion(self, db: sqlite3.Connection, suggestion_id: str) -> dict[str, Any]:
        row = db.execute("SELECT * FROM community_suggestions WHERE id=?", (suggestion_id,)).fetchone()
        return {
            "id": row["id"], "section_id": row["section_id"], "note_id": row["note_id"],
            "original": json.loads(row["original_json"]), "proposed": json.loads(row["proposed_json"]),
            "reason": row["reason"], "status": row["status"], "created_at": row["created_at"],
            "author_name": (db.execute("SELECT display_name FROM community_profiles WHERE owner=?", (row["author"],)).fetchone() or {"display_name": "ผู้ใช้ชุมชน"})["display_name"],
            "author_rank": self._rank(db, row["author"]),
        }

    @_invalidates_list
    def delete_owner(self, owner: str) -> dict[str, int]:
        """Erase an owner's publications, profile, likes and suggestions (idempotent).

        Reviewer/editor attribution on other people's content is anonymised.
        """
        owner = self._owner(owner)
        with self._connect() as db:
            publications = db.execute("DELETE FROM community_publications WHERE owner=?", (owner,)).rowcount
            db.execute("DELETE FROM community_likes WHERE actor=?", (owner,))
            suggestions = db.execute("DELETE FROM community_suggestions WHERE author=?", (owner,)).rowcount
            db.execute("UPDATE community_suggestions SET reviewer='deleted' WHERE reviewer=?", (owner,))
            db.execute("UPDATE community_versions SET editor='deleted' WHERE editor=?", (owner,))
            profiles = db.execute("DELETE FROM community_profiles WHERE owner=?", (owner,)).rowcount
            return {"publications": publications, "suggestions": suggestions, "profiles": profiles}
