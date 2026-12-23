import type { Game, Team } from '../../../shared/types.ts';
import { gameClock, gameColors, when } from '../lib.ts';
import { Logo } from './ui.tsx';

function Side({ team, score, color, flip }: { team: Team; score: number | null; color: string; flip?: boolean }) {
  return (
    <div className={`flex min-w-0 flex-1 items-center gap-2 px-2 py-2 sm:gap-4 sm:px-5 sm:py-3 ${flip ? 'flex-row-reverse text-right' : ''}`} style={{ boxShadow: `inset ${flip ? '-' : ''}5px 0 0 ${color}` }}>
      <Logo team={team} className="size-9 sm:size-16" />
      <div className="min-w-0 flex-1 font-display text-lg leading-none font-extrabold sm:text-3xl">
        <span className="lg:hidden">{team.abbr}</span><span className="hidden lg:inline">{team.name}</span>
      </div>
      {score !== null && <div key={score} className="num text-5xl leading-none sm:text-7xl">{score}</div>}
    </div>
  );
}

/** Away on the left, home on the right, as broadcasts show it. */
export function Scoreboard({ game }: { game: Game }) {
  const colors = gameColors(game.home, game.away);
  const started = game.status !== 'scheduled';
  return (
    <section aria-label="Scoreboard" className="card flex items-stretch overflow-hidden">
      <Side team={game.away} score={started ? game.awayScore : null} color={colors.away} />
      <div className="flex w-24 shrink-0 flex-col items-center justify-center bg-pit/60 px-1 text-center sm:w-48">
        <div className={`font-display leading-tight font-extrabold ${started ? 'text-xl text-flag sm:text-3xl' : 'text-base sm:text-2xl'}`}>{gameClock(game)}</div>
        <div className="hidden text-sm text-muted sm:block">{started ? game.name : 'Kickoff'}</div>
      </div>
      <Side team={game.home} score={started ? game.homeScore : null} color={colors.home} flip />
    </section>
  );
}

export const kickoffLine = (g: Game) => `${g.away.name} at ${g.home.name}, ${when(g.kickoffAt)}`;
