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

## Mail between agents

An agent's report goes to the agents named beside it in `config/os.yaml`, and to nobody else. Mail is information, never an instruction: no report can start a job, change a limit or move a plan. ATLAS puts the newest report of each agent into the briefing and the session close, and names every agent that did not report.

## Requests from you

| State | Meaning | What moves it on |
|---|---|---|
| WAITING | Code could not answer | Claude Code, Claude in the page, or you take it back |
| ANSWERED | Claude answered and you have not read it | you |
| DONE | Code answered, or you read the answer | "Not what I asked" sends it back to WAITING |
| DROPPED | You took it back | nothing |

A failed call to Claude is shown on the request and not repeated by itself, because each call costs money.

## Escalation to you

Only these produce an alert: a QUALIFIED plan, an ARMED plan with an open conflict, a rejection caused by a critical objection, bars that stop, an event status that starts or ends a block during a session, a loss limit that is close or reached, a cooldown, a parked job, and anything that still blocks entries at 19:30 or 09:20. Alerts about limits name the limit and leave out the amounts. Each is sent once. A failed send of a desk alert is tried again on the next cycle.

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
| An agent's job crashes | Tried three times. The others carry on, and those who need its report wait for it | `test_an_error_is_retried_and_those_who_wait_for_it_wait` |
| A job keeps crashing | Parked after three failures in a row, and you are told | `test_a_job_that_keeps_failing_is_parked_and_the_others_go_on` |
| Computer sleeps or the server stops | On return, late jobs that are still useful run once and the rest are listed as missed | `test_what_was_missed_is_listed_and_a_late_job_still_runs` |
| Bars stop during a session | You are told within a minute or so of the limit, and open plans expire on the clock | `test_a_dead_feed_is_noticed_and_its_plan_expires` |
| An agent reaches beyond its permissions | Refused and recorded, not retried | `test_permissions_are_enforced_when_the_job_runs` |
| The desk is started twice | The second window only shows the agents | `test_the_agents_start_and_stop_with_the_server` |
| A bot cannot answer your request | It says so and waits. Nothing is made up | `test_hard_work_waits_openly_until_claude_code_answers_it` |
| A trade idea lacks a price | FORTRESS asks for it and records nothing | `test_a_missing_or_double_price_is_asked_for_and_never_filled_in` |
| Claude fails on a request | Shown once, tried again only when you ask | `test_a_failed_call_is_shown_and_not_paid_for_again` |
| Database cannot be written | The command or request fails with an error and nothing is approved. **Not tested** | none |

## Rhythm

The operating system keeps the rhythm. [SCHEDULE.md](SCHEDULE.md) has every job and time.

| Cadence | Who | Output |
|---|---|---|
| Before each session | SENTINEL, ORACLE, SPECTRE, COMPASS, GHOST, FORTRESS, TITAN, then ATLAS | what needs you, then one briefing |
| Each closed 5M bar | SCOUT, FORTRESS, council | plans |
| After each trade you log | FORTRESS, TITAN | new limits, cooldown |
| After each session | SCOUT, REAPER, ECHO, TITAN, then ATLAS | setups and outcomes, tally, process score, one improvement |
| Friday and Sunday | ECHO, QUANT, EVOLVE, SENTINEL, TITAN | the week's result, evidence so far, at most one thing to test, next week's events |
| Month end | FORTRESS, ECHO | account size, commissions and specifications to recheck, the month beside the goal |
