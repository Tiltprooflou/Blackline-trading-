# Communication and decision protocols

## States

| State | Meaning | What moves it on |
|---|---|---|
| MONITOR | A setup is on record but cannot qualify now: its score is between 70 and your minimum, an event or a volatility halt blocks entries, or data is suspended | `blackline resolve`, or time |
| PREPARING | A required report or the risk decision is missing | the missing report |
| ARMED | Passed every hard rule and the score, with a significant conflict open | evidence, through `blackline resolve` |
| QUALIFIED | Passed every test. You decide | you, a new objection, or time |
| REJECTED | Failed a hard rule, a critical objection or the score floor of 70. Final | nothing |
| INVALIDATED | A 5M bar closed beyond the stop | nothing |
| EXPIRED | The entry window passed | nothing |
| NO TRADE | The floor as a whole: outside a session, or no usable data | time |

A new price is a new plan. Nobody can adjust a rejected plan until it passes.

## Order of authority

Checked in this order. The first failure decides.

1. Data is fresh, licensed and complete. Otherwise MONITOR.
2. No event blackout, no volatility or liquidity halt, and you confirmed today's calendar. Otherwise MONITOR.
3. The plan obeys its own rules: stop distance, room to target. Otherwise REJECTED.
4. FORTRESS accepts it, perhaps at a smaller size. Otherwise REJECTED.
5. No critical objection. Otherwise REJECTED.
6. No missing report. Otherwise PREPARING.
7. The score reaches your minimum of 80, or 85 when the regime is unclear. Under 70 is REJECTED, between is MONITOR.
8. No open significant conflict. Otherwise ARMED.

## A council round

- Six seats: ORACLE, SENTINEL, COMPASS, SPECTRE, GHOST, REAPER.
- Each report is sealed with a hash. Nobody can read one until all are in, and none can be changed afterwards.
- Every report must state direction, evidence confidence, evidence for, evidence against, data age, what would prove it wrong, a recommendation and an objection level.
- A report that arrives late or cannot be read counts as missing, and a missing report holds the trade at PREPARING.
- When both the rules and a model report for one agent, the more cautious one counts.
- Numbers in a model's report that are not in its evidence are marked as unverified.

## Disagreement

| Objection | Effect | How it ends |
|---|---|---|
| none, minor | shown to you | |
| insufficient evidence | shown to you as a gap | supply the data |
| significant, or any agent reading the opposite direction | ARMED | evidence in a full sentence, then every rule runs again |
| critical | REJECTED | never |

ATLAS reports a conflict. It does not settle one by counting agents.

**Example.** SPECTRE supports a long after an Asia low sweep. COMPASS reports that ES made a lower low while NQ did not, and calls it significant. The plan stays ARMED. If ES then reclaims its own low, `blackline resolve PLAN COMPASS:objection "ES closed back above its Asia low at 10:15"` runs every rule again with fresh risk and events. If the entry bar has passed by then, the plan is EXPIRED. That is correct: a late answer is not permission to chase.

## Escalation to you

Only these produce an alert: a QUALIFIED plan, an ARMED plan with an open conflict, a rejection caused by a critical objection, a feed failure, and a loss limit that is close or reached. Alerts about limits name the limit and leave out the amounts. Each is sent once. A failed send is tried again on the next cycle.

## When something breaks

| Failure | What the desk does | Proven by |
|---|---|---|
| Stale bars, disconnected feed | Suspends that market, alerts once | `test_stale_feed_suspends_every_recommendation` |
| Duplicate alert | One plan per market, bar, model and side | `test_same_bar_twice_does_not_alert_twice` |
| Wrong contract or rollover | Rejects a month that is not the front month | `test_front_month_and_roll` |
| Time zone or clock change | One clock in New York time, trade date at 18:00 | `test_tokyo_open_moves_with_us_daylight_saving` |
| Holiday, early close | Blocks. Unconfirmed holidays count as restricted | `test_sessions_and_market_hours` |
| Missing economic event | Blocks until you confirm the day's calendar | `test_unreviewed_calendar_blocks` |
| You took a trade and did not log it | Marked taken: every other trade is rejected until you log it. Not marked: the desk cannot know | `test_an_unlogged_position_blocks_other_trades_and_uses_up_risk` |
| A trade logged twice or with a typing slip | The same entry counts once. A stop on the wrong side, a far-off price or a future time is refused | `test_slips_are_refused_and_nothing_is_recorded` |
| Account size raised to get out of a red week | The bigger size waits for the next week | `test_a_bigger_account_size_cannot_be_used_to_get_out_of_a_red_week` |
| Wrong size | Computes the size itself, never above your baseline | `test_size_above_baseline_is_never_approved` |
| Agents conflict | ARMED until evidence settles it | `test_significant_objection_arms_until_evidence_settles_it` |
| Unexpected volatility | Suspends the market while bars run 2.5 times their usual range, or volume is under 40% of usual. For news, you or SENTINEL raise RED with `blackline disruption "..."` | `test_every_block` |
| Model invents a number | Marked unverified, and it could never change a limit | `test_invented_numbers_are_marked_and_objections_kept` |
| Model is slow or down | Counts as missing, plan is held | `test_a_missing_language_model_report_holds_the_trade` |
| Record altered | `blackline verify` and the System page report it | `test_ledger_detects_tampering` |
| Database cannot be written | The command or request fails with an error and nothing is approved. **Not tested** | none |

## Rhythm

| Cadence | Who | Output |
|---|---|---|
| Before each session | SENTINEL, ORACLE, TITAN | calendar, outlook, readiness |
| Each closed 5M bar in a session | SCOUT, FORTRESS, council | plans |
| After the last trade | ECHO, TITAN | trade review, process score, one improvement |
| Weekly | ECHO, EVOLVE | performance by model and session, one proposed experiment |
| Monthly | QUANT, FORTRESS | shadow review, account size and commissions checked, contract specifications checked again |
