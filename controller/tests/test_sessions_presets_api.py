import csv
import io
import json

import pytest

from backend import camera as camera_mod
from backend.camera import CameraManager
from conftest import connect_sim, settle


# ------------------------------------------------------------- sessions
def start(client, pid="P07"):
    r = client.post("/api/session/start", json={"participant_id": pid, "condition": "Wizard of Oz"})
    assert r.status_code == 200, r.get_json()
    return r.get_json()["session_id"]


@pytest.mark.parametrize("pid", ["", "Jane Doe", "a" * 30, "x;y", "=cmd()"])
def test_participant_id_must_be_anonymous_code(client, pid):
    assert client.post("/api/session/start", json={"participant_id": pid, "condition": "c"}).status_code == 400


def test_full_session_flow_and_csv_export(client, robot, clock):
    sid = start(client)
    h = connect_sim(client, robot)
    client.post("/api/session/task/start", json={"label": "Fetch cup"})
    client.post("/api/move/cartesian", json={"direction": "up", "step_mm": 5, "method": "keyboard"}, headers=h)
    settle(robot, clock)
    client.post("/api/move/cartesian", json={"direction": "up", "step_mm": 999}, headers=h)   # rejected
    client.post("/api/stop", json={})
    client.post("/api/session/note", json={"text": "Participant unsure which way is left", "kind": "difficulty"})
    r = client.post("/api/session/task/end", json={"outcome": "success", "notes": "cup delivered"})
    task = r.get_json()
    assert task["interactions"] == 3          # sent + rejected + stop
    assert task["stop_events"] == 1
    assert task["simulated_commands"] == 1 and task["physical_commands"] == 0
    client.post("/api/session/end", json={})

    rows = list(csv.DictReader(io.StringIO(client.get(f"/api/sessions/{sid}/events.csv").get_data(as_text=True))))
    types = [r["event_type"] for r in rows]
    assert "task_started" in types and "movement_result" in types and "stop" in types
    sent = [r for r in rows if r["event_type"] == "command" and r["outcome"] == "sent"][0]
    assert sent["control_method"] == "keyboard" and sent["mode"] == "simulation"
    assert sent["participant_id"] == "P07" and sent["task_id"] == "T01"
    assert any(r["outcome"] == "rejected" for r in rows)
    reached = [r for r in rows if r["event_type"] == "movement_result"][0]
    assert reached["outcome"] == "reached"

    tasks = list(csv.DictReader(io.StringIO(client.get(f"/api/sessions/{sid}/tasks.csv").get_data(as_text=True))))
    assert tasks[0]["outcome"] == "success"
    assert "unsure" in tasks[0]["difficulties"]
    assert float(tasks[0]["duration_s"]) >= 0


def test_csv_cells_are_protected_against_formula_injection(client):
    sid = start(client)
    client.post("/api/session/note", json={"text": "=HYPERLINK(\"x\")"})
    client.post("/api/session/end", json={})
    text = client.get(f"/api/sessions/{sid}/events.csv").get_data(as_text=True)
    assert "'=HYPERLINK" in text


def test_cannot_start_two_sessions_or_tasks(client):
    start(client)
    assert client.post("/api/session/start", json={"participant_id": "P08", "condition": "c"}).status_code == 400
    client.post("/api/session/task/start", json={"label": "a"})
    assert client.post("/api/session/task/start", json={"label": "b"}).status_code == 400
    assert client.post("/api/session/task/end", json={"outcome": "great"}).status_code == 400


def test_unknown_session_export_is_rejected(client):
    assert client.get("/api/sessions/../../etc/events.csv").status_code in (400, 404)
    assert client.get("/api/sessions/S20990101-000000-abcd/events.csv").status_code == 400


# -------------------------------------------------------------- presets
def test_preset_capture_requires_fresh_feedback(client):
    assert client.post("/api/presets", json={"name": "Observe"}).status_code == 400


def test_preset_capture_replay_and_mode_separation(client, robot, clock):
    h = connect_sim(client, robot)
    p = client.post("/api/presets", json={"name": "Observe"}).get_json()
    assert p["mode"] == "simulation"
    client.post("/api/move/cartesian", json={"direction": "up", "step_mm": 20}, headers=h)
    settle(robot, clock)
    assert client.post(f"/api/presets/{p['id']}/go", json={}, headers=h).get_json()["error"] == "confirm_required"
    r = client.post(f"/api/presets/{p['id']}/go", json={"confirm": True}, headers=h)
    assert r.status_code == 200
    settle(robot, clock)
    assert robot.feedback.z == pytest.approx(p["pose"]["z"], abs=0.1)

    # A simulated preset can never drive real hardware.
    client.post("/api/disconnect", json={})
    client.post("/api/connect", json={"kind": "serial", "port": "/dev/fake"})
    robot.tick()
    assert client.post(f"/api/presets/{p['id']}/go", json={"confirm": True}, headers=h).get_json()["error"] == "mode_mismatch"


def test_preset_travel_limit(client, robot, clock, app):
    app.extensions["config_store"].update("presets", {"max_travel_mm": 10})
    h = connect_sim(client, robot)
    p = client.post("/api/presets", json={"name": "Here"}).get_json()
    client.post("/api/move/cartesian", json={"direction": "up", "step_mm": 20}, headers=h)
    settle(robot, clock)
    assert client.post(f"/api/presets/{p['id']}/go", json={"confirm": True}, headers=h).get_json()["error"] == "too_far"


def test_preset_edit_delete_export_import(client, robot):
    connect_sim(client, robot)
    p = client.post("/api/presets", json={"name": "Tray approach"}).get_json()
    assert client.post("/api/presets", json={"name": "tray approach"}).status_code == 400
    assert client.patch(f"/api/presets/{p['id']}", json={"name": "Tray"}).get_json()["name"] == "Tray"
    exported = json.loads(client.get("/api/presets/export").get_data(as_text=True))
    assert client.post("/api/presets/import", json=exported).get_json()["added"] == 1
    names = sorted(x["name"] for x in client.get("/api/presets").get_json()["presets"])
    assert names == ["Tray", "Tray (2)"]
    assert client.post("/api/presets/import", json={"presets": [{"name": "bad"}]}).status_code == 400
    assert client.delete(f"/api/presets/{p['id']}").status_code == 200


# ------------------------------------------------------------------ api
def test_non_json_posts_and_cross_origin_requests_are_refused(client):
    assert client.post("/api/stop", data="x", content_type="text/plain").status_code == 415
    r = client.post("/api/connect", json={"kind": "simulation"}, headers={"Origin": "http://evil.example"})
    assert r.status_code == 403


def test_config_edit_clears_verified_flag(client):
    client.put("/api/config/workspace", json={"verified": True})
    assert client.get("/api/config").get_json()["workspace"]["verified"] is True
    r = client.put("/api/config/workspace", json={"z_min": -40.0})
    assert r.get_json()["verified"] is False
    assert client.put("/api/config/workspace", json={"z_min": 500.0}).status_code == 400
    assert client.put("/api/config/workspace", json={"bogus": 1}).status_code == 400


def test_commissioning_requires_initials(client):
    r = client.post("/api/commissioning/item", json={"id": "supervision", "checked": True})
    assert r.status_code == 400
    r = client.post("/api/commissioning/item", json={"id": "supervision", "checked": True, "initials": "TN"})
    assert [i for i in r.get_json()["items"] if i["id"] == "supervision"][0]["by"] == "TN"


# --------------------------------------------------------------- camera
class FakeCap:
    def __init__(self, opened=True, frames=0):
        self.opened, self.frames = opened, frames

    def isOpened(self):
        return self.opened

    def set(self, *a):
        return True

    def read(self):
        if self.frames > 0:
            import numpy as np
            self.frames -= 1
            return True, np.zeros((48, 64, 3), dtype="uint8")
        return False, None

    def release(self):
        pass


def wait_for(cam, statuses, timeout=5):
    import time
    end = time.time() + timeout
    while time.time() < end and cam.status not in statuses:
        time.sleep(0.02)


def test_missing_camera_reports_error_without_blocking(client, app, monkeypatch):
    monkeypatch.setattr(camera_mod.cv2, "VideoCapture", lambda *a: FakeCap(opened=False))
    app.extensions["config_store"].update("camera", {"warmup_s": 0})
    client.post("/api/camera/start", json={"index": 3})
    cam = app.extensions["camera"]
    wait_for(cam, ("error",))
    assert cam.status == "error"
    state = client.get("/api/state").get_json()
    assert state["camera"]["status"] == "error"
    assert client.get("/api/camera/stream").status_code == 409
    assert client.post("/api/camera/screenshot", json={}).status_code == 409


def test_camera_that_stops_delivering_frames_fails_cleanly(client, app, monkeypatch, tmp_path):
    monkeypatch.setattr(camera_mod.cv2, "VideoCapture", lambda *a: FakeCap(opened=True, frames=3))
    app.extensions["config_store"].update("camera", {"warmup_s": 0})
    client.post("/api/camera/start", json={"index": 0})
    cam = app.extensions["camera"]
    wait_for(cam, ("error",))
    assert "stopped" in cam.error


def test_screenshot_saved_with_session_prefix(client, app, monkeypatch):
    monkeypatch.setattr(camera_mod.cv2, "VideoCapture", lambda *a: FakeCap(opened=True, frames=10 ** 6))
    app.extensions["config_store"].update("camera", {"warmup_s": 0})
    sid = start(client)
    client.post("/api/camera/start", json={"index": 0})
    cam = app.extensions["camera"]
    wait_for(cam, ("live",))
    import time
    time.sleep(0.1)
    r = client.post("/api/camera/screenshot", json={})
    assert r.status_code == 200 and r.get_json()["file"].startswith(sid)
    client.post("/api/camera/stop", json={})
    assert cam.status == "off"


def test_detector_failure_does_not_affect_camera(app):
    cam = CameraManager(app.extensions["config_store"], "/tmp")
    det = camera_mod.Detector("/nonexistent/model.pt", 0.5)
    import sys
    sys.modules["ultralytics"] = None          # force ImportError
    try:
        det.load()
    finally:
        del sys.modules["ultralytics"]
    assert det.status == "error"
    assert cam.status == "off"


def test_frontend_is_served_and_unknown_api_is_json(client):
    r = client.get("/")
    assert r.status_code in (200, 503)          # 503 only when the frontend has not been built
    if r.status_code == 200:
        assert b"<div id=\"root\">" in r.data
        assert client.get("/session/anything").status_code == 200   # SPA fallback
    r = client.get("/api/does-not-exist")
    assert r.status_code == 404 and r.get_json()["error"] == "not_found"


def test_preset_with_gripper_just_past_limit_is_clamped_not_refused(client, robot, clock, app):
    h = connect_sim(client, robot)
    p = client.post("/api/presets", json={"name": "Init pose"}).get_json()
    joints = dict(p["joints"], gripper=3.1416)          # as reported right after firmware INIT
    store = app.extensions["presets"]
    store._items[0]["joints"] = joints
    client.post("/api/move/cartesian", json={"direction": "up", "step_mm": 10}, headers=h)
    settle(robot, clock)
    r = client.post(f"/api/presets/{p['id']}/go", json={"confirm": True}, headers=h)
    assert r.status_code == 200, r.get_json()
    assert robot.history[0]["label"].startswith("Go to")
