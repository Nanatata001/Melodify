import asyncio
import sqlite3
import threading
from pathlib import Path

import httpx
from fastapi.testclient import TestClient

import melodify.server as server
from melodify.d1_sessions import D1Sessions, SessionRegistryUnavailable


class MemoryD1:
    def __init__(self):
        self.db = sqlite3.connect(":memory:", check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.executescript((Path(__file__).parents[1] / 'melodify' / 'd1_session_schema.sql').read_text())
        self.lock = threading.Lock()
        self.fail = False

    def batch(self, statements):
        if self.fail:
            raise SessionRegistryUnavailable('registry unavailable')
        with self.lock, self.db:
            return [[dict(row) for row in self.db.execute(sql, params).fetchall()] for sql, params in statements]


def make_app(tmp_path, monkeypatch, db):
    monkeypatch.setenv('MELODIFY_GOOGLE_CLIENT_ID', 'test-client')
    monkeypatch.setenv('MELODIFY_ALLOWED_DOMAIN', '*')
    monkeypatch.setenv('MELODIFY_CORS_ORIGINS', 'https://app.example.test')
    monkeypatch.setenv('MELODIFY_SESSION_BACKEND', 'd1')
    monkeypatch.setenv('MELODIFY_DEV_LOGIN_EMAIL', 'test@example.org')
    monkeypatch.setattr(server, 'resolve_device', lambda _device: 'cpu')
    monkeypatch.setattr(server, 'verify_google_claims', lambda *_: {'sub': '123', 'email': 'user@example.org', 'email_verified': True})
    monkeypatch.setattr(server, 'make_session_store', lambda _path, policy, _secret, _env: D1Sessions(policy, secret='s' * 40, client=db))
    return server.create_app(data_dir=tmp_path, web_dist=tmp_path / 'no-web')


def test_durable_mode_revokes_without_direct_render_bypass(tmp_path, monkeypatch):
    db = MemoryD1()
    client = TestClient(make_app(tmp_path / 'one', monkeypatch, db), base_url='https://api.example.test')
    assert client.get('/api/auth/me', headers={'Authorization': 'Bearer raw-google-id-token'}).status_code == 401
    assert client.get('/api/auth/me', headers={'Authorization': 'Bearer dev-login'}).status_code == 401
    login = client.post('/api/auth/session', headers={'Origin': 'https://app.example.test'}, json={'credential': 'test', 'remember': True})
    assert login.status_code == 200
    cookie = client.cookies.get('melodify_session')
    digest = login.json()['session_id']
    assert client.get('/api/auth/storage-identity', headers={'X-Melodify-Session': digest}).json()['owner'] == 'google:123'
    assert client.delete('/api/auth/session', headers={'Origin': 'https://app.example.test', 'X-Melodify-Session': digest}).status_code == 204
    fresh = TestClient(make_app(tmp_path / 'two', monkeypatch, db), base_url='https://api.example.test')
    fresh.cookies.set('melodify_session', cookie, path='/api')
    assert fresh.get('/api/auth/me').status_code == 401
    assert fresh.get('/api/auth/storage-identity', headers={'X-Melodify-Session': digest}).status_code == 401


def test_d1_outage_is_generic_503_and_does_not_log_credentials(tmp_path, monkeypatch, caplog):
    db = MemoryD1()
    client = TestClient(make_app(tmp_path / 'one', monkeypatch, db), base_url='https://api.example.test')
    login = client.post('/api/auth/session', headers={'Origin': 'https://app.example.test'}, json={'credential': 'sensitive-credential', 'remember': True})
    assert login.status_code == 200
    cookie = client.cookies.get('melodify_session')
    digest = login.json()['session_id']
    db.fail = True
    response = client.get('/api/auth/storage-identity', headers={'X-Melodify-Session': digest})
    assert response.status_code == 503 and 'registry unavailable' not in response.text
    assert client.post('/api/auth/session', headers={'Origin': 'https://app.example.test'}, json={'credential': 'sensitive-credential', 'remember': True}).status_code == 503
    assert client.delete('/api/account', headers={'Origin': 'https://app.example.test', 'X-Melodify-Session': digest}).status_code == 503
    assert 'sensitive-credential' not in caplog.text and cookie not in caplog.text


def test_account_deletion_revokes_sessions_and_frees_identity(tmp_path, monkeypatch):
    db = MemoryD1()
    db.db.executescript('CREATE TABLE private_project_snapshots (owner TEXT); CREATE TABLE private_project_rate_limits (owner TEXT);')
    client = TestClient(make_app(tmp_path / 'one', monkeypatch, db), base_url='https://api.example.test')
    login = client.post('/api/auth/native/session', json={'credential': 'test', 'remember': True})
    token = login.json()['token']
    headers = {'Authorization': f'Bearer {token}'}
    assert client.delete('/api/account', headers=headers).status_code == 200
    fresh = TestClient(make_app(tmp_path / 'two', monkeypatch, db), base_url='https://api.example.test')
    assert fresh.get('/api/auth/me', headers=headers).status_code == 401
    assert db.db.execute('select count(*) from auth_members').fetchone()[0] == 0


def test_slow_registry_lookup_does_not_block_health_request(tmp_path, monkeypatch):
    db = MemoryD1()
    app = make_app(tmp_path / 'one', monkeypatch, db)
    client = TestClient(app, base_url='https://api.example.test')
    login = client.post('/api/auth/session', headers={'Origin': 'https://app.example.test'}, json={'credential': 'test', 'remember': True})
    cookie = client.cookies.get('melodify_session')
    assert login.status_code == 200
    original = db.batch
    started = threading.Event()
    release = threading.Event()
    def slow(statements):
        started.set()
        if not release.wait(10):
            raise TimeoutError('test did not release D1 batch')
        return original(statements)
    db.batch = slow

    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='https://api.example.test') as browser:
            pending = asyncio.create_task(browser.get('/api/auth/me', headers={'Cookie': f'melodify_session={cookie}'}))
            try:
                assert await asyncio.to_thread(started.wait, 5)
                response = await asyncio.wait_for(browser.get('/api/health'), timeout=5)
                assert response.status_code == 200
                assert not pending.done()
            finally:
                release.set()
            assert (await pending).status_code == 200
    asyncio.run(run())
