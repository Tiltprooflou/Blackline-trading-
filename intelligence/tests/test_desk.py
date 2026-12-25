"""The whole floor on synthetic bars, end to end."""
from dataclasses import replace
from datetime import timedelta

import pytest

from blackline import demo
from blackline.council import Report
from blackline.desk import Desk, Feed, briefing, merge
from blackline.ledger import Ledger
from blackline.risk import AccountState


@pytest.fixture(scope="module")
def day():
    return demo.replay(last_days=1)


def again(day, minutes=0, desk=None, cut=0, **kw):
    """Repeat the last cycle, optionally later, on another desk, or with changed inputs."""
    d, feeds, r = day
    from datetime import datetime
    now = datetime.fromisoformat(r["now"]) + timedelta(minutes=minutes)
    st = AccountState("DEMO", now, 50000, 50000, 50000, 0.0)
    args = {"rules": demo.rules(now.date()), "state": st, "replay": True} | kw
    return (desk or d).cycle(feeds, now, **args)


def fresh(day):
    """A new desk with the same calendar and outlook but no decisions."""
    led = Ledger()
    for r in day[0].led.records():
        if r["kind"] in ("calendar.confirmed", "fundamental"):
            led.append(r["kind"], r["payload"], r["actor"])
    return Desk(day[0].cfg, day[0].sc, led, Ledger(book="shadow"))


def test_one_setup_qualifies_and_every_gate_left_a_record(day):
    desk, _, r = day
    q = [d for d in r["new"] if d["state"] == "QUALIFIED"]
    assert len(q) == 1 and q[0]["score"]["total"] >= 80 and q[0]["risk"]["verdict"] in ("APPROVE", "REDUCE") and q[0]["risk"]["numbers"]["approved_risk"] <= 150
    kinds = [x["kind"] for x in desk.led.records(ref=q[0]["id"])]
    assert kinds[0] == "reaper.first_look" and kinds.count("report.sealed") == 6 and kinds[-2:] == ["report.revealed", "decision"]
    assert desk.led.verify()[0] and r["floor_state"] == "QUALIFIED"


def test_same_bar_twice_does_not_alert_twice(day):
    assert again(day)["new"] == []


def test_stale_feed_suspends_every_recommendation(day):
    r = again(day, minutes=6, desk=fresh(day))
    assert not any(h["ok"] for h in r["health"].values())
    assert r["new"] and all(d["state"] == "MONITOR" and "stale" in d["reasons"][0] for d in r["new"])
    assert "SUSPENDED" in briefing(r, day[0].cfg)


def test_unlicensed_live_source_is_suspended(day):
    r = again(day, desk=fresh(day), replay=False)
    assert all("licensed_sources" in " ".join(h["problems"]) for h in r["health"].values())
    assert not [d for d in r["new"] if d["state"] == "QUALIFIED"]


def test_no_account_means_no_trade(day):
    r = again(day, desk=fresh(day), rules=None, state=None)
    assert r["new"] and all(d["state"] == "REJECTED" for d in r["new"])
    assert "UNAVAILABLE" in briefing(r, day[0].cfg)


def test_unreviewed_calendar_blocks(day):
    d = Desk(day[0].cfg, day[0].sc, Ledger(), Ledger(book="shadow"))
    r = again(day, desk=d)
    assert r["events"]["level"] == "UNKNOWN" and not [x for x in r["new"] if x["state"] == "QUALIFIED"]


def _council(day, **change):
    def run(packet, plan):
        base = dict(agent="REAPER", direction="neutral", evidence_confidence="medium", supporting=[], contradicting=[], data_freshness="now", invalidation=[],
                    recommendation="support", objection="none", summary="model view")
        return {"REAPER": Report(**(base | change))}, []
    d = fresh(day)
    r = again(day, desk=d, council=run)
    return d, next(x for x in r["new"] if x["score"]["total"] >= 80)


def test_a_language_model_can_block_a_trade(day):
    assert _council(day, objection="critical", recommendation="oppose")[1]["state"] == "REJECTED"


def test_a_missing_language_model_report_holds_the_trade(day):
    d = fresh(day)
    r = again(day, desk=d, council=lambda p, c: ({}, ["ORACLE"]))
    x = next(x for x in r["new"] if x["score"]["total"] >= 80)
    assert x["state"] == "PREPARING" and "ORACLE" in x["reasons"][0]


def test_a_language_model_cannot_soften_a_rule():
    mk = lambda **k: Report(**(dict(agent="REAPER", direction="short", evidence_confidence="high", supporting=[], contradicting=[], data_freshness="", invalidation=[], recommendation="support", objection="none", summary="") | k))
    m = merge(mk(objection="critical", recommendation="oppose"), mk())
    assert (m.objection, m.recommendation) == ("critical", "oppose")


def test_significant_objection_arms_until_evidence_settles_it(day):
    d, x = _council(day, objection="significant", recommendation="wait", summary="Entry looks late")
    assert x["state"] == "ARMED"
    _, feeds, r = day
    from datetime import datetime
    now = datetime.fromisoformat(r["now"])
    kw = {"rules": demo.rules(now.date()), "state": AccountState("DEMO", now, 50000, 50000, 50000, 0.0), "replay": True}
    with pytest.raises(ValueError, match="full sentence"):
        d.reconsider(x["id"], feeds, now, resolutions={"REAPER:objection": "it is fine"}, **kw)
    still = d.reconsider(x["id"], feeds, now, **kw)
    assert still["state"] == "ARMED"
    # Risk is judged again: a loss taken since then blocks the plan whatever the evidence says.
    hurt = d.reconsider(x["id"], feeds, now, resolutions={"REAPER:objection": "Price is 0.4 ATR from the 20 EMA"}, **kw)
    assert hurt["state"] == "QUALIFIED" and hurt["conflicts"][0]["resolution"].startswith("Price is")
    spent = replace(kw["state"], balance=49550, equity=49550, realized_today=-450)
    assert d.reconsider(x["id"], feeds, now, resolutions={"REAPER:objection": "Price is 0.4 ATR from the 20 EMA"}, **(kw | {"state": spent}))["state"] == "REJECTED"


def test_open_plans_expire_or_invalidate():
    from blackline.features import Ctx
    from blackline.contracts import spec
    desk, feeds, r = demo.replay(last_days=1)
    pid = next(k for k, v in desk.states().items() if v["state"] == "QUALIFIED")
    p = desk.states()[pid]["plan"]
    df = feeds["NQ"].ctx.df
    end = df.index[-1]
    for last_close, want in ((p["entry"], "EXPIRED"), (p["stop"] + 5, "INVALIDATED")):
        d2 = Desk(desk.cfg, desk.sc, Ledger(), Ledger(book="shadow"))
        for rec in desk.led.records(ref=pid):
            d2.led.append(rec["kind"], rec["payload"], rec["actor"], rec["ref"])
        extra = df.iloc[-1:].copy()
        extra.index = [end + timedelta(minutes=5)]
        extra[["open", "high", "low", "close"]] = last_close
        import pandas as pd
        f = {"NQ": Feed(Ctx(pd.concat([df, extra]), spec("NQ")), "SYNTHETIC")}
        d2.lifecycle(f, (end + timedelta(minutes=10)).to_pydatetime())
        assert d2.states()[pid]["state"] == want


def test_briefing_prints_exact_ticks(day):
    q = next(d for d in day[2]["new"] if d["state"] == "QUALIFIED")
    text = briefing(day[2], day[0].cfg)
    for k in ("entry", "stop", "target"):
        assert f"{q['plan'][k]:.2f}".rstrip("0").rstrip(".") in text
    assert "Tokyo" not in text


def test_an_objection_filed_later_counts(day):
    desk, feeds, r = demo.replay(last_days=1)
    from datetime import datetime
    now = datetime.fromisoformat(r["now"])
    pid = next(k for k, v in desk.states().items() if v["state"] == "QUALIFIED")
    with pytest.raises(ValueError):
        desk.object(pid, "REAPER", "minor", "not strong enough to file here", now)
    assert desk.object(pid, "REAPER", "significant", "Three bullish gaps sit directly under the entry", now)["state"] == "ARMED"
    kw = {"rules": demo.rules(now.date()), "state": AccountState("DEMO", now, 50000, 50000, 50000, 0.0), "replay": True}
    assert desk.reconsider(pid, feeds, now, **kw)["state"] == "ARMED"
    assert desk.object(pid, "SPECTRE", "critical", "The 1H structure has just turned long", now)["state"] == "REJECTED"
    with pytest.raises(ValueError, match="cannot be reopened"):
        desk.reconsider(pid, feeds, now, **kw)


def test_peers_from_another_time_are_ignored(day):
    from blackline.desk import intermarket
    _, feeds, _ = day
    x = feeds["NQ"].ctx
    late = feeds | {"ES": Feed(feeds["ES"].ctx.upto(x.n - 2), "SYNTHETIC")}
    assert intermarket(feeds, "NQ", x.n - 1)["total"] == 2 and intermarket(late, "NQ", x.n - 1)["total"] == 1
    assert intermarket(feeds, "GC", x.n - 1) is None
