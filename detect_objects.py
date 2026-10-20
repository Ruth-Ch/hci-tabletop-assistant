import cv2
from datetime import datetime

from ultralytics import YOLO

# Loads a pretrained model and downloads it
model = YOLO("yolo11n.pt")

# Use same camera number
results = model.predict(
    source=1,
    show=True,
    stream=True,
    device="cpu",
    conf=0.4
)

for result in results:
    key = cv2.waitKey(1) & 0xFF

    if key == ord("s"):
        filename = datetime.now().strftime("detection_%Y%m%d_%H%M%S_%f.jpg")
        cv2.imwrite(filename, result.plot())
        print(f"Saved {filename}")

    if key == ord("q"):
        break

cv2.destroyAllWindows()