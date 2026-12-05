# Hardware safety and supervised commissioning

**Nothing in this repository has been tested on the physical arm by the
developer of the controller.** All physical testing is to be done by the team,
under supervision, following this document. Simulation results say nothing
about the real arm.

## What the software stop is — and is not

* The on-screen **STOP** (and the `Esc` key) latches a stop inside this
  application. Every further command from this application is refused until a
  person acknowledges the stop. Pending commands cannot run afterwards: there is
  no queue, and the latch is re-checked immediately before each transmission.
* It **does not cut power** and **cannot interrupt a step already sent**. Each
  step is small (≤ 2 mm, 0.5° per joint, 3° gripper during commissioning; ≤ 30 mm / 15° later) and
  speed-limited, so the arm finishes that small motion.
* It does not send the arm home, and it does not release torque (the firmware's
  `T:0` drops the arm — see FIRMWARE_NOTES.md).
* Optional (Settings → servo speed → "STOP also sends hold current position"):
  sends the measured joint angles as a new goal. Off by default; verify before
  relying on it.
* **The arm's power switch is the emergency stop.** A supervisor keeps a hand
  near it whenever control is enabled.

## Built-in protections

| Protection | Where |
|---|---|
| Starts disconnected; connecting, reconnecting, refreshing the page, switching modes and shutting down never send motion | `RobotService.connect/disconnect/shutdown`, tests `test_application_starts_disconnected…`, `test_connecting_and_enabling_never_moves…`, `test_reconnect…` |
| Physical control must be enabled explicitly, needs fresh trusted feedback, the safety checklist, and a "no other controller" confirmation | `enable_control` |
| One controlling browser tab (token); others can only press STOP or take over explicitly (which disables control) | `claim`, `_require_owner` |
| One movement at a time; next request refused until feedback confirms the last one or it times out | `busy`, `_check_busy` |
| Every step computed from fresh measured feedback; refused if feedback is older than 1 s | `_preflight`, `capabilities` |
| Feedback loss during a move → FAULT latch, control off | `_check_busy` |
| Connection loss → FAULT latch, control off, no automatic reconnection | `_connection_lost` |
| Workspace box, joint limits, max step, max joint change per step (rejects IK flips), saved-position travel limits | `safety.py` |
| Commissioning mode: smallest steps only, no saved positions/INIT until every checklist item and verification flag is done | `capabilities()["restricted"]` |
| Allow-list of firmware commands; zero speed refused; missing `T` refused | `protocol.guard` |
| Kinematics cross-check disables Cartesian control if our model disagrees with the firmware | `_on_feedback` |
| Browser input: single bounded steps; hold-to-repeat off by default and, when on, waits for each step and stops on release/blur/tab switch/error; key auto-repeat ignored | `MoveButton`, `useShortcuts` |
| Server listens on 127.0.0.1 only and rejects cross-origin and non-JSON requests | `app.py` |

### What the software cannot do

* It cannot see or block other controllers (manufacturer web page, phones,
  other programs). Disconnect them.
* It cannot detect collisions, people or objects. Detections are display-only.
* Joint goals move all joints at the same servo speed; between two safe poses
  the path is not checked.

## Supervised commissioning procedure

Do this as a team of at least two, the first time and after any firmware
update, re-mounting of the arm or change of table. The checklist in Settings →
Commissioning records initials and time for each item.

### A. Before power-on
1. Clamp the arm. Clear the reachable area (≈ 55 cm around the base).
2. Close the manufacturer web page on every device; make sure no phone/laptop
   is joined to the `RoArm-M3` Wi-Fi network; close `arm.py`, Arduino IDE,
   serial monitors.
3. Read "The earlier unexpected large rotation" in FIRMWARE_NOTES.md together.
4. Supervisor: hand near the power switch from now on.

### B. Power-on and connection (no motion)
5. Power on. **The firmware moves the arm to its INIT pose by itself at boot.**
   Note the version text on the arm's screen → enter it in the checklist.
6. Start the controller, open Connection, choose **USB serial**, select the
   port, Connect. Expect: "USB serial" pill, live feedback, NO motion.
7. In Diagnostics confirm feedback updates ~5 times per second and the
   kinematics check says OK. Compare x/y/z with a ruler (x ≈ 346 mm, z ≈ 223 mm
   above shoulder height at the INIT pose).
8. Tick the four **safety** items. Enable control (commissioning mode).

### C. Directions and limits (smallest steps only)
9. Settings → Operator viewpoint: choose where the operator sits.
10. Press each arrow once (2 mm). Check the gripper moves in the direction its
    label says *from the operator's seat*. Repeat for Raise/Lower, Tilt
    up/down, Rotate clockwise/counter-clockwise, gripper small open/close. If a
    direction is wrong, change the viewpoint or the tilt/roll sign, re-test,
    then mark the section verified.
11. Jog each joint slowly toward its limits (0.5° steps during commissioning) and record where it
    would touch the table, mount or cables. Enter the limits with a margin;
    mark verified.
12. Lower the gripper in 2 mm steps until it is ~1 cm above the table; read z.
    Set `z_min` at or above that. Measure and enter x/y bounds that keep the
    arm over the table and away from people; mark verified.
13. Confirm open, grip and closed gripper values with and without a test
    object (grip must not crush a paper cup); mark verified.
14. Review servo speed/acceleration (defaults: 150 steps/s ≈ 13°/s joints,
    300 steps/s gripper); mark verified.
15. Tick the remaining items. The commissioning banner disappears and normal
    step sizes, saved positions and INIT become available.

### D. Behaviour checks (record results in FIRMWARE_NOTES.md)
16. Press STOP during a 20 mm step: note how far the arm still travels.
17. Unplug USB during a step: expect FAULT banner, control off, arm holds its
    last goal. Reconnect: expect no motion.
18. Kill the server (Ctrl-C) during a step: expect no motion afterwards.
19. Optional: verify HTTP feedback by connecting over Wi-Fi *after* serial
    checks, comparing feedback at 3+ poses with serial values; only then mark
    "HTTP feedback verified".
20. Optional: test "STOP also sends hold" if you plan to use it.

Anything unexpected: power off, write down what happened, and do not resume
until it is understood.

## Supervised hardware testing checklist (for each session)

- [ ] Supervisor present, hand near power switch
- [ ] Workspace clear; only the test objects present
- [ ] Manufacturer page closed everywhere; no other device on the arm's Wi-Fi; no other serial program
- [ ] Connected via USB serial; feedback fresh; kinematics check OK
- [ ] Commissioning complete (no "Commissioning mode" banner) — or deliberately in commissioning mode
- [ ] STOP tested once at the start of the session (press, observe latch, acknowledge)
- [ ] Participant knows the arm will only move when the operator presses a control
- [ ] After the session: disable control, disconnect, power off
