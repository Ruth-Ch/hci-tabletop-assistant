"""
camera.py - webcam preview with optional YOLO boxes on top

Same approach that ended up working for us on the mac: grab single frames with
OpenCV (AVFoundation), let it warm up ~8s or the picture comes out dark, then
give frames to YOLO one at a time instead of using ultralytics' streaming.
Runs on its own threads so if the camera dies the controller keeps going.
The boxes are only drawn on the picture, they never move the arm.
"""

from __future__ import annotations

import os
import platform
import threading
import time
from datetime import datetime

try:
    import cv2
except ImportError:  # pragma: no cover - the controller still works without OpenCV
    cv2 = None


def _backend_flag(name: str):
    if cv2 is None:
        return None
    if name == "auto":
        system = platform.system()
        if system == "Darwin":
            return cv2.CAP_AVFOUNDATION
        if system == "Windows":
            return cv2.CAP_DSHOW   # usually faster to open external webcams such as the NexiGo N60
        return cv2.CAP_ANY
    return {"avfoundation": cv2.CAP_AVFOUNDATION, "dshow": cv2.CAP_DSHOW,
            "msmf": cv2.CAP_MSMF, "any": cv2.CAP_ANY}[name]


def label_band(box_top: int, text_h: int) -> tuple[int, int]:
    # label normally sits above the box. if the box touches the top of the picture
    # there's no room, so put it just inside the box instead (used to get cut off)
    h = text_h + 10
    if box_top - h >= 0:
        return box_top - h, box_top
    return box_top, box_top + h


class Detector:
    """Lazily loads YOLO on first use and runs it on the latest frame."""

    def __init__(self, model_path: str, conf: float):
        self.model_path = model_path
        self.conf = conf
        self.status = "off"
        self.error: str | None = None
        self.detections: list[dict] = []
        self.updated_at: float | None = None
        self._model = None
        self._lock = threading.Lock()
        self._busy = False

    def load(self) -> None:
        with self._lock:
            if self._model is not None or self.status == "loading":
                return
            self.status = "loading"
        try:
            from ultralytics import YOLO  # heavy import, only when enabled
            model = YOLO(self.model_path)
        except Exception as exc:
            with self._lock:
                self.status, self.error = "error", f"Detector unavailable: {exc}"
            return
        with self._lock:
            self._model, self.status, self.error = model, "ready", None

    def run(self, frame) -> None:
        if self._model is None or self._busy:
            return
        self._busy = True
        try:
            result = self._model.predict(frame, conf=self.conf, verbose=False)[0]
            found = []
            for box in result.boxes:
                x1, y1, x2, y2 = (int(v) for v in box.xyxy[0].tolist())
                found.append({"label": self._model.names[int(box.cls.item())],
                              "confidence": round(float(box.conf.item()), 3), "box": [x1, y1, x2, y2]})
            with self._lock:
                self.detections, self.updated_at = found, time.monotonic()
        except Exception as exc:
            with self._lock:
                self.status, self.error = "error", f"Detection failed: {exc}"
        finally:
            self._busy = False


class CameraManager:
    def __init__(self, config_store, screenshot_dir: str):
        self.config = config_store
        self.screenshot_dir = screenshot_dir
        self._lock = threading.Lock()
        self._frame = None
        self._frame_at: float | None = None
        self._thread: threading.Thread | None = None
        self._det_thread: threading.Thread | None = None
        self._stop = threading.Event()
        self.status = "off" if cv2 is not None else "unavailable"
        self.error: str | None = None if cv2 is not None else "OpenCV is not installed"
        self.index: int | None = None
        self.warmup_left = 0.0
        self.overlay = {"detections": False, "boxes": True, "confidence": True}
        self.detector: Detector | None = None
        self.fps = 0.0

    # ------------------------------------------------------------ lifecycle
    def start(self, index: int | None = None) -> None:
        if cv2 is None:
            raise RuntimeError("OpenCV is not installed")
        self.stop()
        cfg = self.config.section("camera")
        self.index = cfg["index"] if index is None else int(index)
        self._stop.clear()
        self.status, self.error = "starting", None
        self._thread = threading.Thread(target=self._capture_loop, args=(self.index, cfg),
                                        name="camera", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        t = self._thread
        if t and t.is_alive() and t is not threading.current_thread():
            t.join(timeout=3.0)
        self._thread = None
        with self._lock:
            self._frame = None
        if self.status not in ("unavailable",):
            self.status = "off"

    def _capture_loop(self, index: int, cfg: dict) -> None:
        cap = None
        try:
            cap = cv2.VideoCapture(index, _backend_flag(cfg["backend"]))
            if not cap.isOpened():
                self.status, self.error = "error", f"Camera {index} could not be opened"
                return
            cap.set(cv2.CAP_PROP_FRAME_WIDTH, cfg["width"])
            cap.set(cv2.CAP_PROP_FRAME_HEIGHT, cfg["height"])
            self.status = "warming_up"
            start = time.monotonic()
            while not self._stop.is_set() and time.monotonic() - start < cfg["warmup_s"]:
                ok, frame = cap.read()
                self.warmup_left = max(0.0, cfg["warmup_s"] - (time.monotonic() - start))
                if ok:
                    with self._lock:
                        self._frame, self._frame_at = frame, time.monotonic()
            self.status, self.warmup_left = "live", 0.0
            failures, frames, t0 = 0, 0, time.monotonic()
            while not self._stop.is_set():
                ok, frame = cap.read()
                if not ok:
                    failures += 1
                    if failures >= 30:
                        self.status, self.error = "error", "Camera stopped delivering frames"
                        return
                    time.sleep(0.03)
                    continue
                failures = 0
                frames += 1
                now = time.monotonic()
                if now - t0 >= 1.0:
                    self.fps, frames, t0 = round(frames / (now - t0), 1), 0, now
                with self._lock:
                    self._frame, self._frame_at = frame, now
        except Exception as exc:
            self.status, self.error = "error", f"Camera error: {exc}"
        finally:
            if cap is not None:
                cap.release()
            if self.status in ("live", "warming_up", "starting"):
                self.status = "off"

    # ------------------------------------------------------------ detection
    def set_overlay(self, detections: bool | None = None, boxes: bool | None = None,
                    confidence: bool | None = None) -> None:
        if boxes is not None:
            self.overlay["boxes"] = bool(boxes)
        if confidence is not None:
            self.overlay["confidence"] = bool(confidence)
        if detections is not None:
            self.overlay["detections"] = bool(detections)
            if detections:
                self._start_detector()
            elif self.detector:
                self.detector.detections = []   # so old boxes don't flash up next time

    @staticmethod
    def _find_model(path: str) -> str:
        # look for the weights in a few places. older saved settings still say
        # "../yolo11n.pt" from before we moved it into controller/models
        here = os.path.normpath(os.path.join(os.path.dirname(__file__), ".."))
        candidates = [path] if os.path.isabs(path) else [os.path.join(here, path)]
        candidates.append(os.path.join(here, "models", os.path.basename(path)))
        for c in candidates:
            if os.path.isfile(c):
                return os.path.normpath(c)
        # not on disk -> ultralytics downloads it by name (needs internet once)
        return os.path.basename(path)

    def _start_detector(self) -> None:
        cfg = self.config.section("camera")
        # make a new detector if there isn't one yet, or the last one failed
        # (so turning detection off and on again actually retries)
        if self.detector is None or self.detector.status == "error":
            self.detector = Detector(self._find_model(cfg["model_path"]), cfg["detect_conf"])
        if self._det_thread and self._det_thread.is_alive():
            return
        self._det_thread = threading.Thread(target=self._detect_loop, name="detector", daemon=True)
        self._det_thread.start()

    def _detect_loop(self) -> None:
        det = self.detector
        det.load()
        while self.overlay["detections"] and det.status == "ready":
            frame = self.latest_frame()
            if frame is not None:
                det.run(frame)
            time.sleep(0.2)   # at most ~5 detections per second keeps the laptop responsive

    # ---------------------------------------------------------------- frames
    def latest_frame(self):
        with self._lock:
            return None if self._frame is None else self._frame.copy()

    def render(self, frame):
        if not (self.overlay["detections"] and self.overlay["boxes"] and self.detector):
            return frame
        for d in self.detector.detections:
            x1, y1, x2, y2 = d["box"]
            cv2.rectangle(frame, (x1, y1), (x2, y2), (0, 200, 255), 2)
            label = d["label"] + (f" {d['confidence']:.0%}" if self.overlay["confidence"] else "")
            (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.6, 2)
            top, bottom = label_band(y1, th)
            cv2.rectangle(frame, (x1, top), (x1 + tw + 8, bottom), (0, 200, 255), -1)
            cv2.putText(frame, label, (x1 + 4, bottom - 6), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (20, 20, 20), 2)
        return frame

    def jpeg(self) -> bytes | None:
        frame = self.latest_frame()
        if frame is None:
            return None
        frame = self.render(frame)
        ok, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY,
                                               self.config.section("camera")["jpeg_quality"]])
        return buf.tobytes() if ok else None

    def mjpeg(self, max_fps: float = 15.0):
        boundary = b"--frame\r\n"
        interval = 1.0 / max_fps
        while self.status in ("starting", "warming_up", "live"):
            data = self.jpeg()
            if data:
                yield boundary + b"Content-Type: image/jpeg\r\n\r\n" + data + b"\r\n"
            time.sleep(interval)

    def screenshot(self, session_id: str | None = None) -> str:
        frame = self.latest_frame()
        if frame is None:
            raise RuntimeError("No camera image is available")
        frame = self.render(frame)
        os.makedirs(self.screenshot_dir, exist_ok=True)
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S_%f")[:-3]
        name = f"{session_id + '_' if session_id else ''}{stamp}.jpg"
        path = os.path.join(self.screenshot_dir, name)
        if not cv2.imwrite(path, frame):
            raise RuntimeError("Could not write the screenshot file")
        return name

    def snapshot(self) -> dict:
        det = self.detector
        return {
            "status": self.status, "error": self.error, "index": self.index,
            "warmup_left_s": round(self.warmup_left, 1), "fps": self.fps,
            "overlay": dict(self.overlay),
            "detector": {"status": det.status if det else "off", "error": det.error if det else None,
                         "count": len(det.detections) if det else 0},
        }

    @staticmethod
    def probe(max_index: int = 4) -> list[dict]:
        """Try to open camera indices 0..max_index. Only runs when the user asks."""
        if cv2 is None:
            return []
        found = []
        flag = _backend_flag("auto")
        for i in range(max_index + 1):
            cap = cv2.VideoCapture(i, flag)
            ok = cap.isOpened()
            if ok:
                found.append({"index": i, "label": f"Camera {i}"})
            cap.release()
        return found
