"""
arm.py
Talks to the Waveshare RoArm-M3-Pro over the USB cable.

The arm understands short text messages in JSON format, one per line.
"T" says which command it is. For example:
    {"T":100}                         go to the starting (home) pose
    {"T":104,"x":..,"y":..,"z":..}    move the gripper tip to a point (mm)
    {"T":106,"cmd":2.9}               open or close the gripper
    {"T":105}                         ask the arm where it is right now
    {"T":210,"cmd":0}                 turn the motors off (arm goes limp!)

Run this file by itself to control the arm by typing:
    python arm.py
"""

import argparse
import json
import time

import serial
import serial.tools.list_ports

import config


def find_arm_port():
    """Look through the USB ports and guess which one is the arm."""
    ports = list(serial.tools.list_ports.comports())
    hints = ["usbserial", "wchusbserial", "cp210", "ch34", "ch910", "usb serial", "uart"]
    for port in ports:
        text = f"{port.device} {port.description}".lower()
        if any(hint in text for hint in hints):
            return port.device

    print("Could not guess the arm's port. Ports found:")
    for port in ports:
        print("  ", port.device, "-", port.description)
    raise RuntimeError(
        "Set SERIAL_PORT in config.py to the arm's port. "
        "If no port appears at all, install the serial driver from the RoArm-M3 wiki."
    )


class Arm:
    def __init__(self, port=None):
        port = port or config.SERIAL_PORT or find_arm_port()
        print(f"Connecting to arm on {port} ...")

        self.serial = serial.Serial()
        self.serial.port = port
        self.serial.baudrate = config.BAUD_RATE
        self.serial.timeout = 0.2
        # Waveshare's own example turns these off so the arm's board
        # does not restart when we connect.
        self.serial.rts = False
        self.serial.dtr = False
        self.serial.open()

        time.sleep(2)  # give the board a moment
        self.serial.reset_input_buffer()
        print("Connected.")

    # ----- low level -----

    def send(self, command):
        """Send one command (a Python dict) to the arm."""
        line = json.dumps(command) + "\n"
        self.serial.write(line.encode("utf-8"))

    def read_reply(self, wanted_type, timeout=15, diagnostic=False):
        """Wait for a reply from the arm whose "T" matches wanted_type."""
        end_time = time.monotonic() + timeout
        last_line = None
        while time.monotonic() < end_time:
            raw = self.serial.readline().decode("utf-8", errors="ignore").strip()
            if raw:
                last_line = raw
            if not raw.startswith("{"):
                continue
            try:
                data = json.loads(raw)
            except json.JSONDecodeError:
                continue
            if isinstance(data, dict) and data.get("T") == wanted_type:
                return data
        if diagnostic:
            if last_line is None:
                print("No nonempty serial line received from the arm over USB.")
            else:
                print(f"Expected reply T={wanted_type}. Last serial line: {last_line!r}")
        return None

    # ----- simple actions -----

    def where(self, timeout=15, diagnostic=False):
        """
        Ask the arm for its current position.
        Returns a dict with x, y, z in mm (and joint angles), or None.

        Note: the arm finishes its current move before it answers,
        so this also works as "wait until the move is done".
        """
        self.serial.reset_input_buffer()
        self.send({"T": 105})
        return self.read_reply(1051, timeout, diagnostic)

    def wait_until_still(self):
        """Wait for the current move to finish."""
        self.where(timeout=20)

    def home(self):
        """Go to the starting pose."""
        self.send({"T": 100})
        self.wait_until_still()

    def move_to(self, x, y, z, gripper=None, speed=None):
        """
        Move the gripper tip to (x, y, z) in mm, with the gripper pointing down.
        x = forward from the arm, y = to the arm's left, z = up.
        """
        if gripper is None:
            gripper = config.GRIPPER_OPEN
        self.send({
            "T": 104,
            "x": round(x, 1),
            "y": round(y, 1),
            "z": round(z, 1),
            "t": config.WRIST_DOWN,
            "r": 0,
            "g": gripper,
            "spd": speed or config.ARM_SPEED,
        })
        self.wait_until_still()

    def gripper(self, value):
        """Set the gripper. 1.08 = fully open, 3.14 = fully closed."""
        value = max(1.08, min(3.14, value))
        self.send({"T": 106, "cmd": value, "spd": 0, "acc": 0})
        time.sleep(0.8)

    def open_gripper(self):
        self.gripper(config.GRIPPER_OPEN)

    def close_gripper(self):
        self.gripper(config.GRIPPER_CLOSED)

    def motors_off(self):
        """Arm goes LIMP. Hold it before calling this."""
        self.send({"T": 210, "cmd": 0})

    def motors_on(self):
        self.send({"T": 210, "cmd": 1})

    def close(self):
        self.serial.close()


HELP = """
Commands you can type:
  home              go to the starting pose
  where             print where the gripper tip is (x, y, z in mm)
  move X Y Z        move the tip to a point, gripper pointing down
                    example:  move 250 0 120
  open / close      open or close the gripper
  grip VALUE        set the gripper to any value from 1.08 to 3.14
  limp              motors OFF (HOLD THE ARM FIRST, it will drop)
  stiff             motors back ON
  raw {...}         send any JSON command, example:  raw {"T":100}
  quit              exit
"""


def main():
    parser = argparse.ArgumentParser(description="Control the arm over USB.")
    parser.add_argument("--where", action="store_true", help="Read position once and exit.")
    args = parser.parse_args()

    arm = Arm()
    if args.where:
        try:
            pos = arm.where(timeout=5, diagnostic=True)
            if pos is None:
                return 1
            print(json.dumps(pos))
            return 0
        finally:
            arm.close()

    print(HELP)
    try:
        while True:
            words = input("arm> ").strip().split()
            if not words:
                continue
            cmd = words[0].lower()

            if cmd in ("quit", "exit", "q"):
                break
            elif cmd == "help":
                print(HELP)
            elif cmd == "home":
                arm.home()
            elif cmd == "where":
                pos = arm.where(diagnostic=True)
                if pos:
                    print(f"x={pos['x']:.0f}  y={pos['y']:.0f}  z={pos['z']:.0f}  (mm)")
                else:
                    print("No answer from the arm.")
            elif cmd == "move" and len(words) == 4:
                x, y, z = (float(w) for w in words[1:])
                arm.move_to(x, y, z)
            elif cmd == "open":
                arm.open_gripper()
            elif cmd == "close":
                arm.close_gripper()
            elif cmd == "grip" and len(words) == 2:
                arm.gripper(float(words[1]))
            elif cmd == "limp":
                arm.motors_off()
                print("Motors off. Move the arm by hand. Type 'stiff' when done.")
            elif cmd == "stiff":
                arm.motors_on()
            elif cmd == "raw":
                arm.send(json.loads(" ".join(words[1:])))
            else:
                print("Did not understand. Type 'help'.")
    finally:
        arm.close()


if __name__ == "__main__":
    raise SystemExit(main())
