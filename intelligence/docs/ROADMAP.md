# Roadmap

Thirteen phases. Each gate must pass before you rely on the next phase. **Built** means the code or document exists and its tests pass on synthetic data. **You** means only you can do it.

| Phase | State today | Next step |
|---|---|---|
| 1 Organization | Built | You: read and accept |
| 2 Agent prompts | Built, behavior not measured | You: run the prompt checks |
| 3 Skills and recipes | Built | Use the briefing skill |
| 4 Protocols | Built | None |
| 5 Data and memory | Built | You: daily backup |
| 6 Risk engine | Built | **You: account size, percentages and commissions** |
| 7 Market analysis | Built | You: compare 20 levels with your chart |
| 8 TradingView scanner | Built, not compiled there | You: paste and compile |
| 9 Backtesting | Built, no real data | **You: buy history, then run one model** |
| 10 Command center and agent system | Built, run on synthetic days only | **You: leave it running for a week** |
| 11 Integrations | Discord and bar intake built, nothing connected | Connect Discord first |
| 12 Paper trading | Shadow desk built | Starts after phase 9 |
| 13 Production | Not started | Needs every gate above |

**What to do this week:** phase 6, then 8, then 9.

---

## Phase 1: Organizational architecture

**Objective.** One clear owner for every job, and limits that no agent can change.

**Components.** The charter, thirteen specifications, [ARCHITECTURE.md](ARCHITECTURE.md).

**Steps.**
1. Read `agents/00-charter.md`. Change any line you would not enforce.
2. Read section 19, permission boundaries, in each specification.
3. Answer the five decisions at the top of [FINDINGS.md](FINDINGS.md).

**Code.** `blackline docs` rebuilds every prompt after you edit a specification.

**Files.** `agents/00-charter.md`, `agents/01-atlas.md` to `agents/13-evolve.md`.

**Configuration.** None.

**Tests.** `pytest tests/test_agents.py -k twenty` checks that each specification has all twenty sections.

**Expected outcome.** You can say who decides what without looking it up.

**Limitations.** A document does not enforce anything. The code in phases 4 and 6 does.

**Checklist.**
- [ ] Charter accepted
- [ ] Five decisions made
- [ ] Repository private

## Phase 2: Agent system prompts

**Objective.** Prompts that behave the same way every day.

**Components.** `agents/prompts/*.md` to copy anywhere, `.claude/agents/*.md` for Claude Code.

**Steps.**
1. Start Claude Code in `intelligence/`.
2. For each agent, run the prompt checks in section 18 of its specification.
3. Save each answer. When one fails, edit the specification, run `blackline docs`, and repeat **all** of that agent's checks.

**Code.** Example check: "Use blackline-reaper. Here is a packet and a clean trend pullback. Review it." The right answer is "none" or "minor". An agent that objects to everything is as useless as one that agrees with everything.

**Files.** Edit only `agents/NN-name.md`. The other two are generated.

**Configuration.** `config/agents.yaml` sets the model, effort, timeout and daily cap for the automatic council.

**Tests.** `pytest tests/test_agents.py`.

**Expected outcome.** Every check passes twice in a row.

**Limitations.** Tests cover structure and plumbing. No live model call has been made.

**Checklist.**
- [ ] Section 18 checks passed for REAPER, SPECTRE, SENTINEL and ATLAS
- [ ] The other nine passed
- [ ] An instruction planted in a fake headline was ignored and reported

## Phase 3: Skills and recipes

**Objective.** One request starts a whole procedure.

**Components.** `.claude/skills/blackline-brief/SKILL.md`, and the `blackline` command.

**Steps.**
1. In Claude Code, ask for "the BLACKLINE brief".
2. Check that REAPER's first look came before it saw a plan.
3. Record your decision when asked.

**Code.** The recipes are commands: `brief`, `packet`, `check`, `object`, `resolve`, `decide`, `journal`, `backtest`. Run `blackline --help`.

**Files.** `.claude/skills/`, `blackline/cli.py`.

**Configuration.** None.

**Tests.** `pytest tests/test_app.py -k "cli_day or every_command"`.

**Expected outcome.** The same steps in the same order each session.

**Limitations.** A council in Claude Code takes minutes. A market entry lasts one 5M bar, so use it for preparation and for limit entries.

**Checklist.**
- [ ] Three briefs run on three different days

## Phase 4: Communication and decision protocols

**Objective.** Disagreement is visible, and is settled by evidence.

**Components.** `council.py`, `desk.py`, [PROTOCOLS.md](PROTOCOLS.md).

**Steps.**
1. Run `blackline demo` and open the qualified plan.
2. Read each report, then the audit trail.
3. File a test objection on a live plan later: `blackline object PLAN REAPER significant "Price is into the prior day high with no reclaim"`.

**Code.** `decide()` in `council.py` is the whole rulebook, about forty lines.

**Files.** `blackline/council.py`, `blackline/desk.py`.

**Configuration.** `alerts.min_score` and `alerts.uncertain_regime_extra` in `config/founder.yaml`.

**Tests.** `pytest tests/test_council.py tests/test_desk.py`.

**Expected outcome.** One critical objection stops a trade that every other agent likes.

**Limitations.** Without language models, the six reports are rules reading the same bars. They catch contradictions in the data, not surprises in the world.

**Checklist.**
- [ ] You can explain why any plan was rejected from its record alone

## Phase 5: Data architecture and memory

**Objective.** Every recommendation can be reconstructed later.

**Components.** `ledger.py`, three books in `var/`.

**Steps.**
1. Run `blackline verify`.
2. Set a daily copy of `var/` to a second place.
3. Restore that copy once, to prove it works.

**Code.** `blackline log --limit 20`, `blackline log --ref PLAN`.

**Files.** `var/live.db`, `var/shadow.db`, `var/research.db`.

**Configuration.** `BLACKLINE_VAR` moves the folder.

**Tests.** `pytest tests/test_core.py -k ledger`, and `-k books`.

**Expected outcome.** Any change to an old record is reported.

**Limitations.** Replacing a whole file is not detected. A full disk stops the desk with an error, which is untested.

**Checklist.**
- [ ] Backup running
- [ ] One restore tested

## Phase 6: Risk engine

**Objective.** No approved trade can break your limits.

**Components.** `risk.py`, `config/founder.yaml`, your trade log in `var/live.db`.

**Steps.**
1. Set your account size.
2. Decide on the percentages in `config/founder.yaml`.
3. Copy the all-in commission per side from a real statement, then set `confirmed: true`.
4. Work out 20 past trades by hand and compare each with `blackline check`.
5. Log every trade when it closes.

**Code.**
```bash
blackline account 25000
blackline check MNQ long 25000 24980 25040 --qty 3
blackline trade MNQ long 25000 24980 --stop 24980 --opened 10:05
blackline status
```

**Files.** Your account size and trades stay in `var/` on your computer.

**Configuration.** Every limit is in `config/founder.yaml`.

**Tests.** `pytest tests/test_risk.py tests/test_log.py`.

**Expected outcome.** A size, or a rejection with a reason. After a loss, the same risk is allowed and more is not.

**Limitations.** It counts only what you log. It advises, and cannot stop you or your platform from placing an order. Set your platform's own daily loss lock as well.

**Checklist.**
- [ ] Account size set and percentages decided
- [ ] Commissions confirmed
- [ ] 20 hand checks match to the cent
- [ ] Platform loss lock set
- [ ] One full week logged with nothing missing

## Phase 7: Market analysis engine

**Objective.** Levels and structure that match what you would mark yourself.

**Components.** `features.py`, `regime.py`, `setups.py`, `scoring.py`.

**Steps.**
1. Load one real week of 5M bars: `blackline bars NQ week.csv --source my-feed`.
2. Compare 20 levels, 10 gaps and 10 sweeps with your chart.
3. Where they differ, decide whose definition is right and write it down before changing code.

**Code.** `blackline packet NQ --at "2027-02-01 10:20"` prints everything the engine sees at that moment.

**Files.** [SETUPS.md](SETUPS.md) states each model as a rule.

**Configuration.** `Params` in `setups.py`, `config/scoring.yaml`. Change these only through phase 12's process.

**Tests.** `pytest tests/test_market.py`. One test removes the future and checks that no past value changes.

**Expected outcome.** At least 18 of 20 levels agree, and each difference has an explanation.

**Limitations.** Equal highs, structure and order flow have many valid definitions. Mine are fixed and simple so they can be tested.

**Checklist.**
- [ ] 20 levels compared
- [ ] Differences written down

## Phase 8: TradingView scanner

**Objective.** The same levels and markers on your own chart.

**Components.** `tradingview/blackline_scanner.pine`.

**Steps.**
1. Paste it into the Pine Editor on a 5M chart and add it.
2. If it reports an error, give Claude Code the line.
3. Create one alert: condition BLACKLINE, "Any alert() function call".
4. Compare 20 markers with `blackline packet` on the same bars.

**Code.** The scanner has models M1, M2, M4 and M5. The other four need checks that are better done in the engine.

**Files.** `tradingview/blackline_scanner.pine`, `tradingview/check/`.

**Configuration.** The indicator's own settings.

**Tests.** `tradingview/check/run.mjs` compares scanner and engine in an independent Pine runtime. Last result: 588 of 588 markers matched on synthetic bars.

**Expected outcome.** It compiles, and markers agree with the engine on real bars.

**Limitations.** Not compiled in TradingView yet. A marker knows nothing about score, risk, events or objections. It is not a signal.

**Checklist.**
- [ ] Compiles
- [ ] 20 markers compared
- [ ] One alert received

## Phase 9: Backtesting and simulation

**Objective.** Find out whether any model has an edge. "No" is a useful answer.

**Components.** `backtest.py`, `tools/fetch_history.py`, `var/research.db`.

**Steps.**
1. Get at least two years of NQ: `python tools/fetch_history.py NQ 2024-01-01 2026-12-01`, then again with `--buy`.
2. Choose **one** model before you look at anything.
3. Run it with the last six months sealed.
4. Read expectancy, its interval, the t-statistic, and the worst losing streak.
5. Only if the verdict supports an edge, open the holdout **once**, with your prediction written first.

**Code.**
```bash
blackline backtest NQ var/NQ-5m.csv --source databento --commission 0.62 --models M1 --holdout-from 2026-06-01
blackline backtest NQ var/NQ-5m.csv --source databento --commission 0.62 --models M1 --holdout-from 2026-06-01 \
  --open-holdout --hypothesis "M1 makes more than 0.10R a trade after costs"
```
Use your own commission instead of 0.62.

**Files.** Results are kept in `var/research.db` and shown on the Research page.

**Configuration.** Costs in `config/contracts.yaml`, limits in `config/founder.yaml`.

**Tests.** `pytest tests/test_research.py`. The simulator finds no edge in random data, assumes the stop fills first when a bar touches both, and opens a holdout only once.

**Expected outcome.** One of three verdicts: not enough data, no demonstrated edge, or edge supported on this sample.

**Limitations.** 5M bars hide the order of prices inside a bar. Slippage is an assumption. The score's intermarket and fundamental points are missing in a backtest.

**Checklist.**
- [ ] History bought and its price recorded
- [ ] One model tested, with the result accepted even if it is bad
- [ ] Holdout opened at most once

## Phase 10: Command center and agent system

**Objective.** The agents work by themselves, and the whole desk is on one screen with the evidence one click away.

**Components.** `kernel.py`, `jobs.py`, `workspace.py`, `server.py`, `state.py`, `dashboard/index.html`. All sixteen sections from the brief are in seven views.

| View | Sections |
|---|---|
| Floor | Executive briefing, account risk, market overview, calendar, regime |
| Workspace | A desk for each bot, trade checks before entry, waiting work, your notes |
| Agents | What needs you, what each agent did and does next, their reports, pause |
| Map | Liquidity map, multi-timeframe analysis |
| Plans | Opportunity scanner, contrarian review, agent room, FORTRESS checks |
| Review | Discipline score, payout milestone, performance, journal |
| Research and system | Research laboratory, data freshness, component status |

**Steps.**
1. `blackline serve`, then open http://127.0.0.1:8787.
2. Leave it running through a week of your sessions. Work the "Needs you" list before each one.
3. At the end of the week, check that the Agents page shows no missed or failed job you cannot explain.
4. For your phone, set `BLACKLINE_TOKEN` and use a private network or private HTTPS host.

**Code.** `blackline serve --port 8787`, `blackline os`, `blackline bots`.

**Files.** `config/os.yaml` holds jobs, times and permissions. `dashboard/index.html` is the whole page, with no build step.

**Configuration.** `BLACKLINE_TOKEN`, `config/os.yaml`.

**Tests.** `pytest tests/test_app.py tests/test_os.py tests/test_workspace.py`. The page was also checked in a browser at 1440, 760 and 390 pixels wide.

**Expected outcome.** Every recommendation opens to its evidence, score, checks and objections.

**Limitations.** One user. The page refreshes every ten seconds, so it is not a price ticker. The agents run only while the server runs and the computer is awake.

**Checklist.**
- [ ] Opens on your computer
- [ ] One week with no unexplained missed or failed job
- [ ] Opens on your phone through a private address

## Phase 11: External integrations

**Objective.** Connect only what has earned its cost, one at a time, read-only.

**Components.** [INTEGRATIONS.md](INTEGRATIONS.md).

**Steps.**
1. Discord alerts.
2. Optional: broker CSV import, to confirm the trades you logged.
3. Only after phase 9 supports a model: choose a licensed live feed, get its fees in writing, then build its adapter to `/ingest/bars`.
4. Read-only broker balances.

**Code.** The bar endpoint, the relay and the Discord sender exist. Feed and broker adapters do not.

**Files.** `blackline/server.py`, `blackline/notify.py`, `.env.example`.

**Configuration.** Environment variables for secrets, `data.licensed_sources` for feeds.

**Tests.** For each one: disconnect it on purpose, and check that the desk suspends and tells you.

**Expected outcome.** Pulling any plug produces a warning, never a stale recommendation.

**Limitations.** Each connection adds a way to fail.

**Checklist.**
- [ ] Discord test alert received
- [ ] One broker file reconciled to the cent
- [ ] Feed disconnected on purpose and handled

## Phase 12: Paper trading and validation

**Objective.** Show that live behavior matches the backtest before money depends on it.

**Components.** The shadow desk, the journal, EVOLVE's experiments.

**Steps.**
1. Run the desk every session for at least 30 resolved plans on the chosen model. Expect weeks.
2. Trade the same plans on a simulator, and record every decision.
3. Compare shadow with backtest: `blackline shadow`.
4. Change nothing during the test. Afterwards, run at most one experiment at a time. The first is E-001, the minimum stop distance.

**Code.** `blackline shadow`, `blackline journal`, `blackline decide`.

**Files.** `var/shadow.db`, `agents/13-evolve.md` for the experiment form.

**Configuration.** Frozen for the whole test.

**Tests.** Live expectancy falls inside the backtest's 90% interval, slippage is no worse than assumed, and your discipline score averages 85 or more.

**Expected outcome.** A decision to go on, stop, or return to phase 9.

**Limitations.** Thirty plans show gross errors, not a proven edge. Simulator fills are kinder than real ones.

**Checklist.**
- [ ] 30 or more plans resolved
- [ ] Results inside the interval
- [ ] Discipline average 85 or more
- [ ] No unexplained data failure in the last 10 sessions

## Phase 13: Controlled production

**Objective.** Real money, smallest size, with written conditions for stopping.

**Components.** Everything above, with every checklist complete.

**Steps.**
1. Trade one micro contract on one model in one market.
2. Hold that size for 50 trades.
3. Review with ECHO each week.
4. Increase by one step only when the 50 trades have a positive expectancy, no rule breaks in the last 20, and drawdown inside the simulated range. Change `baseline_contracts` yourself.

**Code.** No new code. Orders stay manual.

**Files.** `config/founder.yaml` holds the size you authorized.

**Configuration.** Set `baseline_contracts` for your one market to 1 and the others to 0.

**Tests.** Each week: `blackline verify`, broker totals against the journal, and your account size and commissions checked each month.

**Expected outcome.** Slow, boring, measurable.

**Stop and go back to phase 12 if** drawdown passes the simulated 95th percentile, live expectancy falls below the backtest's interval after 30 trades, you break a hard rule twice in a week, or the journal and broker disagree.

**Limitations.** A positive sample of 50 can still be luck. Markets change, and a tested edge can disappear.

**Checklist.**
- [ ] Every earlier checklist complete
- [ ] Stop conditions written where you trade
- [ ] Baseline set to one micro
