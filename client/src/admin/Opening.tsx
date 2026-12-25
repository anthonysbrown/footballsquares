import { useState } from 'react';
import type { BoardDetail } from '../../../shared/types.ts';
import { Countdown } from '../components/Countdown.tsx';
import { localInput, whenZoned } from '../lib.ts';

/** Sets when people can start claiming. Times are typed and shown in this device's time zone. */
export function Opening({ board, onSave }: { board: BoardDetail; onSave: (opensAt: string | null) => Promise<boolean> }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(() => localInput(board.opensAt));
  const waiting = board.status === 'soon' && board.opensAt;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone.replaceAll('_', ' ');
  const picked = value ? new Date(value) : null;
  const save = async (opensAt: string | null) => { if (await onSave(opensAt)) setEditing(false); };
  return (
    <section className="card space-y-3 p-4" aria-label="Opening time">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <h2 className="text-2xl">Opening time</h2>
          {waiting ? <p>Claims open <b>{whenZoned(board.opensAt!)}</b> <span className="text-muted">(in <Countdown to={board.opensAt!} />)</span></p>
            : <p className="text-muted">{board.visible ? 'Open now. People can claim squares.' : 'No time set. Claims open as soon as you publish.'}</p>}
        </div>
        {waiting && <button className="btn" onClick={() => void save(null)}>Open now</button>}
        {!editing && <button className="btn" onClick={() => { setValue(localInput(board.opensAt)); setEditing(true); }}>{waiting ? 'Change time' : 'Set a time'}</button>}
      </div>
      {editing && (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (picked) void save(picked.toISOString()); }}>
          <label className="block sm:max-w-xs"><span className="label">Let people claim from</span><input className="field" type="datetime-local" required value={value} onChange={(e) => setValue(e.target.value)} /></label>
          <p className="text-sm text-muted">{picked && !Number.isNaN(picked.getTime()) ? <>That is <b className="text-chalk">{whenZoned(picked.toISOString())}</b>. </> : ''}Times use this device's time zone ({zone}). Everyone else sees it in theirs.</p>
          <p className="text-sm text-muted">Saving publishes the board right away with a countdown, so you can share the link early.</p>
          <div className="flex gap-2"><button className="btn btn-go">Save time</button><button type="button" className="btn" onClick={() => setEditing(false)}>Cancel</button></div>
        </form>
      )}
    </section>
  );
}
