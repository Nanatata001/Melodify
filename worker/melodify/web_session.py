"""Revocable browser sessions and stable Google ownership for new users."""

import hashlib
import secrets
import sqlite3
import time
from pathlib import Path

COOKIE = "melodify_session"
REMEMBER_SECONDS = 30 * 24 * 60 * 60
BROWSER_SECONDS = 24 * 60 * 60


class WebSessions:
    def __init__(self, path: Path, policy: str):
        self.path = path
        self.policy = policy
        with sqlite3.connect(path) as db:
            db.execute("begin immediate")
            db.execute("create table if not exists google_members (subject text primary key, owner text unique not null)")
            db.execute("""create table if not exists web_sessions (
                digest text primary key, owner text not null, email text not null, expires real not null,
                name text, picture text)""")
            columns = {row[1] for row in db.execute("pragma table_info(web_sessions)")}
            if "name" not in columns:
                db.execute("alter table web_sessions add column name text")
            if "picture" not in columns:
                db.execute("alter table web_sessions add column picture text")

    def digest(self, token: str) -> str:
        return hashlib.sha256(f"{self.policy}\0{token}".encode()).hexdigest()

    def owner(self, subject: str, email: str, hosted_domain: str) -> str:
        with sqlite3.connect(self.path) as db:
            db.execute("begin immediate")
            row = db.execute("select owner from google_members where subject=?", (subject,)).fetchone()
            if row:
                return row[0]
            owner = "google:" + subject
            # Existing accounts were restricted to verified MSU Workspace addresses.
            if hosted_domain == "msu.ac.th" and email.endswith("@msu.ac.th"):
                if db.execute("select 1 from google_members where owner=?", (email,)).fetchone() is None:
                    owner = email
            db.execute("insert into google_members values (?, ?)", (subject, owner))
            return owner

    def create(self, owner: str, email: str, remember: bool, previous: str | None,
               *, name: str | None = None, picture: str | None = None, native: bool = False) -> str:
        token = ("mn_" if native else "") + secrets.token_urlsafe(32)
        now = time.time()
        with sqlite3.connect(self.path) as db:
            db.execute("delete from web_sessions where expires <= ?", (now,))
            if previous:
                db.execute("delete from web_sessions where digest=?", (self.digest(previous),))
            db.execute("insert into web_sessions (digest, owner, email, expires, name, picture) values (?, ?, ?, ?, ?, ?)",
                       (self.digest(token), owner, email, now + (REMEMBER_SECONDS if remember else BROWSER_SECONDS),
                        name, picture))
        return token

    def lookup(self, token: str) -> tuple[str, str, str | None, str | None] | None:
        with sqlite3.connect(self.path) as db:
            return db.execute("select owner, email, name, picture from web_sessions where digest=? and expires>?",
                              (self.digest(token), time.time())).fetchone()

    def revoke(self, token: str) -> None:
        with sqlite3.connect(self.path) as db:
            db.execute("delete from web_sessions where digest=?", (self.digest(token),))

    def revoke_owner(self, owner: str) -> None:
        with sqlite3.connect(self.path) as db:
            db.execute("delete from web_sessions where owner=?", (owner,))
