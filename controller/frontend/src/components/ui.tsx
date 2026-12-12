// shared bits: Dialog, MoveButton (the key-cap buttons), Segmented control, Panel

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import type { ControlMethod } from "../services/types";
import { GLOBAL_REASONS } from "./Banners";
import { usePreview, type PreviewRequest } from "../hooks/usePreview";

// ------------------------------------------------------------------ Dialog
export function Dialog({ title, onClose, children, footer, wide, describedBy, variant }: {
  variant?: "drawer";
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  describedBy?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const node = ref.current!;
    const focusables = () =>
      Array.from(node.querySelectorAll<HTMLElement>("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])")).filter(
        (el) => !el.hasAttribute("disabled"),
      );
    (focusables()[1] ?? focusables()[0] ?? node).focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      } else if (e.key === "Tab") {
        const list = focusables();
        if (!list.length) return;
        const first = list[0];
        const last = list[list.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    node.addEventListener("keydown", onKey);
    return () => {
      node.removeEventListener("keydown", onKey);
      previous?.focus?.();
    };
  }, [onClose]);
  return (
    <div className={`dialog-backdrop ${variant === "drawer" ? "backdrop-drawer" : ""}`} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className={`dialog ${wide ? "dialog-wide" : ""} ${variant === "drawer" ? "dialog-drawer" : ""}`} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={describedBy} tabIndex={-1}>
        <header className="dialog-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close dialog">
            <X size={20} aria-hidden />
          </button>
        </header>
        <div className="dialog-body">{children}</div>
        {footer && <footer className="dialog-foot">{footer}</footer>}
      </div>
    </div>
  );
}

// -------------------------------------------------------------- MoveButton
export interface MoveButtonProps {
  label: string;
  hint?: string;
  icon?: ReactNode;
  shortcut?: string;
  className?: string;
  blockedReason?: string | null;
  repeat: boolean;
  onStep: (method: ControlMethod) => Promise<boolean>;
  waitForIdle: () => Promise<boolean>;
  children?: ReactNode;
  iconOnly?: boolean;
  // what to draw on the sheet while this button is hovered / focused
  preview?: PreviewRequest;
}

// one press = one small step (the backend checks every one).
// with "repeat while held" turned on we only ask for the next step after the last
// one finished, and stop as soon as you let go / leave the button / switch tabs / get an error
export function MoveButton({ label, hint, icon, shortcut, className = "", blockedReason, repeat, onStep, waitForIdle, children, iconOnly, preview }: MoveButtonProps) {
  const { show, clear } = usePreview();
  const [flash, setFlash] = useState<"" | "sent" | "fail">("");
  const [holding, setHolding] = useState(false);
  const holdRef = useRef(false);
  const suppressClick = useRef(false);
  const descId = useId();
  const blocked = !!blockedReason;

  const pulse = useCallback((ok: boolean) => {
    setFlash(ok ? "sent" : "fail");
    window.setTimeout(() => setFlash(""), 450);
  }, []);

  const release = useCallback(() => {
    holdRef.current = false;
    setHolding(false);
  }, []);

  useEffect(() => {
    if (!holding) return;
    const onVis = () => document.visibilityState !== "visible" && release();
    window.addEventListener("blur", release);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("blur", release);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [holding, release]);

  const loop = async () => {
    let first = true;
    while (holdRef.current) {
      const ok = await onStep(first ? "button" : "hold_repeat");
      pulse(ok);
      first = false;
      if (!ok || !holdRef.current) break;
      const idle = await waitForIdle();
      if (!idle) break;
    }
    release();
  };

  return (
    <button
      type="button"
      className={`move-btn ${className} ${flash ? `flash-${flash}` : ""} ${holding ? "is-holding" : ""}`}
      aria-label={label}
      aria-disabled={blocked || undefined}
      aria-describedby={blocked || hint ? descId : undefined}
      aria-keyshortcuts={shortcut}
      onPointerDown={(e) => {
        if (!repeat || blocked || e.button !== 0) return;
        suppressClick.current = true;
        holdRef.current = true;
        setHolding(true);
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        loop();
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onPointerEnter={() => preview && show(preview)}
      onPointerLeave={() => {
        release();
        if (preview) clear();
      }}
      onFocus={() => preview && show(preview)}
      onBlur={() => preview && clear()}
      onClick={async () => {
        if (suppressClick.current) {
          suppressClick.current = false;
          return;
        }
        if (blocked) return;
        pulse(await onStep("button"));
      }}
    >
      {icon && <span className="move-btn-icon" aria-hidden>{icon}</span>}
      {!iconOnly && <span className="move-btn-label">{children ?? label}</span>}
      {shortcut && <kbd className="key" aria-hidden>{shortcut}</kbd>}
      <span id={descId} className="sr-only">
        {blocked ? `Unavailable: ${blockedReason}` : hint}
      </span>
    </button>
  );
}

// ------------------------------------------------------------- Segmented
export function Segmented<T extends string | number>({ label, value, options, onChange, size = "md" }: {
  label: string;
  value: T;
  options: { value: T; label: string; title?: string }[];
  onChange: (v: T) => void;
  size?: "sm" | "md";
}) {
  return (
    <div className={`segmented seg-${size}`} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          title={o.title}
          className={o.value === value ? "on" : ""}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => {
            const i = options.findIndex((x) => x.value === value);
            if (e.key === "ArrowRight" || e.key === "ArrowDown") {
              e.preventDefault();
              onChange(options[(i + 1) % options.length].value);
            } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
              e.preventDefault();
              onChange(options[(i - 1 + options.length) % options.length].value);
            }
          }}
          tabIndex={o.value === value ? 0 : -1}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ Panel
export function Panel({ title, tag, icon, accent, actions, children, className = "", id }: {
  title: string;
  tag?: string;
  icon?: ReactNode;
  accent?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  const hid = useId();
  return (
    <section className={`panel ${className}`} aria-labelledby={hid} data-accent={accent} id={id}>
      <header className="panel-head">
        <h2 id={hid}>
          {tag ? <span className="panel-tag" aria-hidden>{tag}</span> : icon && <span className="panel-icon" aria-hidden>{icon}</span>}
          {title}
        </h2>
        {actions && <div className="panel-actions">{actions}</div>}
      </header>
      <div className="panel-body">{children}</div>
    </section>
  );
}

/** Panel-specific reason a control is unavailable. Global reasons are shown once in the gate strip. */
export function Blocked({ reason }: { reason: string | null | undefined }) {
  if (!reason || GLOBAL_REASONS.has(reason)) return null;
  return <p className="blocked-note">{reason}</p>;
}
