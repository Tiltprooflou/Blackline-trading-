from dataclasses import replace
from datetime import date, timedelta

import numpy as np
import pandas as pd
import pytest

from blackline import backtest as bt, data
from blackline.config import founder, scoring
from blackline.contracts import spec
from blackline.features import Ctx
from blackline.ledger import Ledger
from blackline.setups import Candidate
from blackline.shadow import Shadow


def ctx_of(rows, start="2027-01-12 10:00"):
    idx = pd.date_range(start, periods=len(rows), freq="5min", tz="America/New_York")
    return Ctx(pd.DataFrame(rows, columns=["open", "high", "low", "close", "volume"], index=idx).astype(float), spec("ES"))


def plan(**k):
    return Candidate(**dict(model="M1", side=1, bar=0, entry_type="market", entry=100.0, stop=98.0, target=104.0, target_basis="t", expiry=1, invalidation="x") | k)


B = (100, 100.5, 99.5, 100, 10)


def test_fill_rules_are_conservative():
    f = bt.play(ctx_of([B, (100, 105, 97, 104, 10)]), plan(), 1)
    assert f.reason == "stop" and f.exit == 97.75                       # both touched: stop first, plus slippage
    f = bt.play(ctx_of([B, (100, 104, 99, 103, 10), (103, 103.5, 102, 103, 10)]), plan(), 1)
    assert f.status == "open"                                           # target only touched, not traded through
    f = bt.play(ctx_of([B, (100, 104.25, 99, 104, 10)]), plan(), 1)
    assert (f.reason, f.exit, f.entry) == ("target", 104.0, 100.25)     # entry paid one tick
    f = bt.play(ctx_of([B, B, (96, 96.5, 95, 96, 10)]), plan(), 1)
    assert f.exit == 95.75                                              # gap through the stop fills at the open
    assert bt.play(ctx_of([B, (101, 102, 100.5, 101, 10)]), plan(), 1).status == "missed"   # no chasing


def test_limit_entries():
    lim = plan(entry_type="limit", entry=99.0, stop=97.0, target=103.0, expiry=2)
    assert bt.play(ctx_of([B, (100, 100, 99, 99.5, 10), (99.5, 100, 99, 99.5, 10), B]), lim, 1).status == "expired"
    assert bt.play(ctx_of([B, (100, 103, 99.5, 102, 10)]), lim, 1).status == "cancelled"
    f = bt.play(ctx_of([B, (100, 100, 98.75, 99.5, 10), (99.5, 103.5, 99.25, 103, 10)]), lim, 1)
    assert (f.entry, f.exit, f.reason) == (99.0, 103.0, "target")


def test_no_edge_is_found_in_random_data():
    """If the simulator leaked future information, random walks would look profitable."""
    cfg, sc = founder(), scoring()
    t = pd.concat([bt.simulate(Ctx(data.synthetic(60, seed=s), spec("NQ")), "MNQ", cfg, sc, commission=0.62, limits=False) for s in (1, 2, 3)])
    m = bt.metrics(t)
    assert m["trades"] > 800
    assert -0.15 < m["expectancy_r"] < 0.05
    assert bt.verdict(m, 1) == "NO DEMONSTRATED EDGE"


def test_the_weekly_stop_holds_inside_the_simulator():
    cfg, sc = founder().model_copy(deep=True), scoring()
    x = Ctx(data.synthetic(60, seed=5), spec("NQ"))
    week = lambda t: t.groupby(t.trade_date.map(lambda d: str(d.isocalendar()[:2]))).pnl.sum().min()
    cfg.risk.weekly_stop_after_daily_limits = 5
    loose = week(bt.simulate(x, "MNQ", cfg, sc, commission=0.62, size=30_000))
    cfg.risk.weekly_stop_after_daily_limits = 1
    tight = week(bt.simulate(x, "MNQ", cfg, sc, commission=0.62, size=30_000))
    assert loose < -451 <= tight
    with pytest.raises(ValueError, match="account size"):
        bt.simulate(x, "MNQ", cfg, sc, commission=0.62)


def test_founder_limits_hold_inside_the_simulator():
    cfg, sc = founder(), scoring()
    t = bt.simulate(Ctx(data.synthetic(60, seed=5), spec("NQ")), "MNQ", cfg, sc, commission=0.62, size=30_000)
    assert len(t) > 20
    assert set(t.session) <= {"asia", "new_york"}
    assert t.groupby(["trade_date", "session"]).size().max() <= 3
    assert t.groupby("trade_date").pnl.sum().min() > -450 - 1
    assert (t.risk <= 150).all() and (t.qty <= 3).all()
    x = t.sort_values("entry_time")
    prev = x.shift()
    after = x[(prev.pnl < 0) & (prev.trade_date == x.trade_date)]
    gap = (after.entry_time - prev.loc[after.index].exit_time).dt.total_seconds() / 60
    assert (gap >= 5).all()


def test_statistics():
    t = pd.DataFrame({"r": [2, -1, -1, 2.0], "pnl": [200, -100, -100, 200.0]})
    m = bt.metrics(t)
    assert (m["win_rate"], m["expectancy_r"], m["profit_factor"], m["max_drawdown_usd"], m["longest_losing_streak"]) == (0.5, 0.5, 2.0, 200, 2)
    assert m["sample"].startswith("INSUFFICIENT") and bt.verdict(m, 1) == "NOT ENOUGH DATA"
    assert bt.hurdle(1) == pytest.approx(1.645, abs=.001) and bt.hurdle(20) > 2.7


def test_monte_carlo_matches_known_cases():
    rng = np.random.default_rng(0)
    edge = np.where(rng.random(400) < .5, 2, -1.0)
    none = np.where(rng.random(400) < 1 / 3, 2, -1.0) - .08
    go = lambda r: bt.monte_carlo(r, risk_usd=150, drawdown=2000, target=3000, sims=1500)
    assert go(edge)["p_drawdown_before_target"] < .1 < .5 < go(none)["p_drawdown_before_target"]
    assert "error" in bt.monte_carlo(edge[:10], risk_usd=1, drawdown=1, target=1)


def test_walk_forward_only_reports_unseen_windows():
    from blackline.setups import Params
    c = Ctx(data.synthetic(80, seed=9), spec("NQ"))
    w = bt.walk_forward(c, "MNQ", founder(), scoring(), [Params(), Params(max_rr=2.5)], commission=.62, size=30_000, train_days=30, test_days=10)
    assert len(w["folds"]) == 5 and w["trials"] == 2
    assert w["out_of_sample"]["trades"] == sum(f["test"]["trades"] for f in w["folds"] if f.get("test"))


def test_holdout_opens_once_and_trials_are_counted():
    r = bt.Research(Ledger())
    assert [r.trial("M1", {"min_rr": x}) for x in (2, 2.5, 2)] == [1, 2, 2]
    a = ("M1", "NQ-5m", date(2026, 7, 1), date(2026, 12, 1))
    with pytest.raises(ValueError, match="hypothesis"):
        r.open_holdout(*a, "test")
    r.open_holdout(*a, "M1 long and short beats costs in New York")
    with pytest.raises(PermissionError, match="already used"):
        r.open_holdout("M1", "NQ-5m", date(2026, 11, 1), date(2027, 2, 1), "Same idea but with an extra filter added")


def test_shadow_plans_cannot_see_the_past():
    c = ctx_of([B, (100, 106, 99.5, 105, 10), (105, 105.5, 104, 105, 10), (100, 100.5, 97, 97.5, 10), B])
    s = Shadow(Ledger(book="shadow"))
    s.record("p1", "MES", plan(), "rejected", ["test"], now=c.t[3].to_pydatetime(), with_variants=False)   # after the winning bar
    s.resolve(c, "MES")
    out = next(s.led.records("outcome"))["payload"]
    assert out["r"] < 0 and out["hypothetical"]
    with pytest.raises(ValueError, match="already recorded"):
        s.record("p1", "MES", plan(), "rejected", [], now=c.t[3].to_pydatetime())
    with pytest.raises(ValueError, match="shadow book"):
        Shadow(Ledger())
