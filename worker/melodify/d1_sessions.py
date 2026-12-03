"""Experimental fail-closed D1-backed session registry; not wired to the app.

Use only a narrowly scoped D1 API token in a server-side secret. Calls never
include credentials in error messages. Both sessions and subject-to-owner
mappings are checked against D1; no SQLite fallback is permitted.
"""
from __future__ import annotations

import json
import re
import time
import urllib.error
import urllib.request

from .web_session import BROWSER_SECONDS, REMEMBER_SECONDS, WebSessions

_ACCOUNT = re.compile(r"^[0-9a-f]{32}$")
_DATABASE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
_SUBJECT = re.compile(r"^[A-Za-z0-9_-]{1,128}$")


class SessionRegistryUnavailable(RuntimeError):
    """A registry check failed; callers must reject, not fall back to SQLite."""


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise urllib.error.HTTPError(req.full_url, code, "redirect refused", headers, fp)


class D1RestClient:
    def __init__(self, account: str, database: str, token: str, *, timeout: float = 5):
        if not _ACCOUNT.fullmatch(account) or not _DATABASE.fullmatch(database) or not token.strip():
            raise ValueError("invalid D1 session registry configuration")
        self._url = f"https://api.cloudflare.com/client/v4/accounts/{account}/d1/database/{database}/query"
        self._token = token
        self._timeout = timeout

    def batch(self, statements: list[tuple[str, tuple]]) -> list[list[dict]]:
        if not statements:
            raise ValueError("empty batch")
        body = json.dumps({"batch": [{"sql": sql, "params": list(params)} for sql, params in statements]}).encode()
        req = urllib.request.Request(self._url, data=body, method="POST", headers={
            "Authorization": "Bearer " + self._token, "Content-Type": "application/json", "Accept": "application/json",
        })
        try:
            # Limit response size; only small, fixed session-registry result sets are expected.
            with urllib.request.build_opener(_NoRedirect()).open(req, timeout=self._timeout) as response:
                raw = response.read(262145)
            if len(raw) > 262144:
                raise ValueError("D1 response too large")
            data = json.loads(raw)
            result = data.get("result")
            if data.get("success") is not True or not isinstance(result, list) or len(result) != len(statements):
                raise ValueError("bad D1 response")
            rows = []
            for item in result:
                if item.get("success") is not True or not isinstance(item.get("results", []), list):
                    raise ValueError("bad D1 statement")
                rows.append(item.get("results", []))
            return rows
        except (OSError, ValueError, TypeError, AttributeError, json.JSONDecodeError, urllib.error.URLError):
            raise SessionRegistryUnavailable("session registry unavailable") from None


class D1Sessions(WebSessions):
    """WebSessions-compatible interface with a required durable active ledger.

    The caller explicitly constructs this only when configured, and startup
    should verify access. Existing signed tokens are rejected until re-login.
    """
    def __init__(self, policy: str, *, secret: str, client):
        if len(secret.strip().encode("utf-8")) < 32 or not policy or client is None:
            raise ValueError("durable sessions require a strong stable secret and D1 client")
        self.policy = policy
        self._secret = secret.strip().encode("utf-8")
        self._client = client

    def owner(self, subject: str, email: str, hosted_domain: str) -> str:
        if not isinstance(subject, str) or not _SUBJECT.fullmatch(subject):
            raise ValueError("invalid provider subject")
        # Legacy owner mappings must be imported before enabling this backend.
        proposed = "google:" + subject
        results = self._client.batch([
            ("INSERT INTO auth_members(subject,owner) VALUES(?,?) ON CONFLICT(subject) DO NOTHING", (subject, proposed)),
            ("SELECT owner,disabled FROM auth_members WHERE subject=?", (subject,)),
        ])
        rows = results[1]
        if len(rows) != 1 or rows[0].get("disabled") != 0 or not isinstance(rows[0].get("owner"), str):
            raise ValueError("account unavailable")
        return rows[0]["owner"]

    def create(self, owner: str, email: str, remember: bool, previous: str | None,
               *, name: str | None = None, picture: str | None = None, native: bool = False) -> str:
        now = time.time()
        expires = now + (REMEMBER_SECONDS if remember else BROWSER_SECONDS)
        token = self._sign_token(owner, email, expires, name=name, picture=picture, native=native)
        statements = []
        if previous:
            statements.append(("DELETE FROM auth_active_sessions WHERE digest=?", (self.digest(previous),)))
        statements.append(("INSERT INTO auth_active_sessions(digest,owner,expires) "
                           "SELECT ?,owner,? FROM auth_members WHERE owner=? AND disabled=0 RETURNING digest",
                           (self.digest(token), expires, owner)))
        rows = self._client.batch(statements)[-1]
        if len(rows) != 1 or rows[0].get("digest") != self.digest(token):
            raise SessionRegistryUnavailable("account unavailable")
        return token

    def lookup(self, token: str) -> tuple[str, str, str | None, str | None] | None:
        now = time.time()
        verified = self._verify_signed(token, now)
        if not verified:
            return None
        owner, email, name, picture, _ = verified
        rows = self._client.batch([(
            "SELECT s.owner FROM auth_active_sessions s JOIN auth_members m ON m.owner=s.owner "
            "WHERE s.digest=? AND s.owner=? AND s.expires>? AND m.disabled=0",
            (self.digest(token), owner, now),
        )])[0]
        if len(rows) != 1 or rows[0].get("owner") != owner:
            return None
        return owner, email, name, picture

    def revoke(self, token: str) -> None:
        self._client.batch([("DELETE FROM auth_active_sessions WHERE digest=?", (self.digest(token),))])

    def revoke_owner(self, owner: str) -> None:
        # Disable before cleanup, so even if cleanup fails, lookups fail closed.
        # Confirm REST batch atomicity in staging before production integration.
        self._client.batch([
            ("UPDATE auth_members SET disabled=1 WHERE owner=?", (owner,)),
            ("DELETE FROM auth_active_sessions WHERE owner=?", (owner,)),
        ])

    def delete_owner_storage(self, owner: str) -> None:
        """Remove the owner's D1 project snapshots and rate-limit rows (idempotent)."""
        self._client.batch([
            ("DELETE FROM private_project_snapshots WHERE owner=?", (owner,)),
            ("DELETE FROM private_project_rate_limits WHERE owner=?", (owner,)),
        ])

    def delete_identity(self, owner: str) -> None:
        self._client.batch([
            ("DELETE FROM auth_active_sessions WHERE owner=?", (owner,)),
            ("DELETE FROM auth_members WHERE owner=?", (owner,)),
        ])
