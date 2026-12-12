// main layout: top bar, status strips, then the 3 columns (move | arm view + camera | gripper/wrist/joints)
// and the tabs at the bottom. also where all the keyboard shortcuts get wired up

import { useMemo, useState } from "react";
import { useStation } from "./hooks/useStation";
import { usePreferences } from "./hooks/usePreferences";
import { useShortcuts, type Shortcut } from "./hooks/useShortcuts";
import { TopBar, type DialogName } from "./components/TopBar";
import { Banners, Toast } from "./components/Banners";
import { CartesianPanel, useStepChoice } from "./components/CartesianPanel";
import { GripperPanel, JointWorkspace, WristPanel } from "./components/ToolPanels";
import { ArmVisualization } from "./components/ArmVisualization";
import { CameraPanel } from "./components/CameraPanel";
import { BottomPanel } from "./components/BottomPanel";
import { AckDialog, ConnectionDialog, DiagnosticsDialog, EnableDialog, InitDialog, ShortcutsDialog } from "./components/Dialogs";
import { SettingsDialog } from "./components/SettingsDialog";
import { Segmented } from "./components/ui";

export default function App() {
  const station = useStation();
  const { prefs, set } = usePreferences();
  const [dialog, setDialog] = useState<DialogName>(null);
  const [settingsTab, setSettingsTab] = useState<"display" | "commissioning">("display");
  const cart = useStepChoice("cart");
  const joint = useStepChoice("joint");
  const g = station.config?.gripper;
  const gripStep = Math.min(prefs.stepMode === "fine" ? g?.fine_step_deg ?? 3 : g?.normal_step_deg ?? 10, station.state?.robot.capabilities.max_gripper_step_deg ?? 99);

  const shortcuts = useMemo<Shortcut[]>(() => {
    const k = "keyboard" as const;
    return [
      { id: "fwd", keys: ["ArrowUp"], label: "Move forward (away from you)", group: "Move", run: () => station.moveCartesian("forward", cart.step, k) },
      { id: "back", keys: ["ArrowDown"], label: "Move back (toward you)", group: "Move", run: () => station.moveCartesian("backward", cart.step, k) },
      { id: "left", keys: ["ArrowLeft"], label: "Move left", group: "Move", run: () => station.moveCartesian("left", cart.step, k) },
      { id: "right", keys: ["ArrowRight"], label: "Move right", group: "Move", run: () => station.moveCartesian("right", cart.step, k) },
      { id: "up", keys: ["r", "PageUp"], label: "Raise gripper", group: "Move", run: () => station.moveCartesian("up", cart.step, k) },
      { id: "down", keys: ["f", "PageDown"], label: "Lower gripper", group: "Move", run: () => station.moveCartesian("down", cart.step, k) },
      { id: "fine", keys: ["1"], label: "Fine positioning mode", group: "Move", run: () => { set("stepMode", "fine"); station.setNotice("Fine positioning"); } },
      { id: "normal", keys: ["2"], label: "Normal positioning mode", group: "Move", run: () => { set("stepMode", "normal"); station.setNotice("Normal positioning"); } },
      { id: "tiltu", keys: ["t"], label: "Tilt gripper up", group: "Wrist", run: () => station.moveOrientation("tilt_up", joint.step, k) },
      { id: "tiltd", keys: ["b"], label: "Tilt gripper down", group: "Wrist", run: () => station.moveOrientation("tilt_down", joint.step, k) },
      { id: "ccw", keys: ["q"], label: "Rotate gripper counter‑clockwise", group: "Wrist", run: () => station.moveOrientation("rotate_ccw", joint.step, k) },
      { id: "cw", keys: ["e"], label: "Rotate gripper clockwise", group: "Wrist", run: () => station.moveOrientation("rotate_cw", joint.step, k) },
      { id: "open", keys: ["o"], label: "Open gripper", group: "Gripper", run: () => station.moveGripper("open", null, k) },
      { id: "grip", keys: ["g"], label: "Close to grip position", group: "Gripper", run: () => station.moveGripper("grip", null, k) },
      { id: "gopen", keys: ["["], label: "Open gripper a little", group: "Gripper", run: () => station.moveGripper("open_step", gripStep, k) },
      { id: "gclose", keys: ["]"], label: "Close gripper a little", group: "Gripper", run: () => station.moveGripper("close_step", gripStep, k) },
      { id: "help", keys: ["?", "h"], label: "Show this shortcut list", group: "General", run: () => setDialog("shortcuts") },
    ];
  }, [station, cart.step, joint.step, gripStep, set]);

  useShortcuts(shortcuts, () => station.stop("keyboard"), true);

  const simple = prefs.layout === "simple";
  const notice = station.notice;

  return (
    <div className={`app layout-${prefs.layout}`}>
      <a className="skip-link" href="#main-controls">Skip to controls</a>
      <TopBar open={setDialog} />
      <Banners open={(d) => { if (d === "settings") setSettingsTab("commissioning"); setDialog(d); }} />
      <Toast notice={notice} />

      <main className="workspace" id="main-controls">
        <div className="col col-left">
          <CartesianPanel />
          {simple && <GripperPanel />}
        </div>

        <div className="col col-center">
          <div className="center-switch" data-shortcuts="off">
            <Segmented label="Centre view" value={prefs.centerView} onChange={(v) => set("centerView", v)} size="sm"
              options={[{ value: "split", label: "Arm + camera" }, { value: "arm", label: "Arm" }, { value: "camera", label: "Camera" }]} />
          </div>
          <div className={`center-views view-${prefs.centerView}`}>
            {prefs.centerView !== "camera" && <ArmVisualization />}
            {prefs.centerView !== "arm" && <CameraPanel />}
          </div>
        </div>

        {!simple && (
          <div className="col col-right">
            <GripperPanel />
            <WristPanel />
            <JointWorkspace />
          </div>
        )}
      </main>

      {!simple && <BottomPanel />}

      {dialog === "connect" && <ConnectionDialog onClose={() => setDialog(null)} />}
      {dialog === "enable" && <EnableDialog onClose={() => setDialog(null)} openSettings={() => { setSettingsTab("commissioning"); setDialog("settings"); }} />}
      {dialog === "ack" && <AckDialog onClose={() => setDialog(null)} />}
      {dialog === "init" && <InitDialog onClose={() => setDialog(null)} />}
      {dialog === "shortcuts" && <ShortcutsDialog shortcuts={shortcuts} onClose={() => setDialog(null)} />}
      {dialog === "diagnostics" && <DiagnosticsDialog onClose={() => setDialog(null)} />}
      {dialog === "settings" && <SettingsDialog initial={settingsTab} onClose={() => { setDialog(null); setSettingsTab("display"); }} openInit={() => setDialog("init")} />}
    </div>
  );
}
