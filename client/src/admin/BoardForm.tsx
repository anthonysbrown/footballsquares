import { useState, type FormEvent } from 'react';
import { PERIOD_LABEL, PERIODS, type BoardDetail, type Game, type Kind, type Period } from '../../../shared/types.ts';
import { Notice } from '../components/ui.tsx';
import { ApiError, money, when } from '../lib.ts';

const DEFAULTS: Record<string, string> = { 'q1/standard': '20', 'half/standard': '20', 'q3/standard': '20', 'final/standard': '40' };

export function BoardForm({ board, games, submitLabel, onSave }: {
  board?: BoardDetail; games: Game[]; submitLabel: string; onSave: (body: object) => Promise<void>;
}) {
  const [f, setF] = useState({
    gameId: board?.game.id ?? games[0]?.id, name: board?.name ?? '', price: board ? String(board.priceCents / 100) : '10',
    numberMode: board?.numberMode ?? 'single', payoutType: board?.payoutType ?? 'percent',
    reverseEnabled: board?.reverseEnabled ?? false, notes: board?.notes ?? '',
  });
  // Dollars and percent both use two decimals, so one conversion covers both.
  const [pay, setPay] = useState<Record<string, string>>(() =>
    board ? Object.fromEntries(board.payouts.map((p) => [`${p.period}/${p.kind}`, String(p.value / 100)])) : DEFAULTS);
  const [state, setState] = useState<{ busy?: boolean; error?: string; saved?: boolean }>({});
  const set = (patch: Partial<typeof f>) => { setF({ ...f, ...patch }); setState({}); };

  const price = Math.round(Number(f.price) * 100) || 0;
  const kinds: Kind[] = f.reverseEnabled ? ['standard', 'reverse'] : ['standard'];
  const total = PERIODS.reduce((n, p) => n + kinds.reduce((m, k) => m + (Number(pay[`${p}/${k}`]) || 0), 0), 0);
  const percent = f.payoutType === 'percent';
  const over = percent ? total > 100 : total * 100 > price * 100;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setState({ busy: true });
    try {
      await onSave({
        gameId: f.gameId, name: f.name, priceCents: price, numberMode: f.numberMode, payoutType: f.payoutType, reverseEnabled: f.reverseEnabled, notes: f.notes,
        payouts: PERIODS.flatMap((period) => (['standard', 'reverse'] as const).map((kind) => ({ period, kind, value: Math.round((Number(pay[`${period}/${kind}`]) || 0) * 100) }))),
      });
      setState({ saved: true });
    } catch (err) {
      setState({ error: (err as ApiError).message });
    }
  };
  const amount = (period: Period, kind: Kind) => (
    <div className="flex items-center gap-1.5">
      {!percent && <span className="text-muted">$</span>}
      <input className="field" type="number" min="0" step="0.01" inputMode="decimal" aria-label={`${PERIOD_LABEL[period]} ${kind} payout`}
        value={pay[`${period}/${kind}`] ?? ''} placeholder="0" onChange={(e) => { setPay({ ...pay, [`${period}/${kind}`]: e.target.value }); setState({}); }} />
      {percent && <span className="text-muted">%</span>}
    </div>
  );

  return (
    <form onSubmit={submit} className="card space-y-5 p-4 sm:p-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="sm:col-span-2"><span className="label">Game</span>
          <select className="field" value={f.gameId} onChange={(e) => set({ gameId: Number(e.target.value) })}>
            {games.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.away.abbr} at {g.home.abbr}, {when(g.kickoffAt)})</option>)}
          </select>
        </label>
        <label><span className="label">Board name</span><input className="field" required maxLength={80} value={f.name} placeholder="$10 board" onChange={(e) => set({ name: e.target.value })} /></label>
        <label><span className="label">Price per square ($)</span><input className="field" required type="number" min="0" max="100000" step="0.01" inputMode="decimal" value={f.price} onChange={(e) => set({ price: e.target.value })} /></label>
        <label><span className="label">Numbers</span>
          <select className="field" value={f.numberMode} onChange={(e) => set({ numberMode: e.target.value as 'single' })}>
            <option value="single">One set for the whole game</option><option value="quarter">A new set each quarter</option>
          </select>
        </label>
        <label><span className="label">Payouts are</span>
          <select className="field" value={f.payoutType} onChange={(e) => set({ payoutType: e.target.value as 'fixed' })}>
            <option value="percent">A percentage of money from claimed squares</option><option value="fixed">Fixed dollar amounts</option>
          </select>
        </label>
      </div>
      <fieldset>
        <label className="mb-3 flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 accent-flag" checked={f.reverseEnabled} onChange={(e) => set({ reverseEnabled: e.target.checked })} />Also pay the reverse square (winning digits swapped)</label>
        <div className="grid items-center gap-x-3 gap-y-2" style={{ gridTemplateColumns: `minmax(5.5rem, 9rem) repeat(${kinds.length}, minmax(0, 11rem))` }}>
          <span />{kinds.map((k) => <span key={k} className="text-sm text-muted">{k === 'standard' ? 'Winner' : 'Reverse'}</span>)}
          {PERIODS.map((p) => [<span key={p}>{PERIOD_LABEL[p]}</span>, ...kinds.map((k) => <div key={p + k}>{amount(p, k)}</div>)])}
        </div>
        <p className={`mt-3 text-sm ${over ? 'text-foul' : 'text-muted'}`}>
          {percent ? `Adds up to ${+total.toFixed(2)}%${over ? ', which is more than the pot' : ''}.`
            : `Adds up to ${money(Math.round(total * 100))} of the ${money(price * 100)} a full board collects${over ? ', so you would pay out more than you take in' : ''}.`}
        </p>
      </fieldset>
      <label className="block"><span className="label">Notes for players (optional)</span><textarea className="field min-h-20 py-2" maxLength={1000} value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
      {state.error && <Notice tone="bad">{state.error}</Notice>}
      <div className="flex items-center gap-3"><button className="btn btn-go" disabled={state.busy}>{submitLabel}</button>{state.saved && <span role="status" className="text-muted">Saved</span>}</div>
    </form>
  );
}
