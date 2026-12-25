from dataclasses import replace
from datetime import timedelta

import pytest

from blackline.risk import ClosedTrade, Exposure, drawdown_floor, evaluate, monitor

from conftest import NOW


def run(p, r, s, c, ev, now=NOW):
    return evaluate(p, r, s, c, events=ev, now=now)


def failed(d):
    return {c.name for c in d.failures}


def test_arithmetic_is_exact(plan, rules, state, cfg, green):
    d = run(plan, rules, state, cfg, green)
    # 20 pts = 80 ticks x $0.50 = $40, commission 2 x 0.62, slippage 2 sides x 2 ticks x $0.50
    assert d.numbers["risk_per_contract"] == {"stop": 40.0, "commission": 1.24, "slippage": 2.0, "total": 43.24}
    assert d.verdict == "APPROVE" and d.max_qty == 2
    assert d.numbers["approved_risk"] == 86.48
    assert d.numbers["gross_rr"] == 2.0 and d.numbers["net_rr"] < 2.0
    assert "reward-to-risk after costs" in {c.name for c in d.warnings}


def test_reduce_when_the_request_is_too_big(plan, rules, state, cfg, green):
    d = run(replace(plan, stop=24970.0, target=25060.0, qty=3), rules, state, cfg, green)
    assert (d.verdict, d.max_qty) == ("REDUCE", 2)     # 3 x $63.24 is over the $150 cap


def test_size_above_baseline_is_never_approved(plan, rules, state, cfg, green):
    d = run(replace(plan, stop=24995.0, target=25010.0, qty=9), rules, state, cfg, green)
    assert d.max_qty == 3 and "baseline" in d.numbers["binding_limit"]


def test_full_size_contract_is_rejected_with_a_micro_alternative(plan, rules, state, cfg, green):
    d = run(replace(plan, symbol="NQ", contract="NQH2027", qty=1), rules, state, cfg, green)
    assert d.verdict == "REJECT" and "MNQ" in d.alternative


@pytest.mark.parametrize("missing", ["rules", "state", "spec", "events", "commission", "unverified", "old_rules", "stale_state"])
def test_missing_information_rejects(missing, plan, rules, state, cfg, green):
    p, r, s, e = plan, rules, state, green
    if missing == "rules": r = None
    if missing == "state": s = None
    if missing == "spec": p = replace(p, symbol="CL")
    if missing == "events": e = None
    if missing == "commission": r = r.model_copy(update={"commission_per_side": {"MNQ": None}})
    if missing == "unverified": r = r.model_copy(update={"verified_on": None})
    if missing == "old_rules": r = r.model_copy(update={"verified_on": NOW.date() - timedelta(days=60)})
    if missing == "stale_state": s = replace(s, as_of=NOW - timedelta(minutes=20))
    d = run(p, r, s, cfg, e)
    assert d.verdict == "REJECT" and d.max_qty == 0


def test_daily_loss_budget_shrinks_and_profit_never_enlarges_it(plan, rules, state, cfg, green):
    cfg.risk.max_risk_per_trade_usd = None
    cfg.baseline_contracts["MNQ"] = 50
    big = replace(plan, qty=50)
    fresh = run(big, rules, state, cfg, green)
    assert fresh.max_qty == int(450 // 43.24)
    up = run(big, rules, replace(state, balance=50400, equity=50400, high_water_mark=50400, realized_today=400), cfg, green)
    assert up.max_qty == fresh.max_qty
    down = run(big, rules, replace(state, balance=49600, equity=49600, realized_today=-400), cfg, green)
    assert down.max_qty == 1 and down.numbers["budget"] == 50.0


def test_open_and_pending_risk_count(plan, rules, state, cfg, green):
    pos = Exposure("MES", 1, 2, 6000.0, 5990.0, "th1")
    d = run(plan, rules, replace(state, open_positions=(pos,)), cfg, green)
    # 2 x (40 ticks x $1.25 + 1.24 + 2.50) = $107.48 already at risk in the same thesis
    assert d.numbers["open_risk"] == 107.48 and d.verdict == "REJECT"
    naked = replace(pos, stop=None)
    assert "open risk measurable" in failed(run(plan, rules, replace(state, open_positions=(naked,)), cfg, green))


def test_one_thesis_and_no_opposing_index_trade(plan, rules, state, cfg, green):
    other = Exposure("MES", -1, 1, 6000.0, 6005.0, "other")
    assert {"one thesis at a time", "no opposing position"} <= failed(run(plan, rules, replace(state, pending_entries=(other,)), cfg, green))


def test_behavioral_limits(plan, rules, state, cfg, green):
    t = lambda mins, pnl, grade="", risk=86.48: ClosedTrade(NOW - timedelta(minutes=mins), pnl, risk, grade, "new_york")
    assert "cooldown after a loss" in failed(run(plan, rules, replace(state, trades_today=(t(3, -86),), realized_today=-86), cfg, green))
    assert "cooldown after a loss" not in failed(run(plan, rules, replace(state, trades_today=(t(6, -86),), realized_today=-86), cfg, green))
    assert "trades this session" in failed(run(plan, rules, replace(state, trades_today=(t(9, 10), t(8, 10), t(7, 10))), cfg, green))
    assert "stop after an A+ win" in failed(run(plan, rules, replace(state, trades_today=(t(9, 170, "A+"),)), cfg, green))
    small = run(replace(plan, qty=2), rules, replace(state, trades_today=(t(9, -45, risk=45.0),), realized_today=-45), cfg, green)
    assert small.verdict == "REDUCE" and small.max_qty == 1  # no size-up after a loss


def test_windows_events_and_bad_plans(plan, rules, state, cfg, green):
    late = NOW.replace(hour=12, minute=30)
    assert "entry window" in failed(run(plan, rules, replace(state, as_of=late), cfg, green, late))
    assert "stop and target on the correct side" in failed(run(replace(plan, stop=25010.0), rules, state, cfg, green))
    assert "reward-to-risk" in failed(run(replace(plan, target=25030.0), rules, state, cfg, green))
    assert "prices on tick" in failed(run(replace(plan, entry=25000.1), rules, state, cfg, green))
    assert "contract month" in failed(run(replace(plan, contract="MNQZ2026"), rules, state, cfg, green))
    assert run(replace(plan, entry=float("nan")), rules, state, cfg, green).verdict == "REJECT"


def test_drawdown_types(rules, state):
    s = replace(state, balance=51000, equity=51500, high_water_mark=51200)
    dd = lambda **k: drawdown_floor(rules.model_copy(update={"drawdown": rules.drawdown.model_copy(update=k)}), s)
    assert dd(locks_at=None) == 49500                          # open profit moves an intraday trail
    assert dd(type="trailing_eod", locks_at=None) == 49200
    assert dd(type="static") == 48000
    s = replace(state, equity=53000, high_water_mark=53000)
    assert drawdown_floor(rules, s) == 50000                   # locked


def test_drawdown_can_bind_before_the_daily_limit(plan, rules, state, cfg, green):
    d = run(plan, rules, replace(state, balance=48050, equity=48050), cfg, green)
    assert d.max_qty == 1 and d.numbers["binding_limit"] == "drawdown remaining"


def test_monitor_reports_but_never_claims_to_close(rules, state, cfg):
    s = replace(state, equity=49540, open_positions=(Exposure("MNQ", 1, 2, 25000.0, None, "x"),))
    out = monitor(rules, s, cfg, NOW)
    assert any("You need to flatten" in a for a in out["alerts"]) and any("No stop" in a for a in out["alerts"])


def test_the_same_trade_is_allowed_after_a_loss_but_a_bigger_one_is_not(plan, rules, state, cfg, green):
    from datetime import timedelta
    from blackline.risk import ClosedTrade
    lost = ClosedTrade(NOW - timedelta(minutes=15), -43.0, 40.0, session="new_york")      # one MNQ, 20 points
    hurt = replace(state, balance=49957, equity=49957, realized_today=-43.0, trades_today=(lost,))
    d = evaluate(plan, rules, hurt, cfg, events=green, now=NOW)
    assert d.verdict == "REDUCE" and d.max_qty == 1, d.as_dict()
