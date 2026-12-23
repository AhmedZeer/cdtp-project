import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRobot } from './hooks/useRobot.js';
import { useVision } from './hooks/useVision.js';
import { useDeviceCamera } from './hooks/useDeviceCamera.js';
import { useTestRun } from './hooks/useTestRun.js';
import { defaultSetup, setupError } from './vision/setup.js';
import { drawSimCamera, SIM_CAMERA, SIM_CAMERA_UP } from './sim/drawCamera.js';
import CameraView from './components/CameraView.jsx';
import LiveValues from './components/LiveValues.jsx';
import TestCard from './components/TestCard.jsx';
import SimControls from './components/SimControls.jsx';
import SetupForm from './components/SetupForm.jsx';
import SavedRuns from './components/SavedRuns.jsx';
import PacketView from './components/PacketView.jsx';
import { Choice } from './components/ui.jsx';

// The simulated camera's markers, sizes and optics are known exactly.
const SIM_SETUP = { ...defaultSetup(), estimateFocal: false, focalPx: SIM_CAMERA.focalPx };

const stored = (key, fallback, valid) => {
  try { const value = JSON.parse(localStorage.getItem(key)); return valid(value) ? value : fallback; } catch { return fallback; }
};
const store = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private browsing */ } };

export default function App() {
  const [source, setSource] = useState(() => stored('robot', 'real', (v) => ['real', 'sim'].includes(v)));
  const [simCamera, setSimCamera] = useState('drawn');
  const [confirmed, setConfirmed] = useState(false);
  const [deviceSetup, setDeviceSetup] = useState(() => stored('setup', defaultSetup(), (v) => !setupError(v)));
  const [setupVersion, setSetupVersion] = useState(0);
  const [silent, setSilent] = useState(false);
  const [saved, setSaved] = useState({ runs: [], error: '' });
  const drawn = source === 'sim' && simCamera === 'drawn';
  const setup = drawn ? SIM_SETUP : deviceSetup;

  const loadRuns = useCallback(async () => {
    try { setSaved({ runs: await (await fetch('/api/runs')).json(), error: '' }); } catch { setSaved({ runs: [], error: 'The laptop is not answering.' }); }
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- initial load from the server
  useEffect(() => { loadRuns(); }, [loadRuns]);

  const videoRef = useRef(null), canvasRef = useRef(null), drawnFrames = useRef(0), latestPacket = useRef(null), tiltRef = useRef(null);
  const run = useTestRun({ onSaved: loadRuns });

  const robot = useRobot(source, {
    onPacket: (t, packet) => { latestPacket.current = packet; tiltRef.current = packet.tilt; run.addPacket(t, packet); },
    onWorld: (world) => {
      drawSimCamera(canvasRef.current.getContext('2d'), world);
      drawnFrames.current += 1;
      setSilent(world.silent);
    },
  });

  const device = useDeviceCamera(videoRef);
  const simulatedCamera = useMemo(() => ({
    get element() { return canvasRef.current; },
    mark: () => drawnFrames.current || null,
    up: () => SIM_CAMERA_UP,
    stream: () => canvasRef.current.captureStream(15),
  }), []);
  const camera = drawn ? simulatedCamera : device.camera;
  const vision = useVision({
    camera, setup, tiltRef, locked: run.progress !== null,
    onFrame: (t, metric) => run.addFrame(t, metric, latestPacket.current?.operatorActive),
    onInvalid: (reason) => run.end(reason),
  });

  const running = run.progress !== null;
  const calibrated = vision.calibration.state === 'ready';
  const step = run.outcome ? 'result' : running ? 'test' : !confirmed ? 'connect' : !calibrated ? 'place' : 'test';
  const blocker = !robot.live ? 'The robot is not sending data.' : !vision.metric?.robot ? 'The robot marker is not visible.'
    : !vision.calibration.steady ? 'Rest the phone on something. It must stay in one place during a test.' : '';

  const changeSource = (next) => {
    device.stop();
    setSource(next);
    store('robot', next);
    setConfirmed(false);
    run.clear();
    latestPacket.current = null;
    tiltRef.current = null;
  };
  const changeCamera = (kind) => { device.stop(); setSimCamera(kind); };
  const changeSetup = (next, rebuildForm) => {
    setDeviceSetup(next);
    if (!setupError(next)) store('setup', next);
    if (rebuildForm) setSetupVersion((v) => v + 1);
  };
  const startTest = (task) => {
    const { cal, usedGravity } = vision.calibration;
    run.start({
      task, stream: camera.stream(), commandsAvailable: latestPacket.current?.command !== undefined,
      meta: { robot: source, camera: drawn ? 'simulated' : 'device', resolution: vision.size, setup, calibration: { cameraHeightM: cal.cameraHeight, reprojectionPx: cal.reprojectionPx, focalPx: cal.K.fx, tiltSensor: usedGravity } },
    });
  };

  return (
    <div className="mx-auto max-w-6xl p-3 pb-10">
      <header className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="text-lg font-bold">Robot test</h1>
        <div className="ml-auto"><Choice label="Robot" disabled={running} options={[['real', 'Real robot'], ['sim', 'Simulation']]} value={source} onChange={changeSource} /></div>
      </header>
      <main className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="z-10 grid gap-3 bg-slate-100 pb-1 [@media(min-height:640px)]:sticky [@media(min-height:640px)]:top-0">
          <CameraView videoRef={videoRef} canvasRef={canvasRef} drawn={drawn} started={Boolean(device.camera)} error={device.error} onStart={device.start} vision={vision} ids={setup.ids} />
          <LiveValues robot={robot} motion={vision.motion} progress={run.progress} />
        </div>
        <div className="grid gap-3">
          <TestCard step={step} robot={robot} simulated={source === 'sim'} onConfirm={() => setConfirmed(true)} vision={vision} cameraStarted={drawn || device.camera !== null} blocker={blocker}
            progress={run.progress} onStart={startTest} onEnd={() => run.end('user')} outcome={run.outcome} onConfirmBox={run.confirmBox} onRetrySave={run.retrySave} onNewTest={run.clear} />
          {source === 'sim' && <SimControls act={robot.act} silent={silent} cameraKind={simCamera} onCameraKind={changeCamera} locked={running} />}
          <SavedRuns runs={saved.runs} error={saved.error} source={source} onOpen={loadRuns} />
          {!drawn && <SetupForm setup={deviceSetup} onChange={changeSetup} locked={running} vision={vision} version={setupVersion} />}
          <PacketView robot={robot} />
        </div>
      </main>
    </div>
  );
}
