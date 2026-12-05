import { useState, type ReactElement } from "react";
import { ChevronsLeftRight, Grip, Hand, Minus, Plus, RotateCcw, RotateCw, ArrowDownToLine, ArrowUpFromLine, SlidersHorizontal } from "lucide-react";
import { useStation } from "../hooks/useStation";
import { usePreferences } from "../hooks/usePreferences";
import { DEG, fmtAngle } from "../services/format";
import type { JointKey } from "../services/types";
import { Blocked, MoveButton, Panel, Segmented } from "./ui";
import { StepPicker, useStepChoice } from "./CartesianPanel";

function useReason(cap: "gripper" | "joint") {
  const { state, hasControl } = useStation();
  const c = state?.robot.capabilities[cap];
  if (!c) return "Not connected";
  if (!c.allowed) return c.reason;
  return hasControl ? null : "This console does not hold control";
}

// ---------------------------------------------------------------- Gripper
export function GripperPanel() {
  const { state, config, moveGripper, waitForIdle } = useStation();
  const { prefs } = usePreferences();
  const reason = useReason("gripper");
  const restricted = !!state?.robot.capabilities.restricted;
  const g = config?.gripper;
  const [fine, setFine] = useState(true);
  const step = Math.min(fine ? g?.fine_step_deg ?? 3 : g?.normal_step_deg ?? 10, state?.robot.capabilities.max_gripper_step_deg ?? 99);
  const value = state?.robot.telemetry?.joints.gripper;
  const pct = g && value !== undefined ? Math.round(((value - g.open_rad) / (g.closed_rad - g.open_rad)) * 100) : null;
  const gripPct = g ? ((g.grip_rad - g.open_rad) / (g.closed_rad - g.open_rad)) * 100 : 0;
  const fullReason = reason ?? (restricted ? "Verify gripper values first; use the small steps" : null);

  return (
    <Panel title="Gripper" icon={<Hand size={18} />} accent="grip" className="gripper">
      <div className="grip-main">
        <MoveButton className="tool-btn grip-open" label="Open gripper" hint="Open the jaws fully" icon={<ChevronsLeftRight size={24} />} shortcut="O"
          blockedReason={fullReason} repeat={false} waitForIdle={waitForIdle} onStep={(m) => moveGripper("open", null, m)}>
          Open
        </MoveButton>
        <MoveButton className="tool-btn grip-close" label="Close to grip position" hint={`Close to the configured grip value (${g?.grip_rad ?? "?"} rad), not fully`} icon={<Grip size={24} />} shortcut="G"
          blockedReason={fullReason} repeat={false} waitForIdle={waitForIdle} onStep={(m) => moveGripper("grip", null, m)}>
          Grip
        </MoveButton>
      </div>
      <div className="grip-steps">
        <MoveButton className="step-btn" label={`Open a little (${step}°)`} icon={<Minus size={18} />} shortcut="["
          blockedReason={reason} repeat={prefs.repeatWhileHeld} waitForIdle={waitForIdle} onStep={(m) => moveGripper("open_step", step, m)}>
          Open {step}°
        </MoveButton>
        <MoveButton className="step-btn" label={`Close a little (${step}°)`} icon={<Plus size={18} />} shortcut="]"
          blockedReason={reason} repeat={prefs.repeatWhileHeld} waitForIdle={waitForIdle} onStep={(m) => moveGripper("close_step", step, m)}>
          Close {step}°
        </MoveButton>
        <Segmented label="Gripper step" size="sm" value={fine ? "fine" : "normal"} onChange={(v) => setFine(v === "fine")}
          options={[{ value: "fine", label: "Fine" }, { value: "normal", label: "Normal" }]} />
      </div>
      <div className="gauge" role="meter" aria-label="Gripper position" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined}
        aria-valuetext={pct === null ? "unknown" : `${pct} percent closed, ${fmtAngle(value, "rad")}`}>
        <div className="gauge-track">
          <div className="gauge-fill" style={{ width: `${Math.max(0, Math.min(100, pct ?? 0))}%` }} />
          <div className="gauge-mark" style={{ left: `${gripPct}%` }} title="Configured grip position" />
        </div>
        <div className="gauge-labels">
          <span>Open</span>
          <strong>{pct === null ? "—" : `${pct}% closed`} · {fmtAngle(value, prefs.angleUnit)}</strong>
          <span>Closed</span>
        </div>
      </div>
      <p className="fine-print">Position only — jaw opening width is not calibrated. "Grip" stops at {g?.grip_rad ?? "?"} rad{g && !g.verified ? " (provisional)" : ""}, short of fully closed.</p>
      <Blocked reason={reason} />
    </Panel>
  );
}

// ------------------------------------------------------------------ Wrist
function TiltIcon({ down }: { down: boolean }) {
  return (
    <svg viewBox="0 0 48 32" width="44" height="30" aria-hidden className="mini-illus">
      <rect x="2" y="12" width="20" height="8" rx="3" />
      <circle cx="24" cy="16" r="4" />
      <g transform={`rotate(${down ? 35 : -35} 24 16)`}>
        <rect x="26" y="13" width="18" height="6" rx="2" className="accent" />
      </g>
    </svg>
  );
}
function RollIcon({ cw }: { cw: boolean }) {
  return (
    <svg viewBox="0 0 48 32" width="44" height="30" aria-hidden className="mini-illus">
      <ellipse cx="24" cy="16" rx="9" ry="12" />
      <path d={cw ? "M12 8 A14 14 0 0 1 36 8" : "M36 8 A14 14 0 0 0 12 8"} className="accent-stroke" fill="none" />
      <path d={cw ? "M36 8 l-5 -2 m5 2 l-1 5" : "M12 8 l5 -2 m-5 2 l1 5"} className="accent-stroke" fill="none" />
    </svg>
  );
}

export function WristPanel() {
  const { state, moveOrientation, waitForIdle } = useStation();
  const { prefs } = usePreferences();
  const reason = useReason("joint");
  const { step } = useStepChoice("joint");
  const j = state?.robot.telemetry?.joints;
  const mk = (action: string, label: string, hint: string, key: string, icon: ReactElement) => (
    <MoveButton className="tool-btn wrist-btn" label={`${label} ${step}°`} hint={hint} icon={icon} shortcut={key} blockedReason={reason}
      repeat={prefs.repeatWhileHeld} waitForIdle={waitForIdle} onStep={(m) => moveOrientation(action, step, m)}>
      {label}
    </MoveButton>
  );
  return (
    <Panel title="Wrist" icon={<RotateCw size={18} />} accent="wrist" className="wrist">
      <div className="wrist-groups">
        <div role="group" aria-labelledby="tilt-h" className="wrist-group">
          <h3 id="tilt-h">Tilt <span className="muted">— nods the gripper (pitch)</span></h3>
          <div className="wrist-row">
            {mk("tilt_up", "Tilt up", "Point the gripper higher", "T", <span className="icon-pair"><ArrowUpFromLine size={18} /><TiltIcon down={false} /></span>)}
            {mk("tilt_down", "Tilt down", "Point the gripper toward the table", "B", <span className="icon-pair"><ArrowDownToLine size={18} /><TiltIcon down /></span>)}
          </div>
          <p className="joint-now">Now {fmtAngle(j?.wrist, prefs.angleUnit)}</p>
        </div>
        <div role="group" aria-labelledby="roll-h" className="wrist-group">
          <h3 id="roll-h">Rotate <span className="muted">— spins the gripper (roll)</span></h3>
          <div className="wrist-row">
            {mk("rotate_ccw", "Counter‑clockwise", "Spin the gripper counter-clockwise", "Q", <span className="icon-pair"><RotateCcw size={18} /><RollIcon cw={false} /></span>)}
            {mk("rotate_cw", "Clockwise", "Spin the gripper clockwise", "E", <span className="icon-pair"><RotateCw size={18} /><RollIcon cw /></span>)}
          </div>
          <p className="joint-now">Now {fmtAngle(j?.roll, prefs.angleUnit)}</p>
        </div>
      </div>
      <p className="fine-print">Step {step}° (shared with joint controls). Directions are provisional until verified on the arm.</p>
      <Blocked reason={reason} />
    </Panel>
  );
}

// ----------------------------------------------------------------- Joints
const JOINT_INFO: { key: Exclude<JointKey, "gripper">; name: string; what: string; plus: string; minus: string }[] = [
  { key: "base", name: "Base", what: "Turns the whole arm around its vertical axis.", plus: "+ (toward arm's left)", minus: "− (toward arm's right)" },
  { key: "shoulder", name: "Shoulder", what: "Leans the upper arm forward/down or back/up.", plus: "+ (lean forward)", minus: "− (lean back)" },
  { key: "elbow", name: "Elbow", what: "Bends the forearm down or up.", plus: "+ (bend down)", minus: "− (bend up)" },
  { key: "wrist", name: "Wrist tilt", what: "Nods the gripper up or down.", plus: "+ (tilt down)", minus: "− (tilt up)" },
  { key: "roll", name: "Wrist rotation", what: "Spins the gripper around its own axis.", plus: "+", minus: "−" },
];

export function JointWorkspace() {
  const { state, config, moveJoint, waitForIdle } = useStation();
  const { prefs, set } = usePreferences();
  const reason = useReason("joint");
  const { step } = useStepChoice("joint");
  const j = state?.robot.telemetry?.joints;
  const lim = config?.joint_limits;
  return (
    <details className="panel joints" data-accent="joint">
      <summary className="panel-head">
        <h2>
          <span className="panel-icon" aria-hidden><SlidersHorizontal size={18} /></span>
          Individual joints <span className="muted">(advanced)</span>
        </h2>
      </summary>
      <div className="panel-body">
        <div className="joints-toolbar">
          <StepPicker kind="joint" unit="°" />
          <Segmented label="Angle unit" size="sm" value={prefs.angleUnit} onChange={(v) => set("angleUnit", v)}
            options={[{ value: "deg", label: "Degrees" }, { value: "rad", label: "Radians" }]} />
        </div>
        <ul className="joint-list">
          {JOINT_INFO.map((info) => {
            const v = j?.[info.key];
            const [lo, hi] = lim?.[info.key] ?? [-Math.PI, Math.PI];
            const pos = v === undefined ? null : ((v - lo) / (hi - lo)) * 100;
            return (
              <li key={info.key} className="joint-row">
                <div className="joint-text">
                  <h3>{info.name}</h3>
                  <p>{info.what}</p>
                </div>
                <div className="joint-value">
                  <strong>{fmtAngle(v, prefs.angleUnit)}</strong>
                  <div className="limit-bar" aria-hidden>
                    {pos !== null && <span style={{ left: `${Math.max(0, Math.min(100, pos))}%` }} />}
                  </div>
                  <small>
                    {prefs.angleUnit === "deg" ? `${(lo * DEG).toFixed(0)}° … ${(hi * DEG).toFixed(0)}°` : `${lo.toFixed(2)} … ${hi.toFixed(2)} rad`}
                    {lim && !lim.verified ? " · unverified" : ""}
                  </small>
                </div>
                <div className="joint-btns">
                  <MoveButton className="step-btn" label={`${info.name} ${info.minus} ${step} degrees`} icon={<Minus size={18} />} blockedReason={reason}
                    repeat={prefs.repeatWhileHeld} waitForIdle={waitForIdle} onStep={(m) => moveJoint(info.key, -1, step, m)}>
                    {step}°
                  </MoveButton>
                  <MoveButton className="step-btn" label={`${info.name} ${info.plus} ${step} degrees`} icon={<Plus size={18} />} blockedReason={reason}
                    repeat={prefs.repeatWhileHeld} waitForIdle={waitForIdle} onStep={(m) => moveJoint(info.key, 1, step, m)}>
                    {step}°
                  </MoveButton>
                </div>
              </li>
            );
          })}
        </ul>
        <p className="fine-print">The gripper is controlled in its own panel. Limits come from Settings; joints stop at the limit instead of passing it.</p>
        <Blocked reason={reason} />
      </div>
    </details>
  );
}
