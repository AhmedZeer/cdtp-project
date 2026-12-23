// A stand-in for the robot: a WebSocket server that sends the same 27-byte packets at 1 Hz as the
// real ESP32. The bridge connects to it exactly as it connects to the robot. The simple physics in
// src/sim moves it around so the camera view and the telemetry agree.
import { WebSocketServer } from 'ws';
import { createSimController } from '../src/sim/simController.js';
import { telemetryPacket } from '../src/sim/world.js';
import { PHYSICS_HZ, ROBOT } from '../src/sim/simConfig.js';
import { encodePacket } from '../src/robot/packet.js';

const COMMANDS = ['forward', 'backward', 'left', 'right', 'stop'];

export async function startSimRobot() {
  const controller = createSimController();
  controller.setMode('latched'); // like the glove: drive until Stop
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((resolve, reject) => { wss.once('listening', resolve); wss.once('error', reject); });

  let silent = false, corruptNext = false, fallen = false, pushedUntil = 0, droppedBox = null;

  const boxOnRobot = () => {
    const r = controller.world.robot, d = ROBOT.body.depth / 2 + ROBOT.medicine.gap + ROBOT.medicine.depth / 2;
    return { x: r.x + d * Math.cos(r.heading), y: r.y + d * Math.sin(r.heading), heading: r.heading };
  };

  let last = performance.now(), carry = 0;
  const physics = setInterval(() => {
    const now = performance.now(), elapsed = Math.min(0.25, (now - last) / 1000);
    last = now;
    if (!fallen) carry = controller.advance(elapsed + carry, 1 / PHYSICS_HZ);
  }, 20);

  const telemetry = setInterval(() => {
    if (silent) return;
    const packet = telemetryPacket(controller.world, (Math.random() - 0.5) * 0.2);
    if (fallen) packet.tilt = 80;
    else if (performance.now() < pushedUntil) packet.tilt = 12;
    let bytes = encodePacket(packet);
    if (corruptNext) { bytes = bytes.slice(0, 19); corruptNext = false; }
    for (const client of wss.clients) client.send(bytes);
  }, 1000);

  const actions = {
    reset() { controller.reset(); silent = false; fallen = false; pushedUntil = 0; droppedBox = null; },
    placeNearDock() { controller.placeInApproachRegion(); },
    pullAway() { controller.pullAway(); },
    putBack() { controller.putBack(); },
    push() { pushedUntil = performance.now() + 2500; },
    fall() { fallen = true; },
    dropBox() { droppedBox ??= boxOnRobot(); },
    toggleLink() { silent = !silent; },
    corrupt() { corruptNext = true; },
  };

  return {
    url: `ws://127.0.0.1:${wss.address().port}/ws`,
    /** A drive command or one of the actions above; anything else is ignored. */
    act(name) {
      if (COMMANDS.includes(name)) { if (!fallen) controller.command(name, true); } else if (Object.hasOwn(actions, name)) actions[name]();
    },
    /** What the simulated camera draws. This never reaches the evaluator directly. */
    world() {
      const { robot: r, station, charging } = controller.world;
      return { robot: { x: r.x, y: r.y, heading: r.heading }, box: droppedBox ?? boxOnRobot(), boxDropped: droppedBox !== null, station, charging, dock: controller.dock.state, drive: controller.drive(), fallen, silent };
    },
    close() {
      clearInterval(physics);
      clearInterval(telemetry);
      for (const client of wss.clients) client.terminate();
      wss.close();
    },
  };
}
