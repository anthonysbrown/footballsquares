import { Router } from 'express';
import { z } from 'zod';
import { cleanPhone, payoutTotal, squareNumber } from '../../../shared/logic.ts';
import { PERIODS } from '../../../shared/types.ts';
import { requireAdmin } from '../auth.ts';
import { assignSquares, listBoards, loadBoard, loadPeople, lockBoard, makeSlug, randomize, recomputeWinners } from '../boards.ts';
import { pool, tx, type Db } from '../db.ts';
import { fetchEvents, findEvent, LEAGUES, syncGame, upsertTeam } from '../espn.ts';
import { checkScoreOrder, loadGames, saveScore, teamFromRow } from '../games.ts';
import { HttpError } from '../http.ts';
import { cells, personName } from './public.ts';

export const adminRoutes = Router();
adminRoutes.use(requireAdmin);

const id = (v: unknown) => z.coerce.number().int().positive().parse(v);
const text = (max: number) => z.string().trim().min(1, 'Required.').max(max);
const adminBoard = async (boardId: number) => ({
  board: await loadBoard(pool, { id: boardId }, true), people: await loadPeople(pool, boardId),
});

// ---------- Overview and settings ----------

adminRoutes.get('/overview', async (_req, res) => {
  const [boards, games, teams, settings, owing] = await Promise.all([
    listBoards(pool, true), loadGames(pool), pool.query('SELECT * FROM teams ORDER BY name'),
    pool.query("SELECT key, value FROM admin_settings WHERE key IN ('site_name','payment_note','venmo_enabled','venmo_username','cash_phone')"),
    pool.query(
      `SELECT b.id AS "boardId", b.name AS board, p.id, p.name, (count(*) * b.price_cents)::int AS cents
       FROM squares s JOIN boards b ON b.id=s.board_id JOIN participants p ON p.id=s.participant_id
       WHERE NOT s.paid AND b.status <> 'archived' AND b.price_cents > 0
       GROUP BY b.id, p.id ORDER BY lower(p.name), b.price_cents`),
  ]);
  const s = Object.fromEntries(settings.rows.map((r) => [r.key, r.value]));
  res.json({
    boards, owing: owing.rows, games: [...games.values()], teams: teams.rows.map(teamFromRow),
    settings: { siteName: s.site_name ?? 'Football Squares', paymentNote: s.payment_note ?? '', venmoEnabled: s.venmo_enabled === 'true', venmoUsername: s.venmo_username ?? '', cashPhone: s.cash_phone ?? '' },
  });
});

adminRoutes.put('/settings', async (req, res) => {
  const b = z.object({
    siteName: text(60), paymentNote: z.string().trim().max(300), venmoEnabled: z.boolean(),
    venmoUsername: z.string().trim().transform((s) => s.replace(/^@/, ''))
      .pipe(z.string().regex(/^[\w-]{0,30}$/, 'Enter just your Venmo username, like @Anna-Smith.')),
    cashPhone: z.string().trim().max(30).transform((s, ctx) => {
      const phone = s ? cleanPhone(s) : '';
      if (phone === null) ctx.addIssue({ code: 'custom', message: 'Enter a phone number with area code, like 555-123-4567.' });
      return phone ?? '';
    }),
  }).refine((s) => !s.venmoEnabled || s.venmoUsername, 'Enter your Venmo username to turn on the button.').parse(req.body);
  await pool.query(
    `INSERT INTO admin_settings (key, value) VALUES ('site_name',$1),('payment_note',$2),('venmo_enabled',$3),('venmo_username',$4),('cash_phone',$5)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [b.siteName, b.paymentNote, String(b.venmoEnabled), b.venmoUsername, b.cashPhone]);
  res.json(b);
});

// ---------- Boards ----------

const boardInput = z.object({
  gameId: z.int().positive(), name: text(80), priceCents: z.int().min(0).max(10_000_000),
  numberMode: z.enum(['single', 'quarter']), payoutType: z.enum(['fixed', 'percent']),
  reverseEnabled: z.boolean(), notes: z.string().trim().max(1000),
  payouts: z.array(z.object({ period: z.enum(PERIODS), kind: z.enum(['standard', 'reverse']), value: z.int().min(0).max(100_000_000) })).max(8),
}).superRefine((b, ctx) => {
  if (b.payoutType === 'percent' && payoutTotal(b.payouts, b.reverseEnabled) > 10000) {
    ctx.addIssue({ code: 'custom', message: 'Payout percentages add up to more than 100%.' });
  }
});
type BoardInput = z.infer<typeof boardInput>;

async function savePayouts(c: Db, boardId: number, payouts: BoardInput['payouts']) {
  await c.query('DELETE FROM payouts WHERE board_id=$1', [boardId]);
  for (const p of payouts) {
    await c.query(`INSERT INTO payouts VALUES ($1,$2,$3,$4)
                   ON CONFLICT (board_id, period, kind) DO UPDATE SET value=EXCLUDED.value`, [boardId, p.period, p.kind, p.value]);
  }
}
async function requireGame(c: Db, gameId: number) {
  if (!(await c.query('SELECT 1 FROM games WHERE id=$1', [gameId])).rowCount) throw new HttpError(400, 'Pick a game for this board.');
}

adminRoutes.post('/boards', async (req, res) => {
  const b = boardInput.parse(req.body);
  const newId = await tx(async (c) => {
    await requireGame(c, b.gameId);
    const { rows: [r] } = await c.query(
      `INSERT INTO boards (slug, game_id, name, price_cents, number_mode, payout_type, reverse_enabled, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [makeSlug(b.name), b.gameId, b.name, b.priceCents, b.numberMode, b.payoutType, b.reverseEnabled, b.notes]);
    await savePayouts(c, r.id, b.payouts);
    return r.id;
  });
  res.status(201).json(await adminBoard(newId));
});

adminRoutes.get('/boards/:id', async (req, res) => { res.json(await adminBoard(id(req.params.id))); });

adminRoutes.put('/boards/:id', async (req, res) => {
  const boardId = id(req.params.id);
  const b = boardInput.parse(req.body);
  await tx(async (c) => {
    const old = await lockBoard(c, boardId);
    await requireGame(c, b.gameId);
    const drawn = (await c.query('SELECT 1 FROM number_assignments WHERE board_id=$1 LIMIT 1', [boardId])).rowCount;
    if (drawn && old.number_mode !== b.numberMode) throw new HttpError(409, 'Clear the drawn numbers before changing how they are drawn.');
    await c.query(
      `UPDATE boards SET game_id=$2, name=$3, price_cents=$4, number_mode=$5, payout_type=$6, reverse_enabled=$7, notes=$8 WHERE id=$1`,
      [boardId, b.gameId, b.name, b.priceCents, b.numberMode, b.payoutType, b.reverseEnabled, b.notes]);
    await savePayouts(c, boardId, b.payouts);
    await recomputeWinners(c, boardId);
  });
  res.json(await adminBoard(boardId));
});

adminRoutes.patch('/boards/:id/state', async (req, res) => {
  const boardId = id(req.params.id);
  const b = z.object({ status: z.enum(['open', 'locked', 'archived']).optional(), visible: z.boolean().optional() }).parse(req.body);
  await tx(async (c) => {
    await lockBoard(c, boardId);
    if (b.status === 'open' && (await c.query('SELECT 1 FROM number_assignments WHERE board_id=$1 LIMIT 1', [boardId])).rowCount) {
      throw new HttpError(409, 'Numbers are already drawn. Clear them before unlocking, so nobody picks a square knowing its numbers.');
    }
    await c.query('UPDATE boards SET status=COALESCE($2,status), visible=COALESCE($3,visible) WHERE id=$1', [boardId, b.status ?? null, b.visible ?? null]);
  });
  res.json(await adminBoard(boardId));
});

/** Sets when claims open and publishes the board, so people can see the countdown. Null opens it now. */
adminRoutes.put('/boards/:id/opening', async (req, res) => {
  const boardId = id(req.params.id);
  const { opensAt } = z.object({ opensAt: z.iso.datetime().nullable() }).parse(req.body);
  await tx(async (c) => {
    const b = await lockBoard(c, boardId);
    if (b.status !== 'open') throw new HttpError(409, 'Unlock this board before setting when it opens.');
    if (opensAt) {
      const at = Date.parse(opensAt);
      if (at <= Date.now()) throw new HttpError(400, 'That time has already passed. Pick a later one, or open the board now.');
      const { rows: [g] } = await c.query('SELECT kickoff_at FROM games WHERE id=$1', [b.game_id]);
      if (g.kickoff_at && at >= g.kickoff_at.getTime()) throw new HttpError(400, 'That is after kickoff, when boards close. Pick an earlier time.');
    }
    await c.query('UPDATE boards SET opens_at=$2, visible=true WHERE id=$1', [boardId, opensAt]);
  });
  res.json(await adminBoard(boardId));
});

adminRoutes.post('/boards/:id/duplicate', async (req, res) => {
  const from = id(req.params.id);
  const newId = await tx(async (c) => {
    const old = await lockBoard(c, from);
    const name = `${old.name} (copy)`.slice(0, 80);
    const { rows: [r] } = await c.query(
      `INSERT INTO boards (slug, game_id, name, price_cents, number_mode, payout_type, reverse_enabled, notes, opens_at)
       SELECT $2, game_id, $3, price_cents, number_mode, payout_type, reverse_enabled, notes, opens_at FROM boards WHERE id=$1 RETURNING id`,
      [from, makeSlug(name), name]);
    await c.query('INSERT INTO payouts SELECT $2, period, kind, value FROM payouts WHERE board_id=$1', [from, r.id]);
    return r.id;
  });
  res.status(201).json(await adminBoard(newId));
});

adminRoutes.post('/boards/:id/link', async (req, res) => {
  const boardId = id(req.params.id);
  await tx(async (c) => {
    const b = await lockBoard(c, boardId);
    await c.query('UPDATE boards SET slug=$2 WHERE id=$1', [boardId, makeSlug(b.name)]);
  });
  res.json(await adminBoard(boardId));
});

adminRoutes.post('/boards/:id/numbers', async (req, res) => {
  const boardId = id(req.params.id);
  await tx((c) => randomize(c, boardId));
  res.json(await adminBoard(boardId));
});

adminRoutes.delete('/boards/:id/numbers', async (req, res) => {
  const boardId = id(req.params.id);
  await tx(async (c) => {
    await lockBoard(c, boardId);
    await c.query('DELETE FROM number_assignments WHERE board_id=$1', [boardId]);
    await recomputeWinners(c, boardId);
  });
  res.json(await adminBoard(boardId));
});

adminRoutes.delete('/boards/:id', async (req, res) => {
  const { rowCount } = await pool.query('DELETE FROM boards WHERE id=$1', [id(req.params.id)]);
  if (!rowCount) throw new HttpError(404, 'That board was not found.');
  res.json({ ok: true });
});

// ---------- Squares and participants ----------

const dropEmpty = (c: Db, boardId: number) =>
  c.query('DELETE FROM participants p WHERE board_id=$1 AND NOT EXISTS (SELECT 1 FROM squares s WHERE s.participant_id=p.id)', [boardId]);

/** Assigns squares to a name, or frees them when name is null. Taken squares are reassigned. */
adminRoutes.put('/boards/:id/squares', async (req, res) => {
  const boardId = id(req.params.id);
  const b = z.object({ name: personName.nullable(), squares: cells }).parse(req.body);
  await tx(async (c) => {
    await lockBoard(c, boardId);
    await c.query(
      `DELETE FROM squares s USING unnest($2::int[], $3::int[]) AS t(r, c) WHERE s.board_id=$1 AND s.row=t.r AND s.col=t.c`,
      [boardId, b.squares.map((x) => x.row), b.squares.map((x) => x.col)]);
    if (b.name) await assignSquares(c, boardId, b.name, b.squares);
    await dropEmpty(c, boardId);
    await recomputeWinners(c, boardId);
  });
  res.json(await adminBoard(boardId));
});

adminRoutes.patch('/boards/:id/people/:pid', async (req, res) => {
  const boardId = id(req.params.id);
  const pid = id(req.params.pid);
  const b = z.object({ name: personName.optional(), initials: z.string().trim().min(1).max(3).optional(), paid: z.boolean().optional() }).parse(req.body);
  await tx(async (c) => {
    await lockBoard(c, boardId);
    if (b.name && (await c.query('SELECT 1 FROM participants WHERE board_id=$1 AND lower(name)=lower($2) AND id<>$3', [boardId, b.name, pid])).rowCount) {
      throw new HttpError(409, 'Somebody on this board already has that name.');
    }
    const { rowCount } = await c.query('UPDATE participants SET name=COALESCE($3,name), initials=COALESCE($4,initials) WHERE board_id=$1 AND id=$2',
      [boardId, pid, b.name ?? null, b.initials?.toUpperCase() ?? null]);
    if (!rowCount) throw new HttpError(404, 'That person is no longer on this board.');
    if (b.paid !== undefined) await c.query('UPDATE squares SET paid=$2 WHERE participant_id=$1', [pid, b.paid]);
  });
  res.json(await adminBoard(boardId));
});

adminRoutes.delete('/boards/:id/people/:pid', async (req, res) => {
  const boardId = id(req.params.id);
  await tx(async (c) => {
    await lockBoard(c, boardId);
    await c.query('DELETE FROM participants WHERE board_id=$1 AND id=$2', [boardId, id(req.params.pid)]);
    await recomputeWinners(c, boardId);
  });
  res.json(await adminBoard(boardId));
});

/** Quotes a CSV field, and defuses text a spreadsheet would run as a formula. */
export const csvField = (v: string | number) => {
  const s = typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

adminRoutes.get('/boards/:id/export.csv', async (req, res) => {
  const { board, people } = await adminBoard(id(req.params.id));
  const money = (cents: number) => (cents / 100).toFixed(2);
  const lines: (string | number)[][] = [['Name', 'Initials', 'Squares', 'Owed', 'Paid', 'Outstanding', 'Status', 'Square numbers', 'Winnings']];
  for (const p of people) {
    lines.push([
      p.name, p.initials, p.squares, money(p.squares * board.priceCents), money(p.paidSquares * board.priceCents),
      money((p.squares - p.paidSquares) * board.priceCents), p.paidSquares === p.squares ? 'Paid' : p.paidSquares ? 'Partly paid' : 'Unpaid',
      board.squares.filter((s) => s.participantId === p.id).map((s) => squareNumber(s.row, s.col)).join(' '),
      money(board.winners.filter((w) => w.participantId === p.id).reduce((n, w) => n + w.amountCents, 0)),
    ]);
  }
  res.type('text/csv').attachment(`${board.slug}.csv`).send('\ufeff' + lines.map((l) => l.map(csvField).join(',')).join('\r\n') + '\r\n');
});

// ---------- Teams ----------

const color = z.string().regex(/^#[0-9a-f]{6}$/i, 'Use a color like #1d4f9e.');
const teamInput = z.object({
  name: text(60), abbr: text(5).transform((s) => s.toUpperCase()), color, altColor: color,
  logoUrl: z.union([z.literal(''), z.null(), z.url({ protocol: /^https$/, message: 'Use an https:// image address.' }).max(500)]).transform((v) => v || null),
});
adminRoutes.post('/teams', async (req, res) => {
  const t = teamInput.parse(req.body);
  const { rows } = await pool.query('INSERT INTO teams (name, abbr, color, alt_color, logo_url) VALUES ($1,$2,$3,$4,$5) RETURNING *', [t.name, t.abbr, t.color, t.altColor, t.logoUrl]);
  res.status(201).json(teamFromRow(rows[0]));
});
adminRoutes.put('/teams/:id', async (req, res) => {
  const t = teamInput.parse(req.body);
  const { rows } = await pool.query('UPDATE teams SET name=$2, abbr=$3, color=$4, alt_color=$5, logo_url=$6 WHERE id=$1 RETURNING *', [id(req.params.id), t.name, t.abbr, t.color, t.altColor, t.logoUrl]);
  if (!rows[0]) throw new HttpError(404, 'Team not found.');
  res.json(teamFromRow(rows[0]));
});
adminRoutes.delete('/teams/:id', async (req, res) => {
  const teamId = id(req.params.id);
  if ((await pool.query('SELECT 1 FROM games WHERE home_team_id=$1 OR away_team_id=$1', [teamId])).rowCount) throw new HttpError(409, 'A game uses this team. Change or delete that game first.');
  await pool.query('DELETE FROM teams WHERE id=$1', [teamId]);
  res.json({ ok: true });
});

// ---------- Games and scores ----------

const gameInput = z.object({
  name: text(80), homeTeamId: z.int().positive(), awayTeamId: z.int().positive(), kickoffAt: z.iso.datetime({ offset: true }).nullable(),
}).refine((g) => g.homeTeamId !== g.awayTeamId, 'Pick two different teams.');
const oneGame = async (gameId: number) => {
  const g = (await loadGames(pool, [gameId])).get(gameId);
  if (!g) throw new HttpError(404, 'Game not found.');
  return g;
};

adminRoutes.post('/games', async (req, res) => {
  const g = gameInput.parse(req.body);
  const { rows } = await pool.query('INSERT INTO games (name, home_team_id, away_team_id, kickoff_at) VALUES ($1,$2,$3,$4) RETURNING id', [g.name, g.homeTeamId, g.awayTeamId, g.kickoffAt]);
  res.status(201).json(await oneGame(rows[0].id));
});
adminRoutes.put('/games/:id', async (req, res) => {
  const gameId = id(req.params.id);
  const g = gameInput.parse(req.body);
  await pool.query('UPDATE games SET name=$2, home_team_id=$3, away_team_id=$4, kickoff_at=$5 WHERE id=$1', [gameId, g.name, g.homeTeamId, g.awayTeamId, g.kickoffAt]);
  res.json(await oneGame(gameId));
});
adminRoutes.delete('/games/:id', async (req, res) => {
  const gameId = id(req.params.id);
  if ((await pool.query('SELECT 1 FROM boards WHERE game_id=$1', [gameId])).rowCount) throw new HttpError(409, 'Boards still use this game. Move or delete them first.');
  await pool.query('DELETE FROM games WHERE id=$1', [gameId]);
  res.json({ ok: true });
});

const points = z.int().min(0).max(200);
const checkpoint = z.object({ home: points, away: points }).nullable();
const scoreInput = z.object({
  status: z.enum(['scheduled', 'live', 'halftime', 'final']), period: z.int().min(0).max(20), clock: z.string().trim().max(10).nullable(),
  homeScore: points, awayScore: points, checkpoints: z.object({ q1: checkpoint, half: checkpoint, q3: checkpoint }),
});
/** Saving a score by hand switches off automatic scores, so the feed cannot overwrite it. */
adminRoutes.put('/games/:id/score', async (req, res) => {
  const gameId = id(req.params.id);
  const s = scoreInput.parse(req.body);
  checkScoreOrder(s);
  await tx(async (c) => {
    await c.query("UPDATE games SET score_source='manual', sync_error=NULL WHERE id=$1", [gameId]);
    await saveScore(c, gameId, s);
  });
  res.json(await oneGame(gameId));
});

adminRoutes.put('/games/:id/source', async (req, res) => {
  const gameId = id(req.params.id);
  const { source } = z.object({ source: z.enum(['manual', 'espn']) }).parse(req.body);
  const g = await oneGame(gameId);
  if (source === 'espn' && !g.espnEventId) throw new HttpError(409, 'Connect this game to an ESPN game first.');
  await pool.query('UPDATE games SET score_source=$2, sync_error=NULL WHERE id=$1', [gameId, source]);
  if (source === 'espn') await syncGame(gameId);
  res.json(await oneGame(gameId));
});

async function events<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (err) {
    console.error('ESPN lookup failed:', err);
    throw new HttpError(502, 'ESPN could not be reached. You can still add the game and scores by hand.');
  }
}
adminRoutes.get('/espn', async (req, res) => {
  const q = z.object({ league: z.enum(LEAGUES), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(req.query);
  res.json(await events(() => fetchEvents(q.league, q.date.replaceAll('-', ''))));
});

/** Creates a game from an ESPN listing, or connects an existing game to it. */
adminRoutes.post('/espn/import', async (req, res) => {
  const b = z.object({ league: z.enum(LEAGUES), eventId: z.string().max(20), kickoffAt: z.iso.datetime(), gameId: z.int().positive().nullable() }).parse(req.body);
  const e = await events(() => findEvent(b.league, b.eventId, b.kickoffAt));
  const gameId = await tx(async (c) => {
    const home = await upsertTeam(c, e.home, e.league, 'home');
    const away = await upsertTeam(c, e.away, e.league, 'away');
    if (b.gameId) {
      const { rows: [g] } = await c.query('SELECT * FROM games WHERE id=$1 FOR UPDATE', [b.gameId]);
      if (!g) throw new HttpError(404, 'Game not found.');
      const drawn = (await c.query('SELECT 1 FROM number_assignments n JOIN boards b ON b.id=n.board_id WHERE b.game_id=$1 LIMIT 1', [b.gameId])).rowCount;
      if (drawn && (g.home_team_id !== home || g.away_team_id !== away)) {
        throw new HttpError(409, 'Numbers are drawn on a board for this game, and ESPN lists different teams or the reverse home and away. Connecting would change who owns which numbers.');
      }
      await c.query("UPDATE games SET home_team_id=$2, away_team_id=$3, kickoff_at=$4, espn_league=$5, espn_event_id=$6, score_source='espn' WHERE id=$1",
        [b.gameId, home, away, e.kickoffAt, b.league, e.id]);
      return b.gameId;
    }
    const { rows: [r] } = await c.query(
      `INSERT INTO games (name, home_team_id, away_team_id, kickoff_at, espn_league, espn_event_id, score_source)
       VALUES ($1,$2,$3,$4,$5,$6,'espn') RETURNING id`, [e.name.slice(0, 80), home, away, e.kickoffAt, b.league, e.id]);
    return r.id;
  });
  await syncGame(gameId);
  res.status(201).json(await oneGame(gameId));
});
