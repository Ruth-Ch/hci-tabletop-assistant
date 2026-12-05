import math
import threading

import pytest

from backend import protocol
from conftest import claim, connect_sim, settle

MOTION = {100, 101, 102, 106}


def sent_types(transport):
    return [c["T"] for c in transport.sent]


# ------------------------------------------------------ startup / connect
def test_application_starts_disconnected_and_sends_nothing(client, robot, transports):
    state = client.get("/api/state").get_json()["robot"]
    assert state["connection"]["status"] == "disconnected"
    assert state["control_enabled"] is False
    assert transports == []


def test_connecting_and_enabling_never_moves_the_arm(client, robot, transports, clock):
    connect_sim(client, robot)
    for _ in range(10):
        clock.advance(0.3)
        robot.tick()
    assert set(sent_types(transports[0])) == {105}


def test_reconnect_after_disconnect_does_not_move_and_requires_reenable(client, robot, transports, clock):
    h = connect_sim(client, robot)
    client.post("/api/disconnect", json={})
    client.post("/api/connect", json={"kind": "simulation"})
    robot.tick()
    assert set(sent_types(transports[1])) == {105}
    assert robot.control_enabled is False
    r = client.post("/api/move/cartesian", json={"direction": "up", "step_mm": 5}, headers=h)
    assert r.status_code == 409


def test_enable_requires_fresh_feedback(client, robot, transports, clock):
    client.post("/api/connect", json={"kind": "simulation"})
    transports[0].silent = True
    robot.tick()
    h = claim(client)
    r = client.post("/api/control/enable", json={}, headers=h)
    assert r.get_json()["error"] == "no_feedback"


# ---------------------------------------------------------- command lock
def test_movement_requires_the_control_token(client, robot):
    connect_sim(client, robot)
    r = client.post("/api/move/cartesian", json={"direction": "up", "step_mm": 5})
    assert r.status_code == 423


def test_second_console_cannot_claim_without_takeover(client, robot):
    connect_sim(client, robot)
    r = client.post("/api/control/claim", json={"client_id": "console-2"})
    assert r.status_code == 423
    r = client.post("/api/control/claim", json={"client_id": "console-2", "takeover": True})
    assert r.status_code == 200
    assert robot.control_enabled is False, "takeover must disable control"


def test_one_movement_at_a_time(client, robot, transports):
    h = connect_sim(client, robot)
    r1 = client.post("/api/move/cartesian", json={"direction": "forward", "step_mm": 5}, headers=h)
    r2 = client.post("/api/move/joint", json={"joint": "base", "sign": 1, "step_deg": 1}, headers=h)
    assert r1.status_code == 200
    assert r2.get_json()["error"] == "busy"
    assert sent_types(transports[0]).count(102) == 1


def test_concurrent_requests_send_exactly_one_command(app, robot, transports):
    c = app.test_client()
    h = connect_sim(c, robot)
    results = []

    def go():
        results.append(app.test_client().post(
            "/api/move/cartesian", json={"direction": "up", "step_mm": 2}, headers=h).status_code)

    threads = [threading.Thread(target=go) for _ in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert results.count(200) == 1
    assert sum(1 for c in transports[0].sent if c["T"] in MOTION) == 1


# ------------------------------------------------------------ stop/latch
def test_stop_latches_and_blocks_until_acknowledged(client, robot, transports, clock):
    h = connect_sim(client, robot)
    client.post("/api/move/cartesian", json={"direction": "up", "step_mm": 5}, headers=h)
    assert client.post("/api/stop", json={}).get_json()["in_flight"] is True
    assert robot.busy is None
    r = client.post("/api/move/cartesian", json={"direction": "up", "step_mm": 5}, headers=h)
    assert r.status_code == 409
    assert client.post("/api/latch/reset", json={}, headers=h).status_code == 409   # no ack
    assert client.post("/api/latch/reset", json={"acknowledged": True}, headers=h).status_code == 200
    clock.advance(0.3)
    robot.tick()
    assert client.post("/api/move/cartesian", json={"direction": "up", "step_mm": 5},
                       headers=h).status_code == 200


def test_stop_never_homes_or_releases_torque(client, robot, transports):
    h = connect_sim(client, robot)
    client.post("/api/move/cartesian", json={"direction": "up", "step_mm": 5}, headers=h)
    client.post("/api/stop", json={})
    client.post("/api/stop", json={})
    assert not {0, 100, 210, 999} & set(sent_types(transports[0]))


def test_stop_works_without_a_control_token(client, robot):
    connect_sim(client, robot)
    assert client.post("/api/stop", json={}).status_code == 200
    assert robot.latch["kind"] == "stop"


def test_command_racing_a_stop_is_discarded(client, robot, transports):
    """A request that passed its checks before STOP must not be transmitted after it."""
    h = connect_sim(client, robot)
    original = robot._preflight

    def preflight_then_stop(*a, **kw):
        result = original(*a, **kw)
        robot.stop("operator")          # stop lands between the checks and the send
        return result

    robot._preflight = preflight_then_stop
    r = client.post("/api/move/cartesian", json={"direction": "up", "step_mm": 5}, headers=h)
    assert r.status_code == 409
    assert 102 not in sent_types(transports[0])


def test_optional_hold_on_stop_sends_measured_position(client, robot, transports, app):
    app.extensions["config_store"].update("motion", {"stop_sends_hold": True})
    connect_sim(client, robot)
    client.post("/api/stop", json={})
    last = transports[0].sent[-1]
    assert last["T"] == 102
    assert last["elbow"] == pytest.approx(math.pi / 2, abs=1e-3)


# --------------------------------------------------- feedback & failures
def test_movement_refused_when_feedback_is_stale(client, robot, transports, clock):
    h = connect_sim(client, robot)
    transports[0].silent = True
    clock.advance(2.0)
    robot.tick()
    r = client.post("/api/move/cartesian", json={"direction": "up", "step_mm": 5}, headers=h)
    assert "feedback" in r.get_json()["message"].lower()


def test_feedback_loss_during_motion_latches_fault(client, robot, transports, clock):
    h = connect_sim(client, robot)
    transports[0].instant = False
    client.post("/api/move/cartesian", json={"direction": "up", "step_mm": 5}, headers=h)
    transports[0].silent = True
    clock.advance(1.5)
    robot.tick()
    assert robot.latch["kind"] == "fault"
    assert robot.control_enabled is False
    assert robot.history[0]["outcome"] == "fault"


def test_connection_failure_latches_fault_and_does_not_reconnect(client, robot, transports, clock):
    h = connect_sim(client, robot)
    transports[0].fail_sends = True
    clock.advance(0.3)
    robot.tick()
    state = robot.snapshot()
    assert state["connection"]["status"] == "lost"
    assert state["latch"]["kind"] == "fault"
    assert state["control_enabled"] is False
    clock.advance(5)
    robot.tick()
    assert len(transports) == 1, "the service must never reconnect on its own"
    r = client.post("/api/move/cartesian", json={"direction": "up", "step_mm": 5}, headers=h)
    assert r.status_code == 409


def test_send_failure_is_reported_not_ignored(client, robot, transports):
    h = connect_sim(client, robot)
    transports[0].fail_sends = True
    r = client.post("/api/move/cartesian", json={"direction": "up", "step_mm": 5}, headers=h)
    assert r.get_json()["error"] == "comm_error"
    assert robot.history[0]["outcome"] == "failed"
    assert robot.errors


def test_reply_alone_is_not_treated_as_completion(client, robot, transports, clock):
    h = connect_sim(client, robot)
    transports[0].instant = False
    r = client.post("/api/move/cartesian", json={"direction": "forward", "step_mm": 10}, headers=h)
    assert r.get_json()["status"] == "sent"
    assert robot.history[0]["outcome"] == "sent"
    settle(robot, clock)
    assert robot.history[0]["outcome"] == "reached"


def test_unconfirmed_move_times_out_without_fault(client, robot, transports, clock):
    h = connect_sim(client, robot)
    real = transports[0]._set_goal
    transports[0]._set_goal = lambda *a, **k: None    # the arm ignores the command
    client.post("/api/move/cartesian", json={"direction": "forward", "step_mm": 10}, headers=h)
    settle(robot, clock, steps=80)
    transports[0]._set_goal = real
    assert robot.history[0]["outcome"] == "not_confirmed"
    assert robot.latch is None


# -------------------------------------------------------------- bounds
def test_cartesian_step_moves_expected_amount(client, robot, transports, clock):
    h = connect_sim(client, robot)
    x0 = robot.feedback.x
    client.post("/api/move/cartesian", json={"direction": "forward", "step_mm": 10}, headers=h)
    settle(robot, clock)
    assert robot.feedback.x == pytest.approx(x0 + 10, abs=0.05)


def test_workspace_boundary_enforced(client, robot, app, clock):
    app.extensions["config_store"].update("workspace", {"x_max": 350.0})
    h = connect_sim(client, robot)
    r = client.post("/api/move/cartesian", json={"direction": "forward", "step_mm": 10}, headers=h)
    assert r.get_json()["error"] == "outside_workspace"


def test_step_size_limit_enforced(client, robot):
    h = connect_sim(client, robot)
    r = client.post("/api/move/cartesian", json={"direction": "up", "step_mm": 500}, headers=h)
    assert r.get_json()["error"] == "step_too_large"


@pytest.mark.parametrize("payload", [
    {"direction": "sideways", "step_mm": 5}, {"direction": "up", "step_mm": "5"},
    {"direction": "up", "step_mm": -5}, {"direction": "up"}, {"direction": "up", "step_mm": float("nan")},
])
def test_invalid_cartesian_input(client, robot, payload):
    h = connect_sim(client, robot)
    assert client.post("/api/move/cartesian", json=payload, headers=h).status_code in (400, 409)


def test_joint_jog_clamps_at_configured_limit(client, robot, transports, clock, app):
    app.extensions["config_store"].update("joint_limits", {"base": [-0.05, 0.05]})
    h = connect_sim(client, robot)
    r = client.post("/api/move/joint", json={"joint": "base", "sign": 1, "step_deg": 10}, headers=h)
    assert "limit" in r.get_json()["label"]
    assert transports[0].sent[-1]["rad"] == pytest.approx(0.05)
    settle(robot, clock)
    r = client.post("/api/move/joint", json={"joint": "base", "sign": 1, "step_deg": 1}, headers=h)
    assert r.get_json()["error"] == "at_limit"


def test_invalid_joint_input(client, robot):
    h = connect_sim(client, robot)
    for p in ({"joint": "neck", "sign": 1, "step_deg": 1}, {"joint": "base", "sign": 2, "step_deg": 1},
              {"joint": "gripper", "sign": 1, "step_deg": 1}):
        assert client.post("/api/move/joint", json=p, headers=h).status_code == 409


def test_gripper_uses_configured_values_and_never_unlimited_speed(client, robot, transports, clock):
    h = connect_sim(client, robot)
    client.post("/api/move/gripper", json={"action": "grip"}, headers=h)
    cmd = transports[0].sent[-1]
    assert cmd == {"T": 106, "cmd": 2.9, "spd": 300, "acc": 10}


def test_orientation_maps_to_wrist_and_roll(client, robot, transports, clock):
    h = connect_sim(client, robot)
    client.post("/api/move/orientation", json={"action": "tilt_down", "step_deg": 5}, headers=h)
    cmd = transports[0].sent[-1]
    assert cmd["T"] == 101 and cmd["joint"] == 4 and cmd["rad"] == pytest.approx(math.radians(5), abs=1e-4)
    settle(robot, clock)
    client.post("/api/move/orientation", json={"action": "rotate_ccw", "step_deg": 5}, headers=h)
    cmd = transports[0].sent[-1]
    assert cmd["joint"] == 5 and cmd["rad"] < 0


def test_kinematic_mismatch_disables_cartesian(client, robot, transports, clock):
    h = connect_sim(client, robot)
    real = transports[0].feedback_object
    transports[0].feedback_object = lambda: {**real(), "x": real()["x"] + 25}
    clock.advance(0.3)
    robot.tick()
    caps = robot.capabilities()
    assert caps["cartesian"]["allowed"] is False
    assert caps["joint"]["allowed"] is True


# ------------------------------------------------------ hardware gating
def connect_hw(client, robot):
    client.post("/api/connect", json={"kind": "serial", "port": "/dev/fake"})
    robot.tick()
    return claim(client)


def tick_safety_items(client):
    for item in ("supervision", "workspace_clear", "single_controller", "rotation_incident"):
        client.post("/api/commissioning/item", json={"id": item, "checked": True, "initials": "AB"})


def test_hardware_requires_commissioning_and_controller_ack(client, robot):
    h = connect_hw(client, robot)
    r = client.post("/api/control/enable", json={"ack_single_controller": True}, headers=h)
    assert r.get_json()["error"] == "commissioning"
    tick_safety_items(client)
    r = client.post("/api/control/enable", json={}, headers=h)
    assert r.get_json()["error"] == "ack_required"
    r = client.post("/api/control/enable", json={"ack_single_controller": True}, headers=h)
    assert r.status_code == 200


def test_restricted_hardware_mode_limits_steps_and_blocks_presets(client, robot):
    h = connect_hw(client, robot)
    tick_safety_items(client)
    client.post("/api/control/enable", json={"ack_single_controller": True}, headers=h)
    caps = robot.capabilities()
    assert caps["restricted"] is True
    assert caps["max_cartesian_step_mm"] == 2
    assert caps["presets"]["allowed"] is False and caps["init"]["allowed"] is False
    r = client.post("/api/move/cartesian", json={"direction": "up", "step_mm": 10}, headers=h)
    assert r.get_json()["error"] == "step_too_large"
    r = client.post("/api/move/gripper", json={"action": "open"}, headers=h)
    assert r.get_json()["error"] == "restricted"
    assert client.post("/api/move/cartesian", json={"direction": "up", "step_mm": 2},
                       headers=h).status_code == 200


def test_untrusted_http_feedback_blocks_control(client, robot):
    client.post("/api/connect", json={"kind": "http", "host": "192.168.4.1"})
    robot.tick()
    h = claim(client)
    r = client.post("/api/control/enable", json={"ack_single_controller": True}, headers=h)
    assert r.get_json()["error"] == "feedback_untrusted"


def test_config_changes_refused_while_physical_control_enabled(client, robot):
    h = connect_hw(client, robot)
    tick_safety_items(client)
    client.post("/api/control/enable", json={"ack_single_controller": True}, headers=h)
    r = client.put("/api/config/workspace", json={"z_min": -50.0})
    assert r.status_code == 409


def test_abandoned_console_loses_control(client, robot, clock):
    connect_sim(client, robot)
    assert robot.control_enabled
    clock.advance(11)
    robot.tick()
    assert robot.control_enabled is False
    assert robot.owner is None


def test_init_requires_confirmation(client, robot, transports):
    h = connect_sim(client, robot)
    assert client.post("/api/move/init", json={}, headers=h).get_json()["error"] == "confirm_required"
    assert 100 not in sent_types(transports[0])
    assert client.post("/api/move/init", json={"confirm": True}, headers=h).status_code == 200
    assert transports[0].sent[-1] == protocol.move_init()
