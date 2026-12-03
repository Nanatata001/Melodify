"""Experimental explicit session backend selection used by the API server."""
from .d1_sessions import D1RestClient, D1Sessions, SessionRegistryUnavailable
from .web_session import WebSessions


def make_session_store(path, policy: str, secret: str, env):
    mode = env.get("MELODIFY_SESSION_BACKEND", "sqlite").strip().lower()
    if mode == "sqlite":
        return WebSessions(path, policy, secret=secret)
    if mode != "d1":
        raise ValueError("unsupported session backend")
    # No token, malformed IDs, inaccessible DB or absent schema => startup fails.
    client = D1RestClient(env.get("MELODIFY_D1_ACCOUNT_ID", ""), env.get("MELODIFY_D1_DATABASE_ID", ""), env.get("MELODIFY_D1_TOKEN", ""))
    store = D1Sessions(policy, secret=secret, client=client)
    rows = client.batch([("SELECT (SELECT COUNT(owner) FROM auth_members WHERE disabled IN (0,1)) AS members, "
                          "(SELECT COUNT(digest) FROM auth_active_sessions WHERE expires >= 0) AS sessions", ())])
    if len(rows) != 1 or len(rows[0]) != 1 or not {"members", "sessions"}.issubset(rows[0][0]):
        raise SessionRegistryUnavailable("session registry unavailable")
    return store
