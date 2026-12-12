// display preferences (text size, theme, motion, layout...) saved in localStorage per browser

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export interface Preferences {
  textScale: number; // 1, 1.15, 1.3, 1.5
  theme: "dark" | "light";
  highContrast: boolean;
  reducedMotion: "system" | "on" | "off";
  audio: boolean;
  layout: "full" | "simple";
  repeatWhileHeld: boolean;
  angleUnit: "deg" | "rad";
  stepMode: "fine" | "normal";
  cartStep: Record<"fine" | "normal", number>;
  jointStep: Record<"fine" | "normal", number>;
  centerView: "split" | "arm" | "camera";
  cameraSize: "s" | "m" | "l";
}

export const DEFAULT_PREFS: Preferences = {
  textScale: 1,
  theme: "light",
  highContrast: false,
  reducedMotion: "system",
  audio: false,
  layout: "full",
  repeatWhileHeld: false,
  angleUnit: "deg",
  stepMode: "normal",
  cartStep: { fine: 0, normal: 0 },
  jointStep: { fine: 0, normal: 0 },
  centerView: "split",
  cameraSize: "m",
};

// bumped to v2 when the default theme changed, so old saved prefs dont override it
const KEY = "roarm-station-prefs-v2";

function load(): Preferences {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_PREFS;
    return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_PREFS;
  }
}

interface Ctx {
  prefs: Preferences;
  set: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void;
  reset: () => void;
}

const PrefContext = createContext<Ctx | null>(null);

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<Preferences>(load);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(prefs));
    } catch {
      /* storage may be unavailable; preferences then last for this visit */
    }
    const root = document.documentElement;
    root.style.setProperty("--text-scale", String(prefs.textScale));
    root.dataset.theme = prefs.theme;
    root.dataset.contrast = prefs.highContrast ? "high" : "standard";
    root.dataset.motion = prefs.reducedMotion;
  }, [prefs]);

  const value = useMemo<Ctx>(
    () => ({
      prefs,
      set: (key, value) => setPrefs((p) => ({ ...p, [key]: value })),
      reset: () => setPrefs(DEFAULT_PREFS),
    }),
    [prefs],
  );
  return <PrefContext.Provider value={value}>{children}</PrefContext.Provider>;
}

export function usePreferences() {
  const ctx = useContext(PrefContext);
  if (!ctx) throw new Error("usePreferences outside provider");
  return ctx;
}
