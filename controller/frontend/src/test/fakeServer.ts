import { vi } from "vitest";
import type { AppState } from "../services/types";

// Minimal in-memory stand-in for the Flask API, enough to drive the UI.

const caps = (allowed: boolean, reason: string | null = null) => ({ allowed, reason });

export function makeState(over: Partial<{ connected: boolean; enabled: boolean; latch: "stop" | "fault" | null; owner: string | null; busy: boolean }> = {}): AppState {
  const connected = over.connected ?? false;
  const enabled = over.enabled ?? false;
  const latch = over.latch ?? null;
  const reason = !connected ? "Not connected" : latch ? "Stopped - acknowledge to resume" : !enabled ? "Control is not enabled" : null;
  const c = caps(reason === null, reason);
  const joints = { base: 0, shoulder: 0, elbow: Math.PI / 2, wrist: 0, roll: 0, gripper: 3.13 };
  return {
    robot: {
      connection: { status: connected ? "connected" : "disconnected", kind: connected ? "simulation" : null, since: null, error: null, details: {} },
      mode: connected ? "simulation" : null,
      physical: false,
      control_enabled: enabled,
      latch: latch ? { kind: latch, reason: latch === "stop" ? "Stop requested" : "Connection lost", at: new Date().toISOString(), source: "operator" } : null,
      busy: over.busy ? { id: 1, label: "Move forward", category: "cartesian" } : null,
      owner: over.owner === undefined ? null : over.owner ? { client_id: over.owner, since: new Date().toISOString() } : null,
      telemetry: connected
        ? { x: 346.2, y: 0, z: 223.1, tilt: 0, joints, loads: {}, pose: { x: 346.2, y: 0, z: 223.1, tilt: 0, side: [[0, 0], [30, 237], [174, 237], [346, 223]], top: [[0, 0], [30, 0], [174, 0], [346, 0]] }, age_s: 0.05, fresh: true, source: "simulated", trusted: true }
        : null,
      requested: null,
      kinematics_check: { ok: connected ? true : null, error_mm: 0 },
      capabilities: { cartesian: c, joint: c, gripper: c, presets: c, init: c, restricted: false, restricted_reasons: [], max_cartesian_step_mm: 30, max_joint_step_deg: 15, max_gripper_step_deg: 10, busy: !!over.busy },
      history: [],
      last_command: null,
      last_ok: null,
      latency_ms: { last: null, avg: null, max: null },
      feedback_count: 0,
    },
    session: { session: null, task: null, tasks: [], recent_events: [] },
    camera: { status: "off", error: null, index: 0, warmup_left_s: 0, fps: 0, overlay: { detections: false, boxes: true, confidence: true }, detector: { status: "off", error: null, count: 0 } },
    commissioning: { items: [], firmware_version: "", complete: false, safety_complete: false },
  };
}

export const CONFIG = {
  connection: { serial_port: "", baud_rate: 115200, http_host: "192.168.4.1", http_timeout_s: 1.5 },
  telemetry: { poll_hz: 5, stale_after_s: 1, http_feedback_verified: false },
  motion: { joint_speed: 150, joint_acc: 10, gripper_speed: 300, gripper_acc: 10, reach_tolerance_deg: 2, gripper_reach_tolerance_deg: 5, timeout_margin_s: 2, stop_sends_hold: false, verified: false },
  cartesian: { fine_steps_mm: [2, 5], normal_steps_mm: [10, 20], max_step_mm: 30, max_joint_change_deg: 20 },
  joint_jog: { fine_steps_deg: [0.5, 1, 2], normal_steps_deg: [5, 10], max_step_deg: 15 },
  operator_frame: { facing_deg: 0, tilt_down_sign: 1, roll_cw_sign: 1, verified: false },
  workspace: { x_min: 80, x_max: 420, y_min: -300, y_max: 300, z_min: -120, z_max: 320, verified: false, source: "placeholder" },
  joint_limits: { base: [-3.14, 3.14], shoulder: [-1.57, 1.57], elbow: [0, 2.97], wrist: [-1.57, 1.57], roll: [-3.14, 3.14], gripper: [1.09, 3.13], verified: false, source: "x" },
  gripper: { open_rad: 1.09, grip_rad: 2.9, closed_rad: 3.13, fine_step_deg: 3, normal_step_deg: 10, verified: false },
  presets: { max_travel_mm: 150, max_joint_travel_deg: 60 },
  kinematics: { crosscheck_tolerance_mm: 3 },
  camera: { index: 0, backend: "auto", warmup_s: 8, width: 1280, height: 720, jpeg_quality: 80, model_path: "", detect_conf: 0.35 },
  research: { conditions: ["Wizard of Oz", "Direct control"] },
};

export interface Call {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
}

export function installFakeServer(initial: AppState) {
  const server = { state: initial, calls: [] as Call[], reject: null as null | { status: number; error: string; message: string }, refusePreview: null as null | string };
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    server.calls.push({ method, path, body });
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
    if (path === "/api/state") return json(server.state);
    if (path === "/api/config") return json(CONFIG);
    if (path === "/api/control/claim") {
      if (server.state.robot.owner && server.state.robot.owner.client_id !== body?.client_id && !body?.takeover) {
        return json({ error: "control_held", message: "Another console currently holds control" }, 423);
      }
      server.state = { ...server.state, robot: { ...server.state.robot, owner: { client_id: String(body?.client_id), since: new Date().toISOString() } } };
      return json({ token: "tok" });
    }
    if (path === "/api/presets") return json({ presets: [] });
    if (path === "/api/sessions") return json({ sessions: [] });
    if (path === "/api/serial-ports") return json({ ports: [] });
    if (path === "/api/stop") return json({ latched: true });
    if (path.startsWith("/api/preview/")) {
      const refused = server.refusePreview;
      return json({
        ok: !refused, reason: refused, state_only: false, label: "Move forward 10 mm",
        joints: { base: 0, shoulder: 0.1, elbow: Math.PI / 2, wrist: 0, roll: 0, gripper: 3.13 },
        pose: { x: 356, y: 0, z: 223, tilt: 0, side: [[0, 0], [40, 237], [184, 237], [356, 223]], top: [[0, 0], [40, 0], [184, 0], [356, 0]] },
        distance_mm: 10,
      });
    }
    if (path.startsWith("/api/move/")) {
      if (server.reject) return json(server.reject, server.reject.status);
      return json({ id: 1, status: "sent", label: "x", estimated_s: 0.5 });
    }
    return json({ ok: true });
  });
  vi.stubGlobal("fetch", fetchMock);
  return server;
}
