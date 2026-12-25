import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { activePeriod } from '../../../shared/logic.ts';
import type { AdminBoard, AdminParticipant, Overview } from '../../../shared/types.ts';
import { Grid, keyOf, PaymentKey } from '../components/Grid.tsx';
import { Payouts } from '../components/Payouts.tsx';
import { copy, Loading, Modal, Notice, Status, useConfirm } from '../components/ui.tsx';
import { api, ApiError, money, plural, usePoll } from '../lib.ts';
import { Stat } from './Admin.tsx';
import { BoardForm } from './BoardForm.tsx';
import { Opening } from './Opening.tsx';

export function BoardAdmin({ overview, reloadOverview }: { overview: Overview; reloadOverview: () => Promise<void> }) {
  const { id } = useParams();
  const base = `/admin/boards/${id}`;
  const navigate = useNavigate();
  const { data, error, setData } = usePoll<AdminBoard>(base, () => 8000);
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<AdminParticipant | null>(null);
  const [unpaidOnly, setUnpaidOnly] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone?: 'bad' } | null>(null);
  const [dialog, ask] = useConfirm();
  if (!data) return <Loading error={error?.message} />;
  const { board, people } = data;
  const url = `${location.origin}/b/${board.slug}`;

  const act = async (method: string, path: string, body?: unknown, done?: string) => {
    try {
      setData(await api<AdminBoard>(method, base + path, body));
      setMessage(done ? { text: done } : null);
      void reloadOverview();
      return true;
    } catch (err) {
      setMessage({ text: (err as ApiError).message, tone: 'bad' });
      return false;
    }
  };
  const state = (body: object, done: string) => act('PATCH', '/state', body, done);
  const draw = () => ask({
    title: board.numbers ? 'Draw new numbers?' : 'Draw the numbers?',
    body: board.numbers ? 'Everyone may already have seen the current numbers. They will be replaced, and any winners recalculated.'
      : `${board.claimed < 100 ? `${plural(100 - board.claimed, 'square')} still unclaimed. ` : ''}The numbers appear for everyone right away and the board locks.`,
    action: 'Draw numbers', run: () => act('POST', '/numbers', undefined, 'Numbers drawn. The board is locked.'),
  });
  const assign = async (to: string | null) => {
    const squares = [...picked].map((k) => ({ row: Math.floor(k / 10), col: k % 10 }));
    if (await act('PUT', '/squares', { name: to, squares }, to ? `${plural(squares.length, 'square')} assigned to ${to}.` : `${plural(squares.length, 'square')} freed.`)) { setPicked(new Set()); setName(''); }
  };
  const taken = board.squares.filter((s) => picked.has(keyOf(s.row, s.col))).length;
  const clean = name.trim();
  const onAssign = (e: FormEvent) => {
    e.preventDefault();
    if (!clean) return;
    if (!taken) return void assign(clean);
    ask({ title: 'Reassign squares?', body: `${plural(taken, 'square')} already belong to someone. They will move to ${clean} and be marked unpaid.`, action: 'Reassign', run: () => assign(clean) });
  };
  const list = people.filter((p) => !unpaidOnly || p.paidSquares < p.squares);
  const owed = board.claimed * board.priceCents;
  const received = board.paid * board.priceCents;

  return (
    <main className="space-y-6">
      {dialog}
      <div>
        <Link to="/admin" className="text-sm text-muted hover:underline">← Boards</Link>
        <div className="mt-2 flex flex-wrap items-center gap-3"><h1 className="text-4xl break-words sm:text-5xl">{board.name}</h1><Status status={board.status} /></div>
        <p className="text-muted">{board.game.name}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className={`btn ${board.visible ? '' : 'btn-go'}`} onClick={() => state({ visible: !board.visible }, board.visible ? 'Board hidden.' : board.status === 'soon' ? 'Board published with a countdown. Claims open at the time you set.' : 'Board published. Share the link below.')}>{board.visible ? 'Hide' : 'Publish'}</button>
        {board.storedStatus === 'open' && <button className="btn" onClick={() => state({ status: 'locked' }, 'Board locked.')}>Lock</button>}
        {board.storedStatus === 'locked' && !board.numbers && <button className="btn" onClick={() => state({ status: 'open' }, 'Board unlocked.')}>Unlock</button>}
        {board.storedStatus !== 'archived' && <button className="btn" onClick={draw}>{board.numbers ? 'Redraw numbers' : 'Draw numbers'}</button>}
        {board.numbers && <button className="btn" onClick={() => ask({ title: 'Clear the numbers?', body: 'The numbers and any winners disappear from this board. You can unlock it again afterwards.', action: 'Clear numbers', run: () => act('DELETE', '/numbers', undefined, 'Numbers cleared.') })}>Clear numbers</button>}
        <button className="btn" onClick={async () => {
          try { const d = await api<AdminBoard>('POST', `${base}/duplicate`); await reloadOverview(); setPicked(new Set()); setMessage({ text: 'This is the copy. It is hidden until you publish it.' }); navigate(`/admin/boards/${d.board.id}`); } catch (e) { setMessage({ text: (e as ApiError).message, tone: 'bad' }); }
        }}>Duplicate</button>
        <a className="btn" href={`/api${base}/export.csv`} download>Export CSV</a>
        <button className="btn" onClick={() => state({ status: board.storedStatus === 'archived' ? 'locked' : 'archived' }, board.storedStatus === 'archived' ? 'Board restored. It is locked.' : 'Board archived. Its link still works, but it is off the homepage.')}>{board.storedStatus === 'archived' ? 'Restore' : 'Archive'}</button>
        <button className="btn btn-danger" onClick={() => ask({
          title: 'Delete this board?', body: `${board.name}, its ${plural(board.claimed, 'claimed square')} and payment records will be gone for good. Archive it instead to keep them.`, action: 'Delete board',
          run: async () => { try { await api('DELETE', base); await reloadOverview(); navigate('/admin'); } catch (e) { setMessage({ text: (e as ApiError).message, tone: 'bad' }); } },
        })}>Delete</button>
      </div>
      {!board.visible && board.storedStatus !== 'archived' && <p role="status" className="rounded-md border-2 border-flag px-4 py-3"><b>Not published yet.</b> Nobody else can see this board or claim squares until you tap Publish.</p>}
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {error && <Notice tone="bad">{error.message}</Notice>}

      {board.storedStatus === 'open' && board.game.status === 'scheduled' && (
        <Opening key={`${board.id}/${board.opensAt}`} board={board} onSave={(opensAt) => act('PUT', '/opening', { opensAt }, opensAt ? 'Opening time saved. The board is published with a countdown.' : 'The board is open for claims.')} />
      )}
      <section className="card flex flex-wrap items-center gap-2 p-3">
        <input className="field min-w-0 flex-1 basis-60" readOnly value={url} aria-label="Share link" onFocus={(e) => e.target.select()} />
        <button className="btn" onClick={async () => setMessage({ text: (await copy(url)) ? 'Link copied.' : 'Select the link and copy it.' })}>Copy link</button>
        <Link className="btn" to={`/b/${board.slug}`}>Open</Link>
        <button className="btn" onClick={() => ask({ title: 'Make a new link?', body: 'The current link stops working for everyone who has it.', action: 'Make new link', run: () => act('POST', '/link', undefined, 'New link ready.') })}>New link</button>
      </section>
      <dl className="card grid grid-cols-2 gap-4 p-4 sm:grid-cols-5">
        <Stat label="Claimed" value={board.claimed} /><Stat label="Available" value={100 - board.claimed} />
        <Stat label="Expected" value={money(owed)} /><Stat label="Received" value={money(received)} /><Stat label="Outstanding" value={money(owed - received)} strong={owed > received} />
      </dl>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
        <section className="min-w-0">
          <h2 className="mb-1 text-3xl">Squares</h2>
          <p className="mb-3 text-muted">Pick any squares, then assign or free them.</p>
          <Grid board={board} period={activePeriod(board.game)} selected={picked} onCell={(r, c) => setPicked((old) => { const n = new Set(old); if (!n.delete(keyOf(r, c))) n.add(keyOf(r, c)); return n; })} />
          <PaymentKey board={board} className="mt-2 text-sm" />
          {picked.size > 0 && (
            <form onSubmit={onAssign} className="sticky bottom-2 z-10 mt-3 flex flex-wrap items-center gap-2 rounded-lg border-2 border-chalk bg-turf p-3">
              <b className="w-full">{plural(picked.size, 'square')} picked</b>
              <input className="field min-w-0 flex-1 basis-40" list="people" value={name} maxLength={40} placeholder="Name" aria-label="Assign to" onChange={(e) => setName(e.target.value)} />
              <datalist id="people">{people.map((p) => <option key={p.id} value={p.name} />)}</datalist>
              <button className="btn btn-go" disabled={!clean}>Assign</button>
              {taken > 0 && <button type="button" className="btn btn-danger" onClick={() => ask({ title: 'Free these squares?', body: `${plural(taken, 'claimed square')} will become available again.`, action: 'Free squares', run: () => assign(null) })}>Free</button>}
              <button type="button" className="btn" onClick={() => setPicked(new Set())}>Cancel</button>
            </form>
          )}
        </section>
        <div className="min-w-0 space-y-6">
          <section>
            <div className="mb-3 flex items-center justify-between gap-3"><h2 className="text-3xl">People</h2>
              <label className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-flag" checked={unpaidOnly} onChange={(e) => setUnpaidOnly(e.target.checked)} />Unpaid only</label></div>
            <ul className="card divide-y divide-line">
              {!list.length && <li className="p-4 text-muted">{people.length ? 'Everyone has paid.' : 'Nobody has claimed a square yet.'}</li>}
              {list.map((p) => {
                const paid = p.paidSquares === p.squares;
                return (
                  <li key={p.id} className="flex items-center gap-2 px-3 py-2">
                    <button className="min-w-0 flex-1 text-left hover:underline" onClick={() => setEditing(p)} aria-label={`Edit ${p.name}`}>
                      <span className="block truncate font-semibold">{p.name} <span className="font-normal text-muted">{p.initials}</span></span>
                      <span className="text-sm text-muted">{plural(p.squares, 'square')}, {paid ? money(p.squares * board.priceCents) : `owes ${money((p.squares - p.paidSquares) * board.priceCents)}`}</span>
                    </button>
                    <button className={`btn btn-sm ${paid ? '' : 'border-flag text-flag'}`} aria-label={`Mark ${p.name} ${paid ? 'unpaid' : 'paid'}`} onClick={() => act('PATCH', `/people/${p.id}`, { paid: !paid })}>{paid ? '✓ Paid' : 'Mark paid'}</button>
                  </li>
                );
              })}
            </ul>
          </section>
          <Payouts board={board} />
        </div>
      </div>
      <section className="max-w-3xl"><h2 className="mb-3 text-3xl">Board settings</h2>
        <BoardForm key={board.id} board={board} games={overview.games} submitLabel="Save settings" onSave={async (body) => { setData(await api<AdminBoard>('PUT', base, body)); void reloadOverview(); }} />
      </section>
      {editing && <EditPerson person={editing} onClose={() => setEditing(null)}
        onSave={async (body) => { setData(await api<AdminBoard>('PATCH', `${base}/people/${editing.id}`, body)); void reloadOverview(); setEditing(null); }}
        onRemove={() => { const p = editing; setEditing(null); ask({ title: `Remove ${p.name}?`, body: `Their ${plural(p.squares, 'square')} will become available again.`, action: 'Remove', run: () => act('DELETE', `/people/${p.id}`, undefined, `${p.name} removed.`) }); }} />}
    </main>
  );
}

function EditPerson({ person, onClose, onSave, onRemove }: { person: AdminParticipant; onClose: () => void; onSave: (b: object) => Promise<void>; onRemove: () => void }) {
  const [name, setName] = useState(person.name);
  const [initials, setInitials] = useState(person.initials);
  const [error, setError] = useState('');
  return (
    <Modal title="Edit person" onClose={onClose}>
      <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); try { await onSave({ name, initials }); } catch (err) { setError((err as ApiError).message); } }}>
        <label className="block"><span className="label">Name</span><input className="field" required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="block"><span className="label">Initials on the small board (up to 3)</span><input className="field uppercase" required maxLength={3} value={initials} onChange={(e) => setInitials(e.target.value)} /></label>
        {error && <Notice tone="bad">{error}</Notice>}
        <div className="flex justify-between gap-2"><button type="button" className="btn btn-danger" onClick={onRemove}>Remove</button><button className="btn btn-go">Save</button></div>
      </form>
    </Modal>
  );
}
