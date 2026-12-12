// header bar: name, the link/control/feedback readouts, tool buttons and the big STOP

import { Activity, Keyboard, LayoutPanelLeft, OctagonX, Settings } from "lucide-react";
import { useStation } from "../hooks/useStation";
import { usePreferences } from "../hooks/usePreferences";
import { api } from "../services/api";
import { fmtDuration } from "../services/format";

export type DialogName = "connect" | "enable" | "settings" | "diagnostics" | "shortcuts" | "ack" | "init" | null;

type Tone = "ok" | "warn" | "bad" | "sim" | "hw" | "idle";

function Dot({ tone }: { tone: Tone }) {
  return <span className={`dot dot-${tone}`} aria-hidden />;
}

export function TopBar({ open }: { open: (d: DialogName) => void }) {
  const { state, backendOk, stop, run } = useStation();
  const { prefs, set } = usePreferences();
  const r = state?.robot;
  const conn = r?.connection.status ?? "disconnected";
  const kind = r?.connection.kind;
  const session = state?.session;
  const t = r?.telemetry;

  const connLabel = !backendOk
    ? "Server unreachable"
    : conn === "connected"
      ? kind === "simulation" ? "Simulation" : kind === "serial" ? "USB serial" : "Wi‑Fi (HTTP)"
      : conn === "lost" ? "Connection lost" : conn === "error" ? "Connection failed" : conn === "connecting" ? "Connecting…" : "Disconnected";
  const connTone: Tone = !backendOk || conn === "lost" || conn === "error" ? "bad" : conn === "connected" ? (r?.physical ? "hw" : "sim") : "idle";
  const mode = !backendOk ? "none" : conn === "connected" ? (r?.physical ? "hardware" : "simulation") : "none";

  const controlLabel = r?.latch ? (r.latch.kind === "stop" ? "Stopped" : "Fault")
    : !r || conn !== "connected" ? "Off" : r.control_enabled ? (r.capabilities.restricted ? "Restricted" : "On") : "Off";
  const controlTone: Tone = controlLabel === "On" ? "ok" : controlLabel === "Restricted" ? "warn" : controlLabel === "Stopped" || controlLabel === "Fault" ? "bad" : "idle";

  const fbLabel = !t ? "—" : !t.fresh ? "Stale" : `${Math.round((t.age_s ?? 0) * 1000)} ms`;
  const fbTone: Tone = !t ? "idle" : t.fresh ? "ok" : "bad";

  return (
    <header className={`topbar mode-${mode}`}>
      <div className="brand">
        <svg className="brand-mark" viewBox="0 0 24 24" aria-hidden>
          <path d="M4 20h8M8 20v-5l5-6 4 2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="8" cy="15" r="1.6" fill="currentColor" />
          <circle cx="13" cy="9" r="1.6" fill="currentColor" />
          <path d="M17 11l2.5-1.5M17 11l1.2 2.6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
        <div className="brand-text">
          <h1>RoArm Control Station</h1>
          <span className="brand-sub">RoArm‑M3‑Pro</span>
        </div>
      </div>

      <nav className="status-cluster" aria-label="System status">
        <button type="button" className="status-item" onClick={() => open("connect")} aria-label={`Connection: ${connLabel}. Open connection settings`}>
          <span className="status-key">Link</span>
          <span className="status-val"><Dot tone={connTone} />{connLabel}</span>
        </button>
        <button
          type="button"
          className="status-item"
          disabled={conn !== "connected"}
          onClick={() => (r?.control_enabled ? run("Control disabled", () => api.post("/api/control/disable", {})) : open("enable"))}
          aria-label={r?.control_enabled ? `Control ${controlLabel.toLowerCase()}. Activate to disable control` : "Control off. Enable control"}
        >
          <span className="status-key">Control</span>
          <span className="status-val"><Dot tone={controlTone} />{controlLabel}</span>
        </button>
        <div className="status-item static" aria-label={`Position feedback ${fbLabel}`}>
          <span className="status-key">Feedback</span>
          <span className="status-val mono"><Dot tone={fbTone} />{fbLabel}</span>
        </div>
        {session?.session && (
          <a className="status-item" href="#bottom-panel" aria-label={`Research session: participant ${session.session.participant_id}`}>
            <span className="status-key">Session</span>
            <span className="status-val">
              <Dot tone="ok" />
              {session.session.participant_id}
              {session.task && <span className="status-sub mono">{session.task.task_id} · {fmtDuration(session.task.elapsed_s)}</span>}
            </span>
          </a>
        )}
      </nav>

      <div className="topbar-tools">
        <button type="button" className="icon-btn" onClick={() => open("shortcuts")} aria-label="Keyboard shortcuts (?)" title="Keyboard shortcuts (?)">
          <Keyboard size={18} aria-hidden />
        </button>
        <button type="button" className="icon-btn" onClick={() => open("diagnostics")} aria-label="Diagnostics" title="Diagnostics">
          <Activity size={18} aria-hidden />
        </button>
        <button type="button" className="icon-btn" onClick={() => open("settings")} aria-label="Settings, limits and commissioning" title="Settings">
          <Settings size={18} aria-hidden />
        </button>
        <button type="button" className="icon-btn" onClick={() => set("layout", prefs.layout === "full" ? "simple" : "full")}
          aria-pressed={prefs.layout === "simple"} aria-label="Simplified layout" title="Simplified layout">
          <LayoutPanelLeft size={18} aria-hidden />
        </button>
        <button type="button" className="stop-btn" onClick={() => stop("button")} aria-keyshortcuts="Escape" aria-describedby="stop-help">
          <OctagonX size={20} aria-hidden />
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
