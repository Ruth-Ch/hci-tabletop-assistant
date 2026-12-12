// popups: connection, enable control, acknowledge stop, INIT, shortcut list, diagnostics

import { useEffect, useState } from "react";
import { Cable, FlaskConical, Wifi } from "lucide-react";
import { useStation } from "../hooks/useStation";
import { api } from "../services/api";
import { fmtTime } from "../services/format";
import type { Shortcut } from "../hooks/useShortcuts";
import { Dialog } from "./ui";

// -------------------------------------------------------------- Connection
export function ConnectionDialog({ onClose }: { onClose: () => void }) {
  const { state, config, run, startSimulation } = useStation();
  const r = state?.robot;
  const connected = r?.connection.status === "connected";
  const [kind, setKind] = useState<"simulation" | "serial" | "http">("simulation");
  const [ports, setPorts] = useState<{ device: string; description: string; likely_arm: boolean }[]>([]);
  const [port, setPort] = useState(config?.connection.serial_port ?? "");
  const [host, setHost] = useState(config?.connection.http_host ?? "192.168.4.1");
  const [busy, setBusy] = useState(false);

  const loadPorts = () =>
    api.get<{ ports: typeof ports }>("/api/serial-ports").then((d) => {
      setPorts(d.ports);
      if (!port) setPort(d.ports.find((p) => p.likely_arm)?.device ?? d.ports[0]?.device ?? "");
    }).catch(() => {});
  useEffect(() => {
    loadPorts();
  }, []);

  const connect = async () => {
    setBusy(true);
    if (kind === "simulation") {
      const ok = await startSimulation();
      setBusy(false);
      if (ok) onClose();
      return;
    }
    const ok = await run(`Connected (${kind})`, () => api.post("/api/connect", { kind, port, host }));
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <Dialog title="Connection" onClose={onClose} wide
      footer={connected ? (
        <>
          <button className="btn" onClick={onClose}>Close</button>
          <button className="btn btn-danger" onClick={() => run("Disconnected", () => api.post("/api/disconnect", {})).then(onClose)}>Disconnect</button>
        </>
      ) : (
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={connect} disabled={busy || (kind === "serial" && !port)}>{busy ? "Connecting…" : "Connect"}</button>
        </>
      )}>
      {connected ? (
        <div>
          <p>Connected via <strong>{r?.connection.kind}</strong> since {fmtTime(r?.connection.since)}.</p>
          <pre className="code-block">{JSON.stringify(r?.connection.details, null, 2)}</pre>
          <p className="fine-print">Disconnecting does not move the arm. The servos keep holding their last position.</p>
        </div>
      ) : (
        <>
          {r?.connection.error && <p className="blocked-note">Last attempt: {r.connection.error}</p>}
          <fieldset className="choice-cards">
            <legend>How should this console reach the arm?</legend>
            {([
              ["simulation", <FlaskConical key="i" size={22} />, "Simulation", "No hardware. A virtual arm you can move straight away — for practice, demos and development."],
              ["serial", <Cable key="i" size={22} />, "USB serial (recommended)", "Reliable position feedback, 115200 baud."],
              ["http", <Wifi key="i" size={22} />, "Wi‑Fi (HTTP)", "Join the arm's RoArm‑M3 network. Feedback over Wi‑Fi is unverified, so movement stays disabled until it has been checked against USB."],
            ] as const).map(([k, icon, title, text]) => (
              <label key={k} className={`choice ${kind === k ? "on" : ""}`}>
                <input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} />
                <span className="choice-icon" aria-hidden>{icon}</span>
                <span><strong>{title}</strong><br /><small>{text}</small></span>
              </label>
            ))}
          </fieldset>
          {kind === "serial" && (
            <div className="form-row">
              <label className="field">
                <span>Serial port</span>
                <select value={port} onChange={(e) => setPort(e.target.value)}>
                  {!ports.length && <option value="">No ports found</option>}
                  {ports.map((p) => <option key={p.device} value={p.device}>{p.device} — {p.description}{p.likely_arm ? " (likely the arm)" : ""}</option>)}
                </select>
              </label>
              <button type="button" className="btn" onClick={loadPorts}>Refresh</button>
            </div>
          )}
          {kind === "http" && (
            <label className="field">
              <span>Arm IP address</span>
              <input value={host} onChange={(e) => setHost(e.target.value)} />
            </label>
          )}
          {kind !== "simulation" && (
            <div className="callout">
              <strong>Before connecting to the real arm</strong>
              <ul>
                <li>Close the manufacturer web page (192.168.4.1) on every phone and laptop. This software cannot detect or block other controllers.</li>
                <li>Make sure no other program (arm.py, Arduino IDE, a serial monitor) is using the USB port.</li>
                <li>Connecting never moves the arm. Physical control must then be enabled separately.</li>
              </ul>
            </div>
          )}
        </>
      )}
    </Dialog>
  );
}

// ----------------------------------------------------------- Enable control
export function EnableDialog({ onClose, openSettings }: { onClose: () => void; openSettings: () => void }) {
  const { state, run } = useStation();
  const [ack, setAck] = useState(false);
  const r = state?.robot;
  const hw = r?.physical;
  const com = state?.commissioning;
  const safetyItems = com?.items.filter((i) => i.category === "safety") ?? [];
  return (
    <Dialog title={hw ? "Enable physical control" : "Enable simulated control"} onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={hw ? !ack || !com?.safety_complete : false}
          onClick={() => run("Control enabled", () => api.post("/api/control/enable", { ack_single_controller: ack })).then((ok) => ok && onClose())}>
          Enable control
        </button>
      </>}>
      {hw ? (
        <>
          <p>The arm will only move when you press a control. Every press sends one small, speed‑limited step.</p>
          <h3 className="mini-head">Safety checklist</h3>
          <ul className="caps">
            {safetyItems.map((i) => (
              <li key={i.id} className={i.checked ? "ok" : "no"}>
                <span aria-hidden>{i.checked ? "✓" : "✕"}</span> {i.text}
              </li>
            ))}
          </ul>
          {!com?.safety_complete && (
            <p className="blocked-note">Complete the safety items first. <button className="link-btn" onClick={() => { onClose(); openSettings(); }}>Open checklist</button></p>
          )}
          {!com?.complete && com?.safety_complete && (
            <p className="warn-text">Verification is not finished, so control will start in <strong>commissioning mode</strong>: smallest steps only, no saved positions or INIT.</p>
          )}
          <label className="check check-lg">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            No other device, browser tab or program is connected to or controlling the arm.
          </label>
        </>
      ) : (
        <p>This enables the on‑screen controls for the simulated arm. Nothing physical will move.</p>
      )}
    </Dialog>
  );
}

// -------------------------------------------------------- Acknowledge latch
export function AckDialog({ onClose }: { onClose: () => void }) {
  const { state, run } = useStation();
  const [ok, setOk] = useState(false);
  const latch = state?.robot.latch;
  return (
    <Dialog title={latch?.kind === "fault" ? "Acknowledge fault" : "Resume after stop"} onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>Stay stopped</button>
        <button className="btn btn-primary" disabled={!ok} onClick={() => run("Acknowledged", () => api.post("/api/latch/reset", { acknowledged: true })).then((r) => r && onClose())}>
          Acknowledge
        </button>
      </>}>
      {latch && <p><strong>{latch.reason}</strong> at {fmtTime(latch.at)}.</p>}
      {latch?.kind === "fault" && <p>Physical control has been switched off. After acknowledging, reconnect if needed and enable control again.</p>}
      <p>The arm is <strong>not</strong> moved by acknowledging and will not return home.</p>
      <label className="check check-lg">
        <input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />
        I have looked at the arm: it is stationary, the workspace is clear and it is safe to continue.
      </label>
    </Dialog>
  );
}

// --------------------------------------------------------------------- INIT
export function InitDialog({ onClose }: { onClose: () => void }) {
  const { state, run } = useStation();
  const [ok, setOk] = useState(false);
  const cap = state?.robot.capabilities.init;
  return (
    <Dialog title="Move to the firmware initial position" onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={!ok || !cap?.allowed} onClick={() => run("Initial position requested", () => api.post("/api/move/init", { confirm: true })).then(onClose)}>
          Move to initial position
        </button>
      </>}>
      <p className="warn-text">This runs the firmware's own INIT routine (T:100). In the reviewed firmware it moves each joint in turn at the firmware's speed (faster than this app's steps), re‑zeroes one shoulder servo, and cuts torque on all servos if a servo stops responding.</p>
      <p>The arm swings up to its reference pose about 35 cm in front of the base. Make sure that space is clear.</p>
      {!cap?.allowed && <p className="blocked-note">Unavailable: {cap?.reason}</p>}
      <label className="check check-lg">
        <input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />
        The path is clear and someone has a hand near the power switch.
      </label>
    </Dialog>
  );
}

// ---------------------------------------------------------------- Shortcuts
export function ShortcutsDialog({ shortcuts, onClose }: { shortcuts: Shortcut[]; onClose: () => void }) {
  const groups = ["Move", "Wrist", "Gripper", "General"] as const;
  return (
    <Dialog title="Keyboard shortcuts" onClose={onClose} wide>
      <p>Every shortcut is a single key: no key combinations are needed. Holding a key does not repeat a movement. Shortcuts are ignored while you type in a field or use a dialog.</p>
      <div className="shortcut-grid">
        <section>
          <h3 className="mini-head">Safety</h3>
          <dl className="kbd-list">
            <div><dt><kbd>Esc</kbd></dt><dd>STOP (outside dialogs; inside a dialog Esc closes it first)</dd></div>
          </dl>
        </section>
        {groups.map((g) => (
          <section key={g}>
            <h3 className="mini-head">{g}</h3>
            <dl className="kbd-list">
              {shortcuts.filter((s) => s.group === g).map((s) => (
                <div key={s.id}><dt>{s.keys.map((k) => <kbd key={k}>{k === " " ? "Space" : k}</kbd>)}</dt><dd>{s.label}</dd></div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}

// -------------------------------------------------------------- Diagnostics
interface Diag {
  connection: Record<string, unknown>;
  raw_feedback: string;
  last_command: Record<string, unknown> | null;
  errors: { at: string; code: string; text: string }[];
  debug: { at: string; level: string; text: string }[];
  kinematics_check: Record<string, unknown>;
  allowed_commands: Record<string, string>;
  firmware_version: string;
}

export function DiagnosticsDialog({ onClose }: { onClose: () => void }) {
  const { state } = useStation();
  const [d, setD] = useState<Diag | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => api.get<Diag>("/api/diagnostics").then((x) => alive && setD(x)).catch(() => {});
    load();
    const id = window.setInterval(load, 1000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);
  const r = state?.robot;
  return (
    <Dialog title="Diagnostics (read‑only)" onClose={onClose} wide>
      <div className="diag-grid">
        <section>
          <h3 className="mini-head">Link</h3>
          <dl className="kv">
            <div><dt>Status</dt><dd>{r?.connection.status} {r?.connection.kind ? `(${r.connection.kind})` : ""}</dd></div>
            <div><dt>Last successful communication</dt><dd>{fmtTime(r?.last_ok)}</dd></div>
            <div><dt>Latency</dt><dd>{r?.latency_ms.last ?? "—"} ms (avg {r?.latency_ms.avg ?? "—"}, max {r?.latency_ms.max ?? "—"})</dd></div>
            <div><dt>Feedback updates</dt><dd>{r?.feedback_count}</dd></div>
            <div><dt>Firmware version</dt><dd>{d?.firmware_version}</dd></div>
            <div><dt>Kinematics check</dt><dd>{JSON.stringify(d?.kinematics_check)}</dd></div>
          </dl>
          <pre className="code-block">{JSON.stringify(d?.connection.details ?? {}, null, 2)}</pre>
        </section>
        <section>
          <h3 className="mini-head">Latest measured feedback (raw)</h3>
          <pre className="code-block">{d?.raw_feedback || "—"}</pre>
          <h3 className="mini-head">Latest command sent</h3>
          <pre className="code-block">{d?.last_command ? JSON.stringify(d.last_command, null, 2) : "—"}</pre>
          <h3 className="mini-head">Commands this app may send</h3>
          <ul className="small">{d && Object.entries(d.allowed_commands).map(([k, v]) => <li key={k}><code>T:{k}</code> {v}</li>)}</ul>
          <p className="fine-print">There is no raw command console: every command goes through the same validation as the buttons.</p>
        </section>
        <section>
          <h3 className="mini-head">Errors</h3>
          <ol className="log">{d?.errors.length ? d.errors.map((e, i) => <li key={i}><span className="muted">{fmtTime(e.at)}</span> <strong>{e.code}</strong> {e.text}</li>) : <li className="muted">None</li>}</ol>
          <h3 className="mini-head">Debug log</h3>
          <ol className="log log-tall">{d?.debug.map((e, i) => <li key={i} className={`log-${e.level}`}><span className="muted">{fmtTime(e.at)}</span> [{e.level}] {e.text}</li>)}</ol>
        </section>
      </div>
    </Dialog>
  );
}
