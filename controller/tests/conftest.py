import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from backend.app import create_app  # noqa: E402
from backend.transports import MockTransport  # noqa: E402


class FakeClock:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t

    def advance(self, dt):
        self.t += dt


class PhysicalMock(MockTransport):
    """Simulated arm that the service treats as real hardware (for gating tests)."""
    kind = "serial"
    physical = True


@pytest.fixture
def clock():
    return FakeClock()


@pytest.fixture
def made(clock, tmp_path):
    """Factory: build an app whose transports are recorded mocks."""
    created = []

    def factory(kind, params, cfg):
        cls = PhysicalMock if kind == "serial" else MockTransport
        t = cls(clock=clock, instant=True,
                feedback_trusted=(kind != "http") or cfg["telemetry"]["http_feedback_verified"])
        created.append(t)
        return t

    app = create_app(str(tmp_path), transport_factory=factory, background=False, clock=clock)
    app.testing = True
    return app, created


@pytest.fixture
def app(made):
    return made[0]


@pytest.fixture
def transports(made):
    return made[1]


@pytest.fixture
def client(app):
    return app.test_client()


@pytest.fixture
def robot(app):
    return app.extensions["robot"]


def claim(client, cid="console-1"):
    r = client.post("/api/control/claim", json={"client_id": cid})
    return {"X-Control-Token": r.get_json()["token"]}


def connect_sim(client, robot, enable=True):
    assert client.post("/api/connect", json={"kind": "simulation"}).status_code == 200
    robot.tick()
    h = claim(client)
    if enable:
        r = client.post("/api/control/enable", json={}, headers=h)
        assert r.status_code == 200, r.get_json()
    return h


def settle(robot, clock, steps=40, dt=0.25):
    for _ in range(steps):
        clock.advance(dt)
        robot.tick()
        if not robot.busy:
            return
