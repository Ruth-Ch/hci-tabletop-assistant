// the drawing sheet. this is the main thing on screen: the arm drawn like an
// engineering drawing (side + top view), the preview ghost with dimension lines,
// state stamps (SIMULATION / STOPPED / FAULT), the camera box and the title block
// with all the status in one place.
// everything is drawn from the firmware's own FK (backend/kinematics.py) so it
// matches what the arm reports. we never draw a made up position as if it was real.

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useStation } from "../hooks/useStation";
import { usePreferences } from "../hooks/usePreferences";
import { usePreview } from "../hooks/usePreview";
import { fmtNum, fmtDuration } from "../services/format";
import type { PoseGeometry } from "../services/types";
import { CameraDetail } from "./CameraDetail";
import { useStepChoice } from "./Tools";
import type { DialogName } from "./TopBar";

type VB = { x: number; y: number; w: number; h: number };
type Pt = [number, number];

// screen coords: side view = (reach, -z), top view = (-y, -x)
// (svg y goes down, and in the top view +x should point up the screen)
// the boxes are in mm. picked by eye so the arm at full reach (~500 mm) plus the
// base and the "YOU" marker all fit with a bit of margin. not magic, just tuned
const SIDE_FULL: VB = { x: -160, y: -420, w: 780, h: 640 };
const TOP_FULL: VB = { x: -460, y: -560, w: 920, h: 755 };
const ZOOM_W = 220;          // mm across in fine mode
const TRAIL_LEN = 80;

const side = (p: PoseGeometry) => p.side.map(([r, z]) => [r, -z] as Pt);
const top = (p: PoseGeometry) => p.top.map(([x, y]) => [-y, -x] as Pt);

function zoomBox(full: VB, center: Pt): VB {
  const h = (full.h / full.w) * ZOOM_W;
  return { x: center[0] - ZOOM_W / 2, y: center[1] - h / 2, w: ZOOM_W, h };
}

// drafting grid: minor line every half step, major every step
function Grid({ vb, step }: { vb: VB; step: number }) {
  const minor = step / 2;
  const lines = [];
  for (let v = Math.ceil(vb.x / minor) * minor; v <= vb.x + vb.w; v += minor) {
    const cls = v === 0 ? "axis" : v % step === 0 ? "grid" : "grid-minor";
    lines.push(<line key={`v${v}`} x1={v} x2={v} y1={vb.y} y2={vb.y + vb.h} className={cls} />);
  }
  for (let v = Math.ceil(vb.y / minor) * minor; v <= vb.y + vb.h; v += minor) {
    const cls = v === 0 ? "axis" : v % step === 0 ? "grid" : "grid-minor";
    lines.push(<line key={`h${v}`} x1={vb.x} x2={vb.x + vb.w} y1={v} y2={v} className={cls} />);
  }
  return <g aria-hidden>{lines}</g>;
}

function Arm({ points, kind, gripper, k }: { points: Pt[]; kind: "live" | "ghost" | "refused" | "stale"; gripper?: number; k: number }) {
  if (points.length < 4) return null;
  const d = points.map(([a, b], i) => `${i ? "L" : "M"}${a},${b}`).join(" ");
  const [wx, wy] = points[2];
  const [tx, ty] = points[3];
  const ang = Math.atan2(ty - wy, tx - wx);
  // jaw gap is just illustrative (scaled from the open..closed range), not a real width.
  // 3.13 = closed, 1.09 = open (rad), same as the default config. hardcoded because
  // it's only for the picture; the real values come from config (see TitleBlock's % closed)
  const open = gripper === undefined ? 0.5 : Math.max(0, Math.min(1, (3.13 - gripper) / (3.13 - 1.09)));
  const jaw = (10 + open * 22) * Math.max(k, 0.5);
  const len = 26 * Math.max(k, 0.5);
  const nx = -Math.sin(ang);
  const ny = Math.cos(ang);
  const c = 7 * k; // centre-mark size
  // k = how zoomed in we are (1 = whole arm). everything gets multiplied by it so
  // lines and joints don't turn into blobs in fine mode
  const solid = kind === "live" || kind === "stale";
  return (
    <g className={`arm arm-${kind}`}>
      <path d={d} className="arm-link" />
      {solid && <path d={d} className="arm-core" />}
      <g className="jaws">
        <line x1={tx + nx * jaw} y1={ty + ny * jaw} x2={tx + nx * jaw + Math.cos(ang) * len} y2={ty + ny * jaw + Math.sin(ang) * len} />
        <line x1={tx - nx * jaw} y1={ty - ny * jaw} x2={tx - nx * jaw + Math.cos(ang) * len} y2={ty - ny * jaw + Math.sin(ang) * len} />
      </g>
      {points.slice(0, 3).map(([a, b], i) => (
        <g key={i}>
          <circle cx={a} cy={b} r={(i === 0 ? 13 : 10) * k} className="arm-joint" />
          {/* centre marks, like on a real drawing */}
          {solid && <path d={`M${a - c},${b}H${a + c}M${a},${b - c}V${b + c}`} className="centre-mark" />}
        </g>
      ))}
      <circle cx={tx} cy={ty} r={(kind === "live" || kind === "stale" ? 7 : 8) * k} className="arm-tip" />
    </g>
  );
}

// dimension line between where the tip is and where it would go
function Dimension({ from, to, label, k, refused }: { from: Pt; to: Pt; label: string; k: number; refused: boolean }) {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const len = Math.hypot(dx, dy);
  if (len < 1.5) return null;
  const ux = dx / len;
  const uy = dy / len;
  // push the dimension line off to the side of the move so it doesn't sit on the arm
  const off = 34 * k;
  const nx = -uy * off;
  const ny = ux * off;
  const a: Pt = [from[0] + nx, from[1] + ny];
  const b: Pt = [to[0] + nx, to[1] + ny];
  const ah = 9 * k;  // arrowhead
  const head = (p: Pt, dir: 1 | -1) =>
    `M${p[0]},${p[1]} L${p[0] - dir * ux * ah - uy * ah * 0.45},${p[1] - dir * uy * ah + ux * ah * 0.45} L${p[0] - dir * ux * ah + uy * ah * 0.45},${p[1] - dir * uy * ah - ux * ah * 0.45} Z`;
  const mid: Pt = [(a[0] + b[0]) / 2 + nx * 0.55, (a[1] + b[1]) / 2 + ny * 0.55];
  return (
    <g className={`dim ${refused ? "dim-refused" : ""}`} aria-hidden>
      <line x1={from[0]} y1={from[1]} x2={a[0] + nx * 0.25} y2={a[1] + ny * 0.25} className="dim-ext" />
      <line x1={to[0]} y1={to[1]} x2={b[0] + nx * 0.25} y2={b[1] + ny * 0.25} className="dim-ext" />
      <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} className="dim-line" />
      <path d={head(b, 1)} className="dim-head" />
      <path d={head(a, -1)} className="dim-head" />
      <text x={mid[0]} y={mid[1]} className="dim-text" textAnchor="middle" dominantBaseline="middle">{label}</text>
    </g>
  );
}

// small "REFUSED" tag at the tip of an amber ghost, the full reason is in the caption
function RefusedTag({ at, k }: { at: Pt; k: number }) {
  return (
    <g className="refused-tag" aria-hidden>
      <line x1={at[0]} y1={at[1]} x2={at[0] + 26 * k} y2={at[1] - 26 * k} />
      <text x={at[0] + 30 * k} y={at[1] - 30 * k}>REFUSED</text>
    </g>
  );
}

function Trail({ points, k }: { points: Pt[]; k: number }) {
  if (points.length < 2) return null;
  return <polyline className="trail" points={points.map((p) => p.join(",")).join(" ")} style={{ strokeWidth: 2.2 * k }} aria-hidden />;
}

// remembers the last ~80 tip positions so you can see the path.
// bit cheeky: it appends during render (into a ref) instead of in an effect.
// works fine because it only adds when the tip actually moved, so re-renders
// don't spam points. resetKey clears it when you reconnect
function useTrail(pose: PoseGeometry | undefined, resetKey: string) {
  const ref = useRef<{ side: Pt[]; top: Pt[] }>({ side: [], top: [] });
  const [, force] = useState(0);
  useEffect(() => {
    ref.current = { side: [], top: [] };
    force((n) => n + 1);
  }, [resetKey]);
  if (pose) {
    const s = side(pose)[3];
    const t = top(pose)[3];
    const last = ref.current.side[ref.current.side.length - 1];
    const lastT = ref.current.top[ref.current.top.length - 1];
    if (!last || Math.hypot(s[0] - last[0], s[1] - last[1]) + Math.hypot(t[0] - lastT[0], t[1] - lastT[1]) > 0.5) {
      ref.current.side = [...ref.current.side, s].slice(-TRAIL_LEN);
      ref.current.top = [...ref.current.top, t].slice(-TRAIL_LEN);
    }
  }
  return ref.current;
}

// scale bar for the current step, bottom-left of a view
function ScaleBar({ vb, mm, k }: { vb: VB; mm: number; k: number }) {
  const x = vb.x + vb.w * 0.04;
  const y = vb.y + vb.h * 0.93;
  const tick = 6 * k;
  return (
    <g className="scale" aria-hidden>
      <path d={`M${x},${y - tick}V${y + tick}M${x},${y}H${x + mm}M${x + mm},${y - tick}V${y + tick}`} />
      <text x={x + mm + 8 * k} y={y} dominantBaseline="middle">STEP {mm} MM</text>
    </g>
  );
}

// one word for "what's going on". order matters: the worst thing wins, so a
// stopped arm says Stopped even though it's also technically connected
function stateOf(s: ReturnType<typeof useStation>) {
  const r = s.state?.robot;
  if (!s.backendOk) return { word: "No server", tone: "bad" };
  if (!r) return { word: "Starting", tone: "idle" };
  if (r.latch) return r.latch.kind === "stop" ? { word: "Stopped", tone: "bad" } : { word: "Fault", tone: "bad" };
  if (r.connection.status === "lost") return { word: "Connection lost", tone: "bad" };
  if (r.connection.status !== "connected") return { word: "Not connected", tone: "idle" };
  if (!r.control_enabled) return { word: "Control off", tone: "idle" };
  if (r.busy) return { word: "Moving", tone: "go" };
  if (r.capabilities.restricted) return { word: "Ready, small steps", tone: "warn" };
  return { word: "Ready", tone: "ok" };
}

function Cell({ k, children, wide, className = "" }: { k: string; children: ReactNode; wide?: boolean; className?: string }) {
  return (
    <div className={`tb-cell ${wide ? "tb-wide" : ""} ${className}`}>
      <span className="tb-key">{k}</span>
      <span className="tb-val">{children}</span>
    </div>
  );
}

// the box in the bottom right, like the title block on a real drawing.
// this is THE place for status. if you want to show something new about the arm,
// add a Cell here instead of sprinkling it around the page again
function TitleBlock({ open }: { open: (d: DialogName) => void }) {
  const station = useStation();
  const { state, config } = station;
  const r = state?.robot;
  const t = r?.telemetry;
  const st = stateOf(station);
  const { step } = useStepChoice("cart");
  const joint = useStepChoice("joint");
  const kind = r?.connection.status === "connected" ? r.connection.kind : null;
  const mode = kind === "simulation" ? "Simulation" : kind === "serial" ? "Arm, USB" : kind === "http" ? "Arm, Wi‑Fi" : "None";
  const g = config?.gripper;
  const pct = g && t ? Math.max(0, Math.min(100, Math.round(((t.joints.gripper - g.open_rad) / (g.closed_rad - g.open_rad)) * 100))) : null;
  const sess = state?.session;
  return (
    <div className="title-block" aria-label="Status">
      <div className="tb-title">
        <span>ROARM‑M3‑PRO</span>
        <span className="tb-sub">Tabletop assistant · Whitman HCI</span>
      </div>
      <Cell k="State" wide className={`tb-state tone-${st.tone}`}>
        <span className="tb-mark" aria-hidden />{st.word}
      </Cell>
      <Cell k="Arm" wide className="tb-end">
        <button type="button" className="tb-link" onClick={() => open("connect")}>{mode}</button>
      </Cell>
      <Cell k="X">{fmtNum(t?.x)}</Cell>
      <Cell k="Y">{fmtNum(t?.y)}</Cell>
      <Cell k="Z">{fmtNum(t?.z)}</Cell>
      <Cell k="Step" className="tb-end">{step} mm · {joint.step}°</Cell>
      <Cell k="Hand">{pct === null ? "—" : `${pct}% closed`}</Cell>
      <Cell k="Feedback">{t ? (t.fresh ? `${Math.round((t.age_s ?? 0) * 1000)} ms` : "stale") : "—"}</Cell>
      <Cell k="Session" wide className="tb-end">
        {sess?.session ? (
          <>
            {sess.session.participant_id}
            {sess.task ? ` · ${sess.task.task_id} ${fmtDuration(sess.task.elapsed_s)}` : " · no task running"}
          </>
        ) : (
          <button type="button" className="tb-link" onClick={() => open("review")}>None, start in Review</button>
        )}
      </Cell>
    </div>
  );
}

// big rubber-stamp style labels across the drawing. SIMULATION is faint and always
// there in sim mode; STOPPED / FAULT / No server are loud and come with the action
function Stamps({ open }: { open: (d: DialogName) => void }) {
  const { state, backendOk, hasControl } = useStation();
  const r = state?.robot;
  const out: ReactNode[] = [];
  if (r?.mode === "simulation") out.push(<div key="sim" className="stamp stamp-sim" aria-hidden>Simulation</div>);
  if (!backendOk) {
    out.push(
      <div key="off" className="stamp-group" role="alert">
        <div className="stamp stamp-bad">No server</div>
        <p>This page can't reach the control server. If the arm moves on its own, switch off its power.</p>
      </div>,
    );
  } else if (r?.latch) {
    const stop = r.latch.kind === "stop";
    out.push(
      <div key="latch" className="stamp-group">
        <div className="stamp stamp-bad">{stop ? "Stopped" : "Fault"}</div>
        <p>{stop ? "Nothing will move until you acknowledge." : `${r.latch.reason}. Control was turned off.`}</p>
        <button type="button" className="btn btn-strong" onClick={() => open("ack")} disabled={!hasControl}>Acknowledge…</button>
      </div>,
    );
  }
  return <>{out}</>;
}

export function Sheet({ open }: { open: (d: DialogName) => void }) {
  const { state, config } = useStation();
  const { prefs } = usePreferences();
  const { preview } = usePreview();
  const r = state?.robot;
  const t = r?.telemetry;
  const req = r?.requested;
  const ws = config?.workspace;
  const { step } = useStepChoice("cart");
  const facing = ((config?.operator_frame.facing_deg ?? 0) * Math.PI) / 180;
  const stale = t && !t.fresh;
  const status = !t ? "NO FEEDBACK" : stale ? "STALE, LAST KNOWN" : t.source === "simulated" ? "SIMULATED" : "MEASURED";
  const trail = useTrail(t?.pose, `${r?.connection.kind}-${r?.connection.since}`);

  // fine mode = close-up work, so the view follows the gripper. normal = whole arm
  const zoom = prefs.stepMode === "fine" && !!t;
  const sideVB = zoom ? zoomBox(SIDE_FULL, side(t!.pose)[3]) : SIDE_FULL;
  const topVB = zoom ? zoomBox(TOP_FULL, top(t!.pose)[3]) : TOP_FULL;
  const kS = sideVB.w / SIDE_FULL.w;
  const kT = topVB.w / TOP_FULL.w;
  const gridStep = zoom ? 50 : 100;

  // while a move is running show where it's going; otherwise the hover preview.
  // state_only means "the move is fine, control just isn't on", so we still draw it
  // blue rather than amber (it's not the move that's the problem)
  const moving = !!(req && r?.busy);
  const ghost = moving ? { pose: req!.pose, joints: req!.joints, refused: false, measure: "" }
    : preview?.pose ? { pose: preview.pose, joints: preview.joints ?? undefined, refused: !preview.ok && !preview.state_only, measure: preview.measure }
    : null;
  const ghostKind = ghost?.refused ? "refused" : "ghost";

  const opX = Math.sin(facing) * 330;
  const opY = Math.cos(facing) * 330;
  const desc = t
    ? `${status} arm position. Gripper tip at x ${fmtNum(t.x, 0)}, y ${fmtNum(t.y, 0)}, z ${fmtNum(t.z, 0)} millimetres.${ghost ? ` ${ghost.refused ? "Refused target" : "Target"} at x ${fmtNum(ghost.pose.x, 0)}, y ${fmtNum(ghost.pose.y, 0)}, z ${fmtNum(ghost.pose.z, 0)}.` : ""}`
    : "No position feedback; the arm is not drawn.";
  const vbStr = (vb: VB) => `${vb.x} ${vb.y} ${vb.w} ${vb.h}`;
  const lbl = (vb: VB, fx: number, fy: number, text: string, cls: string, anchor: "start" | "end" = "start") => (
    <text x={vb.x + vb.w * fx} y={vb.y + vb.h * fy} className={cls} textAnchor={anchor}>{text}</text>
  );

  // caption under the views: what the preview / current move is
  let caption: ReactNode = <span className="muted">Hover or focus a control to see where it would move the arm.</span>;
  if (moving) caption = <><b>Moving</b> {req!.label}</>;
  else if (preview) {
    caption = preview.pose === null
      ? <span className="cap-warn">{preview.reason}</span>
      : preview.ok ? <><b>Preview</b> {preview.label}{!preview.measure.endsWith("mm") && preview.distance_mm ? `, tip moves ${fmtNum(preview.distance_mm, 0)} mm` : ""}</>
      : preview.state_only ? <><b>Preview</b> {preview.label} <span className="muted">· {preview.reason}</span></>
      : <span className="cap-warn"><b>Refused</b> {preview.reason}</span>;
  }

  const sideTip = t ? side(t.pose)[3] : null;
  const topTip = t ? top(t.pose)[3] : null;

  return (
    <section className={`sheet ${r?.mode === "simulation" ? "is-sim" : ""}`} aria-label="Arm drawing">
      <div className="sheet-zones top" aria-hidden>{[1, 2, 3, 4, 5, 6].map((n) => <span key={n}>{n}</span>)}</div>
      <div className="sheet-inner">
        <div className="sheet-views">
          <svg viewBox={vbStr(sideVB)} role="img" aria-label={`Side view. ${desc}`} preserveAspectRatio="xMidYMid meet" style={{ "--k": kS } as CSSProperties}>
            <defs>
              <pattern id="hatch" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <line x1="0" y1="0" x2="0" y2="10" className="hatch-line" />
              </pattern>
              <pattern id="hatch-warn" width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
                <line x1="0" y1="0" x2="0" y2="14" className="hatch-warn" />
              </pattern>
            </defs>
            <Grid vb={sideVB} step={gridStep} />
            {ws && (
              <g className="ws">
                {/* below the lowest allowed z is off limits */}
                <rect x={sideVB.x} y={-ws.z_min} width={sideVB.w} height={Math.max(0, sideVB.y + sideVB.h + ws.z_min)} fill="url(#hatch-warn)" className="ws-out" />
                <rect x={sideVB.x} y={sideVB.y} width={sideVB.w} height={Math.max(0, -ws.z_max - sideVB.y)} fill="url(#hatch-warn)" className="ws-out" />
                <line x1={sideVB.x} x2={sideVB.x + sideVB.w} y1={-ws.z_min} y2={-ws.z_min} className="ws-edge" />
                <line x1={sideVB.x} x2={sideVB.x + sideVB.w} y1={-ws.z_max} y2={-ws.z_max} className="ws-edge" />
                <text x={sideVB.x + sideVB.w * 0.97} y={-ws.z_min - 7 * kS} textAnchor="end" className="ws-label">LOWEST Z {ws.z_min}{ws.verified ? "" : " (UNCHECKED)"}</text>
              </g>
            )}
            <rect x={-120} y={134} width={240} height={22} fill="url(#hatch)" className="ground" />
            <line x1={-120} x2={120} y1={134} y2={134} className="ground-line" />
            <rect x={-34} y={0} width={68} height={126} className="base-shape" rx={4} />
            <rect x={-70} y={120} width={140} height={14} className="base-shape" rx={2} />
            <Trail points={trail.side} k={kS} />
            {ghost && <Arm points={side(ghost.pose)} kind={ghostKind} gripper={ghost.joints?.gripper} k={kS} />}
            {t && <Arm points={side(t.pose)} kind={stale ? "stale" : "live"} gripper={t.joints.gripper} k={kS} />}
            {ghost && sideTip && ghost.measure && <Dimension from={sideTip} to={side(ghost.pose)[3]} label={ghost.measure} k={kS} refused={ghost.refused} />}
            {ghost?.refused && <RefusedTag at={side(ghost.pose)[3]} k={kS} />}
            {lbl(sideVB, 0.03, 0.07, zoom ? "SIDE VIEW · ZOOMED · 50 MM GRID" : "SIDE VIEW", "view-title")}
            {t && <ScaleBar vb={sideVB} mm={step} k={kS} />}
          </svg>
          <svg viewBox={vbStr(topVB)} role="img" aria-label={`Top view. ${desc}`} preserveAspectRatio="xMidYMid meet" style={{ "--k": kT } as CSSProperties}>
            <Grid vb={topVB} step={gridStep} />
            {ws && (
              <g className="ws">
                {/* everything outside the workspace box gets hatched */}
                <path fillRule="evenodd" fill="url(#hatch-warn)" className="ws-out"
                  d={`M${topVB.x},${topVB.y}h${topVB.w}v${topVB.h}h${-topVB.w}Z M${-ws.y_max},${-ws.x_max}h${ws.y_max - ws.y_min}v${ws.x_max - ws.x_min}h${-(ws.y_max - ws.y_min)}Z`} />
                <rect className="ws-edge" fill="none" x={-ws.y_max} y={-ws.x_max} width={ws.y_max - ws.y_min} height={ws.x_max - ws.x_min} />
              </g>
            )}
            <circle cx={0} cy={0} r={52} className="base-shape" />
            {!zoom && (
              <g className="operator" transform={`translate(${opX} ${opY})`}>
                <circle r={18} />
                <text y={42} textAnchor="middle">YOU</text>
              </g>
            )}
            <Trail points={trail.top} k={kT} />
            {ghost && <Arm points={top(ghost.pose)} kind={ghostKind} gripper={ghost.joints?.gripper} k={kT} />}
            {t && <Arm points={top(t.pose)} kind={stale ? "stale" : "live"} gripper={t.joints.gripper} k={kT} />}
            {ghost && topTip && ghost.measure && <Dimension from={topTip} to={top(ghost.pose)[3]} label={ghost.measure} k={kT} refused={ghost.refused} />}
            {ghost?.refused && <RefusedTag at={top(ghost.pose)[3]} k={kT} />}
            {lbl(topVB, 0.03, 0.07, zoom ? "TOP VIEW · ZOOMED" : "TOP VIEW", "view-title")}
            {!zoom && lbl(topVB, 0.52, 0.13, "+X FORWARD ↑", "axis-label")}
          </svg>
          {!t && r && (
            <div className="sheet-empty" aria-hidden>
              <div className="stamp stamp-idle">No arm</div>
            </div>
          )}
          <Stamps open={open} />
        </div>
        <div className="sheet-caption" aria-live="off">
          <span className={`view-status st-${!t ? "none" : stale ? "stale" : t.source}`}>{status}</span>
          <span className="cap-text">{caption}</span>
        </div>
        <div className="sheet-bottom">
          <CameraDetail />
          <TitleBlock open={open} />
        </div>
      </div>
      <p className="sr-only">{desc}</p>
    </section>
  );
}
