"""End-to-end test of the real SerialTransport through a pseudo-terminal.

A tiny firmware stand-in on the other end of the pty speaks the RoArm-M3 line
protocol: it streams T:1051 feedback (like InfoPrint=2), answers T:105, and
applies T:101/T:102/T:106 goals. This exercises the actual serial code path
(port open with DTR/RTS low, background reader, line framing, writes) without
any hardware. It does not prove the real firmware behaves the same way.
"""

import json
import os
import sys
import tty
import threading
import time

import pytest

from backend import kinematics
from backend.commissioning import Commissioning
from backend.config_store import ConfigStore
from backend.robot_service import RobotService

pytestmark = pytest.mark.skipif(sys.platform.startswith("win"), reason="pty is POSIX-only")


class FirmwareStandIn:
    def __init__(self):
        self.master, self.slave = os.openpty()
        tty.setraw(self.slave)       # no echo / line editing, like a real UART
        self.port = os.ttyname(self.slave)
        self.joints = dict(kinematics.INIT_JOINTS, gripper=3.13)
        self.received = []
        self.running = True
        threading.Thread(target=self._reader, daemon=True).start()
        threading.Thread(target=self._streamer, daemon=True).start()

    def _feedback(self):
        p = kinematics.forward(self.joints)
        j = self.joints
        return {"T": 1051, "x": p.x, "y": p.y, "z": p.z, "tit": p.tilt, "b": j["base"], "s": j["shoulder"],
                "e": j["elbow"], "t": j["wrist"], "r": j["roll"], "g": j["gripper"], "tB": 0, "tS": 0}

    def _write(self, obj):
        os.write(self.master, (json.dumps(obj) + "\r\n").encode())

    def _streamer(self):
        os.write(self.master, b"boot text that is not JSON\r\n")
        while self.running:
            self._write(self._feedback())
            time.sleep(0.05)

    def _reader(self):
        buf = b""
        while self.running:
            try:
                chunk = os.read(self.master, 1024)
            except OSError:
                return
            if not chunk:
                return
            buf += chunk
            while b"\n" in buf:
                line, buf = buf.split(b"\n", 1)
                try:
                    cmd = json.loads(line)
                except ValueError:
                    continue
                self.received.append(cmd)
                if cmd["T"] == 105:
                    self._write(self._feedback())
                elif cmd["T"] == 101:
                    key = ["base", "shoulder", "elbow", "wrist", "roll", "gripper"][cmd["joint"] - 1]
                    self.joints[key] = cmd["rad"]
                elif cmd["T"] == 102:
                    for k, f in (("base", "base"), ("shoulder", "shoulder"), ("elbow", "elbow"),
                                 ("wrist", "wrist"), ("roll", "roll"), ("gripper", "hand")):
                        self.joints[k] = cmd[f]


def test_serial_link_end_to_end(tmp_path):
    fw = FirmwareStandIn()
    com = Commissioning(str(tmp_path / "c.json"))
    for item in ("supervision", "workspace_clear", "single_controller", "rotation_incident"):
        com.set_item(item, True, "TS")
    robot = RobotService(ConfigStore(None), com, background=True)
    try:
        robot.connect("serial", {"port": fw.port})
        deadline = time.time() + 3
        while time.time() < deadline and not robot._fresh():
            time.sleep(0.02)
        snap = robot.snapshot()
        assert snap["telemetry"]["fresh"] and snap["telemetry"]["source"] == "measured"
        assert snap["kinematics_check"]["ok"] is True
        assert not any(c["T"] != 105 for c in fw.received), "connecting must only read"

        token = robot.claim("console-1")
        robot.enable_control(token, ack_single_controller=True)
        assert robot.capabilities()["restricted"] is True       # commissioning mode
        robot.move_joint(token, "base", 1, 0.5)
        deadline = time.time() + 2
        while time.time() < deadline and not any(c["T"] == 101 for c in fw.received):
            time.sleep(0.01)
        sent = [c for c in fw.received if c["T"] == 101]
        assert sent and sent[-1]["joint"] == 1 and sent[-1]["spd"] == 150 and sent[-1]["acc"] == 10
        deadline = time.time() + 3
        while time.time() < deadline and robot.busy:
            time.sleep(0.02)
        assert robot.history[0]["outcome"] == "reached"

        robot.move_cartesian(token, "up", 2)
        deadline = time.time() + 3
        while time.time() < deadline and robot.busy:
            time.sleep(0.02)
        assert robot.history[0]["outcome"] == "reached"
        assert robot.feedback.z == pytest.approx(kinematics.forward(kinematics.INIT_JOINTS).z + 2, abs=0.2)
    finally:
        fw.running = False
        robot.shutdown()
        # Close the slave side first so the stand-in's blocking read returns
        # (on macOS, closing the master while it is being read would block).
        os.close(fw.slave)
