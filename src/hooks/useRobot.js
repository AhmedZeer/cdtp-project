import { useCallback, useEffect, useRef, useState } from 'react';
import { SPEC } from '../eval/spec.js';

const EMPTY = { link: { up: false, detail: null }, packet: null, silenceS: null, received: 0, rejected: 0, lastHex: null, lastReject: null };
export const nowS = () => performance.now() / 1000;

/**
 * The robot, through the laptop's bridge. source: 'real' | 'sim'.
 * onPacket(t, packet) and onWorld(world) are called directly for every message.
 */
export function useRobot(source, { onPacket, onWorld }) {
  const [robot, setRobot] = useState(EMPTY);
  const handlers = useRef({ onPacket, onWorld }), socketRef = useRef(null);
  useEffect(() => { handlers.current = { onPacket, onWorld }; });

  useEffect(() => {
    let socket, retry, closed = false, lastPacketAt = null;
    const open = () => {
      socket = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/robot?source=${source}`);
      socketRef.current = socket;
      socket.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.type === 'world') handlers.current.onWorld(message.world);
        else if (message.type === 'link') setRobot((r) => ({ ...r, link: message }));
        else if (message.type === 'packet') {
          const t = nowS();
          lastPacketAt = t;
          handlers.current.onPacket(t, message.packet);
          setRobot((r) => ({ ...r, packet: message.packet, silenceS: 0, received: r.received + 1, lastHex: message.hex }));
        } else if (message.type === 'rejected') setRobot((r) => ({ ...r, rejected: r.rejected + 1, lastReject: message }));
      };
      socket.onclose = () => {
        if (closed) return;
        setRobot((r) => ({ ...r, link: { up: false, detail: 'The laptop is not answering.' } }));
        retry = setTimeout(open, 1000);
      };
    };
    open();
    const clock = setInterval(() => { if (lastPacketAt !== null) setRobot((r) => ({ ...r, silenceS: nowS() - lastPacketAt })); }, 250);
    return () => { closed = true; clearTimeout(retry); clearInterval(clock); socket.close(); setRobot(EMPTY); };
  }, [source]);

  const act = useCallback((name) => { if (socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ act: name })); }, []);
  return { ...robot, live: robot.silenceS !== null && robot.silenceS <= SPEC.linkMaxGapS, act };
}
