// the arm drawing. side view + top view, drawn from the firmware's own FK (backend/kinematics.py)
// so it always matches what the arm reports. measured / simulated / requested are drawn
// differently and labelled, we never draw a made up position as if it was real

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useStation } from "../hooks/useStation";
import { fmtNum } from "../services/format";
import type { PoseGeometry } from "../services/types";
import { Segmented } from "./ui";
import { PlugZap } from "lucide-react";

// everything is drawn in "screen" coords: side view = (reach, -z), top view = (-y, -x)
// (svg y goes down, and in the top view we want +x pointing up the screen)

type VB = { x: number; y: number; w: number; h: number };
type Pt = [number, number];

const SIDE_FULL: VB = { x: -160, y: -420, w: 780, h: 680 };
const TOP_FULL: VB = { x: -460, y: -560, w: 920, h: 960 };
const FOLLOW_W = 300;          // mm visible across in "follow gripper" mode
const TRAIL_LEN = 80;

const side = (p: PoseGeometry) => p.side.map(([r, z]) => [r, -z] as Pt);
const top = (p: PoseGeometry) => p.top.map(([x, y]) => [-y, -x] as Pt);

function followBox(full: VB, center: Pt): VB {
  const w = FOLLOW_W;
  const h = (full.h / full.w) * w;
  return { x: center[0] - w / 2, y: center[1] - h / 2, w, h };
}

// drafting paper: a faint minor line every half step, darker major line every step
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

function Arm({ points, kind, gripper, k }: { points: Pt[]; kind: "live" | "ghost" | "stale"; gripper?: number; k: number }) {
  if (points.length < 4) return null;
  const d = points.map(([a, b], i) => `${i ? "L" : "M"}${a},${b}`).join(" ");
  const [wx, wy] = points[2];
  const [tx, ty] = points[3];
  const ang = Math.atan2(ty - wy, tx - wx);
  // Jaw opening drawn from the configured open..closed span (illustrative, not a width).
  const open = gripper === undefined ? 0.5 : Math.max(0, Math.min(1, (3.13 - gripper) / (3.13 - 1.09)));
  const jaw = (10 + open * 22) * Math.max(k, 0.5);
  const len = 26 * Math.max(k, 0.5);
  const nx = -Math.sin(ang);
  const ny = Math.cos(ang);
  return (
    <g className={`arm arm-${kind}`}>
      <path d={d} className="arm-link" />
      {kind !== "ghost" && <path d={d} className="arm-core" />}
      {kind !== "ghost" && (
        <g className="jaws">
          <line x1={tx + nx * jaw} y1={ty + ny * jaw} x2={tx + nx * jaw + Math.cos(ang) * len} y2={ty + ny * jaw + Math.sin(ang) * len} />
          <line x1={tx - nx * jaw} y1={ty - ny * jaw} x2={tx - nx * jaw + Math.cos(ang) * len} y2={ty - ny * jaw + Math.sin(ang) * len} />
        </g>
      )}
      {points.slice(0, 3).map(([a, b], i) => (
        <circle key={i} cx={a} cy={b} r={(i === 0 ? 13 : 10) * k} className="arm-joint" />
      ))}
      <circle cx={tx} cy={ty} r={(kind === "ghost" ? 9 : 7) * k} className="arm-tip" />
    </g>
  );
}

function Trail({ points, k }: { points: Pt[]; k: number }) {
  if (points.length < 2) return null;
  return (
    <g className="trail" aria-hidden>
      <polyline points={points.map((p) => p.join(",")).join(" ")} />
      {points.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={6 * k} style={{ opacity: 0.2 + (0.7 * i) / points.length }} />
      ))}
    </g>
  );
}

// remembers the last ~80 tip positions so you can see the path, even for small steps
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
    if (!last || Math.hypot(s[0] - last[0], s[1] - last[1]) + Math.hypot(t[0] - ref.current.top[ref.current.top.length - 1][0], t[1] - ref.current.top[ref.current.top.length - 1][1]) > 0.5) {
      ref.current.side = [...ref.current.side, s].slice(-TRAIL_LEN);
      ref.current.top = [...ref.current.top, t].slice(-TRAIL_LEN);
    }
  }
  return ref.current;
}

export function ArmVisualization() {
  const { state, config, startSimulation } = useStation();
  const [follow, setFollow] = useState<"whole" | "follow">("whole");
  const r = state?.robot;
  const t = r?.telemetry;
  const req = r?.requested;
  const ws = config?.workspace;
  const facing = ((config?.operator_frame.facing_deg ?? 0) * Math.PI) / 180;
  const stale = t && !t.fresh;
  const status = !t ? "NO FEEDBACK" : stale ? "STALE — last known" : t.source === "simulated" ? "SIMULATED" : "MEASURED";
  const statusClass = !t ? "none" : stale ? "stale" : t.source;
  const liveKind = stale ? "stale" : "live";
  const showGhost = req && r?.busy;
  const trail = useTrail(t?.pose, `${r?.connection.kind}-${r?.connection.since}`);
  // Operator stands "behind" their facing direction; top-view screen coords are (-y, -x).
  const opX = Math.sin(facing) * 330;
  const opY = Math.cos(facing) * 330;

  const zoom = follow === "follow" && t;
  const sideVB = zoom ? followBox(SIDE_FULL, side(t.pose)[3]) : SIDE_FULL;
  const topVB = zoom ? followBox(TOP_FULL, top(t.pose)[3]) : TOP_FULL;
  const kS = sideVB.w / SIDE_FULL.w;
  const kT = topVB.w / TOP_FULL.w;
  const step = zoom ? 50 : 100;

  const desc = t
    ? `${status} arm position. Gripper tip at x ${fmtNum(t.x, 0)}, y ${fmtNum(t.y, 0)}, z ${fmtNum(t.z, 0)} millimetres.${showGhost ? ` Moving toward x ${fmtNum(req!.pose.x, 0)}, y ${fmtNum(req!.pose.y, 0)}, z ${fmtNum(req!.pose.z, 0)}.` : ""}`
    : "No position feedback; the arm is not drawn.";

  const label = (vb: VB, fx: number, fy: number, text: string, cls: string, anchor: "start" | "end" = "start") => (
    <text x={vb.x + vb.w * fx} y={vb.y + vb.h * fy} className={cls} textAnchor={anchor}>{text}</text>
  );
  const vbStr = (vb: VB) => `${vb.x} ${vb.y} ${vb.w} ${vb.h}`;

  return (
    <figure className="panel viz" aria-label="Arm visualization">
      <figcaption className="panel-head">
        <h2>
          <span className={`dot dot-${statusClass === "measured" ? "ok" : statusClass === "simulated" ? "sim" : statusClass === "stale" ? "warn" : "idle"}`} aria-hidden />
          <span className="viz-status">{status}</span>
        </h2>
        {t?.age_s !== undefined && t?.age_s !== null && <span className="panel-meta mono">{fmtNum(t.age_s * 1000, 0)} ms</span>}
        <span className="viz-legend" aria-hidden>
          <span><i className="lg lg-live" />{t?.source === "simulated" ? "simulated" : "measured"}</span>
          <span><i className="lg lg-ghost" />target</span>
          <span><i className="lg lg-trail" />path</span>
          <span><i className="lg lg-ws" />limits{ws && !ws.verified ? " (unverified)" : ""}</span>
        </span>
        <span data-shortcuts="off">
          <Segmented label="View zoom" size="sm" value={follow} onChange={setFollow}
            options={[{ value: "whole", label: "Whole arm" }, { value: "follow", label: "Follow gripper" }]} />
        </span>
      </figcaption>
      <p className="sr-only" aria-live="off">{desc}</p>
      <div className={`viz-views ${zoom ? "zoomed" : ""}`}>
        {!t && (
          <div className="viz-empty">
            <PlugZap size={20} aria-hidden />
            <p><strong>No arm connected</strong><br />Start the simulation to try the controls, or connect the real arm.</p>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => startSimulation()}>Start simulation</button>
          </div>
        )}
        <svg viewBox={vbStr(sideVB)} role="img" aria-label={`Side view. ${desc}`} preserveAspectRatio="xMidYMid meet" style={{ "--k": kS } as CSSProperties}>
          <Grid vb={sideVB} step={step} />
          {label(sideVB, 0.016, 0.06, zoom ? "SIDE VIEW · 50 mm grid" : "SIDE VIEW", "view-title")}
          {label(sideVB, 0.985, 0.97, "reach →", "axis-label", "end")}
          {ws && (
            <g className={`ws ${ws.verified ? "" : "ws-unverified"}`}>
              <line x1={sideVB.x} x2={sideVB.x + sideVB.w} y1={-ws.z_min} y2={-ws.z_min} />
              <text x={sideVB.x + sideVB.w * 0.985} y={-ws.z_min - 8 * kS} textAnchor="end">lowest allowed z {ws.z_min}</text>
              <line x1={sideVB.x} x2={sideVB.x + sideVB.w} y1={-ws.z_max} y2={-ws.z_max} />
            </g>
          )}
          <defs>
            <pattern id="hatch" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="10" className="hatch-line" />
            </pattern>
          </defs>
          <rect x={-120} y={134} width={240} height={22} fill="url(#hatch)" className="ground" />
          <line x1={-120} x2={120} y1={134} y2={134} className="ground-line" />
          <rect x={-34} y={0} width={68} height={126} className="base-column" rx={6} />
          <rect x={-70} y={120} width={140} height={14} className="base-foot" rx={3} />
          <Trail points={trail.side} k={kS} />
          {showGhost && <Arm points={side(req!.pose)} kind="ghost" k={kS} />}
          {t && <Arm points={side(t.pose)} kind={liveKind} gripper={t.joints.gripper} k={kS} />}
        </svg>
        <svg viewBox={vbStr(topVB)} role="img" aria-label={`Top view. ${desc}`} preserveAspectRatio="xMidYMid meet" style={{ "--k": kT } as CSSProperties}>
          <Grid vb={topVB} step={step} />
          {label(topVB, 0.016, 0.055, zoom ? "TOP VIEW · 50 mm grid" : "TOP VIEW", "view-title")}
          {!zoom && label(topVB, 0.51, 0.1, "↑ +X forward", "axis-label")}
          {!zoom && label(topVB, 0.016, 0.57, "← +Y arm's left", "axis-label")}
          {ws && (
            <rect className={`ws ws-box ${ws.verified ? "" : "ws-unverified"}`} x={-ws.y_max} y={-ws.x_max} width={ws.y_max - ws.y_min} height={ws.x_max - ws.x_min} />
          )}
          <circle cx={0} cy={0} r={52} className="base-top" />
          <g className="operator" transform={`translate(${opX} ${opY})`}>
            <circle r={20} />
            <text y={44} textAnchor="middle">you</text>
          </g>
          <Trail points={trail.top} k={kT} />
          {showGhost && <Arm points={top(req!.pose)} kind="ghost" k={kT} />}
          {t && <Arm points={top(t.pose)} kind={liveKind} gripper={t.joints.gripper} k={kT} />}
        </svg>
      </div>
    </figure>
  );
}
