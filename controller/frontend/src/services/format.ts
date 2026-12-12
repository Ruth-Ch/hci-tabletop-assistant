// small formatting helpers for numbers, angles and times

export const DEG = 180 / Math.PI;

export function fmtNum(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  const s = v.toFixed(digits);
  return s === `-${(0).toFixed(digits)}` ? (0).toFixed(digits) : s;
}

export function fmtAngle(rad: number | null | undefined, unit: "deg" | "rad"): string {
  if (rad === null || rad === undefined || !Number.isFinite(rad)) return "—";
  return unit === "deg" ? `${fmtNum(rad * DEG, 1)}°` : `${fmtNum(rad, 3)} rad`;
}

export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function fmtDuration(s: number | null | undefined): string {
  if (s === null || s === undefined) return "—";
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, "0")}`;
}

export const OUTCOME_TEXT: Record<string, string> = {
  sending: "Sending",
  sent: "Sent — awaiting feedback",
  reached: "Reached (confirmed by feedback)",
  not_confirmed: "Not confirmed",
  stopped: "Stopped",
  fault: "Fault",
  failed: "Failed to send",
  disconnected: "Disconnected",
};
