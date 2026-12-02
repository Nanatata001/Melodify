from test_web_session import setup
from types import SimpleNamespace
import melodify.web_session as session


def test_native_session_is_revocable_and_preserves_projects(tmp_path, monkeypatch):
    client = setup(tmp_path, monkeypatch)
    response = client.post('/api/auth/native/session', json={'credential': 'judge', 'remember': True})
    assert response.status_code == 200
    token = response.json()['token']
    assert token.startswith('mn_')
    assert 'set-cookie' not in response.headers
    headers = {'Authorization': f'Bearer {token}'}
    assert client.get('/api/auth/me', headers=headers).json()['email'] == 'judge@example.org'
    assert client.post('/api/projects', json={'name': 'Native'}, headers=headers).status_code == 201
    assert client.delete('/api/auth/native/session', headers=headers).status_code == 204
    assert client.get('/api/auth/me', headers=headers).status_code == 401
    again = client.post('/api/auth/native/session', json={'credential': 'judge', 'remember': False})
    assert client.get('/api/projects', headers={'Authorization': f"Bearer {again.json()['token']}"}).json()[0]['name'] == 'Native'


def test_native_session_rejects_bad_google_token_and_http(tmp_path, monkeypatch):
    client = setup(tmp_path, monkeypatch)
    assert client.post('/api/auth/native/session', json={'credential': 'unverified', 'remember': True}).status_code == 401
    response = client.post('http://api.example.test/api/auth/native/session', json={'credential': 'judge', 'remember': True})
    assert response.status_code == 400


def test_native_session_expires_and_cannot_be_used_as_browser_cookie(tmp_path, monkeypatch):
    client = setup(tmp_path, monkeypatch)
    now = 1000
    monkeypatch.setattr(session, 'time', SimpleNamespace(time=lambda: now))
    token = client.post('/api/auth/native/session', json={'credential': 'judge', 'remember': True}).json()['token']
    client.cookies.set(session.COOKIE, token, path='/api')
    assert client.get('/api/auth/me').status_code == 401
    headers = {'Authorization': f'Bearer {token}'}
    assert client.get('/api/auth/me', headers=headers).status_code == 200
    assert client.get('http://api.example.test/api/auth/me', headers=headers).status_code == 400
    now += session.REMEMBER_SECONDS
    assert client.get('/api/auth/me', headers=headers).status_code == 401


def test_signed_session_survives_db_reset_and_respects_revoke(tmp_path):
    first = session.WebSessions(tmp_path / 'first.db', 'cid\0*', secret='super-secret-key')
    web_tok = first.create('google:123', 'user@example.org', True, None, name='Test', picture='https://p')
    native_tok = first.create('google:123', 'user@example.org', True, None, name='Test', native=True)
    assert native_tok.startswith('mn_')

    # Simulate Render restart/redeploy with a completely fresh SQLite DB and same secret
    fresh = session.WebSessions(tmp_path / 'fresh.db', 'cid\0*', secret='super-secret-key')
    assert fresh.lookup(web_tok) == ('google:123', 'user@example.org', 'Test', 'https://p')
    assert fresh.lookup(native_tok) == ('google:123', 'user@example.org', 'Test', None)

    # Wrong secret must reject
    wrong = session.WebSessions(tmp_path / 'wrong.db', 'cid\0*', secret='other-secret')
    assert wrong.lookup(web_tok) is None

    # Revoking token or owner rejects even signed tokens
    fresh.revoke(web_tok)
    assert fresh.lookup(web_tok) is None
    assert fresh.lookup(native_tok) is not None
    fresh.revoke_owner('google:123')
    assert fresh.lookup(native_tok) is None
