import { assignSquares, makeSlug, randomize } from './boards.ts';
import { tx, type Db } from './db.ts';
import { saveScore } from './games.ts';
import { shuffledDigits } from './boards.ts';

const PEOPLE = ['Marcus Bell', 'Dana Ortiz', 'Priya Raman', 'Tom Keller', 'Jess Whitfield', 'Andre Cole', 'Nina Park', 'Sam Duarte',
  'Olivia Grant', 'Reggie Moss', 'Kat Lindqvist', 'Ben Farrow', 'Tasha Reed', 'Luis Mendez', 'Hank'];

async function board(c: Db, gameId: number, name: string, price: number, fill: number, opts: { mode?: string; reverse?: boolean } = {}) {
  const { rows: [b] } = await c.query(
    `INSERT INTO boards (slug, game_id, name, price_cents, visible, number_mode, reverse_enabled) VALUES ($1,$2,$3,$4,true,$5,$6) RETURNING id`,
    [makeSlug(name), gameId, name, price, opts.mode ?? 'single', !!opts.reverse]);
  for (const [period, pct] of [['q1', 20], ['half', 20], ['q3', 20], ['final', opts.reverse ? 30 : 40]] as const) {
    await c.query("INSERT INTO payouts VALUES ($1,$2,'standard',$3)", [b.id, period, pct * 100]);
  }
  if (opts.reverse) await c.query("INSERT INTO payouts VALUES ($1,'final','reverse',1000)", [b.id]);
  const order = shuffledDigits().flatMap((row) => shuffledDigits().map((col) => ({ row, col }))).sort(() => Math.random() - 0.5).slice(0, fill);
  for (let i = 0; order.length; i++) await assignSquares(c, b.id, PEOPLE[i % PEOPLE.length], order.splice(0, 1 + ((i * 7) % 5)));
  await c.query('UPDATE squares s SET paid = true FROM participants p WHERE p.id = s.participant_id AND s.board_id=$1 AND p.id % 3 <> 0', [b.id]);
  return b.id as number;
}

/** Sample data for trying the app out. Does nothing if any board already exists. */
export async function seed() {
  await tx(async (c) => {
    if ((await c.query('SELECT 1 FROM boards LIMIT 1')).rowCount) return console.log('Boards already exist, so no sample data was added.');
    const team = async (abbr: string) => (await c.query('SELECT id FROM teams WHERE abbr=$1 ORDER BY id LIMIT 1', [abbr])).rows[0].id;
    const game = async (name: string, home: string, away: string, kickoff: Date) =>
      (await c.query('INSERT INTO games (name, home_team_id, away_team_id, kickoff_at) VALUES ($1,$2,$3,$4) RETURNING id',
        [name, await team(home), await team(away), kickoff])).rows[0].id as number;

    const upcoming = await game('Sample: The Big Game', 'NFC', 'AFC', new Date(Date.now() + 21 * 86400_000));
    await board(c, upcoming, '$5 board', 500, 34);
    await board(c, upcoming, '$10 board', 1000, 61, { reverse: true });
    await board(c, upcoming, '$20 board', 2000, 12, { mode: 'quarter' });
    await board(c, upcoming, '$50 board', 5000, 0);

    const live = await game('Sample: Live game', 'KC', 'DET', new Date(Date.now() - 2 * 3600_000));
    for (const id of [await board(c, live, 'Watch party $10', 1000, 100, { reverse: true }), await board(c, live, 'Watch party $25', 2500, 88, { mode: 'quarter' })]) {
      await randomize(c, id);
    }
    await saveScore(c, live, {
      status: 'live', period: 3, clock: '6:42', homeScore: 24, awayScore: 17,
      checkpoints: { q1: { home: 7, away: 3 }, half: { home: 14, away: 10 } },
    });
    console.log('Sample games and boards added.');
  });
}
