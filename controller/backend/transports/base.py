"""Transport interface shared by the serial, HTTP and simulated arm links.

A transport only moves bytes. It never decides whether a movement is safe;
RobotService does that before calling ``send``. Every transport runs the
protocol guard on each outgoing command, so a command outside the allow-list
can never be transmitted even if a caller makes a mistake.
"""

from __future__ import annotations

import abc
import time
from dataclasses import dataclass
from typing import Callable

from .. import protocol

FeedbackCallback = Callable[[protocol.Feedback, str, float], None]
MessageCallback = Callable[[str], None]
ErrorCallback = Callable[[Exception], None]


class TransportError(RuntimeError):
    """Communication failed; the arm's state is unknown."""


@dataclass
class SendResult:
    encoded: str
    latency_ms: float
    # Serial: None (the firmware sends no acknowledgement for motion commands).
    # HTTP: the body returned by the arm's web server. Neither proves that a
    # physical movement happened - only measured feedback can show that.
    response: str | None = None


class Transport(abc.ABC):
    kind: str = "base"
    physical: bool = True

    def __init__(self) -> None:
        self._on_feedback: FeedbackCallback | None = None
        self._on_message: MessageCallback | None = None
        self._on_error: ErrorCallback | None = None

    def set_callbacks(self, on_feedback: FeedbackCallback, on_message: MessageCallback,
                      on_error: ErrorCallback) -> None:
        self._on_feedback = on_feedback
        self._on_message = on_message
        self._on_error = on_error

    @property
    def feedback_trusted(self) -> bool:
        return True

    @abc.abstractmethod
    def open(self) -> None: ...

    @abc.abstractmethod
    def close(self) -> None: ...

    @abc.abstractmethod
    def _transmit(self, encoded: str) -> str | None: ...

    def send(self, cmd: dict) -> SendResult:
        encoded = protocol.guard(cmd)
        start = time.perf_counter()
        response = self._transmit(encoded)
        return SendResult(encoded, (time.perf_counter() - start) * 1000, response)

    def request_feedback(self) -> SendResult:
        return self.send(protocol.feedback_request())

    def describe(self) -> dict:
        return {"kind": self.kind, "physical": self.physical,
                "feedback_trusted": self.feedback_trusted}

    # helpers for subclasses
    def _emit_line(self, line: str, received_at: float) -> None:
        obj = protocol.parse_line(line)
        fb = protocol.parse_feedback(obj) if obj else None
        if fb is not None and self._on_feedback:
            self._on_feedback(fb, line.strip(), received_at)
        elif line.strip() and self._on_message:
            self._on_message(line.strip()[:500])

    def _emit_error(self, exc: Exception) -> None:
        if self._on_error:
            self._on_error(exc)
