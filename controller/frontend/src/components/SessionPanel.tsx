// research session tab. start a session with an anonymous id, run tasks, log notes, export csv

import { useEffect, useState } from "react";
import { Download, Flag, NotebookPen, Play, Square, TriangleAlert } from "lucide-react";
import { useStation } from "../hooks/useStation";
import { api } from "../services/api";
import { fmtDuration, fmtTime } from "../services/format";

interface PastSession {
  session_id: string;
  participant_id: string;
  condition: string;
  started_at: string;
  ended_at: string | null;
  tasks: number;
}

export function SessionPanel() {
  const { state, config, run } = useStation();
  const s = state?.session;
  const [pid, setPid] = useState("");
  const [condition, setCondition] = useState("");
  const [researcher, setResearcher] = useState("");
  const [taskLabel, setTaskLabel] = useState("");
  const [taskNotes, setTaskNotes] = useState("");
  const [note, setNote] = useState("");
  const [past, setPast] = useState<PastSession[]>([]);

  const conditions = config?.research.conditions ?? [];
  useEffect(() => {
    if (!condition && conditions.length) setCondition(conditions[0]);
  }, [conditions, condition]);

  const loadPast = () => api.get<{ sessions: PastSession[] }>("/api/sessions").then((r) => setPast(r.sessions)).catch(() => {});
  useEffect(() => {
    loadPast();
  }, [s?.session?.session_id]);

  if (!s?.session) {
    return (
      <div className="session" data-shortcuts="off">
        <form className="form-row" onSubmit={(e) => { e.preventDefault(); run("Session started", () => api.post("/api/session/start", { participant_id: pid, condition, researcher })); }}>
          <label className="field">
            <span>Participant ID <small>(anonymous code, e.g. P07)</small></span>
            <input value={pid} onChange={(e) => setPid(e.target.value)} pattern="[A-Za-z0-9_\-]{1,24}" required autoComplete="off" />
          </label>
          <label className="field">
            <span>Condition</span>
            <select value={condition} onChange={(e) => setCondition(e.target.value)}>
              {conditions.map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
          <label className="field field-narrow">
            <span>Researcher initials</span>
            <input value={researcher} onChange={(e) => setResearcher(e.target.value)} maxLength={16} autoComplete="off" />
          </label>
          <button className="btn btn-primary" type="submit"><Play size={16} aria-hidden /> Start session</button>
        </form>
        <p className="fine-print">Do not enter names or other identifying details. No video or audio is recorded; screenshots are saved only when you press the screenshot button.</p>
        <PastSessions past={past} />
      </div>
    );
  }

  const t = s.task;
  return (
    <div className="session" data-shortcuts="off">
      <div className="session-head">
        <div>
          <strong>{s.session.participant_id}</strong> · {s.session.condition}
          <span className="muted"> · {s.session.session_id} · started {fmtTime(s.session.started_at)}</span>
        </div>
        <button type="button" className="btn" onClick={() => run("Session ended", () => api.post("/api/session/end", {}))}>
          <Square size={16} aria-hidden /> End session
        </button>
      </div>

      <div className="session-grid">
        <div className="session-task">
          {!t ? (
            <form className="form-row" onSubmit={(e) => { e.preventDefault(); run(`Task started: ${taskLabel}`, () => api.post("/api/session/task/start", { label: taskLabel })).then((ok) => ok && setTaskLabel("")); }}>
              <label className="field">
                <span>Next task</span>
                <input value={taskLabel} onChange={(e) => setTaskLabel(e.target.value)} placeholder="e.g. Bring water bottle to tray" maxLength={80} required />
              </label>
              <button className="btn btn-primary" type="submit"><Flag size={16} aria-hidden /> Start task</button>
            </form>
          ) : (
            <div className="task-live">
              <p className="task-title"><strong>{t.task_id}</strong> {t.task_label}</p>
              <p className="task-stats" aria-live="off">
                <span><strong>{fmtDuration(t.elapsed_s)}</strong> elapsed</span>
                <span><strong>{t.interactions}</strong> interactions</span>
                <span><strong>{t.stop_events}</strong> stops</span>
                <span><strong>{t.errors}</strong> errors</span>
              </p>
              <label className="field">
                <span>Outcome notes (optional)</span>
                <input value={taskNotes} onChange={(e) => setTaskNotes(e.target.value)} maxLength={500} />
              </label>
              <div className="outcome-btns" role="group" aria-label="Record task outcome">
                {(["success", "partial", "failure", "abandoned"] as const).map((o) => (
                  <button key={o} type="button" className={`btn outcome-${o}`}
                    onClick={() => run(`Task ${o} recorded`, () => api.post("/api/session/task/end", { outcome: o, notes: taskNotes })).then((ok) => ok && setTaskNotes(""))}>
                    {o[0].toUpperCase() + o.slice(1)}
                  </button>
                ))}
              </div>
              <p className="fine-print">Record what physically happened. A command reported as "reached" does not mean the task succeeded.</p>
            </div>
          )}
        </div>
        <div className="session-notes">
          <label className="field">
            <span>Observation</span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={2000} />
          </label>
          <div className="row-btns">
            <button type="button" className="btn" disabled={!note.trim()} onClick={() => run("Note logged", () => api.post("/api/session/note", { text: note, kind: "note" })).then((ok) => ok && setNote(""))}>
              <NotebookPen size={16} aria-hidden /> Log note
            </button>
            <button type="button" className="btn" disabled={!note.trim()} onClick={() => run("Difficulty logged", () => api.post("/api/session/note", { text: note, kind: "difficulty" })).then((ok) => ok && setNote(""))}>
              <TriangleAlert size={16} aria-hidden /> Log difficulty
            </button>
          </div>
        </div>
        <div className="session-events">
          <h3 className="mini-head">Recent log entries</h3>
          <ol className="event-list">
            {s.recent_events.slice(0, 8).map((e, i) => (
              <li key={i}><span className="muted">{fmtTime(String(e.timestamp))}</span> {String(e.event_type).replace(/_/g, " ")} {e.requested_movement ? `· ${e.requested_movement}` : ""} {e.outcome ? `· ${e.outcome}` : ""}</li>
            ))}
          </ol>
        </div>
      </div>
      {s.tasks.length > 0 && (
        <p className="muted small">Completed tasks: {s.tasks.map((x) => `${x.task_id} ${x.outcome} (${fmtDuration(x.duration_s)})`).join(" · ")}</p>
      )}
    </div>
  );
}

function PastSessions({ past }: { past: PastSession[] }) {
  if (!past.length) return null;
  return (
    <div className="past">
      <h3 className="mini-head">Export session data (CSV)</h3>
      <ul>
        {past.slice(0, 8).map((p) => (
          <li key={p.session_id}>
            <span><strong>{p.participant_id}</strong> · {p.condition} · {fmtTime(p.started_at)} · {p.tasks} tasks{p.ended_at ? "" : " · not ended"}</span>
            <a className="btn btn-small" href={`/api/sessions/${p.session_id}/events.csv`} download><Download size={14} aria-hidden /> Events</a>
            <a className="btn btn-small" href={`/api/sessions/${p.session_id}/tasks.csv`} download><Download size={14} aria-hidden /> Tasks</a>
          </li>
        ))}
      </ul>
    </div>
  );
}
