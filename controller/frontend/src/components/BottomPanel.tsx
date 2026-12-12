// the Review drawer: history, research session setup/export, saved positions, position table, system.
// stuff you look at between moves, kept out of the way while operating

import { useId, useRef, useState, type ReactNode } from "react";
import { useStation } from "../hooks/useStation";
import { usePreferences } from "../hooks/usePreferences";
import { fmtAngle, fmtNum, fmtTime, OUTCOME_TEXT } from "../services/format";
import { SessionPanel } from "./SessionPanel";
import { PresetsPanel } from "./PresetsPanel";
import { Dialog } from "./ui";

const TABS = [
  { id: "history", label: "History" },
  { id: "session", label: "Research session" },
  { id: "presets", label: "Saved positions" },
  { id: "position", label: "Position" },
  { id: "system", label: "System" },
] as const;
export type TabId = (typeof TABS)[number]["id"];

export function ReviewDrawer({ onClose, initial = "history" }: { onClose: () => void; initial?: TabId }) {
  return (
    <Dialog title="Review" onClose={onClose} variant="drawer">
      <BottomPanel initial={initial} />
    </Dialog>
  );
}

export function BottomPanel({ initial = "history" as TabId }) {
  const [tab, setTab] = useState<TabId>(initial);
  const base = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const select = (i: number) => {
    setTab(TABS[i].id);
    refs.current[i]?.focus();
  };
  return (
    <section className="bottom" id="bottom-panel" aria-label="Feedback, history and research tools">
      <div role="tablist" aria-label="Workspace panels" className="tabs">
        {TABS.map((t, i) => (
          <button key={t.id} ref={(el) => { refs.current[i] = el; }} role="tab" type="button" id={`${base}-${t.id}`} aria-selected={tab === t.id}
            aria-controls={`${base}-${t.id}-panel`} tabIndex={tab === t.id ? 0 : -1} className={tab === t.id ? "on" : ""}
            onClick={() => setTab(t.id)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") { e.preventDefault(); select((i + 1) % TABS.length); }
              if (e.key === "ArrowLeft") { e.preventDefault(); select((i - 1 + TABS.length) % TABS.length); }
              if (e.key === "Home") { e.preventDefault(); select(0); }
              if (e.key === "End") { e.preventDefault(); select(TABS.length - 1); }
            }}>
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${base}-${tab}-panel`} aria-labelledby={`${base}-${tab}`} className="tabpanel" tabIndex={0}>
        {tab === "position" && <PositionTab />}
        {tab === "history" && <HistoryTab />}
        {tab === "session" && <SessionPanel />}
        {tab === "presets" && <PresetsPanel />}
        {tab === "system" && <SystemTab />}
      </div>
    </section>
  );
}

function PositionTab() {
  const { state } = useStation();
  const { prefs } = usePreferences();
  const t = state?.robot.telemetry;
  const req = state?.robot.requested;
  if (!t) return <p className="empty">No position feedback yet. Connect to the arm or start the simulation.</p>;
  const rows: [string, ReactNode, ReactNode][] = [
    ["X (forward)", `${fmtNum(t.x)} mm`, req ? `${fmtNum(req.pose.x)} mm` : "—"],
    ["Y (arm's left)", `${fmtNum(t.y)} mm`, req ? `${fmtNum(req.pose.y)} mm` : "—"],
    ["Z (height)", `${fmtNum(t.z)} mm`, req ? `${fmtNum(req.pose.z)} mm` : "—"],
    ["Gripper pitch", fmtAngle(t.tilt, prefs.angleUnit), req ? fmtAngle(req.pose.tilt, prefs.angleUnit) : "—"],
    ...(["base", "shoulder", "elbow", "wrist", "roll", "gripper"] as const).map(
      (k) => [k[0].toUpperCase() + k.slice(1), fmtAngle(t.joints[k], prefs.angleUnit), req ? fmtAngle(req.joints[k], prefs.angleUnit) : "—"] as [string, ReactNode, ReactNode],
    ),
  ];
  return (
    <div className="position-tab">
      <table className="data-table">
        <caption className="sr-only">Current and requested arm state</caption>
        <thead>
          <tr>
            <th scope="col">Quantity</th>
            <th scope="col">{t.source === "simulated" ? "Simulated" : "Measured"}{!t.fresh ? " (stale)" : ""}</th>
            <th scope="col">Last requested</th>
            <th scope="col">Servo load</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, a, b], i) => {
            const key = i >= 4 ? (["base", "shoulder", "elbow", "wrist", "roll", "gripper"] as const)[i - 4] : null;
            return (
              <tr key={name}>
                <th scope="row">{name}</th>
                <td className="num">{a}</td>
                <td className="num muted">{b}</td>
                <td className="num muted">{key && t.loads[key] !== undefined ? t.loads[key] : ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="fine-print">Feedback {fmtNum((t.age_s ?? 0) * 1000, 0)} ms old · {state!.robot.feedback_count} updates</p>
    </div>
  );
}

function HistoryTab() {
  const { state } = useStation();
  const h = state?.robot.history ?? [];
  if (!h.length) return <p className="empty">No movements yet.</p>;
  return (
    <ol className="history" aria-label="Movement history, newest first">
      {h.map((e) => (
        <li key={e.id} className={`hist hist-${e.outcome}`}>
          <span className="hist-time">{fmtTime(e.at)}</span>
          <span className="hist-label">{e.label}</span>
          <span className="hist-meta">{e.method.replace("_", " ")} · {e.mode}</span>
          <span className="hist-outcome">
            <span className="outcome-icon" aria-hidden>{e.outcome === "reached" ? "✓" : e.outcome === "sent" || e.outcome === "sending" ? "…" : e.outcome === "not_confirmed" ? "?" : "✕"}</span>
            {OUTCOME_TEXT[e.outcome] ?? e.outcome}
          </span>
          {e.detail && <span className="hist-detail">{e.detail}</span>}
        </li>
      ))}
    </ol>
  );
}

function SystemTab() {
  const { state } = useStation();
  const r = state?.robot;
  if (!r) return <p className="empty">Waiting for the control server…</p>;
  const caps = r.capabilities;
  const items: [string, string][] = [
    ["Connection", `${r.connection.status}${r.connection.kind ? ` (${r.connection.kind})` : ""}`],
    ["Physical control", r.control_enabled ? (caps.restricted ? "enabled — restricted" : "enabled") : "disabled"],
    ["Latched", r.latch ? `${r.latch.kind}: ${r.latch.reason}` : "no"],
    ["Feedback", r.telemetry ? `${r.telemetry.fresh ? "fresh" : "STALE"}, ${r.telemetry.trusted ? "trusted" : "UNVERIFIED link"}` : "none"],
    ["Kinematics check", r.kinematics_check.ok === null ? "—" : r.kinematics_check.ok ? `OK (${r.kinematics_check.error_mm} mm)` : `MISMATCH (${r.kinematics_check.error_mm} mm)`],
    ["Latency", r.latency_ms.last === null ? "—" : `last ${r.latency_ms.last} ms · avg ${r.latency_ms.avg} · max ${r.latency_ms.max}`],
    ["Last successful communication", fmtTime(r.last_ok)],
  ];
  return (
    <div className="system-tab">
      <dl className="kv">
        {items.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <div>
        <h3 className="mini-head">What can move right now</h3>
        <ul className="caps">
          {(["cartesian", "joint", "gripper", "presets", "init"] as const).map((k) => (
            <li key={k} className={caps[k].allowed ? "ok" : "no"}>
              <span aria-hidden>{caps[k].allowed ? "✓" : "✕"}</span> <strong>{k}</strong>
              {caps[k].allowed ? " — allowed" : ` — ${caps[k].reason}`}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
