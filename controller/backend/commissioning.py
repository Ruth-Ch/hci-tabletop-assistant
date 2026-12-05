"""Supervised hardware commissioning checklist.

Physical control cannot be enabled until every required item is ticked by a
named researcher. Ticks are stored with initials and a timestamp so the team
has a record of who checked what. Nothing here is checked automatically
except where an item says so.
"""

from __future__ import annotations

import json
import os
import threading
from datetime import datetime, timezone

ITEMS = [
    ("supervision", "safety",
     "A second person supervises, with a hand within reach of the arm's power switch. "
     "The power switch - not this software - is the emergency stop."),
    ("workspace_clear", "safety",
     "The arm is clamped to the table, the reachable area is clear of people's faces and hands, "
     "and nothing fragile or liquid is within reach."),
    ("single_controller", "safety",
     "The manufacturer web page (192.168.4.1) is closed on every device, no phone/laptop other than this one "
     "is joined to the RoArm-M3 Wi-Fi network, and no other program (arm.py, Arduino IDE, serial monitor) "
     "has the USB port open. This software cannot detect or block other controllers."),
    ("rotation_incident", "safety",
     "The team has read the earlier 'unexpected large rotation' notes in docs/SAFETY.md and agrees the likely "
     "causes are addressed or mitigated for this session."),
    ("firmware_recorded", "verification",
     "The firmware version shown on the arm's screen at power-on is recorded below."),
    ("feedback_plausible", "verification",
     "With the arm still, live feedback is updating, values are steady, and the displayed x/y/z roughly match a "
     "ruler measurement from the base."),
    ("kinematics_check", "verification",
     "The automatic kinematics cross-check shows 'OK' in Diagnostics (our model agrees with the firmware)."),
    ("joint_limits", "verification",
     "Joint limits in Settings were reviewed on the real arm (no collisions with the table, mount, cables) "
     "and marked verified."),
    ("workspace_limits", "verification",
     "Workspace bounds, including the table height (lowest safe z), were measured and marked verified."),
    ("directions", "verification",
     "Each direction button was tried once at the smallest step and moved the gripper the way its label says, "
     "from the operator's position. Operator viewpoint marked verified."),
    ("gripper_values", "verification",
     "Open, grip and closed gripper values were confirmed with and without a test object and marked verified."),
    ("speeds", "verification",
     "Servo speed and acceleration settings were reviewed and marked verified."),
    ("software_stop", "verification",
     "Everyone present understands that the on-screen STOP only blocks further commands from this application; "
     "it does not cut power and cannot interrupt a move already sent."),
]
REQUIRED = {item_id for item_id, _, _ in ITEMS}


class Commissioning:
    def __init__(self, path: str | None):
        self.path = path
        self._lock = threading.Lock()
        self._state = {"items": {}, "firmware_version": ""}
        if path and os.path.exists(path):
            with open(path, encoding="utf-8") as f:
                data = json.load(f)
            self._state["items"] = {k: v for k, v in data.get("items", {}).items() if k in REQUIRED}
            self._state["firmware_version"] = str(data.get("firmware_version", ""))[:80]

    def _save(self) -> None:
        if not self.path:
            return
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self._state, f, indent=2)
        os.replace(tmp, self.path)

    def set_item(self, item_id: str, checked: bool, initials: str) -> None:
        if item_id not in REQUIRED:
            raise ValueError("Unknown checklist item")
        initials = (initials or "").strip()
        if checked and not 1 <= len(initials) <= 8:
            raise ValueError("Enter your initials (1-8 characters) to tick an item")
        with self._lock:
            if checked:
                self._state["items"][item_id] = {
                    "by": initials, "at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
            else:
                self._state["items"].pop(item_id, None)
            self._save()

    def set_firmware_version(self, text: str) -> None:
        with self._lock:
            self._state["firmware_version"] = (text or "").strip()[:80]
            self._save()

    def reset(self) -> None:
        with self._lock:
            self._state["items"] = {}
            self._save()

    def safety_complete(self) -> bool:
        """The safety items needed before ANY hardware motion (commissioning mode)."""
        needed = {i for i, c, _ in ITEMS if c == "safety"}
        with self._lock:
            return needed.issubset(self._state["items"])

    def complete(self) -> bool:
        with self._lock:
            return REQUIRED.issubset(self._state["items"]) and bool(self._state["firmware_version"])

    def snapshot(self) -> dict:
        with self._lock:
            items = [{"id": i, "category": c, "text": t, **({"checked": True, **self._state["items"][i]}
                                                          if i in self._state["items"] else {"checked": False})}
                     for i, c, t in ITEMS]
            done = REQUIRED.issubset(self._state["items"]) and bool(self._state["firmware_version"])
            safety = {i for i, c, _ in ITEMS if c == "safety"}.issubset(self._state["items"])
            return {"items": items, "firmware_version": self._state["firmware_version"],
                    "complete": done, "safety_complete": safety}
