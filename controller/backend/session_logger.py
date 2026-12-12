"""
session_logger.py - logs research sessions (one events.jsonl per session) + CSV export

Participant ids are anonymous codes only (P07 etc), no names.
No video/audio is recorded. Screenshots only happen when someone clicks the button.
The "mode" column keeps simulation and real-arm rows apart, don't mix them
when analysing.
"""

from __future__ import annotations

import csv
import io
import json
import os
import re
import secrets
import threading
import time
from datetime import datetime

PARTICIPANT_RE = re.compile(r"^[A-Za-z0-9_-]{1,24}$")
TASK_OUTCOMES = ("success", "partial", "failure", "abandoned")
OPERATOR_EVENTS = {"command", "stop"}

EVENT_COLUMNS = ["timestamp", "elapsed_s", "session_id", "participant_id", "condition", "task_id",
                 "task_label", "event_type", "command_id", "command_category", "control_method",
                 "requested_movement", "outcome", "mode", "transport", "detail"]
TASK_COLUMNS = ["session_id", "participant_id", "condition", "task_id", "task_label", "started_at",
                "ended_at", "duration_s", "outcome", "interactions", "stop_events", "errors",
                "physical_commands", "simulated_commands", "notes", "difficulties"]


class SessionError(ValueError):
    pass


def _iso() -> str:
    return datetime.now().isoformat(timespec="milliseconds")


class SessionLogger:
    def __init__(self, root: str, clock=time.monotonic):
        self.root = root
        self._clock = clock
        self._lock = threading.RLock()
        self.session: dict | None = None
        self.task: dict | None = None
        self.tasks: list[dict] = []
        self.events: list[dict] = []
        self._started_mono = 0.0
        self._task_seq = 0
        os.makedirs(root, exist_ok=True)

    # ------------------------------------------------------------ sessions
    def start_session(self, participant_id: str, condition: str, researcher: str = "") -> dict:
        participant_id = (participant_id or "").strip()
        if not PARTICIPANT_RE.match(participant_id):
            raise SessionError("Participant ID must be an anonymous code: letters, digits, - or _ (max 24)")
        condition = (condition or "").strip()
        if not 1 <= len(condition) <= 80:
            raise SessionError("Choose an experimental condition")
        researcher = (researcher or "").strip()[:16]
        with self._lock:
            if self.session:
                raise SessionError("End the current session before starting a new one")
            sid = datetime.now().strftime("S%Y%m%d-%H%M%S-") + secrets.token_hex(2)
            self.session = {"session_id": sid, "participant_id": participant_id, "condition": condition,
                            "researcher": researcher, "started_at": _iso(), "ended_at": None}
            self.tasks, self.events, self.task, self._task_seq = [], [], None, 0
            self._started_mono = self._clock()
            os.makedirs(self._dir(), exist_ok=True)
            self._write_meta()
            self._record({"event_type": "session_started", "detail": condition})
            return dict(self.session)

    def end_session(self) -> dict:
        with self._lock:
            if not self.session:
                raise SessionError("No session is running")
            if self.task:
                self.end_task("abandoned", notes="Session ended while task was running")
            self.session["ended_at"] = _iso()
            self._record({"event_type": "session_ended"})
            self._write_meta()
            ended = dict(self.session)
            self.session = None
            return ended

    # --------------------------------------------------------------- tasks
    def start_task(self, label: str) -> dict:
        label = (label or "").strip()
        if not 1 <= len(label) <= 80:
            raise SessionError("Give the task a short label")
        with self._lock:
            if not self.session:
                raise SessionError("Start a session first")
            if self.task:
                raise SessionError("End the current task first")
            self._task_seq += 1
            self.task = {"task_id": f"T{self._task_seq:02d}", "task_label": label, "started_at": _iso(),
                         "_t0": self._clock(), "ended_at": None, "duration_s": None, "outcome": None,
                         "interactions": 0, "stop_events": 0, "errors": 0, "physical_commands": 0,
                         "simulated_commands": 0, "notes": "", "difficulties": []}
            self._record({"event_type": "task_started", "detail": label})
            return self._public_task(self.task)

    def end_task(self, outcome: str, notes: str = "") -> dict:
        if outcome not in TASK_OUTCOMES:
            raise SessionError(f"Outcome must be one of: {', '.join(TASK_OUTCOMES)}")
        with self._lock:
            if not self.task:
                raise SessionError("No task is running")
            t = self.task
            t["ended_at"] = _iso()
            t["duration_s"] = round(self._clock() - t["_t0"], 2)
            t["outcome"] = outcome
            if notes:
                t["notes"] = (t["notes"] + " | " if t["notes"] else "") + notes.strip()[:2000]
            self._record({"event_type": "task_ended", "outcome": outcome, "detail": notes[:500]})
            self.tasks.append(t)
            self.task = None
            self._write_meta()
            return self._public_task(t)

    def add_note(self, text: str, kind: str = "note") -> None:
        text = (text or "").strip()
        if not 1 <= len(text) <= 2000:
            raise SessionError("Note must be 1-2000 characters")
        if kind not in ("note", "difficulty"):
            raise SessionError("Note kind must be note or difficulty")
        with self._lock:
            if not self.session:
                raise SessionError("Start a session first")
            if self.task:
                if kind == "difficulty":
                    self.task["difficulties"].append(text)
                else:
                    self.task["notes"] = (self.task["notes"] + " | " if self.task["notes"] else "") + text
            self._record({"event_type": "researcher_" + kind, "detail": text})

    # -------------------------------------------------------------- events
    def log_event(self, event: dict) -> None:
        """Called by RobotService for every command, stop, fault and connection change."""
        with self._lock:
            if not self.session:
                return
            if self.task:
                # count things per task for the tasks.csv. "interactions" = every
                # button/key press that asked for a move (sent or refused) + stops
                etype = event.get("event_type")
                if etype in OPERATOR_EVENTS and event.get("outcome") not in ("already_latched",):
                    self.task["interactions"] += 1
                if etype == "stop":
                    self.task["stop_events"] += 1
                if etype in ("connection_error", "fault") or event.get("outcome") == "failed":
                    self.task["errors"] += 1
                if etype == "command" and event.get("outcome") == "sent":
                    key = "physical_commands" if event.get("mode") == "hardware" else "simulated_commands"
                    self.task[key] += 1
            self._record(event)

    def log_rejection(self, category: str, method: str, requested: str, reason: str, mode: str) -> None:
        self.log_event({"event_type": "command", "command_category": category, "control_method": method,
                        "requested_movement": requested, "outcome": "rejected", "detail": reason,
                        "mode": mode})

    def _record(self, event: dict) -> None:
        s = self.session or {}
        t = self.task or {}
        row = {c: "" for c in EVENT_COLUMNS}
        row.update({k: v for k, v in event.items() if k in EVENT_COLUMNS and v is not None})
        row.update(timestamp=_iso(), elapsed_s=round(self._clock() - self._started_mono, 3),
                   session_id=s.get("session_id", ""), participant_id=s.get("participant_id", ""),
                   condition=s.get("condition", ""), task_id=t.get("task_id", ""),
                   task_label=t.get("task_label", ""))
        self.events.append(row)
        if self.session:
            with open(os.path.join(self._dir(), "events.jsonl"), "a", encoding="utf-8") as f:
                f.write(json.dumps(row) + "\n")

    # --------------------------------------------------------------- files
    def _dir(self) -> str:
        return os.path.join(self.root, self.session["session_id"])

    def _write_meta(self) -> None:
        meta = dict(self.session, tasks=[self._public_task(t) for t in self.tasks])
        path = os.path.join(self._dir(), "session.json")
        with open(path + ".tmp", "w", encoding="utf-8") as f:
            json.dump(meta, f, indent=2)
        os.replace(path + ".tmp", path)

    @staticmethod
    def _public_task(t: dict) -> dict:
        return {k: v for k, v in t.items() if not k.startswith("_")}

    def snapshot(self) -> dict:
        with self._lock:
            task = None
            if self.task:
                task = self._public_task(self.task)
                task["elapsed_s"] = round(self._clock() - self.task["_t0"], 1)
            return {"session": dict(self.session) if self.session else None, "task": task,
                    "tasks": [self._public_task(t) for t in self.tasks],
                    "recent_events": self.events[-25:][::-1]}

    def list_sessions(self) -> list[dict]:
        out = []
        for name in sorted(os.listdir(self.root), reverse=True):
            meta = os.path.join(self.root, name, "session.json")
            if os.path.isfile(meta):
                with open(meta, encoding="utf-8") as f:
                    m = json.load(f)
                out.append({k: m.get(k) for k in ("session_id", "participant_id", "condition",
                                                  "started_at", "ended_at")} | {"tasks": len(m.get("tasks", []))})
        return out

    def _load(self, session_id: str) -> tuple[dict, list[dict]]:
        if not re.match(r"^S\d{8}-\d{6}-[0-9a-f]{4}$", session_id or ""):
            raise SessionError("Unknown session")
        folder = os.path.join(self.root, session_id)
        meta_path = os.path.join(folder, "session.json")
        if not os.path.isfile(meta_path):
            raise SessionError("Unknown session")
        with open(meta_path, encoding="utf-8") as f:
            meta = json.load(f)
        events = []
        ev_path = os.path.join(folder, "events.jsonl")
        if os.path.isfile(ev_path):
            with open(ev_path, encoding="utf-8") as f:
                events = [json.loads(line) for line in f if line.strip()]
        return meta, events

    def events_csv(self, session_id: str) -> str:
        _, events = self._load(session_id)
        return _to_csv(EVENT_COLUMNS, events)

    def tasks_csv(self, session_id: str) -> str:
        meta, _ = self._load(session_id)
        rows = []
        for t in meta.get("tasks", []):
            row = {c: t.get(c, "") for c in TASK_COLUMNS}
            row.update(session_id=meta["session_id"], participant_id=meta["participant_id"],
                       condition=meta["condition"], difficulties=" | ".join(t.get("difficulties", [])))
            rows.append(row)
        return _to_csv(TASK_COLUMNS, rows)


def _safe_cell(value) -> str:
    text = "" if value is None else str(value)
    # excel will run anything starting with = + - @ as a formula, so put a ' in front
    if text[:1] in ("=", "+", "-", "@") and not re.match(r"^-?\d+(\.\d+)?$", text):
        text = "'" + text
    return text


def _to_csv(columns: list[str], rows: list[dict]) -> str:
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(columns)
    for r in rows:
        w.writerow([_safe_cell(r.get(c, "")) for c in columns])
    return buf.getvalue()
