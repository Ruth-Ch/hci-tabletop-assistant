"""
pick_and_place.py
The full first version of the tabletop assistant.

What happens:
  1. The camera looks at the table and YOLO finds the objects.
  2. Each object gets a number on screen. Green = sure, orange = not sure.
  3. The user presses the object's number, then Y to confirm (N to cancel).
     "Not sure" objects need a second Y.
  4. The arm picks the object up and drops it in the tray.
  5. The user presses Y or N to say whether it worked. This is saved in
     trials.csv so you can measure your success rate.

Keys:
  1-9    choose an object
  Y / N  confirm / cancel (and "did it work?")
  Space  STOP: the arm stops after the step it is doing and goes home
  Q      quit

Safety: the arm finishes each single move before it can react to a key.
The real emergency stop is the arm's power switch. Keep a hand near it.

Usage:
    python pick_and_place.py
"""

import csv
import os
import platform
import subprocess
import time
from datetime import datetime

import cv2
from ultralytics import YOLO

import config
from arm import Arm
from calibrate import load_calibration, pixel_to_arm

WINDOW = "Tabletop assistant"
GREEN = (0, 200, 0)
ORANGE = (0, 165, 255)
WHITE = (255, 255, 255)


def speak(text):
    """Say a message out loud (Mac only) and print it."""
    print(">>", text)
    if platform.system() == "Darwin":
        subprocess.Popen(["say", text])


def find_objects(model, frame):
    """Run YOLO on one frame. Return a list of the target objects it found."""
    result = model.predict(frame, conf=config.SHOW_CONFIDENCE, verbose=False)[0]
    found = []
    for box in result.boxes:
        name = model.names[int(box.cls)]
        if name not in config.TARGET_OBJECTS:
            continue
        x1, y1, x2, y2 = (int(v) for v in box.xyxy[0])
        confidence = float(box.conf)
        found.append({
            "name": name,
            "confidence": confidence,
            "sure": confidence >= config.SURE_CONFIDENCE,
            "box": (x1, y1, x2, y2),
            "center": ((x1 + x2) // 2, (y1 + y2) // 2),
        })
    # Sort left to right so the numbers stay steady.
    found.sort(key=lambda obj: obj["center"][0])
    return found[:9]


def draw(frame, objects, message, chosen=None):
    """Draw boxes, numbers and a message bar on the picture."""
    for i, obj in enumerate(objects):
        color = GREEN if obj["sure"] else ORANGE
        x1, y1, x2, y2 = obj["box"]
        thickness = 4 if obj is chosen else 2
        cv2.rectangle(frame, (x1, y1), (x2, y2), color, thickness)
        label = f"{i + 1}: {obj['name']} {obj['confidence']:.0%}"
        if not obj["sure"]:
            label += " (not sure)"
        cv2.putText(frame, label, (x1, max(25, y1 - 10)),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.7, color, 2)
    cv2.rectangle(frame, (0, frame.shape[0] - 40), (frame.shape[1], frame.shape[0]), (0, 0, 0), -1)
    cv2.putText(frame, message, (10, frame.shape[0] - 12),
                cv2.FONT_HERSHEY_SIMPLEX, 0.7, WHITE, 2)
    return frame


def wait_for_key(camera, model, keys, message, chosen=None, objects=None):
    """Keep showing the camera until one of `keys` is pressed. Returns the key."""
    while True:
        ok, frame = camera.read()
        if ok:
            cv2.imshow(WINDOW, draw(frame, objects or [], message, chosen))
        key = cv2.waitKey(30) & 0xFF
        if key != 255 and chr(key).lower() in keys:
            return chr(key).lower()


def stop_pressed():
    """Check the keyboard once. True if Space was pressed."""
    return (cv2.waitKey(1) & 0xFF) == ord(" ")


def pick_and_place(arm, x, y, table_z):
    """
    The actual robot moves. Returns False if the user pressed Space.
    Each step is one move. We check for Space between steps.
    """
    hover_z = table_z + config.HOVER_HEIGHT
    grab_z = table_z + config.GRAB_HEIGHT
    open_g, closed_g = config.GRIPPER_OPEN, config.GRIPPER_CLOSED

    steps = [
        ("Opening gripper", lambda: arm.gripper(open_g)),
        ("Moving above the object", lambda: arm.move_to(x, y, hover_z, open_g)),
        ("Lowering", lambda: arm.move_to(x, y, grab_z, open_g)),
        ("Grabbing", lambda: arm.gripper(closed_g)),
        ("Lifting", lambda: arm.move_to(x, y, hover_z, closed_g)),
        ("Moving to the tray", lambda: arm.move_to(config.TRAY_X, config.TRAY_Y, hover_z, closed_g)),
        ("Letting go", lambda: arm.gripper(open_g)),
        ("Going home", arm.home),
    ]
    for name, action in steps:
        print("  ", name)
        action()
        if stop_pressed():
            speak("Stopped.")
            arm.home()
            return False
    return True


def log_trial(obj, x, y, result):
    new_file = not os.path.exists(config.TRIALS_FILE)
    with open(config.TRIALS_FILE, "a", newline="") as f:
        writer = csv.writer(f)
        if new_file:
            writer.writerow(["time", "object", "confidence", "arm_x", "arm_y", "result"])
        writer.writerow([datetime.now().isoformat(timespec="seconds"), obj["name"],
                         f"{obj['confidence']:.2f}", f"{x:.0f}", f"{y:.0f}", result])


def main():
    calib = load_calibration()
    model = YOLO(config.MODEL_PATH)
    arm = Arm()
    arm.home()
    arm.open_gripper()

    camera = cv2.VideoCapture(config.CAMERA_INDEX)
    if not camera.isOpened():
        raise RuntimeError("Camera did not open. Try another CAMERA_INDEX in config.py.")

    speak("Ready. Press the number of the object you want.")
    try:
        while True:
            ok, frame = camera.read()
            if not ok:
                continue
            objects = find_objects(model, frame)
            cv2.imshow(WINDOW, draw(frame, objects, "Press a number to choose. Q = quit"))

            key = cv2.waitKey(1) & 0xFF
            if key == ord("q"):
                break
            if not (ord("1") <= key <= ord("9")):
                continue
            index = key - ord("1")
            if index >= len(objects):
                speak("There is no object with that number.")
                continue

            obj = objects[index]
            start = time.time()

            # --- confirm ---
            speak(f"You chose the {obj['name']}. Press Y to confirm or N to cancel.")
            answer = wait_for_key(camera, model, "yn", "Y = confirm   N = cancel",
                                  chosen=obj, objects=objects)
            if answer == "n":
                speak("Cancelled.")
                continue
            if not obj["sure"]:
                speak(f"I am not sure this is a {obj['name']}. Press Y again to go ahead.")
                answer = wait_for_key(camera, model, "yn", "NOT SURE. Y = go ahead   N = cancel",
                                      chosen=obj, objects=objects)
                if answer == "n":
                    speak("Cancelled.")
                    continue

            # --- move ---
            x, y = pixel_to_arm(*obj["center"], calib["matrix"])
            print(f"Selected and confirmed in {time.time() - start:.1f} s. "
                  f"Target: x={x:.0f} y={y:.0f} mm")
            speak(f"Moving the {obj['name']} to the tray. Press space to stop.")
            finished = pick_and_place(arm, x, y, calib["table_z"])

            # --- record result ---
            if finished:
                speak("Done. Did it work? Press Y or N.")
                answer = wait_for_key(camera, model, "yn", "Did it work?  Y / N")
                log_trial(obj, x, y, "success" if answer == "y" else "fail")
            else:
                log_trial(obj, x, y, "stopped")
    finally:
        camera.release()
        cv2.destroyAllWindows()
        arm.home()
        arm.close()


if __name__ == "__main__":
    main()
