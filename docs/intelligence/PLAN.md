# BLACKLINE Intelligence 2.0: implementation plan

For Lou Rivera. State of the build on 28 December 2026.

![The War Room, round five](images/floor.jpg)

More pictures: [cross-examination](images/debate.jpg), [decision board](images/board.jpg), [playbook](images/playbook.jpg), [phone](images/phone.jpg).

## Where it stands

The War Room runs on your own strategies. A setup exists only when one of your rules fires, and the desks argue about it. Prices can come from a TradingView alert, from files or from the simulator. On four years of real Dow prices none of your strategies is proven after costs, and neither are the specialists' own ideas. MNQ, the market you trade, still needs the long test. It cannot place orders: there is no order table, order route or broker connection.

| Part | State |
|---|---|
| Four desks of 11, five-round War Room, REAPER and ATLAS | Built and tested |
| Playbook: ORB Odds on the board, an Asia draft and iFVG on paper | Built. Takes the same trades as your Strategy Lab |
| TradingView webhook for bars and for your own scripts' signals | Built and tested with simulated deliveries. Not yet used with a real alert |
| Setup discovery kept apart from risk advice | Built and tested |
| Economic council, threat index, historical archive | Built on public figures collected on 27 December 2026. They do not refresh by themselves |
| Agent league with walk-forward test | Built. Run on real prices for YM only |
| Trading floor, decision board and seven other views | Built |
| Database, audit log and founder approvals | Built. Start with the server |
| Schedule | Built, off. Debates, council briefings and reconciliation can run. The other jobs are logged as `BY HAND` |
| Language model layer | Built, off. Not yet called with real credentials |
| Live futures prices | Ready. Needs the server deployed and an alert created |
| Order execution | Not built |

## How a War Room runs

1. **Independent analysis.** Ten specialists per desk each write a full report from closed bars only. Each report is sealed with SHA-256 before anyone sees another. An agent whose side has no case must say `UNSUPPORTED`.
2. **Presentations.** The hall reads out the supported cases.
3. **Cross-examination.** Opponents ask questions computed from the same bars. Answers are `ANSWERED`, `CONCEDED` or `UNRESOLVED`.
4. **Director assessment.** Your playbook is read out only after every report is sealed. The director then says whether the desk agrees with a rule that fired. A desk that disagrees cannot block it. A fact counts once however many agents cite it. The second fact in a family counts half, the third a quarter. Support needs strength 40, a lead of 10 and two independent families. Headcount is shown and never used.
5. **Cross-market comparison.** ATLAS puts the market you trade first and calls the rest research. REAPER, which sealed its own view first, attacks each setup and quotes the strategy's real record.

The league test still lets the specialists' own ideas compete, because that is what it measures.

Overruled opinions are kept and scored like the winners.

## Output A and output B

Discovery code never imports the risk module, and a test enforces it. FORTRESS reads a finished setup and reports size, dollars at risk and broken limits. It cannot hide, change or rank a setup. You decide whether to accept the exposure.

## The playbook

| Strategy | Status | Where the rule comes from |
|---|---|---|
| ORB Odds | On the board, New York | 2027 Trading Rulebook, section 2, and your Strategy Lab code |
| Asia range | Draft, on paper | 2027 Trading Rulebook, section 2.2. The rulebook gives no entry, stop or targets, so these are borrowed from ORB Odds until you confirm them |
| iFVG retest | On paper | iFVG Rules & Playbook, version 3. Your 2027 rulebook gives New York to ORB Odds alone |
| Any name you choose | Draft, on paper | Signals from your own TradingView script |

You put a strategy on or off the board, and each change is logged. Paper strategies are scored the same way and never reach the decision.

## What the tests showed

### Your strategies on real Dow prices

MYM, 11 January 2022 to 12 December 2025. Average result per trade in multiples of the amount risked. Costs are commission and one tick of slippage each way.

| Strategy | Trades | Before costs | After costs | 90% range after costs |
|---|---|---|---|---|
| ORB Odds | 751 | +0.05 | −0.02 | −0.09 to +0.04 |
| Asia range, draft | 455 | −0.10 | −0.27 | −0.34 to −0.20 |
| iFVG retest | 794 | 0.00 | −0.18 | −0.26 to −0.10 |
| iFVG on the inversion close | 971 | +0.02 | −0.08 | −0.150 to −0.003 |

- ORB Odds is not proven either way. The other three lose after costs.
- The desk's opinion did not help. ORB Odds trades it agreed with averaged −0.03, the rest −0.02. So it advises and has no veto.
- The best slice of ORB Odds was grade A (+0.02, range −0.05 to +0.10). It was found after the fact among many slices, so do not act on it.
- MNQ, MES and MGC were checked on 28 to 43 days in 2026 with 3 to 48 trades per strategy. That is too few to conclude anything.

### The specialists' own ideas on real Dow prices

MYM, 11 January 2022 to 12 December 2025: 1,015 trading days, 9,124 War Rooms. Average result per trade in multiples of the amount risked. Ranges resample whole weeks.

| Way of choosing | Trades | Before costs | After costs | 90% range |
|---|---|---|---|---|
| Full organization | 285 | −0.01 | −0.11 | −0.24 to +0.02 |
| Without REAPER | 733 | −0.03 | −0.21 | −0.30 to −0.13 |
| Shared facts counted twice | 1,016 | −0.03 | −0.27 | −0.34 to −0.19 |
| Majority vote | 1,209 | −0.04 | −0.31 | −0.38 to −0.24 |
| One bull and one bear | 693 | −0.05 | −0.27 | −0.36 to −0.17 |
| Best single setup, no debate | 1,736 | −0.03 | −0.31 | −0.38 to −0.25 |
| Coin flip | 9,124 | | −0.17 | −0.19 to −0.16 |

- **Stage 2's gate is not met for YM.** Before costs every method comes out near zero, so the setups did not predict direction.
- The full organization lost least because it skips trades with small stops, where costs weigh most. Its lead over a coin flip could still be luck (range −0.07 to +0.19).
- By year it made −0.23, −0.10, +0.04 and +0.13. The last two rest on 34 and 44 trades, which is too few to call an improvement.
- No agent made money after costs. APOLLO, PHOENIX, ORION, VIPER and ECLIPSE meet the rule for a retirement review, and KRAKEN for retraining. Each waits for your approval.
- FALCON and COBRA made no trades, because these bars have no buy and sell volume. Checks against NQ and ES were off, because only one market was loaded.
- Separate code re-scored the same 285 trades on 1-minute prices: 272 were identical, and the average was −0.110 against −0.107.
- The 12 months after 12 December 2025 were not tested. They are kept to check any later change on prices it has never seen.

### Simulated prices

Average result per trade in multiples of the amount risked, after costs. Twelve simulated tapes of 80 days each.

| Way of choosing | No edge in the prices | Trend planted in the prices |
|---|---|---|
| Full organization | −0.152 | −0.010 |
| Without REAPER | −0.262 | −0.141 |
| Shared facts counted twice | −0.288 | −0.169 |
| Majority vote | −0.318 | −0.176 |
| One bull and one bear | −0.295 | −0.341 |
| Best single setup, no debate | −0.304 | −0.297 |
| Coin flip | −0.128 | −0.031 |

- Counting evidence once and REAPER's challenge each cut losses against the simpler versions.
- The full organization did about as well as a coin flip. That is what should happen when prices hold no edge. It also means nothing here is proof that the methods make money.

| Research test | Result |
|---|---|
| Market stress score, seven S&P 500 falls of 15% or more since 2007 | Caught 4, half a day of notice at the median, no false alarms. It confirms damage and does not warn |
| Volatility index alone, same events | Caught 7, 39 days, 20 false alarms |
| S&P 500 below its 200-day average, same events | Caught 7, 28 days, 11 false alarms |
| MIRROR analogs over 318 months | 4.7% more error than the plain average. No reliable comparison |

The 0 to 100 threat index combines more inputs than the market stress score. Those inputs have no long history here, so the index itself is **not backtested**. It is experimental and not a probability.

## Stages

Each stage needs your approval. A stage that misses its gate stops there.

| Stage | Work | Gate |
|---|---|---|
| 1. Engine (done) | Desks, debate, league, archive | All tests pass. No edge appears on control prices |
| 2. Your bars (YM done, gate not met) | Run ORB Odds and your new strategy on several years of MNQ | Six months or more of history. A strategy makes money after costs with a 90% range above zero |
| 3. Shadow running | Deploy the server, connect TradingView, turn on `INTEL_SCHEDULE`, and let your rules fire without trading | 60 trading days. 100 or more scored signals per strategy. Audit log intact |
| 4. Economic data | Official feeds with first-release vintages and a consensus source | 30 scored forecasts. Error below the naive forecast |
| 5. Prune | Retire or retrain agents that add nothing | Removing an agent must not lower the result of its desk |
| 6. Your use | You read the board and decide by hand | Your decision, reviewed monthly |

Test before adding any role: run the league with and without it. Keep it only if decisions improve.

## Agent league rules

- Fewer than 30 trades is `INSUFFICIENT` and fewer than 100 is `PRELIMINARY`.
- A recommendation uses the 90% range, never the average alone, so a short winning run cannot promote anyone.
- Signal count and agreement with a director earn nothing. The minority's record is tracked beside the director's.
- Every change to an agent waits for your approval, which is logged. Nothing changes by itself.

## Schedule, New York time

| Time | Job | What the scheduler does |
|---|---|---|
| Sunday 18:00 | Weekly outlook | Council figures |
| 06:00 | Overnight intelligence | By hand |
| 08:00 | Economic council briefing | Council figures |
| 09:00 | Desk preparation | By hand |
| 09:45 | Opening range review | By hand |
| 09:50 | New York War Room | Runs, if bars are connected |
| 10:00 | Opportunity review | Runs, if bars are connected |
| 12:00 | Session review | By hand |
| 16:30 | Reconciliation | Scores the day and re-checks seals |
| 19:00 | Asia preparation | Council figures |
| 19:45 | Asia War Room | Runs, if bars are connected |
| 20:00 | Opportunity review | Runs, if bars are connected |
| 23:00 | Session review | By hand |

A job with no data is logged as `NO DATA`. A missed job is not filled in later. London is research only. Holidays are calculated by rule, so check them against the CME Group calendar.

## Cost

- Forty reports and the full debate take about 11 milliseconds of ordinary computing and no model calls.
- The optional model layer answers one question for one agent when you ask. A question costs about 25 cents at most, usually far less. The server stops at `INTEL_AI_DAILY_USD`, $2 by default, and logs every call.

## Data still needed

| Data | Why | State |
|---|---|---|
| Five-minute futures bars | Every desk | TradingView webhook built, not yet connected. Buy and sell volume is estimated from one-minute candles |
| Economic calendar and consensus | Surprise size, no-trade windows | Not connected. Four release dates entered by hand |
| First-release vintages | Honest forecast history | Not connected. Current values may include later revisions |
| Order book depth | PHOENIX and VIPER | Not connected |
| Options, dealer positioning, open interest | COBRA and RADAR | Not connected |
| Geopolitical risk index | BLACKSWAN | Not connected. That category has no score |
| News | SENTINEL | Not connected |

## Other documents

[Roles](AGENTS.md) · [Skills](SKILLS.md) · [Tools and feeds](TOOLS.md) · [Recipes](RECIPES.md) · [Database](DATABASE.md) · [Dashboard](DASHBOARD.md) · [Message formats](../../intel/schemas)
