import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { PreferencesProvider } from "../hooks/usePreferences";
import { AnnouncerProvider } from "../hooks/useAnnouncer";
import { StationProvider } from "../hooks/useStation";
import { setToken } from "../services/api";
import { installFakeServer, makeState } from "./fakeServer";

function renderApp() {
  return render(
    <PreferencesProvider>
      <AnnouncerProvider>
        <StationProvider pollMs={20}>
          <App />
        </StationProvider>
      </AnnouncerProvider>
    </PreferencesProvider>,
  );
}

const moveCalls = (server: ReturnType<typeof installFakeServer>) => server.calls.filter((c) => c.path.startsWith("/api/move/"));

beforeEach(() => {
  localStorage.clear();
  setToken(null);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("startup", () => {
  it("starts disconnected, sends no movement and explains why controls are unavailable", async () => {
    const server = installFakeServer(makeState());
    renderApp();
    expect(await screen.findByRole("button", { name: /Connection: Disconnected/ })).toBeInTheDocument();
    const fwd = screen.getByRole("button", { name: "Move forward" });
    expect(fwd).toHaveAttribute("aria-disabled", "true");
    expect(fwd).toHaveAccessibleDescription(/Unavailable: Not connected/);
    fireEvent.click(fwd);
    await new Promise((r) => setTimeout(r, 60));
    expect(moveCalls(server)).toHaveLength(0);
  });

  it("every button has an accessible name", async () => {
    installFakeServer(makeState({ connected: true, enabled: true }));
    renderApp();
    await screen.findByText("SIMULATED");
    for (const b of screen.getAllByRole("button")) {
      expect(b).toHaveAccessibleName();
    }
  });
});

describe("movement", () => {
  it("clicking a direction sends exactly one bounded step", async () => {
    const server = installFakeServer(makeState({ connected: true, enabled: true }));
    renderApp();
    await waitFor(() => expect(screen.getByRole("button", { name: "Move forward" })).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(screen.getByRole("button", { name: "Move forward" }));
    await waitFor(() => expect(moveCalls(server)).toHaveLength(1));
    expect(moveCalls(server)[0]).toMatchObject({ path: "/api/move/cartesian", body: { direction: "forward", step_mm: 10, method: "button" } });
  });

  it("keyboard arrows move, but auto-repeat and typing in fields do not", async () => {
    const server = installFakeServer(makeState({ connected: true, enabled: true }));
    renderApp();
    await screen.findByText("SIMULATED");
    await waitFor(() => expect(screen.getByRole("button", { name: "Move forward" })).not.toHaveAttribute("aria-disabled"));

    fireEvent.keyDown(document.body, { key: "ArrowUp" });
    await waitFor(() => expect(moveCalls(server)).toHaveLength(1));
    expect(moveCalls(server)[0].body).toMatchObject({ direction: "forward", method: "keyboard" });

    fireEvent.keyDown(document.body, { key: "ArrowUp", repeat: true });
    fireEvent.keyDown(document.body, { key: "r", ctrlKey: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(moveCalls(server)).toHaveLength(1);

    // Typing an "r" or arrow in the session form must not move the arm.
    await userEvent.click(screen.getByRole("tab", { name: "Research session" }));
    const pid = await screen.findByLabelText(/Participant ID/);
    await userEvent.type(pid, "Pr{ArrowUp}f");
    await new Promise((r) => setTimeout(r, 50));
    expect(moveCalls(server)).toHaveLength(1);
  });

  it("a refused step is announced with the server's reason", async () => {
    const server = installFakeServer(makeState({ connected: true, enabled: true }));
    server.reject = { status: 409, error: "outside_workspace", message: "Target z = -130.0 mm is outside the configured workspace" };
    renderApp();
    await waitFor(() => expect(screen.getByRole("button", { name: "Lower gripper" })).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(screen.getByRole("button", { name: "Lower gripper" }));
    await waitFor(() => expect(screen.getByTestId("live-assertive")).toHaveTextContent(/outside the configured workspace/));
  });

  it("shortcut keys map to gripper and wrist actions", async () => {
    const server = installFakeServer(makeState({ connected: true, enabled: true }));
    renderApp();
    await screen.findByText("SIMULATED");
    await waitFor(() => expect(screen.getByRole("button", { name: "Open gripper" })).not.toHaveAttribute("aria-disabled"));
    fireEvent.keyDown(document.body, { key: "o" });
    await waitFor(() => expect(moveCalls(server)).toHaveLength(1));
    fireEvent.keyDown(document.body, { key: "b" });
    await waitFor(() => expect(moveCalls(server)).toHaveLength(2));
    expect(moveCalls(server)[0]).toMatchObject({ path: "/api/move/gripper", body: { action: "open" } });
    expect(moveCalls(server)[1]).toMatchObject({ path: "/api/move/orientation", body: { action: "tilt_down", step_deg: 5 } });
  });
});

describe("stop", () => {
  it("the STOP button and Escape both send a stop request", async () => {
    const server = installFakeServer(makeState({ connected: true, enabled: true }));
    renderApp();
    await screen.findByText("SIMULATED");
    await userEvent.click(screen.getByRole("button", { name: /STOP/ }));
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(server.calls.filter((c) => c.path === "/api/stop")).toHaveLength(2));
    expect(server.calls.filter((c) => c.path === "/api/stop")[1].body).toMatchObject({ method: "keyboard" });
  });

  it("STOP works even when typing in a field", async () => {
    const server = installFakeServer(makeState({ connected: true, enabled: true }));
    renderApp();
    await userEvent.click(await screen.findByRole("tab", { name: "Research session" }));
    const pid = await screen.findByLabelText(/Participant ID/);
    pid.focus();
    fireEvent.keyDown(pid, { key: "Escape" });
    await waitFor(() => expect(server.calls.some((c) => c.path === "/api/stop")).toBe(true));
  });

  it("a latched stop is shown, announced and blocks the controls", async () => {
    installFakeServer(makeState({ connected: true, enabled: true, latch: "stop" }));
    renderApp();
    expect(await screen.findByText("STOPPED")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("live-assertive")).toHaveTextContent(/Stopped/));
    expect(screen.getByRole("button", { name: "Move forward" })).toHaveAttribute("aria-disabled", "true");
  });

  it("acknowledging requires ticking the safety confirmation", async () => {
    const server = installFakeServer(makeState({ connected: true, enabled: true, latch: "stop" }));
    renderApp();
    const open = await screen.findByRole("button", { name: "Acknowledge…" });
    await waitFor(() => expect(open).toBeEnabled());   // only the controlling console may resume
    await userEvent.click(open);
    const dialog = await screen.findByRole("dialog");
    const ack = within(dialog).getByRole("button", { name: "Acknowledge" });
    expect(ack).toBeDisabled();
    await userEvent.click(within(dialog).getByRole("checkbox"));
    await userEvent.click(ack);
    await waitFor(() => expect(server.calls.find((c) => c.path === "/api/latch/reset")?.body).toEqual({ acknowledged: true }));
  });
});

describe("dialogs and accessibility", () => {
  it("dialogs trap focus, close with Escape without stopping, and restore focus", async () => {
    const server = installFakeServer(makeState());
    renderApp();
    const opener = await screen.findByRole("button", { name: "Keyboard shortcuts (?)" });
    await userEvent.click(opener);
    const dialog = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(server.calls.some((c) => c.path === "/api/stop")).toBe(false);
    expect(opener).toHaveFocus();
  });

  it("the shortcut reference lists single-key shortcuts", async () => {
    installFakeServer(makeState());
    renderApp();
    await screen.findByText(/Disconnected/);
    fireEvent.keyDown(document.body, { key: "?" });
    const dialog = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    expect(within(dialog).getByText("Raise gripper")).toBeInTheDocument();
    expect(within(dialog).getByText(/All shortcuts are single keys/)).toBeInTheDocument();
  });

  it("text size preference scales the root font", async () => {
    installFakeServer(makeState());
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "Settings, limits and commissioning" }));
    await userEvent.click(screen.getByRole("radio", { name: "130%" }));
    expect(document.documentElement.style.getPropertyValue("--text-scale")).toBe("1.3");
  });

  it("another console holding control is shown and can be taken over", async () => {
    const server = installFakeServer(makeState({ connected: true, owner: "someone-else" }));
    renderApp();
    expect(await screen.findByText("Another tab has control")).toBeInTheDocument();
    expect(server.calls.some((c) => c.path === "/api/control/claim")).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Take over" }));
    await waitFor(() => expect(server.calls.find((c) => c.path === "/api/control/claim")?.body).toMatchObject({ takeover: true }));
  });

  it("simplified layout hides advanced panels", async () => {
    installFakeServer(makeState());
    renderApp();
    await screen.findByRole("button", { name: "Move forward" });
    expect(screen.getByText(/Individual joints/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Simplified layout" }));
    expect(screen.queryByText(/Individual joints/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move forward" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open gripper" })).toBeInTheDocument();
  });
});

describe("visualization", () => {
  it("labels simulated state and shows no arm without feedback", async () => {
    installFakeServer(makeState());
    const { unmount } = renderApp();
    expect(await screen.findByText("NO FEEDBACK")).toBeInTheDocument();
    unmount();
    installFakeServer(makeState({ connected: true }));
    renderApp();
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(await screen.findByText("SIMULATED")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Side view. SIMULATED/ })).toBeInTheDocument();
  });
});

describe("camera", () => {
  it("fetches single frames instead of holding an MJPEG stream open", async () => {
    globalThis.URL.createObjectURL = vi.fn(() => "blob:frame");
    globalThis.URL.revokeObjectURL = vi.fn();
    const state = makeState({ connected: true });
    state.camera = { ...state.camera, status: "live", index: 0, fps: 30 };
    const server = installFakeServer(state);
    renderApp();
    await waitFor(() => expect(server.calls.some((c) => c.path.startsWith("/api/camera/frame.jpg"))).toBe(true));
    expect(server.calls.some((c) => c.path.includes("/api/camera/stream"))).toBe(false);
    expect(document.querySelector("img[src*='/stream']")).toBeNull();
  });
});

describe("simulation", () => {
  it("Start simulation takes control, connects the simulator and enables it in one click", async () => {
    const server = installFakeServer(makeState({ owner: "another-tab" }));
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "Start simulation" }));
    await waitFor(() => expect(server.calls.some((c) => c.path === "/api/control/enable")).toBe(true));
    const order = server.calls.filter((c) => c.method === "POST").map((c) => c.path);
    expect(order.indexOf("/api/control/claim")).toBeLessThan(order.indexOf("/api/connect"));
    expect(server.calls.find((c) => c.path === "/api/control/claim")?.body).toMatchObject({ takeover: true });
    expect(server.calls.find((c) => c.path === "/api/connect")?.body).toEqual({ kind: "simulation" });
  });
});

