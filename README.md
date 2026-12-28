# Blackline

Weekly simulated futures trading competitions and leagues.

- **House** (`/`): the front page. A cutaway of Blackline House with live member counts per floor, who's online, the current sprint's top 3 and your rank, vault totals, and your own desk and ladder.
- **Hub** (`/hub`): live leaderboard, your week, events, activity feed, your division.
- **Terminal** (`/trade`): live candlestick chart, market/limit/stop orders with target + stop brackets, positions, orders, fills, risk meters.
- **War Room** (`/warroom`): BLACKLINE Intelligence. Four desks of 11 agents debate YM, NQ, ES and GC on a 3D trading floor, with an economic council, a threat index, an archive and an agent league. It runs on simulated prices or bar files you load and cannot place orders. See [the plan](docs/intelligence/PLAN.md).
- **League** (`/league`): five divisions, 8-week seasons, weekly points, promotion and relegation.
- **Events** (`/events`): the weekly Index Sprint (the league) plus special events you register for.
- **Learn** (`/learn`): the 12 core lessons (foundations and house rules, the Blackline model, mindset and funding) with per-member progress, plus the live room schedule and link.
- **Journal** (`/journal`): log trades with setup, plan followed, mindset and mistakes; import closed simulator trades; equity curve, results by setup and mindset, 5-week calendar.
- **Funded** (`/funded`): prop-firm evaluations, funded accounts, balances and payouts, plus coalition totals.
- **Progress** (`/progress`): the five floors of Blackline House (Join → Learn → Compete → Trade live → Get funded), next steps and a snapshot. Coaches also get a coach view of every member.

Everything that decides results runs on the server: prices, fills, P&L, the daily loss limit and trailing drawdown, rankings and league points. The browser only displays them and sends orders.

## Run it on your computer

You need [Node.js](https://nodejs.org) 22.5 or newer.

```bash
npm install
npm start
```

Open http://localhost:3000, click **Join free**, and you're in this week's sprint.

Data is stored in `data/blackline.db` (SQLite, built into Node). Delete that file to start over.

## Settings (environment variables)

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `3000` | Port the site listens on |
| `DB_PATH` | `data/blackline.db` | Where the database file lives. On a host, point this at a persistent disk. |
| `BOTS` | on | 24 practice bots (labelled "bot") trade so tables aren't empty. Set `BOTS=off` to disable new bot trading. |
| `COACH_EMAILS` | none | Comma-separated emails of accounts that get the coach view on `/progress`. |
| `LIVE_ROOM_URL` | none | `https://` link the "Join the live room" button opens for logged-in members. |
| `FOUNDER_EMAILS` | `COACH_EMAILS` | Comma-separated emails that may save War Rooms, approve changes and ask agents. |
| `INTEL_SCHEDULE` | off | `on` runs the War Room schedule in New York time. Without bars it logs `NO DATA`. |
| `INTEL_BARS_DIR` | none | Used only for markets the TradingView feed does not cover. Folder with `YM.csv`, `NQ.csv`, `ES.csv` and `GC.csv`: 5-minute bars that another program keeps up to date. |
| `INTEL_AI` | off | `on` lets the founder ask agents questions through the Claude API. |
| `INTEL_AI_DAILY_USD` | `2` | The server stops calling the model at this many dollars a day. |

### Live prices from TradingView

TradingView can post each closed five-minute bar to `https://your-site/api/intel/tv`. Set `FOUNDER_EMAILS`, sign in with that account, open `/warroom#playbook` and follow **Connect TradingView**. That page makes the key and holds both scripts to copy:

- `public/intel/pine/blackline-feed.txt` sends bars. One alert per market.
- `public/intel/pine/blackline-signal.txt` lets your own script send its signals, so a strategy can be scored before it is coded here.

When one of your rules fires on a new bar, the server runs the War Room and records it. The key can add prices and signals and nothing else. The server needs a public `https` address, so this does not work from a laptop.

### War Room extras

Bar files need the columns `time, open, high, low, close`. `volume` and `delta` are optional, and without them the order flow agents say so. You can also load files in the page under **Session and data**.

`INTEL_AI=on` needs Claude credentials on the server:

```bash
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```

It sends the agent's instructions, the current War Room figures and your question. If the model declines, the API retries on another Claude model.

Run the tests with `npm test`.

## How it works

| File | Job |
|---|---|
| `server/market.js` | Synthetic price engine: 4 markets, 5-second bars, 4 steps a second. Swap this for a real or replayed data feed later. |
| `server/engine.js` | Accounts, orders, fills, brackets (OCO), fees, risk rules, milestones. |
| `server/comps.js` | Seasons, weekly competitions, special events, settlement, league points, promotion/relegation, leaderboards. |
| `server/auth.js` | Email + password accounts (scrypt hashes), session cookies, login rate limiting. |
| `server/coalition.js` | Lessons, journal, funded tracker, progress floors and coach view. Lesson text, the live schedule, setups and the floor thresholds (`GOALS`) are edited here. |
| `server/bots.js` | Practice bots that trade through the same engine. |
| `server/intel.js` | War Room log, audit chain, approvals, schedule and optional model layer. The analysis itself is in `public/intel/core/` and runs the same in the browser and on the server. |
| `server/index.js` | Web server, JSON API, WebSocket price/account stream. |
| `public/` | The pages: hub, terminal, league, events, login. Plain HTML/CSS/JS, no build step. |

### Competition rules (defaults in `server/contracts.js`)

- $50,000 simulated start. Fees per contract per side: $2.25 E-mini, $0.62 micro.
- Daily loss limit $2,000 (day resets 00:00 UTC). Trailing drawdown $2,500 below peak equity, stops trailing at the starting balance.
- Breaking a rule closes positions and stops the account. Restarting is allowed and counted.
- Weekly Index Sprint runs Monday 00:00 to Monday 00:00 UTC. Every member is entered automatically.
- Points by finish inside your division: 25, 20, 16, 13, 11, 9, 8, 7, 6, 5, 4, 3, 2, 1.
- After 8 weeks: top 3 of each division move up, bottom 3 move down (divisions with 6+ traders).

Contract specs (tick size, $/tick, max size) follow CME micro and E-mini futures. Prices are simulated; margin is not modelled.

## Putting it online

It's one Node process with one database file, so any host that runs Node with a persistent disk works (Render, Railway, Fly.io, a small VPS):

**Render (set up in this repo):** in Render, choose New > Blueprint and pick this repository. `render.yaml` creates the web service, a 1 GB disk at `/var/data` and `DB_PATH=/var/data/blackline.db`. The disk needs a paid instance (Starter); on the free plan the database would be wiped on every restart.

**Any other host:** it's one Node process with one database file.

1. Push this folder to a GitHub repository.
2. Create a web service from it: build command `npm install`, start command `npm start`.
3. Attach a persistent disk and set `DB_PATH` to a file on it (for example `/data/blackline.db`).
4. Put it behind HTTPS (hosts do this for you). Point your domain at it.

## Before a public launch

- Password reset and email verification.
- Terms of use and a privacy policy. If you ever add entry fees or cash prizes, get legal advice first: contest and gambling rules vary by country and state.
- Turn bots off once there are enough real traders, or keep them clearly labelled.
- Decide on market data: keep synthetic prices, replay historical data, or license a live feed (exchange data fees apply).
- Backups of the database file.
