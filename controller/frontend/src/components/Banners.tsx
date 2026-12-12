// the strips under the header (not connected, control off, STOPPED, fault, etc)
// plus the little toast in the corner after you press something

import { useEffect, useState, type ReactNode } from "react";
import { AlertTriangle, Info, OctagonX, PlugZap, ServerCrash, ShieldAlert, Users } from "lucide-react";
import { useStation, type Notice } from "../hooks/useStation";
import { fmtTime } from "../services/format";
import type { DialogName } from "./TopBar";

// Reasons that apply to every control at once. They are shown once, in the
// gate strip below the header, instead of under every panel.
export const GLOBAL_REASONS = new Set([
  "Not connected",
  "Control is not enabled",
  "Stopped - acknowledge to resume",
  "Fault - acknowledge to continue",
  "This console does not hold control",
  "No fresh position feedback",
]);

function Strip({ tone, icon, children, action }: { tone: "bad" | "warn" | "info"; icon: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <div className={`strip strip-${tone}`}>
      <span className="strip-icon" aria-hidden>{icon}</span>
      <div className="strip-text">{children}</div>
      {action}
    </div>
  );
}

export function Banners({ open }: { open: (d: DialogName) => void }) {
  const { state, backendOk, hasControl, claim, startSimulation } = useStation();
  const r = state?.robot;
  const out: ReactNode[] = [];

  if (!backendOk) {
    out.push(
      <Strip key="server" tone="bad" icon={<ServerCrash size={18} />}>
        <strong>Control server unreachable.</strong> No commands can be sent from this page. If the arm moves unexpectedly, switch off its power.
      </Strip>,
    );
  } else if (r?.latch) {
    const stop = r.latch.kind === "stop";
    out.push(
      <Strip key="latch" tone="bad" icon={stop ? <OctagonX size={18} /> : <ShieldAlert size={18} />}
        action={<button type="button" className="btn btn-on-bad" onClick={() => open("ack")} disabled={!hasControl}>Acknowledge…</button>}>
        <strong>{stop ? "STOPPED" : "FAULT"}</strong> {r.latch.reason} at {fmtTime(r.latch.at)}. All movement is blocked{stop ? "" : " and control was switched off"}.
      </Strip>,
    );
  } else if (r && r.connection.status !== "connected") {
    out.push(
      <Strip key="gate" tone="info" icon={<PlugZap size={18} />}
        action={<div className="btn-pair">
          <button type="button" className="btn" onClick={() => open("connect")}>Connect to arm…</button>
          <button type="button" className="btn btn-primary" onClick={() => startSimulation()}>Start simulation</button>
        </div>}>
        <strong>Not connected.</strong> Start the simulation to try the controls with a virtual arm, or connect the real arm over USB.
      </Strip>,
    );
  } else if (r && !r.control_enabled && (!r.owner || hasControl)) {
    const sim = r.mode === "simulation";
    out.push(
      <Strip key="gate" tone="info" icon={<Info size={18} />}
        action={sim
          ? <button type="button" className="btn btn-primary" onClick={() => startSimulation()}>Enable simulated control</button>
          : <button type="button" className="btn btn-primary" onClick={() => open("enable")}>Enable control…</button>}>
        <strong>Control is off.</strong> {sim ? "The virtual arm is ready; enable control to move it." : "Connected and receiving feedback; the arm will not move until you enable control."}
      </Strip>,
    );
  }

  if (backendOk && r?.owner && !hasControl) {
    out.push(
      <Strip key="owner" tone="warn" icon={<Users size={18} />}
        action={<button type="button" className="btn btn-primary" onClick={() => (r.mode === "simulation" ? startSimulation() : claim(true))}>Take over</button>}>
        <strong>Another console holds control</strong> since {fmtTime(r.owner.since)} — usually another browser tab or window with this page open. This page can still press STOP.
      </Strip>,
    );
  }
  if (r?.mode === "hardware" && r.control_enabled && r.capabilities.restricted) {
    out.push(
      <Strip key="restricted" tone="warn" icon={<AlertTriangle size={18} />} action={<button type="button" className="btn" onClick={() => open("settings")}>Open checklist</button>}>
        <strong>Commissioning mode</strong>: smallest steps only. Remaining: {r.capabilities.restricted_reasons.join(" · ")}.
      </Strip>,
    );
  }
  if (r?.connection.status === "connected" && r.kinematics_check.ok === false) {
    out.push(
      <Strip key="kin" tone="warn" icon={<AlertTriangle size={18} />}>
        <strong>Kinematic model mismatch</strong> ({r.kinematics_check.error_mm} mm). Direction moves and saved positions are disabled; joint controls still work.
      </Strip>,
    );
  }
  if (!out.length) return null;
  return <div className="strips">{out}</div>;
}

/** Transient visual confirmation. Screen readers get the same text via the announcer. */
export function Toast({ notice }: { notice: Notice | null }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!notice) return;
    setVisible(true);
    const id = window.setTimeout(() => setVisible(false), notice.tone === "error" ? 6000 : 3000);
    return () => window.clearTimeout(id);
  }, [notice?.at]);
  if (!notice || !visible) return null;
  return (
    <div className={`toast toast-${notice.tone}`} aria-hidden>
      <span className="dot" />
      {notice.text}
    </div>
  );
}
