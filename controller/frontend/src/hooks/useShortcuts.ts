import { useEffect, useRef } from "react";

// Single-key shortcuts (no chords, so nobody has to press two keys at once).
// Shortcuts never fire while the user is typing in a field, using a widget
// that needs the arrow keys, or working inside a dialog/settings panel.
// Holding a key down does NOT repeat movement: auto-repeat events are ignored.

export interface Shortcut {
  id: string;
  keys: string[];
  label: string;
  group: "Move" | "Gripper" | "Wrist" | "General";
  run: () => void;
}

const TEXT_INPUT_TYPES = new Set(["text", "search", "email", "number", "password", "tel", "url", "date", "time"]);
const ARROW_WIDGET_ROLES = ["tablist", "radiogroup", "listbox", "slider", "spinbutton", "menu", "menubar", "tree", "grid"];

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (target instanceof HTMLInputElement) return TEXT_INPUT_TYPES.has(target.type) || target.type === "range";
  return false;
}

export function shortcutsBlocked(target: EventTarget | null, key: string): boolean {
  if (isEditableTarget(target)) return true;
  if (!(target instanceof HTMLElement)) return false;
  if (target.closest("[data-shortcuts='off'], [role='dialog']")) return true;
  if (key.startsWith("Arrow") && target.closest(ARROW_WIDGET_ROLES.map((r) => `[role='${r}']`).join(","))) return true;
  return false;
}

export function normaliseKey(key: string): string {
  return key.length === 1 ? key.toLowerCase() : key;
}

export function useShortcuts(shortcuts: Shortcut[], onStop: () => void, enabled = true) {
  const ref = useRef({ shortcuts, onStop, enabled });
  ref.current = { shortcuts, onStop, enabled };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const { shortcuts, onStop, enabled } = ref.current;
      if (e.key === "Escape") {
        // Inside a dialog, Escape closes the dialog (handled there).
        if (document.querySelector("[role='dialog'][aria-modal='true']")) return;
        if (e.repeat) return;
        e.preventDefault();
        onStop();
        return;
      }
      if (!enabled || e.repeat) return;
      if (shortcutsBlocked(e.target, e.key)) return;
      const key = normaliseKey(e.key);
      const match = shortcuts.find((s) => s.keys.some((k) => normaliseKey(k) === key));
      if (!match) return;
      e.preventDefault();
      match.run();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
}
