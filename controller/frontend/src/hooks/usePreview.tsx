// "see the move before you make it".
// when a movement control is hovered or focused we ask the backend where that
// step would land (POST /api/preview/...). the backend runs the exact same checks
// as a real move but never sends anything. the sheet then draws a ghost arm there,
// or an amber one with the reason if the step would be refused.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "../services/api";
import type { PoseGeometry, Joints } from "../services/types";
import { useStation } from "./useStation";

export interface PreviewRequest {
  kind: "cartesian" | "joint" | "orientation" | "gripper" | "preset";
  body: Record<string, unknown>;
  // short text for the dimension label, e.g. "10 mm" or "5°"
  measure: string;
}

export interface PreviewResult {
  ok: boolean;
  reason: string | null;
  state_only: boolean;      // the move itself is fine, control just isn't on
  label: string;
  joints: Joints | null;
  pose: PoseGeometry | null;
  distance_mm: number | null;
  measure: string;
}

interface Ctx {
  preview: PreviewResult | null;
  show: (req: PreviewRequest) => void;
  clear: () => void;
}

const PreviewContext = createContext<Ctx>({ preview: null, show: () => {}, clear: () => {} });

export function PreviewProvider({ children }: { children: ReactNode }) {
  const { state } = useStation();
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const active = useRef<PreviewRequest | null>(null);  // control currently hovered/focused
  const timer = useRef<number | undefined>(undefined);
  // bumped on every request + every clear. an answer only counts if its number is
  // still the latest, otherwise a slow response could draw a ghost for a button
  // you left ages ago
  const seq = useRef(0);

  const fetchPreview = useCallback(async (req: PreviewRequest) => {
    const n = ++seq.current;
    try {
      const r = await api.post<Omit<PreviewResult, "measure">>(`/api/preview/${req.kind}`, req.body);
      // ignore answers for a control the pointer already left
      if (n === seq.current && active.current === req) setPreview({ ...r, measure: req.measure });
    } catch {
      if (n === seq.current) setPreview(null);
    }
  }, []);

  const show = useCallback((req: PreviewRequest) => {
    active.current = req;
    window.clearTimeout(timer.current);
    // small delay so sweeping the mouse across the pad doesn't fire 6 requests
    timer.current = window.setTimeout(() => fetchPreview(req), 70);
  }, [fetchPreview]);

  const clear = useCallback(() => {
    active.current = null;
    seq.current++;
    window.clearTimeout(timer.current);
    setPreview(null);
  }, []);

  // after a move finishes the arm is somewhere new, so refresh the preview for
  // whatever control is still hovered (otherwise the ghost points at the old spot)
  const busy = !!state?.robot.busy;
  const lastBusy = useRef(busy);
  useEffect(() => {
    if (lastBusy.current && !busy && active.current) fetchPreview(active.current);
    lastBusy.current = busy;
  }, [busy, fetchPreview]);

  const value = useMemo(() => ({ preview, show, clear }), [preview, show, clear]);
  return <PreviewContext.Provider value={value}>{children}</PreviewContext.Provider>;
}

export function usePreview() {
  return useContext(PreviewContext);
}
