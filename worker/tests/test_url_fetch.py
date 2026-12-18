import pytest
from fastapi.testclient import TestClient

from melodify import url_fetch
from melodify.server import create_app
from melodify.url_fetch import MediaFetchError, fetch_url_to_file, validate_fetch_url


@pytest.mark.parametrize(
    "bad_url",
    [
        "ftp://93.184.216.34/a.mp3",
        "file:///etc/passwd",
        "http://127.0.0.1/a.mp3",
        "http://10.0.0.5/a.mp3",
        "http://169.254.169.254/latest/meta-data",
        "http://[::1]/a.mp3",
        "http://[::ffff:127.0.0.1]/a.mp3",
        "https://user:pass@93.184.216.34/a.mp3",
        "http://",
    ],
)
def test_validate_fetch_url_rejects_non_public_targets(bad_url):
    with pytest.raises(MediaFetchError):
        validate_fetch_url(bad_url)


def test_validate_fetch_url_accepts_public_ip_literal():
    assert validate_fetch_url("https://93.184.216.34/a.mp3") == "https://93.184.216.34/a.mp3"


class _Resp:
    def __init__(self, status, headers, chunks):
        self.status = status
        self.headers = headers
        self._chunks = list(chunks)

    def read(self, _n):
        item = self._chunks.pop(0) if self._chunks else b""
        if isinstance(item, Exception):
            raise item
        return item

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class _FakeOpener:
    def __init__(self, responses):
        self.responses = list(responses)
        self.requests = []

    def open(self, req, timeout):
        self.requests.append(req.get_header("Range"))
        return self.responses.pop(0)


def test_fetch_resumes_partial_download_with_range(tmp_path, monkeypatch):
    data = b"0123456789"
    monkeypatch.setattr(url_fetch, "validate_fetch_url", lambda u: u)
    opener = _FakeOpener([
        # First attempt: 4 bytes arrive, then the connection drops.
        _Resp(200, {"Content-Length": str(len(data))}, [data[:4], ConnectionResetError("reset")]),
        # Second attempt honours the Range request and sends the rest.
        _Resp(206, {"Content-Length": str(len(data) - 4)}, [data[4:]]),
    ])
    monkeypatch.setattr(url_fetch, "_OPENER", opener)

    out = fetch_url_to_file("https://93.184.216.34/a.mp3", tmp_path / "job" / "a.mp3")

    assert out.read_bytes() == data
    assert opener.requests == [None, "bytes=4-"]
    assert not (tmp_path / "job" / "a.mp3.part").exists()


def test_media_fetch_route_blocks_internal_address_and_scopes_jobs(tmp_path, monkeypatch):
    monkeypatch.setenv("MELODIFY_DEV_LOGIN_EMAIL", "dev@msu.ac.th")
    monkeypatch.setenv("MELODIFY_SESSION_BACKEND", "sqlite")
    monkeypatch.setenv("MELODIFY_GOOGLE_CLIENT_ID", "")
    auth = {"Authorization": "Bearer dev-login"}
    with TestClient(create_app(data_dir=tmp_path / "data"), client=("127.0.0.1", 50000)) as client:
        started = client.post("/api/media/fetch", json={"url": "http://127.0.0.1/a.mp3"}, headers=auth)
        assert started.status_code == 202
        job = client.get(f"/api/media/jobs/{started.json()['job_id']}", headers=auth).json()
        assert job["status"] == "failed" and job["error"] == "INVALID_URL"
        # Without auth the job is not readable. (Cross-user ownership is a handler check; not covered by a test yet.)
        assert client.get(f"/api/media/jobs/{started.json()['job_id']}").status_code != 200


def test_fetch_rejects_declared_size_over_limit(tmp_path, monkeypatch):
    monkeypatch.setattr(url_fetch, "validate_fetch_url", lambda u: u)
    monkeypatch.setattr(url_fetch, "_OPENER", _FakeOpener([_Resp(200, {"Content-Length": "100"}, [])]))
    with pytest.raises(MediaFetchError) as exc:
        fetch_url_to_file("https://93.184.216.34/a.mp3", tmp_path / "a.mp3", max_bytes=10)
    assert exc.value.code == "FILE_TOO_LARGE"


def test_dns_rebinding_to_private_address_is_refused_at_connect(tmp_path, monkeypatch):
    """The name passes the first check, then resolves to loopback when the socket connects."""
    answers = iter(["93.184.216.34", "127.0.0.1", "127.0.0.1", "127.0.0.1"])
    real = url_fetch.socket.getaddrinfo

    def flipping(host, port, *args, **kwargs):
        if host != "media.example":
            return real(host, port, *args, **kwargs)
        return [(url_fetch.socket.AF_INET, url_fetch.socket.SOCK_STREAM, 6, "", (next(answers), port))]

    monkeypatch.setattr(url_fetch.socket, "getaddrinfo", flipping)
    connected = []
    monkeypatch.setattr(url_fetch.socket.socket, "connect", lambda self, addr: connected.append(addr))
    with pytest.raises(MediaFetchError) as exc:
        fetch_url_to_file("http://media.example/a.mp3", tmp_path / "a.mp3", attempts=1)
    assert exc.value.code == "INVALID_URL"
    assert connected == []
