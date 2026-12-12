// header: name on the left, labelled tools, STOP on the right.
// status lives in the title block on the sheet, not up here.

import { Activity, Keyboard, OctagonX, PanelRight, Plug, Settings, UserRound } from "lucide-react";
import { useStation } from "../hooks/useStation";
import { usePreferences } from "../hooks/usePreferences";

export type DialogName = "connect" | "enable" | "settings" | "checklist" | "diagnostics" | "shortcuts" | "ack" | "init" | "review" | null;

export function TopBar({ open }: { open: (d: DialogName) => void }) {
  const { state, backendOk, stop } = useStation();
  const { prefs, set } = usePreferences();
  const r = state?.robot;
  const conn = r?.connection.status ?? "disconnected";
  const kind = r?.connection.kind;
  const connLabel = !backendOk ? "Server unreachable"
    : conn === "connected" ? (kind === "simulation" ? "Simulation" : kind === "serial" ? "USB serial" : "Wi‑Fi (HTTP)")
    : conn === "lost" ? "Connection lost" : conn === "error" ? "Connection failed" : "Disconnected";
  const participant = prefs.layout === "simple";
  // ends up as a class on the header (mode-hardware / mode-simulation / mode-none).
  // nothing styles it yet, left in so we can mark the real-arm mode later
  const mode = !backendOk ? "none" : conn === "connected" ? (r?.physical ? "hardware" : "simulation") : "none";

  return (
    <header className={`topbar mode-${mode}`}>
      <div className="brand">
        <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden>
          <rect x="1.5" y="1.5" width="29" height="29" rx="2" className="bm-frame" />
          <path d="M8 24h8M12 24v-6l6-7 6 3" className="bm-arm" />
          <circle cx="12" cy="18" r="1.8" className="bm-joint" />
          <circle cx="18" cy="11" r="1.8" className="bm-joint" />
        </svg>
        <h1>RoArm Control Station</h1>
      </div>

      <nav className="tools-nav" aria-label="Tools">
        <button type="button" className="nav-btn" onClick={() => open("connect")} aria-label={`Connection: ${connLabel}. Open connection settings`}>
          <Plug size={15} aria-hidden /> Connection
        </button>
        <button type="button" className="nav-btn" onClick={() => open("review")}>
          <PanelRight size={15} aria-hidden /> Review
        </button>
        <button type="button" className="nav-btn" onClick={() => set("layout", participant ? "full" : "simple")} aria-pressed={participant}>
          <UserRound size={15} aria-hidden /> Participant view
        </button>
        <span className="nav-sep" aria-hidden />
        <button type="button" className="nav-btn" onClick={() => open("shortcuts")} aria-label="Keyboard shortcuts (?)">
          <Keyboard size={15} aria-hidden /> Shortcuts
        </button>
        <button type="button" className="nav-btn" onClick={() => open("diagnostics")}>
          <Activity size={15} aria-hidden /> Diagnostics
        </button>
        <button type="button" className="nav-btn" onClick={() => open("settings")} aria-label="Settings, limits and commissioning">
          <Settings size={15} aria-hidden /> Settings
        </button>
      </nav>

      <button type="button" className="stop-btn" onClick={() => stop("button")} aria-keyshortcuts="Escape" aria-describedby="stop-help">
        <OctagonX size={22} aria-hidden />
        <span>STOP</span>
        <kbd className="key key-on-red" aria-hidden>Esc</kbd>
      </button>
      <span id="stop-help" className="sr-only">
        Software stop. Stops this app sending anything else. It doesn't cut power, use the arm's power switch for that.
      </span>
    </header>
  );
}
