import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AdminBoard, BoardDetail, Game } from '../../shared/types.ts';

// These tests wipe their database, so they only ever run against TEST_DATABASE_URL.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://squares:squares@localhost:5432/squares_test';
process.env.ADMIN_PASSWORD = 'test-password';
const { pool, migrate } = await import('../src/db.ts');
const { createApp } = await import('../src/app.ts');

let server: Server;
let base = '';
let cookie = '';

async function call(method: string, url: string, body?: unknown, admin = true) {
  const res = await fetch(base + url, {
    method, headers: { 'Content-Type': 'application/json', ...(admin ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: any = text;
  try { data = JSON.parse(text); } catch { /* CSV */ }
  return { status: res.status, data, headers: res.headers };
}

const allCells = Array.from({ length: 100 }, (_, i) => ({ row: Math.floor(i / 10), col: i % 10 }));
const payouts = [['q1', 2000], ['half', 2000], ['q3', 2000], ['final', 4000]].map(([period, value]) => ({ period, kind: 'standard', value }));
const boardBody = (gameId: number, over = {}) => ({
  gameId, name: 'Ten dollar', priceCents: 1000, numberMode: 'single', payoutType: 'percent', reverseEnabled: false, notes: '', payouts, ...over,
});
const score = (over = {}) => ({ status: 'live', period: 1, clock: '10:00', homeScore: 0, awayScore: 0, checkpoints: { q1: null, half: null, q3: null }, ...over });

let game: Game;
async function makeBoard(over = {}): Promise<BoardDetail> {
  const { data } = await call('POST', '/api/admin/boards', boardBody(game.id, over));
  return (await call('PATCH', `/api/admin/boards/${data.board.id}/state`, { visible: true })).data.board;
}
const claim = (slug: string, name: string, squares: object[]) => call('POST', `/api/boards/${slug}/claims`, { name, squares }, false);

beforeAll(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  await migrate();
  await migrate(); // running twice is harmless
  server = createApp().listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const res = await call('POST', '/api/admin/login', { password: 'test-password' }, false);
  cookie = res.headers.get('set-cookie')!.split(';')[0];
});
afterAll(async () => { server.close(); await pool.end(); });
beforeEach(async () => {
  await pool.query('TRUNCATE boards, games CASCADE');
  const teams = (await call('GET', '/api/admin/overview')).data.teams;
  game = (await call('POST', '/api/admin/games', {
    name: 'Big Game', homeTeamId: teams[0].id, awayTeamId: teams[1].id, kickoffAt: new Date(Date.now() + 86400_000).toISOString(),
  })).data;
});

describe('claiming', () => {
  it('gives a contested square to exactly one of many simultaneous claims', async () => {
    const b = await makeBoard();
    const results = await Promise.all(Array.from({ length: 25 }, (_, i) => claim(b.slug, `Person ${i}`, [{ row: 4, col: 4 }, { row: i % 10, col: 5 + (i % 5) }])));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(24);
    const after = (await call('GET', `/api/boards/${b.slug}`, undefined, false)).data as BoardDetail;
    expect(after.claimed).toBe(2);
    expect(after.participants).toHaveLength(1); // losers leave nothing behind
  });
  it('fills a whole board correctly under simultaneous claims', async () => {
    const b = await makeBoard();
    const results = await Promise.all(allCells.map((c, i) => claim(b.slug, `P${i % 12}`, [c])));
    expect(results.every((r) => r.status === 201)).toBe(true);
    const after = (await call('GET', `/api/boards/${b.slug}`)).data;
    expect(after).toMatchObject({ claimed: 100, status: 'full', claimable: false });
    expect(after.participants).toHaveLength(12);
    expect(new Set(after.participants.map((p: any) => p.initials)).size).toBe(12);
  });
  it('says which squares were taken', async () => {
    const b = await makeBoard();
    await claim(b.slug, 'Ann', [{ row: 0, col: 0 }]);
    const r = await claim(b.slug, 'Bob', [{ row: 0, col: 0 }, { row: 0, col: 1 }]);
    expect(r.status).toBe(409);
    expect(r.data.taken).toEqual([{ row: 0, col: 0 }]);
  });
  it('the database itself refuses a double claim', async () => {
    const b = await makeBoard();
    await claim(b.slug, 'Ann', [{ row: 0, col: 0 }]);
    await expect(pool.query('INSERT INTO squares (board_id,row,col,participant_id) SELECT board_id,row,col,participant_id FROM squares')).rejects.toThrow(/duplicate key/);
  });
  it('rejects bad input', async () => {
    const b = await makeBoard();
    for (const [name, squares] of [['  ', [{ row: 0, col: 0 }]], ['Ann', []], ['Ann', [{ row: 10, col: 0 }]], ['Ann', [{ row: 0, col: 0 }, { row: 0, col: 0 }]], ['x'.repeat(41), [{ row: 0, col: 0 }]]] as const) {
      expect((await claim(b.slug, name, [...squares])).status).toBe(400);
    }
  });
  it('closes when hidden, locked, past kickoff or under way', async () => {
    const b = await makeBoard();
    const sq = [{ row: 0, col: 0 }];
    await call('PATCH', `/api/admin/boards/${b.id}/state`, { status: 'locked' });
    expect((await claim(b.slug, 'Ann', sq)).status).toBe(409);
    await call('PATCH', `/api/admin/boards/${b.id}/state`, { status: 'open', visible: false });
    expect((await claim(b.slug, 'Ann', sq)).status).toBe(404);
    expect((await call('GET', `/api/boards/${b.slug}`, undefined, false)).status).toBe(404);
    await call('PATCH', `/api/admin/boards/${b.id}/state`, { visible: true });
    await pool.query("UPDATE games SET kickoff_at = now() - interval '1 minute'");
    expect((await claim(b.slug, 'Ann', sq)).status).toBe(409);
    await pool.query("UPDATE games SET kickoff_at = NULL, status = 'live'");
    expect((await claim(b.slug, 'Ann', sq)).status).toBe(409);
  });
});

describe('unpublished boards', () => {
  it('tell the admin why nobody can claim, and open once published', async () => {
    const { data } = await call('POST', '/api/admin/boards', boardBody(game.id));
    const url = `/api/boards/${data.board.slug}`;
    expect((await call('GET', url, undefined, false)).status).toBe(404);
    expect((await call('GET', url)).data).toMatchObject({ claimable: false, closedReason: expect.stringMatching(/not published/) });
    await call('PATCH', `/api/admin/boards/${data.board.id}/state`, { visible: true });
    expect((await call('GET', url)).data).toMatchObject({ claimable: true, closedReason: null });
    expect((await claim(data.board.slug, 'Ann', [{ row: 0, col: 0 }])).status).toBe(201);
  });
});

describe('opening times', () => {
  const sq = [{ row: 0, col: 0 }];
  it('publishes with a countdown, refuses early claims, and opens by itself', async () => {
    const { data } = await call('POST', '/api/admin/boards', boardBody(game.id));
    const { id, slug } = data.board;
    const opensAt = new Date(Date.now() + 1500).toISOString();
    expect((await call('PUT', `/api/admin/boards/${id}/opening`, { opensAt })).status).toBe(200);
    expect((await call('GET', `/api/boards/${slug}`, undefined, false)).data).toMatchObject({ status: 'soon', claimable: false, opensAt });
    expect((await claim(slug, 'Early', sq)).status).toBe(409);
    await new Promise((r) => setTimeout(r, 1600));
    expect((await call('GET', `/api/boards/${slug}`, undefined, false)).data).toMatchObject({ status: 'open', claimable: true });
    expect((await claim(slug, 'On time', sq)).status).toBe(201);
  });
  it('can be opened early, and rejects times that make no sense', async () => {
    const b = await makeBoard();
    const set = (ms: number | null) => call('PUT', `/api/admin/boards/${b.id}/opening`, { opensAt: ms === null ? null : new Date(Date.now() + ms).toISOString() });
    expect((await set(-60_000)).data.error).toMatch(/already passed/);
    expect((await set(2 * 86400_000)).data.error).toMatch(/after kickoff/);
    expect((await set(3600_000)).status).toBe(200);
    expect((await claim(b.slug, 'Ann', sq)).status).toBe(409);
    expect((await set(null)).status).toBe(200);
    expect((await claim(b.slug, 'Ann', sq)).status).toBe(201);
    expect((await call('PUT', `/api/admin/boards/${b.id}/opening`, { opensAt: null }, false)).status).toBe(401);
  });
});

describe('numbers', () => {
  it('draws a full set per axis, locks the board, and blocks unlocking until cleared', async () => {
    const b = await makeBoard();
    expect((await call('GET', `/api/boards/${b.slug}`)).data.numbers).toBeNull();
    const drawn = (await call('POST', `/api/admin/boards/${b.id}/numbers`)).data.board as BoardDetail;
    expect([...drawn.numbers!.all!.home].sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect([...drawn.numbers!.all!.away].sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(drawn.storedStatus).toBe('locked');
    expect((await call('PATCH', `/api/admin/boards/${b.id}/state`, { status: 'open' })).status).toBe(409);
    await call('DELETE', `/api/admin/boards/${b.id}/numbers`);
    expect((await call('PATCH', `/api/admin/boards/${b.id}/state`, { status: 'open' })).status).toBe(200);
  });
  it('draws four sets in quarter mode', async () => {
    const b = await makeBoard({ numberMode: 'quarter' });
    const drawn = (await call('POST', `/api/admin/boards/${b.id}/numbers`)).data.board;
    expect(Object.keys(drawn.numbers).sort()).toEqual(['final', 'half', 'q1', 'q3']);
  });
});

describe('scoring', () => {
  it('updates every board on a game from one score, overtime included, and handles corrections', async () => {
    const boards = [await makeBoard(), await makeBoard({ priceCents: 5000, numberMode: 'quarter' })];
    for (const b of boards) {
      await claim(b.slug, 'Ann', allCells.slice(0, 50));
      await claim(b.slug, 'Bob', allCells.slice(50));
      await call('POST', `/api/admin/boards/${b.id}/numbers`);
    }
    const checkpoints = { q1: { home: 7, away: 3 }, half: { home: 10, away: 10 }, q3: { home: 13, away: 17 } };
    await call('PUT', `/api/admin/games/${game.id}/score`, score({ status: 'final', period: 5, homeScore: 26, awayScore: 20, checkpoints }));
    for (const b of boards) {
      const d = (await call('GET', `/api/boards/${b.slug}`, undefined, false)).data as BoardDetail;
      expect(d.winners.map((w) => w.period)).toEqual(['q1', 'half', 'q3', 'final']);
      const pot = 100 * b.priceCents;
      expect(d.winners.map((w) => w.amountCents)).toEqual([pot * 0.2, pot * 0.2, pot * 0.2, pot * 0.4]);
      for (const w of d.winners) {
        const axes = d.numbers![d.numberMode === 'single' ? 'all' : w.period]!;
        expect(axes.home[w.col]).toBe(w.homeScore % 10);
        expect(axes.away[w.row]).toBe(w.awayScore % 10);
        expect(w.name).toBe(w.row < 5 ? 'Ann' : 'Bob');
      }
      expect(d.winners[3]).toMatchObject({ homeScore: 26, awayScore: 20 });
      expect(d.status).toBe('final');
    }
    await call('PUT', `/api/admin/games/${game.id}/score`, score({ period: 4, homeScore: 20, awayScore: 20, checkpoints }));
    const d = (await call('GET', `/api/boards/${boards[0].slug}`)).data as BoardDetail;
    expect(d.winners).toHaveLength(3); // the final winner is withdrawn when the game reopens
    expect(d.leading?.period).toBe('final');
  });
  it('pays reverse squares, and shows unclaimed winners', async () => {
    const b = await makeBoard({ reverseEnabled: true, payoutType: 'fixed', payouts: [{ period: 'q1', kind: 'standard', value: 5000 }, { period: 'q1', kind: 'reverse', value: 1000 }] });
    await call('POST', `/api/admin/boards/${b.id}/numbers`);
    await call('PUT', `/api/admin/games/${game.id}/score`, score({ period: 2, homeScore: 7, awayScore: 3, checkpoints: { q1: { home: 7, away: 3 }, half: null, q3: null } }));
    const d = (await call('GET', `/api/boards/${b.slug}`)).data as BoardDetail;
    expect(d.winners.map((w) => [w.kind, w.amountCents, w.name])).toEqual([['standard', 5000, null], ['reverse', 1000, null]]);
    expect(d.numbers!.all!.home[d.winners[1].col]).toBe(3);
    expect(d.numbers!.all!.away[d.winners[1].row]).toBe(7);
  });
  it('rejects points-per-quarter typed as running totals', async () => {
    const r = await call('PUT', `/api/admin/games/${game.id}/score`, score({ period: 3, homeScore: 21, awayScore: 3, checkpoints: { q1: { home: 14, away: 3 }, half: { home: 7, away: 0 }, q3: null } }));
    expect(r.status).toBe(400);
    expect(r.data.error).toMatch(/running totals/);
  });
});

describe('ESPN games', () => {
  it('accepts a game with undecided teams, then fills them in without moving squares', async () => {
    const side = (homeAway: string, abbreviation: string, id: string) => ({ homeAway, score: '0', team: { id, abbreviation, displayName: `Team ${abbreviation}` } });
    let sides = [side('home', 'TBD', '-1'), side('away', 'TBD', '-2')];
    const date = new Date(Date.now() + 864e5).toISOString();
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: any, init: any) => (String(url).includes('espn.com')
      ? Response.json({ events: [{ id: '9', name: 'TBD at TBD', date, competitions: [{ notes: [{ headline: 'Super Bowl' }], competitors: sides, status: { period: 0, type: { state: 'pre', name: 'STATUS_SCHEDULED' } } }] }] })
      : real(url, init))) as typeof fetch;
    try {
      const { status, data } = await call('POST', '/api/admin/espn/import', { league: 'nfl', eventId: '9', kickoffAt: date, gameId: null });
      expect(status).toBe(201);
      expect(data).toMatchObject({ name: 'Super Bowl', syncError: null, home: { abbr: 'HOME' }, away: { abbr: 'AWAY' } });
      game = data;
      const b = await makeBoard();
      await claim(b.slug, 'Ann', [{ row: 2, col: 3 }]);
      sides = [side('home', 'SF', '25'), side('away', 'KC', '12')];
      const after = (await call('PUT', `/api/admin/games/${data.id}/source`, { source: 'espn' })).data;
      expect(after).toMatchObject({ syncError: null, home: { name: 'San Francisco 49ers' }, away: { name: 'Kansas City Chiefs' } });
      expect((await call('GET', `/api/boards/${b.slug}`)).data.squares).toMatchObject([{ row: 2, col: 3 }]);
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe('administration', () => {
  it('requires sign-in for every admin route', async () => {
    for (const [m, u] of [['GET', '/overview'], ['POST', '/boards'], ['DELETE', '/boards/1'], ['PUT', `/games/${game.id}/score`], ['GET', '/boards/1/export.csv']]) {
      expect((await call(m, `/api/admin${u}`, m === 'GET' ? undefined : {}, false)).status).toBe(401);
    }
    const forged = await fetch(`${base}/api/admin/overview`, { headers: { Cookie: `squares_admin=${Date.now() + 1e9}.abcdef` } });
    expect(forged.status).toBe(401);
    expect((await call('POST', '/api/admin/login', { password: 'nope' }, false)).status).toBe(401);
  });
  it('tracks payment per square, so later claims show as owing', async () => {
    const b = await makeBoard();
    await claim(b.slug, 'Ann', [{ row: 0, col: 0 }, { row: 0, col: 1 }]);
    let d = (await call('GET', `/api/admin/boards/${b.id}`)).data as AdminBoard;
    await call('PATCH', `/api/admin/boards/${b.id}/people/${d.people[0].id}`, { paid: true });
    await claim(b.slug, 'ann', [{ row: 0, col: 2 }]);
    d = (await call('GET', `/api/admin/boards/${b.id}`)).data;
    expect(d.people).toMatchObject([{ name: 'Ann', squares: 3, paidSquares: 2 }]);
    const pub = (await call('GET', `/api/boards/${b.slug}`, undefined, false)).data;
    expect(pub.squares.map((s: any) => s.paid)).toEqual([true, true, false]); // colors the public board
  });
  it('reassigns, frees and renames', async () => {
    const b = await makeBoard();
    await claim(b.slug, 'Ann', [{ row: 0, col: 0 }]);
    let d = (await call('PUT', `/api/admin/boards/${b.id}/squares`, { name: 'Bob', squares: [{ row: 0, col: 0 }, { row: 1, col: 1 }] })).data as AdminBoard;
    expect(d.people).toMatchObject([{ name: 'Bob', squares: 2 }]);
    d = (await call('PATCH', `/api/admin/boards/${b.id}/people/${d.people[0].id}`, { name: 'Rob', initials: 'rb' })).data;
    expect(d.people[0]).toMatchObject({ name: 'Rob', initials: 'RB' });
    d = (await call('PUT', `/api/admin/boards/${b.id}/squares`, { name: null, squares: [{ row: 0, col: 0 }, { row: 1, col: 1 }] })).data;
    expect(d.people).toEqual([]);
  });
  it('duplicates settings but not people, and keeps the copy hidden', async () => {
    const b = await makeBoard();
    await claim(b.slug, 'Ann', [{ row: 0, col: 0 }]);
    const copy = (await call('POST', `/api/admin/boards/${b.id}/duplicate`)).data.board as BoardDetail;
    expect(copy).toMatchObject({ claimed: 0, visible: false, priceCents: 1000 });
    expect(copy.payouts).toHaveLength(4);
    expect(copy.slug).not.toBe(b.slug);
  });
  it('archives, deletes, and protects games that are in use', async () => {
    const b = await makeBoard();
    expect((await call('DELETE', `/api/admin/games/${game.id}`)).status).toBe(409);
    await call('PATCH', `/api/admin/boards/${b.id}/state`, { status: 'archived' });
    expect((await call('GET', '/api/boards', undefined, false)).data.boards).toHaveLength(0);
    expect((await call('DELETE', `/api/admin/boards/${b.id}`)).status).toBe(200);
    expect((await call('DELETE', `/api/admin/games/${game.id}`)).status).toBe(200);
  });
  it('exports CSV without letting a name run as a formula', async () => {
    const b = await makeBoard();
    await claim(b.slug, '=HYPERLINK("x")', [{ row: 0, col: 0 }]);
    const { data, headers } = await call('GET', `/api/admin/boards/${b.id}/export.csv`);
    expect(headers.get('content-disposition')).toContain('.csv');
    expect(data).toContain(`"'=HYPERLINK(""x"")",`);
    expect(data).toContain('1,10.00,0.00,10.00,Unpaid,1,');
  });
  it('shows the Venmo username on paid boards only while it is switched on', async () => {
    const [paid, free] = [await makeBoard(), await makeBoard({ priceCents: 0 })];
    const save = (over: object) => call('PUT', '/api/admin/settings', { siteName: 'Squares', paymentNote: '', venmoEnabled: true, venmoUsername: '@Anna-Smith', cashPhone: '', ...over });
    const venmo = async (b: BoardDetail) => (await call('GET', `/api/boards/${b.slug}`, undefined, false)).data.venmo;
    expect(await venmo(paid)).toBeNull();
    expect((await save({})).status).toBe(200);
    expect([await venmo(paid), await venmo(free)]).toEqual(['Anna-Smith', null]);
    expect((await save({ venmoUsername: '' })).status).toBe(400);
    expect((await save({ venmoUsername: 'evil.com/x?' })).status).toBe(400);
    expect((await save({ cashPhone: '12345' })).status).toBe(400);
    await save({ venmoEnabled: false, cashPhone: '555-123-4567' });
    const phone = async (b: BoardDetail) => (await call('GET', `/api/boards/${b.slug}`, undefined, false)).data.cashPhone;
    expect([await phone(paid), await phone(free)]).toEqual(['+15551234567', null]);
    expect(await venmo(paid)).toBeNull();
    expect((await call('GET', '/api/admin/overview')).data.settings).toMatchObject({ venmoEnabled: false, venmoUsername: 'Anna-Smith' });
  });
  it('drops the payment buttons once a board is sold out and paid, or the game starts', async () => {
    await call('PUT', '/api/admin/settings', { siteName: 'Squares', paymentNote: '', venmoEnabled: true, venmoUsername: 'Anna-Smith', cashPhone: '555-123-4567' });
    const [full, other] = [await makeBoard(), await makeBoard()];
    const pay = async (b: BoardDetail) => { const { venmo, cashPhone } = (await call('GET', `/api/boards/${b.slug}`, undefined, false)).data; return [!!venmo, !!cashPhone]; };
    await claim(full.slug, 'Ann', allCells.slice(0, 99));
    const pid = (await call('GET', `/api/admin/boards/${full.id}`)).data.people[0].id;
    await call('PATCH', `/api/admin/boards/${full.id}/people/${pid}`, { paid: true });
    expect(await pay(full)).toEqual([true, true]); // all paid, but one square is still for sale
    await claim(full.slug, 'Ann', allCells.slice(99));
    expect(await pay(full)).toEqual([true, true]); // sold out, but one square is unpaid
    await call('PATCH', `/api/admin/boards/${full.id}/people/${pid}`, { paid: true });
    expect(await pay(full)).toEqual([false, false]);
    expect(await pay(other)).toEqual([true, true]);
    await pool.query("UPDATE games SET kickoff_at = now() - interval '1 minute'");
    expect(await pay(other)).toEqual([false, false]);
    await pool.query("UPDATE games SET kickoff_at = NULL, status = 'live'");
    expect(await pay(other)).toEqual([false, false]);
  });
  it('refuses percentages over 100', async () => {
    expect((await call('POST', '/api/admin/boards', boardBody(game.id, { payouts: [{ period: 'q1', kind: 'standard', value: 10001 }] }))).status).toBe(400);
  });
});
