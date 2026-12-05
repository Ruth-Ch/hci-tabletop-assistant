import { Activity, Cable, ClipboardList, Keyboard, OctagonX, Power, Settings, ShieldCheck, ShieldOff, Wifi, Cpu, FlaskConical, UserRound } from "lucide-react";
import { useStation } from "../hooks/useStation";
import { usePreferences } from "../hooks/usePreferences";
import { fmtDuration } from "../services/format";
import { api } from "../services/api";

export type DialogName = "connect" | "enable" | "settings" | "diagnostics" | "shortcuts" | "ack" | "init" | null;

export function TopBar({ open }: { open: (d: DialogName) => void }) {
  const { state, backendOk, stop, run } = useStation();
  const { prefs, set } = usePreferences();
  const r = state?.robot;
  const conn = r?.connection.status ?? "disconnected";
  const kind = r?.connection.kind;
  const session = state?.session;

  const connLabel = !backendOk
    ? "Server unreachable"
    : conn === "connected"
      ? kind === "simulation" ? "Simulation" : kind === "serial" ? "USB serial" : "Wi‑Fi (HTTP)"
      : conn === "lost" ? "Connection lost" : conn === "error" ? "Connection failed" : conn === "connecting" ? "Connecting…" : "Disconnected";
  const connTone = !backendOk || conn === "lost" || conn === "error" ? "bad" : conn === "connected" ? (r?.physical ? "hw" : "sim") : "idle";
  const ConnIcon = kind === "http" ? Wifi : kind === "simulation" ? FlaskConical : kind === "serial" ? Cable : Power;

  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark" aria-hidden><Cpu size={22} /></span>
        <div>
          <h1>RoArm Control Station</h1>
          <p className="brand-sub">RoArm‑M3‑Pro · assistive research console</p>
        </div>
      </div>

      <nav className="topbar-status" aria-label="System status">
        <button type="button" className={`pill pill-${connTone}`} onClick={() => open("connect")} aria-label={`Connection: ${connLabel}. Open connection settings`}>
          <ConnIcon size={16} aria-hidden />
          <span className="pill-dot" aria-hidden />
          {connLabel}
        </button>

        {conn === "connected" && (
          r?.control_enabled ? (
            <button type="button" className={`pill ${r.capabilities.restricted ? "pill-warn" : "pill-ok"}`} onClick={() => run("Physical control disabled", () => api.post("/api/control/disable", {}))}
              aria-label={`Physical control enabled${r.capabilities.restricted ? ", restricted commissioning mode" : ""}. Activate to disable control`}>
              <ShieldCheck size={16} aria-hidden /> {r.capabilities.restricted ? "Control on · restricted" : "Control enabled"}
            </button>
          ) : (
            <button type="button" className="pill pill-idle pill-action" onClick={() => open("enable")}>
              <ShieldOff size={16} aria-hidden /> Enable control…
            </button>
          )
        )}

        {session?.session ? (
          <a className="pill pill-session" href="#bottom-panel" aria-label={`Research session running for participant ${session.session.participant_id}`}>
            <UserRound size={16} aria-hidden /> {session.session.participant_id}
            {session.task && <span className="pill-sub">· {session.task.task_id} {fmtDuration(session.task.elapsed_s)}</span>}
          </a>
        ) : null}
      </nav>

      <div className="topbar-tools">
        <button type="button" className="icon-btn" onClick={() => open("shortcuts")} aria-label="Keyboard shortcuts (?)" title="Keyboard shortcuts (?)">
          <Keyboard size={20} aria-hidden />
        </button>
        <button type="button" className="icon-btn" onClick={() => open("diagnostics")} aria-label="Diagnostics" title="Diagnostics">
          <Activity size={20} aria-hidden />
        </button>
        <button type="button" className="icon-btn" onClick={() => open("settings")} aria-label="Settings, limits and commissioning" title="Settings, limits & commissioning">
          <Settings size={20} aria-hidden />
        </button>
        <button type="button" className="icon-btn" onClick={() => set("layout", prefs.layout === "full" ? "simple" : "full")}
          aria-pressed={prefs.layout === "simple"} aria-label="Simplified layout" title="Simplified layout">
          <ClipboardList size={20} aria-hidden />
        </button>
        <button type="button" className="stop-btn" onClick={() => stop("button")} aria-keyshortcuts="Escape"
          aria-describedby="stop-help">
          <OctagonX size={26} aria-hidden />
          <span>STOP</span>
          <kbd aria-hidden>Esc</kbd>
        </button>
        <span id="stop-help" className="sr-only">
          Software stop: blocks all further commands from this application. It does not cut power. Use the arm's power switch in an emergency.
        </span>
      </div>
    </header>
  );
}
