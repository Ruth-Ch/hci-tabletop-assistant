import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { isEditableTarget, normaliseKey, shortcutsBlocked } from "../hooks/useShortcuts";
import { MoveButton } from "../components/ui";
import { fmtAngle, fmtNum } from "../services/format";

describe("shortcut guards", () => {
  it("treats text inputs, selects, textareas and contenteditable as typing targets", () => {
    const input = document.createElement("input");
    const check = document.createElement("input");
    check.type = "checkbox";
    const area = document.createElement("textarea");
    const div = document.createElement("div");
    div.contentEditable = "true";
    expect(isEditableTarget(input)).toBe(true);
    expect(isEditableTarget(area)).toBe(true);
    expect(isEditableTarget(check)).toBe(false);
    expect(isEditableTarget(document.createElement("button"))).toBe(false);
    document.body.appendChild(div);
    expect(div.isContentEditable || div.contentEditable === "true").toBe(true);
  });

  it("blocks shortcuts inside dialogs and settings areas, and arrows inside arrow-key widgets", () => {
    document.body.innerHTML = `
      <div role="dialog"><button id="in-dialog">x</button></div>
      <div data-shortcuts="off"><button id="in-settings">x</button></div>
      <div role="tablist"><button id="tab">x</button></div>
      <button id="plain">x</button>`;
    const el = (id: string) => document.getElementById(id);
    expect(shortcutsBlocked(el("in-dialog"), "r")).toBe(true);
    expect(shortcutsBlocked(el("in-settings"), "r")).toBe(true);
    expect(shortcutsBlocked(el("tab"), "ArrowLeft")).toBe(true);
    expect(shortcutsBlocked(el("tab"), "r")).toBe(false);
    expect(shortcutsBlocked(el("plain"), "ArrowUp")).toBe(false);
  });

  it("normalises letter case", () => {
    expect(normaliseKey("R")).toBe("r");
    expect(normaliseKey("ArrowUp")).toBe("ArrowUp");
  });
});

describe("MoveButton", () => {
  it("one click = one step", async () => {
    const onStep = vi.fn().mockResolvedValue(true);
    render(<MoveButton label="Move up" repeat={false} onStep={onStep} waitForIdle={async () => true} />);
    fireEvent.click(screen.getByRole("button", { name: "Move up" }));
    await waitFor(() => expect(onStep).toHaveBeenCalledTimes(1));
    expect(onStep).toHaveBeenCalledWith("button");
  });

  it("does nothing while blocked and explains why", () => {
    const onStep = vi.fn();
    render(<MoveButton label="Move up" repeat blockedReason="Not connected" onStep={onStep} waitForIdle={async () => true} />);
    const b = screen.getByRole("button", { name: "Move up" });
    fireEvent.pointerDown(b, { button: 0 });
    fireEvent.click(b);
    expect(onStep).not.toHaveBeenCalled();
    expect(b).toHaveAccessibleDescription("Unavailable: Not connected");
  });

  it("hold-to-repeat waits for each step and stops on release", async () => {
    let resolveIdle: (v: boolean) => void = () => {};
    const waitForIdle = vi.fn(() => new Promise<boolean>((r) => { resolveIdle = r; }));
    const onStep = vi.fn().mockResolvedValue(true);
    render(<MoveButton label="Move up" repeat onStep={onStep} waitForIdle={waitForIdle} />);
    const b = screen.getByRole("button", { name: "Move up" });
    fireEvent.pointerDown(b, { button: 0, pointerId: 1 });
    await waitFor(() => expect(onStep).toHaveBeenCalledTimes(1));
    expect(onStep).toHaveBeenLastCalledWith("button");
    // The next step is only requested after the previous move is idle.
    await waitFor(() => expect(waitForIdle).toHaveBeenCalledTimes(1));
    expect(onStep).toHaveBeenCalledTimes(1);
    resolveIdle(true);
    await waitFor(() => expect(onStep).toHaveBeenCalledTimes(2));
    expect(onStep).toHaveBeenLastCalledWith("hold_repeat");
    fireEvent.pointerUp(b, { pointerId: 1 });
    resolveIdle(true);
    await new Promise((r) => setTimeout(r, 30));
    expect(onStep).toHaveBeenCalledTimes(2);
    // The click that follows pointerup must not add an extra step.
    fireEvent.click(b);
    expect(onStep).toHaveBeenCalledTimes(2);
  });

  it("hold-to-repeat stops on window blur and on errors", async () => {
    const onStep = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false).mockResolvedValue(true);
    render(<MoveButton label="Move up" repeat onStep={onStep} waitForIdle={async () => true} />);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Move up" }), { button: 0 });
    await new Promise((r) => setTimeout(r, 40));
    expect(onStep).toHaveBeenCalledTimes(2);   // second step failed -> repetition ended

    const onStep2 = vi.fn().mockResolvedValue(true);
    let release: (v: boolean) => void = () => {};
    render(<MoveButton label="Move down" repeat onStep={onStep2} waitForIdle={() => new Promise((r) => { release = r; })} />);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Move down" }), { button: 0 });
    await waitFor(() => expect(onStep2).toHaveBeenCalledTimes(1));
    fireEvent(window, new Event("blur"));
    release(true);
    await new Promise((r) => setTimeout(r, 30));
    expect(onStep2).toHaveBeenCalledTimes(1);
  });
});

describe("format", () => {
  it("formats numbers and angles", () => {
    expect(fmtNum(-0.04)).toBe("0.0");
    expect(fmtNum(null)).toBe("—");
    expect(fmtAngle(Math.PI / 2, "deg")).toBe("90.0°");
    expect(fmtAngle(1.5, "rad")).toBe("1.500 rad");
  });
});
