import type { Axes, Cell, Game, Kind, NumberMode, Numbers, Payout, PayoutType, Period, Score } from './types.ts';

/** Squares are numbered 1 to 100, left to right and top to bottom. */
export const squareNumber = (row: number, col: number) => row * 10 + col + 1;

/** The numbers in force for a period, whether the board draws once or per quarter. */
export function axesFor(numbers: Numbers | null, mode: NumberMode, period: Period): Axes | null {
  return numbers?.[mode === 'single' ? 'all' : period] ?? null;
}

/** Reverse pays the square with the two winning digits swapped between teams. */
export function winningCell(axes: Axes, score: Score, kind: Kind = 'standard'): Cell {
  const h = score.home % 10;
  const a = score.away % 10;
  return kind === 'standard'
    ? { col: axes.home.indexOf(h), row: axes.away.indexOf(a) }
    : { col: axes.home.indexOf(a), row: axes.away.indexOf(h) };
}

/** Which payout the live score is currently heading toward. Overtime counts as final. */
export function activePeriod(game: Pick<Game, 'status' | 'period'>): Period {
  if (game.status === 'final' || game.period >= 4) return 'final';
  if (game.status === 'halftime' || game.period === 2) return 'half';
  return game.period === 3 ? 'q3' : 'q1';
}

export function payoutCents(type: PayoutType, value: number, potCents: number): number {
  return type === 'fixed' ? value : Math.floor((potCents * value) / 10000);
}

export function payoutTotal(payouts: Payout[], reverseEnabled: boolean): number {
  return payouts.filter((p) => reverseEnabled || p.kind === 'standard').reduce((n, p) => n + p.value, 0);
}
