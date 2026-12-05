import type { ReactElement } from "react";
import { ArrowBigDown, ArrowBigLeft, ArrowBigRight, ArrowBigUp, ChevronsDown, ChevronsUp, Move, UserRound } from "lucide-react";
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
    <div className="step-picker">
      <Segmented label="Positioning mode" value={s.mode} onChange={s.setMode} size="sm"
        options={[{ value: "fine", label: "Fine", title: "Fine positioning (key 1)" }, { value: "normal", label: "Normal", title: "Normal positioning (key 2)" }]} />
      <div className="chips" role="radiogroup" aria-label={`Step size (${unit})`}>
        {s.options.map((v, i) => {
          const tooBig = v > s.max;
          return (
            <button key={v} type="button" role="radio" aria-checked={s.step === v && !tooBig} className={`chip ${s.step === v ? "on" : ""}`}
              aria-disabled={tooBig || undefined} title={tooBig ? "Larger steps are disabled during commissioning" : undefined}
              onClick={() => !tooBig && s.setIndex(i)}>
              {v} {unit}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const DIRS: Record<Direction, { label: string; name: string; hint: string; key: string; icon: ReactElement }> = {
  forward: { name: "Move forward", label: "Forward", hint: "Away from you", key: "↑", icon: <ArrowBigUp size={30} /> },
  backward: { name: "Move back", label: "Back", hint: "Toward you", key: "↓", icon: <ArrowBigDown size={30} /> },
  left: { name: "Move left", label: "Left", hint: "To your left", key: "←", icon: <ArrowBigLeft size={30} /> },
  right: { name: "Move right", label: "Right", hint: "To your right", key: "→", icon: <ArrowBigRight size={30} /> },
  up: { name: "Raise gripper", label: "Raise", hint: "Lift the gripper", key: "R", icon: <ChevronsUp size={30} /> },
  down: { name: "Lower gripper", label: "Lower", hint: "Lower the gripper toward the table", key: "F", icon: <ChevronsDown size={30} /> },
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
      <span className="dir-name">{DIRS[d].label}</span>
      <span className="dir-hint">{DIRS[d].hint}</span>
    </MoveButton>
  );

  return (
    <Panel title="Move the gripper" icon={<Move size={18} />} accent="move" className="cartesian">
      <p className="panel-lede">Directions are from <strong>your</strong> seat{r?.mode === "hardware" && r.capabilities.restricted ? " (verify each one during commissioning)" : ""}.</p>
      <StepPicker kind="cart" unit="mm" />

      <div className="cart-grid">
        <div className="dpad" role="group" aria-label="Move across the table">
          <span className="dpad-cell" />
          {btn("forward")}
          <span className="dpad-cell" />
          {btn("left")}
          <div className="dpad-center" aria-hidden>
            <UserRound size={18} />
            <span>you</span>
          </div>
          {btn("right")}
          <span className="dpad-cell" />
          {btn("backward")}
          <span className="dpad-cell" />
        </div>
        <div className="vstack" role="group" aria-label="Raise or lower the gripper">
          {btn("up", "vert")}
          <div className="vstack-z" aria-hidden>
            <span>Z</span>
            <strong>{fmtNum(t?.z, 0)}</strong>
          </div>
          {btn("down", "vert")}
        </div>
      </div>
      <Blocked reason={reason} />

      <table className="readout" aria-label="Gripper position in millimetres">
        <thead>
          <tr>
            <th scope="col"><span className="sr-only">Value</span></th>
            <th scope="col">X</th>
            <th scope="col">Y</th>
            <th scope="col">Z</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">{t ? (t.source === "simulated" ? "Simulated" : "Measured") : "Measured"}{t && !t.fresh ? " (stale)" : ""}</th>
            <td>{fmtNum(t?.x)}</td>
            <td>{fmtNum(t?.y)}</td>
            <td>{fmtNum(t?.z)}</td>
          </tr>
          <tr className="requested">
            <th scope="row">Requested</th>
            <td>{fmtNum(req?.x)}</td>
            <td>{fmtNum(req?.y)}</td>
            <td>{fmtNum(req?.z)}</td>
          </tr>
        </tbody>
      </table>
      <p className="fine-print">Robot frame: +X forward from the base, +Y to the arm's left, Z = 0 at shoulder height (not the table).</p>
    </Panel>
  );
}
