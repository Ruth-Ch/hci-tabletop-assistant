// saved positions tab - save where the arm is now, rename/delete, import/export, go to one

import { useEffect, useRef, useState } from "react";
import { Bookmark, Download, Navigation, Pencil, Trash2, Upload } from "lucide-react";
import { useStation } from "../hooks/useStation";
import { api } from "../services/api";
import { fmtNum, fmtTime } from "../services/format";
import type { Preset } from "../services/types";
import { Dialog } from "./ui";

export function PresetsPanel() {
  const { state, run, setNotice, hasControl } = useStation();
  const [presets, setPresets] = useState<Preset[]>([]);
  const [name, setName] = useState("");
  const [goTo, setGoTo] = useState<Preset | null>(null);
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Preset | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const load = () => api.get<{ presets: Preset[] }>("/api/presets").then((r) => setPresets(r.presets)).catch(() => {});
  useEffect(() => {
    load();
  }, []);

  const r = state?.robot;
  const cap = r?.capabilities.presets;
  const canCapture = !!r?.telemetry?.fresh && !!r.mode;

  return (
    <div className="presets" data-shortcuts="off">
      <form className="form-row" onSubmit={(e) => { e.preventDefault(); run(`Saved position "${name}"`, () => api.post("/api/presets", { name })).then((ok) => { if (ok) { setName(""); load(); } }); }}>
        <label className="field">
          <span>Save the current {r?.mode === "simulation" ? "simulated" : "measured"} position as</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Observation pose" maxLength={60} required />
        </label>
        <button className="btn btn-primary" type="submit" disabled={!canCapture}><Bookmark size={16} aria-hidden /> Save position</button>
        <span className="spacer" />
        <a className="btn" href="/api/presets/export" download><Download size={16} aria-hidden /> Export</a>
        <button type="button" className="btn" onClick={() => fileRef.current?.click()}><Upload size={16} aria-hidden /> Import</button>
        <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          try {
            const r = await api.post<{ added: number }>("/api/presets/import", JSON.parse(await f.text()));
            setNotice(`Imported ${r.added} saved position(s). Check each one before using it.`, "success");
            load();
          } catch (err) {
            setNotice((err as Error).message || "Import failed", "error");
          }
        }} />
      </form>
      {!presets.length ? (
        <p className="empty">No saved positions. Move the arm to a position you have checked, then save it. No positions are provided in advance.</p>
      ) : (
        <ul className="preset-list">
          {presets.map((p) => (
            <li key={p.id} className="preset">
              <div className="preset-main">
                {editing?.id === p.id ? (
                  <form onSubmit={(e) => { e.preventDefault(); run("Renamed", () => api.patch(`/api/presets/${p.id}`, { name: editing.name })).then((ok) => { if (ok) { setEditing(null); load(); } }); }}>
                    <label className="sr-only" htmlFor={`rn-${p.id}`}>New name</label>
                    <input id={`rn-${p.id}`} value={editing.name} onChange={(e) => setEditing({ id: p.id, name: e.target.value })} autoFocus maxLength={60} />
                    <button className="btn btn-small" type="submit">Save</button>
                    <button className="btn btn-small" type="button" onClick={() => setEditing(null)}>Cancel</button>
                  </form>
                ) : (
                  <strong>{p.name}</strong>
                )}
                <span className={`tag tag-${p.mode}`}>{p.mode}</span>
                {p.imported && <span className="tag">imported</span>}
                <span className="muted small">x {fmtNum(p.pose.x, 0)} · y {fmtNum(p.pose.y, 0)} · z {fmtNum(p.pose.z, 0)} mm · {fmtTime(p.captured_at)}</span>
              </div>
              <div className="preset-actions">
                <button type="button" className="btn btn-small btn-primary" onClick={() => setGoTo(p)}
                  aria-disabled={!cap?.allowed || !hasControl || p.mode !== r?.mode || undefined}
                  title={p.mode !== r?.mode ? `Captured in ${p.mode} mode` : cap?.reason ?? undefined}>
                  <Navigation size={14} aria-hidden /> Go…
                </button>
                <button type="button" className="icon-btn" aria-label={`Rename ${p.name}`} onClick={() => setEditing({ id: p.id, name: p.name })}><Pencil size={16} aria-hidden /></button>
                <button type="button" className="icon-btn" aria-label={`Delete ${p.name}`} onClick={() => setConfirmDelete(p)}><Trash2 size={16} aria-hidden /></button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="fine-print">Each move to a saved position is validated against limits and travel distance, but the path between positions is not checked for obstacles. Automatic sequence playback is disabled.</p>

      {goTo && <GoDialog preset={goTo} onClose={() => setGoTo(null)} />}
      {confirmDelete && (
        <Dialog title={`Delete "${confirmDelete.name}"?`} onClose={() => setConfirmDelete(null)}
          footer={<>
            <button className="btn" onClick={() => setConfirmDelete(null)}>Cancel</button>
            <button className="btn btn-danger" onClick={() => run("Deleted", () => api.del(`/api/presets/${confirmDelete.id}`)).then(() => { setConfirmDelete(null); load(); })}>Delete</button>
          </>}>
          <p>This removes the saved position from this computer. Export first if you may need it again.</p>
        </Dialog>
      )}
    </div>
  );
}

function GoDialog({ preset, onClose }: { preset: Preset; onClose: () => void }) {
  const { state, run } = useStation();
  const [clear, setClear] = useState(false);
  const t = state?.robot.telemetry;
  const dist = t ? Math.hypot(preset.pose.x - t.x, preset.pose.y - t.y, preset.pose.z - t.z) : null;
  const cap = state?.robot.capabilities.presets;
  return (
    <Dialog title={`Move to "${preset.name}"`} onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={!clear || !cap?.allowed}
          onClick={() => run(`Moving to "${preset.name}"`, () => api.post(`/api/presets/${preset.id}/go`, { confirm: true, method: "preset" })).then(onClose)}>
          Move now
        </button>
      </>}>
      <p>Target: x {fmtNum(preset.pose.x, 0)}, y {fmtNum(preset.pose.y, 0)}, z {fmtNum(preset.pose.z, 0)} mm{dist !== null ? ` — about ${fmtNum(dist, 0)} mm from here` : ""}.</p>
      <p className="warn-text">All joints move together at the configured servo speed. The path is <strong>not</strong> checked for obstacles, even if both positions are safe on their own.</p>
      {!cap?.allowed && <p className="blocked-note">Unavailable: {cap?.reason}</p>}
      <label className="check check-lg">
        <input type="checkbox" checked={clear} onChange={(e) => setClear(e.target.checked)} />
        I have checked that the path is clear and a hand is near the power switch.
      </label>
    </Dialog>
  );
}
