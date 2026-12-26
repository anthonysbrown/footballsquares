# Football Squares

Run football squares pools for a group of friends: any game, any number of boards per game, live winners, and a TV view for the party. Players need no account. Money is tracked, never processed.

React + Vite + Tailwind on the front, Express + PostgreSQL behind it, all served by one Node process.

## Run it on your computer

You need Node 22+ and PostgreSQL.

```bash
npm install
createdb squares
cp .env.example .env     # then set DATABASE_URL and ADMIN_PASSWORD
npm run seed             # optional sample games and boards
npm run dev              # http://localhost:5173, admin at /admin
```

`npm run build && npm start` runs the production build on port 3000. Migrations in `server/migrations` run on every start; `npm run migrate` runs them on their own.

## Deploy to Render

1. Push this repository to GitHub.
2. In Render, choose **New > Blueprint** and pick the repository. Render reads `render.yaml`.
3. Enter an `ADMIN_PASSWORD` when asked. Make it long: it is all that protects the admin area.
4. Click **Apply**. When the deploy finishes, open the service's address, then `/admin`.

Later pushes to the branch deploy automatically. Boards live in PostgreSQL, so deploys and restarts do not affect them.

**Cost.** The blueprint uses paid plans for both the web service and the database; see [Render's pricing](https://render.com/pricing). You can change the web service to `plan: free`, but it sleeps after 15 idle minutes, takes about a minute to wake, and does not fetch scores while asleep. Do not use a free database for real boards: [Render deletes them](https://render.com/docs/free) after 30 days plus a 14-day grace period.

| Variable | Needed | What it does |
| --- | --- | --- |
| `DATABASE_URL` | yes | PostgreSQL connection string. The blueprint fills it in. |
| `ADMIN_PASSWORD` | yes | Password for `/admin`. Changing it signs everyone out. |
| `SESSION_SECRET` | no | Signs the admin cookie. If empty, one is generated and stored in the database. |
| `DATABASE_SSL` | no | `true` when connecting through Render's external database address. |
| `PORT` | no | Defaults to 3000. Render sets it. |

`GET /healthz` returns 200 when the server can reach the database.

## Running a pool

1. **Games**: add the game by hand, or use **Find on ESPN** for automatic scores. You can add the Super Bowl before the teams are known: ESPN games fill the teams in by themselves, and for games added by hand use AFC and NFC Champion and change them later.
2. **Boards > New board**: set the price, payouts and number style. **Duplicate** makes the $5, $10, $20 and $50 versions.
3. **Publish**, then send friends the board link.
   To open claims later, use **Opening time** on the board's admin page. That publishes the board with a countdown, and it unlocks by itself, no refresh needed. You enter the time in your device's time zone and everybody sees it in theirs.
4. Mark people paid as money arrives. If someone who has paid takes more squares, only the new ones show as owed.
5. Optional: in **Setup**, add your Venmo username to show a **Pay with Venmo** button on every board. Tapping a name or square fills in what that person owes. The site never learns whether a payment went through, so you still mark people paid. Venmo's rules restrict payments for anything with an entry fee and a prize, so read them before switching this on. Add a phone number there too and the message after claiming gets a **Pay with cash** button that texts you. That number is visible to anyone with a board link. Both buttons disappear once a board is sold out and fully paid, or its game starts.
6. **Draw numbers** when you are ready. This locks the board.
7. During the game, scores update every board at once. By hand, the **End 1st quarter / Halftime / End 3rd quarter / Final** buttons record each payout.
8. Open **TV mode** on the big screen.

### Rules the app applies

- Squares are numbered 1 to 100, left to right and top to bottom. These are only labels for picking; the drawn numbers decide winners.
- Claimed squares are red until you mark them paid, then green. Everyone who can see the board sees this. Free boards skip the colors.
- The home team's digits run across the top, the away team's down the side.
- A board closes to players when it is locked, when kickoff passes, or when the game starts. The admin can still change squares.
- A board with drawn numbers cannot be unlocked until they are cleared, so nobody picks a square knowing its numbers.
- Percentage payouts are a share of the money from claimed squares. Before a board closes, amounts assume it fills.
- The final payout uses the real final score, overtime included.
- Reverse pays the square with the two winning digits swapped. If both digits are the same, that is the winning square itself, so its owner gets both.
- A winning square nobody claimed shows as unclaimed. What happens to that money is up to you.
- The same name on a board means the same person. The app points this out before confirming.

## Automatic scores

ESPN's public scoreboard feed is free and needs no key, but it is **unofficial**: ESPN does not document or guarantee it, and it can change without warning. So it is optional. Games connected to it are checked every 20 seconds around game time, problems appear on the Games page, and saving a score by hand always takes over. Keep an eye on it during a game with money on it.

## Tests

```bash
createdb squares_test
TEST_DATABASE_URL=postgres://localhost/squares_test npm test
```

These cover simultaneous claims, number draws, scoring, payouts and admin actions against a real database. **They erase the database they are given**, so never point them at real data.

`npm run test:layout` drives a running server in Chromium at 320 to 1440px, plus TV, print and the main flows. It needs Playwright (`npm i --no-save playwright && npx playwright install chromium`) and reads `BASE_URL` and `ADMIN_PASSWORD`. Add `phones`, `wide`, `views` or `flow` to run one part.

## Layout

```
client/src    React app: pages/ (home, board, TV), admin/, components/
server/src    Express API: routes/, boards.ts (claims, numbers, winners), games.ts, espn.ts
server/migrations   SQL, applied in name order
shared/       Types and the winning-square logic used by both sides
```
