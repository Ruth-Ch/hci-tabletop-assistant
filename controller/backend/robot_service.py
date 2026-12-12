"""
robot_service.py - basically the brain. Owns the link to the arm and decides
whether a move is allowed.

Rules it follows:
- connecting never moves anything, control has to be switched on separately
- STOP / FAULT is a "latch": once set every move gets refused until someone
  presses acknowledge. a fault also switches control off
- one move at a time and no queue (on purpose), so nothing can sneak out
  after a stop
- every move is a small step worked out from fresh feedback. we only say
  "reached" when later feedback shows the arm actually got there, a reply
  from the arm doesn't mean it moved
"""

from __future__ import annotations

import itertools
import math
import secrets
import threading
import time
from collections import deque
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Callable

from . import kinematics, protocol, safety
from .commissioning import Commissioning
from .config_store import ConfigStore
from .safety import SafetyError
from .transports import HttpTransport, MockTransport, SerialTransport, Transport, TransportError

# what a move *would* do, worked out before anything gets sent.
# real moves hand this to _execute, previews just read target/label off it
@dataclass
class Plan:
    cmd: dict          # the json command for the firmware (T:101/102/106)
    category: str      # for the log: cartesian / joint / gripper / preset ...
    label: str         # human text, ends up in history + the sheet caption
    target: dict       # joint angles (rad) after the move
    keys: tuple        # which joints this move is allowed to change


@contextmanager
def _attach_target(target):
    # if a check fails, remember the target it was checking so the preview can draw it
    try:
        yield
    except SafetyError as exc:
        exc.target = target
        raise


OWNER_TIMEOUT_S = 10.0      # browser tab that stops polling for this long loses control
INIT_TIMEOUT_S = 25.0       # firmware INIT moves joints one by one, so give it a while
# wifi drops the odd request, so http gets a few tries before we call it lost.
# a serial write failing basically means the cable is out
FAILURES_BEFORE_LOST = {"serial": 1, "http": 3, "simulation": 1}


def _now_iso() -> str:
    return datetime.now().isoformat(timespec="milliseconds")


def default_transport_factory(kind: str, params: dict, cfg: dict) -> Transport:
    conn = cfg["connection"]
    if kind == "simulation":
        return MockTransport()
    if kind == "serial":
        return SerialTransport(params.get("port") or conn["serial_port"], conn["baud_rate"])
    if kind == "http":
        return HttpTransport(params.get("host") or conn["http_host"], conn["http_timeout_s"],
                             feedback_verified=cfg["telemetry"]["http_feedback_verified"])
    raise SafetyError("bad_transport", f"Unknown connection type {kind!r}")


class RobotService:
    def __init__(self, config: ConfigStore, commissioning: Commissioning,
                 on_event: Callable[[dict], None] | None = None,
                 clock: Callable[[], float] = time.monotonic,
                 transport_factory=default_transport_factory, background: bool = True):
        self.config = config
        self.commissioning = commissioning
        self.on_event = on_event
        self._clock = clock
        self._factory = transport_factory
        self._lock = threading.RLock()
        self._send_lock = threading.Lock()
        self._ids = itertools.count(1)

        self.transport: Transport | None = None
        self.conn: dict[str, Any] = {"status": "disconnected", "kind": None, "since": None,
                                     "error": None, "details": {}}
        self.control_enabled = False
        self.latch: dict | None = None
        self.busy: dict | None = None
        self.owner: dict | None = None
        self.feedback: protocol.Feedback | None = None
        self.feedback_at: float | None = None
        self.feedback_raw = ""
        self.feedback_count = 0
        self.last_ok_wall: str | None = None
        self.kin_check: dict = {"ok": None, "error_mm": None}
        self.requested: dict | None = None
        self.last_command: dict | None = None
        self.failures = 0
        self._next_poll = 0.0
        self.history: deque = deque(maxlen=80)
        self.errors: deque = deque(maxlen=60)
        self.debug: deque = deque(maxlen=300)
        self.latencies: deque = deque(maxlen=60)

        self._running = background
        self._thread = None
        if background:
            self._thread = threading.Thread(target=self._loop, name="robot-monitor", daemon=True)
            self._thread.start()

    # ------------------------------------------------------------------ utils
    @property
    def physical(self) -> bool:
        return bool(self.transport and self.transport.physical)

    @property
    def mode(self) -> str | None:
        if self.transport is None:
            return None
        return "hardware" if self.transport.physical else "simulation"

    def _log(self, level: str, text: str) -> None:
        self.debug.append({"at": _now_iso(), "level": level, "text": text})

    def _error(self, code: str, text: str) -> None:
        self.errors.append({"at": _now_iso(), "code": code, "text": text})
        self._log("error", f"{code}: {text}")

    def _emit(self, event_type: str, **fields) -> None:
        event = {"event_type": event_type, "mode": self.mode or "none",
                 "transport": self.conn.get("kind") or "none", **fields}
        if self.on_event:
            try:
                self.on_event(event)
            except Exception as exc:  # logging must never break control
                self._log("error", f"event logger failed: {exc}")

    def _fresh(self, now: float | None = None) -> bool:
        if self.feedback is None or self.feedback_at is None:
            return False
        now = self._clock() if now is None else now
        return now - self.feedback_at <= self.config.section("telemetry")["stale_after_s"]

    # ------------------------------------------------------------ connection
    def connect(self, kind: str, params: dict | None = None) -> dict:
        params = params or {}
        with self._lock:
            if self.conn["status"] == "connected":
                raise SafetyError("already_connected", "Disconnect before opening another connection")
            self.conn = {"status": "connecting", "kind": kind, "since": _now_iso(), "error": None, "details": {}}
        cfg = self.config.get()
        try:
            transport = self._factory(kind, params, cfg)
            transport.set_callbacks(self._on_feedback, self._on_message, self._on_transport_error)
            transport.open()
        except (TransportError, SafetyError, OSError, ValueError) as exc:
            msg = getattr(exc, "message", None) or str(exc)
            with self._lock:
                self.conn = {"status": "error", "kind": kind, "since": _now_iso(), "error": msg, "details": {}}
                self._error("connect_failed", msg)
            self._emit("connection_error", outcome="failed", detail=msg)
            raise SafetyError("connect_failed", msg) from exc
        with self._lock:
            self.transport = transport
            self.conn = {"status": "connected", "kind": kind, "since": _now_iso(), "error": None,
                         "details": transport.describe()}
            self.control_enabled = False
            self.busy = None
            self.failures = 0
            self.requested = None
            self._next_poll = 0.0
            self._log("info", f"connected via {kind}")
        self._emit("connected", outcome="ok", detail=str(transport.describe()))
        return self.snapshot()

    def disconnect(self, reason: str = "operator") -> None:
        with self._lock:
            transport, self.transport = self.transport, None
            self.control_enabled = False
            if self.busy:
                self._finish_busy("disconnected", "Disconnected before the move was confirmed")
            self.conn = {"status": "disconnected", "kind": None, "since": _now_iso(), "error": None,
                         "details": {}}
            self.feedback = None
            self.feedback_at = None
            self.kin_check = {"ok": None, "error_mm": None}
        if transport:
            try:
                transport.close()
            except Exception:
                pass
            self._emit("disconnected", outcome="ok", detail=reason)

    def _connection_lost(self, detail: str) -> None:
        with self._lock:
            if self.conn["status"] != "connected":
                return
            transport, self.transport = self.transport, None
            kind = self.conn["kind"]
            self.conn = {"status": "lost", "kind": kind, "since": _now_iso(), "error": detail, "details": {}}
            self.control_enabled = False
            if self.busy:
                self._finish_busy("fault", "Connection lost during the move - arm state unknown")
            self.latch = {"kind": "fault", "reason": f"Connection lost: {detail}", "at": _now_iso(),
                          "source": "system"}
            self.feedback = None
            self.feedback_at = None
            self._error("connection_lost", detail)
        if transport:
            try:
                transport.close()
            except Exception:
                pass
        self._emit("connection_error", outcome="lost", detail=detail)
        self._emit("fault", outcome="latched", detail=f"Connection lost: {detail}")

    def _comm_failure(self, exc: Exception) -> None:
        with self._lock:
            self.failures += 1
            kind = self.conn.get("kind") or "serial"
            limit = FAILURES_BEFORE_LOST.get(kind, 1)
            self._error("comm_error", str(exc))
            lost = self.failures >= limit
        if lost:
            self._connection_lost(str(exc))

    # --------------------------------------------------- transport callbacks
    def _on_feedback(self, fb: protocol.Feedback, raw: str, received_at: float) -> None:
        tol = self.config.section("kinematics")["crosscheck_tolerance_mm"]
        pose = kinematics.forward(fb.joints)
        err = math.dist((pose.x, pose.y, pose.z), (fb.x, fb.y, fb.z))
        with self._lock:
            self.feedback = fb
            self.feedback_at = received_at
            self.feedback_raw = raw
            self.feedback_count += 1
            self.failures = 0
            self.last_ok_wall = _now_iso()
            self.kin_check = {"ok": err <= tol, "error_mm": round(err, 2)}

    def _on_message(self, raw: str) -> None:
        with self._lock:
            self._log("rx", raw)

    def _on_transport_error(self, exc: Exception) -> None:
        self._comm_failure(exc)

    # ----------------------------------------------------------- monitoring
    def _loop(self) -> None:
        while self._running:
            try:
                self.tick()
            except Exception as exc:  # keep monitoring alive
                self._log("error", f"monitor: {exc}")
            time.sleep(0.05)

    def shutdown(self) -> None:
        self._running = False
        self.disconnect("application shutdown")

    def tick(self) -> None:
        # runs every 50ms on the monitor thread (tests call it by hand).
        # asks for feedback at poll_hz, then checks the owner + the current move
        now = self._clock()
        transport = self.transport
        if transport is not None and self.conn["status"] == "connected" and now >= self._next_poll:
            hz = self.config.section("telemetry")["poll_hz"]
            self._next_poll = now + 1.0 / hz
            try:
                result = transport.request_feedback()
                with self._lock:
                    self.latencies.append(round(result.latency_ms, 1))
            except TransportError as exc:
                self._comm_failure(exc)
        with self._lock:
            self._check_owner(now)
            self._check_busy(now)

    def _check_owner(self, now: float) -> None:
        if self.owner and now - self.owner["seen"] > OWNER_TIMEOUT_S:
            self._log("warn", "controlling console stopped responding; control released")
            if self.control_enabled:
                self.control_enabled = False
                self._emit("control_disabled", outcome="ok", detail="controlling console stopped responding")
            self.owner = None

    def _check_busy(self, now: float) -> None:
        # decides how the current move ended: reached / not confirmed / fault
        b = self.busy
        if not b:
            return
        fresh = self._fresh(now)
        # feedback going quiet in the middle of a move is bad -> fault + control off.
        # INIT is the exception since the firmware blocks while it runs
        if not fresh and not b["is_init"]:
            self._finish_busy("fault", "Position feedback stopped during the move")
            self.control_enabled = False
            self.latch = {"kind": "fault", "reason": "Position feedback stopped during a movement",
                          "at": _now_iso(), "source": "system"}
            self._error("stale_feedback", "feedback stopped during movement")
            self._emit("fault", outcome="latched", detail="feedback stopped during movement")
            return
        # only count feedback that arrived AFTER we sent the command
        if fresh and self.feedback_at > b["started"]:
            m = self.motion_cfg()
            if safety.reached(self.feedback.joints, b["target"], math.radians(m["reach_tolerance_deg"]),
                              math.radians(m["gripper_reach_tolerance_deg"]), b["keys"]):
                self._finish_busy("reached", "Confirmed by measured feedback")
                return
        # ran out of time. not a fault (servos can sag a bit under load, or the
        # gripper is squeezing something), just let the next move through
        if now > b["deadline"]:
            note = "Target not confirmed by feedback before the time limit"
            if b["keys"] == ("gripper",):
                note += " (the jaws may be holding an object)"
            self._finish_busy("not_confirmed", note)

    def _finish_busy(self, outcome: str, detail: str) -> None:
        b, self.busy = self.busy, None
        if not b:
            return
        for entry in self.history:
            if entry["id"] == b["id"]:
                entry["outcome"] = outcome
                entry["detail"] = detail
                entry["finished_at"] = _now_iso()
        self._emit("movement_result", command_id=b["id"], command_category=b["category"],
                   control_method=b["method"], requested_movement=b["label"], outcome=outcome, detail=detail)

    def motion_cfg(self) -> dict:
        return self.config.section("motion")

    # ------------------------------------------------------- control owner
    def claim(self, client_id: str, takeover: bool = False) -> str:
        if not isinstance(client_id, str) or not 4 <= len(client_id) <= 64:
            raise SafetyError("bad_client", "Invalid console id")
        with self._lock:
            now = self._clock()
            if self.owner and self.owner["client_id"] != client_id:
                if not takeover:
                    raise SafetyError("control_held", "Another console currently holds control")
                if self.busy:
                    raise SafetyError("busy", "Wait for the current movement to finish before taking over")
                if self.control_enabled:
                    self.control_enabled = False
                    self._emit("control_disabled", outcome="ok", detail="another console took over")
            token = secrets.token_urlsafe(24)
            self.owner = {"client_id": client_id, "token": token, "seen": now, "since": _now_iso()}
            self._log("info", f"console {client_id[:8]} holds control")
            return token

    def heartbeat(self, client_id: str | None) -> None:
        with self._lock:
            if self.owner and client_id == self.owner["client_id"]:
                self.owner["seen"] = self._clock()

    def release(self, token: str | None) -> None:
        with self._lock:
            if self.owner and token == self.owner["token"]:
                if self.control_enabled:
                    self.control_enabled = False
                    self._emit("control_disabled", outcome="ok", detail="console released control")
                self.owner = None

    def _require_owner(self, token: str | None) -> None:
        if not self.owner or not token or not secrets.compare_digest(token, self.owner["token"]):
            raise SafetyError("not_controller", "This console does not hold control. Claim control first.")
        self.owner["seen"] = self._clock()

    # ------------------------------------------------------ control enable
    def enable_control(self, token: str | None, ack_single_controller: bool) -> None:
        with self._lock:
            self._require_owner(token)
            if self.conn["status"] != "connected":
                raise SafetyError("not_connected", "Connect to the arm first")
            if self.latch:
                raise SafetyError("latched", "Acknowledge the stop/fault before enabling control")
            if not self._fresh():
                raise SafetyError("no_feedback", "Position feedback is not arriving; control cannot be enabled")
            if not self.transport.feedback_trusted:
                raise SafetyError("feedback_untrusted",
                                  "Feedback over this link has not been verified. Use USB serial, or verify "
                                  "HTTP feedback against serial and mark it verified in Settings.")
            if self.physical:
                if not ack_single_controller:
                    raise SafetyError("ack_required",
                                      "Confirm that no other device or program is controlling the arm")
                if not self.commissioning.safety_complete():
                    raise SafetyError("commissioning",
                                      "Complete the safety items of the commissioning checklist first")
            self.control_enabled = True
        self._emit("control_enabled", outcome="ok",
                   detail="restricted" if self.capabilities()["restricted"] else "full")

    def disable_control(self, detail: str = "operator") -> None:
        with self._lock:
            was = self.control_enabled
            self.control_enabled = False
        if was:
            self._emit("control_disabled", outcome="ok", detail=detail)

    # ------------------------------------------------------------ stop/latch
    def stop(self, source: str = "operator", method: str = "button") -> dict:
        """Latch STOP immediately. Never homes the arm, never removes torque."""
        with self._lock:
            already = self.latch is not None
            if not already:
                self.latch = {"kind": "stop", "reason": "Stop requested", "at": _now_iso(), "source": source}
            in_flight = self.busy is not None
            if self.busy:
                self._finish_busy("stopped", "Stop pressed; the last command may still finish its small move")
            fb = self.feedback if self._fresh() else None
            send_hold = (self.motion_cfg()["stop_sends_hold"] and fb is not None
                         and self.transport is not None)
            transport = self.transport
        self._emit("stop", command_category="stop", control_method=method,
                   outcome="latched" if not already else "already_latched",
                   detail="a move was in flight" if in_flight else "")
        if send_hold:
            # optional, off by default (motion.stop_sends_hold): tell every
            # servo to hold where it is now. hasn't been tried on the real arm yet
            m = self.motion_cfg()
            try:
                with self._send_lock:
                    transport.send(protocol.all_joints(fb.joints, m["joint_speed"], m["joint_acc"]))
                self._log("info", "stop: hold-position command sent")
            except (TransportError, protocol.ProtocolError) as exc:
                self._comm_failure(exc)
        return {"latched": True, "in_flight": in_flight}

    def reset_latch(self, token: str | None, acknowledged: bool) -> None:
        with self._lock:
            self._require_owner(token)
            if not self.latch:
                return
            if acknowledged is not True:
                raise SafetyError("ack_required", "Confirm that the arm and workspace are safe before resuming")
            latch, self.latch = self.latch, None
        self._emit("latch_cleared", outcome="acknowledged", detail=f"{latch['kind']}: {latch['reason']}")

    # ---------------------------------------------------------- capability
    def capabilities(self) -> dict:
        with self._lock:
            reason = None
            if self.conn["status"] != "connected":
                reason = "Not connected"
            elif self.latch:
                reason = "Stopped - acknowledge to resume" if self.latch["kind"] == "stop" else "Fault - acknowledge to continue"
            elif not self.control_enabled:
                reason = "Control is not enabled"
            elif not self._fresh():
                reason = "No fresh position feedback"
            elif not self.transport.feedback_trusted:
                reason = "Feedback over this link is not verified"
            cfg = self.config.get()
            # "restricted" = commissioning mode. on the real arm, anything not
            # verified yet keeps us on the smallest steps and turns off presets/INIT.
            # simulation is never restricted
            restricted_reasons: list[str] = []
            if self.physical:
                if not self.commissioning.complete():
                    restricted_reasons.append("Commissioning checklist incomplete")
                for section, text in (("workspace", "Workspace bounds not verified"),
                                      ("joint_limits", "Joint limits not verified"),
                                      ("gripper", "Gripper values not verified"),
                                      ("operator_frame", "Directions not verified"),
                                      ("motion", "Speed settings not verified")):
                    if not cfg[section]["verified"]:
                        restricted_reasons.append(text)
            restricted = bool(restricted_reasons)
            kin_ok = self.kin_check["ok"] is not False
            caps = {}
            for name in ("cartesian", "joint", "gripper", "presets", "init"):
                r = reason
                if r is None and name in ("cartesian", "presets") and not kin_ok:
                    r = "Kinematic model does not match the firmware's reported position"
                if r is None and name in ("presets", "init") and restricted:
                    r = "Not available until commissioning is complete"
                caps[name] = {"allowed": r is None, "reason": r}
            cart, jog, grip = cfg["cartesian"], cfg["joint_jog"], cfg["gripper"]
            if restricted:
                max_cart = min(cart["fine_steps_mm"])
                max_joint = min(jog["fine_steps_deg"])
                max_grip = grip["fine_step_deg"]
            else:
                max_cart, max_joint = cart["max_step_mm"], jog["max_step_deg"]
                max_grip = max(grip["fine_step_deg"], grip["normal_step_deg"])
            caps.update(restricted=restricted, restricted_reasons=restricted_reasons,
                        max_cartesian_step_mm=max_cart, max_joint_step_deg=max_joint,
                        max_gripper_step_deg=max_grip, busy=self.busy is not None)
            return caps

    def _preflight(self, token: str | None, capability: str) -> dict[str, float]:
        with self._lock:
            self._require_owner(token)
            cap = self.capabilities()[capability]
            if not cap["allowed"]:
                raise SafetyError("not_allowed", cap["reason"])
            if self.busy:
                raise SafetyError("busy", "The previous movement has not finished yet")
            return dict(self.feedback.joints)

    # --------------------------------------------------------------- moves
    def _execute(self, cmd: dict, *, category: str, label: str, method: str,
                 target: dict[str, float], keys: tuple[str, ...], current: dict[str, float],
                 is_init: bool = False) -> dict:
        m = self.motion_cfg()
        speed = m["gripper_speed"] if keys == ("gripper",) else m["joint_speed"]
        acc = m["gripper_acc"] if keys == ("gripper",) else m["joint_acc"]
        estimate = INIT_TIMEOUT_S if is_init else safety.estimate_duration(current, target, speed, acc, keys)
        cmd_id = next(self._ids)
        with self._send_lock:
            with self._lock:
                # check again while holding the send lock - if STOP came in
                # after the preflight it has to win
                if self.latch:
                    raise SafetyError("latched", "Stopped - command discarded")
                if self.busy:
                    raise SafetyError("busy", "The previous movement has not finished yet")
                if not self.control_enabled or self.transport is None:
                    raise SafetyError("not_allowed", "Control is not enabled")
                transport = self.transport
                now = self._clock()
                self.busy = {"id": cmd_id, "category": category, "label": label, "method": method,
                             "target": target, "keys": keys, "started": now, "is_init": is_init,
                             "deadline": now + estimate + m["timeout_margin_s"]}
                pose = kinematics.forward(target)
                self.requested = {"id": cmd_id, "label": label, "joints": target, "pose": pose.as_dict()}
                self.history.appendleft({"id": cmd_id, "at": _now_iso(), "label": label, "category": category,
                                         "method": method, "mode": self.mode, "outcome": "sending",
                                         "detail": "", "latency_ms": None})
            try:
                result = transport.send(cmd)
            except (TransportError, protocol.ProtocolError) as exc:
                with self._lock:
                    self._finish_busy("failed", f"Not sent: {exc}")
                self._emit("command", command_id=cmd_id, command_category=category, control_method=method,
                           requested_movement=label, outcome="failed", detail=str(exc))
                if isinstance(exc, TransportError):
                    self._comm_failure(exc)
                raise SafetyError("comm_error", f"Command could not be sent: {exc}") from exc
        with self._lock:
            self.last_command = {"id": cmd_id, "at": _now_iso(), "json": result.encoded,
                                 "latency_ms": round(result.latency_ms, 1), "response": result.response}
            self.latencies.append(round(result.latency_ms, 1))
            self.last_ok_wall = _now_iso()
            for entry in self.history:
                if entry["id"] == cmd_id and entry["outcome"] == "sending":
                    entry["outcome"] = "sent"
                    entry["latency_ms"] = round(result.latency_ms, 1)
            self._log("tx", result.encoded)
        self._emit("command", command_id=cmd_id, command_category=category, control_method=method,
                   requested_movement=label, outcome="sent", detail=result.encoded)
        return {"id": cmd_id, "status": "sent", "label": label, "estimated_s": round(estimate, 2)}

    # each move is split into "plan" (work out the target + run every check) and
    # "execute" (actually send it). the preview endpoint only runs the plan part,
    # so what you see in the preview is exactly what a real press would do.
    # a planner raises SafetyError when the move isn't allowed; if it got as far
    # as working out a target, that target is attached so the UI can draw it.

    def _plan_cartesian(self, current, caps, cfg, direction: str, step_mm) -> Plan:
        # we don't use the firmware's xyz commands (see protocol.py). instead we do
        # the IK ourselves and send plain joint goals with a speed limit (T:102)
        step = safety.check_step(step_mm, caps["max_cartesian_step_mm"], "mm")
        dx, dy, dz = safety.operator_to_robot(direction, step, cfg["operator_frame"]["facing_deg"])
        target, pose = safety.cartesian_target(current, dx, dy, dz)
        with _attach_target(target):
            safety.check_workspace(pose.x, pose.y, pose.z, cfg["workspace"])
            # only base/shoulder/elbow/wrist change here, roll + gripper stay where they are
            safety.check_joint_limits(target, cfg["joint_limits"], keys=("base", "shoulder", "elbow", "wrist"))
            safety.check_joint_change(current, target, math.radians(cfg["cartesian"]["max_joint_change_deg"]))
        m = cfg["motion"]
        return Plan(protocol.all_joints(target, m["joint_speed"], m["joint_acc"]), "cartesian",
                    f"Move {direction} {step:g} mm", target, protocol.JOINT_KEYS[:5])

    def _plan_joint(self, current, caps, cfg, joint: str, sign: int, step_deg, category="joint") -> Plan:
        if joint not in protocol.JOINT_KEYS or joint == "gripper":
            raise SafetyError("bad_joint", "Unknown joint (use the gripper controls for the gripper)")
        if sign not in (1, -1):
            raise SafetyError("bad_direction", "Direction must be +1 or -1")
        step = safety.check_step(step_deg, caps["max_joint_step_deg"], "°")
        lo, hi = cfg["joint_limits"][joint]
        value, clamped = safety.clamp_jog(current[joint], sign * math.radians(step), lo, hi)
        target = dict(current)
        target[joint] = value
        m = cfg["motion"]
        spec = protocol.JOINT_BY_KEY[joint]
        label = f"{spec.label} {'+' if sign > 0 else '-'}{step:g}°" + (" (stopped at limit)" if clamped else "")
        return Plan(protocol.single_joint(joint, value, m["joint_speed"], m["joint_acc"]), category,
                    label, target, (joint,))

    def _plan_orientation(self, current, caps, cfg, action: str, step_deg) -> Plan:
        frame = cfg["operator_frame"]
        mapping = {
            "tilt_down": ("wrist", frame["tilt_down_sign"]),
            "tilt_up": ("wrist", -frame["tilt_down_sign"]),
            "rotate_cw": ("roll", frame["roll_cw_sign"]),
            "rotate_ccw": ("roll", -frame["roll_cw_sign"]),
        }
        if action not in mapping:
            raise SafetyError("bad_action", "Unknown orientation action")
        joint, sign = mapping[action]
        return self._plan_joint(current, caps, cfg, joint, sign, step_deg, category="orientation")

    def _plan_gripper(self, current, caps, cfg, action: str, step_deg=None) -> Plan:
        g, lim = cfg["gripper"], cfg["joint_limits"]["gripper"]
        if action == "open":
            value, label = g["open_rad"], "Open gripper"
        elif action == "grip":
            value, label = g["grip_rad"], "Close to grip position"
        elif action in ("open_step", "close_step"):
            step = safety.check_step(step_deg, caps["max_gripper_step_deg"], "°")
            sign = 1 if action == "close_step" else -1     # higher radians = more closed
            value, clamped = safety.clamp_jog(current["gripper"], sign * math.radians(step), lim[0], lim[1])
            label = f"Gripper {'close' if sign > 0 else 'open'} {step:g}°" + (" (at limit)" if clamped else "")
        else:
            raise SafetyError("bad_action", "Unknown gripper action")
        target = dict(current)
        target["gripper"] = value
        with _attach_target(target):
            if caps["restricted"] and action in ("open", "grip"):
                raise SafetyError("restricted", "Full open/grip is disabled until gripper values are verified; "
                                                "use the small steps")
            if not lim[0] - 1e-9 <= value <= lim[1] + 1e-9:
                raise SafetyError("joint_limit", "Gripper target is outside the configured gripper limits")
        m = cfg["motion"]
        return Plan(protocol.gripper(value, m["gripper_speed"], m["gripper_acc"]), "gripper", label,
                    target, ("gripper",))

    def _plan_joints(self, current, caps, cfg, joints: dict[str, float], label: str) -> Plan:
        target = {k: float(joints[k]) for k in protocol.JOINT_KEYS}
        # right after firmware INIT the gripper reads ~3.14 which is just past our
        # 3.13 closed limit, so a preset saved then would always get refused.
        # clamp it inside the limits instead (slightly more open = safe side)
        g_lo, g_hi = cfg["joint_limits"]["gripper"]
        target["gripper"] = min(g_hi, max(g_lo, target["gripper"]))
        with _attach_target(target):
            safety.check_joint_limits(target, cfg["joint_limits"])
            pose = kinematics.forward(target)
            safety.check_workspace(pose.x, pose.y, pose.z, cfg["workspace"])
            here = kinematics.forward(current)
            travel = math.dist((here.x, here.y, here.z), (pose.x, pose.y, pose.z))
            if travel > cfg["presets"]["max_travel_mm"]:
                raise SafetyError("too_far", f"Saved position is {travel:.0f} mm away; the limit is "
                                             f"{cfg['presets']['max_travel_mm']:g} mm. Move closer first.")
            biggest = max(abs(target[k] - current[k]) for k in protocol.JOINT_KEYS[:5])
            if math.degrees(biggest) > cfg["presets"]["max_joint_travel_deg"]:
                raise SafetyError("too_far", f"A joint would turn {math.degrees(biggest):.0f}°; the limit is "
                                             f"{cfg['presets']['max_joint_travel_deg']:g}°. Move closer first.")
        m = cfg["motion"]
        return Plan(protocol.all_joints(target, m["joint_speed"], m["joint_acc"]), "preset", label,
                    target, protocol.JOINT_KEYS)

    def _run(self, plan: Plan, method: str, current) -> dict:
        return self._execute(plan.cmd, category=plan.category, label=plan.label, method=method,
                             target=plan.target, keys=plan.keys, current=current)

    def move_cartesian(self, token, direction: str, step_mm: float, method: str = "button") -> dict:
        current = self._preflight(token, "cartesian")
        plan = self._plan_cartesian(current, self.capabilities(), self.config.get(), direction, step_mm)
        return self._run(plan, method, current)

    def move_joint(self, token, joint: str, sign: int, step_deg: float, method: str = "button",
                   category: str = "joint") -> dict:
        # yes _plan_joint checks these too. doing it before _preflight means a typo
        # in the request comes back as "bad joint" instead of "you don't have control"
        if joint not in protocol.JOINT_KEYS or joint == "gripper":
            raise SafetyError("bad_joint", "Unknown joint (use the gripper controls for the gripper)")
        if sign not in (1, -1):
            raise SafetyError("bad_direction", "Direction must be +1 or -1")
        current = self._preflight(token, "joint")
        plan = self._plan_joint(current, self.capabilities(), self.config.get(), joint, sign, step_deg, category)
        return self._run(plan, method, current)

    def move_orientation(self, token, action: str, step_deg: float, method: str = "button") -> dict:
        if action not in ("tilt_down", "tilt_up", "rotate_cw", "rotate_ccw"):
            raise SafetyError("bad_action", "Unknown orientation action")
        current = self._preflight(token, "joint")
        plan = self._plan_orientation(current, self.capabilities(), self.config.get(), action, step_deg)
        return self._run(plan, method, current)

    def move_gripper(self, token, action: str, step_deg: float | None = None, method: str = "button") -> dict:
        current = self._preflight(token, "gripper")
        plan = self._plan_gripper(current, self.capabilities(), self.config.get(), action, step_deg)
        return self._run(plan, method, current)

    def move_to_joints(self, token, joints: dict[str, float], label: str, confirm: bool,
                       method: str = "preset") -> dict:
        if confirm is not True:
            raise SafetyError("confirm_required", "Confirm the move after checking the path is clear")
        current = self._preflight(token, "presets")
        plan = self._plan_joints(current, self.capabilities(), self.config.get(), joints, label)
        return self._run(plan, method, current)

    # ------------------------------------------------------------- preview
    # which capability each preview kind depends on (orientation is just wrist/roll
    # joints underneath, and presets are a full joint move)
    _PREVIEW_CAP = {"cartesian": "cartesian", "joint": "joint", "orientation": "joint",
                    "gripper": "gripper", "joints": "presets"}

    def preview(self, kind: str, params: dict) -> dict:
        """Where would this press land, and would it be allowed? Never sends anything."""
        if kind not in self._PREVIEW_CAP:
            raise SafetyError("bad_request", "Unknown preview kind")
        with self._lock:
            if not self._fresh():
                return {"ok": False, "reason": "No position feedback", "label": "", "pose": None, "joints": None}
            current = dict(self.feedback.joints)
            caps = self.capabilities()
            cfg = self.config.get()
        # copied everything we need under the lock, the planners below don't touch
        # self state so they can run without it (hovering shouldn't block real moves)
        cap = caps[self._PREVIEW_CAP[kind]]
        state_reason = None if cap["allowed"] else cap["reason"]
        target, label, reason = None, "", state_reason
        try:
            if kind == "cartesian":
                plan = self._plan_cartesian(current, caps, cfg, params.get("direction"), params.get("step_mm"))
            elif kind == "joint":
                plan = self._plan_joint(current, caps, cfg, params.get("joint"), params.get("sign"), params.get("step_deg"))
            elif kind == "orientation":
                plan = self._plan_orientation(current, caps, cfg, params.get("action"), params.get("step_deg"))
            elif kind == "gripper":
                plan = self._plan_gripper(current, caps, cfg, params.get("action"), params.get("step_deg"))
            else:
                joints = params.get("joints")
                if not isinstance(joints, dict) or set(joints) != set(protocol.JOINT_KEYS):
                    raise SafetyError("bad_request", "joints must contain every joint")
                plan = self._plan_joints(current, caps, cfg, joints, params.get("label") or "Saved position")
            target, label = plan.target, plan.label
        except SafetyError as exc:
            target = getattr(exc, "target", None)
            reason = exc.message
        except (TypeError, ValueError, KeyError):
            raise SafetyError("bad_request", "Invalid preview request")
        pose = kinematics.forward(target) if target else None
        here = kinematics.forward(current)
        return {
            "ok": reason is None,
            "reason": reason,
            "state_only": reason is not None and reason == state_reason,   # move is fine, control just isn't on
            "label": label,
            "joints": target,
            "pose": pose.as_dict() if pose else None,
            "distance_mm": round(math.dist((here.x, here.y, here.z), (pose.x, pose.y, pose.z)), 1) if pose else None,
        }

    def move_init(self, token, confirm: bool, method: str = "button") -> dict:
        if confirm is not True:
            raise SafetyError("confirm_required", "Confirm the initial-position move")
        current = self._preflight(token, "init")
        return self._execute(protocol.move_init(), category="init", label="Move to firmware initial position",
                             method=method, target=dict(kinematics.INIT_JOINTS),
                             keys=protocol.JOINT_KEYS[:5], current=current, is_init=True)

    # ------------------------------------------------------------- snapshot
    def snapshot(self) -> dict:
        with self._lock:
            now = self._clock()
            fb = self.feedback
            telemetry = None
            if fb is not None:
                pose = kinematics.forward(fb.joints)
                telemetry = {
                    "x": fb.x, "y": fb.y, "z": fb.z, "tilt": fb.tilt, "joints": fb.joints,
                    "loads": fb.loads, "pose": pose.as_dict(),
                    "age_s": round(now - self.feedback_at, 3) if self.feedback_at else None,
                    "fresh": self._fresh(now),
                    "source": "simulated" if not self.physical else "measured",
                    "trusted": bool(self.transport and self.transport.feedback_trusted),
                }
            lat = list(self.latencies)
            return {
                "connection": dict(self.conn),
                "mode": self.mode,
                "physical": self.physical,
                "control_enabled": self.control_enabled,
                "latch": dict(self.latch) if self.latch else None,
                "busy": ({k: self.busy[k] for k in ("id", "label", "category")} if self.busy else None),
                "owner": ({"client_id": self.owner["client_id"], "since": self.owner["since"]}
                          if self.owner else None),
                "telemetry": telemetry,
                "requested": self.requested,
                "kinematics_check": dict(self.kin_check),
                "capabilities": self.capabilities(),
                "history": list(self.history)[:40],
                "last_command": self.last_command,
                "last_ok": self.last_ok_wall,
                "latency_ms": {"last": lat[-1] if lat else None,
                               "avg": round(sum(lat) / len(lat), 1) if lat else None,
                               "max": max(lat) if lat else None},
                "feedback_count": self.feedback_count,
            }

    def diagnostics(self) -> dict:
        with self._lock:
            return {
                "connection": dict(self.conn),
                "raw_feedback": self.feedback_raw,
                "last_command": self.last_command,
                "errors": list(self.errors)[::-1],
                "debug": list(self.debug)[::-1][:200],
                "kinematics_check": dict(self.kin_check),
                "allowed_commands": {str(k): v for k, v in protocol.ALLOWED_COMMANDS.items()},
                "firmware_version": self.commissioning.snapshot()["firmware_version"] or "not recorded",
            }
