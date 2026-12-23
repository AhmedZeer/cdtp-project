// The status packet the robot's ESP32 sends over WebSocket at 1 Hz. This file is the only place
// that knows its layout: the bridge decodes with it and the simulated robot encodes with it.
//
//   byte 0       type, always 1
//   byte 1       protocol version, always 1
//   bytes 8–9    tilt, int16 little-endian, hundredths of a degree
//   bytes 23–24  battery, uint16 little-endian, millivolts
//   byte 25      charging, 0 = no
//   bytes 2–7, 10–22 and 26 are sent by the firmware but not documented yet.
//
// Once the firmware's struct is known, decode these too and the evaluator will use them:
//   command         last glove command: 'forward' | 'backward' | 'left' | 'right' | 'stop'
//   operatorActive  true while the glove is driving the robot
export const PACKET_BYTES = 27;
export const KNOWN_BYTES = [0, 1, 8, 9, 23, 24, 25];

/** Uint8Array → { packet } or { error }. Bad data is reported, never replaced by defaults. */
export function decodePacket(bytes) {
  if (bytes.byteLength !== PACKET_BYTES) return { error: `${bytes.byteLength} bytes instead of ${PACKET_BYTES}` };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint8(0) !== 1 || view.getUint8(1) !== 1) return { error: `type ${view.getUint8(0)} version ${view.getUint8(1)} instead of type 1 version 1` };
  const tilt = view.getInt16(8, true) / 100;
  if (Math.abs(tilt) > 180) return { error: `impossible tilt ${tilt}°` };
  return { packet: { tilt, battery: view.getUint16(23, true) / 1000, charging: view.getUint8(25) !== 0 } };
}

export function encodePacket({ tilt, battery, charging }) {
  const bytes = new Uint8Array(PACKET_BYTES), view = new DataView(bytes.buffer);
  view.setUint8(0, 1);
  view.setUint8(1, 1);
  view.setInt16(8, Math.round(tilt * 100), true);
  view.setUint16(23, Math.round(battery * 1000), true);
  view.setUint8(25, charging ? 1 : 0);
  return bytes;
}
