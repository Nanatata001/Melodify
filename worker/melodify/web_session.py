"""Revocable browser sessions and stable Google ownership for new users."""

import base64
import hashlib
import hmac
import json
import secrets
import sqlite3
import time
from pathlib import Path

COOKIE = "melodify_session"
REMEMBER_SECONDS = 30 * 24 * 60 * 60
BROWSER_SECONDS = 24 * 60 * 60


def _b64e(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64d(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


class WebSessions:
    def __init__(self, path: Path, policy: str, *, secret: str = ""):
        self.path = path
        self.policy = policy
        self._secret = secret.strip().encode("utf-8") if secret.strip() else b""
        with sqlite3.connect(path) as db:
            db.execute("begin immediate")
            db.execute("create table if not exists google_members (subject text primary key, owner text unique not null)")
            db.execute("""create table if not exists web_sessions (
                digest text primary key, owner text not null, email text not null, expires real not null,
                name text, picture text)""")
            db.execute("create table if not exists revoked_sessions (digest text primary key, expires real not null)")
            db.execute("create table if not exists revoked_owners (owner text primary key, revoked_at real not null)")
            columns = {row[1] for row in db.execute("pragma table_info(web_sessions)")}
            if "name" not in columns:
                db.execute("alter table web_sessions add column name text")
            if "picture" not in columns:
                db.execute("alter table web_sessions add column picture text")

    def digest(self, token: str) -> str:
        return hashlib.sha256(f"{self.policy}\0{token}".encode()).hexdigest()

    def _sign_token(self, owner: str, email: str, expires: float, *, name: str | None, picture: str | None, native: bool) -> str:
        payload = {
            "o": owner,
            "e": email,
            "x": round(expires, 3),
            "i": round(time.time(), 3),
            "n": name,
            "p": picture,
            "j": secrets.token_urlsafe(8),
        }
        body = _b64e(json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8"))
        prefix = "mn_ms1." if native else "ms1."
        sig = _b64e(hmac.new(self._secret, f"{self.policy}\0{prefix}{body}".encode("utf-8"), hashlib.sha256).digest())
        return f"{prefix}{body}.{sig}"

    def _verify_signed(self, token: str, now: float) -> tuple[str, str, str | None, str | None, float] | None:
        if not self._secret:
            return None
        if token.startswith("mn_ms1."):
            prefix, rest = "mn_ms1.", token[7:]
        elif token.startswith("ms1."):
            prefix, rest = "ms1.", token[4:]
        else:
            return None
        body, sep, sig = rest.partition(".")
        if not sep or "." in sig or not body or not sig:
            return None
        expected = _b64e(hmac.new(self._secret, f"{self.policy}\0{prefix}{body}".encode("utf-8"), hashlib.sha256).digest())
        if not hmac.compare_digest(sig, expected):
            return None
        try:
            data = json.loads(_b64d(body).decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            return None
        if not isinstance(data, dict):
            return None
        owner, email, expires = data.get("o"), data.get("e"), data.get("x")
        issued_at = data.get("i", 0.0)
        if not isinstance(owner, str) or not isinstance(email, str) or not isinstance(expires, (int, float)):
            return None
        if expires <= now:
            return None
        name = data.get("n") if isinstance(data.get("n"), str) else None
        picture = data.get("p") if isinstance(data.get("p"), str) else None
        return (owner, email, name, picture, float(issued_at) if isinstance(issued_at, (int, float)) else 0.0)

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
        now = time.time()
        expires = now + (REMEMBER_SECONDS if remember else BROWSER_SECONDS)
        if self._secret:
            token = self._sign_token(owner, email, expires, name=name, picture=picture, native=native)
        else:
            token = ("mn_" if native else "") + secrets.token_urlsafe(32)
        with sqlite3.connect(self.path) as db:
            db.execute("delete from web_sessions where expires <= ?", (now,))
            db.execute("delete from revoked_sessions where expires <= ?", (now,))
            db.execute("delete from revoked_owners where revoked_at <= ?", (now - REMEMBER_SECONDS,))
            if previous:
                prev_digest = self.digest(previous)
                db.execute("delete from web_sessions where digest=?", (prev_digest,))
                db.execute("insert or replace into revoked_sessions values (?, ?)", (prev_digest, now + REMEMBER_SECONDS))
            db.execute("insert into web_sessions (digest, owner, email, expires, name, picture) values (?, ?, ?, ?, ?, ?)",
                       (self.digest(token), owner, email, expires, name, picture))
        return token

    def lookup(self, token: str) -> tuple[str, str, str | None, str | None] | None:
        now = time.time()
        token_digest = self.digest(token)
        with sqlite3.connect(self.path) as db:
            if db.execute("select 1 from revoked_sessions where digest=? and expires>?", (token_digest, now)).fetchone():
                return None
            row = db.execute("select owner, email, name, picture from web_sessions where digest=? and expires>?",
                             (token_digest, now)).fetchone()
            if row:
                return row
            verified = self._verify_signed(token, now)
            if not verified:
                return None
            owner, email, name, picture, issued_at = verified
            revoked = db.execute("select revoked_at from revoked_owners where owner=?", (owner,)).fetchone()
            if revoked and issued_at <= revoked[0]:
                return None
            return (owner, email, name, picture)

    def revoke(self, token: str) -> None:
        now = time.time()
        token_digest = self.digest(token)
        with sqlite3.connect(self.path) as db:
            db.execute("delete from web_sessions where digest=?", (token_digest,))
            db.execute("insert or replace into revoked_sessions values (?, ?)", (token_digest, now + REMEMBER_SECONDS))

    def revoke_owner(self, owner: str) -> None:
        now = time.time()
        with sqlite3.connect(self.path) as db:
            db.execute("delete from web_sessions where owner=?", (owner,))
            db.execute("insert or replace into revoked_owners values (?, ?)", (owner, now))

    def delete_owner_storage(self, owner: str) -> None:
        """No cloud storage exists for SQLite-backed owners; durable backends override this."""
        return None

    def delete_identity(self, owner: str) -> None:
        """Forget the subject->owner mapping so the person can later sign up fresh."""
        with sqlite3.connect(self.path) as db:
            db.execute("delete from google_members where owner=?", (owner,))
            db.execute("delete from web_sessions where owner=?", (owner,))
