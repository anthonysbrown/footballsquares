import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { DisplayStatus, Team } from '../../../shared/types.ts';
import { inkOn, STATUS_LABEL } from '../lib.ts';

export function Logo({ team, className = 'size-10' }: { team: Team; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (team.logoUrl && failed !== team.logoUrl) {
    return <img src={team.logoUrl} alt="" className={`${className} shrink-0 object-contain`} onError={() => setFailed(team.logoUrl)} />;
  }
  return (
    <span className={`${className} @container num flex shrink-0 items-center justify-center rounded-full border border-chalk/40`} style={{ background: team.color, color: inkOn(team.color) }} aria-hidden>
      <span className="text-[42cqw] leading-none">{team.abbr}</span>
    </span>
  );
}

const TONE: Record<DisplayStatus, string> = {
  soon: 'border-flag text-flag', open: 'border-chalk/50 text-chalk', full: 'border-line text-muted', locked: 'border-line text-muted',
  live: 'border-flag bg-flag text-pit', final: 'border-line text-muted', archived: 'border-line text-muted',
};
export const Status = ({ status }: { status: DisplayStatus }) => (
  <span className={`inline-block rounded border px-2 py-0.5 text-xs font-bold ${TONE[status]}`}>{STATUS_LABEL[status]}</span>
);

export function Progress({ value, label }: { value: number; label: string }) {
  return (
    <div role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} aria-label={label} className="h-2 overflow-hidden rounded-full bg-pit">
      <div className="h-full bg-chalk transition-[width] duration-500" style={{ width: `${value}%` }} />
    </div>
  );
}

export const Notice = ({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'bad' }) => (
  <p role={tone === 'bad' ? 'alert' : 'status'} className={`rounded-md border px-3 py-2 ${tone === 'bad' ? 'border-foul/60 text-foul' : 'border-line bg-turf-2'}`}>{children}</p>
);

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} aria-label={title} onClose={onClose} onClick={(e) => { if (e.target === ref.current) ref.current?.close(); }}
      className="no-print w-[min(30rem,calc(100vw-1.5rem))] rounded-lg border border-line bg-turf p-0">
      <div className="p-5">
        <h2 className="mb-4 text-3xl">{title}</h2>
        {children}
      </div>
    </dialog>
  );
}

interface Question { title: string; body: string; action: string; run: () => unknown }
/** const [dialog, ask] = useConfirm(); ask({...}) shows a confirmation before anything hard to undo. */
export function useConfirm(): [ReactNode, (q: Question) => void] {
  const [q, setQ] = useState<Question | null>(null);
  const node = q && (
    <Modal title={q.title} onClose={() => setQ(null)}>
      <p className="mb-5 text-muted">{q.body}</p>
      <div className="flex flex-wrap justify-end gap-2">
        <button className="btn" onClick={() => setQ(null)}>Cancel</button>
        <button className="btn btn-go" onClick={() => { setQ(null); q.run(); }}>{q.action}</button>
      </div>
    </Modal>
  );
  return [node, setQ];
}

export async function copy(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

export const Loading = ({ error }: { error?: string }) => (
  <div className="flex min-h-[50dvh] items-center justify-center p-6 text-center text-muted">{error ? <Notice tone="bad">{error}</Notice> : 'Loading…'}</div>
);
