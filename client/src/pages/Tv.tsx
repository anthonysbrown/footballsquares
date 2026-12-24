import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { activePeriod } from '../../../shared/logic.ts';
import { PERIOD_LABEL, type BoardDetail, type Team } from '../../../shared/types.ts';
import { Grid, PaymentKey } from '../components/Grid.tsx';
import { payoutRows } from '../components/Payouts.tsx';
import { Loading, Logo } from '../components/ui.tsx';
import { useWinnerParty } from '../components/useWinnerParty.tsx';
import { gameClock, gameColors, money, usePoll } from '../lib.ts';

const Row = ({ team, score, color, started }: { team: Team; score: number; color: string; started: boolean }) => (
  <div className="flex items-center gap-[1.2vw] px-[1.2vw] py-[1.2vh]" style={{ boxShadow: `inset 0.6vw 0 0 ${color}` }}>
    <Logo team={team} className="size-[9.5vh]" />
    <div className="min-w-0 flex-1 font-display text-[5vh] leading-none font-extrabold">{team.name}</div>
    {started && <div className="num text-[13vh] leading-[0.85]">{score}</div>}
  </div>
);

export function Tv() {
  const { slug = '' } = useParams();
  const { data: board, error } = usePoll<BoardDetail>(`/boards/${slug}`, () => 5000);
  const news = useWinnerParty(board);
  const [full, setFull] = useState(false);

  useEffect(() => {
    let lock: { release(): Promise<void> } | undefined;
    const keepAwake = async () => {
      try { if (!document.hidden) lock = await navigator.wakeLock?.request('screen'); } catch { /* unsupported */ }
    };
    const onFull = () => setFull(!!document.fullscreenElement);
    void keepAwake();
    document.addEventListener('visibilitychange', keepAwake);
    document.addEventListener('fullscreenchange', onFull);
    return () => {
      document.removeEventListener('visibilitychange', keepAwake);
      document.removeEventListener('fullscreenchange', onFull);
      void lock?.release();
    };
  }, []);

  if (!board) return <Loading error={error?.message} />;
  const { game } = board;
  const colors = gameColors(game.home, game.away);
  const started = game.status !== 'scheduled';
  const period = activePeriod(game);
  return (
    <div className="tv">
      <Grid board={board} period={period} />
      <div className="flex min-h-0 min-w-0 flex-col gap-[1.4vh]">
        <div className="flex items-baseline justify-between gap-4">
          <h1 className="truncate text-[4.6vh]">{board.name}</h1>
          {!full && (
            <div className="flex shrink-0 gap-2">
              <Link to={`/b/${board.slug}`} className="btn btn-sm">Exit</Link>
              <button className="btn btn-sm" onClick={() => document.documentElement.requestFullscreen?.().catch(() => {})}>Full screen</button>
            </div>
          )}
        </div>
        <section className="card overflow-hidden" aria-label="Scoreboard">
          <Row team={game.away} score={game.awayScore} color={colors.away} started={started} />
          <Row team={game.home} score={game.homeScore} color={colors.home} started={started} />
          <div className="flex items-baseline justify-between bg-pit/60 px-[1.4vw] py-[1vh] font-display text-[4.4vh] leading-none font-extrabold">
            <span className="text-flag">{gameClock(game)}</span>
            {!error && <PaymentKey board={board} className="font-sans text-[2.1vh] font-medium" />}
            {error && <span className="text-[2.4vh] text-foul">Reconnecting</span>}
          </div>
        </section>
        {(news || board.leading) && (
          <section className={`rounded-lg px-[1.4vw] py-[1.4vh] ${news ? 'bg-flag text-pit' : 'border-2 border-flag'}`} aria-live="polite">
            {news ? <p className="font-display text-[5vh] leading-none font-extrabold">{news}</p> : (
              <>
                <p className="text-[2.2vh] text-muted">Winning right now ({PERIOD_LABEL[board.leading!.period].toLowerCase()})</p>
                <p className="truncate font-display text-[6.4vh] leading-[1.15] font-extrabold text-flag">{board.leading!.name ?? 'Unclaimed square'}</p>
              </>
            )}
          </section>
        )}
        <ul className="card flex min-h-0 flex-1 flex-col justify-evenly divide-y divide-line px-[1.4vw]">
          {payoutRows(board).rows.map((r) => (
            <li key={r.label} className="flex flex-1 items-center justify-between gap-[1vw]">
              <div className="min-w-0">
                <p className="text-[2.1vh] leading-tight text-muted">{r.label}{r.winner && ` · ${game.away.abbr} ${r.winner.awayScore}, ${game.home.abbr} ${r.winner.homeScore}`}</p>
                {r.winner && <p className="truncate text-[3vh] leading-tight font-bold text-flag">{r.winner.name ?? 'Unclaimed square'}</p>}
              </div>
              <span className="num text-[5vh] leading-none">{money(r.cents)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
