"""RoArm-M3 JSON protocol: command builders, outgoing-command guard, feedback parsing.

Everything here was checked against two sources (details in
controller/docs/FIRMWARE_NOTES.md):

* the public RoArm-M3 firmware source (github.com/EffectsMachine/roarm-m3,
  files json_cmd.h, uart_ctrl.h, RoArm-M3_module.h, http_server.h), and
* the official Python SDK (github.com/waveshareteam/waveshare_roarm_sdk).

The firmware installed on *your* arm may differ from that source. Every
behaviour below must still be confirmed during supervised commissioning.

Only a small allow-listed subset of commands can ever leave this application.
Commands that are deliberately NOT used, and why:

* T:0     "emergency stop" - releases torque on ALL servos for 10 s, then
          re-enables it. The arm drops. It is not a hold-in-place stop.
          Any JSON without a "T" key is also read as T:0 by the firmware.
* T:999   only clears a flag that the reviewed firmware never reads.
* T:1041  direct Cartesian goal - servos move at unlimited speed.
* T:104   blocking Cartesian interpolation; depends on hidden firmware state
          (stale roll "lastR") that can cause a sudden wrist-roll jump.
* T:123   continuous press-and-hold motion that only stops when a separate
          "stop" message arrives. Used by the manufacturer web page; a lost
          release event keeps the joint moving to its limit.
* T:210   torque off - the arm drops.
* T:112, T:107, T:108, T:109, T:502, T:503, T:5xx/6xx/4xx - servo
          calibration, PID, torque, Wi-Fi and flash settings.
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass, field
from typing import Any

# --- command identifiers (firmware json_cmd.h) --------------------------------
CMD_MOVE_INIT = 100
CMD_SINGLE_JOINT_RAD = 101
CMD_ALL_JOINTS_RAD = 102
CMD_FEEDBACK = 105
CMD_GRIPPER_RAD = 106
FEEDBACK_REPLY = 1051

# The only commands this application is allowed to transmit.
ALLOWED_COMMANDS: dict[int, str] = {
    CMD_FEEDBACK: "position feedback request",
    CMD_SINGLE_JOINT_RAD: "single joint (rad, speed-limited)",
    CMD_ALL_JOINTS_RAD: "all joints (rad, speed-limited)",
    CMD_GRIPPER_RAD: "gripper (rad, speed-limited)",
    CMD_MOVE_INIT: "move to firmware initial position",
}
MOTION_COMMANDS = {CMD_SINGLE_JOINT_RAD, CMD_ALL_JOINTS_RAD, CMD_GRIPPER_RAD, CMD_MOVE_INIT}


@dataclass(frozen=True)
class JointSpec:
    key: str           # our name
    joint_id: int      # firmware joint number for T:101
    feedback_key: str  # field in the T:1051 reply
    t102_key: str      # field in a T:102 command
    label: str
    description: str


# Joint numbering and directions come from firmware RoArm-M3_config.h and the
# comments in RoArm-M3_module.h. Directions are listed as "positive radians ->"
# and MUST be confirmed on the physical arm during commissioning.
JOINTS: tuple[JointSpec, ...] = (
    JointSpec("base", 1, "b", "base", "Base",
              "Turns the whole arm left or right around its vertical axis."),
    JointSpec("shoulder", 2, "s", "shoulder", "Shoulder",
              "Leans the upper arm forward/down or back/up."),
    JointSpec("elbow", 3, "e", "elbow", "Elbow",
              "Bends the forearm down or up."),
    JointSpec("wrist", 4, "t", "wrist", "Wrist tilt",
              "Tilts the gripper up or down (pitch)."),
    JointSpec("roll", 5, "r", "roll", "Wrist rotation",
              "Spins the gripper around its own axis (roll)."),
    JointSpec("gripper", 6, "g", "hand", "Gripper",
              "Opens (lower values) or closes (higher values) the jaws."),
)
JOINT_KEYS = tuple(j.key for j in JOINTS)
JOINT_BY_KEY = {j.key: j for j in JOINTS}

# Servo position counts: 4096 steps per revolution (ARM_SERVO_POS_RANGE).
STEPS_PER_RAD = 4096 / (2 * math.pi)


class ProtocolError(ValueError):
    """Raised when a command would violate the protocol guard."""


def _finite(name: str, value: Any) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ProtocolError(f"{name} must be a number")
    value = float(value)
    if not math.isfinite(value):
        raise ProtocolError(f"{name} must be finite")
    return value


def _speed(spd: Any, acc: Any) -> tuple[int, int]:
    # For the ST-series bus servos a speed or acceleration of 0 means
    # "no limit" (SDK convention, firmware passes the value straight to
    # SCServo WritePosEx). We never send 0.
    if isinstance(spd, bool) or not isinstance(spd, int) or not 1 <= spd <= 4096:
        raise ProtocolError("spd must be an integer from 1 to 4096 steps/s (0 means unlimited)")
    if isinstance(acc, bool) or not isinstance(acc, int) or not 1 <= acc <= 254:
        raise ProtocolError("acc must be an integer from 1 to 254 (0 means unlimited)")
    return spd, acc


# --- builders -------------------------------------------------------------------

def feedback_request() -> dict:
    return {"T": CMD_FEEDBACK}


def single_joint(joint_key: str, rad: float, spd: int, acc: int) -> dict:
    spec = JOINT_BY_KEY.get(joint_key)
    if spec is None:
        raise ProtocolError(f"unknown joint {joint_key!r}")
    rad = _finite("rad", rad)
    spd, acc = _speed(spd, acc)
    return {"T": CMD_SINGLE_JOINT_RAD, "joint": spec.joint_id, "rad": round(rad, 4),
            "spd": spd, "acc": acc}


def all_joints(joints: dict[str, float], spd: int, acc: int) -> dict:
    missing = [k for k in JOINT_KEYS if k not in joints]
    if missing:
        raise ProtocolError(f"missing joints: {', '.join(missing)}")
    spd, acc = _speed(spd, acc)
    cmd: dict[str, Any] = {"T": CMD_ALL_JOINTS_RAD}
    for spec in JOINTS:
        cmd[spec.t102_key] = round(_finite(spec.key, joints[spec.key]), 4)
    cmd["spd"] = spd
    cmd["acc"] = acc
    return cmd


def gripper(rad: float, spd: int, acc: int) -> dict:
    rad = _finite("cmd", rad)
    spd, acc = _speed(spd, acc)
    return {"T": CMD_GRIPPER_RAD, "cmd": round(rad, 4), "spd": spd, "acc": acc}


def move_init() -> dict:
    return {"T": CMD_MOVE_INIT}


def guard(cmd: dict) -> str:
    """Validate an outgoing command and return its compact JSON encoding.

    Every transport calls this before transmitting anything.
    """
    if not isinstance(cmd, dict):
        raise ProtocolError("command must be a JSON object")
    t = cmd.get("T")
    # A missing/zero "T" is interpreted by the firmware as T:0 (torque release).
    if isinstance(t, bool) or not isinstance(t, int):
        raise ProtocolError("command must contain an integer 'T'")
    if t not in ALLOWED_COMMANDS:
        raise ProtocolError(f"T:{t} is not permitted by this application")
    if t in (CMD_SINGLE_JOINT_RAD, CMD_ALL_JOINTS_RAD, CMD_GRIPPER_RAD):
        _speed(cmd.get("spd"), cmd.get("acc"))
    for key, value in cmd.items():
        if key != "T" and isinstance(value, float) and not math.isfinite(value):
            raise ProtocolError(f"{key} is not finite")
    return json.dumps(cmd, separators=(",", ":"))


# --- feedback --------------------------------------------------------------------

@dataclass
class Feedback:
    """One parsed T:1051 reply. Joint values are firmware radians."""
    x: float
    y: float
    z: float
    tilt: float                     # "tit": end-effector pitch, same frame as T:104 "t"
    joints: dict[str, float]
    loads: dict[str, float] = field(default_factory=dict)
    raw: dict = field(default_factory=dict)


def parse_feedback(obj: Any) -> Feedback | None:
    """Return Feedback for a valid T:1051 object, otherwise None."""
    if not isinstance(obj, dict) or obj.get("T") != FEEDBACK_REPLY:
        return None
    try:
        values = {k: obj[k] for k in ("x", "y", "z", "tit")}
        joints = {spec.key: obj[spec.feedback_key] for spec in JOINTS}
    except KeyError:
        return None
    for v in list(values.values()) + list(joints.values()):
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
            return None
    loads = {}
    for key, name in (("tB", "base"), ("tS", "shoulder"), ("tE", "elbow"),
                      ("tT", "wrist"), ("tR", "roll"), ("tG", "gripper")):
        v = obj.get(key)
        if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v):
            loads[name] = float(v)
    return Feedback(
        x=float(values["x"]), y=float(values["y"]), z=float(values["z"]),
        tilt=float(values["tit"]),
        joints={k: float(v) for k, v in joints.items()},
        loads=loads, raw=dict(obj),
    )


def parse_line(line: str) -> dict | None:
    """Parse one serial line or HTTP body into a JSON object (or None)."""
    line = line.strip()
    if not line.startswith("{"):
        return None
    try:
        obj = json.loads(line)
    except json.JSONDecodeError:
        return None
    return obj if isinstance(obj, dict) else None
