"""
train.py
Fine-tunes the small YOLO model on your own labeled photos.
Only needed if the pretrained model misses your objects too often.

Before running:
  1. Take photos with collect_photos.py.
  2. Label them (draw a box around each object) on roboflow.com or with
     Label Studio, then export in "YOLO" format.
  3. Unzip the export into this folder. It contains a data.yaml file.

Usage:
    python train.py path/to/data.yaml

When it finishes, it prints where the new model was saved
(usually runs/detect/train/weights/best.pt). Put that path in
MODEL_PATH in config.py, and put your label names in TARGET_OBJECTS.
"""

import sys

from ultralytics import YOLO


def main():
    if len(sys.argv) < 2:
        print("Usage: python train.py path/to/data.yaml")
        return

    # Start from the pretrained model so it learns fast from few photos.
    model = YOLO("yolo11n.pt")
    model.train(
        data=sys.argv[1],
        epochs=50,     # how many times it looks at all the photos
        imgsz=640,     # photo size used for training
        device="cpu",  # change to "mps" on an Apple Silicon Mac for speed
    )
    print("Done. Your new model is in runs/detect/train*/weights/best.pt")


if __name__ == "__main__":
    main()
