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
