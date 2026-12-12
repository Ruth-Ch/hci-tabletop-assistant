"""
config_store.py - settings, saved to data/robot_config.json

Anything about the physical arm has a "verified" flag. It only becomes true when
one of us ticks it in Settings after checking on the real arm, and editing a
value flips it back to false. Until things are verified the real arm stays in
small-step mode (see capabilities() in robot_service).

None of these defaults were measured on our table except the gripper numbers.
"""

from __future__ import annotations

import copy
import json
import math
import os
import threading
from typing import Any

PI = math.pi

DEFAULTS: dict[str, Any] = {
    "version": 1,
    "connection": {
        "serial_port": "",
        "baud_rate": 115200,          # value used by our earlier arm.py and the SDK
        "http_host": "192.168.4.1",   # manufacturer default access-point address
        "http_timeout_s": 1.5,
    },
    "telemetry": {
        "poll_hz": 5.0,
        "stale_after_s": 1.0,
        # The SDK documents HTTP as "control only"; the reviewed firmware does
        # return T:1051 over HTTP. Treat HTTP feedback as untrusted until it
        # has been compared against USB serial feedback on the real arm.
        "http_feedback_verified": False,
    },
    "motion": {
        # Servo speed in steps/s (4096 steps per revolution) and acceleration
        # in units of 100 steps/s^2. Conservative software choices, NOT
        # measured limits. Firmware init uses 600 / 20.
        "joint_speed": 150,
        "joint_acc": 10,
        "gripper_speed": 300,
        "gripper_acc": 10,
        "reach_tolerance_deg": 2.0,
        "gripper_reach_tolerance_deg": 5.0,
        "timeout_margin_s": 2.0,
        "stop_sends_hold": False,
        "verified": False,
    },
    "cartesian": {
        "fine_steps_mm": [2, 5],
        "normal_steps_mm": [10, 20],
        "max_step_mm": 30,
        "max_joint_change_deg": 20,   # rejects IK solutions that jump
    },
    "joint_jog": {
        "fine_steps_deg": [0.5, 1, 2],
        "normal_steps_deg": [5, 10],
        "max_step_deg": 15,
    },
    "operator_frame": {
        # Direction the operator faces, measured as an angle in the robot's
        # top view (0 = operator stands behind the base looking along +x).
        "facing_deg": 0,
        # Firmware comments say positive wrist radians tilt the gripper DOWN
        # ("W+ DG" on the manufacturer page). Roll direction is unknown.
        "tilt_down_sign": 1,
        "roll_cw_sign": 1,
        "verified": False,
    },
    "workspace": {
        "x_min": 80.0, "x_max": 420.0,
        "y_min": -300.0, "y_max": 300.0,
        "z_min": -120.0, "z_max": 320.0,
        "verified": False,
        "source": "placeholder - NOT measured; measure and replace before hardware use",
    },
    "joint_limits": {
        # radians, firmware frame. Intersection of the firmware's internal
        # clamps and the SDK's documented ranges; gripper from our own
        # measurements. Not verified as collision-free on our table.
        "base": [-PI, PI],
        "shoulder": [-PI / 2, PI / 2],
        "elbow": [0.0, 2.9698],
        "wrist": [-PI / 2, PI / 2],
        "roll": [-PI, PI],
        "gripper": [1.09, 3.13],
        "verified": False,
        "source": "firmware clamps / SDK docs; gripper measured by team (open 1.09, empty-closed 3.13)",
    },
    "gripper": {
        "open_rad": 1.09,
        "grip_rad": 2.9,    # provisional gripping angle, not a safe default for every object
        "closed_rad": 3.13,
        "fine_step_deg": 3,
        "normal_step_deg": 10,
        "verified": False,
    },
    "presets": {
        "max_travel_mm": 150,
        "max_joint_travel_deg": 60,
    },
    "kinematics": {"crosscheck_tolerance_mm": 3.0},
    "camera": {
        "index": 0,
        "backend": "auto",
        "warmup_s": 8.0,
        "width": 1280,
        "height": 720,
        "jpeg_quality": 80,
        "model_path": "models/yolo11n.pt",
        "detect_conf": 0.35,
    },
    "research": {
        "conditions": [
            "Wizard of Oz - researcher operates arm",
            "Direct control - participant operates arm",
            "Manufacturer web interface (baseline)",
        ],
    },
}

JOINT_NAMES = ("base", "shoulder", "elbow", "wrist", "roll", "gripper")
VERIFIABLE = ("motion", "operator_frame", "workspace", "joint_limits", "gripper")


class ConfigError(ValueError):
    pass


def _num(section: str, key: str, value: Any, lo: float, hi: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ConfigError(f"{section}.{key} must be a number")
    if not lo <= value <= hi:
        raise ConfigError(f"{section}.{key} must be between {lo} and {hi}")
    return value


def _int(section: str, key: str, value: Any, lo: int, hi: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ConfigError(f"{section}.{key} must be an integer")
    if not lo <= value <= hi:
        raise ConfigError(f"{section}.{key} must be between {lo} and {hi}")
    return value


def _bool(section: str, key: str, value: Any) -> bool:
    if not isinstance(value, bool):
        raise ConfigError(f"{section}.{key} must be true or false")
    return value


def _steps(section: str, key: str, value: Any, hi: float) -> list[float]:
    if not isinstance(value, list) or not 1 <= len(value) <= 5:
        raise ConfigError(f"{section}.{key} must be a list of 1-5 numbers")
    return [_num(section, key, v, 0.1, hi) for v in value]


def validate_section(name: str, data: dict) -> dict:
    """Validate a full section and return a normalised copy."""
    if not isinstance(data, dict):
        raise ConfigError(f"{name} must be an object")
    d = copy.deepcopy(data)
    if name == "connection":
        port = d.get("serial_port", "")
        if not isinstance(port, str) or len(port) > 200:
            raise ConfigError("connection.serial_port must be text")
        _int(name, "baud_rate", d["baud_rate"], 1200, 2_000_000)
        host = d.get("http_host", "")
        if not isinstance(host, str) or not host or len(host) > 253 or any(c in host for c in "/?#@ "):
            raise ConfigError("connection.http_host must be a host name or IP address")
        _num(name, "http_timeout_s", d["http_timeout_s"], 0.2, 10)
    elif name == "telemetry":
        _num(name, "poll_hz", d["poll_hz"], 1, 20)
        _num(name, "stale_after_s", d["stale_after_s"], 0.2, 5)
        _bool(name, "http_feedback_verified", d["http_feedback_verified"])
    elif name == "motion":
        for k in ("joint_speed", "gripper_speed"):
            _int(name, k, d[k], 1, 600)       # cap at the firmware's own init speed
        for k in ("joint_acc", "gripper_acc"):
            _int(name, k, d[k], 1, 50)
        _num(name, "reach_tolerance_deg", d["reach_tolerance_deg"], 0.2, 10)
        _num(name, "gripper_reach_tolerance_deg", d["gripper_reach_tolerance_deg"], 0.5, 30)
        _num(name, "timeout_margin_s", d["timeout_margin_s"], 0.5, 10)
        _bool(name, "stop_sends_hold", d["stop_sends_hold"])
        _bool(name, "verified", d["verified"])
    elif name == "cartesian":
        mx = _num(name, "max_step_mm", d["max_step_mm"], 1, 50)
        _steps(name, "fine_steps_mm", d["fine_steps_mm"], mx)
        _steps(name, "normal_steps_mm", d["normal_steps_mm"], mx)
        _num(name, "max_joint_change_deg", d["max_joint_change_deg"], 1, 45)
    elif name == "joint_jog":
        mx = _num(name, "max_step_deg", d["max_step_deg"], 0.5, 30)
        _steps(name, "fine_steps_deg", d["fine_steps_deg"], mx)
        _steps(name, "normal_steps_deg", d["normal_steps_deg"], mx)
    elif name == "operator_frame":
        if d.get("facing_deg") not in (0, 90, 180, -90):
            raise ConfigError("operator_frame.facing_deg must be 0, 90, 180 or -90")
        for k in ("tilt_down_sign", "roll_cw_sign"):
            if d.get(k) not in (1, -1):
                raise ConfigError(f"operator_frame.{k} must be 1 or -1")
        _bool(name, "verified", d["verified"])
    elif name == "workspace":
        for axis in "xyz":
            lo = _num(name, f"{axis}_min", d[f"{axis}_min"], -700, 700)
            hi = _num(name, f"{axis}_max", d[f"{axis}_max"], -700, 700)
            if lo >= hi:
                raise ConfigError(f"workspace.{axis}_min must be less than {axis}_max")
        _bool(name, "verified", d["verified"])
    elif name == "joint_limits":
        for j in JOINT_NAMES:
            pair = d.get(j)
            if not isinstance(pair, list) or len(pair) != 2:
                raise ConfigError(f"joint_limits.{j} must be [min, max]")
            lo = _num(name, j, pair[0], -2 * PI, 2 * PI)
            hi = _num(name, j, pair[1], -2 * PI, 2 * PI)
            if lo >= hi:
                raise ConfigError(f"joint_limits.{j}: min must be less than max")
        g = d["gripper"]
        if g[0] < 1.07 or g[1] > 3.98:
            raise ConfigError("gripper limits must stay inside the firmware clamp 1.07-3.98 rad")
        _bool(name, "verified", d["verified"])
    elif name == "gripper":
        o = _num(name, "open_rad", d["open_rad"], 1.07, 3.98)
        g = _num(name, "grip_rad", d["grip_rad"], 1.07, 3.98)
        c = _num(name, "closed_rad", d["closed_rad"], 1.07, 3.98)
        if not o < g <= c:
            raise ConfigError("gripper values must satisfy open < grip <= closed")
        _num(name, "fine_step_deg", d["fine_step_deg"], 0.5, 20)
        _num(name, "normal_step_deg", d["normal_step_deg"], 1, 30)
        _bool(name, "verified", d["verified"])
    elif name == "presets":
        _num(name, "max_travel_mm", d["max_travel_mm"], 5, 400)
        _num(name, "max_joint_travel_deg", d["max_joint_travel_deg"], 1, 180)
    elif name == "kinematics":
        _num(name, "crosscheck_tolerance_mm", d["crosscheck_tolerance_mm"], 0.5, 20)
    elif name == "camera":
        _int(name, "index", d["index"], 0, 10)
        if d.get("backend") not in ("auto", "avfoundation", "dshow", "msmf", "any"):
            raise ConfigError("camera.backend must be auto, avfoundation, dshow, msmf or any")
        _num(name, "warmup_s", d["warmup_s"], 0, 30)
        _int(name, "width", d["width"], 160, 3840)
        _int(name, "height", d["height"], 120, 2160)
        _int(name, "jpeg_quality", d["jpeg_quality"], 30, 95)
        if not isinstance(d.get("model_path"), str):
            raise ConfigError("camera.model_path must be text")
        _num(name, "detect_conf", d["detect_conf"], 0.05, 0.95)
    elif name == "research":
        conds = d.get("conditions")
        if (not isinstance(conds, list) or not 1 <= len(conds) <= 12
                or not all(isinstance(c, str) and 0 < len(c.strip()) <= 80 for c in conds)):
            raise ConfigError("research.conditions must be 1-12 short labels")
        d["conditions"] = [c.strip() for c in conds]
    else:
        raise ConfigError(f"unknown section {name!r}")
    return d


class ConfigStore:
    def __init__(self, path: str | None):
        self.path = path
        self._lock = threading.RLock()
        self._data = copy.deepcopy(DEFAULTS)
        if path and os.path.exists(path):
            self._load()

    def _load(self) -> None:
        with open(self.path, encoding="utf-8") as f:
            stored = json.load(f)
        for name, default in DEFAULTS.items():
            if name == "version" or name not in stored:
                continue
            merged = copy.deepcopy(default)
            merged.update(stored[name])
            # old saved settings pointed at the model in the repo root, it lives in models/ now
            if name == "camera" and merged.get("model_path") == "../yolo11n.pt":
                merged["model_path"] = "models/yolo11n.pt"
            try:
                self._data[name] = validate_section(name, merged)
            except (ConfigError, KeyError) as exc:
                raise ConfigError(f"{self.path}: {exc}") from exc

    def _save(self) -> None:
        if not self.path:
            return
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self._data, f, indent=2)
        os.replace(tmp, self.path)

    def get(self) -> dict:
        with self._lock:
            return copy.deepcopy(self._data)

    def section(self, name: str) -> dict:
        with self._lock:
            return copy.deepcopy(self._data[name])

    def update(self, name: str, changes: dict) -> dict:
        """Apply a partial update. Changed physical values clear ``verified``."""
        if name not in DEFAULTS or name == "version":
            raise ConfigError(f"unknown section {name!r}")
        if not isinstance(changes, dict):
            raise ConfigError("changes must be an object")
        with self._lock:
            current = self._data[name]
            unknown = set(changes) - set(current)
            if unknown:
                raise ConfigError(f"unknown keys in {name}: {', '.join(sorted(unknown))}")
            merged = copy.deepcopy(current)
            merged.update(copy.deepcopy(changes))
            if name in VERIFIABLE and "verified" not in changes:
                value_changed = any(merged[k] != current[k] for k in changes if k != "verified")
                if value_changed:
                    merged["verified"] = False
            if name == "workspace" and any(k != "verified" for k in changes):
                merged["source"] = "entered by researcher"
            self._data[name] = validate_section(name, merged)
            self._save()
            return copy.deepcopy(self._data[name])

    def reset(self, name: str) -> dict:
        with self._lock:
            self._data[name] = copy.deepcopy(DEFAULTS[name])
            self._save()
            return copy.deepcopy(self._data[name])
