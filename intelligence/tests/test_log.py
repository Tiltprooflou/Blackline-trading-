"""The founder's log: account size, closed trades, corrections, open positions and broker matching."""
from datetime import datetime, timedelta

import pytest
from pydantic import ValidationError

from blackline import state as st
from blackline.clock import NY
from blackline.journal import Trade, match_logged
from blackline.ledger import Ledger
from blackline.risk import evaluate, monitor

from conftest import NOW


@pytest.fixture
def led(cfg):
    x = Ledger()
    st.set_size(x, cfg, NOW - timedelta(days=30), 30_000)
    return x


def add(led, cfg, now=NOW, **kw):
    d = dict(symbol="MNQ", side="long", entry=25000, exit=24980, stop=24980, opened="10:05", closed="10:12")
    return st.log_trade(led, cfg, now, st.Result(**d | kw))


def test_the_log_adds_up_the_day_and_starts_the_cooldown(led, cfg, plan, green):
    t = add(led, cfg, closed="10:17")
    assert (t.pnl, t.r, t.source) == (-41.24, -1.031, "manual")
    m = monitor(st.account(led, cfg, NOW), cfg, NOW)
    assert (m["day_pnl"], m["session_trades"], m["cooldown_left_min"]) == (-41.24, 1, 2.0)
    d = evaluate(plan, st.account(led, cfg, NOW), cfg, events=green, now=NOW)
    assert d.verdict == "REJECT" and [c.name for c in d.failures] == ["cooldown after a loss"]
    add(led, cfg, entry=25010, exit=25060, stop=25000, opened="10:18", closed="10:20", a_plus=True)
    assert "A+" in " ".join(monitor(st.account(led, cfg, NOW), cfg, NOW)["stops"])


def test_a_double_click_counts_once_and_a_correction_replaces(led, cfg):
    a, b = add(led, cfg, closed=None), add(led, cfg, now=NOW + timedelta(seconds=4), closed=None)
    assert a.id == b.id and len(st.trades(led)) == 1
    add(led, cfg, exit=25040, fix=a.id)
    assert [(t.id, t.pnl) for t in st.trades(led)] == [(a.id, 78.76)]
    with pytest.raises(ValueError, match="few words"):
        st.remove_trade(led, a.id, "")
    st.remove_trade(led, a.id, "logged twice")
    assert st.trades(led) == [] and len(list(led.records("trade"))) == 3 and led.verify()[0]      # the record keeps everything
    with pytest.raises(ValueError, match="no logged trade"):
        add(led, cfg, fix=a.id)


@pytest.mark.parametrize("bad, why", [
    ({"stop": 25010}, "below the entry"), ({"side": "short"}, "above the entry"), ({"exit": 2504}, "typing mistake"), ({"symbol": "CL"}, "specification"),
    ({"closed": "10:25"}, "later than 10:20"), ({"opened": "10:15"}, "later than 10:12"), ({"closed": "2027-01-13 10:00"}, "not happened yet"), ({"plan": "nope"}, "no plan or check")])
def test_slips_are_refused_and_nothing_is_recorded(bad, why, led, cfg):
    with pytest.raises(ValueError, match=why):
        add(led, cfg, **bad)
    assert st.trades(led) == []


def test_prices_must_be_real_numbers():
    for x in (float("nan"), float("inf"), 0, -5):
        with pytest.raises(ValidationError):
            st.Result(symbol="MNQ", side="long", entry=x, exit=1, stop=1, opened="10:00")


def test_a_trade_closed_before_midnight_can_be_logged_after_it(led, cfg):
    t = add(led, cfg, now=datetime(2027, 1, 13, 0, 10, tzinfo=NY), opened="22:40", closed="22:55")
    assert t.exit_time == datetime(2027, 1, 12, 22, 55, tzinfo=NY)


def test_a_bigger_account_size_cannot_be_used_to_get_out_of_a_red_week(led, cfg):
    size = lambda at: st.account_size(led, at)
    assert st.set_size(led, cfg, NOW, 40_000) == NOW.date() and size(NOW) == 40_000               # flat: at once
    add(led, cfg)
    assert str(st.set_size(led, cfg, NOW, 100_000)) == "2027-01-18" and size(NOW) == 40_000        # down: next week
    assert st.pending_size(led, NOW)["size"] == 100_000 and size(NOW + timedelta(days=6)) == 100_000
    assert st.set_size(led, cfg, NOW, 20_000) == NOW.date() and size(NOW) == 20_000               # smaller: always at once
    assert st.pending_size(led, NOW) is None and size(NOW + timedelta(days=6)) == 20_000
    for bad in (0, -1, float("nan"), 25):
        with pytest.raises(ValueError):
            st.set_size(led, cfg, NOW, bad)


def test_a_check_marked_taken_stays_open_until_its_result_is_logged(led, cfg, plan, green):
    from dataclasses import asdict
    d = evaluate(plan, st.account(led, cfg, NOW), cfg, events=green, now=NOW)
    led.append("risk.decision", {"proposal": asdict(plan), "decision": d.as_dict()}, "FORTRESS", ref="th1", ts=NOW)
    act = lambda what: led.append("founder.decision", {"action": what, "why": "test"}, "FOUNDER", ref="th1", ts=NOW)
    held = lambda: [(e.symbol, e.side, e.qty, e.stop) for e in st.account(led, cfg, NOW).open_positions]
    act("TAKEN")
    assert held() == [("MNQ", 1, 2, 24980.0)]
    act("SKIPPED")
    assert held() == []                                 # the order never filled
    act("TAKEN")
    t = add(led, cfg, qty=2)                            # finds the plan by itself
    assert (t.decision_id, t.verdict, t.approved_qty, t.planned_entry) == ("th1", "APPROVE", 2, 25000.0) and held() == []


def test_a_broker_import_confirms_logged_trades_instead_of_counting_them_twice(led, cfg):
    mine = add(led, cfg, a_plus=True, notes="late")
    at = lambda m: NOW.replace(hour=10, minute=m)
    b = lambda k, m, **kw: Trade(**dict(id=f"I{k}", symbol="MNQ", side=1, qty=1, entry_time=at(m), exit_time=at(m + 7), entry=25000.25, exit=24979.5, commission=1.04, source="broker") | kw)
    new, matched = match_logged([b(1, 6), b(2, 40)], st.trades(led))
    assert matched == 1 and [t.id for t in new] == [mine.id, "I2"]
    x = new[0]
    assert (x.source, x.exit, x.commission) == ("broker", 24979.5, 1.04) and (x.stop, x.founder_tag, x.notes) == (24980.0, "A+", "late")
    for t in new:
        led.append("trade", t.model_dump(mode="json"), "ECHO", ref=t.id)
    assert match_logged([b(7, 6), b(8, 40)], st.trades(led)) == ([], 0)       # the same file again adds nothing
