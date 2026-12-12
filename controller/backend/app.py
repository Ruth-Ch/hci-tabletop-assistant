"""
app.py - flask server, serves the API and the built React app.

From the controller folder:
    python -m backend.app        -> http://127.0.0.1:5050

Only listens on localhost on purpose, anyone who can reach this API can move the arm.
"""

from __future__ import annotations

import argparse
import atexit
import json
import os
import re

from flask import Flask, Response, jsonify, request, send_from_directory

from .camera import CameraManager
from .commissioning import Commissioning
from .config_store import ConfigError, ConfigStore
from .presets import PresetError, PresetStore
from .robot_service import RobotService, default_transport_factory
from .safety import SafetyError
from .session_logger import SessionError, SessionLogger
from .transports import list_serial_ports

HERE = os.path.dirname(os.path.abspath(__file__))
CONTROLLER_DIR = os.path.dirname(HERE)
DEFAULT_DATA = os.path.join(CONTROLLER_DIR, "data")
FRONTEND_DIST = os.path.join(CONTROLLER_DIR, "frontend", "dist")
METHODS = {"button", "keyboard", "hold_repeat", "preset", "dialog"}
DEV_ORIGINS = {"http://localhost:5173", "http://127.0.0.1:5173"}
PHYSICAL_SECTIONS = {"motion", "cartesian", "joint_jog", "operator_frame", "workspace",
                     "joint_limits", "gripper", "presets", "telemetry", "kinematics"}


class ApiError(Exception):
    def __init__(self, code: str, message: str, status: int = 400):
        super().__init__(message)
        self.code, self.message, self.status = code, message, status


def create_app(data_dir: str | None = None, transport_factory=default_transport_factory,
               background: bool = True, clock=None, camera: CameraManager | None = None) -> Flask:
    data_dir = data_dir or DEFAULT_DATA
    os.makedirs(data_dir, exist_ok=True)
    app = Flask(__name__, static_folder=None)

    config = ConfigStore(os.path.join(data_dir, "robot_config.json"))
    commissioning = Commissioning(os.path.join(data_dir, "commissioning.json"))
    kwargs = {"clock": clock} if clock else {}
    sessions = SessionLogger(os.path.join(data_dir, "sessions"), **kwargs)
    robot = RobotService(config, commissioning, on_event=sessions.log_event,
                         transport_factory=transport_factory, background=background, **kwargs)
    presets = PresetStore(os.path.join(data_dir, "presets.json"))
    cam = camera or CameraManager(config, os.path.join(data_dir, "screenshots"))
    app.extensions.update(robot=robot, sessions=sessions, presets=presets, camera=cam,
                          config_store=config, commissioning=commissioning)

    # ------------------------------------------------------------ helpers
    def body() -> dict:
        data = request.get_json(silent=True)
        if data is None:
            data = {}
        if not isinstance(data, dict):
            raise ApiError("bad_request", "Request body must be a JSON object")
        return data

    def token() -> str | None:
        return request.headers.get("X-Control-Token")

    def method_of(data: dict) -> str:
        m = data.get("method", "button")
        if m not in METHODS:
            raise ApiError("bad_request", "Unknown control method")
        return m

    def move(category: str, requested: str, fn):
        """Run a movement request; refusals are also written to the research log."""
        try:
            return jsonify(fn())
        except SafetyError as exc:
            data = request.get_json(silent=True)
            method = data.get("method") if isinstance(data, dict) else None
            sessions.log_rejection(category, method if method in METHODS else "button",
                                   requested, exc.message, robot.mode or "none")
            raise

    @app.before_request
    def guard_requests():
        if not request.path.startswith("/api/"):
            return None
        robot.heartbeat(request.headers.get("X-Client-Id"))
        if request.method in ("POST", "PUT", "PATCH", "DELETE"):
            # Block cross-site requests: browsers cannot send JSON cross-origin
            # without a CORS preflight, which this server never approves.
            if request.content_length and not request.is_json:
                raise ApiError("bad_request", "Content-Type must be application/json", 415)
            if not request.content_length and request.method != "DELETE" and not request.is_json:
                raise ApiError("bad_request", "Content-Type must be application/json", 415)
            origin = request.headers.get("Origin")
            if origin and origin != request.host_url.rstrip("/") and origin not in DEV_ORIGINS:
                raise ApiError("forbidden", "Cross-origin requests are not allowed", 403)
        return None

    @app.errorhandler(ApiError)
    def _api_error(exc: ApiError):
        return jsonify(error=exc.code, message=exc.message), exc.status

    @app.errorhandler(SafetyError)
    def _safety_error(exc: SafetyError):
        status = 423 if exc.code in ("not_controller", "control_held") else 409
        return jsonify(error=exc.code, message=exc.message), status

    @app.errorhandler(ConfigError)
    @app.errorhandler(SessionError)
    @app.errorhandler(PresetError)
    def _value_error(exc):
        return jsonify(error="invalid", message=str(exc)), 400

    @app.errorhandler(404)
    def _not_found(_exc):
        if request.path.startswith("/api/"):
            return jsonify(error="not_found", message="Unknown API endpoint"), 404
        return index()

    # -------------------------------------------------------------- state
    @app.get("/api/state")
    def state():
        return jsonify(robot=robot.snapshot(), session=sessions.snapshot(), camera=cam.snapshot(),
                       commissioning=commissioning.snapshot())

    @app.get("/api/diagnostics")
    def diagnostics():
        return jsonify(robot.diagnostics())

    # ------------------------------------------------------------- config
    @app.get("/api/config")
    def get_config():
        return jsonify(config.get())

    @app.put("/api/config/<section>")
    def put_config(section: str):
        if section in PHYSICAL_SECTIONS and robot.control_enabled and robot.physical:
            raise ApiError("control_enabled", "Disable physical control before changing robot settings", 409)
        return jsonify(config.update(section, body()))

    @app.post("/api/config/<section>/reset")
    def reset_config(section: str):
        if section in PHYSICAL_SECTIONS and robot.control_enabled and robot.physical:
            raise ApiError("control_enabled", "Disable physical control before changing robot settings", 409)
        if section not in config.get() or section == "version":
            raise ApiError("not_found", "Unknown settings section", 404)
        return jsonify(config.reset(section))

    # --------------------------------------------------------- connection
    @app.get("/api/serial-ports")
    def serial_ports():
        return jsonify(ports=list_serial_ports())

    @app.post("/api/connect")
    def connect():
        data = body()
        kind = data.get("kind")
        if kind not in ("simulation", "serial", "http"):
            raise ApiError("bad_request", "kind must be simulation, serial or http")
        params = {}
        if kind == "serial":
            port = data.get("port") or ""
            if not isinstance(port, str) or len(port) > 200:
                raise ApiError("bad_request", "Invalid serial port")
            params["port"] = port
            if port:
                config.update("connection", {"serial_port": port})
        if kind == "http":
            host = data.get("host") or ""
            if host:
                config.update("connection", {"http_host": host})
            params["host"] = host
        return jsonify(robot.connect(kind, params))

    @app.post("/api/disconnect")
    def disconnect():
        robot.disconnect("operator")
        return jsonify(ok=True)

    # ------------------------------------------------------------ control
    @app.post("/api/control/claim")
    def claim():
        data = body()
        return jsonify(token=robot.claim(data.get("client_id", ""), bool(data.get("takeover"))))

    @app.post("/api/control/release")
    def release():
        robot.release(token())
        return jsonify(ok=True)

    @app.post("/api/control/enable")
    def enable():
        robot.enable_control(token(), body().get("ack_single_controller") is True)
        return jsonify(ok=True)

    @app.post("/api/control/disable")
    def disable():
        robot.disable_control("operator")
        return jsonify(ok=True)

    @app.post("/api/stop")
    def stop():
        # Deliberately requires no control token: any open console can stop.
        data = request.get_json(silent=True) or {}
        m = data.get("method", "button") if isinstance(data, dict) else "button"
        return jsonify(robot.stop("operator", m if m in METHODS else "button"))

    @app.post("/api/latch/reset")
    def reset_latch():
        robot.reset_latch(token(), body().get("acknowledged") is True)
        return jsonify(ok=True)

    # ------------------------------------------------------------ movement
    @app.post("/api/move/cartesian")
    def move_cartesian():
        d = body()
        return move("cartesian", f"{d.get('direction')} {d.get('step_mm')} mm",
                    lambda: robot.move_cartesian(token(), d.get("direction"), d.get("step_mm"), method_of(d)))

    @app.post("/api/move/joint")
    def move_joint():
        d = body()
        return move("joint", f"{d.get('joint')} {d.get('sign')} {d.get('step_deg')}°",
                    lambda: robot.move_joint(token(), d.get("joint"), d.get("sign"), d.get("step_deg"),
                                             method_of(d)))

    @app.post("/api/move/orientation")
    def move_orientation():
        d = body()
        return move("orientation", f"{d.get('action')} {d.get('step_deg')}°",
                    lambda: robot.move_orientation(token(), d.get("action"), d.get("step_deg"), method_of(d)))

    @app.post("/api/move/gripper")
    def move_gripper():
        d = body()
        return move("gripper", f"{d.get('action')} {d.get('step_deg') or ''}".strip(),
                    lambda: robot.move_gripper(token(), d.get("action"), d.get("step_deg"), method_of(d)))

    @app.post("/api/move/init")
    def move_init():
        d = body()
        return move("init", "initial position",
                    lambda: robot.move_init(token(), d.get("confirm") is True, method_of(d)))

    @app.post("/api/preview/<kind>")
    def preview(kind: str):
        # read-only "what would this press do". runs the same checks as the real
        # move but never sends anything, so no control token needed
        d = body()
        if kind == "preset":
            p = presets.get(str(d.get("id", "")))
            if p["mode"] != robot.mode:
                return jsonify(ok=False, reason=f"Saved in {p['mode']} mode", label=p["name"],
                               pose=None, joints=None, state_only=False, distance_mm=None)
            return jsonify(robot.preview("joints", {"joints": p["joints"], "label": p["name"]}))
        return jsonify(robot.preview(kind, d))

    # ------------------------------------------------------------- presets
    @app.get("/api/presets")
    def list_presets():
        return jsonify(presets=presets.list())

    @app.post("/api/presets")
    def capture_preset():
        d = body()
        snap = robot.snapshot()
        p = presets.capture(d.get("name", ""), snap["telemetry"], snap["mode"],
                            snap["connection"].get("kind"), d.get("notes", ""))
        sessions.log_event({"event_type": "preset_saved", "detail": p["name"], "mode": snap["mode"]})
        return jsonify(p), 201

    @app.patch("/api/presets/<pid>")
    def update_preset(pid: str):
        d = body()
        return jsonify(presets.update(pid, d.get("name"), d.get("notes")))

    @app.delete("/api/presets/<pid>")
    def delete_preset(pid: str):
        presets.delete(pid)
        return jsonify(ok=True)

    @app.post("/api/presets/<pid>/go")
    def go_preset(pid: str):
        d = body()
        p = presets.get(pid)
        if p["mode"] != robot.mode:
            raise ApiError("mode_mismatch",
                           f"This position was captured in {p['mode']} mode and cannot be used in "
                           f"{robot.mode or 'disconnected'} mode", 409)
        return move("preset", p["name"],
                    lambda: robot.move_to_joints(token(), p["joints"], f"Go to '{p['name']}'",
                                                 d.get("confirm") is True, "preset"))

    @app.get("/api/presets/export")
    def export_presets():
        return Response(json.dumps(presets.export(), indent=2), mimetype="application/json",
                        headers={"Content-Disposition": "attachment; filename=saved_positions.json"})

    @app.post("/api/presets/import")
    def import_presets():
        return jsonify(added=presets.import_(body()))

    # -------------------------------------------------------- commissioning
    @app.get("/api/commissioning")
    def get_commissioning():
        return jsonify(commissioning.snapshot())

    @app.post("/api/commissioning/item")
    def set_item():
        d = body()
        try:
            commissioning.set_item(d.get("id", ""), d.get("checked") is True, d.get("initials", ""))
        except ValueError as exc:
            raise ApiError("invalid", str(exc)) from exc
        return jsonify(commissioning.snapshot())

    @app.post("/api/commissioning/firmware")
    def set_firmware():
        commissioning.set_firmware_version(str(body().get("text", "")))
        return jsonify(commissioning.snapshot())

    @app.post("/api/commissioning/reset")
    def reset_commissioning():
        commissioning.reset()
        return jsonify(commissioning.snapshot())

    # ------------------------------------------------------------- sessions
    @app.post("/api/session/start")
    def start_session():
        d = body()
        return jsonify(sessions.start_session(d.get("participant_id", ""), d.get("condition", ""),
                                              d.get("researcher", "")))

    @app.post("/api/session/end")
    def end_session():
        return jsonify(sessions.end_session())

    @app.post("/api/session/task/start")
    def start_task():
        return jsonify(sessions.start_task(body().get("label", "")))

    @app.post("/api/session/task/end")
    def end_task():
        d = body()
        return jsonify(sessions.end_task(d.get("outcome", ""), d.get("notes", "")))

    @app.post("/api/session/note")
    def add_note():
        d = body()
        sessions.add_note(d.get("text", ""), d.get("kind", "note"))
        return jsonify(ok=True)

    @app.get("/api/sessions")
    def list_sessions():
        return jsonify(sessions=sessions.list_sessions())

    @app.get("/api/sessions/<sid>/<kind>.csv")
    def session_csv(sid: str, kind: str):
        if kind not in ("events", "tasks"):
            raise ApiError("not_found", "Unknown export", 404)
        text = sessions.events_csv(sid) if kind == "events" else sessions.tasks_csv(sid)
        return Response(text, mimetype="text/csv",
                        headers={"Content-Disposition": f"attachment; filename={sid}_{kind}.csv"})

    # --------------------------------------------------------------- camera
    @app.get("/api/camera/probe")
    def camera_probe():
        return jsonify(cameras=CameraManager.probe())

    @app.post("/api/camera/start")
    def camera_start():
        d = body()
        index = d.get("index")
        if index is not None and (isinstance(index, bool) or not isinstance(index, int) or not 0 <= index <= 10):
            raise ApiError("bad_request", "Camera index must be 0-10")
        try:
            cam.start(index)
        except RuntimeError as exc:
            raise ApiError("camera_unavailable", str(exc), 409) from exc
        if index is not None:
            config.update("camera", {"index": index})
        return jsonify(cam.snapshot())

    @app.post("/api/camera/stop")
    def camera_stop():
        cam.stop()
        return jsonify(cam.snapshot())

    @app.post("/api/camera/overlay")
    def camera_overlay():
        d = body()
        cam.set_overlay(d.get("detections"), d.get("boxes"), d.get("confidence"))
        return jsonify(cam.snapshot())

    @app.get("/api/camera/stream")
    def camera_stream():
        if cam.status not in ("starting", "warming_up", "live"):
            raise ApiError("camera_off", "Camera is not running", 409)
        return Response(cam.mjpeg(), mimetype="multipart/x-mixed-replace; boundary=frame",
                        headers={"Cache-Control": "no-store"})

    @app.get("/api/camera/frame.jpg")
    def camera_frame():
        data = cam.jpeg()
        if not data:
            raise ApiError("no_frame", "No camera image available", 404)
        return Response(data, mimetype="image/jpeg", headers={"Cache-Control": "no-store"})

    @app.post("/api/camera/screenshot")
    def camera_screenshot():
        sid = (sessions.snapshot()["session"] or {}).get("session_id")
        try:
            name = cam.screenshot(sid)
        except RuntimeError as exc:
            raise ApiError("no_frame", str(exc), 409) from exc
        sessions.log_event({"event_type": "screenshot", "detail": name, "mode": robot.mode or "none"})
        return jsonify(file=name, folder=os.path.relpath(cam.screenshot_dir, CONTROLLER_DIR))

    # ------------------------------------------------------------- frontend
    @app.get("/")
    def index():
        if not os.path.isfile(os.path.join(FRONTEND_DIST, "index.html")):
            return Response("Frontend not built. Run: cd frontend && npm install && npm run build",
                            mimetype="text/plain", status=503)
        return send_from_directory(FRONTEND_DIST, "index.html")

    @app.get("/<path:path>")
    def static_files(path: str):
        if path.startswith("api/") or not re.match(r"^[\w./-]+$", path):
            raise ApiError("not_found", "Not found", 404)
        full = os.path.join(FRONTEND_DIST, path)
        if os.path.isfile(full):
            return send_from_directory(FRONTEND_DIST, path)
        return index()

    def _shutdown():
        # Shutting down never sends a movement command.
        cam.stop()
        robot.shutdown()

    app.extensions["shutdown"] = _shutdown
    return app


def main() -> None:
    parser = argparse.ArgumentParser(description="Accessible RoArm-M3 control station")
    parser.add_argument("--host", default="127.0.0.1",
                        help="Address to bind (default 127.0.0.1 = this computer only)")
    parser.add_argument("--port", type=int, default=5050)
    args = parser.parse_args()
    app = create_app()
    atexit.register(app.extensions["shutdown"])
    print(f"\n  Control station: http://{args.host}:{args.port}\n"
          "  Starts DISCONNECTED. Nothing moves until you connect, enable control and press a button.\n")
    app.run(host=args.host, port=args.port, threaded=True, use_reloader=False)


if __name__ == "__main__":
    main()
