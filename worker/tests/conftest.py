"""Shared test setup: every test starts from the documented defaults.

worker/.env (e.g. on the home PC: dev login, CORS, port, limits) and any MELODIFY_* variables in
the shell must not change test results. Tests that need a setting set it with monkeypatch.setenv.
"""
import os

import pytest

from melodify import config


@pytest.fixture(autouse=True)
def _isolated_settings(monkeypatch):
    monkeypatch.setattr(config, "load_env_file", lambda *_args, **_kw: None)
    for key in [k for k in os.environ if k.startswith("MELODIFY_")]:
        monkeypatch.delenv(key, raising=False)
