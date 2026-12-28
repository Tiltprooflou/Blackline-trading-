# Database

SQLite, in the same file as the rest of Blackline. The tables are in [`intel/schema.sql`](../../intel/schema.sql) and are created when the server starts.

| Table | Holds | Can it change? |
|---|---|---|
| `intel_runs` | One War Room: time, source, 40 seals, decisions | Only to add scores. The server refuses changed seals or decisions |
| `intel_decisions` | One director's call for that War Room | No |
| `intel_minority` | Overruled opinions | No |
| `intel_outcomes` | How each setup ended | Written once, after the bars exist |
| `intel_forecasts` | A forecast and the published figure | No. Refused before the release time |
| `intel_league` | A saved walk-forward test | New rows |
| `intel_approvals` | Your decisions on recommendations | New rows only, so a change of mind stays on record |
| `intel_jobs` | What the scheduler did, or why it did nothing | One row per job per day |
| `intel_ai_calls` | Every model call, its tokens and its cost | New rows |
| `intel_bars` | Closed five-minute bars from TradingView | New rows. The first delivery of a bar wins |
| `intel_signals` | Signals your own TradingView scripts sent | New rows |
| `intel_feed_keys` | A hash of each feed key. The newest one works | New rows. The key itself is never stored |
| `intel_audit` | A hash chain over the records above. Bars and signals are not in it, the runs they set off are | Database triggers block changes and deletions |

`intel_runs.real` is 0 for simulated prices. Never mix the two when you measure results.

Each audit row stores the hash of the row before it. `GET /api/intel/audit` recomputes the chain and names the first broken row. Someone with full access to the file could rebuild the whole chain, so copy the latest hash somewhere else from time to time.

There is no order, broker or position table.

## Server routes

All need the founder's account, with two exceptions. `/status` tells other people nothing private. `/tv` checks the feed key instead, because TradingView cannot sign in.

| Route | Does |
|---|---|
| `GET /api/intel/status` | What is on and what is off |
| `GET /api/intel/log/:type` | Reads `runs`, `forecasts`, `league` or `approvals` |
| `POST /api/intel/log/:type` | Saves one record after checking its seal |
| `POST /api/intel/tv` | Takes bars or a signal from TradingView. Can add data only |
| `POST /api/intel/feed/key` | Makes a new feed key, shows it once and stops the old one |
| `GET /api/intel/feed` | Last bar per market and recent signals |
| `GET /api/intel/bars` | Stored bars, for the page |
| `GET /api/intel/jobs` | Scheduler history |
| `GET /api/intel/audit` | Checks the chain |
| `POST /api/intel/ask` | One question to one agent, if the model layer is on |
