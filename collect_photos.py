"""
collect_photos.py
Takes photos from the overhead camera for training your own model.
Only needed if the pretrained model misses your objects too often.

Usage:
    python collect_photos.py

Keys:
  S      save a photo
  Q      quit

Tip: move the objects around, rotate them, mix them together and change
the lighting between photos. About 50 to 100 photos per object is a good
start. Photos go into the dataset/images folder.
"""

import os
from datetime import datetime

import cv2

import config

FOLDER = os.path.join("dataset", "images")


def main():
    os.makedirs(FOLDER, exist_ok=True)
    camera = cv2.VideoCapture(config.CAMERA_INDEX)
    if not camera.isOpened():
        raise RuntimeError("Camera did not open. Try another CAMERA_INDEX in config.py.")

    count = len(os.listdir(FOLDER))
    try:
        while True:
            ok, frame = camera.read()
            if not ok:
                continue
            shown = frame.copy()
            cv2.putText(shown, f"S = save   Q = quit   saved: {count}", (10, 30),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2)
            cv2.imshow("Collect photos", shown)

            key = cv2.waitKey(1) & 0xFF
            if key == ord("s"):
                name = datetime.now().strftime("img_%Y%m%d_%H%M%S_%f.jpg")
                cv2.imwrite(os.path.join(FOLDER, name), frame)  # save without the text
                count += 1
                print("Saved", name)
            if key == ord("q"):
                break
    finally:
        camera.release()
        cv2.destroyAllWindows()


if __name__ == "__main__":
    main()
