// the tool column next to the sheet.
// before you can move anything it shows "get ready" (pick an arm, turn control on).
// after that: one step control for everything, the move pad, the hand, joints,
// saved positions. in participant view only the pad and open/grip are left.

import { useEffect, useState, type ReactElement } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Cable, ChevronsDown, ChevronsUp, FlaskConical, Minus, Plus, UserRound, Wifi } from "lucide-react";
import { useStation } from "../hooks/useStation";
import { usePreferences } from "../hooks/usePreferences";
import { api } from "../services/api";
import { DEG, fmtAngle } from "../services/format";
import type { Direction, Preset } from "../services/types";
import { usePreview, type PreviewRequest } from "../hooks/usePreview";
import { MoveButton, Segmented } from "./ui";
import { GLOBAL_REASONS } from "./Banners";
import { GoDialog } from "./PresetsPanel";
import type { DialogName } from "./TopBar";

// ------------------------------------------------------------------ steps
// one step setting for the whole station. fine/normal picks the list, the index
// picks the value. the same index is used for mm (move) and degrees (wrist/joints)
// so "small" means small everywhere
export function useStepChoice(kind: "cart" | "joint" | "grip") {
  const { config, state } = useStation();
  const { prefs, set } = usePreferences();
  const caps = state?.robot.capabilities;
  const mode = prefs.stepMode;
  // fallbacks are only for the split second before /api/config loads
  const cartList = (mode === "fine" ? config?.cartesian.fine_steps_mm : config?.cartesian.normal_steps_mm) ?? (mode === "fine" ? [2, 5] : [10, 20]);
  const jointList = (mode === "fine" ? config?.joint_jog.fine_steps_deg : config?.joint_jog.normal_steps_deg) ?? (mode === "fine" ? [0.5, 1, 2] : [5, 10]);
  const idx = Math.min(prefs.cartStep[mode] ?? 0, cartList.length - 1);
  const capMax = kind === "cart" ? caps?.max_cartesian_step_mm : kind === "joint" ? caps?.max_joint_step_deg : caps?.max_gripper_step_deg;
  let raw: number;
  if (kind === "cart") raw = cartList[idx];
  else if (kind === "joint") raw = jointList[Math.min(idx, jointList.length - 1)];
  // gripper has its own two values instead of a list (it's a much smaller range)
  else raw = mode === "fine" ? config?.gripper.fine_step_deg ?? 3 : config?.gripper.normal_step_deg ?? 10;
  return {
    mode,
    idx,
    // never offer more than the server allows right now (e.g. before commissioning
    // it caps steps small). the server checks again anyway, this just avoids a refusal
    step: Math.min(raw, capMax ?? Infinity),
    options: cartList,
    jointOptions: jointList,
    max: capMax ?? Infinity,
    setMode: (m: "fine" | "normal") => set("stepMode", m),
    setIndex: (i: number) => set("cartStep", { ...prefs.cartStep, [mode]: i }),
  };
}

function StepControl() {
  const s = useStepChoice("cart");
  return (
    <div className="tool-block">
      <div className="tool-head">
        <h2>Step</h2>
        <span className="tool-meta">one press moves this far</span>
      </div>
      <div className="stepbar">
        <Segmented label="Step size" value={s.mode} onChange={s.setMode} size="sm"
          options={[{ value: "fine", label: "Fine", title: "Fine, zooms the drawing in (key 1)" }, { value: "normal", label: "Normal", title: "Normal (key 2)" }]} />
        <div className="segmented seg-sm" role="radiogroup" aria-label="Step value">
          {s.options.map((v, i) => {
            const tooBig = v > s.max;
            const on = s.idx === i && !tooBig;
            const deg = s.jointOptions[Math.min(i, s.jointOptions.length - 1)];
            return (
              <button key={v} type="button" role="radio" aria-checked={on} className={on ? "on" : ""} tabIndex={on ? 0 : -1}
                aria-disabled={tooBig || undefined} aria-label={`${v} millimetres, ${deg} degrees`}
                title={tooBig ? "Too big until commissioning is done" : undefined}
                onClick={() => !tooBig && s.setIndex(i)}>
                {v}<span className="unit">mm</span> <span className="unit">· {deg}°</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// -------------------------------------------------------------- move pad
const DIRS: Record<Direction, { name: string; label: string; hint: string; key: string; icon: ReactElement }> = {
  forward: { name: "Move forward", label: "Forward", hint: "Away from you", key: "↑", icon: <ArrowUp size={22} strokeWidth={2.2} /> },
  backward: { name: "Move back", label: "Back", hint: "Toward you", key: "↓", icon: <ArrowDown size={22} strokeWidth={2.2} /> },
  left: { name: "Move left", label: "Left", hint: "To your left", key: "←", icon: <ArrowLeft size={22} strokeWidth={2.2} /> },
  right: { name: "Move right", label: "Right", hint: "To your right", key: "→", icon: <ArrowRight size={22} strokeWidth={2.2} /> },
  up: { name: "Raise gripper", label: "Raise", hint: "Lift the gripper", key: "R", icon: <ChevronsUp size={22} strokeWidth={2.2} /> },
  down: { name: "Lower gripper", label: "Lower", hint: "Lower the gripper toward the table", key: "F", icon: <ChevronsDown size={22} strokeWidth={2.2} /> },
};

// why a group of buttons is off right now, or null if they work.
// shown as the disabled reason on each button (and read out by screen readers)
function useReason(cap: "cartesian" | "gripper" | "joint" | "presets") {
  const { state, hasControl } = useStation();
  const c = state?.robot.capabilities[cap];
  if (!c) return "Not connected";
  if (!c.allowed) return c.reason;
  return hasControl ? null : "This console does not hold control";
}

function MovePad() {
  const { moveCartesian, waitForIdle } = useStation();
  const { prefs } = usePreferences();
  const { step } = useStepChoice("cart");
  const reason = useReason("cartesian");
  const btn = (d: Direction, extra = "") => {
    const preview: PreviewRequest = { kind: "cartesian", body: { direction: d, step_mm: step }, measure: `${step} mm` };
    return (
      <MoveButton key={d} className={`dir dir-${d} ${extra}`} label={DIRS[d].name} hint={`${DIRS[d].hint}, ${step} millimetres`}
        icon={DIRS[d].icon} shortcut={DIRS[d].key} blockedReason={reason} repeat={prefs.repeatWhileHeld}
        waitForIdle={waitForIdle} onStep={(m) => moveCartesian(d, step, m)} preview={preview}>
        {DIRS[d].label}
      </MoveButton>
    );
  };
  return (
    <div className="tool-block">
      <div className="tool-head">
        <h2>Move</h2>
        <span className="tool-meta">directions from your seat</span>
      </div>
      <div className="cart-grid">
        {/* 3x3 grid, the empty spans are the corners. middle is "you" so the
            arrows read as directions from the participant's seat */}
        <div className="dpad" role="group" aria-label="Move across the table">
          <span />
          {btn("forward")}
          <span />
          {btn("left")}
          <div className="dpad-center" aria-hidden title="You"><UserRound size={15} /></div>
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
      {reason && !GLOBAL_REASONS.has(reason) && <p className="tool-note">{reason}</p>}
    </div>
  );
}

// ------------------------------------------------------------------ hand
// little hand-drawn icons for the wrist/jaw buttons. lucide doesn't have
// anything that looks like a gripper tilting so we drew our own
function TiltGlyph({ down }: { down: boolean }) {
  return (
    <svg viewBox="0 0 40 24" width="30" height="18" aria-hidden className="glyph">
      <line x1="3" y1="12" x2="17" y2="12" className="g-base" />
      <circle cx="19" cy="12" r="2.6" className="g-joint" />
      <line x1="19" y1="12" x2="34" y2={down ? 20 : 4} className="g-tool" />
    </svg>
  );
}
function RollGlyph({ cw }: { cw: boolean }) {
  return (
    <svg viewBox="0 0 40 24" width="30" height="18" aria-hidden className="glyph">
      <circle cx="20" cy="12" r="3" className="g-joint" />
      <path d={cw ? "M9 12a11 9 0 0 1 22 0" : "M31 12a11 9 0 0 0 -22 0"} className="g-tool" fill="none" />
      <path d={cw ? "M31 12l-3.5-3M31 12l2.2-3.8" : "M9 12l3.5-3M9 12l-2.2-3.8"} className="g-tool" fill="none" />
    </svg>
  );
}
function JawGlyph({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 40 24" width="30" height="18" aria-hidden className="glyph">
      <line x1="4" y1="12" x2="14" y2="12" className="g-base" />
      <path d={open ? "M14 12L30 4M14 12L30 20" : "M14 12L30 9M14 12L30 15"} className="g-tool" fill="none" />
    </svg>
  );
}

function HandGroup({ compact }: { compact?: boolean }) {
  const { moveGripper, moveOrientation, waitForIdle, state, config } = useStation();
  const { prefs } = usePreferences();
  const grip = useStepChoice("grip");
  const wrist = useStepChoice("joint");
  const gReason = useReason("gripper");
  const jReason = useReason("joint");
  const restricted = !!state?.robot.capabilities.restricted;
  // full open / grip jump straight to a stored value, so they stay locked until
  // someone has checked those values on the real gripper. small steps are always ok
  const fullReason = gReason ?? (restricted ? "Full open and grip unlock once the gripper values are checked. Use the small steps." : null);
  const g = config?.gripper;

  const orient = (action: string, label: string, hint: string, key: string, icon: ReactElement) => (
    <MoveButton className="wrist-btn" label={`${label} ${wrist.step}°`} hint={hint} icon={icon} shortcut={key} blockedReason={jReason}
      repeat={prefs.repeatWhileHeld} waitForIdle={waitForIdle} onStep={(m) => moveOrientation(action, wrist.step, m)}
      preview={{ kind: "orientation", body: { action, step_deg: wrist.step }, measure: `${wrist.step}°` }}>
      {label}
    </MoveButton>
  );

  return (
    <div className="tool-block">
      <div className="tool-head">
        <h2>Hand</h2>
        {!compact && <span className="tool-meta">{g ? `grip stops at ${g.grip_rad} rad` : ""}</span>}
      </div>
      <div className="btn-grid-2">
        <MoveButton className="tool-btn" label="Open gripper" hint="Open the jaws fully" icon={<JawGlyph open />} shortcut="O"
          blockedReason={fullReason} repeat={false} waitForIdle={waitForIdle} onStep={(m) => moveGripper("open", null, m)}
          preview={{ kind: "gripper", body: { action: "open" }, measure: "" }}>
          Open
        </MoveButton>
        <MoveButton className="tool-btn" label="Close to grip position" hint={`Close to the grip value, ${g?.grip_rad ?? "?"} rad`} icon={<JawGlyph open={false} />} shortcut="G"
          blockedReason={fullReason} repeat={false} waitForIdle={waitForIdle} onStep={(m) => moveGripper("grip", null, m)}
          preview={{ kind: "gripper", body: { action: "grip" }, measure: "" }}>
          Grip
        </MoveButton>
      </div>
      {!compact && (
        <>
          <div className="btn-grid-2 tight">
            <MoveButton className="step-btn" label={`Open a little (${grip.step}°)`} icon={<Minus size={15} />} shortcut="["
              blockedReason={gReason} repeat={prefs.repeatWhileHeld} waitForIdle={waitForIdle} onStep={(m) => moveGripper("open_step", grip.step, m)}
              preview={{ kind: "gripper", body: { action: "open_step", step_deg: grip.step }, measure: "" }}>
              Open {grip.step}°
            </MoveButton>
            <MoveButton className="step-btn" label={`Close a little (${grip.step}°)`} icon={<Plus size={15} />} shortcut="]"
              blockedReason={gReason} repeat={prefs.repeatWhileHeld} waitForIdle={waitForIdle} onStep={(m) => moveGripper("close_step", grip.step, m)}
              preview={{ kind: "gripper", body: { action: "close_step", step_deg: grip.step }, measure: "" }}>
              Close {grip.step}°
            </MoveButton>
          </div>
          <div className="btn-grid-4">
            {orient("tilt_up", "Tilt up", "Point the gripper higher", "T", <TiltGlyph down={false} />)}
            {orient("tilt_down", "Tilt down", "Point the gripper at the table", "B", <TiltGlyph down />)}
            {orient("rotate_ccw", "Turn left", "Spin the gripper counter-clockwise", "Q", <RollGlyph cw={false} />)}
            {orient("rotate_cw", "Turn right", "Spin the gripper clockwise", "E", <RollGlyph cw />)}
          </div>
        </>
      )}
      {fullReason && !GLOBAL_REASONS.has(fullReason) && <p className="tool-note">{fullReason}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- joints
// only the big three here. wrist + roll used to be in this list too but then you
// had two different buttons for the same joint
const ARM_JOINTS = [
  { key: "base", name: "Base", plus: "toward arm's left", minus: "toward arm's right" },
  { key: "shoulder", name: "Shoulder", plus: "lean forward", minus: "lean back" },
  { key: "elbow", name: "Elbow", plus: "bend down", minus: "bend up" },
] as const;

function JointsDrawer() {
  const { state, config, moveJoint, waitForIdle } = useStation();
  const { prefs } = usePreferences();
  const reason = useReason("joint");
  const { step } = useStepChoice("joint");
  const j = state?.robot.telemetry?.joints;
  const lim = config?.joint_limits;
  return (
    <details className="tool-block drawer">
      <summary className="tool-head">
        <h2>Joints</h2>
        <span className="tool-meta">one joint at a time</span>
      </summary>
      <ul className="joint-list">
        {ARM_JOINTS.map((info) => {
          const v = j?.[info.key];
          const [lo, hi] = lim?.[info.key] ?? [-Math.PI, Math.PI];
          const pos = v === undefined ? null : ((v - lo) / (hi - lo)) * 100;
          const pv = (sign: 1 | -1): PreviewRequest => ({ kind: "joint", body: { joint: info.key, sign, step_deg: step }, measure: `${step}°` });
          return (
            <li key={info.key} className="joint-row">
              <span className="joint-name">{info.name}</span>
              <div className="joint-value">
                <span className="mono">{fmtAngle(v, prefs.angleUnit)}</span>
                <div className="limit-bar" aria-hidden title={`${(lo * DEG).toFixed(0)}° to ${(hi * DEG).toFixed(0)}°`}>
                  {pos !== null && <span style={{ left: `${Math.max(0, Math.min(100, pos))}%` }} />}
                </div>
              </div>
              <div className="btn-pair">
                <MoveButton iconOnly className="step-btn icon-only" label={`${info.name} ${info.minus}, ${step} degrees`} icon={<Minus size={15} />}
                  blockedReason={reason} repeat={prefs.repeatWhileHeld} waitForIdle={waitForIdle} onStep={(m) => moveJoint(info.key, -1, step, m)} preview={pv(-1)} />
                <MoveButton iconOnly className="step-btn icon-only" label={`${info.name} ${info.plus}, ${step} degrees`} icon={<Plus size={15} />}
                  blockedReason={reason} repeat={prefs.repeatWhileHeld} waitForIdle={waitForIdle} onStep={(m) => moveJoint(info.key, 1, step, m)} preview={pv(1)} />
              </div>
            </li>
          );
        })}
      </ul>
      <p className="tool-note subtle">Wrist and gripper are in Hand.{lim && !lim.verified ? " Limits not checked on the arm yet." : ""}</p>
    </details>
  );
}

// ------------------------------------------------------- saved positions
function SavedPositions({ open }: { open: (d: DialogName) => void }) {
  const { state, run } = useStation();
  const [presets, setPresets] = useState<Preset[]>([]);
  const [name, setName] = useState("");
  const [goTo, setGoTo] = useState<Preset | null>(null);
  const r = state?.robot;
  const load = () => api.get<{ presets: Preset[] }>("/api/presets").then((x) => setPresets(x.presets)).catch(() => {});
  // reload when history changes, which is a lazy way of catching "someone saved or
  // deleted a preset" without a separate event. TODO maybe a presets version number
  useEffect(() => {
    load();
  }, [r?.history.length]);
  // a position saved in the simulator means nothing on the real arm and vice versa
  const usable = presets.filter((p) => p.mode === r?.mode);
  return (
    <details className="tool-block drawer">
      <summary className="tool-head">
        <h2>Saved positions</h2>
        <span className="tool-meta">{usable.length || "none"}</span>
      </summary>
      <form className="inline-form" data-shortcuts="off" onSubmit={(e) => {
        e.preventDefault();
        run(`Saved "${name}"`, () => api.post("/api/presets", { name })).then((ok) => { if (ok) { setName(""); load(); } });
      }}>
        <label className="sr-only" htmlFor="save-name">Name for this position</label>
        <input id="save-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name this position" maxLength={60} required />
        <button className="btn btn-sm" type="submit" disabled={!r?.telemetry?.fresh}>Save</button>
      </form>
      {usable.length > 0 && (
        <ul className="preset-mini">
          {usable.slice(0, 6).map((p) => (
            <li key={p.id}>
              <span>{p.name}</span>
              <PresetGo preset={p} onGo={() => setGoTo(p)} />
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="link-btn" onClick={() => open("review")}>Manage, import, export</button>
      {goTo && <GoDialog preset={goTo} onClose={() => setGoTo(null)} />}
    </details>
  );
}

function PresetGo({ preset, onGo }: { preset: Preset; onGo: () => void }) {
  // hovering Go previews the saved position on the sheet too
  const { show, clear } = usePreview();
  const req: PreviewRequest = { kind: "preset", body: { id: preset.id }, measure: "" };
  return (
    <button type="button" className="btn btn-sm" onClick={onGo} onPointerEnter={() => show(req)} onPointerLeave={clear}
      onFocus={() => show(req)} onBlur={clear} aria-label={`Go to ${preset.name}`}>
      Go…
    </button>
  );
}

// -------------------------------------------------------------- get ready
// what you see before you're allowed to move anything. used to be the full tool
// column with every button greyed out, which told you nothing. now it's just the
// next thing you need to do
function GetReady({ open }: { open: (d: DialogName) => void }) {
  const { state, backendOk, hasControl, claim, startSimulation, run } = useStation();
  const r = state?.robot;
  const com = state?.commissioning;
  if (!backendOk || !r) {
    return (
      <div className="tool-block ready">
        <h2 className="ready-title">Waiting for the control server</h2>
        <p className="ready-text">Start it with <code>python -m backend.app</code> in the controller folder.</p>
      </div>
    );
  }
  if (r.connection.status === "connected" && r.owner && !hasControl) {
    return (
      <div className="tool-block ready">
        <h2 className="ready-title">Another tab has control</h2>
        <p className="ready-text">Only one tab can move the arm. STOP works from any tab.</p>
        <button type="button" className="btn btn-primary btn-lg" onClick={() => (r.mode === "simulation" ? startSimulation() : claim(true))}>Take over</button>
      </div>
    );
  }
  if (r.connection.status !== "connected") {
    return (
      <div className="tool-block ready">
        <h2 className="ready-title">Choose an arm</h2>
        {r.connection.error && <p className="tool-note">{r.connection.error}</p>}
        <div className="choice-keys">
          <button type="button" className="choice-key" onClick={() => startSimulation()} aria-label="Start simulation" aria-describedby="ck-sim">
            <FlaskConical size={22} aria-hidden />
            <span><b>Start simulation</b><small id="ck-sim">Practise with a virtual arm</small></span>
          </button>
          <button type="button" className="choice-key" onClick={() => open("connect")} aria-label="Connect to arm…" aria-describedby="ck-usb">
            <Cable size={22} aria-hidden />
            <span><b>Connect to arm…</b><small id="ck-usb">The real RoArm over USB</small></span>
          </button>
        </div>
        <button type="button" className="link-btn" onClick={() => open("connect")}><Wifi size={13} aria-hidden /> Wi‑Fi instead</button>
      </div>
    );
  }
  // connected, control off
  const sim = r.mode === "simulation";
  const safetyDone = com?.items.filter((i) => i.category === "safety" && i.checked).length ?? 0;
  return (
    <div className="tool-block ready">
      <h2 className="ready-title">{sim ? "Virtual arm connected" : "Arm connected"}</h2>
      <p className="ready-text">{sim ? "Turn on control to start moving it." : "Check the safety items, then turn on control."}</p>
      {!sim && (
        <p className="ready-check">
          <span className={`tb-mark tone-${safetyDone === 4 ? "ok" : "warn"}`} aria-hidden /> Safety checklist {safetyDone}/4
          <button type="button" className="link-btn" onClick={() => open("checklist")}>Open</button>
        </p>
      )}
      <button type="button" className="btn btn-primary btn-lg" onClick={() => (sim ? startSimulation() : open("enable"))}>
        {sim ? "Turn on control" : "Turn on control…"}
      </button>
      <button type="button" className="link-btn" onClick={() => run("Disconnected", () => api.post("/api/disconnect", {}))}>Disconnect</button>
    </div>
  );
}

// ----------------------------------------------------------------- column
export function Tools({ open }: { open: (d: DialogName) => void }) {
  const { state, backendOk, hasControl } = useStation();
  const { prefs } = usePreferences();
  const r = state?.robot;
  const participant = prefs.layout === "simple";
  // show the real tools once you're connected + control is on. also when latched
  // (stopped), so the buttons stay put and just grey out instead of the whole
  // column jumping back to "get ready" the moment someone hits STOP
  const ready = backendOk && r && r.connection.status === "connected" && (r.control_enabled || r.latch) && (hasControl || !r.owner);

  if (!ready) {
    return (
      <aside className="tools" aria-label="Get ready">
        <GetReady open={open} />
      </aside>
    );
  }
  return (
    <aside className="tools" aria-label="Controls">
      {r!.mode === "hardware" && r!.capabilities.restricted && (
        <p className="tool-banner">
          Small steps only until the checklist is done. <button type="button" className="link-btn" onClick={() => open("checklist")}>Checklist</button>
        </p>
      )}
      {r!.kinematics_check.ok === false && (
        <p className="tool-banner">The arm's geometry doesn't match ours ({r!.kinematics_check.error_mm} mm off), so Move and saved positions are off. Joints still work.</p>
      )}
      {/* two groups so tablets can put them side by side under the sheet */}
      <div className="tools-col">
        {!participant && <StepControl />}
        <MovePad />
      </div>
      <div className="tools-col">
        <HandGroup compact={participant} />
        {!participant && <JointsDrawer />}
        {!participant && <SavedPositions open={open} />}
      </div>
    </aside>
  );
}
