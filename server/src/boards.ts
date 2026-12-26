import crypto from 'node:crypto';
import { activePeriod, axesFor, payoutCents, winningCell } from '../../shared/logic.ts';
import {
  PERIODS, type AdminParticipant, type BoardDetail, type BoardSummary, type Cell, type DisplayStatus,
  type Game, type Numbers, type Payout, type Winner,
} from '../../shared/types.ts';
import type { Db } from './db.ts';
import { HttpError } from './http.ts';
import { loadGames } from './games.ts';

const notOpenYet = (opensAt: Date | null) => !!opensAt && opensAt.getTime() > Date.now();

function displayStatus(stored: string, claimed: number, game: Game, opensAt: Date | null): DisplayStatus {
  if (stored === 'archived') return 'archived';
  if (game.status === 'final') return 'final';
  if (game.status !== 'scheduled') return 'live';
  if (stored === 'locked') return 'locked';
  if (claimed >= 100) return 'full';
  return notOpenYet(opensAt) ? 'soon' : 'open';
}

function closedReason(stored: string, claimed: number, game: Game, opensAt: Date | null): string | null {
  if (stored === 'archived') return 'This board is finished.';
  if (game.status !== 'scheduled') return 'The game has started, so this board is closed.';
  if (stored === 'locked') return 'This board is locked.';
  if (game.kickoffAt && Date.parse(game.kickoffAt) <= Date.now()) return 'Kickoff has passed, so this board is closed.';
  if (claimed >= 100) return 'Every square is taken.';
  if (notOpenYet(opensAt)) return 'This board is not open for claims yet.';
  return null;
}

export async function listBoards(db: Db, admin: boolean): Promise<BoardSummary[]> {
  const { rows } = await db.query(
    `SELECT b.*, count(s.*)::int AS claimed, (count(s.*) FILTER (WHERE s.paid))::int AS paid
     FROM boards b LEFT JOIN squares s ON s.board_id = b.id
     WHERE $1 OR (b.visible AND b.status <> 'archived')
     GROUP BY b.id ORDER BY b.price_cents, b.id`, [admin]);
  const games = await loadGames(db, [...new Set(rows.map((r) => r.game_id))]);
  return rows.map((r) => summary(r, games.get(r.game_id)!, admin));
}

const summary = (r: any, game: Game, admin: boolean): BoardSummary => ({
  id: r.id, slug: r.slug, name: r.name, priceCents: r.price_cents, storedStatus: r.status, visible: r.visible,
  status: displayStatus(r.status, r.claimed, game, r.opens_at), claimed: r.claimed, paid: admin ? r.paid : 0, game,
  opensAt: r.opens_at?.toISOString() ?? null,
});

export async function loadNumbers(db: Db, boardId: number): Promise<Numbers | null> {
  const { rows } = await db.query(
    'SELECT period, axis, digit FROM number_assignments WHERE board_id=$1 ORDER BY period, axis, position', [boardId]);
  if (!rows.length) return null;
  const out: Numbers = {};
  for (const r of rows) (out[r.period as 'all'] ??= { home: [], away: [] })[r.axis as 'home'].push(r.digit);
  return out;
}

const loadPayouts = async (db: Db, id: number): Promise<Payout[]> =>
  (await db.query('SELECT period, kind, value FROM payouts WHERE board_id=$1', [id])).rows;

/** Pass a slug for the public view (hidden boards read as missing) or an id for the admin view. */
export async function loadBoard(db: Db, key: { slug: string } | { id: number }, admin = false): Promise<BoardDetail> {
  const { rows: [b] } = await db.query(
    `SELECT b.*, (SELECT value FROM admin_settings WHERE key='payment_note') AS payment_note,
            (SELECT value FROM admin_settings WHERE key='cash_phone') AS cash_phone,
            (SELECT u.value FROM admin_settings u JOIN admin_settings e ON e.key='venmo_enabled' AND e.value='true'
             WHERE u.key='venmo_username') AS venmo
     FROM boards b WHERE ${'slug' in key ? 'slug' : 'id'} = $1`, ['slug' in key ? key.slug : key.id]);
  if (!b || (!b.visible && !admin)) throw new HttpError(404, 'That board was not found.');
  const squares = (await db.query(
    'SELECT row, col, participant_id AS "participantId", paid FROM squares WHERE board_id=$1 ORDER BY row, col', [b.id])).rows;
  const participants = (await db.query(
    'SELECT id, name, initials FROM participants WHERE board_id=$1 ORDER BY lower(name)', [b.id])).rows;
  const winners: Winner[] = (await db.query(
    `SELECT w.period, w.kind, w.row, w.col, w.home_score AS "homeScore", w.away_score AS "awayScore",
            w.participant_id AS "participantId", p.name, w.amount_cents AS "amountCents"
     FROM winners w LEFT JOIN participants p ON p.id = w.participant_id WHERE w.board_id=$1`, [b.id])).rows;
  winners.sort((x, y) => PERIODS.indexOf(x.period) - PERIODS.indexOf(y.period) || (x.kind === 'standard' ? -1 : 1));
  const numbers = await loadNumbers(db, b.id);
  const payouts = await loadPayouts(db, b.id);
  const game = (await loadGames(db, [b.game_id])).get(b.game_id)!;
  b.claimed = squares.length;
  b.paid = squares.filter((s) => s.paid).length;

  let leading: BoardDetail['leading'] = null;
  if (game.status === 'live' || game.status === 'halftime') {
    const period = activePeriod(game);
    const axes = axesFor(numbers, b.number_mode, period);
    if (axes && !game.checkpoints[period]) {
      const cell = winningCell(axes, { home: game.homeScore, away: game.awayScore });
      const owner = squares.find((s) => s.row === cell.row && s.col === cell.col)?.participantId;
      leading = { ...cell, period, name: participants.find((p) => p.id === owner)?.name ?? null };
    }
  }
  // Payment buttons go away once the board is sold out and fully paid, or the game has started.
  const started = game.status !== 'scheduled' || (!!game.kickoffAt && Date.parse(game.kickoffAt) <= Date.now());
  const payable = b.price_cents > 0 && !started && b.paid < 100;
  const reason = closedReason(b.status, b.claimed, game, b.opens_at) ?? (b.visible ? null : 'This board is not published yet, so nobody can claim squares.');
  return {
    ...summary(b, game, admin),
    numberMode: b.number_mode, payoutType: b.payout_type, reverseEnabled: b.reverse_enabled, notes: b.notes,
    claimable: !reason, closedReason: reason,
    squares, participants, numbers, payouts, winners, leading, paymentNote: b.payment_note ?? '', venmo: payable ? b.venmo || null : null, cashPhone: payable ? b.cash_phone || null : null,
  };
}

export async function loadPeople(db: Db, boardId: number): Promise<AdminParticipant[]> {
  return (await db.query(
    `SELECT p.id, p.name, p.initials, count(s.*)::int AS squares, (count(s.*) FILTER (WHERE s.paid))::int AS "paidSquares"
     FROM participants p LEFT JOIN squares s ON s.participant_id = p.id
     WHERE p.board_id=$1 GROUP BY p.id ORDER BY lower(p.name)`, [boardId])).rows;
}

/** Every write to a board takes this row lock first, so writes to one board run one at a time. */
export async function lockBoard(c: Db, id: number) {
  const { rows: [b] } = await c.query('SELECT * FROM boards WHERE id=$1 FOR UPDATE', [id]);
  if (!b) throw new HttpError(404, 'That board was not found.');
  return b;
}

/** Winners are derived data: rebuild them from the current scores, numbers and squares. */
export async function recomputeWinners(c: Db, boardId: number) {
  const b = await lockBoard(c, boardId);
  await c.query('DELETE FROM winners WHERE board_id=$1', [boardId]);
  const numbers = await loadNumbers(c, boardId);
  if (!numbers) return;
  const scores = (await c.query('SELECT period, home, away FROM game_scores WHERE game_id=$1', [b.game_id])).rows;
  if (!scores.length) return;
  const payouts = await loadPayouts(c, boardId);
  const { rows: [{ n }] } = await c.query('SELECT count(*)::int AS n FROM squares WHERE board_id=$1', [boardId]);
  for (const s of scores) {
    const axes = axesFor(numbers, b.number_mode, s.period);
    if (!axes) continue;
    for (const kind of b.reverse_enabled ? (['standard', 'reverse'] as const) : (['standard'] as const)) {
      const value = payouts.find((p) => p.period === s.period && p.kind === kind)?.value ?? 0;
      if (kind === 'reverse' && !value) continue;
      const { row, col } = winningCell(axes, s, kind);
      await c.query(
        `INSERT INTO winners (board_id, period, kind, row, col, home_score, away_score, participant_id, amount_cents)
         VALUES ($1,$2,$3,$4,$5,$6,$7,(SELECT participant_id FROM squares WHERE board_id=$1 AND row=$4 AND col=$5),$8)`,
        [boardId, s.period, kind, row, col, s.home, s.away, payoutCents(b.payout_type, value, n * b.price_cents)]);
    }
  }
}

export function shuffledDigits(): number[] {
  const d = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  for (let i = 9; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

/** Draws numbers and locks the board, so nobody can pick a square knowing its numbers. */
export async function randomize(c: Db, boardId: number) {
  const b = await lockBoard(c, boardId);
  if (b.status === 'archived') throw new HttpError(409, 'Restore this board before drawing numbers.');
  await c.query('DELETE FROM number_assignments WHERE board_id=$1', [boardId]);
  for (const period of b.number_mode === 'single' ? ['all'] : PERIODS) {
    for (const axis of ['home', 'away']) {
      await c.query(
        `INSERT INTO number_assignments (board_id, period, axis, position, digit)
         SELECT $1, $2, $3, ord - 1, d FROM unnest($4::int[]) WITH ORDINALITY AS t(d, ord)`,
        [boardId, period, axis, shuffledDigits()]);
    }
  }
  await c.query("UPDATE boards SET status='locked' WHERE id=$1", [boardId]);
  await recomputeWinners(c, boardId);
}

export function makeInitials(name: string, taken: Set<string>): string {
  const words = name.toUpperCase().split(/\s+/).map((w) => [...w.replace(/[^\p{L}\p{N}]/gu, '')]).filter((w) => w.length);
  const first = words[0] ?? ['?'];
  const last = words.length > 1 ? words[words.length - 1] : null;
  const options = last
    ? [first[0] + last[0], first[0] + last.slice(0, 2).join(''), first.slice(0, 2).join('') + last[0]]
    : [first.slice(0, 2).join(''), first.slice(0, 3).join('')];
  const free = options.find((o) => !taken.has(o));
  if (free) return free;
  for (let i = 2; ; i++) if (!taken.has(options[0].slice(0, 2) + i)) return options[0].slice(0, 2) + i;
}

/** Gives squares to a named person, all or nothing. The same name on a board is the same person. */
export async function assignSquares(c: Db, boardId: number, name: string, cells: Cell[]) {
  let { rows: [p] } = await c.query('SELECT id FROM participants WHERE board_id=$1 AND lower(name)=lower($2)', [boardId, name]);
  if (!p) {
    const used = await c.query('SELECT initials FROM participants WHERE board_id=$1', [boardId]);
    ({ rows: [p] } = await c.query('INSERT INTO participants (board_id, name, initials) VALUES ($1,$2,$3) RETURNING id',
      [boardId, name, makeInitials(name, new Set(used.rows.map((r) => r.initials)))]));
  }
  const rows = cells.map((x) => x.row);
  const cols = cells.map((x) => x.col);
  const inserted = await c.query(
    `INSERT INTO squares (board_id, row, col, participant_id)
     SELECT $1, r, c, $2 FROM unnest($3::int[], $4::int[]) AS t(r, c)
     ON CONFLICT DO NOTHING RETURNING row, col`, [boardId, p.id, rows, cols]);
  if (inserted.rowCount !== cells.length) {
    const got = new Set(inserted.rows.map((r) => `${r.row}-${r.col}`));
    const taken = cells.filter((x) => !got.has(`${x.row}-${x.col}`));
    throw new HttpError(409, taken.length === 1
      ? 'Somebody just took one of your squares. Pick another and confirm again.'
      : `Somebody just took ${taken.length} of your squares. Pick others and confirm again.`, { taken });
  }
  await recomputeWinners(c, boardId);
}

export async function claimSquares(c: Db, slug: string, name: string, cells: Cell[]) {
  const { rows: [b] } = await c.query('SELECT * FROM boards WHERE slug=$1 AND visible FOR UPDATE', [slug]);
  if (!b) throw new HttpError(404, 'That board was not found.');
  const game = (await loadGames(c, [b.game_id])).get(b.game_id)!;
  const reason = closedReason(b.status, 0, game, b.opens_at);
  if (reason) throw new HttpError(409, reason, { closed: true });
  await assignSquares(c, b.id, name, cells);
}

export function makeSlug(name: string) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'board';
  return `${base}-${crypto.randomBytes(4).toString('hex')}`;
}
