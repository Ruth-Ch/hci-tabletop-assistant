import cv2


camera = cv2.VideoCapture(1)

if not camera.isOpened():
    raise RuntimeError("Camera could not open. Try another camera number.")

try:
    while True:
        success, frame = camera.read()

        if not success:
            print("Could not read a camera image.")
            break

        cv2.imshow("Tabletop camera - Q to quit, S to save", frame)
        key = cv2.waitKey(1) & 0xFF

        if key == ord("s"):
            cv2.imwrite("tabletop_test.jpg", frame)
            print("Saved tabletop_test.jpg")

        if key == ord("q"):
            break
finally:
    camera.release()
    cv2.destroyAllWindows()