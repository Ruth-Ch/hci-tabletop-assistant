# Legacy guide: autonomous pick-and-place (original scope)

> **Legacy document — original project scope.** This guide describes the first,
> autonomous pick-and-place version (YOLO + calibration + `pick_and_place.py`).
> The project has since been re-scoped; see the main [README](../README.md) and
> the [controller](../controller/README.md). Before running these scripts on the
> arm, read [controller/docs/FIRMWARE_NOTES.md](../controller/docs/FIRMWARE_NOTES.md)
> ("Issues found in the earlier scripts"). Never run them while the controller
> is connected to the arm. The training scripts mentioned in Step 6 were removed
> from the repository and remain available in git history (commit 77a293a).


A camera sees objects on a table, the user picks one and confirms it, and a robot arm moves it into a tray.

Hardware: Waveshare RoArm-M3-Pro arm, NexiGo N60 webcam on a PICTRON/VIJIM LS25 overhead mount, a laptop.

## How it works (the big picture)

```
 camera picture  ->  YOLO finds objects  ->  user picks + confirms
        |                                            |
        |   calibration turns a pixel into mm        v
        +----------------------------------->  arm: hover, lower, grab,
                                               lift, tray, let go, home
```

1. **Seeing.** YOLO is a model that is already trained to spot about 80 everyday things, including "cup", "bottle" and "remote". It draws a box around each one and says how sure it is.
2. **Choosing.** Each object gets a number. The user presses the number, then Y to confirm. If the model is less than 60% sure, the box is orange and the user has to confirm twice.
3. **Where is it?** The camera gives a spot in *pixels*. The arm needs a spot in *millimeters*. Calibration (done once) works out the math that turns one into the other. We use the center of YOLO's box.
4. **Moving.** The arm gets plain text commands over USB, like "move your tip to x=250, y=0, z=120". It works out the joint angles by itself. The gripper always points straight down, so a pick is just: above, down, close, up, over to the tray, open.

## The files

| File | What it does |
|---|---|
| `config.py` | Every setting (camera number, gripper values, tray spot, speeds). Change numbers here. |
| `arm.py` | Talks to the arm. Run it by itself to drive the arm by typing commands. |
| `calibrate.py` | One-time setup that matches camera pixels to arm millimeters. `--test` lets you click a spot and the arm hovers over it. |
| `pick_and_place.py` | The full first version: detect, choose, confirm, pick, drop, log the result. |
| `collect_photos.py` | Takes photos for training your own model (only if needed). |
| `train.py` | Fine-tunes YOLO on your labeled photos (only if needed). |
| `camera_test.py`, `detect_objects.py` | The earlier camera and detection tests. |

---

# Step-by-step guide

Plan for about 2 to 3 hours. Write down every number you find in `design_log.md`. It becomes your evidence later.

## Safety first (read this)

- **The power switch on the arm is the emergency stop.** One person keeps a hand near it whenever the arm moves.
- When the motors turn off (`limp`), the arm drops. **Hold it first.**
- Keep faces and hands out of the arm's reach while it moves. Start slow (`ARM_SPEED` in `config.py` is set low on purpose).
- Clear the table of anything that could break or spill.

## Step 0: Set up the table (15 min)

1. Clamp the arm to the edge of the table.
2. Put the camera on the LS25 mount, pointing **straight down** at the area in front of the arm. The whole work area plus the tray should be in view.
3. Once it looks good, **do not move the camera or the arm again**. If either moves, redo Step 3. (Best: tape around the arm's base and the mount's base so you can tell if they shift.)
4. Put the tray to one side, about 20 to 30 cm from the arm's base.
5. Plug in the arm's 12 V power supply and the USB cable to the laptop. Turn the arm on.

## Step 1: Meet the arm in the web app (20 min)

No install needed.

1. On the laptop, join the Wi-Fi network named **RoArm-M3** (shown on the arm's small screen).
2. Open a browser and go to **192.168.4.1**.
3. Try the buttons for each joint and the gripper. Get a feel for how it moves.
4. Find the gripper values. In the gripper control, find the value where it is **open wide enough** for your objects and the value where it **holds an object firmly**. 1.08 is fully open, 3.14 is fully closed. Write them in `config.py` as `GRIPPER_OPEN` and `GRIPPER_CLOSED`.
5. Rejoin your normal Wi-Fi when done.

## Step 2: Install and drive the arm from Python (20 min)

In a terminal, in this folder:

```bash
git pull
python3 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python arm.py
```

If it says it cannot find the port, it prints the list of ports. Put the right one in `SERIAL_PORT` in `config.py`. If no port shows up at all, install the serial driver from the Waveshare RoArm-M3 wiki (Resources, Serial Driver).

Now type these at the `arm>` prompt:

| Type | What should happen |
|---|---|
| `home` | Arm goes to its starting pose. |
| `where` | Prints x, y, z of the gripper tip in mm. |
| `move 250 0 200` | Tip moves to 25 cm in front, 20 cm up. **Check the gripper points DOWN.** If it points up, set `WRIST_DOWN = -1.57` in `config.py`, quit and restart. |
| `open` / `close` | Gripper opens and closes with your values. |
| `limp` (hold the arm!) | Motors off. Move the tip over the tray and type `where`. Write the x and y into `TRAY_X` and `TRAY_Y`. Then `stiff`. |

What you just learned: x is forward, y is to the arm's left, z is up, all in mm.

## Step 3: Calibrate the camera to the arm (20 min)

1. Put 4 small tape X's on the table in a rough rectangle, in the area where objects will go (about 15 to 35 cm from the arm's base). Spread them out: bigger rectangle = more accurate.
2. Run:
   ```bash
   python calibrate.py
   ```
3. A camera window opens. Click the 4 X's in order 1, 2, 3, 4. Press Enter.
4. The terminal asks you to hold the arm. The motors turn off. For each X: point the gripper **straight down**, rest its tip on the X, press Enter.
5. Hold the arm again and press Enter. Motors come back on. It saves `calibration.json`, including the table height.
6. Test it:
   ```bash
   python calibrate.py --test
   ```
   Click anywhere on the table in the picture. The arm should hover right above that spot. Try spots near the middle and near the edges. If it is off by more than about 1 cm, redo the calibration more carefully.

## Step 4: First full pick (30 min)

1. Put one cup on the table.
2. Run:
   ```bash
   python pick_and_place.py
   ```
3. The cup gets a box and a number. Press `1`, then `Y`.
4. Watch the arm: open, above, down, grab, up, tray, let go, home. **Press Space** to stop after the current step.
5. Press `Y` or `N` to say whether it worked. This is saved in `trials.csv`.

If something is off, change one thing at a time in `config.py`:

| Problem | Fix |
|---|---|
| Gripper hits the table | Raise `GRAB_HEIGHT` (try 25) |
| Grabs too high, misses | Lower `GRAB_HEIGHT` (try 8) |
| Object slips out | Raise `GRIPPER_CLOSED` a little |
| Gripper not open enough | Lower `GRIPPER_OPEN` |
| Always misses to one side | Redo Step 3 |
| Drops outside the tray | Redo `TRAY_X`/`TRAY_Y` from Step 2 |
| Too fast or jerky | Lower `ARM_SPEED` |
| Wrong camera opens | Change `CAMERA_INDEX` (0 or 1) |

## Step 5: All three objects + measure (30 min)

1. Put a cup, a bottle and a remote on the table. Make sure all three get boxes. (Want different objects? Change `TARGET_OBJECTS` in `config.py`. Run `detect_objects.py` to see what names YOLO uses.)
2. Do about 10 picks per object at different spots and angles. Answer Y/N honestly each time.
3. Open `trials.csv` in Sheets or Excel and count successes per object.
4. Compare with your goals:
   - **90% recognition:** how often did the right object get a green box?
   - **Choose and confirm within a minute:** the terminal prints how long each choice took.
   - **Shows when unsure:** orange boxes plus the second confirm.
   - **Moves only after confirming, with a stop:** Y to confirm, Space to stop, power switch for emergencies.
   - **Reliable drops:** success rate in `trials.csv`.

## Step 6 (only if detection is not good enough): Train your own model

1. `python collect_photos.py` and take 50 to 100 photos per object from the overhead camera. Move, turn and mix the objects between photos.
2. Upload the photos to roboflow.com (free), draw a box around each object, and export in **YOLO** format.
3. Unzip the export here and run `python train.py path/to/data.yaml`. It takes a while on a laptop.
4. Put the new model's path in `MODEL_PATH` and your label names in `TARGET_OBJECTS`.

---

## Experiments to try next

- **Reach map:** tape a grid and test picks at each point. Mark where it works.
- **Weight test:** heavier objects near and far. The arm is rated for 200 g at 0.5 m.
- **Speed vs. accuracy:** same pick at different `ARM_SPEED` values.
- **Long objects** (pen, spoon): turn the wrist (`r` in `arm.move_to`) to match the box shape.
- **Soft objects:** find a `GRIPPER_CLOSED` value that holds a paper cup without crushing it.
- **Different input for users:** big buttons, voice, or a gesture instead of number keys (MediaPipe from the To-dos).

## Known limits of this first version

- The arm finishes each move before it can react to Space, so Space stops between steps, not mid-move. Use the power switch for a true emergency stop.
- It aims for the center of the box seen from above. Tall objects seen at an angle may be a bit off; put objects closer to under the camera.
- Spoken messages use the Mac's built-in `say` command. On other computers they are printed only.
