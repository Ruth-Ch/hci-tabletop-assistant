"""
config.py
Settings for arm.py, the small USB command-line tool for the RoArm-M3-Pro.

The accessible control station in controller/ does NOT use this file; its
settings live in controller/data/robot_config.json (edit them in the app).
Never run arm.py while the control station is connected to the arm.
"""

# ---------- Robot arm connection ----------
# Leave as None to find the arm's USB port automatically.
# On a Mac it looks like "/dev/cu.usbserial-0001" or "/dev/cu.wchusbserial10".
# On Windows it looks like "COM3".
SERIAL_PORT = None
BAUD_RATE = 115200

# ---------- Arm movement ----------
# Interpolation step for the firmware's T:104 Cartesian move (small = slow).
ARM_SPEED = 0.15

# Gripper values in radians (team measurements: fully open ~1.09,
# empty-closed ~3.13; 2.9 is a provisional gripping value).
# Note: arm.py sends the gripper with spd 0 = unlimited servo speed.
GRIPPER_OPEN = 1.09
GRIPPER_CLOSED = 2.9

# T:104 "t" (tool pitch) used by `move`. In the firmware frame 1.57 points the
# tool down, but this has not been verified on our arm.
WRIST_DOWN = 1.57
