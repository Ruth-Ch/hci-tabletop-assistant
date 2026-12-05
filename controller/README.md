# RoArm Control Station

An accessible, local web controller for the **Waveshare RoArm‑M3‑Pro**, built for
our HCI practicum's Wizard‑of‑Oz studies. It replaces the manufacturer's
`192.168.4.1` page with operator‑relative, step‑by‑step controls, live
feedback, a camera view, saved positions and research‑session logging.

> **Status:** software‑tested with a simulated arm and a simulated serial device (183 automated tests).
> **Not yet tested on the physical arm.** Follow [docs/SAFETY.md](docs/SAFETY.md)
> before any hardware use.

| Document | Contents |
|---|---|
| [docs/SAFETY.md](docs/SAFETY.md) | Stop semantics, built‑in protections, supervised commissioning, per‑session checklist |
| [docs/FIRMWARE_NOTES.md](docs/FIRMWARE_NOTES.md) | Protocol review: verified‑from‑source vs untested, commands used and avoided, rotation‑incident hypotheses, issues in the earlier scripts |
| [docs/RESEARCH_METHOD.md](docs/RESEARCH_METHOD.md) | WoZ method, why the manufacturer UI was hard, design rationale, running sessions, CSV data dictionary |

## What it does

* **Move the gripper** with a direction pad defined from the operator's seat
  (forward/back/left/right) and separate **Raise/Lower** buttons. Each press is
  one small step (fine 2/5 mm, normal 10/20 mm).
* **Gripper** open / grip (stops at a configured grip value, not fully closed) /
  small steps, with a position gauge.
* **Wrist** tilt up/down and rotate clockwise/counter‑clockwise, illustrated.
* **Individual joints** (advanced): base, shoulder, elbow, wrist tilt, wrist
  rotation with limits, degrees or radians.
* **Live arm visualization** (side + top view) from the firmware's own
  kinematics, labelled *measured*, *simulated*, *stale* or *requested*.
* **Camera** preview (OpenCV, 8 s warm‑up, AVFoundation on macOS / DirectShow on
  Windows), camera selection, size, full screen, optional YOLO overlay,
  screenshots. The controller works without a camera.
* **Saved positions** captured from measured feedback, renamed, deleted,
  exported/imported, replayed only after confirmation and validation.
* **Research sessions**: anonymous participant ID, condition, tasks with
  outcomes, notes and difficulties, automatic command log, CSV export.
* **Safety**: starts disconnected, explicit control enable, one controlling
  console, one move at a time, latched STOP/FAULT with acknowledgement,
  stale‑feedback and connection‑loss handling, verified limits, commissioning
  mode. See SAFETY.md.
* **Accessibility**: keyboard‑only operation with single‑key shortcuts, visible
  focus, screen‑reader announcements, optional speech, text size, contrast,
  reduced motion, simplified layout, large touch targets, no dragging.

## Install

Requirements: **Python 3.10+** and **Node.js 20.19+ or 22 LTS** (Node is only
needed to build the interface once). No internet connection is needed while
operating.

### macOS (Terminal)

```bash
cd hci-tabletop-assistant
python3 -m venv .venv
source .venv/bin/activate
pip install -r controller/requirements.txt
cd controller/frontend
npm install
npm run build
cd ..
```

### Windows (PowerShell)

```powershell
cd hci-tabletop-assistant
py -m venv .venv
.\.venv\Scripts\Activate.ps1      # if blocked: Set-ExecutionPolicy -Scope Process RemoteSigned
pip install -r controller\requirements.txt
cd controller\frontend
npm install
npm run build
cd ..
```

Optional object‑detection overlay: `pip install ultralytics` (the model file
`yolo11n.pt` in the repository root is used by default).

USB serial driver: if no port appears, install the CP210x/CH340 driver linked
from the Waveshare RoArm‑M3 wiki.

## Launch

From the `controller` folder, with the virtual environment active:

```bash
python -m backend.app
```

Open **http://127.0.0.1:5050**. The app starts **disconnected**; nothing moves
until you connect, enable control and press a control. Stop the server with
`Ctrl+C` (this never moves the arm).

The server only listens on this computer. `--host 0.0.0.0` would expose arm
control to the network; don't.

### Development mode

Run the backend as above, then in a second terminal:

```bash
cd controller/frontend
npm run dev
```

Open http://localhost:5173 (API calls are proxied to port 5050).

## Connecting the robot

1. Power on the arm (it moves to its INIT pose by itself at boot).
2. Close the manufacturer web page everywhere and disconnect other devices from
   the arm's Wi‑Fi. Close `arm.py` or any serial monitor.
3. Click the connection pill (top left) → **USB serial** → pick the port
   (macOS: `/dev/cu.usbserial‑…` or `/dev/cu.wchusbserial…`; Windows: `COM3`
   etc.) → **Connect**.
4. Click **Enable control…**, confirm no other controller is connected.
   Until commissioning is complete the app runs in **commissioning mode**
   (smallest steps only).

Wi‑Fi (HTTP, default `192.168.4.1`) is supported, but its feedback is treated as
unverified, so control cannot be enabled over Wi‑Fi until you have compared it
with USB feedback and ticked "HTTP feedback verified" in Settings.

**Simulation** needs no hardware: click **Start simulation** in the strip under
the header (or choose Simulation in the connection dialog). One click takes
control of this browser tab, connects the virtual arm and enables it, so the
arrows and keys move it straight away. Use **Follow gripper** above the arm view
to zoom in; the blue dots show the path the gripper has taken. Simulation is
marked by the purple line at the top of the window and "SIMULATED" labels.

Only one browser tab can control the arm at a time. If you see "Another console
holds control", another tab or window has the page open: close it, or press
**Take over**.

## Using the controller

| Area | Use |
|---|---|
| Top bar | Connection, control state, session, shortcuts (`?`), diagnostics, settings, simplified layout, **STOP (`Esc`)** |
| Left | Move the gripper: choose Fine/Normal and a step, then press a direction |
| Centre | Arm view and/or camera |
| Right | Gripper, wrist, and the collapsible individual‑joint workspace |
| Bottom | Position table, movement history, research session, saved positions, system status |

Keyboard (single keys; ignored while typing or inside dialogs):
`↑ ↓ ← →` move · `R`/`PageUp` raise · `F`/`PageDown` lower · `1`/`2` fine/normal ·
`T`/`B` tilt up/down · `Q`/`E` rotate ccw/cw · `O` open · `G` grip · `[`/`]`
gripper small open/close · `?` shortcut list · **`Esc` STOP**.

Disabled controls stay focusable and say *why* they are unavailable.

## Code structure

```text
controller/
  backend/
    app.py               Flask API + serves the built frontend
    robot_service.py     state machine: connection, control, latch, one-move lock, completion from feedback
    safety.py            pure checks: operator frame, workspace, joint limits, steps
    protocol.py          allow-listed RoArm-M3 commands, guard, feedback parsing
    kinematics.py        firmware-equivalent FK/IK
    config_store.py      validated settings with "verified" flags (data/robot_config.json)
    commissioning.py     supervised checklist (data/commissioning.json)
    presets.py           saved positions (data/presets.json)
    session_logger.py    sessions, events.jsonl, CSV export
    camera.py            capture thread, MJPEG, optional YOLO, screenshots
    transports/          base, serial_transport, http_transport, mock_transport
  frontend/src/
    App.tsx, main.tsx
    components/          TopBar, Banners, CartesianPanel, ToolPanels, ArmVisualization,
                         CameraPanel, BottomPanel, SessionPanel, PresetsPanel, Dialogs, SettingsDialog, ui
    hooks/               useStation (polling + actions), useShortcuts, usePreferences, useAnnouncer
    services/            api client, types, formatting
    styles/app.css
    test/                Vitest + Testing Library tests with a fake API
  tests/                 pytest suite using the simulated transport
  data/                  runtime data (git-ignored)
```

## Tests

```bash
cd controller
python -m pytest            # 157 backend tests incl. a serial end-to-end test over a pseudo-terminal (+28 skipped IK grid points)
cd frontend
npm test                    # 26 frontend tests
npm run typecheck
```

## Known limitations

* No physical testing yet; all hardware behaviour in FIRMWARE_NOTES.md comes
  from source review and must be confirmed.
* The installed firmware version is unknown; the public source may differ.
* Software STOP cannot interrupt a step already sent and cannot cut power.
* Other controllers (manufacturer page, phones, other programs) cannot be
  detected or blocked.
* All default workspace limits are placeholders; joint limits are firmware
  clamps, not collision‑free ranges. Hardware use beyond commissioning mode
  requires measured values.
* Jaw opening width is not calibrated; the gripper gauge shows position only.
* Saved‑position moves are joint‑interpolated; paths are not collision‑checked.
  Sequence playback is intentionally not implemented.
* HTTP feedback is unverified by default.
* Formal accessibility conformance has not been evaluated with users.
