// slim bar under the header while a research session is running, so the task
// timer, outcome buttons and quick notes are always in reach during a study.
// starting a session and exporting live in Review.

import { useState } from "react";
import { useStation } from "../hooks/useStation";
import { api } from "../services/api";
import { fmtDuration } from "../services/format";
import type { DialogName } from "./TopBar";

export function SessionBar({ open }: { open: (d: DialogName) => void }) {
  const { state, run } = useStation();
  const s = state?.session;
  const [label, setLabel] = useState("");
  const [note, setNote] = useState("");
  if (!s?.session) return null;
  const t = s.task;

  // same text box for both. difficulties get their own list on the task in the
  // export, notes are just free text for the researcher
  const log = (kind: "note" | "difficulty") =>
    run(kind === "note" ? "Note logged" : "Difficulty logged", () => api.post("/api/session/note", { text: note, kind })).then((ok) => ok && setNote(""));

  return (
    <div className="session-bar" role="region" aria-label="Research session" data-shortcuts="off">
      <span className="sb-who">
        <b>{s.session.participant_id}</b> <span className="muted">{s.session.condition}</span>
      </span>

      {t ? (
        <span className="sb-task">
          <span className="mono">{t.task_id}</span> {t.task_label}
          <span className="sb-timer mono" aria-label={`${fmtDuration(t.elapsed_s)} elapsed`}>{fmtDuration(t.elapsed_s)}</span>
          <span className="sb-count">{t.interactions} presses</span>
          {/* pressing any of these ends the task, there's no separate "end" button */}
          <span className="sb-outcomes" role="group" aria-label="End task with outcome">
            {(["success", "partial", "failure", "abandoned"] as const).map((o) => (
              <button key={o} type="button" className={`btn btn-sm outcome-${o}`}
                onClick={() => run(`Task ${o}`, () => api.post("/api/session/task/end", { outcome: o, notes: "" }))}>
                {o[0].toUpperCase() + o.slice(1)}
              </button>
            ))}
          </span>
        </span>
      ) : (
        <form className="sb-task" onSubmit={(e) => {
          e.preventDefault();
          run(`Task started`, () => api.post("/api/session/task/start", { label })).then((ok) => ok && setLabel(""));
        }}>
          <label className="sr-only" htmlFor="sb-task">Next task</label>
          <input id="sb-task" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Next task, e.g. bring the cup" maxLength={80} required />
          <button type="submit" className="btn btn-sm btn-primary">Start task</button>
        </form>
      )}

      <span className="sb-note">
        <label className="sr-only" htmlFor="sb-note">Observation</label>
        <input id="sb-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Observation" maxLength={2000} />
        <button type="button" className="btn btn-sm" disabled={!note.trim()} onClick={() => log("note")}>Note</button>
        <button type="button" className="btn btn-sm" disabled={!note.trim()} onClick={() => log("difficulty")}>Difficulty</button>
      </span>
      <button type="button" className="link-btn" onClick={() => open("review")}>Session…</button>
    </div>
  );
}
