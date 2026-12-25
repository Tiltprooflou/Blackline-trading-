from dataclasses import replace
from datetime import timedelta

import pytest
from pydantic import ValidationError

from blackline.config import Risk
from blackline.risk import Account, ClosedTrade, Exposure, evaluate, limits, monitor, widest_stops

from conftest import NOW


def run(p, a, c, ev, now=NOW):
    return evaluate(p, a, c, events=ev, now=now)


def failed(d):
    return {c.name for c in d.failures}


def closed(mins, pnl, risk=86.48, grade="", session="new_york", days=0):
    return ClosedTrade(NOW - timedelta(days=days, minutes=mins), pnl, risk, grade, session)


def log(a, *ts):
    return replace(a, trades=ts)


# ---- limits follow the account size -------------------------------------------------------------------
@pytest.mark.parametrize("size, trade, day, week", [(10_000, 50, 150, 300), (25_000, 125, 375, 750), (30_000, 150, 450, 900), (150_000, 750, 2250, 4500)])
def test_limits_are_a_share_of_the_account(size, trade, day, week, cfg):
    x = limits(size, cfg)
    assert (x.per_trade, x.daily, x.weekly) == (trade, day, week)


def test_the_same_trade_gets_a_size_that_fits_the_account(plan, cfg, green):
    size = lambda n: (d := run(replace(plan, qty=3), Account(n), cfg, green)).verdict + str(d.max_qty)
    assert [size(n) for n in (5_000, 10_000, 20_000, 30_000)] == ["REJECT0", "REDUCE1", "REDUCE2", "APPROVE3"]     # $43.24 a contract


def test_widest_stop_is_exactly_what_the_engine_allows(plan, cfg, green):
    w = widest_stops(10_000, cfg)["MNQ"]
    asia = NOW.replace(hour=20, minute=30)
    go = lambda dist: run(replace(plan, stop=25000 - dist, target=25000 + 2 * dist, qty=1), Account(10_000), cfg, green, asia)
    assert "size fits every limit" not in failed(go(w)) and "size fits every limit" in failed(go(w + 0.25))


def test_a_slipped_decimal_point_in_the_limits_is_refused(cfg):
    good = cfg.risk.model_dump()
    for bad in ({"risk_per_trade_pct": 5}, {"daily_loss_pct": 15}, {"risk_per_trade_pct": 2, "daily_loss_pct": 1}, {"weekly_stop_after_daily_limits": 0}):
        with pytest.raises(ValidationError):
            Risk.model_validate(good | bad)


# ---- one decision ---------------------------------------------------------------------------------------
def test_arithmetic_is_exact(plan, acct, cfg, green):
    d = run(plan, acct, cfg, green)
    # 20 pts = 80 ticks x $0.50 = $40, commission 2 x 0.62, slippage 2 sides x 2 ticks x $0.50
    assert d.numbers["risk_per_contract"] == {"stop": 40.0, "commission": 1.24, "slippage": 2.0, "total": 43.24}
    assert d.verdict == "APPROVE" and d.max_qty == 2
    assert d.numbers["approved_risk"] == 86.48 and d.numbers["full_losses_left"] == {"today": 5, "this week": 10}
    assert d.numbers["gross_rr"] == 2.0 and d.numbers["net_rr"] < 2.0
    assert "reward-to-risk after costs" in {c.name for c in d.warnings}


def test_reduce_when_the_request_is_too_big(plan, acct, cfg, green):
    d = run(replace(plan, stop=24970.0, target=25060.0, qty=3), acct, cfg, green)
    assert (d.verdict, d.max_qty) == ("REDUCE", 2)     # 3 x $63.24 is over the $150 limit


def test_size_above_baseline_is_never_approved(plan, cfg, green):
    d = run(replace(plan, stop=24995.0, target=25010.0, qty=9), Account(1_000_000), cfg, green)
    assert d.max_qty == 3 and "baseline" in d.numbers["binding_limit"]


def test_full_size_contract_is_rejected_with_a_micro_alternative(plan, acct, cfg, green):
    d = run(replace(plan, symbol="NQ", contract="NQH2027", qty=1), acct, cfg, green)
    assert d.verdict == "REJECT" and "MNQ" in d.alternative


@pytest.mark.parametrize("missing", ["account", "spec", "events", "commission"])
def test_missing_information_rejects(missing, plan, acct, cfg, green):
    p, a, e = plan, acct, green
    if missing == "account": a = None
    if missing == "spec": p = replace(p, symbol="CL")
    if missing == "events": e = None
    if missing == "commission": del cfg.costs.commission_per_side["MNQ"]
    d = run(p, a, cfg, e)
    assert d.verdict == "REJECT" and d.max_qty == 0


def test_assumed_costs_are_flagged_until_confirmed(plan, acct, cfg, green):
    warned = lambda: "commission confirmed" in {c.name for c in run(plan, acct, cfg, green).warnings}
    assert warned()
    cfg.costs.confirmed = True
    assert not warned()


def test_windows_events_and_bad_plans(plan, acct, cfg, green):
    assert "entry window" in failed(run(plan, acct, cfg, green, NOW.replace(hour=12, minute=30)))
    assert "stop and target on the correct side" in failed(run(replace(plan, stop=25010.0), acct, cfg, green))
    assert "reward-to-risk" in failed(run(replace(plan, target=25030.0), acct, cfg, green))
    assert "prices on tick" in failed(run(replace(plan, entry=25000.1), acct, cfg, green))
    assert "contract month" in failed(run(replace(plan, contract="MNQZ2026"), acct, cfg, green))
    assert run(replace(plan, entry=float("nan")), acct, cfg, green).verdict == "REJECT"


# ---- the day and the week -------------------------------------------------------------------------------
def test_daily_budget_shrinks_and_profit_never_enlarges_it(plan, acct, cfg, green):
    cfg.baseline_contracts["MNQ"] = 50
    cfg.risk.risk_per_trade_pct = 1.5                   # so that only the day binds
    big = replace(plan, qty=50)
    fresh = run(big, acct, cfg, green)
    assert fresh.max_qty == int(450 // 43.24)
    assert run(big, log(acct, closed(30, 400)), cfg, green).max_qty == fresh.max_qty
    down = run(big, log(acct, closed(30, -400, risk=5000)), cfg, green)
    assert down.max_qty == 1 and down.numbers["budget"] == 50.0 and down.numbers["binding_limit"] == "daily loss left"


def test_daily_limit_stops_the_trade_date_and_resets_at_six(plan, acct, cfg, green):
    spent = log(acct, closed(60, -300, risk=300), closed(30, -150, risk=150))
    assert "daily loss limit" in failed(run(plan, spent, cfg, green))
    one_short = log(acct, closed(60, -300, risk=300), closed(30, -149.99, risk=150))
    assert "daily loss limit" not in failed(run(plan, one_short, cfg, green))
    evening = NOW.replace(hour=20, minute=30)           # after 18:00 a new trade date has begun
    assert not {"daily loss limit", "weekly loss limit"} & failed(run(plan, spent, cfg, green, evening))


def test_losing_two_daily_limits_stops_the_week(plan, acct, cfg, green):
    two_days = log(acct, closed(0, -450, days=1), closed(30, -450))
    assert {"daily loss limit", "weekly loss limit"} <= failed(run(plan, two_days, cfg, green))
    wednesday = NOW + timedelta(days=1)
    assert "daily loss limit" not in failed(run(plan, two_days, cfg, green, wednesday)) and "weekly loss limit" in failed(run(plan, two_days, cfg, green, wednesday))
    sunday = NOW.replace(day=17, hour=20, minute=30)    # the next trade week opened at 18:00
    assert "weekly loss limit" not in failed(run(plan, two_days, cfg, green, sunday))


def test_the_week_can_bind_before_the_day(plan, acct, cfg, green):
    d = run(replace(plan, qty=3), log(acct, closed(0, -850, days=1)), cfg, green)
    assert d.max_qty == 1 and d.numbers["binding_limit"] == "weekly loss left" and d.numbers["budget"] == 50.0


# ---- the four hard rules ----------------------------------------------------------------------------------
def test_three_trades_a_session(plan, acct, cfg, green):
    three = log(acct, closed(30, 10), closed(20, 10), closed(10, 10))
    assert "trades this session" in failed(run(plan, three, cfg, green))
    assert "trades this session" not in failed(run(plan, log(acct, closed(30, 10, session="asia"), closed(20, 10), closed(10, 10)), cfg, green))


def test_five_minute_cooldown_after_a_loss_only(plan, acct, cfg, green):
    hot = lambda *ts: "cooldown after a loss" in failed(run(plan, log(acct, *ts), cfg, green))
    assert hot(closed(4.9, -86)) and not hot(closed(5, -86)) and not hot(closed(1, 86))
    assert hot(closed(4, -86), closed(1, 20))           # a quick win does not cancel it


def test_an_a_plus_winner_ends_the_trade_date(plan, acct, cfg, green):
    done = lambda t: "stop after an A+ win" in failed(run(plan, log(acct, t), cfg, green))
    assert done(closed(60, 170, grade="A+")) and not done(closed(60, -80, grade="A+")) and not done(closed(60, 170, grade="A"))
    assert not done(closed(0, 170, grade="A+", days=1))


def test_no_size_up_after_a_loss(plan, acct, cfg, green):
    one_lot = closed(9, -43.24, risk=40.0)
    d = run(plan, log(acct, one_lot), cfg, green)
    assert d.verdict == "REDUCE" and d.max_qty == 1     # the same trade again is fine, a bigger one is not
    # It also holds when earlier wins keep the day green, and until the day is green again.
    assert run(plan, log(acct, closed(60, 400), one_lot), cfg, green).max_qty == 1
    assert run(plan, log(acct, closed(60, -200, risk=150), closed(9, 20, risk=40.0)), cfg, green).max_qty == 1
    assert run(plan, log(acct, one_lot, closed(7, 100, risk=40.0)), cfg, green).max_qty == 2
    # Without a stop on record, the loss itself is the ceiling.
    assert run(plan, log(acct, closed(9, -45, risk=0)), cfg, green).max_qty == 1


# ---- positions marked taken ----------------------------------------------------------------------------------
def test_an_unlogged_position_blocks_other_trades_and_uses_up_risk(plan, acct, cfg, green):
    mine = replace(acct, open_positions=(Exposure("MES", 1, 2, 6000.0, 5990.0, "th1"),))
    d = run(plan, mine, cfg, green)
    # 2 x (40 ticks x $1.25 + 1.24 + 2.50) = $107.48 already at risk in the same thesis
    assert d.numbers["open_risk"] == 107.48 and d.verdict == "REJECT"
    other = replace(acct, open_positions=(Exposure("MES", -1, 1, 6000.0, 6005.0, "plan-9"),))
    d = run(plan, other, cfg, green)
    assert {"one thesis at a time", "no opposing position"} <= failed(d) and "plan-9 is marked taken with no result logged" in " ".join(c.detail for c in d.failures)
    naked = replace(acct, open_positions=(Exposure("MES", 1, 1, 6000.0, None, "th1"),))
    assert "open risk measurable" in failed(run(plan, naked, cfg, green))
    m = monitor(other, cfg, NOW)
    assert m["stops"] == ["One thesis at a time: log the result of plan-9 first"] and m["day_left"] == 450 - m["open_risk"] < 450


def test_monitor_shows_what_is_left_and_why_you_are_stopped(acct, cfg):
    calm = monitor(acct, cfg, NOW)
    assert (calm["day_left"], calm["week_left"], calm["next_trade_max"], calm["stops"], calm["alerts"]) == (450, 900, 150, [], [])
    m = monitor(log(acct, closed(60, -300, risk=300), closed(3, -40, risk=40)), cfg, NOW)
    assert (m["day_pnl"], m["day_left"], m["session_trades"], m["cooldown_left_min"], m["next_trade_max"]) == (-340, 110, 2, 2.0, 40)
    assert ["Cooldown" in x for x in m["stops"]] == [True] and "75% of the daily" in m["alerts"][0]
    assert monitor(log(acct, closed(60, -500, risk=300)), cfg, NOW)["day_left"] == 0
