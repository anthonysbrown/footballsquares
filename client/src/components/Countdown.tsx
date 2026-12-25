import { useEffect, useState } from 'react';
import { serverNow } from '../lib.ts';

/** Ticks down to a moment using the server's clock, so a phone with the wrong time still agrees. */
export function Countdown({ to }: { to: string }) {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const t = setInterval(() => setNow(serverNow()), 500);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.ceil((Date.parse(to) - now) / 1000));
  if (!s) return <>any second now</>;
  const [d, h, m] = [Math.floor(s / 86400), Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60];
  const two = (n: number) => String(n).padStart(2, '0');
  return <span className="tabular-nums">{d > 0 && `${d}d `}{d + h > 0 && `${d ? two(h) : h}:`}{d + h > 0 ? two(m) : m}:{two(s % 60)}</span>;
}
