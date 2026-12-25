import type { Axes, Cell, Game, Kind, NumberMode, Numbers, Payout, PayoutType, Period, Score } from './types.ts';

/** Squares are numbered 1 to 100, left to right and top to bottom. */
export const squareNumber = (row: number, col: number) => row * 10 + col + 1;

/**
 * Opens Venmo with the note and, if known, the amount filled in. The payer can change both, and
 * Venmo never reports back, so the admin marks people paid.
 */
export function venmoLink(username: string, cents: number | null, note: string) {
  const q = Object.entries({ txn: 'pay', ...(cents === null ? {} : { amount: (cents / 100).toFixed(2) }), note }).map(([k, v]) => `${k}=${encodeURIComponent(v)}`);
  return `https://venmo.com/${encodeURIComponent(username)}?${q.join('&')}`;
}

/** Opens a text message with the words filled in. The odd "?&" is what makes both iPhone and Android read the body. */
export const smsLink = (phone: string, body: string) => `sms:${phone}?&body=${encodeURIComponent(body)}`;

/** Turns a typed phone number into +15551234567 form. Ten digits are taken as a US number. Null if it isn't one. */
export function cleanPhone(typed: string): string | null {
  const digits = typed.replace(/\D/g, '');
  if (typed.trim().startsWith('+')) return /^\d{8,15}$/.test(digits) ? `+${digits}` : null;
  if (digits.length === 10) return `+1${digits}`;
  return digits.length === 11 && digits.startsWith('1') ? `+${digits}` : null;
}

export const showPhone = (phone: string) => phone.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3');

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
