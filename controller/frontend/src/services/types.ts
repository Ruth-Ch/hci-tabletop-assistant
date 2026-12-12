// types for what the api sends back (mostly robot_service.snapshot() on the backend)

export type JointKey = "base" | "shoulder" | "elbow" | "wrist" | "roll" | "gripper";
export type Joints = Record<JointKey, number>;
export type Direction = "forward" | "backward" | "left" | "right" | "up" | "down";
export type ControlMethod = "button" | "keyboard" | "hold_repeat" | "preset" | "dialog";

export interface PoseGeometry {
  x: number;
  y: number;
  z: number;
  tilt: number;
  side: [number, number][];
  top: [number, number][];
}

export interface Telemetry {
  x: number;
  y: number;
  z: number;
  tilt: number;
  joints: Joints;
  loads: Partial<Joints>;
  pose: PoseGeometry;
  age_s: number | null;
  fresh: boolean;
  source: "measured" | "simulated";
  trusted: boolean;
}

export interface Capability {
  allowed: boolean;
  reason: string | null;
}

export interface Capabilities {
  cartesian: Capability;
  joint: Capability;
  gripper: Capability;
  presets: Capability;
  init: Capability;
  restricted: boolean;
  restricted_reasons: string[];
  max_cartesian_step_mm: number;
  max_joint_step_deg: number;
  max_gripper_step_deg: number;
  busy: boolean;
}

export interface HistoryEntry {
  id: number;
  at: string;
  label: string;
  category: string;
  method: string;
  mode: string | null;
  outcome: "sending" | "sent" | "reached" | "not_confirmed" | "stopped" | "fault" | "failed" | "disconnected";
  detail: string;
  latency_ms: number | null;
}

export interface RobotState {
  connection: { status: "disconnected" | "connecting" | "connected" | "error" | "lost"; kind: string | null; since: string | null; error: string | null; details: Record<string, unknown> };
  mode: "hardware" | "simulation" | null;
  physical: boolean;
  control_enabled: boolean;
  latch: { kind: "stop" | "fault"; reason: string; at: string; source: string } | null;
  busy: { id: number; label: string; category: string } | null;
  owner: { client_id: string; since: string } | null;
  telemetry: Telemetry | null;
  requested: { id: number; label: string; joints: Joints; pose: PoseGeometry } | null;
  kinematics_check: { ok: boolean | null; error_mm: number | null };
  capabilities: Capabilities;
  history: HistoryEntry[];
  last_command: { id: number; at: string; json: string; latency_ms: number; response: string | null } | null;
  last_ok: string | null;
  latency_ms: { last: number | null; avg: number | null; max: number | null };
  feedback_count: number;
}

export interface TaskInfo {
  task_id: string;
  task_label: string;
  started_at: string;
  ended_at: string | null;
  duration_s: number | null;
  outcome: string | null;
  interactions: number;
  stop_events: number;
  errors: number;
  physical_commands: number;
  simulated_commands: number;
  notes: string;
  difficulties: string[];
  elapsed_s?: number;
}

export interface SessionState {
  session: { session_id: string; participant_id: string; condition: string; researcher: string; started_at: string } | null;
  task: TaskInfo | null;
  tasks: TaskInfo[];
  recent_events: Record<string, string | number>[];
}

export interface CameraState {
  status: "off" | "starting" | "warming_up" | "live" | "error" | "unavailable";
  error: string | null;
  index: number | null;
  warmup_left_s: number;
  fps: number;
  overlay: { detections: boolean; boxes: boolean; confidence: boolean };
  detector: { status: string; error: string | null; count: number };
}

export interface ChecklistItem {
  id: string;
  category: "safety" | "verification";
  text: string;
  checked: boolean;
  by?: string;
  at?: string;
}

export interface CommissioningState {
  items: ChecklistItem[];
  firmware_version: string;
  complete: boolean;
  safety_complete: boolean;
}

export interface AppState {
  robot: RobotState;
  session: SessionState;
  camera: CameraState;
  commissioning: CommissioningState;
}

export interface Preset {
  id: string;
  name: string;
  mode: "hardware" | "simulation";
  joints: Joints;
  pose: { x: number; y: number; z: number; tilt: number };
  captured_at: string;
  transport: string;
  notes: string;
  imported: boolean;
}

export type Config = {
  connection: { serial_port: string; baud_rate: number; http_host: string; http_timeout_s: number };
  telemetry: { poll_hz: number; stale_after_s: number; http_feedback_verified: boolean };
  motion: { joint_speed: number; joint_acc: number; gripper_speed: number; gripper_acc: number; reach_tolerance_deg: number; gripper_reach_tolerance_deg: number; timeout_margin_s: number; stop_sends_hold: boolean; verified: boolean };
  cartesian: { fine_steps_mm: number[]; normal_steps_mm: number[]; max_step_mm: number; max_joint_change_deg: number };
  joint_jog: { fine_steps_deg: number[]; normal_steps_deg: number[]; max_step_deg: number };
  operator_frame: { facing_deg: number; tilt_down_sign: number; roll_cw_sign: number; verified: boolean };
  workspace: { x_min: number; x_max: number; y_min: number; y_max: number; z_min: number; z_max: number; verified: boolean; source: string };
  joint_limits: Record<JointKey, [number, number]> & { verified: boolean; source: string };
  gripper: { open_rad: number; grip_rad: number; closed_rad: number; fine_step_deg: number; normal_step_deg: number; verified: boolean };
  presets: { max_travel_mm: number; max_joint_travel_deg: number };
  kinematics: { crosscheck_tolerance_mm: number };
  camera: { index: number; backend: string; warmup_s: number; width: number; height: number; jpeg_quality: number; model_path: string; detect_conf: number };
  research: { conditions: string[] };
};
