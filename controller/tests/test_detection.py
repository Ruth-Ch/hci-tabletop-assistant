"""object detection overlay - runs YOLO on ultralytics' sample bus image through a fake camera.
skipped if ultralytics or the weights aren't installed."""

import json
import os
import time

import pytest

from backend import camera as camera_mod
from backend.camera import CameraManager
from backend.config_store import ConfigStore

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def test_old_model_path_in_saved_settings_gets_fixed(tmp_path):
    path = tmp_path / "robot_config.json"
    path.write_text(json.dumps({"camera": {"model_path": "../yolo11n.pt"}}))
    assert ConfigStore(str(path)).section("camera")["model_path"] == "models/yolo11n.pt"


def test_find_model_falls_back_to_models_folder_then_download_name():
    found = CameraManager._find_model("../yolo11n.pt")
    if os.path.isfile(os.path.join(HERE, "models", "yolo11n.pt")):
        assert found == os.path.join(HERE, "models", "yolo11n.pt")
    assert CameraManager._find_model("does/not/exist/abc.pt") == "abc.pt"


def test_detection_end_to_end_with_sample_image(app, client, monkeypatch):
    ultralytics = pytest.importorskip("ultralytics")
    if not os.path.isfile(os.path.join(HERE, "models", "yolo11n.pt")):
        pytest.skip("yolo weights not downloaded")
    import cv2
    bus = cv2.imread(os.path.join(os.path.dirname(ultralytics.__file__), "assets", "bus.jpg"))

    class FakeCap:
        def isOpened(self): return True
        def set(self, *a): return True
        def read(self):
            time.sleep(0.03)
            return True, bus.copy()
        def release(self): pass

    monkeypatch.setattr(camera_mod.cv2, "VideoCapture", lambda *a: FakeCap())
    app.extensions["config_store"].update("camera", {"warmup_s": 0})
    cam = app.extensions["camera"]
    try:
        client.post("/api/camera/start", json={"index": 0})
        client.post("/api/camera/overlay", json={"detections": True})
        deadline = time.time() + 60
        while time.time() < deadline and not (cam.detector and cam.detector.detections):
            time.sleep(0.2)
        state = client.get("/api/state").get_json()["camera"]
        assert state["detector"]["status"] == "ready"
        labels = {d["label"] for d in cam.detector.detections}
        assert {"bus", "person"} <= labels
        # boxes end up in the jpeg the browser gets
        assert client.get("/api/camera/frame.jpg").status_code == 200
        # turning it off clears the old boxes
        client.post("/api/camera/overlay", json={"detections": False})
        assert cam.detector.detections == []
    finally:
        client.post("/api/camera/overlay", json={"detections": False})
        cam.stop()


def test_label_goes_inside_the_box_when_it_touches_the_top():
    from backend.camera import label_band
    assert label_band(100, 14) == (76, 100)      # room above: label above the box
    top, bottom = label_band(3, 14)
    assert top >= 0 and bottom > top             # no room: label inside, nothing cut off
