import cv2
import numpy as np

# Illustrative camera pixel coordinates
pixels = np.array([
    [100, 100],
    [500, 100],
    [500, 400],
    [100, 400]
], dtype=np.float32)

# Illustrative physical coordinates in mm
physical = np.array([
    [150, -100],
    [350, -100],
    [350, 100],
    [150, 100]
], dtype=np.float32)

matrix, _ = cv2.findHomography(pixels, physical)

if matrix is None:
    raise RuntimeError("Calibration failed")

print("Calibration mathematics working!")
print("\nTransformation matrix:")
print(matrix)

print("\nTesting sample points:")

for px, py in [(300, 250), (200, 150), (400, 350)]:
    point = np.array(
        [[[px, py]]], dtype=np.float32
    )

    converted = cv2.perspectiveTransform(
        point, matrix
    )

    x, y = converted[0][0]

    print(
        f"Pixel ({px}, {py}) "
        f"-> Physical ({x:.2f}, {y:.2f}) mm"
    )

print("\nSIMULATION COMPLETE")
print("No robot commands were sent.")
