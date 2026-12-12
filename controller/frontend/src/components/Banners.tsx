// the little toast in the corner after you press something, and the list of
// "global" reasons (shown once on the sheet/tools, not under every button)

import { useEffect, useState } from "react";
import type { Notice } from "../hooks/useStation";

// Reasons that apply to every control at once. They are shown once, in the
// gate strip below the header, instead of under every panel.
export const GLOBAL_REASONS = new Set([
  "Not connected",
  "Control is not enabled",
  "Stopped - acknowledge to resume",
  "Fault - acknowledge to continue",
  "This console does not hold control",
  "No fresh position feedback",
]);

/** Transient visual confirmation. Screen readers get the same text via the announcer. */
export function Toast({ notice }: { notice: Notice | null }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!notice) return;
    setVisible(true);
    const id = window.setTimeout(() => setVisible(false), notice.tone === "error" ? 6000 : 3000);
    return () => window.clearTimeout(id);
  }, [notice?.at]);
  if (!notice || !visible) return null;
  return (
    <div className={`toast toast-${notice.tone}`} aria-hidden>
      <span className="dot" />
      {notice.text}
    </div>
  );
}
