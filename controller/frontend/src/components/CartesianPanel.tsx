// the main "move the gripper" panel: arrow pad + raise/lower + x/y/z readout
// directions are from the operator's seat, backend/safety.py turns them into robot x/y

import type { ReactElement } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronsDown, ChevronsUp, Move, UserRound } from "lucide-react";
import { useStation } from "../hooks/useStation";
import { usePreferences } from "../hooks/usePreferences";
import { fmtNum } from "../services/format";
import type { Direction } from "../services/types";
import { Blocked, MoveButton, Panel, Segmented } from "./ui";

export function useStepChoice(kind: "cart" | "joint") {
  const { config, state } = useStation();
  const { prefs, set } = usePreferences();
  const caps = state?.robot.capabilities;
  const lists = kind === "cart"
    ? { fine: config?.cartesian.fine_steps_mm ?? [2, 5], normal: config?.cartesian.normal_steps_mm ?? [10, 20] }
    : { fine: config?.joint_jog.fine_steps_deg ?? [0.5, 1, 2], normal: config?.joint_jog.normal_steps_deg ?? [5, 10] };
  const max = kind === "cart" ? caps?.max_cartesian_step_mm ?? Infinity : caps?.max_joint_step_deg ?? Infinity;
  const mode = prefs.stepMode;
  const options = lists[mode];
  const prefKey = kind === "cart" ? "cartStep" : "jointStep";
  const idx = Math.min(prefs[prefKey][mode], options.length - 1);
  let step = options[idx];
  if (step > max) step = Math.max(...options.filter((v) => v <= max), Math.min(...lists.fine));
  return {
    mode,
    step: Math.min(step, max),
    options,
    max,
    setMode: (m: "fine" | "normal") => set("stepMode", m),
    setIndex: (i: number) => set(prefKey, { ...prefs[prefKey], [mode]: i }),
    idx,
  };
}

export function StepPicker({ kind, unit }: { kind: "cart" | "joint"; unit: string }) {
  const s = useStepChoice(kind);
  return (
    <div className="stepbar">
      <Segmented label="Positioning mode" value={s.mode} onChange={s.setMode} size="sm"
        options={[{ value: "fine", label: "Fine", title: "Fine positioning (key 1)" }, { value: "normal", label: "Normal", title: "Normal positioning (key 2)" }]} />
      <div className="segmented seg-sm" role="radiogroup" aria-label={`Step size in ${unit === "°" ? "degrees" : "millimetres"}`}>
        {s.options.map((v, i) => {
          const tooBig = v > s.max;
          const on = s.step === v && !tooBig;
          return (
            <button key={v} type="button" role="radio" aria-checked={on} className={on ? "on" : ""} tabIndex={on ? 0 : -1}
              aria-disabled={tooBig || undefined} title={tooBig ? "Larger steps are disabled during commissioning" : undefined}
              onClick={() => !tooBig && s.setIndex(i)}>
              {v}<span className="unit">{unit}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

const DIRS: Record<Direction, { name: string; label: string; hint: string; key: string; icon: ReactElement }> = {
  forward: { name: "Move forward", label: "Forward", hint: "Away from you", key: "↑", icon: <ArrowUp size={22} strokeWidth={2.2} /> },
  backward: { name: "Move back", label: "Back", hint: "Toward you", key: "↓", icon: <ArrowDown size={22} strokeWidth={2.2} /> },
  left: { name: "Move left", label: "Left", hint: "To your left", key: "←", icon: <ArrowLeft size={22} strokeWidth={2.2} /> },
  right: { name: "Move right", label: "Right", hint: "To your right", key: "→", icon: <ArrowRight size={22} strokeWidth={2.2} /> },
  up: { name: "Raise gripper", label: "Raise", hint: "Lift the gripper", key: "R", icon: <ChevronsUp size={22} strokeWidth={2.2} /> },
  down: { name: "Lower gripper", label: "Lower", hint: "Lower the gripper toward the table", key: "F", icon: <ChevronsDown size={22} strokeWidth={2.2} /> },
};

export function CartesianPanel() {
  const { state, moveCartesian, waitForIdle, hasControl } = useStation();
  const { prefs } = usePreferences();
  const { step } = useStepChoice("cart");
  const r = state?.robot;
  const cap = r?.capabilities.cartesian;
  const reason = !cap ? "Not connected" : !cap.allowed ? cap.reason : !hasControl ? "This console does not hold control" : null;
  const t = r?.telemetry;
  const req = r?.requested?.pose;

  const btn = (d: Direction, extra = "") => (
    <MoveButton
      key={d}
      className={`dir dir-${d} ${extra}`}
      label={DIRS[d].name}
      hint={`${DIRS[d].hint}, ${step} millimetres`}
      icon={DIRS[d].icon}
      shortcut={DIRS[d].key}
      blockedReason={reason}
      repeat={prefs.repeatWhileHeld}
      waitForIdle={waitForIdle}
      onStep={(m) => moveCartesian(d, step, m)}
    >
      {DIRS[d].label}
    </MoveButton>
  );

  const axis = (name: string, v: number | undefined, rq: number | undefined) => (
    <div className="stat">
      <dt>{name}</dt>
      <dd>
        <span className="stat-val">{fmtNum(v)}</span>
        <span className="stat-req" title="Last requested">{rq === undefined ? "—" : `→ ${fmtNum(rq)}`}</span>
      </dd>
    </div>
  );

  return (
    <Panel title="Move" tag="XYZ" icon={<Move size={16} />} className="cartesian"
      actions={<span className="panel-meta">relative to you</span>}>
      <StepPicker kind="cart" unit="mm" />

      <div className="cart-grid">
        <div className="dpad" role="group" aria-label="Move across the table">
          <span />
          {btn("forward")}
          <span />
          {btn("left")}
          <div className="dpad-center" aria-hidden title="Your position">
            <UserRound size={16} />
          </div>
          {btn("right")}
          <span />
          {btn("backward")}
          <span />
        </div>
        <div className="vstack" role="group" aria-label="Raise or lower the gripper">
          {btn("up", "vert")}
          {btn("down", "vert")}
        </div>
      </div>
      <Blocked reason={reason} />

      <dl className="stats" aria-label={`Gripper position in millimetres, ${t?.source === "simulated" ? "simulated" : "measured"}`}>
        {axis("X", t?.x, req?.x)}
        {axis("Y", t?.y, req?.y)}
        {axis("Z", t?.z, req?.z)}
      </dl>
      <p className="fine-print">
        {t ? (t.source === "simulated" ? "Simulated" : "Measured") : "No feedback"}{t && !t.fresh ? " · stale" : ""} · mm · +X forward from base, +Y arm's left, Z 0 = shoulder height
      </p>
    </Panel>
  );
}
