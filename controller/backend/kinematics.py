"""Forward/inverse kinematics ported line-by-line from the RoArm-M3 firmware.

Source: RoArm-M3_config.h (link lengths) and RoArm-M3_module.h
(RoArmM3_computePosbyJointRad, RoArmM3_baseCoordinateCtrl, simpleLinkageIkRad)
in github.com/EffectsMachine/roarm-m3.

Coordinate frame used by the firmware (and by this module):
  +x  forward from the base, +y  to the arm's LEFT, +z  up, millimetres.
  z = 0 is the height of the SHOULDER axis, not the table. The table surface
  is below z = 0 and must be measured during commissioning.

These constants describe the default gripper end-effector of the public
firmware. If the installed firmware uses different values, the live
cross-check in RobotService (our FK of the measured joints vs. the x/y/z the
firmware reports) fails and Cartesian control is disabled automatically.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

L1 = 126.06          # base to shoulder axis (drawing only; not used by firmware FK)
L2A = 236.82
L2B = 30.00
L3A = 144.49
L3B = 0.0
L4A = 171.67         # ARM_L4_LENGTH_MM_A (default gripper)
L4B = 13.69

l2 = math.hypot(L2A, L2B)
t2rad = math.atan2(L2B, L2A)
l3 = math.hypot(L3A, L3B)
t3rad = math.atan2(L3B, L3A)
lE = math.hypot(L4A, L4B)
tErad = math.atan2(L4B, L4A)

# Firmware RoArmM3_moveInit(): every servo to its middle position.
INIT_JOINTS = {"base": 0.0, "shoulder": 0.0, "elbow": math.pi / 2,
               "wrist": 0.0, "roll": 0.0, "gripper": math.pi}


def _polar(r: float, theta: float) -> tuple[float, float]:
    return r * math.cos(theta), r * math.sin(theta)


@dataclass
class Pose:
    x: float
    y: float
    z: float
    tilt: float
    # Side view: (radial distance from base axis, z) for each joint centre.
    side: list[tuple[float, float]]
    # Top view: (x, y) for each joint centre.
    top: list[tuple[float, float]]

    def as_dict(self) -> dict:
        return {
            "x": self.x, "y": self.y, "z": self.z, "tilt": self.tilt,
            "side": [list(p) for p in self.side],
            "top": [list(p) for p in self.top],
        }


def forward(j: dict[str, float]) -> Pose:
    """Firmware RoArmM3_computePosbyJointRad, plus intermediate joint points."""
    b, s, e, w = j["base"], j["shoulder"], j["elbow"], j["wrist"]
    a_out, b_out = _polar(l2, math.pi / 2 - (s + t2rad))
    c_out, d_out = _polar(l3, math.pi / 2 - (e + s + t3rad))
    e_out, f_out = _polar(lE, math.pi / 2 - (e + s + w + tErad))

    side = [(0.0, 0.0), (a_out, b_out), (a_out + c_out, b_out + d_out),
            (a_out + c_out + e_out, b_out + d_out + f_out)]
    top = [_polar(r, b) for r, _ in side]
    r_ee, z_ee = side[-1]
    x, y = _polar(r_ee, b)
    tilt = (e + s + w) - math.pi / 2
    return Pose(x=x, y=y, z=z_ee, tilt=tilt, side=side, top=top)


def _linkage_ik(la: float, lb: float, a_in: float, b_in: float) -> tuple[float, float, float] | None:
    """Firmware simpleLinkageIkRad. Returns (shoulder, elbow, wrist_buffer) or None."""
    try:
        if abs(b_in) < 1e-6:
            psi = math.acos((la * la + a_in * a_in - lb * lb) / (2 * la * a_in)) + t2rad
            alpha = math.pi / 2 - psi
            omega = math.acos((a_in * a_in + lb * lb - la * la) / (2 * a_in * lb))
            beta = psi + omega - t3rad
        else:
            l2c = a_in * a_in + b_in * b_in
            lc = math.sqrt(l2c)
            lam = math.atan2(b_in, a_in)
            psi = math.acos((la * la + l2c - lb * lb) / (2 * la * lc)) + t2rad
            alpha = math.pi / 2 - lam - psi
            omega = math.acos((lb * lb + l2c - la * la) / (2 * lc * lb))
            beta = psi + omega - t3rad
    except (ValueError, ZeroDivisionError):
        return None  # target out of reach (firmware sets nanIK)
    delta = math.pi / 2 - alpha - beta
    if any(math.isnan(v) for v in (alpha, beta, delta)):
        return None
    return alpha, beta, delta


def inverse(x: float, y: float, z: float, tilt: float) -> dict[str, float] | None:
    """Firmware RoArmM3_baseCoordinateCtrl. Returns base/shoulder/elbow/wrist or None."""
    alpha = tErad + (tilt - math.pi)
    delta_x = -lE * math.cos(alpha)
    delta_y = -lE * math.sin(alpha)
    distance = math.hypot(x, y)
    if distance - delta_x <= 1e-6:
        # The wrist centre would lie on/behind the base axis. The firmware
        # silently clamps it to the axis and moves somewhere else; we refuse.
        return None
    ratio = (distance - delta_x) / distance
    beta_x, beta_y = x * ratio, y * ratio
    base_r = math.hypot(beta_x, beta_y)
    base = math.atan2(beta_y, beta_x)
    sol = _linkage_ik(l2, l3, base_r, z + delta_y)
    if sol is None:
        return None
    shoulder, elbow, buffer = sol
    return {"base": base, "shoulder": shoulder, "elbow": elbow, "wrist": buffer + tilt}
