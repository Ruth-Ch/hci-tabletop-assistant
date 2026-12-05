"""Wi-Fi link: HTTP GET http://<host>/js?json=<url-encoded command>.

The reviewed firmware's web server is single-threaded. It runs the command,
then replies with whatever is in its "jsonInfoHttp" buffer. For T:105 that is
the T:1051 feedback object; for other commands it may be empty or a copy of
the most recent feedback. The SDK documents HTTP as "control only", so HTTP
feedback is untrusted until verified against serial (config
telemetry.http_feedback_verified).

An HTTP 200 reply means the request reached the web server. It does NOT mean
the arm moved, or finished moving.
"""

from __future__ import annotations

import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from .base import Transport, TransportError


class HttpTransport(Transport):
    kind = "http"
    physical = True

    def __init__(self, host: str, timeout: float = 1.5, feedback_verified: bool = False,
                 opener=None):
        super().__init__()
        self.host = host
        self.timeout = timeout
        self._feedback_verified = feedback_verified
        self._lock = threading.Lock()          # the ESP32 serves one request at a time
        # Never route robot traffic through a system proxy.
        self._opener = opener or urllib.request.build_opener(urllib.request.ProxyHandler({}))
        self._open = False

    @property
    def feedback_trusted(self) -> bool:
        return self._feedback_verified

    def url_for(self, encoded: str) -> str:
        return f"http://{self.host}/js?json={urllib.parse.quote(encoded, safe='')}"

    def open(self) -> None:
        # Connection test: a feedback request is read-only.
        self._open = True
        try:
            self.request_feedback()
        except TransportError:
            self._open = False
            raise

    def close(self) -> None:
        self._open = False

    def _transmit(self, encoded: str) -> str | None:
        if not self._open:
            raise TransportError("HTTP link is not open")
        url = self.url_for(encoded)
        try:
            with self._lock:
                with self._opener.open(url, timeout=self.timeout) as resp:
                    if resp.status != 200:
                        raise TransportError(f"HTTP {resp.status} from {self.host}")
                    body = resp.read(8192).decode("utf-8", errors="replace")
        except TransportError:
            raise
        except (urllib.error.URLError, OSError, ValueError) as exc:
            raise TransportError(f"No reply from {self.host}: {exc}") from exc
        received = time.monotonic()
        if body.strip():
            if encoded == '{"T":105}':
                self._emit_line(body, received)
            elif self._on_message:
                # Replies to other commands may contain a copy of older
                # feedback; never treat them as fresh telemetry.
                self._on_message(body.strip()[:500])
        return body

    def describe(self) -> dict:
        d = super().describe()
        d.update(host=self.host, timeout_s=self.timeout)
        return d
