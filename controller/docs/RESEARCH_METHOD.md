# Research method and interaction design rationale

## From autonomous retrieval to Wizard of Oz

The project started as autonomous object retrieval for people with limited
upper-limb mobility: YOLO detected cups, bottles and remotes, a homography
mapped camera pixels to arm coordinates, and the arm picked the chosen object
and dropped it in a tray (`pick_and_place.py`, see
[docs/legacy_pick_and_place.md](../../docs/legacy_pick_and_place.md)).

After implementation and testing we narrowed the scope. Reliable autonomous
grasping needed more calibration accuracy, perception robustness and safety
assurance than a practicum allows, and it would have made the *interaction*
— the focus of an HCI study — depend on unreliable automation.

We now combine two things:

1. **Wizard of Oz (WoZ).** A researcher (the "wizard") operates the arm while
   the participant experiences an assistive robot that responds to their
   requests. This lets us study how people want to request, supervise and
   correct robotic help, without waiting for autonomy to work.
2. **An accessible direct-control interface** (this controller) that makes the
   wizard's job reliable and repeatable, and that we can also evaluate as a
   direct-control interface for participants.

Camera detections remain available as a display aid for the researcher only;
they are never connected to arm motion.

## Why the manufacturer interface was hard to use

Two computer-science students struggled to operate the arm with the built-in
page at `192.168.4.1`. Observed and structural problems:

| Problem | Example |
|---|---|
| Robot-centric, abbreviated labels | `BL/BR`, `SD/SU`, `W+ DG / W- UG`, `G+ DG`; "DG/UG" is never explained |
| Two parallel mental models on one screen | ANGLECTRL (joints) and COORDCTRL (X/Y/Z/T/R/G) side by side with similar buttons |
| Directions relative to the robot, not the user | "X+" means *away from the base*, which may be toward or away from the operator depending on seating |
| Press-and-hold continuous motion | movement continues until the button release reaches the arm; overshoot is common and a lost release keeps the joint moving (see FIRMWARE_NOTES.md) |
| No feedback about what will happen or what happened | no current/target position, no indication whether a command was received or completed |
| Dangerous controls next to ordinary ones | torque off, dynamic adaptation, mission editor, raw JSON, servo calibration on the same page |
| Accessibility | small targets, no keyboard operation, no focus indication, colour-only cues, no screen-reader support |
| No support for repeatable studies | no saved positions, no logging, no session structure |

## How the redesign responds

| Principle | Implementation |
|---|---|
| **Task-level default, joint-level on demand** | Primary control is "move the gripper" (Cartesian); joints are in a collapsed "advanced" section |
| **Operator-relative language** | Forward/back/left/right from *your* seat (configurable viewpoint), Raise/Lower separated from movement across the table, plain-language hints on every button |
| **Discrete, bounded steps** instead of press-and-hold | One press = one step of a visible size (fine/normal presets). Optional hold-to-repeat is still a chain of individually validated steps that stops on release |
| **Visibility of system status** | Connection, mode (simulation/hardware), control state, latched stop/fault banners, current vs requested position, history with "sent" vs "reached (confirmed by feedback)" |
| **Error prevention & recovery** | Limits, workspace, step caps, commissioning mode, explanations for every disabled control, explicit acknowledgement after stop/fault, no undo-by-homing |
| **Honest feedback** | Every visualization is labelled measured / simulated / stale; "reached" only from feedback, never from a reply |
| **Separation of dangerous functions** | Torque, PID, calibration, Wi-Fi and raw JSON are not exposed; diagnostics are read-only |
| **Accessibility** | Large targets (≥ 44 px), full keyboard operation with single-key shortcuts, visible focus, live-region announcements and optional speech, text size up to 150 %, high contrast, reduced motion, simplified layout, no dragging or chorded keys |
| **Research support** | Sessions, anonymous participant IDs, conditions, tasks with outcomes, notes and difficulties, automatic command logging, CSV export, saved positions |

We do **not** claim formal accessibility conformance (e.g. WCAG 2.2 AA). The
interface was built with those criteria in mind and has automated checks for
names, keyboard behaviour and focus handling, but it has not been evaluated
with assistive-technology users or audited.

## Running a session

1. Before participants arrive: run the per-session hardware checklist in
   [SAFETY.md](SAFETY.md). Pre-position the arm and save the poses you will
   reuse (e.g. "Observation pose", "Tray approach").
2. **Research session** tab → enter an anonymous participant code (e.g. `P07`),
   choose the condition, enter your initials → *Start session*.
3. For each task: type a short label → *Start task*. Operate the arm. Log
   observations with *Log note* and problems the participant experiences with
   *Log difficulty*. Record what physically happened with *Success*,
   *Partial*, *Failure* or *Abandoned* (+ optional notes).
4. *End session*. Export **Events** and **Tasks** CSV from the same tab.

Suggested conditions are editable in Settings → Research.

### Consent and privacy

* Use anonymous codes only; keep the code-to-person key outside this app.
* The controller never records video or audio. The camera preview is live
  only. A screenshot is saved only when someone presses the screenshot button
  (file name includes the session ID); obtain consent before capturing images
  that show participants.

## Data dictionary

Files live in `controller/data/sessions/<session_id>/`: `session.json`
(metadata and tasks) and `events.jsonl` (append-only event log, one JSON
object per line, written as events happen).

### `<session_id>_events.csv`

| Column | Meaning |
|---|---|
| `timestamp` | Local ISO time of the event |
| `elapsed_s` | Seconds since the session started |
| `session_id`, `participant_id`, `condition` | Session context |
| `task_id`, `task_label` | Active task (blank between tasks) |
| `event_type` | `session_started`, `task_started`, `command`, `movement_result`, `stop`, `fault`, `connection_error`, `connected`, `disconnected`, `control_enabled`, `control_disabled`, `latch_cleared`, `preset_saved`, `screenshot`, `researcher_note`, `researcher_difficulty`, `task_ended`, `session_ended` |
| `command_id` | Links a `command` row to its `movement_result` row |
| `command_category` | `cartesian`, `joint`, `orientation`, `gripper`, `preset`, `init`, `stop` |
| `control_method` | `button`, `keyboard`, `hold_repeat`, `preset`, `dialog` |
| `requested_movement` | Human-readable request, e.g. `Move forward 10 mm` |
| `outcome` | For `command`: `sent`, `rejected`, `failed`. For `movement_result`: `reached` (confirmed by feedback), `not_confirmed`, `stopped`, `fault`, `failed`, `disconnected`. For tasks: the researcher's outcome |
| `mode` | `hardware` or `simulation` — **filter on this**; simulated and physical outcomes must not be pooled |
| `transport` | `serial`, `http`, `simulation` |
| `detail` | Sent JSON, refusal reason, note text, etc. |

### `<session_id>_tasks.csv`

| Column | Meaning |
|---|---|
| `task_id`, `task_label`, `started_at`, `ended_at`, `duration_s` | Task timing (completion time = `duration_s`) |
| `outcome` | Researcher-recorded: success / partial / failure / abandoned |
| `interactions` | Operator commands sent or refused, plus stop presses, during the task |
| `stop_events`, `errors` | Counts during the task |
| `physical_commands`, `simulated_commands` | Commands actually transmitted, by mode |
| `notes`, `difficulties` | Researcher text (difficulties joined with ` | `) |

Cells that would start with `=`, `+`, `-` or `@` (other than numbers) are
prefixed with `'` so spreadsheets do not execute them as formulas.

Example analysis (Python):

```python
import pandas as pd
ev = pd.read_csv("S20261204-101500-ab12_events.csv")
physical = ev[ev["mode"] == "hardware"]
per_task = physical[physical.event_type == "command"].groupby("task_id").size()
```
