import { AlertTriangle, FlaskConical, OctagonX, ServerCrash, ShieldAlert, Users } from "lucide-react";
import { useStation } from "../hooks/useStation";
import { fmtTime } from "../services/format";
import type { DialogName } from "./TopBar";

export function Banners({ open }: { open: (d: DialogName) => void }) {
  const { state, backendOk, hasControl, claim } = useStation();
  const r = state?.robot;
  const banners = [];

  if (!backendOk) {
    banners.push(
      <div key="server" className="banner banner-bad" role="alert">
        <ServerCrash size={20} aria-hidden />
        <div>
          <strong>Control server unreachable.</strong> No commands can be sent from this page. If the arm is moving unexpectedly, switch off its power.
        </div>
      </div>,
    );
  }
  if (r?.latch) {
    const stop = r.latch.kind === "stop";
    banners.push(
      <div key="latch" className={`banner ${stop ? "banner-stop" : "banner-bad"}`}>
        {stop ? <OctagonX size={22} aria-hidden /> : <ShieldAlert size={22} aria-hidden />}
        <div>
          <strong>{stop ? "STOPPED" : "FAULT"}</strong> — {r.latch.reason} at {fmtTime(r.latch.at)}. All movement is blocked.
          {!stop && " Physical control was switched off."}
        </div>
        <button type="button" className="btn btn-strong" onClick={() => open("ack")} disabled={!hasControl}>
          Acknowledge…
        </button>
      </div>,
    );
  }
  if (r?.owner && !hasControl) {
    banners.push(
      <div key="owner" className="banner banner-warn">
        <Users size={20} aria-hidden />
        <div>
          <strong>Another console holds control</strong> (since {fmtTime(r.owner.since)}). This page can still press STOP.
        </div>
        <button type="button" className="btn" onClick={() => claim(true)}>
          Take over
        </button>
      </div>,
    );
  }
  if (r?.mode === "simulation") {
    banners.push(
      <div key="sim" className="banner banner-sim">
        <FlaskConical size={20} aria-hidden />
        <div>
          <strong>SIMULATION</strong> — no robot is connected. Positions shown are simulated, not measured.
        </div>
      </div>,
    );
  }
  if (r?.mode === "hardware" && r.control_enabled && r.capabilities.restricted) {
    banners.push(
      <div key="restricted" className="banner banner-warn">
        <AlertTriangle size={20} aria-hidden />
        <div>
          <strong>Commissioning mode</strong> — only the smallest steps are allowed. Remaining: {r.capabilities.restricted_reasons.join("; ")}.
        </div>
        <button type="button" className="btn" onClick={() => open("settings")}>
          Open checklist
        </button>
      </div>,
    );
  }
  if (r?.connection.status === "connected" && r.kinematics_check.ok === false) {
    banners.push(
      <div key="kin" className="banner banner-warn">
        <AlertTriangle size={20} aria-hidden />
        <div>
          <strong>Kinematic model mismatch</strong> ({r.kinematics_check.error_mm} mm). The installed firmware's geometry differs from ours, so arrow (Cartesian) moves and saved positions are disabled. Joint controls still work.
        </div>
      </div>,
    );
  }
  if (!banners.length) return null;
  return <div className="banners">{banners}</div>;
}
