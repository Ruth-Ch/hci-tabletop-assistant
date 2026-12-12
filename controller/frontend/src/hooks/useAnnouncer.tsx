import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { usePreferences } from "./usePreferences";

// screen reader announcements. two hidden live regions (polite + assertive),
// and if "spoken announcements" is on in settings we also read it out loud

type Priority = "polite" | "assertive";
interface Ctx {
  announce: (text: string, priority?: Priority) => void;
}
const AnnouncerContext = createContext<Ctx>({ announce: () => {} });

export function AnnouncerProvider({ children }: { children: ReactNode }) {
  const { prefs } = usePreferences();
  const [polite, setPolite] = useState("");
  const [assertive, setAssertive] = useState("");
  const audioRef = useRef(prefs.audio);
  audioRef.current = prefs.audio;

  const announce = useCallback((text: string, priority: Priority = "polite") => {
    const setter = priority === "assertive" ? setAssertive : setPolite;
    // Clear first so repeating the same message is announced again.
    setter("");
    window.setTimeout(() => setter(text), 30);
    if (audioRef.current && "speechSynthesis" in window) {
      try {
        if (priority === "assertive") window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.rate = 1.05;
        window.speechSynthesis.speak(u);
      } catch {
        /* speech is optional */
      }
    }
  }, []);

  const value = useMemo(() => ({ announce }), [announce]);
  return (
    <AnnouncerContext.Provider value={value}>
      {children}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true" data-testid="live-polite">
        {polite}
      </div>
      <div className="sr-only" role="alert" aria-live="assertive" aria-atomic="true" data-testid="live-assertive">
        {assertive}
      </div>
    </AnnouncerContext.Provider>
  );
}

export function useAnnouncer() {
  return useContext(AnnouncerContext);
}
