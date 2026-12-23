import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { attachBridge } from '../server/bridge.js';
import { decodePacket, encodePacket } from '../src/robot/packet.js';

test('packets survive encoding and decoding, including a view into a larger buffer', () => {
  const sent = { tilt: -12.34, battery: 11.87, charging: true };
  assert.deepEqual(decodePacket(encodePacket(sent)).packet, sent);
  const padded = new Uint8Array(40);
  padded.set(encodePacket(sent), 5);
  assert.deepEqual(decodePacket(padded.subarray(5, 32)).packet, sent);
});

test('malformed packets are rejected with a reason instead of being filled in', () => {
  const good = encodePacket({ tilt: 0, battery: 12, charging: false });
  assert.match(decodePacket(good.slice(0, 26)).error, /26 bytes/);
  const type = good.slice(); type[0] = 2;
  assert.match(decodePacket(type).error, /type 2/);
  assert.match(decodePacket(encodePacket({ tilt: 200, battery: 12, charging: false })).error, /tilt/);
});

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

/** A bridge plus a helper that waits for the next message that satisfies `match`. */
async function withBridge(robotUrl, source, fn) {
  const http = createServer(), port = await listen(http);
  const closeBridge = attachBridge(http, { robotUrl });
  const app = new WebSocket(`ws://127.0.0.1:${port}/robot?source=${source}`, { origin: `http://127.0.0.1:${port}` });
  const seen = [], waiting = new Set();
  app.on('message', (raw) => { const m = JSON.parse(raw); seen.push(m); for (const w of [...waiting]) if (w.match(m)) { waiting.delete(w); w.resolve(m); } });
  const next = (match, ms = 6000) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timed out')), ms);
    waiting.add({ match, resolve: (m) => { clearTimeout(timer); resolve(m); } });
  });
  try { await fn({ app, next, seen, port }); } finally { app.terminate(); closeBridge(); http.close(); }
}

test('real robot: binary packets arrive decoded, bad ones are reported, and the link recovers', async () => {
  let robot = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((resolve) => robot.once('listening', resolve));
  const { port } = robot.address();
  const connected = new Promise((resolve) => robot.once('connection', resolve));
  await withBridge(`ws://127.0.0.1:${port}/ws`, 'real', async ({ next }) => {
    const esp = await connected;
    let waiting = next((m) => m.type === 'packet');
    esp.send(encodePacket({ tilt: 1.5, battery: 12.1, charging: true }));
    assert.deepEqual((await waiting).packet, { tilt: 1.5, battery: 12.1, charging: true });
    waiting = next((m) => m.type === 'rejected');
    esp.send(Buffer.alloc(5));
    assert.match((await waiting).reason, /5 bytes/);
    waiting = next((m) => m.type === 'link' && !m.up);
    esp.terminate();
    robot.close();
    await waiting;
    waiting = next((m) => m.type === 'link' && m.up);
    robot = new WebSocketServer({ port, host: '127.0.0.1' });
    await waiting;
  });
  for (const client of robot.clients) client.terminate();
  robot.close();
});

test('simulated robot: sends 1 Hz packets through the same path and obeys commands and faults', async () => {
  await withBridge('ws://127.0.0.1:9/none', 'sim', async ({ app, next, seen }) => {
    const act = (name) => app.send(JSON.stringify({ act: name }));
    const first = await next((m) => m.type === 'packet');
    assert.equal(first.hex.length, 54);
    assert.ok(Math.abs(first.packet.tilt) < 1);
    const start = (await next((m) => m.type === 'world')).world.robot;
    act('forward');
    await next((m) => m.type === 'world' && Math.hypot(m.world.robot.x - start.x, m.world.robot.y - start.y) > 0.2);
    act('stop');
    act('corrupt');
    assert.match((await next((m) => m.type === 'rejected')).reason, /19 bytes/);
    act('fall');
    await next((m) => m.type === 'packet' && m.packet.tilt === 80);
    act('reset');
    act('putBack');
    await next((m) => m.type === 'packet' && m.packet.charging);
    act('toggleLink');
    await next((m) => m.type === 'world' && m.world.silent);
    const count = seen.filter((m) => m.type === 'packet').length;
    await new Promise((resolve) => setTimeout(resolve, 2200));
    assert.equal(seen.filter((m) => m.type === 'packet').length, count);
  });
});

test('pages from other origins cannot use the bridge', async () => {
  await withBridge('ws://127.0.0.1:9/none', 'sim', async ({ port }) => {
    const foreign = new WebSocket(`ws://127.0.0.1:${port}/robot?source=sim`, { origin: 'https://example.com' });
    const status = await new Promise((resolve) => { foreign.on('unexpected-response', (_req, res) => resolve(res.statusCode)); foreign.on('error', () => {}); });
    assert.equal(status, 403);
  });
});
