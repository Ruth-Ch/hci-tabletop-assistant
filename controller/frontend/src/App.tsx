// main layout: header, session bar (only during a study), then the drawing sheet
// with the tool column next to it. everything else is a dialog or the Review drawer.
// also where all the keyboard shortcuts get wired up

import { useMemo, useState } from "react";
import { useStation } from "./hooks/useStation";
import { usePreferences } from "./hooks/usePreferences";
import { useShortcuts, type Shortcut } from "./hooks/useShortcuts";
import { PreviewProvider } from "./hooks/usePreview";
import { TopBar, type DialogName } from "./components/TopBar";
import { Toast } from "./components/Banners";
import { Sheet } from "./components/Sheet";
import { Tools, useStepChoice } from "./components/Tools";
import { SessionBar } from "./components/SessionBar";
import { ReviewDrawer } from "./components/BottomPanel";
import { AckDialog, ConnectionDialog, DiagnosticsDialog, EnableDialog, InitDialog, ShortcutsDialog } from "./components/Dialogs";
import { SettingsDialog } from "./components/SettingsDialog";

export default function App() {
  const station = useStation();
  const { prefs, set } = usePreferences();
  const [dialog, setDialog] = useState<DialogName>(null);
  // shortcuts use the same step as the buttons, so pressing ↑ and clicking Forward
  // always do the same thing
  const cart = useStepChoice("cart");
  const joint = useStepChoice("joint");
  const grip = useStepChoice("grip");

  const shortcuts = useMemo<Shortcut[]>(() => {
    const k = "keyboard" as const;
    // keys do nothing (except say why) when that kind of move isn't possible right
    // now, e.g. on the get-ready screen. no point sending a request we know gets refused
    const caps = station.state?.robot.capabilities;
    const can = (cap: "cartesian" | "joint" | "gripper", fn: () => unknown) => () => {
      const c = caps?.[cap];
      if (!c?.allowed) {
        station.setNotice(c?.reason ?? "Not connected", "warn");
        return;
      }
      fn();
    };
    return [
      { id: "fwd", keys: ["ArrowUp"], label: "Move forward (away from you)", group: "Move", run: can("cartesian", () => station.moveCartesian("forward", cart.step, k)) },
      { id: "back", keys: ["ArrowDown"], label: "Move back (toward you)", group: "Move", run: can("cartesian", () => station.moveCartesian("backward", cart.step, k)) },
      { id: "left", keys: ["ArrowLeft"], label: "Move left", group: "Move", run: can("cartesian", () => station.moveCartesian("left", cart.step, k)) },
      { id: "right", keys: ["ArrowRight"], label: "Move right", group: "Move", run: can("cartesian", () => station.moveCartesian("right", cart.step, k)) },
      { id: "up", keys: ["r", "PageUp"], label: "Raise gripper", group: "Move", run: can("cartesian", () => station.moveCartesian("up", cart.step, k)) },
      { id: "down", keys: ["f", "PageDown"], label: "Lower gripper", group: "Move", run: can("cartesian", () => station.moveCartesian("down", cart.step, k)) },
      { id: "fine", keys: ["1"], label: "Fine steps (drawing zooms in)", group: "Move", run: () => { set("stepMode", "fine"); station.setNotice("Fine steps"); } },
      { id: "normal", keys: ["2"], label: "Normal steps", group: "Move", run: () => { set("stepMode", "normal"); station.setNotice("Normal steps"); } },
      { id: "tiltu", keys: ["t"], label: "Tilt gripper up", group: "Wrist", run: can("joint", () => station.moveOrientation("tilt_up", joint.step, k)) },
      { id: "tiltd", keys: ["b"], label: "Tilt gripper down", group: "Wrist", run: can("joint", () => station.moveOrientation("tilt_down", joint.step, k)) },
      { id: "ccw", keys: ["q"], label: "Turn gripper left (counter-clockwise)", group: "Wrist", run: can("joint", () => station.moveOrientation("rotate_ccw", joint.step, k)) },
      { id: "cw", keys: ["e"], label: "Turn gripper right (clockwise)", group: "Wrist", run: can("joint", () => station.moveOrientation("rotate_cw", joint.step, k)) },
      { id: "open", keys: ["o"], label: "Open gripper", group: "Gripper", run: can("gripper", () => station.moveGripper("open", null, k)) },
      { id: "grip", keys: ["g"], label: "Close to grip position", group: "Gripper", run: can("gripper", () => station.moveGripper("grip", null, k)) },
      { id: "gopen", keys: ["["], label: "Open gripper a little", group: "Gripper", run: can("gripper", () => station.moveGripper("open_step", grip.step, k)) },
      { id: "gclose", keys: ["]"], label: "Close gripper a little", group: "Gripper", run: can("gripper", () => station.moveGripper("close_step", grip.step, k)) },
      { id: "help", keys: ["?", "h"], label: "Show this list", group: "General", run: () => setDialog("shortcuts") },
    ];
  }, [station, cart.step, joint.step, grip.step, set]);

  // Esc = STOP is handled separately inside useShortcuts so it works even while
  // you're typing in a field (every other key is ignored there)
  useShortcuts(shortcuts, () => station.stop("keyboard"), true);
  const close = () => setDialog(null);

  return (
    <PreviewProvider>
      <div className={`app layout-${prefs.layout}`}>
        <a className="skip-link" href="#main-controls">Skip to controls</a>
        <TopBar open={setDialog} />
        {/* participant view hides the study tools, the participant doesn't need a timer in their face */}
        {prefs.layout !== "simple" && <SessionBar open={setDialog} />}
        <main className="station" id="main-controls">
          <Sheet open={setDialog} />
          <Tools open={setDialog} />
        </main>
        <Toast notice={station.notice} />

        {dialog === "connect" && <ConnectionDialog onClose={close} />}
        {dialog === "enable" && <EnableDialog onClose={close} openSettings={() => setDialog("checklist")} />}
        {dialog === "ack" && <AckDialog onClose={close} />}
        {dialog === "init" && <InitDialog onClose={close} />}
        {dialog === "shortcuts" && <ShortcutsDialog shortcuts={shortcuts} onClose={close} />}
        {dialog === "diagnostics" && <DiagnosticsDialog onClose={close} />}
        {dialog === "review" && <ReviewDrawer onClose={close} />}
        {(dialog === "settings" || dialog === "checklist") && (
          <SettingsDialog initial={dialog === "checklist" ? "commissioning" : "display"} onClose={close} openInit={() => setDialog("init")} />
        )}
      </div>
    </PreviewProvider>
  );
}
