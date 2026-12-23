import { PERIODS, type Game, type GameStatus, type Period, type Score, type Team } from '../../shared/types.ts';
import type { Db } from './db.ts';
import { HttpError } from './http.ts';
import { recomputeWinners } from './boards.ts';

export const teamFromRow = (r: any): Team => ({
  id: r.id, name: r.name, abbr: r.abbr, logoUrl: r.logo_url, color: r.color, altColor: r.alt_color,
});

export async function loadGames(db: Db, ids?: number[]): Promise<Map<number, Game>> {
  const { rows } = await db.query(
    `SELECT g.*, to_json(h) AS home, to_json(a) AS away,
            COALESCE((SELECT json_object_agg(s.period, json_build_object('home', s.home, 'away', s.away))
                      FROM game_scores s WHERE s.game_id = g.id), '{}') AS checkpoints
     FROM games g JOIN teams h ON h.id = g.home_team_id JOIN teams a ON a.id = g.away_team_id
     WHERE $1::int[] IS NULL OR g.id = ANY($1)
     ORDER BY g.kickoff_at NULLS LAST, g.id`, [ids ?? null]);
  return new Map(rows.map((r) => [r.id, {
    id: r.id, name: r.name, kickoffAt: r.kickoff_at?.toISOString() ?? null,
    home: teamFromRow(r.home), away: teamFromRow(r.away),
    status: r.status, period: r.period, clock: r.clock, homeScore: r.home_score, awayScore: r.away_score,
    scoreSource: r.score_source, espnEventId: r.espn_event_id, espnLeague: r.espn_league,
    lastSyncedAt: r.last_synced_at?.toISOString() ?? null, syncError: r.sync_error, checkpoints: r.checkpoints,
  }]));
}

export interface ScoreUpdate {
  status: GameStatus; period: number; clock: string | null; homeScore: number; awayScore: number;
  checkpoints: Partial<Record<Period, Score | null>>;
}

/** Writes a score once and rebuilds winners on every board that uses the game. */
export async function saveScore(c: Db, gameId: number, input: ScoreUpdate) {
  const u = input.status === 'scheduled'
    ? { ...input, period: 0, clock: null, homeScore: 0, awayScore: 0, checkpoints: {} }
    : input;
  // The final checkpoint always follows the real final score, overtime included.
  const points: Partial<Record<Period, Score | null>> = {
    ...u.checkpoints, final: u.status === 'final' ? { home: u.homeScore, away: u.awayScore } : null,
  };
  const { rowCount } = await c.query(
    'UPDATE games SET status=$2, period=$3, clock=$4, home_score=$5, away_score=$6 WHERE id=$1',
    [gameId, u.status, u.period, u.clock, u.homeScore, u.awayScore]);
  if (!rowCount) throw new HttpError(404, 'Game not found.');
  await c.query('DELETE FROM game_scores WHERE game_id=$1', [gameId]);
  for (const p of PERIODS) {
    const s = points[p];
    if (s) await c.query('INSERT INTO game_scores VALUES ($1,$2,$3,$4)', [gameId, p, s.home, s.away]);
  }
  const boards = await c.query('SELECT id FROM boards WHERE game_id=$1 ORDER BY id', [gameId]);
  for (const b of boards.rows) await recomputeWinners(c, b.id);
}

/** Catches the usual slip: typing points scored in a quarter instead of the running total. */
export function checkScoreOrder(u: ScoreUpdate) {
  if (u.status === 'scheduled') return;
  let last: Score = { home: 0, away: 0 };
  let label = 'the start';
  const names = { q1: '1st quarter', half: 'halftime', q3: '3rd quarter' } as const;
  const steps: [string, Score | null | undefined][] = [
    ...(['q1', 'half', 'q3'] as const).map((p): [string, Score | null | undefined] => [names[p], u.checkpoints[p]]),
    ['current', { home: u.homeScore, away: u.awayScore }],
  ];
  for (const [name, s] of steps) {
    if (!s) continue;
    if (s.home < last.home || s.away < last.away) {
      throw new HttpError(400, `The ${name} score is lower than ${label}. Enter running totals, not points per quarter.`);
    }
    last = s;
    label = `the ${name} score`;
  }
}
