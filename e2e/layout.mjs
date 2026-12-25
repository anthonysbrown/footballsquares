// Browser checks: responsive layouts plus the main flows. Needs Playwright and a running server:
//   BASE_URL=http://localhost:3000 ADMIN_PASSWORD=... npm run test:layout [phones|wide|views|flow]
// Each part creates its own games and boards and deletes them afterwards, so parts can run side by side.
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const base = process.env.BASE_URL ?? 'http://localhost:3000';
const password = process.env.ADMIN_PASSWORD ?? 'change-me';
const part = process.argv[2] ?? 'all';
const shots = new URL('./shots/', import.meta.url).pathname;
mkdirSync(shots, { recursive: true });
let failed = 0;
let passed = 0;
const check = (ok, what) => {
  if (ok) passed++;
  else { failed++; console.log(`FAIL ${what}`); }
};

const login = await fetch(`${base}/api/admin/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
if (!login.ok) throw new Error(`Could not sign in: ${await login.text()}`);
const [cookieName, cookieValue] = login.headers.get('set-cookie').split(';')[0].split('=');
const call = async (method, path, body) => {
  const r = await fetch(`${base}/api${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: `${cookieName}=${cookieValue}` }, body: body && JSON.stringify(body) });
  const data = await r.json();
  if (!r.ok) throw new Error(`${method} ${path}: ${data.error}`);
  return data;
};

const { teams } = await call('GET', '/admin/overview');
const team = (abbr) => teams.find((t) => t.abbr === abbr).id;
const games = [];
const boards = [];
const newGame = async (name) => {
  const g = await call('POST', '/admin/games', { name, homeTeamId: team('SF'), awayTeamId: team('LV'), kickoffAt: new Date(Date.now() + 864e5).toISOString() });
  games.push(g.id);
  return g.id;
};
const newBoard = async (gameId, name, over = {}) => {
  const payouts = [['q1', 2000], ['half', 2000], ['q3', 2000], ['final', 3000]].map(([period, value]) => ({ period, kind: 'standard', value }));
  const { board } = await call('POST', '/admin/boards', {
    gameId, name, priceCents: 1000, numberMode: 'single', payoutType: 'percent', reverseEnabled: true, notes: 'Numbers are drawn an hour before kickoff.',
    payouts: [...payouts, { period: 'final', kind: 'reverse', value: 1000 }], ...over,
  });
  boards.push(board.id);
  return (await call('PATCH', `/admin/boards/${board.id}/state`, { visible: true })).board;
};
const NAMES = ['Bartholomew Featherstonehaugh', 'Al', 'Dana Ortiz', 'Priya Raman', 'Tom Keller', 'Jess Whitfield', 'Andre Cole', 'Nina Park', 'Sam Duarte', 'Olivia Grant'];
const fill = async (b, n) => {
  for (let i = 0; i < NAMES.length; i++) {
    const squares = Array.from({ length: n }, (_, k) => k).filter((k) => (k * 7 + Math.floor(k / 10) * 3) % 10 === i).map((k) => ({ row: Math.floor(k / 10), col: k % 10 }));
    await call('PUT', `/admin/boards/${b.id}/squares`, { name: NAMES[i], squares });
  }
};
const score = (status, period, home, away, checkpoints = {}) => ({
  status, period, clock: status === 'live' ? '6:42' : null, homeScore: home, awayScore: away, checkpoints: { q1: null, half: null, q3: null, ...checkpoints },
});

const browser = await chromium.launch();
const open = async (viewport, path, opts = {}) => {
  const ctx = await browser.newContext({ viewport, hasTouch: viewport.width < 800 });
  ctx.setDefaultTimeout(15_000);
  if (opts.admin) await ctx.addCookies([{ name: cookieName, value: cookieValue, url: base }]);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(false, `${path} at ${viewport.width}px threw: ${e.message}`));
  await page.goto(base + path, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('main, .tv');
  await page.evaluate(() => document.fonts.ready);
  return page;
};

let restore = async () => {};
let upcoming, live, sale, quarter, full;
async function fixtures() {
  upcoming = await newGame('Layout test: upcoming');
  live = await newGame('Layout test: live');
  [sale, quarter, full] = await Promise.all([
    newBoard(upcoming, 'Open board'), newBoard(live, 'Quarter numbers', { numberMode: 'quarter' }), newBoard(live, 'Full board with quite a long name'),
  ]);
  await Promise.all([fill(sale, 50), fill(quarter, 100), fill(full, 100)]);
  for (const b of [sale, quarter, full]) {
    const { people } = await call('GET', `/admin/boards/${b.id}`);
    for (const p of people.filter((_, i) => i % 3)) await call('PATCH', `/admin/boards/${b.id}/people/${p.id}`, { paid: true });
  }
  await Promise.all([quarter, full].map((b) => call('POST', `/admin/boards/${b.id}/numbers`)));
  await call('PUT', `/admin/games/${live}/score`, score('live', 3, 24, 17, { q1: { home: 7, away: 3 }, half: { home: 14, away: 10 } }));
}

async function layouts([width, height]) {
  const at = `${width}x${height}`;
  const pages = {
    home: '/', open: `/b/${sale.slug}`, full: `/b/${full.slug}`, quarter: `/b/${quarter.slug}`,
    admin: '/admin', adminBoard: `/admin/boards/${full.id}`, adminNew: '/admin/boards/new', adminGames: '/admin/games', adminSetup: '/admin/settings',
  };
  for (const [name, path] of Object.entries(pages)) {
    const page = await open({ width, height }, path, { admin: name.startsWith('admin') });
    const m = await page.evaluate(() => {
      const cells = [...document.querySelectorAll('.cell')].map((c) => c.getBoundingClientRect());
      return {
        overflow: document.documentElement.scrollWidth - innerWidth, n: cells.length,
        left: Math.min(...cells.map((c) => c.left)), right: Math.max(...cells.map((c) => c.right)), size: cells[0]?.width,
        square: cells.every((c) => Math.abs(c.width - c.height) < 1.5),
        unpainted: [...document.querySelectorAll('.cell[data-won]')].filter((c) => getComputedStyle(c).backgroundColor !== 'rgb(255, 210, 63)').length,
        clipped: [...document.querySelectorAll('.cell .short')].filter((e) => e.offsetWidth > e.closest('.cell').clientWidth).length,
      };
    });
    check(m.overflow <= 0, `${name} at ${at}: no sideways scrolling (${m.overflow}px over)`);
    if (['open', 'full', 'quarter'].includes(name)) {
      check(m.n === 100 && m.left >= 0 && m.right <= width, `${name} at ${at}: all 100 squares fit across the screen`);
      check(m.square, `${name} at ${at}: squares are square`);
      check(m.size >= 22, `${name} at ${at}: squares are at least 22px (${m.size?.toFixed(1)})`);
      check(!m.unpainted, `${name} at ${at}: winning squares are highlighted`);
      check(!m.clipped, `${name} at ${at}: initials fit (${m.clipped} clipped)`);
    }
    await page.screenshot({ path: `${shots}${name}-${at}.png`, fullPage: name !== 'open' });
    await page.context().close();
  }
}

async function zoom() {
  const page = await open({ width: 375, height: 700 }, `/b/${sale.slug}`);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  const m = await page.evaluate(() => {
    const box = document.querySelector('.board-zoom');
    box.scrollTo(300, 250);
    const at = (s) => document.querySelector(s).getBoundingClientRect();
    const b = box.getBoundingClientRect();
    return { cell: document.querySelector('.cell').offsetWidth, page: document.documentElement.scrollWidth - innerWidth, top: at('.digit-top').top - b.top, side: at('.digit-side').left - b.left };
  });
  check(m.cell >= 44, `zoomed squares are a comfortable tap size (${m.cell}px)`);
  check(m.page <= 0, 'zooming does not make the page scroll sideways');
  check(m.top >= 0 && m.top < 40 && m.side >= 0 && m.side < 40, `axis numbers stay in view while panning (${m.top}, ${m.side})`);
  await page.screenshot({ path: `${shots}zoom-375.png` });
  await page.context().close();
}

async function tv([width, height]) {
  const page = await open({ width, height }, `/tv/${full.slug}`);
  const m = await page.evaluate(() => ({
    over: Math.max(document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight),
    board: document.querySelector('.board').getBoundingClientRect().bottom - innerHeight,
    list: document.querySelector('.tv ul').scrollHeight - document.querySelector('.tv ul').clientHeight,
  }));
  check(m.over <= 0 && m.board <= 0 && m.list <= 1, `TV at ${width}x${height}: everything fits on screen (${JSON.stringify(m)})`);
  await page.screenshot({ path: `${shots}tv-${width}.png` });
  await page.context().close();
}

async function print(b, name) {
  const page = await open({ width: 1280, height: 800 }, `/b/${b.slug}`);
  const pdf = await page.pdf({ path: `${shots}${name}.pdf`, preferCSSPageSize: true });
  const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length;
  check(pages === 1, `${name}: fits on one page (${pages})`);
  await page.context().close();
}

async function flow() {
  const { settings } = await call('GET', '/admin/overview');
  await call('PUT', '/admin/settings', { ...settings, venmoEnabled: true, venmoUsername: 'Test-Organizer', cashPhone: '555-123-4567' });
  restore = () => call('PUT', '/admin/settings', settings);
  const game = await newGame('Flow test');
  const race = await newBoard(game, 'Flow board');
  const [a, b] = await Promise.all([open({ width: 390, height: 844 }, `/b/${race.slug}`), open({ width: 1440, height: 900 }, `/b/${race.slug}`)]);
  const cell = (p, k) => p.locator(`.cell[data-key="${k}"]`);
  const venmo = (p, text) => p.locator('.btn-venmo:visible', { hasText: text }).first();
  const plain = new URL(await venmo(a, /^Pay with Venmo$/).getAttribute('href'));
  check(plain.pathname === '/Test-Organizer' && !plain.searchParams.has('amount'), 'the pay button is always there, with no amount until somebody is picked');
  for (const k of [0, 11, 22]) await cell(a, k).click();
  for (const k of [22, 23]) await cell(b, k).click();
  await a.getByRole('button', { name: /^Claim 3 squares/ }).click();
  await a.getByLabel('Your name').fill('Ann Lee');
  await a.screenshot({ path: `${shots}claim-390.png` });
  await a.getByRole('button', { name: 'Confirm' }).click();
  const receipt = a.getByRole('dialog', { name: "You're in" });
  await receipt.waitFor();
  const pay = new URL(await receipt.getByRole('link', { name: 'Venmo $30 for Ann Lee' }).getAttribute('href'));
  check(pay.pathname === '/Test-Organizer' && pay.searchParams.get('amount') === '30.00' && pay.searchParams.get('note') === 'Flow board: Ann Lee, squares 1, 12, 23', `the Venmo button fills in the payment (${pay})`);
  await a.screenshot({ path: `${shots}receipt-390.png` });
  const cash = decodeURIComponent(await receipt.getByRole('link', { name: /^Pay with cash/ }).getAttribute('href'));
  check(cash === "sms:+15551234567?&body=Hi, I'd like to pay cash for Flow board: Ann Lee, squares 1, 12, 23. Total: $30.", `the cash button writes the text (${cash})`);
  await receipt.getByRole('button', { name: 'Close' }).click();
  await a.screenshot({ path: `${shots}pay-390.png` });
  check(await venmo(a, 'Venmo $30 for Ann Lee').isVisible(), 'the board button takes the total of the person picked');
  check((await cell(a, 0).getAttribute('data-taken')) === '', 'claimed squares show straight away');
  await b.getByText('1 square you picked just got taken.').waitFor();
  await b.getByRole('button', { name: /^Ann Lee/ }).click();
  const other = new URL(await venmo(b, 'Venmo $30 for Ann Lee').getAttribute('href'));
  check(other.searchParams.get('amount') === '30.00' && other.searchParams.get('note') === 'Flow board: Ann Lee, squares 1, 12, 23', 'tapping a name sets the total');
  await b.screenshot({ path: `${shots}pay-1440.png`, fullPage: true });
  await b.getByRole('button', { name: /^Ann Lee/ }).click();
  await venmo(b, /^Pay with Venmo$/).waitFor();
  check((await cell(b, 22).getAttribute('data-taken')) === '', 'the other browser sees the claim without refreshing');
  check((await cell(b, 23).getAttribute('data-selected')) === '', 'the rest of the other selection survives');
  await b.getByRole('button', { name: '+5 random' }).click();
  check((await b.locator('.cell[data-selected]').count()) === 6, 'random picks add to the selection');
  await b.getByRole('button', { name: 'Claim squares' }).click();
  await b.getByLabel('Your name').fill('ann lee');
  check(await b.getByText('already on this board').isVisible(), 'a repeated name is pointed out');
  await b.getByLabel('Your name').fill('Bo Diaz');
  await b.getByRole('button', { name: 'Confirm' }).click();
  await b.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await a.getByText('Ann Lee has 3 squares (1, 12, 23), 3 unpaid').waitFor();
  await cell(a, 0).click();
  await cell(a, 11).click();
  check(await a.getByText('Ann Lee has 3 squares').isVisible(), 'tapping a square shows the full name');

  check((await cell(a, 99).innerText()) === '100', 'open squares show their number');
  const color = () => cell(b, 0).evaluate((e) => getComputedStyle(e).backgroundColor.match(/\d+/g).map(Number));
  const red = await color();
  const { people } = await call('GET', `/admin/boards/${race.id}`);
  await call('PATCH', `/admin/boards/${race.id}/people/${people.find((p) => p.name === 'Ann Lee').id}`, { paid: true });
  await b.waitForFunction(() => document.querySelector('.cell[data-key="0"]').dataset.money === 'paid');
  await b.waitForTimeout(300); // let the color finish fading
  await venmo(a, /^Pay with Venmo$/).waitFor(); // nothing owed any more
  const green = await color();
  check(red[0] > red[1] && green[1] > green[0], `squares turn from red to green when paid (${red} to ${green})`);

  const hide = (hidden) => a.evaluate((v) => {
    Object.defineProperty(document, 'hidden', { value: v, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
  await hide(true);
  await a.waitForTimeout(500);
  let polls = 0;
  a.on('request', (r) => { if (r.url().includes('/api/boards/')) polls++; });
  await call('POST', `/admin/boards/${race.id}/numbers`);
  const drawn = () => !document.querySelector('.digit[data-hidden]');
  await b.waitForFunction(drawn);
  await a.waitForTimeout(6000); // longer than one polling interval
  check(polls === 0, `polling stops while the tab is hidden (${polls} requests)`);
  await hide(false);
  await a.waitForFunction(drawn, null, { timeout: 2000 });
  check(polls === 1, 'polling resumes at once when the tab returns');

  await call('PUT', `/admin/games/${game}/score`, score('live', 2, 7, 3, { q1: { home: 7, away: 3 } }));
  await b.getByText(/1st quarter winner: /).waitFor({ timeout: 20_000 });
  check((await b.locator('.cell[data-won]').count()) === 1, 'the winning square is highlighted');
  check((await b.locator('canvas').count()) > 0, 'confetti runs for a new winner');
  await b.screenshot({ path: `${shots}winner-1440.png` });
  await Promise.all([a.context().close(), b.context().close()]);
}

/** The admin types a time in their zone; a player elsewhere, with a wrong clock, sees it open without refreshing. */
async function opening() {
  const board = await newBoard(await newGame('Opening test'), 'Timed board');
  const ctx = await browser.newContext({ viewport: { width: 1024, height: 900 }, timezoneId: 'America/Chicago' });
  await ctx.addCookies([{ name: cookieName, value: cookieValue, url: base }]);
  const admin = await ctx.newPage();
  await admin.goto(`${base}/admin/boards/${board.id}`);
  await admin.getByRole('button', { name: 'Set a time' }).click();
  const at = new Date(Math.ceil((Date.now() + 3600_000) / 60_000) * 60_000);
  const chicago = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Chicago', dateStyle: 'short', timeStyle: 'short' }).format(at).replace(' ', 'T');
  await admin.getByLabel('Let people claim from').fill(chicago);
  check(await admin.getByText('America/Chicago').isVisible(), 'the admin sees which time zone is used');
  await admin.screenshot({ path: `${shots}opening-admin.png` });
  await admin.getByRole('button', { name: 'Save time' }).click();
  await admin.getByText('Opening time saved.').waitFor();
  const saved = (await call('GET', `/admin/boards/${board.id}`)).board.opensAt;
  check(saved === at.toISOString(), `a time typed in Chicago is stored as that moment (${chicago} became ${saved})`);

  await call('PUT', `/admin/boards/${board.id}/opening`, { opensAt: new Date(Date.now() + 9000).toISOString() });
  const player = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'America/New_York' });
  await player.addInitScript(() => { const real = Date.now; Date.now = () => real() - 7 * 60_000; });
  const page = await player.newPage();
  let loads = 0;
  page.on('load', () => loads++);
  await page.goto(`${base}/b/${board.slug}`);
  await page.getByText('Opens in').waitFor();
  check(/Opens in 0:0\d/.test(await page.getByRole('region', { name: 'Opening time' }).innerText()), 'the countdown is right even when the phone clock is 7 minutes off');
  await page.screenshot({ path: `${shots}opening-390.png` });
  await page.getByText('Squares are open. Pick yours!').waitFor({ timeout: 14_000 });
  const late = Date.now() - Date.parse((await call('GET', `/admin/boards/${board.id}`)).board.opensAt);
  check(late < 2500, `the page unlocks itself on time (${late}ms after opening)`);
  await page.locator('.cell[data-key="5"]').click();
  check(await page.getByRole('button', { name: /^Claim 1 square/ }).isEnabled() && loads === 1, 'squares can be claimed without a refresh');
  await Promise.all([ctx.close(), player.close()]);
}

async function adminFlow() {
  const page = await open({ width: 1024, height: 900 }, '/admin');
  await page.getByLabel('Password').fill('wrong');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByText('That password is not right.').waitFor();
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'Games', exact: true }).click();
  await page.getByRole('button', { name: 'Add game' }).click();
  const title = `Admin flow ${Date.now()}`;
  await page.getByLabel('Name', { exact: true }).fill(title);
  await page.getByRole('button', { name: 'Save game' }).click();
  const card = page.locator('article', { hasText: title });
  await card.waitFor();
  games.push((await call('GET', '/admin/overview')).games.find((g) => g.name === title).id);
  await page.getByRole('link', { name: 'Boards', exact: true }).click();
  await page.getByRole('link', { name: 'New board' }).click();
  await page.locator('form select').first().selectOption(String(games.at(-1)));
  await page.getByLabel('Board name').fill('Made by hand');
  await page.getByRole('button', { name: 'Create board' }).click();
  await page.getByRole('heading', { name: 'Made by hand' }).waitFor();
  boards.push(Number(new URL(page.url()).pathname.split('/').pop()));
  await page.getByRole('link', { name: 'Open', exact: true }).click();
  await page.getByText('Not published yet.').waitFor();
  await page.screenshot({ path: `${shots}unpublished-1024.png` });
  await page.getByRole('button', { name: 'Publish' }).click();
  await page.getByText('Published. Share the link').waitFor();
  await page.getByRole('button', { name: 'Claim squares' }).waitFor();
  check((await page.getByText('Not published yet.').count()) === 0, 'an unpublished board can be published from its own page');
  await page.goto(`${base}/admin/boards/${boards.at(-1)}`);
  for (const k of [5, 6]) await page.locator(`.cell[data-key="${k}"]`).click();
  await page.getByLabel('Assign to').fill('Cam Fox');
  await page.getByRole('button', { name: 'Assign', exact: true }).click();
  await page.getByRole('button', { name: 'Mark Cam Fox paid' }).click();
  await page.getByRole('button', { name: 'Mark Cam Fox unpaid' }).waitFor();
  await page.getByRole('button', { name: 'Draw numbers' }).click();
  await page.locator('dialog').getByRole('button', { name: 'Draw numbers' }).click();
  await page.getByText('Numbers drawn. The board is locked.').waitFor();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Export CSV' }).click()]);
  check(download.suggestedFilename().endsWith('.csv'), 'CSV downloads');
  // Score a whole game with the one-tap buttons.
  await page.getByRole('link', { name: 'Games', exact: true }).click();
  const team1 = card.getByLabel('San Francisco 49ers score now').or(card.getByLabel('NFC Champion score now'));
  const phase = card.getByLabel('Where the game is');
  await phase.selectOption({ label: '1st quarter' });
  for (const [button, points, next] of [['End 1st quarter', '7', '2nd quarter'], ['Halftime', '10', 'Halftime'], ['Start 3rd quarter', '10', '3rd quarter'], ['End 3rd quarter', '17', '4th quarter'], ['Final', '23', 'Final']]) {
    await team1.fill(points);
    await card.getByRole('button', { name: button, exact: true }).click();
    await page.waitForFunction(([t, want]) => {
      const el = [...document.querySelectorAll('article')].find((x) => x.textContent.includes(t))?.querySelector('select');
      return el?.selectedOptions[0].textContent === want && !el.closest('form').querySelector('.btn-go').disabled;
    }, [title, next]);
  }
  const { board } = await call('GET', `/admin/boards/${boards.at(-1)}`);
  check(JSON.stringify(board.winners.map((w) => w.homeScore)) === '[7,10,17,23]', `scoring by hand records all four payouts (${board.winners.map((w) => w.homeScore)})`);
  await page.context().close();
}

try {
  const want = (p) => part === 'all' || part === p;
  if (part !== 'flow') await fixtures();
  await Promise.all([
    ...(want('phones') ? [[320, 640], [375, 667], [390, 844], [667, 375]].map(layouts) : []),
    ...(want('wide') ? [[768, 1024], [1024, 768], [1440, 900]].map(layouts) : []),
    ...(want('views') ? [zoom(), tv([1920, 1080]), tv([3840, 2160]), print(full, 'print-single'), print(quarter, 'print-quarter')] : []),
    ...(want('flow') ? [flow(), adminFlow(), opening()] : []),
  ]);
} catch (err) {
  check(false, err.message);
} finally {
  await browser.close();
  await restore();
  for (const b of boards) await call('DELETE', `/admin/boards/${b}`);
  for (const g of games) await call('DELETE', `/admin/games/${g}`);
}
console.log(`${part}: ${passed} checks passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
