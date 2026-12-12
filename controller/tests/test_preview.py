"""preview = "where would this press go". must use the same checks as a real move
and must never send anything to the arm."""

import pytest

from conftest import connect_sim

MOTION = {100, 101, 102, 106}


def motion_sent(transport):
    return [c for c in transport.sent if c["T"] in MOTION]


def test_preview_never_sends_a_motion_command(client, robot, transports):
    connect_sim(client, robot)
    for kind, body in [("cartesian", {"direction": "forward", "step_mm": 10}),
                       ("cartesian", {"direction": "down", "step_mm": 500}),
                       ("joint", {"joint": "base", "sign": 1, "step_deg": 5}),
                       ("orientation", {"action": "tilt_down", "step_deg": 5}),
                       ("gripper", {"action": "open"}),
                       ("gripper", {"action": "close_step", "step_deg": 3})]:
        r = client.post(f"/api/preview/{kind}", json=body)
        assert r.status_code == 200, (kind, r.get_json())
    assert motion_sent(transports[0]) == []


def test_preview_matches_what_the_real_move_does(client, robot, transports, clock):
    from conftest import settle
    h = connect_sim(client, robot)
    pv = client.post("/api/preview/cartesian", json={"direction": "forward", "step_mm": 10}).get_json()
    assert pv["ok"] and pv["distance_mm"] == pytest.approx(10, abs=0.1)
    client.post("/api/move/cartesian", json={"direction": "forward", "step_mm": 10}, headers=h)
    settle(robot, clock)
    assert robot.feedback.x == pytest.approx(pv["pose"]["x"], abs=0.1)


def test_preview_of_out_of_bounds_step_gives_reason_and_target(client, robot, app):
    app.extensions["config_store"].update("workspace", {"x_max": 350.0})
    connect_sim(client, robot)
    pv = client.post("/api/preview/cartesian", json={"direction": "forward", "step_mm": 10}).get_json()
    assert pv["ok"] is False and "outside the configured workspace" in pv["reason"]
    assert pv["pose"]["x"] > 350          # the refused target is still drawn
    assert pv["state_only"] is False


def test_preview_with_control_off_shows_target_and_state_reason(client, robot):
    connect_sim(client, robot, enable=False)
    pv = client.post("/api/preview/cartesian", json={"direction": "up", "step_mm": 10}).get_json()
    assert pv["ok"] is False and pv["state_only"] is True
    assert pv["pose"] is not None


def test_preview_without_feedback_and_bad_input(client, robot):
    pv = client.post("/api/preview/cartesian", json={"direction": "up", "step_mm": 10}).get_json()
    assert pv["ok"] is False and pv["pose"] is None
    connect_sim(client, robot)
    assert client.post("/api/preview/teleport", json={}).status_code == 409
    pv = client.post("/api/preview/cartesian", json={"direction": "sideways", "step_mm": 10}).get_json()
    assert pv["ok"] is False


def test_preview_of_saved_position(client, robot):
    connect_sim(client, robot)
    p = client.post("/api/presets", json={"name": "Here"}).get_json()
    pv = client.post("/api/preview/preset", json={"id": p["id"]}).get_json()
    assert pv["ok"] and pv["distance_mm"] == pytest.approx(0, abs=0.5)
