// talks to the backend: polls /api/state, keeps the control token, and has all the
// move / stop actions the buttons call. most components just useStation()

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, ApiError, clientId, getToken, onTokenChange } from "../services/api";
import type { AppState, Config, ControlMethod, Direction, JointKey } from "../services/types";
import { useAnnouncer } from "./useAnnouncer";

export type Tone = "info" | "success" | "warn" | "error";
export interface Notice {
  text: string;
  tone: Tone;
  at: number;
}

interface StationCtx {
  state: AppState | null;
  config: Config | null;
  backendOk: boolean;
  hasControl: boolean;
  notice: Notice | null;
  setNotice: (text: string, tone?: Tone) => void;
  refreshConfig: () => Promise<void>;
  refresh: () => Promise<void>;
  claim: (takeover?: boolean) => Promise<void>;
  /** Run an API call, announce the outcome; resolves false on failure. */
  run: (label: string, fn: () => Promise<unknown>, opts?: { quiet?: boolean }) => Promise<boolean>;
  moveCartesian: (d: Direction, step: number, method: ControlMethod) => Promise<boolean>;
  moveJoint: (j: JointKey, sign: 1 | -1, step: number, method: ControlMethod) => Promise<boolean>;
  moveOrientation: (action: string, step: number, method: ControlMethod) => Promise<boolean>;
  moveGripper: (action: string, step: number | null, method: ControlMethod) => Promise<boolean>;
  stop: (method?: ControlMethod) => void;
  /** One click: take control of the console, connect the simulator and enable it. Never touches hardware. */
  startSimulation: () => Promise<boolean>;
  waitForIdle: (timeoutMs?: number) => Promise<boolean>;
}

const StationContext = createContext<StationCtx | null>(null);
const POLL_MS = 250;

export function StationProvider({ children, pollMs = POLL_MS }: { children: ReactNode; pollMs?: number }) {
  const { announce } = useAnnouncer();
  const [state, setState] = useState<AppState | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [backendOk, setBackendOk] = useState(true);
  const [token, setTokenState] = useState<string | null>(getToken());
  const [notice, setNoticeState] = useState<Notice | null>(null);
  const stateRef = useRef<AppState | null>(null);
  const listeners = useRef(new Set<() => void>());
  const claimTried = useRef(false);
  const prevLatch = useRef<string | null>(null);

  useEffect(() => onTokenChange(setTokenState) as unknown as () => void, []);

  const setNotice = useCallback(
    (text: string, tone: Tone = "info") => {
      setNoticeState({ text, tone, at: Date.now() });
      announce(text, tone === "error" ? "assertive" : "polite");
    },
    [announce],
  );

  const refresh = useCallback(async () => {
    try {
      const s = await api.get<AppState>("/api/state");
      stateRef.current = s;
      setState(s);
      setBackendOk(true);
      listeners.current.forEach((fn) => fn());
    } catch {
      setBackendOk(false);
      listeners.current.forEach((fn) => fn());
    }
  }, []);

  const refreshConfig = useCallback(async () => {
    try {
      setConfig(await api.get<Config>("/api/config"));
    } catch {
      /* shown via backendOk */
    }
  }, []);

  // Poll loop
  useEffect(() => {
    let alive = true;
    let timer: number;
    const loop = async () => {
      await refresh();
      // poll faster while the arm is moving so the drawing looks smooth
      const moving = !!stateRef.current?.robot.busy;
      if (alive) timer = window.setTimeout(loop, !stateRef.current ? 1000 : moving ? Math.min(pollMs, 80) : pollMs);
    };
    loop();
    refreshConfig();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [refresh, refreshConfig, pollMs]);

  const claim = useCallback(
    async (takeover = false) => {
      try {
        await api.claim(takeover);
        if (takeover) setNotice("This console now holds control. Physical control must be re-enabled.", "warn");
      } catch (e) {
        if (takeover) setNotice((e as Error).message, "error");
      }
    },
    [setNotice],
  );

  // grab control automatically, but only if no other tab has it
  useEffect(() => {
    if (!state || token) return;
    const owner = state.robot.owner;
    if (!owner || owner.client_id === clientId) {
      if (!claimTried.current || !owner) {
        claimTried.current = true;
        claim(false);
      }
    }
  }, [state, token, claim]);

  // Announce latch changes assertively.
  useEffect(() => {
    const latch = state?.robot.latch;
    const key = latch ? `${latch.kind}:${latch.at}` : null;
    if (key && key !== prevLatch.current) {
      announce(latch!.kind === "stop" ? "Stopped. Movement is blocked until acknowledged." : `Fault: ${latch!.reason}`, "assertive");
    }
    prevLatch.current = key;
  }, [state?.robot.latch, announce]);

  const run = useCallback<StationCtx["run"]>(
    async (label, fn, opts) => {
      try {
        await fn();
        if (!opts?.quiet) setNotice(label, "success");
        await refresh();
        return true;
      } catch (e) {
        const err = e as ApiError;
        setNotice(err.message || "Request failed", err.code === "busy" ? "warn" : "error");
        await refresh();
        return false;
      }
    },
    [refresh, setNotice],
  );

  const moveCartesian = useCallback<StationCtx["moveCartesian"]>(
    (d, step, method) => run(`Sent: move ${d} ${step} mm`, () => api.post("/api/move/cartesian", { direction: d, step_mm: step, method })),
    [run],
  );
  const moveJoint = useCallback<StationCtx["moveJoint"]>(
    (j, sign, step, method) => run(`Sent: ${j} ${sign > 0 ? "+" : "−"}${step}°`, () => api.post("/api/move/joint", { joint: j, sign, step_deg: step, method })),
    [run],
  );
  const moveOrientation = useCallback<StationCtx["moveOrientation"]>(
    (action, step, method) => run(`Sent: ${action.replace("_", " ")} ${step}°`, () => api.post("/api/move/orientation", { action, step_deg: step, method })),
    [run],
  );
  const moveGripper = useCallback<StationCtx["moveGripper"]>(
    (action, step, method) => run(`Sent: gripper ${action.replace("_", " ")}`, () => api.post("/api/move/gripper", { action, step_deg: step, method })),
    [run],
  );

  const stop = useCallback(
    (method: ControlMethod = "button") => {
      setNotice("STOP sent", "error");
      api.stop(method).catch(() => setNotice("STOP could not reach the control server — use the power switch", "error")).finally(refresh);
    },
    [refresh, setNotice],
  );

  const startSimulation = useCallback(async () => {
    const s = stateRef.current;
    if (s?.robot.connection.status === "connected" && s.robot.mode === "hardware") {
      setNotice("Disconnect from the real arm before starting the simulation", "warn");
      return false;
    }
    try {
      await api.claim(true);
      if (s?.robot.connection.status !== "connected") await api.post("/api/connect", { kind: "simulation" });
      // The server needs one feedback reading before control can be enabled.
      for (let i = 0; i < 20; i++) {
        try {
          await api.post("/api/control/enable", {});
          break;
        } catch (e) {
          if ((e as ApiError).code !== "no_feedback" || i === 19) throw e;
          await new Promise((r) => setTimeout(r, 100));
        }
      }
      setNotice("Simulation ready — use the arrows or keyboard to move the virtual arm", "success");
      await refresh();
      return true;
    } catch (e) {
      setNotice((e as Error).message, "error");
      await refresh();
      return false;
    }
  }, [refresh, setNotice]);

  const waitForIdle = useCallback((timeoutMs = 15000) => {
    return new Promise<boolean>((resolve) => {
      const started = Date.now();
      const check = () => {
        const s = stateRef.current;
        if (!s || s.robot.latch || !backendOkRef.current) return finish(false);
        if (!s.robot.busy) return finish(true);
        if (Date.now() - started > timeoutMs) return finish(false);
      };
      const finish = (v: boolean) => {
        listeners.current.delete(check);
        resolve(v);
      };
      listeners.current.add(check);
      check();
    });
  }, []);
  const backendOkRef = useRef(backendOk);
  backendOkRef.current = backendOk;

  const hasControl = !!token && state?.robot.owner?.client_id === clientId;

  const value = useMemo<StationCtx>(
    () => ({ state, config, backendOk, hasControl, notice, setNotice, refreshConfig, refresh, claim, run, moveCartesian, moveJoint, moveOrientation, moveGripper, stop, startSimulation, waitForIdle }),
    [state, config, backendOk, hasControl, notice, setNotice, refreshConfig, refresh, claim, run, moveCartesian, moveJoint, moveOrientation, moveGripper, stop, startSimulation, waitForIdle],
  );
  return <StationContext.Provider value={value}>{children}</StationContext.Provider>;
}

export function useStation() {
  const ctx = useContext(StationContext);
  if (!ctx) throw new Error("useStation outside provider");
  return ctx;
}
