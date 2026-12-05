"""Simulated RoArm-M3 for development, demonstrations and automated tests.

The simulation applies the same commands the real arm receives (T:100, T:101,
T:102, T:106) and moves each joint toward its goal at the commanded servo
speed. Feedback is produced with the firmware's own forward kinematics, so the
visualisation and Cartesian logic behave like the real link.

It is a model, not a measurement: the UI labels everything from this
transport as SIMULATED.
"""

from __future__ import annotations

import json
import math
import threading
import time

from .. import kinematics, protocol
from .base import Transport, TransportError

FIRMWARE_CLAMP = {
    "base": (-math.pi, math.pi), "shoulder": (-math.pi / 2, math.pi / 2),
    "elbow": (-0.785, 2.9698), "wrist": (-math.pi / 2, math.pi / 2),
    # Upper gripper value: the jaws touch at ~3.13 rad (team measurement), so
    # the simulated jaws stop there even though the firmware allows 3.98.
    "roll": (-math.pi, math.pi), "gripper": (1.074, 3.13),
}
INIT_SPEED = 600


class MockTransport(Transport):
    kind = "simulation"
    physical = False

    def __init__(self, clock=time.monotonic, instant: bool = False, feedback_trusted: bool = True):
        super().__init__()
        self._clock = clock
        self.instant = instant
        self._trusted = feedback_trusted
        self.joints = dict(kinematics.INIT_JOINTS, gripper=FIRMWARE_CLAMP["gripper"][1])
        self.goal = dict(self.joints)
        self.speed = {k: 0.0 for k in self.joints}   # rad/s
        self._last = clock()
        self._lock = threading.Lock()
        self.is_open = False
        self.sent: list[dict] = []
        # fault injection for tests
        self.fail_sends = False
        self.silent = False          # stop producing feedback
        self.latency_s = 0.0

    @property
    def feedback_trusted(self) -> bool:
        return self._trusted

    def open(self) -> None:
        self.is_open = True
        self._last = self._clock()

    def close(self) -> None:
        self.is_open = False

    def _advance(self) -> None:
        now = self._clock()
        dt = max(0.0, now - self._last)
        self._last = now
        for k, goal in self.goal.items():
            if self.instant:
                self.joints[k] = goal
                continue
            delta = goal - self.joints[k]
            step = self.speed[k] * dt
            self.joints[k] = goal if abs(delta) <= step else self.joints[k] + math.copysign(step, delta)

    def _set_goal(self, key: str, rad: float, spd: int) -> None:
        lo, hi = FIRMWARE_CLAMP[key]
        self.goal[key] = min(hi, max(lo, rad))
        self.speed[key] = spd / protocol.STEPS_PER_RAD

    def feedback_object(self) -> dict:
        pose = kinematics.forward(self.joints)
        return {"T": 1051, "x": round(pose.x, 3), "y": round(pose.y, 3), "z": round(pose.z, 3),
                "tit": round(pose.tilt, 4),
                "b": self.joints["base"], "s": self.joints["shoulder"], "e": self.joints["elbow"],
                "t": self.joints["wrist"], "r": self.joints["roll"], "g": self.joints["gripper"],
                "tB": 0, "tS": 0, "tE": 0, "tT": 0, "tR": 0, "tG": 0}

    def _transmit(self, encoded: str) -> str | None:
        if not self.is_open:
            raise TransportError("Simulation is not connected")
        if self.fail_sends:
            raise TransportError("Simulated communication failure")
        if self.latency_s:
            time.sleep(self.latency_s)
        cmd = protocol.parse_line(encoded)
        with self._lock:
            self._advance()
            self.sent.append(cmd)
            t = cmd["T"]
            if t == protocol.CMD_FEEDBACK:
                if self.silent:
                    return None
                line = json.dumps(self.feedback_object())
                self._emit_line(line, self._clock())
                return line
            if t == protocol.CMD_SINGLE_JOINT_RAD:
                key = next(j.key for j in protocol.JOINTS if j.joint_id == cmd["joint"])
                self._set_goal(key, cmd["rad"], cmd["spd"])
            elif t == protocol.CMD_ALL_JOINTS_RAD:
                for spec in protocol.JOINTS:
                    self._set_goal(spec.key, cmd[spec.t102_key], cmd["spd"])
            elif t == protocol.CMD_GRIPPER_RAD:
                self._set_goal("gripper", cmd["cmd"], cmd["spd"])
            elif t == protocol.CMD_MOVE_INIT:
                for k, v in kinematics.INIT_JOINTS.items():
                    self._set_goal(k, v, INIT_SPEED)
        return None

    def describe(self) -> dict:
        d = super().describe()
        d.update(note="Simulated arm - no hardware is connected")
        return d
