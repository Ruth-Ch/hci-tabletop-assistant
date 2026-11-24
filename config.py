"""
config.py
All the settings for the tabletop assistant live here.
Change numbers in this file, not inside the other scripts.
"""

# ---------- Camera ----------
# Which camera to use. 0 is usually the laptop's built-in camera,
# 1 is usually the USB webcam (the NexiGo). Try the other number if the
# wrong camera opens.
CAMERA_INDEX = 0

# ---------- Object detection ----------
# The YOLO model file. "yolo11n.pt" is the small pretrained model that
# downloads by itself. After you train your own model, put its path here,
# for example "runs/detect/train/weights/best.pt".
MODEL_PATH = "yolo11n.pt"

# Only these object names are offered to the user. They must match the
# names the model uses. The pretrained model already knows these three.
TARGET_OBJECTS = ["cup", "bottle", "remote"]

# Detections below SHOW_CONFIDENCE are ignored completely.
# Detections between SHOW_CONFIDENCE and SURE_CONFIDENCE are shown in orange
# as "not sure", and the user has to confirm twice.
SHOW_CONFIDENCE = 0.25
SURE_CONFIDENCE = 0.60

# ---------- Robot arm connection ----------
# Leave as None to find the arm's USB port automatically.
# On a Mac it looks like "/dev/cu.usbserial-0001" or "/dev/cu.wchusbserial10".
# On Windows it looks like "COM3".
SERIAL_PORT = None
BAUD_RATE = 115200

# ---------- Arm movement (all distances in millimeters) ----------
# How fast the arm moves. Small number = slow and safe. Start low.
ARM_SPEED = 0.15

# Gripper values in radians. The arm accepts 1.08 (fully open) to 3.14
# (fully closed). Test these in Step 1 of the README and update them.
GRIPPER_OPEN = 1.09
GRIPPER_CLOSED = 2.9

# Wrist angle in radians. 0 means the gripper points straight forward.
# We want it pointing straight DOWN at the table. 1.57 should do that.
# If the wrist points UP instead, change this to -1.57.
WRIST_DOWN = 1.57

# Height above the table the arm travels at, so it never drags objects.
HOVER_HEIGHT = 80

# How far above the table the gripper tip stops when grabbing.
# Raise it if the gripper hits the table, lower it if it grabs too high.
GRAB_HEIGHT = 15

# Where the drop-off tray is, in the arm's own coordinates.
# X points forward from the arm, Y points to the arm's LEFT.
# Find these numbers with:  python arm.py  then type  where
TRAY_X = 150
TRAY_Y = -200

# ---------- Files ----------
CALIBRATION_FILE = "calibration.json"
TRIALS_FILE = "trials.csv"
