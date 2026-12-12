"""safety.py - the checking functions. no I/O in here so they're easy to test."""

from __future__ import annotations

import math

from . import kinematics, protocol

DIRECTIONS = ("forward", "backward", "left", "right", "up", "down")


class SafetyError(Exception):
    """A request was refused. ``code`` is stable for the UI and the logs."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def operator_to_robot(direction: str, step_mm: float, facing_deg: float) -> tuple[float, float, float]:
    """Convert an operator-relative direction into a robot-frame (dx, dy, dz).

    The robot frame is +x forward from the base, +y to the arm's left, +z up.
    ``facing_deg`` is the direction the operator faces in the robot's top view
    (0: operator stands behind the base looking along +x; 180: operator sits
    across the table facing the arm).
    """
    if direction not in DIRECTIONS:
        raise SafetyError("bad_direction", f"Unknown direction {direction!r}")
    if direction == "up":
        return 0.0, 0.0, step_mm
    if direction == "down":
        return 0.0, 0.0, -step_mm
    # forward = the way the operator is facing, left = forward rotated 90deg
    # counter-clockwise (seen from above, since +y is the arm's left)
    th = math.radians(facing_deg)
    fwd = (math.cos(th), math.sin(th))
    left = (-math.sin(th), math.cos(th))
    vec = {"forward": fwd, "backward": (-fwd[0], -fwd[1]),
           "left": left, "right": (-left[0], -left[1])}[direction]
    return round(vec[0] * step_mm, 6) + 0.0, round(vec[1] * step_mm, 6) + 0.0, 0.0


def check_step(value: float, allowed_max: float, unit: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise SafetyError("bad_step", "Step size must be a number")
    if value <= 0:
        raise SafetyError("bad_step", "Step size must be positive")
    if value > allowed_max:
        raise SafetyError("step_too_large", f"Step {value:g} {unit} exceeds the configured maximum {allowed_max:g} {unit}")
    return float(value)


def check_workspace(x: float, y: float, z: float, ws: dict) -> None:
    for axis, v in (("x", x), ("y", y), ("z", z)):
        lo, hi = ws[f"{axis}_min"], ws[f"{axis}_max"]
        if not lo <= v <= hi:
            raise SafetyError(
                "outside_workspace",
                f"Target {axis} = {v:.1f} mm is outside the configured workspace ({lo:g} to {hi:g} mm)")


def check_joint_limits(joints: dict[str, float], limits: dict, keys=protocol.JOINT_KEYS) -> None:
    for key in keys:
        lo, hi = limits[key]
        v = joints[key]
        if not lo - 1e-9 <= v <= hi + 1e-9:
            label = protocol.JOINT_BY_KEY[key].label
            raise SafetyError(
                "joint_limit",
                f"{label} target {math.degrees(v):.1f}° is outside its limit "
                f"({math.degrees(lo):.1f}° to {math.degrees(hi):.1f}°)")


def clamp_jog(current: float, delta: float, lo: float, hi: float) -> tuple[float, bool]:
    """Return (target, clamped). Refuses to move further past a limit."""
    target = current + delta
    if lo <= target <= hi:
        return target, False
    if delta > 0 and current >= hi - 1e-4:
        raise SafetyError("at_limit", "Already at the configured upper limit")
    if delta < 0 and current <= lo + 1e-4:
        raise SafetyError("at_limit", "Already at the configured lower limit")
    return min(hi, max(lo, target)), True


def check_joint_change(current: dict[str, float], target: dict[str, float], max_rad: float) -> None:
    for key in ("base", "shoulder", "elbow", "wrist"):
        if abs(target[key] - current[key]) > max_rad:
            raise SafetyError(
                "joint_jump",
                f"This step would turn the {protocol.JOINT_BY_KEY[key].label.lower()} by "
                f"{math.degrees(abs(target[key] - current[key])):.0f}° - refused as unexpectedly large")


def cartesian_target(current: dict[str, float], dx: float, dy: float, dz: float) -> tuple[dict[str, float], kinematics.Pose]:
    """Joint target for a small straight-line offset that keeps tilt, roll and gripper."""
    # keep the same pitch (tilt) so the gripper doesn't change angle while it slides
    pose = kinematics.forward(current)
    tx, ty, tz = pose.x + dx, pose.y + dy, pose.z + dz
    sol = kinematics.inverse(tx, ty, tz, pose.tilt)
    if sol is None:
        raise SafetyError("unreachable", "That position is outside the arm's reach")
    target = dict(current)
    target.update(sol)
    # sanity check: run FK on the answer and make sure it lands where we asked
    check = kinematics.forward(target)
    if math.dist((check.x, check.y, check.z), (tx, ty, tz)) > 1.0:
        raise SafetyError("ik_inconsistent", "Inverse kinematics did not reproduce the target")
    return target, check


def reached(measured: dict[str, float], target: dict[str, float], tol_rad: float,
            gripper_tol_rad: float, keys=protocol.JOINT_KEYS) -> bool:
    for key in keys:
        tol = gripper_tol_rad if key == "gripper" else tol_rad
        if abs(measured[key] - target[key]) > tol:
            return False
    return True


def estimate_duration(current: dict[str, float], target: dict[str, float], speed_steps: int,
                      acc: int, keys=protocol.JOINT_KEYS) -> float:
    """Rough upper estimate (s) for a speed-limited servo move."""
    steps = max(abs(target[k] - current[k]) for k in keys) * protocol.STEPS_PER_RAD
    acc_steps = max(1, acc) * 100.0
    ramp = speed_steps / acc_steps
    return steps / max(1, speed_steps) + 2 * ramp
