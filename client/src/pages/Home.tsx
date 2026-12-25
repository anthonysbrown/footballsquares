import { useEffect } from 'react';
import { Link } from 'react-router';
import type { BoardSummary } from '../../../shared/types.ts';
import { Loading, Logo, Progress, Status } from '../components/ui.tsx';
import { gameClock, gameColors, money, untilOpening, usePoll, when, whenZoned } from '../lib.ts';

function BoardCard({ board }: { board: BoardSummary }) {
  const { game, claimed } = board;
  return (
    <article className="card flex flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="num text-6xl leading-[0.8]">{board.priceCents ? money(board.priceCents) : 'Free'}</div>
        <Status status={board.status} />
      </div>
      <div>
        <h3 className="text-2xl break-words">{board.name}</h3>
        <p className="mt-1 flex items-center gap-1.5 text-sm text-muted">
          <Logo team={game.away} className="size-5" />{game.away.abbr} at <Logo team={game.home} className="size-5" />{game.home.abbr}
        </p>
        <p className="text-sm text-muted">{when(game.kickoffAt)}</p>
      </div>
      {board.status === 'soon' && <p className="font-semibold text-flag">Opens {whenZoned(board.opensAt!)}</p>}
      <div className="mt-auto">
        <p className="mb-1.5 text-sm">{claimed >= 100 ? 'All 100 squares taken' : `${100 - claimed} of 100 squares left`}</p>
        <Progress value={claimed} label="Squares claimed" />
      </div>
      <Link to={`/b/${board.slug}`} className={`btn ${board.status === 'open' ? 'btn-go' : ''}`} aria-label={`${board.status === 'open' ? 'Pick squares on' : 'View'} ${board.name}`}>
        {board.status === 'open' ? 'Pick squares' : 'View board'}
      </Link>
    </article>
  );
}

export function Home() {
  const { data, error } = usePoll<{ siteName: string; boards: BoardSummary[] }>('/boards', (d) => untilOpening(d?.boards.map((b) => b.opensAt) ?? [], d?.boards.some((b) => b.status === 'live') ? 10_000 : 20_000));
  useEffect(() => { if (data) document.title = data.siteName; }, [data]);
  if (!data) return <Loading error={error?.message} />;
  const byGame = new Map<number, BoardSummary[]>();
  for (const b of data.boards) byGame.set(b.game.id, [...(byGame.get(b.game.id) ?? []), b]);
  const games = [...byGame.values()]
    .sort((a, b) => Number(b[0].status === 'live') - Number(a[0].status === 'live') || (a[0].game.kickoffAt ?? '9').localeCompare(b[0].game.kickoffAt ?? '9'));
  return (
    <div className="mx-auto max-w-6xl px-3 pb-16 sm:px-6">
      <header className="flex items-end justify-between gap-4 py-6">
        <h1 className="text-5xl sm:text-7xl">{data.siteName}</h1>
        <Link to="/admin" className="text-sm text-muted underline-offset-4 hover:underline">Admin</Link>
      </header>
      {!games.length && <p className="card p-8 text-center text-muted">No boards are open right now. Check back closer to game day.</p>}
      <main className="space-y-10">
        {games.map((boards) => {
          const g = boards[0].game;
          const colors = gameColors(g.home, g.away);
          return (
            <section key={g.id} aria-label={g.name}>
              <div className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-b-4 pb-3" style={{ borderImage: `linear-gradient(90deg, ${colors.away} 50%, ${colors.home} 50%) 1` }}>
                <div className="flex items-center gap-2"><Logo team={g.away} className="size-12" /><Logo team={g.home} className="size-12" /></div>
                <div className="min-w-0 flex-1">
                  <h2 className="text-3xl sm:text-4xl">{g.name}</h2>
                  <p className="text-muted">{g.away.name} at {g.home.name}</p>
                </div>
                <p className={`font-display text-2xl font-extrabold ${g.status === 'scheduled' ? '' : 'text-flag'}`}>
                  {g.status !== 'scheduled' && <span className="text-chalk">{g.away.abbr} {g.awayScore}, {g.home.abbr} {g.homeScore} · </span>}{gameClock(g)}
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{boards.map((b) => <BoardCard key={b.id} board={b} />)}</div>
            </section>
          );
        })}
      </main>
    </div>
  );
}
