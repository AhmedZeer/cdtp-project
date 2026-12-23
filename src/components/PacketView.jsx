import { KNOWN_BYTES } from '../robot/packet.js';
import { Fold } from './ui.jsx';

/** The latest raw packet, for debugging the firmware side. Bytes the app understands are marked. */
export default function PacketView({ robot }) {
  const bytes = robot.lastHex?.match(/../g) ?? [];
  return (
    <Fold title="Robot packets">
      <p className="mb-2 text-sm text-slate-600">{robot.received} received, {robot.rejected} rejected. {robot.link.detail}</p>
      {bytes.length > 0 && <ol className="grid grid-cols-9 gap-1 text-center font-mono text-sm">
        {bytes.map((byte, i) => (
          <li key={i} className={`rounded py-0.5 ${KNOWN_BYTES.includes(i) ? 'bg-blue-100 text-blue-900' : 'bg-slate-100 text-slate-600'}`}><span className="block text-[10px] leading-none">{i}</span>{byte}</li>
        ))}
      </ol>}
      {bytes.length > 0 && <p className="mt-2 text-sm text-slate-600">Blue bytes are decoded (type, version, tilt, battery, charging). The rest are not documented yet.</p>}
      {robot.lastReject && <p className="mt-2 break-all text-sm text-red-700">Last rejected: {robot.lastReject.reason}. <span className="font-mono">{robot.lastReject.hex}</span></p>}
    </Fold>
  );
}
