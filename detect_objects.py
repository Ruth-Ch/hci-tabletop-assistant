import cv2
import time
import platform
import subprocess
from datetime import datetime
from ultralytics import YOLO
import config

WINDOW = "Tabletop Assistant"
GREEN = (0, 200, 0)
ORANGE = (0, 165, 255)
WHITE = (255, 255, 255)

def speak(message):
    print(message)
    if platform.system() == "Darwin":
        subprocess.Popen(["say", message])

print("Loading object detection model...")
model = YOLO(config.MODEL_PATH)

if platform.system() == "Darwin":
    camera = cv2.VideoCapture(
        config.CAMERA_INDEX,
        cv2.CAP_AVFOUNDATION
    )
else:
    camera = cv2.VideoCapture(config.CAMERA_INDEX)

if not camera.isOpened():
    raise RuntimeError("Camera could not open.")

selected = None
confirmations = 0
message = "Press a number to select an object"

try:
    print("Warming up camera...")
    start = time.monotonic()

    while time.monotonic() - start < 8:
        camera.read()

    cv2.namedWindow(WINDOW, cv2.WINDOW_NORMAL)
    cv2.resizeWindow(WINDOW, 1000, 650)

    speak("Tabletop assistant ready.")
    failures = 0

    while True:
        ok, frame = camera.read()

        if not ok:
            failures += 1
            if failures >= 20:
                print("Camera stopped responding.")
                break
            if cv2.waitKey(1) & 0xFF in (ord("q"), 27):
                break
            continue

        failures = 0

        result = model.predict(
            frame,
            conf=config.SHOW_CONFIDENCE,
            verbose=False
        )[0]

        objects = []

        for box in result.boxes:
            name = model.names[int(box.cls.item())]

            if name not in config.TARGET_OBJECTS:
                continue

            confidence = box.conf.item()
            x1, y1, x2, y2 = map(
                int, box.xyxy[0].tolist()
            )

            objects.append({
                "name": name,
                "confidence": confidence,
                "box": (x1, y1, x2, y2),
                "center": (
                    (x1 + x2) // 2,
                    (y1 + y2) // 2
                )
            })

        objects.sort(key=lambda obj: obj["center"][0])
        objects = objects[:9]

        for i, obj in enumerate(objects):
            x1, y1, x2, y2 = obj["box"]
            confidence = obj["confidence"]

            sure = confidence >= config.SURE_CONFIDENCE
            color = GREEN if sure else ORANGE

            label = (
                f"{i+1}: {obj['name']} "
                f"{confidence:.0%}"
            )

            if not sure:
                label += " (not sure)"

            cv2.rectangle(
                frame, (x1, y1), (x2, y2), color, 2
            )

            cv2.putText(
                frame, label,
                (x1, max(25, y1-10)),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.65, color, 2
            )

        height, width = frame.shape[:2]

        cv2.rectangle(
            frame, (0, 0), (width, 40),
            (0, 0, 0), -1
        )

        cv2.putText(
            frame,
            "DEMO MODE - Robot disconnected",
            (10, 27),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.65, WHITE, 2
        )

        cv2.rectangle(
            frame,
            (0, height-75),
            (width, height),
            (0, 0, 0), -1
        )

        cv2.putText(
            frame, message,
            (10, height-45),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.6, WHITE, 2
        )

        cv2.putText(
            frame,
            "1-9: Select | Y: Confirm | N: Cancel | Q: Quit",
            (10, height-15),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.5, WHITE, 1
        )

        cv2.imshow(WINDOW, frame)
        key = cv2.waitKey(1) & 0xFF

        if key in (ord("q"), 27):
            break

        if key == ord("s"):
            filename = datetime.now().strftime(
                "detection_%Y%m%d_%H%M%S.jpg"
            )
            cv2.imwrite(filename, frame)
            print(f"Saved {filename}")

        if ord("1") <= key <= ord("9"):
            index = key - ord("1")

            if index < len(objects):
                selected = objects[index].copy()
                confirmations = 0

                message = (
                    f"Selected {selected['name']}. "
                    "Y to confirm, N to cancel."
                )
                speak(message)
            else:
                message = "No object with that number."

        elif key == ord("n"):
            selected = None
            confirmations = 0
            message = "Cancelled. Select another object."
            speak(message)

        elif key == ord("y") and selected is not None:
            confirmations += 1

            uncertain = (
                selected["confidence"]
                < config.SURE_CONFIDENCE
            )

            if uncertain and confirmations == 1:
                message = "Not sure. Press Y again or N."
                speak(message)
            else:
                message = (
                    f"Confirmed {selected['name']}. "
                    "Simulated delivery complete."
                )
                speak(message)

                selected = None
                confirmations = 0

except KeyboardInterrupt:
    print("Stopped.")

finally:
    camera.release()
    cv2.destroyAllWindows()
    print("Camera released.")
