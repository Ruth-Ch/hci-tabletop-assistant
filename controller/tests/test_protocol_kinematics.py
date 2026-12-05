import json
import math

import pytest

from backend import kinematics, protocol, safety
from backend.transports import HttpTransport, TransportError


# ---------------------------------------------------------------- protocol
def test_single_joint_command_shape():
    cmd = protocol.single_joint("elbow", 1.23456, 150, 10)
    assert cmd == {"T": 101, "joint": 3, "rad": 1.2346, "spd": 150, "acc": 10}


def test_all_joints_uses_firmware_field_names():
    joints = dict(kinematics.INIT_JOINTS)
    cmd = protocol.all_joints(joints, 100, 5)
    assert cmd["T"] == 102
    assert set(cmd) == {"T", "base", "shoulder", "elbow", "wrist", "roll", "hand", "spd", "acc"}
    assert cmd["hand"] == round(math.pi, 4)


def test_gripper_command():
    assert protocol.gripper(2.9, 300, 10) == {"T": 106, "cmd": 2.9, "spd": 300, "acc": 10}


@pytest.mark.parametrize("spd,acc", [(0, 10), (150, 0), (-1, 10), (5000, 10), (1.5, 10), (True, 10)])
def test_unlimited_or_invalid_speed_is_refused(spd, acc):
    with pytest.raises(protocol.ProtocolError):
        protocol.single_joint("base", 0.1, spd, acc)


@pytest.mark.parametrize("cmd", [
    {"T": 0}, {"T": 999}, {"T": 210, "cmd": 0}, {"T": 1041, "x": 1, "y": 0, "z": 0},
    {"T": 104, "x": 1}, {"T": 123, "m": 0, "axis": 1, "cmd": 1, "spd": 3}, {"T": 112, "mode": 1},
    {"x": 1}, {"T": "105"}, {"T": True}, [], "{}",
])
def test_guard_blocks_everything_outside_allow_list(cmd):
    with pytest.raises(protocol.ProtocolError):
        protocol.guard(cmd)


def test_guard_blocks_nan_and_zero_speed_even_if_hand_built():
    with pytest.raises(protocol.ProtocolError):
        protocol.guard({"T": 101, "joint": 1, "rad": float("nan"), "spd": 10, "acc": 10})
    with pytest.raises(protocol.ProtocolError):
        protocol.guard({"T": 106, "cmd": 2.0, "spd": 0, "acc": 0})


def test_guard_encodes_compact_json():
    assert protocol.guard({"T": 105}) == '{"T":105}'


def test_parse_feedback_valid_and_invalid():
    raw = {"T": 1051, "x": 1, "y": 2, "z": 3, "tit": 0.1, "b": 0, "s": 0, "e": 1.57, "t": 0, "r": 0,
           "g": 3.1, "tB": 5, "tS": -2}
    fb = protocol.parse_feedback(raw)
    assert fb.x == 1 and fb.joints["gripper"] == 3.1 and fb.loads["base"] == 5
    assert protocol.parse_feedback({**raw, "T": 105}) is None
    assert protocol.parse_feedback({k: v for k, v in raw.items() if k != "e"}) is None
    assert protocol.parse_feedback({**raw, "x": float("inf")}) is None
    assert protocol.parse_feedback({**raw, "x": "1"}) is None
    assert protocol.parse_line("garbage") is None
    assert protocol.parse_line('{"T":1051') is None


# ------------------------------------------------------------------ http
class FakeResponse:
    def __init__(self, body, status=200):
        self.body, self.status = body, status

    def read(self, n):
        return self.body.encode()

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class FakeOpener:
    def __init__(self, bodies=None, fail=False):
        self.urls, self.bodies, self.fail = [], list(bodies or []), fail

    def open(self, url, timeout):
        self.urls.append(url)
        if self.fail:
            raise OSError("network unreachable")
        return FakeResponse(self.bodies.pop(0) if self.bodies else "")


FB = json.dumps({"T": 1051, "x": 1, "y": 2, "z": 3, "tit": 0, "b": 0, "s": 0, "e": 1.5, "t": 0,
                 "r": 0, "g": 3.0})


def test_http_url_is_encoded_and_only_105_replies_count_as_feedback():
    opener = FakeOpener([FB, FB])
    t = HttpTransport("192.168.4.1", opener=opener)
    got, msgs = [], []
    t.set_callbacks(lambda fb, raw, at: got.append(fb), msgs.append, lambda e: None)
    t.open()  # read-only feedback request
    assert opener.urls[0] == "http://192.168.4.1/js?json=%7B%22T%22%3A105%7D"
    assert len(got) == 1
    t.send(protocol.single_joint("base", 0.1, 100, 5))
    assert len(got) == 1, "a feedback-shaped reply to a motion command must not count as fresh telemetry"
    assert msgs and "1051" in msgs[0]


def test_http_failure_raises_transport_error():
    t = HttpTransport("192.168.4.1", opener=FakeOpener(fail=True))
    t.set_callbacks(lambda *a: None, lambda *a: None, lambda *a: None)
    with pytest.raises(TransportError):
        t.open()


def test_http_feedback_untrusted_by_default():
    assert HttpTransport("x").feedback_trusted is False
    assert HttpTransport("x", feedback_verified=True).feedback_trusted is True


# ------------------------------------------------------------- kinematics
def test_init_pose_matches_firmware_constants():
    p = kinematics.forward(kinematics.INIT_JOINTS)
    assert p.x == pytest.approx(30.0 + 144.49 + 171.67, abs=0.01)   # firmware initX
    assert p.y == pytest.approx(0.0, abs=1e-6)
    assert p.z == pytest.approx(236.82 - 13.69, abs=0.01)           # firmware initZ
    assert p.tilt == pytest.approx(0.0, abs=1e-9)


@pytest.mark.parametrize("x", [150, 250, 350])
@pytest.mark.parametrize("y", [-150, 0, 120])
@pytest.mark.parametrize("z", [-60, 80, 220])
@pytest.mark.parametrize("tilt", [0.0, 0.8, math.pi / 2])
def test_inverse_then_forward_round_trip(x, y, z, tilt):
    sol = kinematics.inverse(x, y, z, tilt)
    if sol is None:
        pytest.skip("unreachable")
    sol.update(roll=0.0, gripper=2.0)
    p = kinematics.forward(sol)
    assert (p.x, p.y, p.z, p.tilt) == pytest.approx((x, y, z, tilt), abs=1e-6)


def test_unreachable_target_returns_none():
    assert kinematics.inverse(2000, 0, 0, 0) is None


# ----------------------------------------------------------------- safety
@pytest.mark.parametrize("facing,direction,expected", [
    (0, "forward", (10, 0, 0)), (0, "left", (0, 10, 0)), (0, "right", (0, -10, 0)),
    (0, "backward", (-10, 0, 0)),
    (180, "forward", (-10, 0, 0)), (180, "left", (0, -10, 0)),
    (90, "forward", (0, 10, 0)), (90, "left", (-10, 0, 0)),
    (-90, "left", (10, 0, 0)), (0, "up", (0, 0, 10)), (180, "down", (0, 0, -10)),
])
def test_operator_frame_mapping(facing, direction, expected):
    assert safety.operator_to_robot(direction, 10, facing) == pytest.approx(expected, abs=1e-9)


def test_step_validation():
    with pytest.raises(safety.SafetyError):
        safety.check_step(0, 10, "mm")
    with pytest.raises(safety.SafetyError):
        safety.check_step(11, 10, "mm")
    with pytest.raises(safety.SafetyError):
        safety.check_step("5", 10, "mm")
    assert safety.check_step(10, 10, "mm") == 10


def test_clamp_jog_stops_at_limit_and_refuses_beyond():
    assert safety.clamp_jog(0.9, 0.2, -1, 1) == (1, True)
    with pytest.raises(safety.SafetyError):
        safety.clamp_jog(1.0, 0.1, -1, 1)
    assert safety.clamp_jog(1.0, -0.1, -1, 1) == (pytest.approx(0.9), False)


def test_workspace_check():
    ws = {"x_min": 0, "x_max": 100, "y_min": -50, "y_max": 50, "z_min": 0, "z_max": 100}
    safety.check_workspace(50, 0, 50, ws)
    with pytest.raises(safety.SafetyError) as e:
        safety.check_workspace(50, 0, -1, ws)
    assert e.value.code == "outside_workspace"
