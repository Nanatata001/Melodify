import json
import sqlite3
from pathlib import Path
from unittest.mock import patch

import pytest

from melodify.d1_sessions import D1RestClient, D1Sessions, SessionRegistryUnavailable
from melodify.session_factory import make_session_store


class MemoryD1:
    def __init__(self):
        self.db = sqlite3.connect(":memory:")
        self.db.row_factory = sqlite3.Row
        self.db.executescript((Path(__file__).parents[1] / "melodify" / "d1_session_schema.sql").read_text())
        self.fail = False

    def batch(self, statements):
        if self.fail:
            raise SessionRegistryUnavailable("session registry unavailable")
        with self.db:
            return [[dict(row) for row in self.db.execute(sql, params).fetchall()] for sql, params in statements]


def sessions(client):
    return D1Sessions("client\0*", secret="s" * 40, client=client)


def test_sessions_survive_process_restart_but_logout_and_owner_revocation_do_not():
    db = MemoryD1()
    first = sessions(db)
    owner = first.owner("12345", "first@example.com", "")
    web = first.create(owner, "first@example.com", True, None, name="First")
    native = first.create(owner, "first@example.com", True, None, native=True)
    # Registry stores digests only; neither token nor email is present.
    rows = [tuple(row) for row in db.db.execute("SELECT * FROM auth_active_sessions")]
    assert all(web not in str(row) and native not in str(row) and "first@example.com" not in str(row) for row in rows)
    second = sessions(db)
    assert second.lookup(web) == (owner, "first@example.com", "First", None)
    assert second.lookup(native) == (owner, "first@example.com", None, None)
    assert second.owner("12345", "renamed@example.com", "") == owner
    second.revoke(web)
    assert sessions(db).lookup(web) is None
    assert sessions(db).lookup(native) is not None
    second.revoke_owner(owner)
    assert sessions(db).lookup(native) is None
    with pytest.raises(ValueError):
        second.owner("12345", "renamed@example.com", "")
    with pytest.raises(SessionRegistryUnavailable):
        second.create(owner, "first@example.com", True, None)


def test_fails_closed_on_outage_rejects_forged_and_never_falls_back():
    db = MemoryD1()
    session = sessions(db)
    owner = session.owner("12345", "a@example.com", "")
    token = session.create(owner, "a@example.com", True, None)
    assert session.lookup(token + "x") is None
    # A valid signed token that is not explicitly registered cannot be used.
    unregistered = session._sign_token(owner, "a@example.com", 9999999999, name=None, picture=None, native=False)
    assert session.lookup(unregistered) is None
    db.fail = True
    for operation in (lambda: session.lookup(token), lambda: session.revoke(token), lambda: session.revoke_owner(owner),
                      lambda: session.create(owner, "a@example.com", True, None)):
        with pytest.raises(SessionRegistryUnavailable):
            operation()


def test_rest_client_checks_responses_and_redacts_credentials():
    client = D1RestClient("a" * 32, "00000000-0000-0000-0000-000000000001", "top-secret")
    with patch("urllib.request.build_opener") as opener:
        opener.return_value.open.side_effect = OSError("top-secret")
        with pytest.raises(SessionRegistryUnavailable) as err:
            client.batch([("select 1", ())])
        assert "top-secret" not in str(err.value)
    class Response:
        def __enter__(self): return self
        def __exit__(self, *_): pass
        def read(self, _): return json.dumps({"success": True, "result": [{"success": True, "results": [{"value": 1}]}]}).encode()
    with patch("urllib.request.build_opener") as opener:
        opener.return_value.open.return_value = Response()
        assert client.batch([("select ? as value", (1,))]) == [[{"value": 1}]]
        assert opener.return_value.open.call_args.args[0].get_header("Authorization") == "Bearer top-secret"
    with pytest.raises(ValueError):
        D1RestClient("not-valid", "invalid", "secret")


def test_explicit_d1_mode_never_falls_back_on_bad_config_or_outage(tmp_path):
    with pytest.raises(ValueError):
        make_session_store(tmp_path / 'local.sqlite', 'policy', 's' * 40, {"MELODIFY_SESSION_BACKEND": "d1"})
    assert not (tmp_path / 'local.sqlite').exists()
    with pytest.raises(ValueError):
        make_session_store(tmp_path / 'local.sqlite', 'policy', 's' * 40, {"MELODIFY_SESSION_BACKEND": "oops"})
    env = {"MELODIFY_SESSION_BACKEND": "d1", "MELODIFY_D1_ACCOUNT_ID": "a" * 32,
           "MELODIFY_D1_DATABASE_ID": "00000000-0000-0000-0000-000000000001", "MELODIFY_D1_TOKEN": "secret"}
    with patch('melodify.session_factory.D1RestClient') as client:
        client.return_value.batch.side_effect = SessionRegistryUnavailable('unavailable')
        with pytest.raises(SessionRegistryUnavailable):
            make_session_store(tmp_path / 'local.sqlite', 'policy', 's' * 40, env)
    with patch('melodify.session_factory.D1RestClient') as client:
        client.return_value.batch.return_value = [[{'members': 0}]]
        with pytest.raises(SessionRegistryUnavailable):
            make_session_store(tmp_path / 'local.sqlite', 'policy', 's' * 40, env)
    assert not (tmp_path / 'local.sqlite').exists()
