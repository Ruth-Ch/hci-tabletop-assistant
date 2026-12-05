"""Saved arm positions for repeatable Wizard-of-Oz tasks.

A preset is only ever captured from FRESH measured feedback (or simulated
feedback, which is labelled as such and can never be replayed on hardware).
No coordinates are shipped with the application.
"""

from __future__ import annotations

import json
import math
import os
import re
import secrets
import threading
from datetime import datetime

from . import protocol

NAME_RE = re.compile(r"^[\w .,()'/-]{1,60}$")


class PresetError(ValueError):
    pass


def _validate_name(name: str) -> str:
    name = (name or "").strip()
    if not NAME_RE.match(name):
        raise PresetError("Name must be 1-60 characters (letters, digits, spaces, . , ( ) ' / -)")
    return name


def _validate_preset(p: dict) -> dict:
    if not isinstance(p, dict):
        raise PresetError("Preset must be an object")
    joints = p.get("joints")
    if not isinstance(joints, dict) or set(joints) != set(protocol.JOINT_KEYS):
        raise PresetError("Preset joints must contain exactly: " + ", ".join(protocol.JOINT_KEYS))
    for k, v in joints.items():
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) or abs(v) > 7:
            raise PresetError(f"Joint {k} is not a valid radian value")
    if p.get("mode") not in ("hardware", "simulation"):
        raise PresetError("Preset mode must be hardware or simulation")
    pose = p.get("pose") or {}
    return {
        "id": str(p.get("id") or secrets.token_hex(4))[:16],
        "name": _validate_name(p.get("name", "")),
        "mode": p["mode"],
        "joints": {k: float(joints[k]) for k in protocol.JOINT_KEYS},
        "pose": {k: float(pose.get(k, 0.0)) for k in ("x", "y", "z", "tilt")},
        "captured_at": str(p.get("captured_at", ""))[:40],
        "transport": str(p.get("transport", ""))[:20],
        "notes": str(p.get("notes", ""))[:500],
        "imported": bool(p.get("imported", False)),
    }


class PresetStore:
    def __init__(self, path: str | None):
        self.path = path
        self._lock = threading.Lock()
        self._items: list[dict] = []
        if path and os.path.exists(path):
            with open(path, encoding="utf-8") as f:
                self._items = [_validate_preset(p) for p in json.load(f).get("presets", [])]

    def _save(self) -> None:
        if not self.path:
            return
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        with open(self.path + ".tmp", "w", encoding="utf-8") as f:
            json.dump({"version": 1, "presets": self._items}, f, indent=2)
        os.replace(self.path + ".tmp", self.path)

    def list(self) -> list[dict]:
        with self._lock:
            return [dict(p) for p in self._items]

    def get(self, preset_id: str) -> dict:
        with self._lock:
            for p in self._items:
                if p["id"] == preset_id:
                    return dict(p)
        raise PresetError("Saved position not found")

    def capture(self, name: str, telemetry: dict | None, mode: str | None, transport: str | None,
                notes: str = "") -> dict:
        if not telemetry or not telemetry.get("fresh"):
            raise PresetError("Cannot save: no fresh position feedback")
        if mode not in ("hardware", "simulation"):
            raise PresetError("Cannot save while disconnected")
        if mode == "hardware" and not telemetry.get("trusted"):
            raise PresetError("Cannot save: feedback over this link is not verified")
        preset = _validate_preset({
            "name": name, "mode": mode, "joints": telemetry["joints"],
            "pose": {"x": telemetry["x"], "y": telemetry["y"], "z": telemetry["z"], "tilt": telemetry["tilt"]},
            "captured_at": datetime.now().isoformat(timespec="seconds"), "transport": transport or "",
            "notes": notes,
        })
        with self._lock:
            if any(p["name"].lower() == preset["name"].lower() for p in self._items):
                raise PresetError("A saved position with that name already exists")
            self._items.append(preset)
            self._save()
        return preset

    def update(self, preset_id: str, name: str | None = None, notes: str | None = None) -> dict:
        with self._lock:
            for p in self._items:
                if p["id"] == preset_id:
                    if name is not None:
                        new = _validate_name(name)
                        if any(o is not p and o["name"].lower() == new.lower() for o in self._items):
                            raise PresetError("A saved position with that name already exists")
                        p["name"] = new
                    if notes is not None:
                        p["notes"] = str(notes)[:500]
                    self._save()
                    return dict(p)
        raise PresetError("Saved position not found")

    def delete(self, preset_id: str) -> None:
        with self._lock:
            before = len(self._items)
            self._items = [p for p in self._items if p["id"] != preset_id]
            if len(self._items) == before:
                raise PresetError("Saved position not found")
            self._save()

    def export(self) -> dict:
        return {"version": 1, "exported_at": datetime.now().isoformat(timespec="seconds"),
                "presets": self.list()}

    def import_(self, data: dict) -> int:
        if not isinstance(data, dict) or not isinstance(data.get("presets"), list):
            raise PresetError("File is not a saved-positions export")
        incoming = []
        for raw in data["presets"][:200]:
            p = _validate_preset(dict(raw, imported=True))
            p["id"] = secrets.token_hex(4)
            incoming.append(p)
        with self._lock:
            names = {p["name"].lower() for p in self._items}
            added = 0
            for p in incoming:
                base, n = p["name"], 2
                while p["name"].lower() in names:
                    p["name"] = f"{base[:52]} ({n})"
                    n += 1
                names.add(p["name"].lower())
                self._items.append(p)
                added += 1
            self._save()
            return added
