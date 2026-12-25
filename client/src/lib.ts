import { useCallback, useEffect, useRef, useState } from 'react';
import type { DisplayStatus, Game, Team } from '../../shared/types.ts';

export class ApiError extends Error {
  constructor(public status: number, message: string, public data: any = {}) { super(message); }
}

// How far the server's clock is ahead of this device's, from the Date header of the last response.
let clockOffset = 0;
export const serverNow = () => Date.now() + clockOffset;

async function request(method: string, path: string, body?: unknown): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'No connection. Check your internet and try again.');
  }
  const date = Date.parse(res.headers.get('date') ?? '');
  if (date) clockOffset = Math.abs(date - Date.now()) < 2000 ? 0 : date - Date.now(); // the header only has whole seconds
  const text = await res.text();
  if (res.ok) return text;
  let data: any = {};
  try { data = JSON.parse(text); } catch { /* not JSON, e.g. a proxy error page */ }
  throw new ApiError(res.status, data.error ?? 'The server is not responding. Try again in a minute.', data);
}

export const api = async <T,>(method: string, path: string, body?: unknown): Promise<T> => JSON.parse(await request(method, path, body));

/**
 * Loads a resource and keeps it fresh. Polling stops while the tab is hidden and
 * resumes with an immediate refresh when it is shown again.
 */
export function usePoll<T>(path: string, interval: (data: T | null) => number) {
  const [data, setState] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const seq = useRef(0);
  const last = useRef('');
  const current = useRef<T | null>(null);
  const every = useRef(interval);
  every.current = interval;

  const setData = useCallback((next: T) => {
    seq.current++; // discard any poll already in flight: it predates this
    last.current = '';
    current.current = next;
    setState(next);
  }, []);

  const reload = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const text = await request('GET', path);
      if (mine !== seq.current) return;
      setError(null);
      if (text !== last.current) {
        last.current = text;
        current.current = JSON.parse(text);
        setState(current.current);
      }
    } catch (err) {
      if (mine === seq.current) setError(err as ApiError);
    }
  }, [path]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const loop = async () => {
      clearTimeout(timer);
      if (stopped || document.hidden) return;
      await reload();
      clearTimeout(timer);
      if (!stopped && !document.hidden) timer = setTimeout(loop, every.current(current.current));
    };
    const onVisible = () => { if (document.hidden) clearTimeout(timer); else void loop(); };
    current.current = null;
    last.current = '';
    setState(null);
    setError(null);
    void loop();
    document.addEventListener('visibilitychange', onVisible);
    return () => { stopped = true; seq.current++; clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [reload]);

  return { data, error, setData, reload };
}

export const money = (cents: number) =>
  (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: cents % 100 ? 2 : 0 });

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Date to be set';

export const whenZoned = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });

/** ISO time to the value a datetime-local input expects, in this device's time zone. */
export const localInput = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

/** Shortens a polling delay so the page refreshes itself the moment a board opens. */
export const untilOpening = (opensAt: (string | null)[], delay: number) => {
  const waits = opensAt.flatMap((t) => (t && Date.parse(t) > serverNow() - 5000 ? [Date.parse(t) - serverNow() + 150] : []));
  return Math.max(500, Math.min(delay, ...waits));
};

export const STATUS_LABEL: Record<DisplayStatus, string> = {
  soon: 'Opens soon', open: 'Open', full: 'Full', locked: 'Locked', live: 'Live', final: 'Final', archived: 'Archived',
};

export function gameClock(g: Game): string {
  if (g.status === 'scheduled') return when(g.kickoffAt);
  if (g.status === 'final') return g.period > 4 ? 'Final, overtime' : 'Final';
  if (g.status === 'halftime') return 'Halftime';
  const p = g.period > 4 ? (g.period > 5 ? `${g.period - 4}OT` : 'OT') : ['Kickoff', '1st', '2nd', '3rd', '4th'][g.period];
  return g.clock ? `${p} ${g.clock}` : p;
}

// ---------- Team colors ----------

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (hex: string) => {
  const [r, g, b] = rgb(hex).map((v) => { const c = v / 255; return c <= 0.04 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const distance = (a: string, b: string) => Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i]));
export const inkOn = (hex: string) => (luminance(hex) > 0.24 ? '#0a0f0c' : '#ffffff');

/** Near-black colors vanish on this background, and two alike confuse the axes: use the alternate then. */
export function gameColors(home: Team, away: Team) {
  const pick = (t: Team) => (luminance(t.color) < 0.012 ? t.altColor : t.color);
  const h = pick(home);
  let a = pick(away);
  if (distance(h, a) < 70) a = a === away.color ? away.altColor : away.color;
  return { home: h, away: a };
}

export const remember = (name: string) => { try { localStorage.setItem('squares-name', name); } catch { /* private mode */ } };
export const recall = () => { try { return localStorage.getItem('squares-name') ?? ''; } catch { return ''; } };
