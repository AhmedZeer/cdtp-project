// Robot bridge: robot (real or simulated) ⇄ laptop ⇄ phone app.
// The phone loads the app over HTTPS (needed for its camera), and an HTTPS page may not open the
// robot's plain ws:// address itself, so the laptop connects to the robot and passes packets on.
//
// App connects to /robot?source=real|sim and receives JSON:
//   { type: 'link', up, detail }           connection to the robot
//   { type: 'packet', packet, hex }        a valid status packet
//   { type: 'rejected', reason, hex }      something else arrived; shown for debugging
//   { type: 'world', world }               simulated robot only: what its camera view draws
// and may send { act } to drive the simulated robot. Nothing is ever sent to the real robot.
import { WebSocketServer, WebSocket } from 'ws';
import { decodePacket } from '../src/robot/packet.js';
import { startSimRobot } from './simRobot.js';

const RETRY_MS = 1000, SILENT_MS = 5000, WORLD_MS = 50;

/** Keeps one connection to a robot open and reports what happens on it. */
export function connectRobot(url, emit) {
  let socket, retry, watchdog, closed = false;
  const open = () => {
    const current = new WebSocket(url, { handshakeTimeout: 4000 });
    socket = current;
    // A robot that loses power never closes its socket, so reconnect after a long silence.
    const alive = () => { clearTimeout(watchdog); watchdog = setTimeout(() => current.terminate(), SILENT_MS); };
    current.on('open', () => { alive(); emit({ type: 'link', up: true, detail: `Connected to ${url}` }); });
    current.on('message', (data, isBinary) => {
      alive();
      const hex = data.subarray(0, 64).toString('hex');
      if (!isBinary) { emit({ type: 'rejected', reason: 'text message instead of a binary packet', hex }); return; }
      const { packet, error } = decodePacket(data);
      emit(packet ? { type: 'packet', packet, hex } : { type: 'rejected', reason: error, hex });
    });
    current.on('error', (err) => emit({ type: 'link', up: false, detail: `${url}: ${err.message}` }));
    current.on('close', () => {
      clearTimeout(watchdog);
      if (closed) return;
      emit({ type: 'link', up: false });
      retry = setTimeout(open, RETRY_MS);
    });
  };
  open();
  return () => { closed = true; clearTimeout(retry); clearTimeout(watchdog); socket.terminate(); };
}

/** One robot shared by every app that uses it; it runs only while someone is connected. */
function createSource(start) {
  const clients = new Set();
  let running = null, link = { type: 'link', up: false };
  const broadcast = (message) => {
    if (message.type === 'link') { link = { ...message, detail: message.detail ?? link.detail }; message = link; } // keep the last error visible while retrying
    const text = JSON.stringify(message);
    for (const client of clients) if (client.readyState === WebSocket.OPEN) client.send(text);
  };
  return {
    add(client) {
      clients.add(client);
      client.send(JSON.stringify(link));
      running ??= start(broadcast);
      client.on('message', async (raw) => {
        try { (await running)?.act?.(JSON.parse(raw.toString()).act); } catch { /* not a command */ }
      });
      client.on('close', () => {
        clients.delete(client);
        if (clients.size) return;
        const stopping = running;
        running = null;
        link = { type: 'link', up: false };
        stopping?.then((r) => r.close());
      });
    },
  };
}

export function attachBridge(httpServer, { robotUrl }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  const sources = {
    real: createSource(async (emit) => ({ close: connectRobot(robotUrl, emit) })),
    sim: createSource(async (emit) => {
      const robot = await startSimRobot();
      const disconnect = connectRobot(robot.url, emit);
      const drawing = setInterval(() => emit({ type: 'world', world: robot.world() }), WORLD_MS);
      return { act: robot.act, close() { clearInterval(drawing); disconnect(); robot.close(); } };
    }),
  };
  const upgrade = (request, socket, head) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname !== '/robot') return; // Vite's own sockets
    const source = Object.hasOwn(sources, url.searchParams.get('source')) ? sources[url.searchParams.get('source')] : null;
    if (!source || !sameOrigin(request)) { socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
    wss.handleUpgrade(request, socket, head, (client) => { client.on('error', () => {}); source.add(client); });
  };
  httpServer.on('upgrade', upgrade);
  const close = () => { httpServer.off('upgrade', upgrade); for (const client of wss.clients) client.terminate(); wss.close(); };
  httpServer.once('close', close);
  return close;
}

/** Only pages served by this laptop may use the bridge or save runs. */
export function sameOrigin(request) {
  // HTTP/2, which browsers use over HTTPS, sends :authority instead of Host.
  try { return new URL(request.headers.origin).host === (request.headers[':authority'] ?? request.headers.host); } catch { return false; }
}
