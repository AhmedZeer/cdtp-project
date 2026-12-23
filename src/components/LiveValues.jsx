import { MOTION_LABELS } from '../eval/motionState.js';
import { fmt } from './format.js';

/** Everything §5.2 asks to show live: link, tilt, charging, motion with direction, and the timer. */
export default function LiveValues({ robot, motion, progress }) {
  const { packet, live, silenceS } = robot;
  const old = packet && !live; // never show old values as current
  const values = [
    ['Robot link', silenceS === null ? 'Waiting' : live ? 'Connected' : `Lost ${fmt(silenceS, 0)} s`, live ? 'text-emerald-700' : 'text-red-700'],
    ['Tilt', packet && !old ? `${fmt(packet.tilt)}°` : '–'],
    ['Charging', packet && !old ? (packet.charging ? 'Yes' : 'No') : '–', packet?.charging && !old ? 'text-emerald-700' : ''],
    ['Battery', packet && !old ? `${fmt(packet.battery)} V` : '–'],
    ['Motion', `${MOTION_LABELS[motion.state]}${motion.direction ? ` ${motion.direction}` : ''}`],
    ['Timer', progress ? `${fmt(progress.elapsedS)} s` : '–'],
  ];
  return (
    <dl className="grid grid-cols-3 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 sm:grid-cols-6">
      {values.map(([label, value, tone = '']) => (
        <div key={label} className="bg-white px-2.5 py-2">
          <dt className="text-xs text-slate-500">{label}</dt>
          <dd className={`text-[13px] font-semibold leading-tight tabular-nums sm:text-base ${tone}`}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
