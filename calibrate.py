"""
calibrate.py
Teaches the program how a spot in the camera picture matches a spot
the arm can reach.

How it works:
  1. You put 4 small marks (tape X's) on the table.
  2. You click each mark in the camera picture.  -> 4 points in PIXELS
  3. You guide the arm's tip onto each mark.     -> 4 points in MILLIMETERS
  4. OpenCV works out the math that turns any pixel into millimeters
     (a "homography") and we save it to calibration.json.

After this, the marks can be removed. Redo this only if the camera or the
arm moves.

Usage:
    python calibrate.py          do the calibration
    python calibrate.py --test   click anywhere in the picture and the
                                 arm hovers over that spot
"""

import json
import sys

import cv2
import numpy as np

import config
from arm import Arm

WINDOW = "Calibration"


def open_camera():
    camera = cv2.VideoCapture(config.CAMERA_INDEX)
    if not camera.isOpened():
        raise RuntimeError("Camera did not open. Try another CAMERA_INDEX in config.py.")
    return camera


def pixel_to_arm(pixel_x, pixel_y, matrix):
    """Turn one camera pixel into arm coordinates (mm) using the saved math."""
    point = np.array([[[pixel_x, pixel_y]]], dtype=np.float32)
    arm_point = cv2.perspectiveTransform(point, matrix)
    return float(arm_point[0][0][0]), float(arm_point[0][0][1])


def load_calibration():
    with open(config.CALIBRATION_FILE) as f:
        data = json.load(f)
    data["matrix"] = np.array(data["matrix"], dtype=np.float32)
    return data


def click_four_marks(camera):
    """Show the camera and let the user click the 4 marks in order."""
    clicks = []

    def on_mouse(event, x, y, flags, param):
        if event == cv2.EVENT_LBUTTONDOWN and len(clicks) < 4:
            clicks.append((x, y))
            print(f"  Mark {len(clicks)} clicked at pixel ({x}, {y})")

    cv2.namedWindow(WINDOW)
    cv2.setMouseCallback(WINDOW, on_mouse)
    print("\nClick the 4 marks in order (1, 2, 3, 4). Press R to redo, Enter when done.")

    while True:
        ok, frame = camera.read()
        if not ok:
            continue
        for i, (x, y) in enumerate(clicks):
            cv2.circle(frame, (x, y), 8, (0, 255, 0), 2)
            cv2.putText(frame, str(i + 1), (x + 10, y - 10),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.9, (0, 255, 0), 2)
        cv2.putText(frame, f"Clicked {len(clicks)}/4   R = redo   Enter = done",
                    (10, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2)
        cv2.imshow(WINDOW, frame)

        key = cv2.waitKey(1) & 0xFF
        if key == ord("r"):
            clicks.clear()
        if key in (13, 10) and len(clicks) == 4:
            break

    cv2.destroyWindow(WINDOW)
    cv2.waitKey(1)
    return clicks


def touch_four_marks(arm):
    """Have the user guide the arm tip onto each mark and record where it is."""
    points = []
    print("\nNow we record where each mark is for the ARM.")
    print("The motors will turn off so you can move the arm by hand.")
    input("HOLD THE ARM with one hand, then press Enter ... ")
    arm.motors_off()

    for i in range(4):
        print(f"\nMark {i + 1}: point the gripper straight DOWN and rest its tip on the mark.")
        input("Press Enter when the tip is on the mark ... ")
        pos = arm.where(timeout=3)
        if pos:
            print(f"  Arm says: x={pos['x']:.0f}  y={pos['y']:.0f}  z={pos['z']:.0f}")
            points.append((pos["x"], pos["y"], pos["z"]))
        else:
            print("  The arm did not answer. Type the numbers from the web app instead.")
            x, y, z = (float(v) for v in input("  x y z: ").split())
            points.append((x, y, z))

    input("\nHOLD THE ARM again, then press Enter to turn the motors back on ... ")
    arm.motors_on()
    return points


def calibrate():
    camera = open_camera()
    pixel_points = click_four_marks(camera)
    camera.release()

    arm = Arm()
    arm_points = touch_four_marks(arm)

    # The math: find the "homography" that maps the 4 pixels onto the 4 arm points.
    src = np.array(pixel_points, dtype=np.float32)
    dst = np.array([(x, y) for x, y, _ in arm_points], dtype=np.float32)
    matrix, _ = cv2.findHomography(src, dst)

    # The table height is the average height of the 4 touches.
    table_z = float(np.mean([z for _, _, z in arm_points]))

    with open(config.CALIBRATION_FILE, "w") as f:
        json.dump({
            "matrix": matrix.tolist(),
            "table_z": table_z,
            "pixel_points": pixel_points,
            "arm_points": arm_points,
        }, f, indent=2)

    print(f"\nSaved {config.CALIBRATION_FILE}. Table height is z = {table_z:.0f} mm.")
    print("Going home. Next, run:  python calibrate.py --test")
    arm.home()
    arm.close()


def test():
    """Click anywhere in the picture. The arm hovers above that spot."""
    calib = load_calibration()
    hover_z = calib["table_z"] + config.HOVER_HEIGHT
    arm = Arm()
    arm.home()
    camera = open_camera()
    clicked = []

    def on_mouse(event, x, y, flags, param):
        if event == cv2.EVENT_LBUTTONDOWN:
            clicked.append((x, y))

    cv2.namedWindow(WINDOW)
    cv2.setMouseCallback(WINDOW, on_mouse)
    print("Click a spot on the table. The arm hovers over it. Q to quit.")

    while True:
        ok, frame = camera.read()
        if ok:
            cv2.putText(frame, "Click a spot. Q = quit", (10, 30),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2)
            cv2.imshow(WINDOW, frame)
        key = cv2.waitKey(1) & 0xFF
        if key == ord("q"):
            break
        if clicked:
            px, py = clicked.pop()
            x, y = pixel_to_arm(px, py, calib["matrix"])
            print(f"Pixel ({px}, {py}) -> arm x={x:.0f} y={y:.0f}")
            arm.move_to(x, y, hover_z)

    camera.release()
    cv2.destroyAllWindows()
    arm.home()
    arm.close()


if __name__ == "__main__":
    if "--test" in sys.argv:
        test()
    else:
        calibrate()
