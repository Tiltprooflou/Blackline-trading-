from datetime import timedelta

import pytest

from blackline import journal as j

from conftest import NOW


def tr(k, mins, pnl_pts, **kw):
    e = NOW + timedelta(minutes=mins)
    d = dict(id=f"t{k}", symbol="MNQ", side=1, qty=2, entry_time=e, exit_time=e + timedelta(minutes=4), entry=25000, exit=25000 + pnl_pts, stop=24980,
             stop_final=24980, commission=2.48, source="broker", decision_id="d", verdict="APPROVE", approved_qty=2, planned_entry=25000, model="M1", grade="B")
    return j.Trade(**d | kw)


def test_pnl_and_r():
    t = tr(1, 0, 40)
    assert t.pnl == 157.52 and t.r == pytest.approx(157.52 / 80, abs=.001)
    with pytest.raises(ValueError):
        tr(1, 0, 1, symbol="CL")


def test_process_grade_ignores_profit(cfg):
    good_loss, bad_win = tr(1, 0, -20), tr(2, 30, 60, verdict="REJECT", stop_final=24960)
    d = j.discipline([good_loss, bad_win], cfg)
    by = {x["trade"]: x for x in d["trades"]}
    assert by["t1"]["process_grade"] == "A" and by["t1"]["result_usd"] < 0
    assert by["t2"]["process_grade"] == "F" and by["t2"]["result_usd"] > 0


def test_each_deviation_is_detected(cfg):
    dev = lambda ts: j.deviations(ts, cfg)[ts[-1].id]
    loss = tr(1, 0, -20)
    assert dev([loss]) == []
    assert "cooldown" in dev([loss, tr(2, 6, 5)])           # loss closed at +4, re-entry at +6
    assert "cooldown" not in dev([loss, tr(2, 10, 5)])
    assert "size_up_after_loss" in dev([loss, tr(2, 10, 5, qty=3, approved_qty=3)])
    assert "oversize" in dev([tr(1, 0, 5, qty=3)])
    assert "unplanned" in dev([tr(1, 0, 5, decision_id=None)])
    assert "no_stop" in dev([tr(1, 0, 5, stop=None)])
    assert "outside_window" in dev([tr(1, 150, 5)])
    assert "chased" in dev([tr(1, 0, 5, entry=25010)])
    assert "over_trade_limit" in dev([tr(k, 10 * k, 5) for k in range(4)])
    assert "after_aplus_win" in dev([tr(1, 0, 40, founder_tag="A+"), tr(2, 20, 5)])


def test_performance_refuses_small_samples_and_counts_confirmed_trades(cfg):
    few = [tr(k, 10 * k, 20) for k in range(3)]
    logged = few + [tr(9, 40, 500, source="manual")]
    p = j.performance(logged, cfg)
    assert p["trades"] == 4 and p["confirmed_by_broker"] == 3
    p = j.performance(logged, cfg, only_verified=True)
    assert p["trades"] == 3 and p["excluded_unverified"] == 1
    assert all(c["best"] is None for c in p["cuts"].values())


def test_import_reports_bad_rows(tmp_path):
    f = tmp_path / "x.csv"
    f.write_text("Symbol,B/S,Qty,In,Out,Buy,Sell,Fee\nMNQH7,Buy,1,2027-01-12 10:01,2027-01-12 10:09,\"25,000.00\",25020,$1.24\nZZZ,Buy,1,2027-01-12 10:01,2027-01-12 10:09,1,2,0\n")
    cols = dict(symbol="Symbol", side="B/S", qty="Qty", entry_time="In", exit_time="Out", entry="Buy", exit="Sell", commission="Fee")
    good, bad = j.import_csv(f, cols, tz="America/New_York")
    assert good[0].pnl == 38.76 and len(bad) == 1 and "row 3" in bad[0]


def test_readiness_and_milestone():
    assert j.readiness(7, 2, True, True, False)["status"] == "READY"
    assert j.readiness(5, 2, True, True, False)["status"] == "CAUTION"
    assert j.readiness(8, 1, True, False, False)["status"] == "NOT READY"
    m = j.milestone(3000, .9, 150)
    assert m["r_needed_per_month"] == 22.2 and "not a quota" in m["warning"]
    assert j.milestone(3000, 1, 125, 25_000)["share_of_account"] == .12
    assert j.milestone(3000, 1, None)["r_needed_per_month"] is None
