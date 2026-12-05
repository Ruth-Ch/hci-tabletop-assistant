# hci-tabletop-assistant

An assistive tabletop robotic arm for people with limited upper‑limb mobility,
developed for the Human‑Computer Interaction Research and Design Practicum at
Whitman College.

**Hardware:** Waveshare RoArm‑M3‑Pro (5+1 DOF with gripper), NexiGo N60 webcam on
an overhead mount, a laptop (macOS or Windows).

## Project scope

* **Original scope:** autonomous retrieval. YOLO detected everyday objects, a
  camera‑to‑arm calibration converted pixels to millimetres, and the arm picked
  the selected object and placed it in a tray.
* **Revised scope:** a **Wizard‑of‑Oz** study in which a researcher operates
  the arm, supported by a redesigned, **accessible arm controller** that is far
  easier to use than the manufacturer's web page. We may also evaluate the
  controller as a direct‑control interface.

## Start here: the control station

```bash
cd controller
python -m backend.app      # then open http://127.0.0.1:5050
```

Installation, launch commands for macOS and Windows, usage and limitations:
**[controller/README.md](controller/README.md)**.
Before using the real arm: **[controller/docs/SAFETY.md](controller/docs/SAFETY.md)**.

## Repository layout

| Path | Purpose |
|---|---|
| `controller/` | The accessible control station (Flask backend, React frontend, tests, docs) |
| `controller/docs/` | Safety & commissioning, firmware/protocol notes, research method & data dictionary |
| `arm.py`, `config.py` | Small legacy USB command-line tool for quick diagnostics, e.g. `python arm.py --where` (needs `pyserial`, included in `controller/requirements.txt`) |
| `yolo11n.pt` | Pretrained YOLO model for the controller's optional detection overlay (git‑ignored; downloaded automatically if missing) |

### `arm.py` — read before running

It talks to the arm directly and bypasses every safety mechanism in the
controller: it sends the gripper at unlimited servo speed, `limp` turns motor
torque off (the arm drops), and `raw` sends any JSON unvalidated (details in
[controller/docs/FIRMWARE_NOTES.md](controller/docs/FIRMWARE_NOTES.md)).
The read-only `python arm.py --where` is the safe use. **Never run it while the
controller is connected**, and close it before starting the controller.

### Removed in the re‑scope

The autonomous pipeline (`calibrate.py`, `pick_and_place.py`,
`detect_objects.py`, its step-by-step guide and `requirements.txt`) and the
earlier experiments (`calibration_demo.py`, `camera_test.py`, `live_test.py`,
`collect_photos.py`, `train.py`) were removed. All of them remain in git
history; `git show 77a293a:pick_and_place.py` prints the last version.
