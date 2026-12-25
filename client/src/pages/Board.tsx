import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { activePeriod, showPhone, smsLink, squareNumber, venmoLink } from '../../../shared/logic.ts';
import { PERIOD_LABEL, PERIODS, type AdminBoard, type BoardDetail, type Period } from '../../../shared/types.ts';
import { Countdown } from '../components/Countdown.tsx';
import { Grid, keyOf, PaymentKey } from '../components/Grid.tsx';
import { Payouts } from '../components/Payouts.tsx';
import { PrintSheet } from '../components/PrintSheet.tsx';
import { Scoreboard } from '../components/Scoreboard.tsx';
import { copy, Loading, Modal, Notice, Progress, Status } from '../components/ui.tsx';
import { useWinnerParty } from '../components/useWinnerParty.tsx';
import { api, ApiError, money, plural, recall, remember, untilOpening, usePoll, whenZoned } from '../lib.ts';

const pace = (b: BoardDetail | null) => untilOpening([b?.opensAt ?? null], b?.status === 'live' || b?.claimable ? 5000 : 15_000);

const listNumbers = (keys: Iterable<number>) => [...keys].sort((a, b) => a - b).map((k) => squareNumber(Math.floor(k / 10), k % 10)).join(', ');

export function Board() {
  const { slug = '' } = useParams();
  const { data: board, error, setData, reload } = usePoll<BoardDetail>(`/boards/${slug}`, pace);
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const [person, setPerson] = useState<number | null>(null);
  const [zoom, setZoom] = useState(false);
  const [tab, setTab] = useState<Period | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [receipt, setReceipt] = useState<{ name: string; squares: number[] } | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone?: 'bad' } | null>(null);
  const news = useWinnerParty(board);

  useEffect(() => { if (board) document.title = board.name; }, [board]);

  const waiting = useRef(false);
  useEffect(() => {
    if (!board) return;
    if (waiting.current && board.claimable) setNotice({ text: 'Squares are open. Pick yours!' });
    waiting.current = board.status === 'soon';
  }, [board]);

  // Somebody else can take a square while it is selected here.
  useEffect(() => {
    if (!board || !picked.size) return;
    const taken = new Set(board.squares.map((s) => keyOf(s.row, s.col)));
    const left = new Set(board.claimable ? [...picked].filter((k) => !taken.has(k)) : []);
    if (left.size === picked.size) return;
    setNotice({ text: board.claimable ? `${plural(picked.size - left.size, 'square')} you picked just got taken.` : board.closedReason ?? '', tone: 'bad' });
    setPicked(left);
  }, [board, picked]);

  const onCell = useCallback((row: number, col: number) => {
    if (!board) return;
    const owner = board.squares.find((s) => s.row === row && s.col === col)?.participantId;
    if (owner) return setPerson((p) => (p === owner ? null : owner));
    if (!board.claimable) return;
    setNotice(null);
    setPicked((old) => {
      const next = new Set(old);
      if (!next.delete(keyOf(row, col))) next.add(keyOf(row, col));
      return next;
    });
  }, [board]);

  const free = useMemo(() => {
    const taken = new Set(board?.squares.map((s) => keyOf(s.row, s.col)));
    return Array.from({ length: 100 }, (_, k) => k).filter((k) => !taken.has(k) && !picked.has(k));
  }, [board, picked]);

  if (!board) return <Loading error={error?.message} />;

  const random = (n: number) => {
    const pool = [...free];
    const next = new Set(picked);
    while (n-- > 0 && pool.length) next.add(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
    setPicked(next);
  };
  const period = tab ?? activePeriod(board.game);
  const shown = board.participants.find((p) => p.id === person);
  const unpaid = (id: number) => board.squares.filter((s) => s.participantId === id && !s.paid).length;
  const count = (id: number) => board.squares.filter((s) => s.participantId === id).length;
  const owing = (id: number) => board.squares.filter((s) => s.participantId === id && !s.paid).map((s) => keyOf(s.row, s.col));
  const owned = (id: number) => board.squares.filter((s) => s.participantId === id).map((s) => keyOf(s.row, s.col));
  const publish = async () => {
    try {
      setData((await api<AdminBoard>('PATCH', `/admin/boards/${board.id}/state`, { visible: true })).board);
      setNotice({ text: 'Published. Share the link so people can claim squares.' });
    } catch (err) {
      setNotice({ text: (err as ApiError).message, tone: 'bad' });
    }
  };
  const share = async () => {
    const url = `${location.origin}/b/${board.slug}`;
    if (navigator.share && matchMedia('(pointer: coarse)').matches) return void navigator.share({ title: board.name, url }).catch(() => {});
    setNotice({ text: (await copy(url)) ? 'Link copied.' : `Copy this link: ${url}` });
  };
  const claimed = (next: BoardDetail, name: string, squares: number[]) => {
    setData(next);
    setPicked(new Set());
    setConfirming(false);
    setPerson(next.participants.find((p) => p.name.toLowerCase() === name.toLowerCase())?.id ?? null);
    setNotice(null);
    setReceipt({ name, squares });
  };

  const actions = (
    <>
      <button className="btn btn-sm" disabled={!free.length} onClick={() => random(1)}>+1 random</button>
      <button className="btn btn-sm" disabled={!free.length} onClick={() => random(5)}>+5 random</button>
      {picked.size > 0 && <button className="btn btn-sm" onClick={() => setPicked(new Set())}>Clear</button>}
    </>
  );

  return (
    <>
      <div className={`no-print mx-auto max-w-[1500px] px-2 pt-2 sm:px-5 sm:pt-4 ${board.claimable ? 'pb-36 lg:pb-10' : 'pb-10'}`}>
        <header className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 px-1">
          <Link to="/" className="btn btn-sm" aria-label="All boards">←<span className="hidden sm:inline">All boards</span></Link>
          <h1 className="min-w-0 flex-1 truncate py-1 text-3xl sm:text-4xl">{board.name}</h1>
          <Status status={board.status} />
          <div className="flex gap-2 max-sm:w-full max-sm:[&>*]:flex-1">
            <button className="btn btn-sm px-2 lg:hidden" aria-pressed={zoom} onClick={() => setZoom(!zoom)}>{zoom ? 'Fit board' : 'Zoom in'}</button>
            <PayButton board={board} name={shown?.name} squares={shown && owing(shown.id)} className="btn-sm max-w-80 max-lg:hidden" />
            <button className="btn btn-sm" onClick={share}>Share</button>
            <button className="btn btn-sm" onClick={() => window.print()}>Print</button>
            <Link className="btn btn-sm" to={`/tv/${board.slug}`}>TV mode</Link>
          </div>
        </header>
        {!board.visible && (
          <div role="status" className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-md border-2 border-flag px-4 py-3">
            <p className="min-w-0 flex-1 basis-60"><b>Not published yet.</b> Only you can see this board, because you're signed in as admin. Publish it so people can claim squares.</p>
            <button className="btn btn-go" onClick={publish}>Publish</button>
          </div>
        )}
        <Scoreboard game={board.game} />
        <div aria-live="polite" className="mt-3 space-y-2 empty:hidden">
          {news && <p className="rounded-md bg-flag px-4 py-3 font-display text-2xl font-extrabold text-pit">{news}</p>}
          {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
          {error && <Notice tone="bad">{error.status === 404 ? 'This board is no longer available.' : 'Reconnecting. Scores and squares may be out of date.'}</Notice>}
        </div>

        {board.status === 'soon' && board.opensAt && (
          <section aria-label="Opening time" className="mt-3 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 rounded-lg border-2 border-flag px-4 py-3">
            <p className="font-display text-4xl leading-none font-extrabold text-flag sm:text-5xl">Opens in <Countdown to={board.opensAt} /></p>
            <p className="text-sm text-muted">{whenZoned(board.opensAt)}. Keep this page open, it unlocks by itself.</p>
          </section>
        )}

        <main className="board-page mt-3">
          <div className="board-col min-w-0">
            {board.numberMode === 'quarter' && (
              <div className="mb-2 flex gap-1" role="group" aria-label="Numbers for">
                {PERIODS.map((p) => (
                  <button key={p} aria-pressed={p === period} onClick={() => setTab(p)} className={`min-h-10 flex-1 rounded-md border px-1 text-sm font-semibold ${p === period ? 'border-chalk bg-chalk text-pit' : 'border-line'}`}>
                    {PERIOD_LABEL[p].replace(' quarter', '')}
                  </button>
                ))}
              </div>
            )}
            <div className={zoom ? 'board-zoom' : ''}>
              <Grid board={board} period={period} selected={picked} person={person} onCell={onCell} />
            </div>
            <PayButton board={board} name={shown?.name} squares={shown && owing(shown.id)} className="mt-2 w-full lg:hidden" />
            <div className="mt-2 flex min-h-10 flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <PaymentKey board={board} className="text-sm" />
              <p className="min-w-0 text-sm" aria-live="polite">
                {shown ? <><b>{shown.name}</b> has {plural(count(shown.id), 'square')} ({listNumbers(owned(shown.id))}){board.priceCents > 0 && (unpaid(shown.id) ? `, ${unpaid(shown.id)} unpaid` : ', all paid')}</>
                  : <span className="text-muted">{board.numbers ? 'Tap a square to see whose it is.' : 'Numbers are drawn once the board is locked.'}</span>}
              </p>
            </div>
          </div>

          <aside className="min-w-0 space-y-4">
            {board.leading && (
              <section className="card border-flag p-4">
                <p className="text-sm text-muted">Winning right now ({PERIOD_LABEL[board.leading.period].toLowerCase()})</p>
                <p className="font-display text-4xl leading-none font-extrabold text-flag">{board.leading.name ?? 'Unclaimed square'}</p>
              </section>
            )}
            <section className="card p-4">
              <div className="mb-2 flex items-baseline justify-between">
                <span><b className="num text-4xl">{money(board.priceCents)}</b> per square</span>
                <span className="text-sm text-muted">{100 - board.claimed} left</span>
              </div>
              <Progress value={board.claimed} label="Squares claimed" />
              {board.claimable ? (
                <div className="mt-4 hidden lg:block">
                  <p className="mb-2">{picked.size ? <><b>{plural(picked.size, 'square')}</b> picked, {money(picked.size * board.priceCents)}<span className="block text-sm text-muted">Numbers {listNumbers(picked)}</span></> : 'Click open squares to pick them.'}</p>
                  <div className="mb-3 flex flex-wrap gap-2">{actions}</div>
                  <button className="btn btn-go w-full" disabled={!picked.size} onClick={() => setConfirming(true)}>Claim squares</button>
                </div>
              ) : <p className="mt-3 text-muted">{board.closedReason}</p>}
            </section>
            <Payouts board={board} />
            {(board.notes || board.paymentNote) && (
              <section className="card p-4">
                <h2 className="mb-2 text-2xl">Good to know</h2>
                {board.paymentNote && <p className="break-words">{board.paymentNote}</p>}
                {board.notes && <p className="mt-1 break-words whitespace-pre-line text-muted">{board.notes}</p>}
              </section>
            )}
            {board.participants.length > 0 && (
              <section className="card p-4">
                <h2 className="mb-2 text-2xl">Who's in</h2>
                {board.venmo && <p className="mb-2 text-sm text-muted">Tap a name to fill in what they owe on the Venmo button.</p>}
                <ul className="grid grid-cols-2 gap-x-4 lg:grid-cols-1 xl:grid-cols-2">
                  {board.participants.map((p) => (
                    <li key={p.id}>
                      <button aria-pressed={p.id === person} onClick={() => setPerson(p.id === person ? null : p.id)} className={`flex min-h-9 w-full items-center justify-between gap-2 rounded px-1.5 text-left hover:bg-turf-2 ${p.id === person ? 'bg-turf-2 font-bold' : ''}`}>
                        <span className="truncate">{p.name}</span><span className="text-muted">{count(p.id)}</span>
                      </button>
                      {p.id === person && unpaid(p.id) > 0 && <PayButton board={board} name={p.name} squares={owing(p.id)} className="btn-sm my-1 w-full px-2" />}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </aside>
        </main>
      </div>

      {board.claimable && (
        <div className="no-print fixed inset-x-0 bottom-0 z-20 border-t-2 border-line bg-turf px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:hidden">
          <div className="mx-auto max-w-3xl sm:flex sm:gap-2">
            <div className="flex gap-2 max-sm:mb-2 max-sm:[&>*]:flex-1 sm:[&>*]:min-h-11">{actions}</div>
            <button className="btn btn-go w-full" disabled={!picked.size} onClick={() => setConfirming(true)}>
              {picked.size ? `Claim ${plural(picked.size, 'square')}, ${money(picked.size * board.priceCents)}` : 'Tap squares to pick them'}
            </button>
          </div>
        </div>
      )}
      {confirming && picked.size > 0 && <ClaimDialog board={board} picked={picked} onClose={() => setConfirming(false)} onDone={claimed} onConflict={reload} />}
      {receipt && (
        <Modal title="You're in" onClose={() => setReceipt(null)}>
          <p className="mb-4"><b>{receipt.name}</b>: {plural(receipt.squares.length, 'square')} ({listNumbers(receipt.squares)})</p>
          {board.priceCents > 0 && <p className="mb-4">To pay <b className="num text-3xl">{money(receipt.squares.length * board.priceCents)}</b></p>}
          {board.paymentNote && <p className="mb-4 break-words text-muted">{board.paymentNote}</p>}
          <PayButton board={board} name={receipt.name} squares={receipt.squares} className="w-full" />
          {board.cashPhone && (
            <a className="btn mt-2 w-full flex-col gap-0 py-1.5 whitespace-normal" href={smsLink(board.cashPhone, `Hi, I'd like to pay cash for ${paymentFor(board, receipt.name, receipt.squares)}. Total: ${money(receipt.squares.length * board.priceCents)}.`)}>
              Pay with cash<span className="text-sm font-normal text-muted">Text {showPhone(board.cashPhone)}</span>
            </a>
          )}
          <button className="mt-2 min-h-11 w-full text-muted hover:text-chalk hover:underline" onClick={() => setReceipt(null)}>Close</button>
        </Modal>
      )}
      <PrintSheet board={board} />
    </>
  );
}

/** Says who is paying for what, so payments can be matched up. Long lists become a count. */
const paymentFor = (board: BoardDetail, name: string, squares: number[]) =>
  `${board.name}: ${name}, ${squares.length > 12 ? plural(squares.length, 'square') : `square${squares.length === 1 ? '' : 's'} ${listNumbers(squares)}`}`;

/** Opens Venmo. With a person who owes, the amount and squares are filled in; otherwise the payer types the amount. */
function PayButton({ board, name, squares = [], className }: { board: BoardDetail; name?: string; squares?: number[]; className: string }) {
  if (!board.venmo) return null;
  const cents = name && squares.length ? squares.length * board.priceCents : null;
  return (
    <a className={`btn btn-venmo py-1 text-center leading-tight whitespace-normal wrap-anywhere ${className}`} target="_blank" rel="noreferrer" href={venmoLink(board.venmo, cents, cents && name ? paymentFor(board, name, squares) : board.name)}>
      {cents ? `Venmo ${money(cents)} for ${name}` : 'Pay with Venmo'}
    </a>
  );
}

function ClaimDialog({ board, picked, onClose, onDone, onConflict }: {
  board: BoardDetail; picked: ReadonlySet<number>; onClose: () => void;
  onDone: (b: BoardDetail, name: string, squares: number[]) => void; onConflict: () => void;
}) {
  const [name, setName] = useState(recall);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const clean = name.replace(/\s+/g, ' ').trim();
  const existing = board.participants.find((p) => p.name.toLowerCase() === clean.toLowerCase());

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!clean) return setError('Enter your name.');
    setBusy(true);
    setError('');
    try {
      const squares = [...picked].map((k) => ({ row: Math.floor(k / 10), col: k % 10 }));
      const next = await api<BoardDetail>('POST', `/boards/${board.slug}/claims`, { name: clean, squares });
      remember(clean);
      onDone(next, clean, [...picked]);
    } catch (err) {
      setError((err as ApiError).message);
      setBusy(false);
      if ((err as ApiError).status === 409) onConflict();
    }
  };

  return (
    <Modal title={`Claim ${plural(picked.size, 'square')}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-muted">{picked.size === 1 ? 'Number' : 'Numbers'} {listNumbers(picked)}</p>
        <div>
          <label className="label" htmlFor="claim-name">Your name</label>
          <input id="claim-name" className="field" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="name" autoFocus placeholder="First and last name" />
          {existing && <p className="mt-2 text-sm text-flag">{existing.name} is already on this board. These squares will be added to theirs. If that isn't you, add a last name or initial.</p>}
        </div>
        {error && <Notice tone="bad">{error}</Notice>}
        <div className="flex items-center justify-between gap-3">
          <span>Total <b className="num text-3xl">{money(picked.size * board.priceCents)}</b></span>
          <div className="flex gap-2">
            <button type="button" className="btn" onClick={onClose}>Back</button>
            <button className="btn btn-go" disabled={busy}>{busy ? 'Claiming…' : 'Confirm'}</button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
