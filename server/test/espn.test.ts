import { describe, expect, it } from 'vitest';
import { parseEvent } from '../src/espn.ts';

const event = (type: object, period: number, home: [number, number[]], away: [number, number[]]) => ({
  id: '401', name: 'Away at Home', date: '2027-02-14T23:30Z',
  competitions: [{
    status: { period, displayClock: '4:10', type },
    competitors: [
      { homeAway: 'home', score: String(home[0]), linescores: home[1].map((value) => ({ value })), team: { id: 1, displayName: 'Home', abbreviation: 'HOM', color: 'e31837', logo: 'https://x/y.png' } },
      { homeAway: 'away', score: String(away[0]), linescores: away[1].map((value) => ({ value })), team: { id: 2, displayName: 'Away', abbreviation: 'AWY' } },
    ],
  }],
});
const live = { state: 'in', name: 'STATUS_IN_PROGRESS', completed: false };

describe('ESPN feed', () => {
  it('turns quarter points into running totals, only for finished quarters', () => {
    const s = parseEvent(event(live, 3, [17, [7, 7, 3]], [13, [3, 10, 0]]), 'nfl').score!;
    expect(s).toMatchObject({ status: 'live', period: 3, clock: '4:10', homeScore: 17, awayScore: 13 });
    expect(s.checkpoints).toEqual({ q1: { home: 7, away: 3 }, half: { home: 14, away: 13 } });
  });
  it('records halftime and the end of a quarter as soon as they happen', () => {
    expect(parseEvent(event({ ...live, name: 'STATUS_HALFTIME' }, 2, [14, [7, 7]], [3, [3, 0]]), 'nfl').score)
      .toMatchObject({ status: 'halftime', checkpoints: { half: { home: 14, away: 3 } } });
    expect(parseEvent(event({ ...live, name: 'STATUS_END_PERIOD' }, 1, [7, [7]], [3, [3]]), 'nfl').score!.checkpoints)
      .toEqual({ q1: { home: 7, away: 3 } });
  });
  it('waits when the quarter lines do not add up to the score yet', () => {
    expect(parseEvent(event(live, 2, [14, [7, 0]], [3, [3, 0]]), 'nfl').score!.checkpoints).toEqual({});
  });
  it('includes overtime in the final score', () => {
    const s = parseEvent(event({ state: 'post', name: 'STATUS_FINAL', completed: true }, 5, [25, [3, 0, 10, 6, 6]], [22, [0, 10, 0, 9, 3]]), 'nfl').score!;
    expect(s).toMatchObject({ status: 'final', homeScore: 25, awayScore: 22, checkpoints: { q3: { home: 13, away: 10 } } });
  });
  it('ignores postponed games', () => {
    expect(parseEvent(event({ state: 'post', name: 'STATUS_POSTPONED', completed: false }, 0, [0, []], [0, []]), 'nfl').score).toBeNull();
  });
});
