import { useEffect, useState, type FormEvent } from 'react';
import { Link, NavLink, Route, Routes, useNavigate } from 'react-router';
import type { AdminBoard, BoardSummary, Overview } from '../../../shared/types.ts';
import { Loading, Notice, Progress, Status } from '../components/ui.tsx';
import { api, ApiError, money, usePoll } from '../lib.ts';
import { BoardAdmin } from './BoardAdmin.tsx';
import { BoardForm } from './BoardForm.tsx';
import { Games } from './Games.tsx';
import { Settings } from './Settings.tsx';

export default function Admin() {
  const [admin, setAdmin] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    document.title = 'Admin';
    api<{ admin: boolean }>('GET', '/admin/session').then((s) => setAdmin(s.admin), (e) => setError(e.message));
  }, []);
  if (admin === null) return <Loading error={error} />;
  return admin ? <Shell onSignedOut={() => setAdmin(false)} /> : <Login onDone={() => setAdmin(true)} />;
}

function Login({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try { await api('POST', '/admin/login', { password }); onDone(); } catch (err) { setError((err as ApiError).message); }
  };
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <form onSubmit={submit} className="card w-full max-w-sm space-y-4 p-6">
        <h1 className="text-4xl">Admin</h1>
        <input type="text" autoComplete="username" defaultValue="admin" hidden readOnly />
        <div><label className="label" htmlFor="pw">Password</label><input id="pw" type="password" autoComplete="current-password" autoFocus className="field" value={password} onChange={(e) => setPassword(e.target.value)} /></div>
        {error && <Notice tone="bad">{error}</Notice>}
        <button className="btn btn-go w-full">Sign in</button>
        <Link to="/" className="block text-center text-sm text-muted hover:underline">All boards</Link>
      </form>
    </main>
  );
}

function Shell({ onSignedOut }: { onSignedOut: () => void }) {
  const { data, error, reload } = usePoll<Overview>('/admin/overview', () => 15_000);
  useEffect(() => { if (error?.status === 401) onSignedOut(); }, [error, onSignedOut]);
  if (!data) return <Loading error={error?.message} />;
  const link = ({ isActive }: { isActive: boolean }) => `flex min-h-11 items-center border-b-2 px-2 font-semibold sm:px-3 ${isActive ? 'border-flag' : 'border-transparent text-muted hover:text-chalk'}`;
  return (
    <div className="mx-auto max-w-6xl px-3 pb-20 sm:px-6">
      <nav className="mb-6 flex items-center gap-1 border-b border-line pt-2">
        <NavLink to="/admin" end className={link}>Boards</NavLink>
        <NavLink to="/admin/games" className={link}>Games</NavLink>
        <NavLink to="/admin/settings" className={link}>Setup</NavLink>
        <span className="flex-1" />
        <Link to="/" className="px-2 text-sm text-muted hover:underline max-[399px]:hidden">View site</Link>
        <button className="px-2 text-sm text-muted hover:underline" onClick={() => void api('POST', '/admin/logout').then(onSignedOut)}>Sign out</button>
      </nav>
      {error && <div className="mb-4"><Notice tone="bad">{error.message}</Notice></div>}
      <Routes>
        <Route index element={<Boards data={data} />} />
        <Route path="boards/new" element={<NewBoard data={data} reload={reload} />} />
        <Route path="boards/:id" element={<BoardAdmin overview={data} reloadOverview={reload} />} />
        <Route path="games" element={<Games data={data} reload={reload} />} />
        <Route path="settings" element={<Settings data={data} reload={reload} />} />
      </Routes>
    </div>
  );
}

export function Stat({ label, value, strong }: { label: string; value: string | number; strong?: boolean }) {
  return <div className="min-w-0"><dt className="text-sm text-muted">{label}</dt><dd className={`num text-4xl leading-none ${strong ? 'text-flag' : ''}`}>{value}</dd></div>;
}

function Boards({ data }: { data: Overview }) {
  const active = data.boards.filter((b) => b.storedStatus !== 'archived');
  const archived = data.boards.filter((b) => b.storedStatus === 'archived');
  const sum = (f: (b: BoardSummary) => number) => active.reduce((n, b) => n + f(b), 0);
  const expected = sum((b) => b.claimed * b.priceCents);
  const received = sum((b) => b.paid * b.priceCents);
  return (
    <main className="space-y-8">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-5xl">Boards</h1>
        <Link to="/admin/boards/new" className="btn btn-go">New board</Link>
      </div>
      <dl className="card grid grid-cols-2 gap-4 p-4 sm:grid-cols-5">
        <Stat label="Squares claimed" value={sum((b) => b.claimed)} />
        <Stat label="Squares available" value={sum((b) => 100 - b.claimed)} />
        <Stat label="Expected" value={money(expected)} />
        <Stat label="Received" value={money(received)} />
        <Stat label="Outstanding" value={money(expected - received)} strong={expected > received} />
      </dl>
      {!data.boards.length && <Notice>{data.games.length ? 'No boards yet. Create your first one.' : <>Start by <Link className="underline" to="/admin/games">adding a game</Link>, then create boards for it.</>}</Notice>}
      <BoardList boards={active} />
      {data.owing.length > 0 && (
        <section>
          <h2 className="mb-3 text-3xl">Still owed</h2>
          <ul className="card divide-y divide-line">
            {data.owing.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-3 px-4 py-2">
                <span className="min-w-0"><b>{o.name}</b> <Link to={`/admin/boards/${o.boardId}`} className="text-muted underline-offset-4 hover:underline">{o.board}</Link></span>
                <span className="num text-2xl">{money(o.cents)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {archived.length > 0 && <section><h2 className="mb-3 text-3xl">Archived</h2><BoardList boards={archived} /></section>}
    </main>
  );
}

const BoardList = ({ boards }: { boards: BoardSummary[] }) => (
  <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
    {boards.map((b) => (
      <li key={b.id}>
        <Link to={`/admin/boards/${b.id}`} className="card block p-4 hover:border-chalk/60">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate font-display text-2xl font-extrabold">{b.name}</span>
            {!b.visible && <span className="rounded border border-foul/60 px-2 py-0.5 text-xs font-bold text-foul">Hidden</span>}
            <Status status={b.status} />
          </div>
          <p className="mb-3 truncate text-sm text-muted">{b.game.name} · {money(b.priceCents)} per square</p>
          <Progress value={b.claimed} label="Squares claimed" />
          <p className="mt-2 flex justify-between text-sm"><span>{b.claimed}/100 claimed</span><span>{money(b.paid * b.priceCents)} of {money(b.claimed * b.priceCents)} received</span></p>
        </Link>
      </li>
    ))}
  </ul>
);

function NewBoard({ data, reload }: { data: Overview; reload: () => Promise<void> }) {
  const navigate = useNavigate();
  return (
    <main className="max-w-3xl">
      <h1 className="mb-5 text-5xl">New board</h1>
      {data.games.length ? (
        <BoardForm games={data.games} submitLabel="Create board" onSave={async (body) => {
          const { board } = await api<AdminBoard>('POST', '/admin/boards', body);
          await reload();
          navigate(`/admin/boards/${board.id}`);
        }} />
      ) : <Notice>A board needs a game first. <Link className="underline" to="/admin/games">Add a game</Link></Notice>}
    </main>
  );
}
