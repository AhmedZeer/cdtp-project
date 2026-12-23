# Robot test app

Phone app that watches the two-wheeled robot with the phone's camera, shows its live data, runs the
tests from section 5.2 of the project specification and stores signed results on the laptop.

```
glove ──ESP-NOW──▶ robot (ESP32) ──27-byte packets, 1 Hz──▶ laptop ──▶ phone
                   or simulated robot                       bridge     camera, detection, tests
                                                              ◀── results and video ──
```

The phone does the camera work. The laptop serves the app, passes robot packets on (a page that may
use the camera is not allowed to open the robot's address itself) and stores the results.

## Run it

```bash
npm install
```

```bash
npm start
```

Open `https://<laptop-ip>:5173` on the phone, or `https://localhost:5173` on the laptop. The
certificate is self-signed, so the browser warns once; continue to the page.

Use `npm start` for real tests. `npm run dev` is for programming only: it reloads the page when
the network drops, which would lose a running test.

**With the real robot:** connect the laptop and the phone to the robot's Wi-Fi and choose **Real
robot**. No internet is needed after `npm install`. The robot's address is `ws://192.168.4.1:80/ws`;
set `ROBOT_URL` to change it.

**Without the robot:** choose **Simulation**. A simulated robot sends the same packets, and a drawn
top view replaces the camera. The app detects the markers in that drawing from its pixels, exactly
as with real video. Drive with the buttons or arrow keys (space stops). You can also stop the packets, send
a bad one, push the robot, make it fall or drop the box. To try printed markers, switch to *This
device's camera*. Simulated runs are marked as simulated in their signed record.

## A test

1. **Connect:** wait for robot data and confirm.
2. **Place phone:** start the camera and point it at the station and the robot's path. It measures the
   scene from the station marker in about a second and follows the phone if you move it. Before
   starting a test, rest the phone on something: it must stay in one place until the test ends.
3. **Test:** choose a task and start. It ends when the task is complete, or when you end it.
4. **Result:** each check with its measured value.

| Task | Passes when |
| --- | --- |
| Static Balance | 30 ± 2 s, stayed within 5 cm |
| Robot Guidance | 0.8–1.2 m in the chosen direction, then a 3 s stop |
| Charging | starts in the approach region, docks, charging within 5 s |
| Charging indicator | off within 2 s of leaving the station, on within 5 s of returning |
| Integrated Task | 5 s wait, about 1 m with a turn, 5 s wait, docking, charging within 5 s |

Every task also needs continuous tracking, no packet gap over 2 s, no fall and the medicine box
still on the robot. The app asks about the box when the test ends. Missing evidence gives *Not enough
evidence*, never a pass. Limits are in `src/eval/spec.js`.

## Markers

Defaults: OpenCV 5×5 (100) with ID 0 station (15 cm), 1 robot (10 cm). The medicine box has no marker.
Lay them flat and keep a white margin. The right side of the printed station marker faces out of the
dock; the right side of the robot marker faces the driving direction. Enter your real IDs, sizes and heights under
**Marker setup**: distances depend on them. Compare the camera height shown there with a tape
measure, and check one known distance before a real test.

## Robot packet

`src/robot/packet.js` is the only place that knows the layout. **Robot packets** in the app shows the
latest raw bytes.

| Bytes | Content |
| --- | --- |
| 0, 1 | type and version, both 1 |
| 8–9 | tilt, int16 little-endian, 0.01° |
| 23–24 | battery, uint16 little-endian, mV |
| 25 | charging, 0 or 1 |
| 2–7, 10–22, 26 | sent by the firmware, not documented yet |

If the decoder also returned `command` and `operatorActive`, the app would check the glove commands and
that the robot docked without them. Until then those checks say *not checked* and do not block a pass.

## Saved runs

Runs are stored in `data/` with their video. The laptop evaluates the recorded data itself and signs
data and verdict with a key created on first start (`data/signing-key.pem`). An edited file shows up
as altered. Someone who controls the laptop has the key, so this protects the files, not the laptop.
Back up `data/`: it is not in git.

## Code

```
server/bridge.js      robot connection          src/robot/packet.js   packet layout
server/simRobot.js    simulated robot           src/vision/           detection and calibration
server/store.js       signed runs               src/eval/             tasks and pass/fail rules
server/plugin.js      adds both to Vite         src/sim/              robot motion, drawn camera
src/App.jsx           the page                  src/hooks, components
```

```bash
npm test
```
