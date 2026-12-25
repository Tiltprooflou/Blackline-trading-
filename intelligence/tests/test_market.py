import collections

import numpy as np
import pandas as pd
import pytest

from blackline import data, regime
from blackline.config import founder, scoring
from blackline.contracts import spec
from blackline.features import Ctx, structure
from blackline.scoring import score
from blackline.setups import MODELS, detect


@pytest.fixture(scope="module")
def bars():
    return data.synthetic(30, seed=11)


@pytest.fixture(scope="module")
def ctx(bars):
    return Ctx(bars, spec("NQ"))


def test_no_value_changes_when_the_future_is_removed(bars, ctx):
    """The look-ahead test: recompute everything on data cut off at bar i and compare."""
    reg = regime.compute(ctx)
    cfg, sc = founder(), scoring()
    for i in list(range(3000, 3040)) + [4000, 5111, 6500, 7313, 8000]:
        cut = Ctx(bars.iloc[:i + 1], spec("NQ"))
        for f in ("atr", "vwap", "vwap_slope", "rel_vol", "day_hi", "day_lo", "pdh", "pdl", "pwh", "pwl", "orh", "orl", "delta6", "absorb", "ema20"):
            np.testing.assert_allclose(getattr(cut, f)[i], getattr(ctx, f)[i], err_msg=f"{f} at {i}")
        for tf in (15, 60, 240):
            for f in ("trend_at", "sh_at", "sl_at"):
                np.testing.assert_allclose(cut.htf[tf][f][i], ctx.htf[tf][f][i], err_msg=f"{tf}M {f} at {i}")
        for lv in ("levels_hi", "levels_lo"):
            for k, a in getattr(ctx, lv).items():
                np.testing.assert_allclose(getattr(cut, lv)[k][i], a[i], err_msg=f"{k} at {i}")
        assert [(z.born, z.side, z.bot, z.top, inv) for z, inv in cut.zones_at(i)] == [(z.born, z.side, z.bot, z.top, inv) for z, inv in ctx.zones_at(i)]
        assert cut.recent_sweep(i, 1) == ctx.recent_sweep(i, 1) and cut.recent_sweep(i, -1) == ctx.recent_sweep(i, -1)
        assert regime.describe(regime.compute(cut), i) == regime.describe(reg, i)
        view = ctx.upto(i)
        assert regime.describe(regime.compute(view), i) == regime.describe(reg, i) and view.profile(i) == cut.profile(i)
        assert [c.as_dict() for c in detect(view, i)] == [c.as_dict() for c in detect(cut, i)]
        a, b = detect(cut, i), detect(ctx, i)
        assert [c.as_dict() for c in a] == [c.as_dict() for c in b]
        assert [score(cut, i, c, cfg, sc) for c in a] == [score(ctx, i, c, cfg, sc) for c in b]


def test_every_model_fires_with_a_coherent_plan(ctx):
    seen = collections.Counter()
    for i in range(60, ctx.n):
        for c in detect(ctx, i):
            seen[c.model] += 1
            assert (c.entry - c.stop) * c.side > 0 and (c.target - c.entry) * c.side > 0
            assert ctx.sp.on_tick(c.entry) and ctx.sp.on_tick(c.stop) and ctx.sp.on_tick(c.target)
            assert c.expiry > c.bar
            if not c.reject:
                assert 2.0 - 1e-6 <= c.rr <= 3.05
    assert set(seen) == set(MODELS), seen


def make(rows, start="2027-01-11 18:00"):
    idx = pd.date_range(start, periods=len(rows), freq="5min", tz="America/New_York")
    return pd.DataFrame(rows, columns=["open", "high", "low", "close", "volume"], index=idx).astype(float)


def test_fair_value_gap_and_inversion_by_hand():
    flat = [(100, 101, 99, 100, 10)] * 20
    up = [(100, 101, 99, 100.5, 10), (101, 106, 100.5, 105.5, 30), (105.5, 108, 103, 107, 20)]   # gap 101 to 103
    hold = [(107, 107.5, 102, 104, 10)]
    down = [(104, 104, 99.5, 100, 25)]                                                          # closes below 101: inverted
    x = Ctx(make(flat + up + hold + down), spec("ES"))
    z = next(z for z in x.zones if z.side == 1)
    assert (z.bot, z.top, z.born, z.displaced) == (101, 103, 22, True)
    assert z.inverted == 24
    assert dict((q.born, inv) for q, inv in x.zones_at(23))[22] is None
    assert dict((q.born, inv) for q, inv in x.zones_at(24))[22] == 24


def test_swings_are_confirmed_late():
    h = np.array([1, 2, 5, 3, 2, 2.0]); l = h - 1; c = h - .5
    s = structure(h, l, c)
    assert np.isnan(s["sh"][3]) and s["sh"][4] == 5


def test_htf_bars_are_complete_before_use(ctx, bars):
    i = next(i for i in range(5000, 5100) if ctx.m[i] % 60 == 30)
    k = ctx.htf[60]["idx"][i]
    start = ctx.t[i].floor("60min")
    assert ctx.htf[60]["c"][k] == bars.close[bars.index < start].iloc[-1]


def test_opening_range_appears_only_after_it_ends(ctx):
    on = ctx.t.strftime("%H:%M")
    assert np.isnan(ctx.orh[on == "09:35"]).all() and not np.isnan(ctx.orh[on == "09:40"]).any()  # the 09:40 bar closes at 09:45


def test_score_is_bounded_and_does_not_double_count(ctx):
    cfg, sc = founder(), scoring()
    n = 0
    for i in range(3000, ctx.n):
        for c in detect(ctx, i):
            s = score(ctx, i, c, cfg, sc)
            n += 1
            assert 0 <= s["total"] <= s["attainable"] == 85.0          # approximated flow, no peers, no macro
            assert s["parts"]["order_flow"]["points"] <= 5
            assert {"intermarket data", "reviewed fundamental outlook"} <= set(s["missing"])
            assert "not a probability" in s["note"]
    assert n > 100


def test_quality_checks_catch_bad_files(bars):
    assert data.check(bars).ok
    assert not data.check(bars.iloc[::-1]).ok
    assert not data.check(pd.concat([bars.iloc[:5], bars.iloc[4:8]])).ok
    broken = bars.copy(); broken.iloc[3, 1] = broken.low.iloc[3] - 5
    assert not data.check(broken).ok
    assert data.check(bars.drop(bars.index[100:110])).warnings


def test_genuine_flow_needs_bid_and_ask_volume(bars):
    with pytest.raises(AttributeError):
        Ctx(bars, spec("NQ"), genuine_flow=True)
    f = bars.assign(bid_volume=bars.volume * .4, ask_volume=bars.volume * .6)
    assert Ctx(f, spec("NQ"), genuine_flow=True).flow_mode == "A"
    assert Ctx(bars, spec("NQ")).flow_mode == "B"


@pytest.mark.parametrize("n", [1, 2, 3, 5, 24, 25, 61])
def test_a_new_feed_with_few_bars_does_not_crash(bars, n):
    x = Ctx(bars.iloc[:n], spec("NQ"))
    regime.describe(regime.compute(x), n - 1)
    assert detect(x, n - 1) == [] or n > 60


def test_history_loader_back_adjusts_rolls_and_builds_5m_bars(tmp_path):
    import importlib.util
    import pandas as pd
    from blackline import ROOT
    from blackline.data import load_csv
    s = importlib.util.spec_from_file_location("fetch_history", ROOT / "tools/fetch_history.py")
    mod = importlib.util.module_from_spec(s)
    s.loader.exec_module(mod)
    t = pd.date_range("2026-09-14 13:30", periods=20, freq="1min", tz="UTC")
    c = [100.0 + k for k in range(10)] + [159.0 + k for k in range(10)]          # new contract trades 50 higher
    m1 = pd.DataFrame({"open": c, "high": [x + .5 for x in c], "low": [x - .5 for x in c], "close": c, "volume": 10, "instrument_id": [1] * 10 + [2] * 10}, index=t)
    bars, rolls = mod.to_5m(m1)
    assert len(bars) == 4 and [r["jump"] for r in rolls] == [50.0]
    assert bars.open.tolist() == [150.0, 155.0, 159.0, 164.0] and bars.volume.eq(50).all()
    assert bars.high.iloc[1] == 159.5 and bars.close.iloc[-1] == 168.0            # the latest contract keeps its real prices
    bars.to_csv(tmp_path / "x.csv")
    assert len(load_csv(tmp_path / "x.csv")) == 4


def test_csv_times_across_a_clock_change(tmp_path):
    from blackline.data import load_csv
    row = ",100,101,99,100,5\n"
    f = tmp_path / "x.csv"
    f.write_text("time,open,high,low,close,volume\n" + "2027-03-12 10:00:00-05:00" + row + "2027-03-15 10:00:00-04:00" + row)
    assert [t.hour for t in load_csv(f).index] == [10, 10]
    f.write_text("time,open,high,low,close,volume\n" + "2027-03-12 10:00:00" + row + "2027-03-15 10:00:00" + row)
    assert [t.hour for t in load_csv(f, tz="America/Chicago").index] == [11, 11]
    f.write_text("time,open,high,low,close,volume\n" + "2027-03-12 10:00:00" + row + "2027-03-15 10:00:00-04:00" + row)
    with pytest.raises(ValueError):
        load_csv(f)
