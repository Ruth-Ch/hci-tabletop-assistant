// right column: gripper, wrist (tilt/rotate), and the fold-out individual joints panel

import { useState, type ReactElement } from "react";
import { ChevronsLeftRight, Grip, Hand, Minus, Plus, RotateCw } from "lucide-react";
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
  const fullReason = reason ?? (restricted ? "Full open/grip unlock after the gripper values are verified; use small steps" : null);

  return (
    <Panel title="Gripper" tag="J6" icon={<Hand size={16} />} className="gripper"
      actions={<span className="panel-meta mono">{pct === null ? "—" : `${Math.max(0, Math.min(100, pct))}% closed`}</span>}>
      <div className="grip-main">
        <MoveButton className="tool-btn" label="Open gripper" hint="Open the jaws fully" icon={<ChevronsLeftRight size={20} />} shortcut="O"
          blockedReason={fullReason} repeat={false} waitForIdle={waitForIdle} onStep={(m) => moveGripper("open", null, m)}>
          Open
        </MoveButton>
        <MoveButton className="tool-btn" label="Close to grip position" hint={`Close to the configured grip value (${g?.grip_rad ?? "?"} rad), not fully`} icon={<Grip size={20} />} shortcut="G"
          blockedReason={fullReason} repeat={false} waitForIdle={waitForIdle} onStep={(m) => moveGripper("grip", null, m)}>
          Grip
        </MoveButton>
      </div>

      <div className="gauge" role="meter" aria-label="Gripper position" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined}
        aria-valuetext={pct === null ? "unknown" : `${pct} percent closed, ${fmtAngle(value, "rad")}`}>
        <div className="gauge-track">
          <div className="gauge-fill" style={{ width: `${Math.max(0, Math.min(100, pct ?? 0))}%` }} />
          <div className="gauge-mark" style={{ left: `${gripPct}%` }} title="Grip position" />
        </div>
        <div className="gauge-labels">
          <span>Open</span>
          <span className="mono">{fmtAngle(value, prefs.angleUnit)}</span>
          <span>Closed</span>
        </div>
      </div>

      <div className="row-between">
        <div className="btn-pair">
          <MoveButton className="step-btn" label={`Open a little (${step}°)`} icon={<Minus size={16} />} shortcut="["
            blockedReason={reason} repeat={prefs.repeatWhileHeld} waitForIdle={waitForIdle} onStep={(m) => moveGripper("open_step", step, m)}>
            {step}°
          </MoveButton>
          <MoveButton className="step-btn" label={`Close a little (${step}°)`} icon={<Plus size={16} />} shortcut="]"
            blockedReason={reason} repeat={prefs.repeatWhileHeld} waitForIdle={waitForIdle} onStep={(m) => moveGripper("close_step", step, m)}>
            {step}°
          </MoveButton>
        </div>
        <Segmented label="Gripper step" size="sm" value={fine ? "fine" : "normal"} onChange={(v) => setFine(v === "fine")}
          options={[{ value: "fine", label: "Fine" }, { value: "normal", label: "Normal" }]} />
      </div>
      <Blocked reason={restricted && !reason ? fullReason : reason} />
      <p className="fine-print">Shows position, not jaw width. Grip stops at {g?.grip_rad ?? "?"} rad{g && !g.verified ? " (provisional)" : ""}, short of fully closed.</p>
    </Panel>
  );
}

// ------------------------------------------------------------------ Wrist
function TiltGlyph({ down }: { down: boolean }) {
  return (
    <svg viewBox="0 0 40 24" width="34" height="20" aria-hidden className="glyph">
      <line x1="3" y1="12" x2="17" y2="12" className="g-base" />
      <circle cx="19" cy="12" r="2.6" className="g-joint" />
      <line x1="19" y1="12" x2={down ? 34 : 34} y2={down ? 20 : 4} className="g-tool" />
    </svg>
  );
}
function RollGlyph({ cw }: { cw: boolean }) {
  return (
    <svg viewBox="0 0 40 24" width="34" height="20" aria-hidden className="glyph">
      <circle cx="20" cy="12" r="3" className="g-joint" />
      <path d={cw ? "M9 12a11 9 0 0 1 22 0" : "M31 12a11 9 0 0 0 -22 0"} className="g-tool" fill="none" />
      <path d={cw ? "M31 12l-3.5-3M31 12l2.2-3.8" : "M9 12l3.5-3M9 12l-2.2-3.8"} className="g-tool" fill="none" />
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
    <MoveButton className="tool-btn" label={`${label} ${step}°`} hint={hint} icon={icon} shortcut={key} blockedReason={reason}
      repeat={prefs.repeatWhileHeld} waitForIdle={waitForIdle} onStep={(m) => moveOrientation(action, step, m)}>
      {label}
    </MoveButton>
  );
  return (
    <Panel title="Wrist" tag="J4·J5" icon={<RotateCw size={16} />} className="wrist" actions={<span className="panel-meta mono">{step}° steps</span>}>
      <div className="wrist-group" role="group" aria-labelledby="tilt-h">
        <div className="group-head">
          <h3 id="tilt-h">Tilt</h3>
          <span className="muted">nods the gripper · <span className="mono">{fmtAngle(j?.wrist, prefs.angleUnit)}</span></span>
        </div>
        <div className="btn-grid-2">
          {mk("tilt_up", "Tilt up", "Point the gripper higher", "T", <TiltGlyph down={false} />)}
          {mk("tilt_down", "Tilt down", "Point the gripper toward the table", "B", <TiltGlyph down />)}
        </div>
      </div>
      <div className="wrist-group" role="group" aria-labelledby="roll-h">
        <div className="group-head">
          <h3 id="roll-h">Rotate</h3>
          <span className="muted">spins the gripper · <span className="mono">{fmtAngle(j?.roll, prefs.angleUnit)}</span></span>
        </div>
        <div className="btn-grid-2">
          {mk("rotate_ccw", "Counter‑clockwise", "Spin the gripper counter-clockwise", "Q", <RollGlyph cw={false} />)}
          {mk("rotate_cw", "Clockwise", "Spin the gripper clockwise", "E", <RollGlyph cw />)}
        </div>
      </div>
      <Blocked reason={reason} />
      <p className="fine-print">Step size is shared with the joint controls. Directions are provisional until verified on the arm.</p>
    </Panel>
  );
}

// ----------------------------------------------------------------- Joints
const JOINT_INFO: { key: Exclude<JointKey, "gripper">; name: string; what: string; plus: string; minus: string }[] = [
  { key: "base", name: "Base", what: "Turns the whole arm", plus: "+ (toward arm's left)", minus: "− (toward arm's right)" },
  { key: "shoulder", name: "Shoulder", what: "Leans the upper arm", plus: "+ (lean forward)", minus: "− (lean back)" },
  { key: "elbow", name: "Elbow", what: "Bends the forearm", plus: "+ (bend down)", minus: "− (bend up)" },
  { key: "wrist", name: "Wrist tilt", what: "Nods the gripper", plus: "+ (tilt down)", minus: "− (tilt up)" },
  { key: "roll", name: "Wrist rotation", what: "Spins the gripper", plus: "+", minus: "−" },
];

export function JointWorkspace() {
  const { state, config, moveJoint, waitForIdle } = useStation();
  const { prefs, set } = usePreferences();
  const reason = useReason("joint");
  const { step } = useStepChoice("joint");
  const j = state?.robot.telemetry?.joints;
  const lim = config?.joint_limits;
  return (
    <details className="panel joints">
      <summary className="panel-head">
        <h2>
          <span className="panel-tag" aria-hidden>J1–J5</span>
          Individual joints
        </h2>
        <span className="panel-meta">advanced</span>
      </summary>
      <div className="panel-body">
        <div className="row-between">
          <StepPicker kind="joint" unit="°" />
          <Segmented label="Angle unit" size="sm" value={prefs.angleUnit} onChange={(v) => set("angleUnit", v)}
            options={[{ value: "deg", label: "deg" }, { value: "rad", label: "rad" }]} />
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
                  <span className="mono">{fmtAngle(v, prefs.angleUnit)}</span>
                  <div className="limit-bar" aria-hidden>
                    {pos !== null && <span style={{ left: `${Math.max(0, Math.min(100, pos))}%` }} />}
                  </div>
                  <small className="mono">
                    {prefs.angleUnit === "deg" ? `${(lo * DEG).toFixed(0)}° … ${(hi * DEG).toFixed(0)}°` : `${lo.toFixed(2)} … ${hi.toFixed(2)}`}
                  </small>
                </div>
                <div className="btn-pair">
                  <MoveButton iconOnly className="step-btn icon-only" label={`${info.name} ${info.minus} ${step} degrees`} icon={<Minus size={16} />} blockedReason={reason}
                    repeat={prefs.repeatWhileHeld} waitForIdle={waitForIdle} onStep={(m) => moveJoint(info.key, -1, step, m)} />
                  <MoveButton iconOnly className="step-btn icon-only" label={`${info.name} ${info.plus} ${step} degrees`} icon={<Plus size={16} />} blockedReason={reason}
                    repeat={prefs.repeatWhileHeld} waitForIdle={waitForIdle} onStep={(m) => moveJoint(info.key, 1, step, m)} />
                </div>
              </li>
            );
          })}
        </ul>
        <Blocked reason={reason} />
        <p className="fine-print">Limits from Settings{lim && !lim.verified ? " (not yet verified on the arm)" : ""}. Joints stop at a limit instead of passing it. The gripper has its own panel.</p>
      </div>
    </details>
  );
}
