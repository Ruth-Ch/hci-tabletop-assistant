# RoArm-M3 protocol and firmware notes

This file records what the controller assumes about the arm, **where each
assumption came from**, and whether it has been checked on our physical
RoArm-M3-Pro. Update the "On our arm" column as you commission the hardware.

## Sources reviewed (December 2026)

| Source | What it gave us |
|---|---|
| Public firmware source, `github.com/EffectsMachine/roarm-m3` (`json_cmd.h`, `uart_ctrl.h`, `RoArm-M3_module.h`, `RoArm-M3_config.h`, `http_server.h`, `m3_web_page.h`) | Exact command dispatch, units, joint frames, kinematics, what "emergency stop" does, how the manufacturer web page moves the arm |
| Official Python SDK, `github.com/waveshareteam/waveshare_roarm_sdk` (`roarm_sdk/*.py`, `doc/roarm_m3_en.md`) | Serial framing, joint ranges, "HTTP is control-only" statement, speed/acc units |
| Waveshare wiki pages (RoArm-M3, JSON Command Meaning, Python HTTP) | **Could not be read**: the site returned a bot-verification page to automated tools. Re-check them in a normal browser and note any differences here. |
| Our earlier code and measurements (`arm.py`, `config.py`) | Baud rate 115200, gripper open ≈ 1.09 rad, empty-closed ≈ 3.13 rad, provisional grip 2.9 rad |

> **The firmware installed on our arm has not been identified.** The public
> source prints "RoArm-M2 version 0.84" on boot, so it may not be the same
> build. Record the version shown on the arm's screen at power-on in the
> commissioning checklist. Everything marked "source" below must still be
> confirmed on the real arm.

## Commands this application sends

The backend allow-lists these and nothing else (`backend/protocol.py`,
`guard()`). Every transport runs the guard before transmitting.

| Command | Meaning (from firmware source) | How we use it | On our arm |
|---|---|---|---|
| `{"T":105}` | Read servo positions, compute FK, reply with a `T:1051` object | Polled 5×/s for telemetry | Read-only diagnostic previously returned a reply over USB (`arm.py --where`). Fields not yet re-checked. |
| `{"T":101,"joint":j,"rad":r,"spd":s,"acc":a}` | Move one joint to an absolute angle. Joints: 1 base, 2 shoulder, 3 elbow, 4 wrist, 5 roll, 6 gripper. `spd` steps/s, `acc` ×100 steps/s². **Non-blocking.** | Joint jog, wrist tilt/rotate | Untested |
| `{"T":102,"base":…,"shoulder":…,"elbow":…,"wrist":…,"roll":…,"hand":…,"spd":s,"acc":a}` | All joints to absolute angles, same speed limit. Non-blocking. | Arrow (Cartesian) steps via our own IK, saved-position moves, optional hold-on-stop | Untested |
| `{"T":106,"cmd":r,"spd":s,"acc":a}` | Gripper to absolute angle (same firmware function as T:101 joint 6) | Gripper open / grip / small steps | Previously used with `spd:0,acc:0` (unlimited speed) — see below |
| `{"T":100}` | Firmware INIT routine (see "INIT") | Behind a confirmation dialog, only after full commissioning | Used before via `arm.py home` |

`spd` and `acc` are never 0: for the ST-series bus servos 0 means *no limit*
(SDK convention; the firmware passes the value straight to `WritePosEx`).
The application caps speed at 600 steps/s, the firmware's own INIT speed.

### Units and frames (source)

* Radians everywhere, 4096 servo steps per revolution.
* Command and feedback joint frames are consistent: the firmware's
  `calculateRadByFeedback` is the inverse of the per-joint command functions.
* Positive directions (firmware comments): base + → arm turns to its **left**;
  shoulder + → leans **forward/down**; elbow + → bends **down**; wrist + →
  tilts **down** ("W+ DG" on the manufacturer page). Roll direction not stated.
* Firmware clamps: base ±π, shoulder ±π/2, elbow servo position 512–2960
  (≈ −0.785 … 2.970 rad), wrist ±π/2, roll ±π, gripper 700–2596 counts
  (≈ 1.074 … 3.98 rad). The SDK documents a narrower elbow range (0 … π).
  Defaults in Settings use the intersection and are marked **unverified**.
* Cartesian frame: +x forward from the base, +y to the arm's left, +z up, mm.
  **z = 0 is the shoulder-axis height, not the table.** INIT pose is
  x ≈ 346.2, y = 0, z ≈ 223.1.
* `T:1051` reply fields: `x y z` (mm), `tit` (end-effector pitch, rad, same
  frame as the `t` argument of T:104), `b s e t r g` (joint radians),
  `tB tS tE tT tR tG` (servo load).

### Kinematics

`backend/kinematics.py` is a line-by-line port of the firmware FK
(`RoArmM3_computePosbyJointRad`) and IK (`RoArmM3_baseCoordinateCtrl`,
`simpleLinkageIkRad`) with the firmware link lengths. Tests confirm FK(IK(p)) = p.
At runtime the backend compares **our** FK of the measured joints with the x/y/z
the firmware reports; if they differ by more than 3 mm (e.g. different firmware
or end-effector constants) Cartesian moves and saved positions are disabled
automatically, while joint controls keep working.

One firmware quirk is handled deliberately: when a requested point would put
the wrist centre on or behind the base axis, the firmware silently clamps it
and moves somewhere else. Our IK reports such points as unreachable instead.

## Commands deliberately NOT used

| Command | Why |
|---|---|
| `T:0` "emergency stop" | In the source this **releases torque on every servo for 10 seconds, then re-enables it** (`emergencyStopProcessing`). The arm drops. It also blocks the firmware loop for those 10 s. It is not a hold-in-place stop. |
| JSON without `"T"` / malformed HTTP JSON | The firmware reads a missing `T` as **0**, i.e. the torque-release above. Our guard rejects any command without an integer `T`, and HTTP payloads are URL-encoded. |
| `T:999` | Clears `RoArmM3_emergencyStopFlag`, which nothing else in the reviewed source reads. |
| `T:1041` direct Cartesian | Writes goals with speed 0 → **unlimited servo speed** for whatever distance is requested. |
| `T:104` Cartesian goal (used by the old `arm.py`) | Blocks the firmware until finished (no further commands, including feedback, are processed). Interpolates from hidden state: roll starts from a stored `lastR` that joint commands do not update, so after any roll change the wrist can **snap back to the old roll at full speed** before interpolating. `spd:0` would never terminate. |
| `T:123` continuous move | Starts motion that only ends when a separate stop message arrives (see the rotation incident below). |
| `T:210` torque off / on | Arm drops when torque is off. |
| `T:112` dynamic adaptation, `T:107/108/109` torque & PID, `T:5xx` servo ID/middle/PID, `T:4xx` Wi-Fi, `T:6xx` reboot/NVS, mission and file commands | Configuration that could change or brick the arm; not part of a research controller. There is no raw command console. |

## INIT (T:100) in the reviewed source

`RoArmM3_moveInit` moves base, shoulder, elbow, wrist, roll and gripper to their
middle positions **one after another at 600 steps/s**, temporarily releases the
driven shoulder servo, **re-zeroes it with `CalibrationOfs`** (an EEPROM
offset write), and — if a servo stops responding while it waits — **turns
torque off on all servos**. It is blocking (feedback stops during it). The
firmware also runs INIT plus a T:104 move automatically on every boot, so a
reset of the ESP32 moves the arm. Opening the USB port with DTR/RTS low (as the
SDK and our transport do) avoids that reset on the boards we know of; confirm
on ours.

## Serial vs HTTP

| | USB serial | Wi-Fi HTTP (`GET /js?json=…`) |
|---|---|---|
| Framing | newline-terminated JSON, 115200 baud | URL-encoded JSON in the query |
| Feedback | `T:1051` lines; the source default `InfoPrint = 2` also streams one per loop | The source returns `jsonInfoHttp`, which for T:105 is the `T:1051` object. **The SDK says HTTP is control-only.** Replies to other commands may contain an older feedback copy — we never treat those as telemetry. |
| Concurrency | single stream | the ESP32 web server handles one request at a time; blocking commands time out |
| Trust in this app | trusted | **untrusted until** compared with serial readings and marked verified in Settings; until then control cannot be enabled over HTTP |

An HTTP 200 reply only means the web server received the request. Neither link
acknowledges physical motion; the controller only reports "reached" when later
feedback matches the target.

## The earlier "unexpected large rotation" — hypotheses from the source

The cause has not been established. The source suggests several mechanisms,
any of which would explain a joint turning far beyond what was intended:

1. **Lost release event on the manufacturer page.** Every ANGLECTRL/COORDCTRL
   button sends `T:123 … cmd:1` on `mousedown`/`touchstart` and only stops on
   `mouseup`/`touchend` **on the same button**. Sliding the pointer off the
   button before releasing, a dropped Wi-Fi request, or a second device
   leaves the joint moving every 10 ms until it reaches its limit (±180° for
   the base). In Cartesian mode there is no limit check at all until IK fails.
2. **Two controllers at once.** The web page, a phone, `arm.py` and this
   application can all talk to the arm simultaneously; the firmware accepts
   all of them. Each sends absolute goals, so they fight.
3. **Stale roll in T:104** (above): a Cartesian move after a roll change first
   jumps the roll at full speed.
4. **ESP32 reset**: any reset (power dip, a serial program toggling DTR/RTS)
   runs INIT and a boot move.
5. **T:0 from malformed JSON**: the arm would drop for 10 s and then re-assert
   its last goal positions.

The controller mitigates 1–3 and 5 by design (no continuous motion, one
command source in-app, joint commands instead of T:104, strict guard). It
cannot prevent another device from controlling the arm (2) or a reset (4):
the commissioning checklist requires other controllers to be disconnected.

## Issues found in the earlier scripts (not changed — legacy)

| File | Issue |
|---|---|
| `arm.py` `gripper()` | Sends `spd:0, acc:0` = unlimited servo speed. |
| `arm.py` `move_to()` | Uses blocking `T:104` with `t = WRIST_DOWN = 1.57` (unverified; in the firmware frame t = π/2 does point the tool straight down, but this was never checked on our arm) and `r:0`, which resets roll and can trigger the stale-roll jump. |
| `arm.py` `where()` | Clears the input buffer, then takes the first `T:1051` line — with streaming feedback that may be a line from just before a move finished. "Answer = move done" only holds for blocking T:104. |
| `arm.py` CLI | `raw {...}` sends any JSON (including T:0 / T:210) without validation. `limp` turns torque off. |
| `pick_and_place.py` (removed) | Called `arm.home()` in `finally`, i.e. **moved the arm on shutdown, Ctrl-C and errors**, and after a Space "stop". Space was only checked between blocking steps. |
| `calibrate.py` (removed) | Turned torque off (`motors_off`) for hand-guiding; homed the arm at the end of calibration and test. |
| `config.py` (old version) | Gripper comment said "1.08 fully open, 3.14 fully closed"; the firmware clamp is 1.074–3.98 rad and our measured empty-closed value is 3.13. Corrected in the trimmed file. |

Only `arm.py` and `config.py` remain in the repository, as a diagnostic tool.
`arm.py` must never run while the controller is connected, and its unsafe
behaviours above should be understood before use.
