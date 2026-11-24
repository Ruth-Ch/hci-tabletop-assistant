import cv2
import time
from ultralytics import YOLO

print("Loading YOLO...")
model = YOLO("yolo11n.pt")

camera = cv2.VideoCapture(0, cv2.CAP_AVFOUNDATION)

if not camera.isOpened():
    raise RuntimeError("Camera could not open")

print("Warming up camera...")
start = time.monotonic()

try:
    while time.monotonic() - start < 8:
        camera.read()

    window = "Live Object Detection"
    cv2.namedWindow(window, cv2.WINDOW_NORMAL)
    cv2.resizeWindow(window, 800, 500)

    print("READY! Press Q or ESC to quit.")
    failures = 0

    while True:
        ok, frame = camera.read()

        if not ok:
            failures += 1
            if failures >= 20:
                print("Camera stopped responding.")
                break
            continue

        failures = 0
        result = model.predict(
            frame,
            conf=0.25,
            verbose=False
        )[0]

        display = result.plot()
        cv2.imshow(window, display)

        key = cv2.waitKey(1) & 0xFF

        if key in (ord("q"), 27):
            break

except KeyboardInterrupt:
    print("Stopped.")

finally:
    camera.release()
    cv2.destroyAllWindows()
    print("Camera released.")
