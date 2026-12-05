import { useStation } from "../hooks/useStation";
import { fmtNum } from "../services/format";
import type { PoseGeometry } from "../services/types";

// Two orthographic views computed from the firmware's own forward kinematics
// (backend/kinematics.py). Measured, simulated and requested states are drawn
// differently and always labelled — nothing fictional is shown as telemetry.

const SIDE = { rMin: -160, rMax: 620, zMin: -260, zMax: 420 };
const TOP = { yMin: -460, yMax: 460, xMin: -400, xMax: 560 };

function Grid({ x0, x1, y0, y1, step = 100, flipY = true }: { x0: number; x1: number; y0: number; y1: number; step?: number; flipY?: boolean }) {
  const lines = [];
  for (let v = Math.ceil(x0 / step) * step; v <= x1; v += step) {
    lines.push(<line key={`v${v}`} x1={v} x2={v} y1={flipY ? -y1 : y0} y2={flipY ? -y0 : y1} className={v === 0 ? "axis" : "grid"} />);
  }
  for (let v = Math.ceil(y0 / step) * step; v <= y1; v += step) {
    const y = flipY ? -v : v;
    lines.push(<line key={`h${v}`} x1={x0} x2={x1} y1={y} y2={y} className={v === 0 ? "axis" : "grid"} />);
  }
  return <g aria-hidden>{lines}</g>;
}

function Arm({ points, kind, gripper }: { points: [number, number][]; kind: "live" | "ghost" | "stale"; gripper?: number }) {
  if (points.length < 4) return null;
  const d = points.map(([a, b], i) => `${i ? "L" : "M"}${a},${b}`).join(" ");
  const [wx, wy] = points[2];
  const [tx, ty] = points[3];
  const ang = Math.atan2(ty - wy, tx - wx);
  // Jaw opening drawn from the configured open..closed span (illustrative, not a width).
  const open = gripper === undefined ? 0.5 : Math.max(0, Math.min(1, (3.13 - gripper) / (3.13 - 1.09)));
  const jaw = 10 + open * 22;
  const nx = -Math.sin(ang);
  const ny = Math.cos(ang);
  return (
    <g className={`arm arm-${kind}`}>
      <path d={d} className="arm-link" />
      {kind !== "ghost" && (
        <g className="jaws">
          <line x1={tx + nx * jaw} y1={ty + ny * jaw} x2={tx + nx * jaw + Math.cos(ang) * 26} y2={ty + ny * jaw + Math.sin(ang) * 26} />
          <line x1={tx - nx * jaw} y1={ty - ny * jaw} x2={tx - nx * jaw + Math.cos(ang) * 26} y2={ty - ny * jaw + Math.sin(ang) * 26} />
        </g>
      )}
      {points.slice(0, 3).map(([a, b], i) => (
        <circle key={i} cx={a} cy={b} r={i === 0 ? 13 : 10} className="arm-joint" />
      ))}
      <circle cx={tx} cy={ty} r={kind === "ghost" ? 9 : 7} className="arm-tip" />
    </g>
  );
}

const side = (p: PoseGeometry) => p.side.map(([r, z]) => [r, -z] as [number, number]);
const top = (p: PoseGeometry) => p.top.map(([x, y]) => [-y, -x] as [number, number]);

export function ArmVisualization() {
  const { state, config } = useStation();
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
  // Operator stands "behind" their facing direction; top-view screen coords are (-y, -x).
  const opX = Math.sin(facing) * 330;
  const opY = Math.cos(facing) * 330;

  const desc = t
    ? `${status} arm position. Gripper tip at x ${fmtNum(t.x, 0)}, y ${fmtNum(t.y, 0)}, z ${fmtNum(t.z, 0)} millimetres.${showGhost ? ` Moving toward x ${fmtNum(req!.pose.x, 0)}, y ${fmtNum(req!.pose.y, 0)}, z ${fmtNum(req!.pose.z, 0)}.` : ""}`
    : "No position feedback; the arm is not drawn.";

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
          <span><i className="lg lg-ghost" />requested</span>
          <span><i className="lg lg-ws" />limits{ws && !ws.verified ? " (unverified)" : ""}</span>
        </span>
      </figcaption>
      <p className="sr-only" aria-live="off">{desc}</p>
      <div className="viz-views">
        <svg viewBox={`${SIDE.rMin} ${-SIDE.zMax} ${SIDE.rMax - SIDE.rMin} ${SIDE.zMax - SIDE.zMin}`} role="img" aria-label={`Side view. ${desc}`} preserveAspectRatio="xMidYMid meet">
          <Grid x0={SIDE.rMin} x1={SIDE.rMax} y0={SIDE.zMin} y1={SIDE.zMax} />
          <text x={SIDE.rMin + 12} y={-SIDE.zMax + 30} className="view-title">SIDE VIEW</text>
          <text x={SIDE.rMax - 14} y={-6} className="axis-label" textAnchor="end">reach →</text>
          <text x={8} y={-SIDE.zMax + 60} className="axis-label">↑ z</text>
          {ws && (
            <g className={`ws ${ws.verified ? "" : "ws-unverified"}`}>
              <line x1={SIDE.rMin} x2={SIDE.rMax} y1={-ws.z_min} y2={-ws.z_min} />
              <text x={SIDE.rMax - 12} y={-ws.z_min - 8} textAnchor="end">lowest allowed z {ws.z_min}</text>
              <line x1={SIDE.rMin} x2={SIDE.rMax} y1={-ws.z_max} y2={-ws.z_max} />
            </g>
          )}
          <rect x={-34} y={0} width={68} height={126} className="base-column" rx={6} />
          <rect x={-70} y={120} width={140} height={14} className="base-foot" rx={3} />
          {showGhost && <Arm points={side(req!.pose)} kind="ghost" />}
          {t && <Arm points={side(t.pose)} kind={liveKind} gripper={t.joints.gripper} />}
        </svg>
        <svg viewBox={`${TOP.yMin} ${-TOP.xMax} ${TOP.yMax - TOP.yMin} ${TOP.xMax - TOP.xMin}`} role="img" aria-label={`Top view. ${desc}`} preserveAspectRatio="xMidYMid meet">
          <Grid x0={TOP.yMin} x1={TOP.yMax} y0={TOP.xMin} y1={TOP.xMax} />
          <text x={TOP.yMin + 12} y={-TOP.xMax + 30} className="view-title">TOP VIEW</text>
          <text x={6} y={-TOP.xMax + 60} className="axis-label">↑ +X forward</text>
          <text x={TOP.yMin + 12} y={-10} className="axis-label">← +Y arm's left</text>
          {ws && (
            <rect className={`ws ws-box ${ws.verified ? "" : "ws-unverified"}`} x={-ws.y_max} y={-ws.x_max} width={ws.y_max - ws.y_min} height={ws.x_max - ws.x_min} />
          )}
          <circle cx={0} cy={0} r={52} className="base-top" />
          <g className="operator" transform={`translate(${opX} ${opY})`}>
            <circle r={20} />
            <text y={44} textAnchor="middle">you</text>
          </g>
          {showGhost && <Arm points={top(req!.pose)} kind="ghost" />}
          {t && <Arm points={top(t.pose)} kind={liveKind} gripper={t.joints.gripper} />}
        </svg>
      </div>
    </figure>
  );
}
