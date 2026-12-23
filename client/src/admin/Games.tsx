import { useState, type FormEvent } from 'react';
import type { Game, GameStatus, Overview, Score, Team } from '../../../shared/types.ts';
import { Logo, Modal, Notice, useConfirm } from '../components/ui.tsx';
import { api, ApiError, gameClock, plural, when } from '../lib.ts';

export function Games({ data, reload }: { data: Overview; reload: () => Promise<void> }) {
  const [editing, setEditing] = useState<Game | 'new' | null>(null);
  const [finding, setFinding] = useState(false);
  const [error, setError] = useState('');
  const [dialog, ask] = useConfirm();
  const run = async (fn: () => Promise<unknown>) => { try { await fn(); setError(''); await reload(); } catch (e) { setError((e as ApiError).message); } };
  return (
    <main className="space-y-6">
      {dialog}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-5xl">Games</h1>
        <div className="flex gap-2"><button className="btn" onClick={() => setFinding(true)}>Find on ESPN</button><button className="btn btn-go" onClick={() => setEditing('new')}>Add game</button></div>
      </div>
      {error && <Notice tone="bad">{error}</Notice>}
      {!data.games.length && <Notice>No games yet. Find one on ESPN for automatic scores, or add it yourself.</Notice>}
      {data.games.map((g) => {
        const boards = data.boards.filter((b) => b.game.id === g.id);
        const auto = g.scoreSource === 'espn';
        return (
          <article key={g.id} className="card p-4 sm:p-5">
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <Logo team={g.away} /><Logo team={g.home} />
              <div className="min-w-0 flex-1 basis-48">
                <h2 className="text-3xl">{g.name}</h2>
                <p className="text-sm text-muted">{g.away.name} at {g.home.name} · {when(g.kickoffAt)} · {plural(boards.length, 'board')}</p>
              </div>
              <button className="btn btn-sm" onClick={() => setEditing(g)}>Edit</button>
              <button className="btn btn-sm btn-danger" onClick={() => ask({ title: 'Delete this game?', body: `${g.name} and its scores will be gone for good.`, action: 'Delete game', run: () => run(() => api('DELETE', `/admin/games/${g.id}`)) })}>Delete</button>
            </div>
            {g.espnEventId && (
              <div className="mb-4 flex flex-wrap items-center gap-3 rounded-md bg-turf-2 px-3 py-2">
                <span className="min-w-0 flex-1 basis-56 text-sm">
                  {auto ? <>Scores update from ESPN. {g.lastSyncedAt && `Last checked ${new Date(g.lastSyncedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`}</> : 'Automatic scores are off. You are scoring by hand.'}
                  {g.syncError && <span className="block text-foul">ESPN problem: {g.syncError}. Score by hand if this continues.</span>}
                </span>
                {auto && <button className="btn btn-sm" onClick={() => run(() => api('PUT', `/admin/games/${g.id}/source`, { source: 'espn' }))}>Check now</button>}
                <button className="btn btn-sm" onClick={() => run(() => api('PUT', `/admin/games/${g.id}/source`, { source: auto ? 'manual' : 'espn' }))}>{auto ? 'Score by hand' : 'Turn on ESPN scores'}</button>
              </div>
            )}
            {auto ? <p className="font-display text-3xl font-extrabold">{g.status !== 'scheduled' && `${g.away.abbr} ${g.awayScore}, ${g.home.abbr} ${g.homeScore} · `}<span className="text-flag">{gameClock(g)}</span></p>
              : <ScoreForm key={JSON.stringify([g.status, g.period, g.clock, g.homeScore, g.awayScore, g.checkpoints])} game={g} onSaved={reload} />}
          </article>
        );
      })}
      {editing && <GameDialog game={editing === 'new' ? null : editing} teams={data.teams} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reload(); }} />}
      {finding && <EspnDialog games={data.games} onClose={() => setFinding(false)} onSaved={async () => { setFinding(false); await reload(); }} />}
    </main>
  );
}

type Pair = { home: string; away: string };
const toPair = (s?: Score): Pair => ({ home: s ? String(s.home) : '', away: s ? String(s.away) : '' });
const PHASES: { label: string; status: GameStatus; period: number }[] = [
  { label: 'Not started', status: 'scheduled', period: 0 }, { label: '1st quarter', status: 'live', period: 1 }, { label: '2nd quarter', status: 'live', period: 2 },
  { label: 'Halftime', status: 'halftime', period: 2 }, { label: '3rd quarter', status: 'live', period: 3 }, { label: '4th quarter', status: 'live', period: 4 },
  { label: 'Overtime', status: 'live', period: 5 }, { label: 'Final', status: 'final', period: 4 }, { label: 'Final, overtime', status: 'final', period: 5 },
];

function ScoreForm({ game, onSaved }: { game: Game; onSaved: () => Promise<void> }) {
  const start = PHASES.findIndex((p) => p.status === game.status && (p.period === Math.min(game.period, 5) || (p.status === 'final' && p.period === 4 && game.period < 5) || p.status === 'scheduled' || p.status === 'halftime'));
  const [phase, setPhase] = useState(Math.max(0, start));
  const [clock, setClock] = useState(game.clock ?? '');
  const [now, setNow] = useState<Pair>({ home: String(game.homeScore), away: String(game.awayScore) });
  const [points, setPoints] = useState({ q1: toPair(game.checkpoints.q1), half: toPair(game.checkpoints.half), q3: toPair(game.checkpoints.q3) });
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});

  const save = async (at = phase, cps = points) => {
    const parse = (p: Pair): Score | null => {
      if (p.home === '' && p.away === '') return null;
      if (p.home === '' || p.away === '') throw new Error('Enter both teams\' scores, or leave both empty.');
      return { home: Number(p.home), away: Number(p.away) };
    };
    setState({ busy: true });
    try {
      const { status, period } = PHASES[at];
      await api('PUT', `/admin/games/${game.id}/score`, {
        status, period, clock: status === 'live' ? clock.trim() || null : null, homeScore: Number(now.home), awayScore: Number(now.away),
        checkpoints: { q1: parse(cps.q1), half: parse(cps.half), q3: parse(cps.q3) },
      });
      await onSaved();
      setState({});
    } catch (e) {
      setState({ error: (e as Error).message });
    }
  };
  /** Records the current score as a checkpoint and moves the game on, in one tap. */
  const finish = (cp: 'q1' | 'half' | 'q3' | null, next: number) => {
    const cps = cp ? { ...points, [cp]: now } : points;
    setPoints(cps);
    setPhase(next);
    void save(next, cps);
  };
  const quick = ({ 1: ['End 1st quarter', 'q1', 2], 2: ['Halftime', 'half', 3], 3: ['Start 3rd quarter', null, 4], 4: ['End 3rd quarter', 'q3', 5], 5: ['Final', null, 7], 6: ['Final', null, 8] } as const)[phase as 1];
  const box = (value: string, onChange: (v: string) => void, label: string, big?: boolean) => (
    <input type="number" min="0" max="200" inputMode="numeric" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={`field min-w-0 px-1 text-center ${big ? 'num h-16 text-4xl' : ''}`} />
  );
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <label><span className="label">Where the game is</span><select className="field" value={phase} onChange={(e) => setPhase(Number(e.target.value))}>{PHASES.map((p, i) => <option key={p.label} value={i}>{p.label}</option>)}</select></label>
        <label><span className="label">Clock (optional)</span><input className="field" maxLength={10} placeholder="7:32" value={clock} onChange={(e) => setClock(e.target.value)} /></label>
      </div>
      <div className="grid grid-cols-[3rem_repeat(4,minmax(0,1fr))] items-center gap-1.5 sm:max-w-xl sm:gap-3">
        <span /><b className="text-center text-sm">Score now</b><span className="text-center text-sm text-muted">After 1st</span><span className="text-center text-sm text-muted">At half</span><span className="text-center text-sm text-muted">After 3rd</span>
        {(['away', 'home'] as const).map((side) => [
          <b key={side} className="font-display text-xl">{game[side].abbr}</b>,
          <div key={`${side}n`}>{box(now[side], (v) => setNow({ ...now, [side]: v }), `${game[side].name} score now`, true)}</div>,
          ...(['q1', 'half', 'q3'] as const).map((cp) => <div key={side + cp}>{box(points[cp][side], (v) => setPoints({ ...points, [cp]: { ...points[cp], [side]: v } }), `${game[side].name} ${cp}`)}</div>),
        ])}
      </div>
      <p className="text-sm text-muted">Enter running totals. The final payout uses “Score now” when the game is final.</p>
      {state.error && <Notice tone="bad">{state.error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-go" disabled={state.busy}>Update score</button>
        {quick && <button type="button" className="btn" disabled={state.busy} onClick={() => finish(quick[1], quick[2])}>{quick[0]}</button>}
      </div>
    </form>
  );
}

const localInput = (iso: string | null) => { if (!iso) return ''; const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };

function GameDialog({ game, teams, onClose, onSaved }: { game: Game | null; teams: Team[]; onClose: () => void; onSaved: () => void }) {
  const pick = (abbr: string) => teams.find((t) => t.abbr === abbr)?.id ?? teams[0]?.id;
  const [f, setF] = useState({ name: game?.name ?? '', homeTeamId: game?.home.id ?? pick('NFC'), awayTeamId: game?.away.id ?? pick('AFC'), kickoff: localInput(game?.kickoffAt ?? null) });
  const [error, setError] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api(game ? 'PUT' : 'POST', `/admin/games${game ? `/${game.id}` : ''}`, { name: f.name, homeTeamId: f.homeTeamId, awayTeamId: f.awayTeamId, kickoffAt: f.kickoff ? new Date(f.kickoff).toISOString() : null });
      onSaved();
    } catch (err) { setError((err as ApiError).message); }
  };
  const select = (key: 'homeTeamId' | 'awayTeamId', label: string) => (
    <label className="block"><span className="label">{label}</span><select className="field" value={f[key]} onChange={(e) => setF({ ...f, [key]: Number(e.target.value) })}>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
  );
  return (
    <Modal title={game ? 'Edit game' : 'Add game'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <label className="block"><span className="label">Name</span><input className="field" required maxLength={80} placeholder="Super Bowl" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        {select('awayTeamId', 'Away team (down the side)')}{select('homeTeamId', 'Home team (across the top)')}
        <label className="block"><span className="label">Kickoff, in your time zone</span><input className="field" type="datetime-local" value={f.kickoff} onChange={(e) => setF({ ...f, kickoff: e.target.value })} /></label>
        <p className="text-sm text-muted">Boards stop taking claims at kickoff. Teams not known yet? Use AFC and NFC Champion and change them later.</p>
        {error && <Notice tone="bad">{error}</Notice>}
        <div className="flex justify-end gap-2"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-go">Save game</button></div>
      </form>
    </Modal>
  );
}

interface Found { id: string; league: string; name: string; kickoffAt: string; detail: string }
function EspnDialog({ games, onClose, onSaved }: { games: Game[]; onClose: () => void; onSaved: () => void }) {
  const [league, setLeague] = useState('nfl');
  const [date, setDate] = useState(() => localInput(new Date().toISOString()).slice(0, 10));
  const [target, setTarget] = useState('');
  const [found, setFound] = useState<Found[] | null>(null);
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  const run = async (fn: () => Promise<void>) => { setState({ busy: true }); try { await fn(); setState({}); } catch (e) { setState({ error: (e as ApiError).message }); } };
  return (
    <Modal title="Find a game on ESPN" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void run(async () => setFound(await api<Found[]>('GET', `/admin/espn?league=${league}&date=${date}`))); }}>
        <div className="grid grid-cols-2 gap-3">
          <label><span className="label">League</span><select className="field" value={league} onChange={(e) => { setLeague(e.target.value); setFound(null); }}><option value="nfl">NFL</option><option value="college-football">College</option></select></label>
          <label><span className="label">Game date</span><input className="field" type="date" required value={date} onChange={(e) => { setDate(e.target.value); setFound(null); }} /></label>
        </div>
        <label className="block"><span className="label">When I pick a game</span><select className="field" value={target} onChange={(e) => setTarget(e.target.value)}><option value="">Add it as a new game</option>{games.map((g) => <option key={g.id} value={g.id}>Connect it to: {g.name}</option>)}</select></label>
        <button className="btn w-full" disabled={state.busy}>{state.busy ? 'Working…' : 'Search'}</button>
      </form>
      {state.error && <div className="mt-4"><Notice tone="bad">{state.error}</Notice></div>}
      {found && (
        <ul className="mt-4 max-h-72 divide-y divide-line overflow-auto">
          {!found.length && <li className="py-3 text-muted">No games on that date.</li>}
          {found.map((e) => (
            <li key={e.id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0"><b className="block">{e.name}</b><span className="text-sm text-muted">{when(e.kickoffAt)}</span></span>
              <button className="btn btn-sm" disabled={state.busy} onClick={() => run(async () => { await api('POST', '/admin/espn/import', { league: e.league, eventId: e.id, kickoffAt: e.kickoffAt, gameId: target ? Number(target) : null }); onSaved(); })}>{target ? 'Connect' : 'Add'}</button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
