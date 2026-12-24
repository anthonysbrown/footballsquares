import type { Period, Score } from '../../shared/types.ts';
import { pool, tx, type Db } from './db.ts';
import { saveScore, type ScoreUpdate } from './games.ts';

// ESPN's scoreboard feed is free and needs no key, but it is undocumented and
// can change without notice. Everything here is therefore optional: a failure is
// recorded on the game, and manual scoring always works.
const BASE = 'https://site.api.espn.com/apis/site/v2/sports/football';
export const LEAGUES = ['nfl', 'college-football'] as const;
export type League = (typeof LEAGUES)[number];

/** decided is false while ESPN still lists the side as TBD, as it does for the Super Bowl until the playoffs end. */
export interface EspnTeam { decided: boolean; id: string; name: string; abbr: string; logoUrl: string | null; color: string; altColor: string }
export interface EspnEvent {
  id: string; league: League; name: string; kickoffAt: string; home: EspnTeam; away: EspnTeam; detail: string;
  /** null while a game is postponed, cancelled or otherwise not scoreable. */
  score: ScoreUpdate | null;
}

const hex = (c: unknown, fallback: string) => (typeof c === 'string' && /^[0-9a-f]{6}$/i.test(c) ? `#${c.toLowerCase()}` : fallback);

export function parseEvent(e: any, league: League): EspnEvent {
  const comp = e.competitions[0];
  const side = (which: string) => {
    const c = comp.competitors.find((x: any) => x.homeAway === which);
    if (!c) throw new Error(`ESPN event ${e.id} has no ${which} team`);
    return c;
  };
  const home = side('home');
  const away = side('away');
  const team = (c: any): EspnTeam => ({
    decided: c.team.abbreviation !== 'TBD' && !(Number(c.team.id) < 0),
    id: String(c.team.id), name: c.team.displayName ?? c.team.name ?? 'TBD', abbr: c.team.abbreviation ?? 'TBD',
    logoUrl: typeof c.team.logo === 'string' && c.team.logo.startsWith('https://') ? c.team.logo : null,
    color: hex(c.team.color, '#334155'), altColor: hex(c.team.alternateColor, '#e2e8f0'),
  });
  const st = comp.status ?? e.status;
  return {
    id: String(e.id), league, name: comp.notes?.[0]?.headline || e.name, kickoffAt: new Date(e.date).toISOString(), home: team(home), away: team(away),
    detail: st.type.shortDetail ?? st.type.description ?? '', score: parseScore(st, home, away),
  };
}

function parseScore(st: any, home: any, away: any): ScoreUpdate | null {
  const { state, name, completed } = st.type;
  if (state === 'pre') return { status: 'scheduled', period: 0, clock: null, homeScore: 0, awayScore: 0, checkpoints: {} };
  if (state === 'post' && !completed) return null;
  const homeScore = Number(home.score);
  const awayScore = Number(away.score);
  const period = Number(st.period);
  if (![homeScore, awayScore, period].every(Number.isInteger)) return null;

  const lines = (c: any): number[] => (c.linescores ?? []).map((l: any) => Number(l.value));
  const h = lines(home);
  const a = lines(away);
  const sum = (xs: number[]) => xs.reduce((x, y) => x + y, 0);
  // Mid-update the quarter lines can trail the total. Only trust them when they agree.
  const agrees = sum(h) === homeScore && sum(a) === awayScore;
  const done = state === 'post' ? Infinity : name === 'STATUS_HALFTIME' ? 2 : name === 'STATUS_END_PERIOD' ? period : period - 1;
  const checkpoints: Partial<Record<Period, Score | null>> = {};
  (['q1', 'half', 'q3'] as const).forEach((p, i) => {
    const n = i + 1;
    if (agrees && done >= n && h.length >= n && a.length >= n) checkpoints[p] = { home: sum(h.slice(0, n)), away: sum(a.slice(0, n)) };
  });
  return {
    status: state === 'post' ? 'final' : name === 'STATUS_HALFTIME' ? 'halftime' : 'live',
    period, clock: state === 'post' || name === 'STATUS_HALFTIME' ? null : st.displayClock ?? null, homeScore, awayScore, checkpoints,
  };
}

/** ESPN files games under their US Eastern date. */
const easternDate = (iso: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(iso)).replaceAll('-', '');

export async function fetchEvents(league: League, yyyymmdd: string): Promise<EspnEvent[]> {
  const q = new URLSearchParams({ dates: yyyymmdd, limit: '300', ...(league === 'nfl' ? {} : { groups: '80' }) });
  const res = await fetch(`${BASE}/${league}/scoreboard?${q}`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`ESPN answered ${res.status}`);
  const body: any = await res.json();
  if (!Array.isArray(body.events)) throw new Error('ESPN sent an unexpected response');
  return body.events.flatMap((e: any) => {
    try { return [parseEvent(e, league)]; } catch { return []; }
  });
}

export async function findEvent(league: League, eventId: string, kickoffAt: string) {
  const event = (await fetchEvents(league, easternDate(kickoffAt))).find((e) => e.id === eventId);
  if (!event) throw new Error('ESPN no longer lists this game on that date');
  return event;
}

/** Finds or adds the team for one side. Undecided sides share a pair of placeholder teams. */
export async function upsertTeam(c: Db, t: EspnTeam, league: League, side: 'home' | 'away'): Promise<number> {
  const team = t.decided
    ? [t.name, t.abbr.slice(0, 5), t.color, t.altColor, t.logoUrl, league === 'nfl' ? `nfl:${t.abbr}` : `${league}:${t.id}`]
    : side === 'home' ? ['Home team TBD', 'HOME', '#1d4f9e', '#ffffff', null, 'tbd:home'] : ['Away team TBD', 'AWAY', '#c8102e', '#ffffff', null, 'tbd:away'];
  const { rows } = await c.query(
    `INSERT INTO teams (name, abbr, color, alt_color, logo_url, espn_key) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (espn_key) DO UPDATE SET espn_key=EXCLUDED.espn_key RETURNING id`, team);
  return rows[0].id;
}

/** Swaps placeholder teams for the real ones once ESPN knows who is playing. */
async function fillInTeams(c: Db, gameId: number, event: EspnEvent) {
  for (const side of ['home', 'away'] as const) {
    if (!event[side].decided) continue;
    await c.query(
      `UPDATE games SET ${side}_team_id=$2 WHERE id=$1 AND ${side}_team_id IN (SELECT id FROM teams WHERE espn_key LIKE 'tbd:%')`,
      [gameId, await upsertTeam(c, event[side], event.league, side)]);
  }
}

export async function syncGame(gameId: number): Promise<void> {
  const { rows: [g] } = await pool.query('SELECT * FROM games WHERE id=$1', [gameId]);
  if (!g?.espn_event_id || !g.kickoff_at) return;
  try {
    const event = await findEvent(g.espn_league, g.espn_event_id, g.kickoff_at.toISOString());
    await tx(async (c) => {
      const { rows: [now] } = await c.query('SELECT score_source FROM games WHERE id=$1 FOR UPDATE', [gameId]);
      if (now?.score_source !== 'espn') return; // The admin took over while we were fetching.
      await fillInTeams(c, gameId, event);
      if (event.score) {
        // Keep a checkpoint we already have if this response could not confirm it.
        const kept = (await c.query("SELECT period, home, away FROM game_scores WHERE game_id=$1 AND period <> 'final'", [gameId])).rows;
        const checkpoints = { ...Object.fromEntries(kept.map((k) => [k.period, { home: k.home, away: k.away }])), ...event.score.checkpoints };
        await saveScore(c, gameId, { ...event.score, checkpoints });
      }
      await c.query('UPDATE games SET last_synced_at=now(), sync_error=NULL WHERE id=$1', [gameId]);
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await pool.query('UPDATE games SET sync_error=$2 WHERE id=$1', [gameId, message.slice(0, 200)]);
  }
}

export function startSync(intervalMs = 20_000) {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const { rows } = await pool.query(
        `SELECT g.id FROM games g WHERE g.score_source='espn' AND g.status <> 'final' AND (
           now() BETWEEN g.kickoff_at - interval '10 minutes' AND g.kickoff_at + interval '8 hours'
           OR (now() < g.kickoff_at AND g.last_synced_at < now() - interval '1 hour'
               AND EXISTS (SELECT 1 FROM teams t WHERE t.id IN (g.home_team_id, g.away_team_id) AND t.espn_key LIKE 'tbd:%')))`);
      for (const g of rows) await syncGame(g.id);
    } catch (err) {
      console.error('Score sync failed:', err);
    } finally {
      busy = false;
    }
  }, intervalMs);
  timer.unref();
}
