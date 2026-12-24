import { describe, expect, it } from 'vitest';
import { activePeriod, payoutCents, venmoLink, winningCell } from '../../shared/logic.ts';

const axes = { home: [3, 1, 4, 0, 5, 9, 2, 6, 8, 7], away: [2, 7, 1, 8, 0, 4, 5, 9, 3, 6] };

describe('winning squares', () => {
  it('uses the last digit of each score', () => {
    expect(winningCell(axes, { home: 24, away: 17 })).toEqual({ col: 2, row: 1 });
    expect(winningCell(axes, { home: 0, away: 10 })).toEqual({ col: 3, row: 4 });
  });
  it('swaps the digits for reverse', () => {
    expect(winningCell(axes, { home: 24, away: 17 }, 'reverse')).toEqual({ col: 9, row: 5 });
  });
  it('works out percentage and fixed payouts', () => {
    expect(payoutCents('percent', 2500, 100_000)).toBe(25_000);
    expect(payoutCents('fixed', 5000, 1)).toBe(5000);
  });
  it('builds a Venmo link that survives awkward names', () => {
    const url = new URL(venmoLink('Anna-Smith', 3050, '$10 & up: Al, squares 1, 2'));
    expect(url.origin + url.pathname).toBe('https://venmo.com/Anna-Smith');
    expect(Object.fromEntries(url.searchParams)).toEqual({ txn: 'pay', amount: '30.50', note: '$10 & up: Al, squares 1, 2' });
    expect(new URL(venmoLink('A', null, 'Board')).searchParams.has('amount')).toBe(false);
    expect(url.href).not.toContain('+'); // Venmo shows a plus sign literally
  });
  it('treats overtime as heading for the final payout', () => {
    expect(activePeriod({ status: 'live', period: 5 })).toBe('final');
    expect(activePeriod({ status: 'halftime', period: 2 })).toBe('half');
    expect(activePeriod({ status: 'live', period: 1 })).toBe('q1');
  });
});
