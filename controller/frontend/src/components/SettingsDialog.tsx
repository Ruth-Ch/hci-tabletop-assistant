// settings: display/accessibility stuff, robot limits (with the verified ticks), commissioning checklist

import { useEffect, useState } from "react";
import { useStation } from "../hooks/useStation";
import { usePreferences } from "../hooks/usePreferences";
import { api } from "../services/api";
import { DEG, fmtTime } from "../services/format";
import type { Config } from "../services/types";
import { Dialog, Segmented } from "./ui";

type Tab = "display" | "limits" | "commissioning" | "research";

export function SettingsDialog({ onClose, initial = "display" as Tab, openInit }: { onClose: () => void; initial?: Tab; openInit: () => void }) {
  const [tab, setTab] = useState<Tab>(initial);
  return (
    <Dialog title="Settings" onClose={onClose} wide>
      <div className="settings">
        <Segmented label="Settings section" value={tab} onChange={setTab}
          options={[{ value: "display", label: "Display & access" }, { value: "limits", label: "Robot limits" }, { value: "commissioning", label: "Commissioning" }, { value: "research", label: "Research" }]} />
        <div className="settings-body">
          {tab === "display" && <DisplaySettings />}
          {tab === "limits" && <LimitSettings openInit={openInit} />}
          {tab === "commissioning" && <CommissioningSettings />}
          {tab === "research" && <ResearchSettings />}
        </div>
      </div>
    </Dialog>
  );
}

function DisplaySettings() {
  const { prefs, set, reset } = usePreferences();
  return (
    <div className="settings-grid">
      <div className="field">
        <span>Text size</span>
        <Segmented label="Text size" value={prefs.textScale} onChange={(v) => set("textScale", v)}
          options={[{ value: 1, label: "100%" }, { value: 1.15, label: "115%" }, { value: 1.3, label: "130%" }, { value: 1.5, label: "150%" }]} />
      </div>
      <div className="field">
        <span>Theme</span>
        <Segmented label="Theme" value={prefs.theme} onChange={(v) => set("theme", v)} options={[{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }]} />
      </div>
      <div className="field">
        <span>Motion</span>
        <Segmented label="Reduce motion" value={prefs.reducedMotion} onChange={(v) => set("reducedMotion", v)}
          options={[{ value: "system", label: "Follow system" }, { value: "on", label: "Reduce" }, { value: "off", label: "Full" }]} />
      </div>
      <div className="field">
        <span>Layout</span>
        <Segmented label="Layout" value={prefs.layout} onChange={(v) => set("layout", v)}
          options={[{ value: "full", label: "Full researcher workspace" }, { value: "simple", label: "Simplified" }]} />
      </div>
      <label className="check check-lg"><input type="checkbox" checked={prefs.highContrast} onChange={(e) => set("highContrast", e.target.checked)} /> Extra‑high contrast</label>
      <label className="check check-lg"><input type="checkbox" checked={prefs.audio} onChange={(e) => set("audio", e.target.checked)} /> Spoken announcements (uses the computer's speech voice)</label>
      <label className="check check-lg">
        <input type="checkbox" checked={prefs.repeatWhileHeld} onChange={(e) => set("repeatWhileHeld", e.target.checked)} />
        Repeat steps while an on‑screen button is held (each step waits for the previous one; stops on release)
      </label>
      <button className="btn" type="button" onClick={reset}>Reset display preferences</button>
    </div>
  );
}

// ------------------------------------------------------------- limits
type FieldDef = { key: string; label: string; unit?: string; kind?: "deg" | "radpair" | "num" | "int" | "list" | "bool" | "facing" | "sign" };

const SECTIONS: { name: keyof Config; title: string; help: string; fields: FieldDef[] }[] = [
  {
    name: "workspace", title: "Workspace bounds (mm, robot frame)",
    help: "Measure on the real table. z_min must stay above the table surface (z = 0 is shoulder height, so the table is negative).",
    fields: ["x_min", "x_max", "y_min", "y_max", "z_min", "z_max"].map((k) => ({ key: k, label: k.replace("_", " "), unit: "mm", kind: "num" as const })),
  },
  {
    name: "joint_limits", title: "Joint limits (degrees)",
    help: "Check each limit by jogging slowly near it. The firmware's own clamps are wider than what is safe on a crowded table.",
    fields: [
      ...["base", "shoulder", "elbow", "wrist", "roll"].map((k) => ({ key: k, label: k, kind: "deg" as const })),
      { key: "gripper", label: "gripper (min, max rad)", kind: "radpair" as const },
    ],
  },
  {
    name: "gripper", title: "Gripper (radians, firmware units)",
    help: "Team measurements: fully open ≈ 1.09, empty closed ≈ 3.13, provisional grip 2.9. Grip must not crush test objects.",
    fields: [{ key: "open_rad", label: "open", unit: "rad", kind: "num" }, { key: "grip_rad", label: "grip", unit: "rad", kind: "num" }, { key: "closed_rad", label: "closed", unit: "rad", kind: "num" },
      { key: "fine_step_deg", label: "fine step", unit: "°", kind: "num" }, { key: "normal_step_deg", label: "normal step", unit: "°", kind: "num" }],
  },
  {
    name: "operator_frame", title: "Operator viewpoint and directions",
    help: "Where the person using the controls sits. Then press each direction once at the smallest step and confirm it moves the way its label says.",
    fields: [{ key: "facing_deg", label: "operator position", kind: "facing" }, { key: "tilt_down_sign", label: "'tilt down' sends wrist", kind: "sign" }, { key: "roll_cw_sign", label: "'clockwise' sends roll", kind: "sign" }],
  },
  {
    name: "motion", title: "Servo speed (conservative software settings)",
    help: "Speed in servo steps/s (4096 per turn; 150 ≈ 13°/s). Acceleration in 100 steps/s². Zero is not allowed: for these servos it means unlimited.",
    fields: [{ key: "joint_speed", label: "joint speed", kind: "int" }, { key: "joint_acc", label: "joint acc", kind: "int" }, { key: "gripper_speed", label: "gripper speed", kind: "int" },
      { key: "gripper_acc", label: "gripper acc", kind: "int" }, { key: "reach_tolerance_deg", label: "reached within", unit: "°", kind: "num" },
      { key: "timeout_margin_s", label: "timeout margin", unit: "s", kind: "num" }, { key: "stop_sends_hold", label: "STOP also sends 'hold current position' (unverified)", kind: "bool" }],
  },
  {
    name: "cartesian", title: "Arrow step sizes (mm)", help: "Choices offered in Fine and Normal modes.",
    fields: [{ key: "fine_steps_mm", label: "fine", kind: "list" }, { key: "normal_steps_mm", label: "normal", kind: "list" }, { key: "max_step_mm", label: "max", kind: "num" }],
  },
  {
    name: "joint_jog", title: "Joint step sizes (°)", help: "Also used by the wrist controls.",
    fields: [{ key: "fine_steps_deg", label: "fine", kind: "list" }, { key: "normal_steps_deg", label: "normal", kind: "list" }, { key: "max_step_deg", label: "max", kind: "num" }],
  },
  {
    name: "telemetry", title: "Feedback",
    help: "Only mark HTTP feedback verified after comparing Wi‑Fi readings with USB serial readings at several poses.",
    fields: [{ key: "poll_hz", label: "poll rate", unit: "Hz", kind: "num" }, { key: "stale_after_s", label: "stale after", unit: "s", kind: "num" }, { key: "http_feedback_verified", label: "HTTP feedback verified against serial", kind: "bool" }],
  },
];

function toForm(section: Record<string, unknown>, fields: FieldDef[]) {
  const out: Record<string, string | boolean> = {};
  for (const f of fields) {
    const v = section[f.key];
    if (f.kind === "deg") out[f.key] = (v as [number, number]).map((x) => (x * DEG).toFixed(2)).join(", ");
    else if (f.kind === "radpair") out[f.key] = (v as [number, number]).map((x) => String(x)).join(", ");
    else if (f.kind === "list") out[f.key] = (v as number[]).join(", ");
    else if (f.kind === "bool") out[f.key] = !!v;
    else out[f.key] = String(v);
  }
  out.verified = !!section.verified;
  return out;
}

function fromForm(form: Record<string, string | boolean>, fields: FieldDef[], hasVerified: boolean) {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = form[f.key];
    if (f.kind === "deg") out[f.key] = String(v).split(",").map((s) => Number(s.trim()) / DEG);
    else if (f.kind === "radpair") out[f.key] = String(v).split(",").map((s) => Number(s.trim()));
    else if (f.kind === "list") out[f.key] = String(v).split(",").map((s) => Number(s.trim()));
    else if (f.kind === "bool") out[f.key] = !!v;
    else if (f.kind === "int" || f.kind === "facing" || f.kind === "sign") out[f.key] = parseInt(String(v), 10);
    else out[f.key] = Number(v);
  }
  if (hasVerified) out.verified = !!form.verified;
  return out;
}

function SectionForm({ def, config }: { def: (typeof SECTIONS)[number]; config: Config }) {
  const { run, refreshConfig, state } = useStation();
  const section = config[def.name] as unknown as Record<string, unknown>;
  const hasVerified = "verified" in section;
  const [form, setForm] = useState(() => toForm(section, def.fields));
  useEffect(() => setForm(toForm(section, def.fields)), [config]);
  const locked = !!state?.robot.control_enabled && !!state.robot.physical;
  return (
    <form className="limit-form" onSubmit={(e) => {
      e.preventDefault();
      run(`${def.title}: saved`, () => api.put(`/api/config/${def.name}`, fromForm(form, def.fields, hasVerified))).then(refreshConfig);
    }}>
      <fieldset disabled={locked}>
        <legend>
          {def.title} {hasVerified && <span className={`tag ${section.verified ? "tag-ok" : "tag-warn"}`}>{section.verified ? "verified" : "not verified"}</span>}
        </legend>
        <p className="fine-print">{def.help}{"source" in section ? ` Source: ${section.source}.` : ""}</p>
        <div className="limit-fields">
          {def.fields.map((f) => (
            <label key={f.key} className={`field ${f.kind === "bool" ? "check" : ""}`}>
              {f.kind === "bool" ? (
                <><input type="checkbox" checked={!!form[f.key]} onChange={(e) => setForm({ ...form, [f.key]: e.target.checked })} /> {f.label}</>
              ) : f.kind === "facing" ? (
                <><span>{f.label}</span>
                  <select value={String(form[f.key])} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}>
                    <option value="0">Behind the arm, facing the same way (0°)</option>
                    <option value="180">Across the table, facing the arm (180°)</option>
                    <option value="90">On the arm's right side, facing its left (90°)</option>
                    <option value="-90">On the arm's left side, facing its right (−90°)</option>
                  </select></>
              ) : f.kind === "sign" ? (
                <><span>{f.label}</span>
                  <select value={String(form[f.key])} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}>
                    <option value="1">positive radians</option>
                    <option value="-1">negative radians</option>
                  </select></>
              ) : (
                <><span>{f.label}{f.unit ? ` (${f.unit})` : f.kind === "deg" ? " (min, max °)" : ""}</span>
                  <input value={String(form[f.key])} inputMode="decimal" onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} /></>
              )}
            </label>
          ))}
        </div>
        <div className="row-btns">
          {hasVerified && (
            <label className="check">
              <input type="checkbox" checked={!!form.verified} onChange={(e) => setForm({ ...form, verified: e.target.checked })} />
              I checked these values on the physical arm
            </label>
          )}
          <span className="spacer" />
          <button className="btn btn-primary" type="submit">Save</button>
        </div>
      </fieldset>
    </form>
  );
}

function LimitSettings({ openInit }: { openInit: () => void }) {
  const { config, state } = useStation();
  if (!config) return <p>Loading…</p>;
  const locked = !!state?.robot.control_enabled && !!state.robot.physical;
  return (
    <div className="limits" data-shortcuts="off">
      {locked && <p className="blocked-note">Disable physical control to edit robot settings.</p>}
      <p className="fine-print">Changing a value clears its "verified" mark until you confirm it again. No values here were measured on your table except the gripper numbers your team recorded.</p>
      {SECTIONS.map((s) => <SectionForm key={s.name} def={s} config={config} />)}
      <div className="callout">
        <strong>Firmware initial position</strong>
        <p>Runs the firmware INIT routine. Available only after commissioning is complete.</p>
        <button type="button" className="btn" onClick={openInit}>Move to initial position…</button>
      </div>
    </div>
  );
}

function CommissioningSettings() {
  const { state, run } = useStation();
  const com = state?.commissioning;
  const [initials, setInitials] = useState("");
  const [fw, setFw] = useState(com?.firmware_version ?? "");
  if (!com) return null;
  return (
    <div className="commissioning" data-shortcuts="off">
      <p>Work through this list together, with the arm powered and supervised. The <strong>safety</strong> items unlock commissioning mode (smallest steps only); all items unlock normal operation.</p>
      <div className="form-row">
        <label className="field field-narrow"><span>Your initials</span><input value={initials} onChange={(e) => setInitials(e.target.value)} maxLength={8} /></label>
        <label className="field"><span>Firmware version (from the arm's screen at power‑on)</span><input value={fw} onChange={(e) => setFw(e.target.value)} maxLength={80} /></label>
        <button className="btn" type="button" onClick={() => run("Firmware version saved", () => api.post("/api/commissioning/firmware", { text: fw }))}>Save version</button>
      </div>
      <ol className="checklist">
        {com.items.map((i) => (
          <li key={i.id} className={i.checked ? "done" : ""}>
            <label className="check check-lg">
              <input type="checkbox" checked={i.checked} onChange={(e) => run(e.target.checked ? "Item ticked" : "Item cleared", () => api.post("/api/commissioning/item", { id: i.id, checked: e.target.checked, initials }), { quiet: true })} />
              <span>
                <span className={`tag ${i.category === "safety" ? "tag-bad" : ""}`}>{i.category}</span> {i.text}
                {i.checked && <small className="muted"> — {i.by}, {fmtTime(i.at)}</small>}
              </span>
            </label>
          </li>
        ))}
      </ol>
      <div className="row-btns">
        <span className={`tag ${com.complete ? "tag-ok" : "tag-warn"}`}>{com.complete ? "Commissioning complete" : com.safety_complete ? "Safety items done — commissioning mode" : "Not started"}</span>
        <span className="spacer" />
        <button className="btn" type="button" onClick={() => run("Checklist reset", () => api.post("/api/commissioning/reset", {}))}>Reset checklist</button>
      </div>
    </div>
  );
}

function ResearchSettings() {
  const { config, run, refreshConfig } = useStation();
  const [text, setText] = useState((config?.research.conditions ?? []).join("\n"));
  return (
    <form data-shortcuts="off" onSubmit={(e) => { e.preventDefault(); run("Conditions saved", () => api.put("/api/config/research", { conditions: text.split("\n").map((s) => s.trim()).filter(Boolean) })).then(refreshConfig); }}>
      <label className="field">
        <span>Experimental conditions (one per line)</span>
        <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <button className="btn btn-primary" type="submit">Save</button>
      <p className="fine-print">Session files are stored in controller/data/sessions. Each session has events.jsonl (append‑only) and session.json; export CSV from the Research session tab.</p>
    </form>
  );
}
