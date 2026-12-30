"""Fetch a public http(s) media file to disk: SSRF-checked on every hop, size-capped, resumable."""

from __future__ import annotations

import http.client
import ipaddress
import logging
import re
import socket
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlparse

MAX_FETCH_BYTES = 200 * 1024 * 1024
MAX_FETCH_S = 300.0
USER_AGENT = "Melodify/1.0 (media fetch)"

log = logging.getLogger("melodify")


class MediaFetchError(RuntimeError):
    def __init__(self, message: str, code: str = "MEDIA_FETCH_FAILED") -> None:
        super().__init__(message)
        self.code = code


def _is_public_ip(text: str) -> bool:
    ip = ipaddress.ip_address(text)
    if ip.version == 6 and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    # is_global rejects private, loopback, link-local (169.254.x.x), shared (100.64/10) and reserved ranges.
    return ip.is_global


def _public_addrinfos(host: str, port: int) -> list:
    """Resolve host and require every address to be public (getaddrinfo also expands forms like 0x7f.1)."""
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (socket.gaierror, UnicodeError) as exc:
        raise MediaFetchError("ไม่พบเซิร์ฟเวอร์ของลิงก์นี้", code="INVALID_URL") from exc
    if not infos or not all(_is_public_ip(info[4][0].split("%")[0]) for info in infos):
        log.warning("Rejected request: media link to a non-public address")
        raise MediaFetchError("ลิงก์นี้ชี้ไปยังเครือข่ายภายใน จึงไม่รองรับ", code="INVALID_URL")
    return infos


def validate_fetch_url(raw_url: str) -> str:
    """Accept only http(s) URLs whose host resolves exclusively to public addresses."""
    url = (raw_url or "").strip()
    parsed = urlparse(url)
    if parsed.scheme.lower() not in ("http", "https") or not parsed.hostname:
        raise MediaFetchError("รองรับเฉพาะลิงก์ http หรือ https", code="INVALID_URL")
    if parsed.username is not None or parsed.password is not None:
        raise MediaFetchError("ลิงก์ต้องไม่มีชื่อผู้ใช้หรือรหัสผ่าน", code="INVALID_URL")
    try:
        port = parsed.port or (443 if parsed.scheme.lower() == "https" else 80)
    except ValueError as exc:
        raise MediaFetchError("พอร์ตในลิงก์ไม่ถูกต้อง", code="INVALID_URL") from exc
    _public_addrinfos(parsed.hostname, port)
    return url


_fetch = threading.local()  # the fetch running on this thread: .sockets it opened, .expired once its deadline passes


def _connect_public(host: str, port: int, timeout) -> socket.socket:
    """Connect to an address checked in this same call, so a second DNS answer (rebinding) cannot swap in a private IP."""
    last: OSError | None = None
    for family, socktype, proto, _name, addr in _public_addrinfos(host, port):
        sock = socket.socket(family, socktype, proto)
        try:
            if timeout is not None and timeout is not socket._GLOBAL_DEFAULT_TIMEOUT:  # type: ignore[attr-defined]
                sock.settimeout(timeout)
            sock.connect(addr)
            return _tracked(sock)
        except OSError as exc:
            sock.close()
            last = exc
    raise last or OSError("connect failed")


def _tracked(sock: socket.socket) -> socket.socket:
    if _fetch.expired.is_set():
        sock.close()
        raise TimeoutError("media fetch deadline reached")
    _fetch.sockets.append(sock)
    return sock


class _PinnedHTTPConnection(http.client.HTTPConnection):
    def connect(self) -> None:
        self.sock = _connect_public(self.host, self.port, self.timeout)


class _PinnedHTTPSConnection(http.client.HTTPSConnection):
    def connect(self) -> None:
        sock = _connect_public(self.host, self.port, self.timeout)
        # Certificate is still checked against the real host name.
        self.sock = _tracked(self._context.wrap_socket(sock, server_hostname=self.host, do_handshake_on_connect=False))
        self.sock.do_handshake()


class _PinnedHTTPHandler(urllib.request.HTTPHandler):
    def http_open(self, req):
        return self.do_open(_PinnedHTTPConnection, req)


class _PinnedHTTPSHandler(urllib.request.HTTPSHandler):
    def https_open(self, req):
        return self.do_open(_PinnedHTTPSConnection, req, context=self._context)


class _CheckedRedirects(urllib.request.HTTPRedirectHandler):
    max_redirections = 5

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[override]
        validate_fetch_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


# ProxyHandler({}) stops urllib from routing through an env proxy, which would skip the DNS check above.
_OPENER = urllib.request.build_opener(
    urllib.request.ProxyHandler({}), _PinnedHTTPHandler, _PinnedHTTPSHandler, _CheckedRedirects
)


def filename_from_url(raw_url: str) -> str:
    name = Path(urlparse(raw_url).path).name
    safe = re.sub(r"[^\w.\-]", "_", name).lstrip(".")[:120]
    return safe or "download"


def fetch_url_to_file(
    url: str,
    dst: Path,
    *,
    max_bytes: int = MAX_FETCH_BYTES,
    attempts: int = 3,
    timeout_s: float = 30.0,
    total_s: float = MAX_FETCH_S,
) -> Path:
    """Download url into dst within total_s. Partial data lives in dst.part and is resumed with a Range request."""
    sockets: list[socket.socket] = []
    expired = threading.Event()

    def stop() -> None:
        expired.set()
        for sock in list(sockets):
            try:
                socket.socket.shutdown(sock, socket.SHUT_RDWR)  # wakes a blocked read, also below TLS
            except OSError:
                pass

    _fetch.sockets, _fetch.expired = sockets, expired
    timer = threading.Timer(total_s, stop)
    timer.daemon = True
    timer.start()
    try:
        return _fetch_attempts(url, Path(dst), max_bytes, attempts, timeout_s, expired)
    finally:
        timer.cancel()


def _fetch_attempts(url: str, dst: Path, max_bytes: int, attempts: int, timeout_s: float, expired: threading.Event) -> Path:
    url = validate_fetch_url(url)
    dst.parent.mkdir(parents=True, exist_ok=True)
    part = dst.with_name(dst.name + ".part")
    last_error: Exception | None = None
    for _ in range(attempts):
        if expired.is_set():
            break
        offset = part.stat().st_size if part.exists() else 0
        headers = {"User-Agent": USER_AGENT}
        if offset:
            headers["Range"] = f"bytes={offset}-"
        try:
            with _OPENER.open(urllib.request.Request(url, headers=headers), timeout=timeout_s) as resp:
                if offset and resp.status != 206:
                    # Server ignored Range: start over rather than append a full copy onto the partial one.
                    part.unlink(missing_ok=True)
                    offset = 0
                length = resp.headers.get("Content-Length", "")
                total = offset + int(length) if length.isdigit() else None
                if total is not None and total > max_bytes:
                    raise MediaFetchError("ไฟล์ใหญ่เกินกำหนด", code="FILE_TOO_LARGE")
                written = offset
                with part.open("ab" if offset else "wb") as out:
                    while chunk := resp.read(64 * 1024):
                        written += len(chunk)
                        if written > max_bytes:
                            raise MediaFetchError("ไฟล์ใหญ่เกินกำหนด", code="FILE_TOO_LARGE")
                        out.write(chunk)
            if expired.is_set():
                break  # the cut connection can look like a normal end of file
            if written == 0:
                raise MediaFetchError("ไฟล์ที่ดาวน์โหลดว่างเปล่า")
            if total is None or written == total:
                part.replace(dst)
                return dst
            last_error = MediaFetchError("การดาวน์โหลดขาดช่วงกลางทาง")
        except urllib.error.HTTPError as exc:
            if exc.code == 416 and offset:
                # The server has no bytes past our partial file, so the partial file is the whole file.
                part.replace(dst)
                return dst
            if exc.code < 500 and exc.code != 429:
                raise MediaFetchError(f"เซิร์ฟเวอร์ตอบ {exc.code}") from exc
            last_error = exc
        except (OSError, http.client.HTTPException) as exc:
            last_error = exc
    raise MediaFetchError("ดาวน์โหลดไม่สำเร็จหลังลองซ้ำหลายครั้ง") from last_error
