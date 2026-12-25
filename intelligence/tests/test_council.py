from dataclasses import replace

import pytest

from blackline.config import founder
from blackline.council import Report, Round, advance, decide
from blackline.events import EventStatus
from blackline.ledger import Ledger
from blackline.risk import Check, Decision

from conftest import NOW

GREEN = EventStatus("GREEN", [])
OK = Decision("APPROVE", 2, [])
CALM = {"label": "bullish trend", "uncertain": False}


def rep(agent, direction="long", objection="none", summary="s", **k):
    return Report(agent=agent, direction=direction, evidence_confidence="medium", supporting=[], contradicting=[], data_freshness="live",
                  invalidation=[], recommendation="support", objection=objection, summary=summary, **k)


def dec(reports=(), total=88, risk=OK, events=GREEN, **k):
    a = dict(direction="long", reports={r.agent: r for r in reports}, missing=[], score={"total": total}, risk=risk, events=events,
             data_ok=True, plan_reject="", regime=CALM, cfg=founder()) | k
    return decide(**a)


def test_reports_stay_blind_until_everyone_has_submitted():
    led = Ledger()
    r = Round("p1", ["SPECTRE", "REAPER"], led, NOW)
    r.submit(rep("SPECTRE"))
    assert r.read("REAPER") == {} and list(r.read("SPECTRE")) == ["SPECTRE"]
    with pytest.raises(PermissionError, match="waiting for REAPER"):
        r.reveal()
    with pytest.raises(PermissionError, match="cannot revise"):
        r.submit(rep("SPECTRE", "short"))
    r.submit(rep("REAPER"))
    r.reveal()
    assert set(r.read("REAPER")) == {"SPECTRE", "REAPER"}
    with pytest.raises(PermissionError, match="late"):
        r.submit(rep("ORACLE"))
    assert "summary" not in str([x["payload"] for x in led.records("report.sealed")])   # only a hash is stored before the reveal


def test_a_changed_report_is_detected():
    r = Round("p1", ["SPECTRE"], Ledger(), NOW)
    r.submit(rep("SPECTRE"))
    r._sealed["SPECTRE"].direction = "short"
    with pytest.raises(RuntimeError, match="changed after"):
        r.reveal()


def test_consensus_never_beats_one_critical_objection():
    crowd = [rep(a) for a in ("SPECTRE", "GHOST", "COMPASS", "ORACLE", "SENTINEL")]
    assert dec(crowd).state == "QUALIFIED"
    out = dec(crowd + [rep("REAPER", "neutral", "critical", "stop sits in front of a liquidity pool")], total=100)
    assert out.state == "REJECTED" and out.escalate
    again = dec(crowd + [rep("REAPER", "neutral", "critical")], total=100, resolutions={"REAPER:objection": "looks fine to me"})
    assert again.state == "REJECTED"


def test_risk_veto_beats_a_perfect_score():
    no = Decision("REJECT", 0, [Check("trades this session", False, "3 of 3 used")])
    out = dec([rep("SPECTRE")], total=100, risk=no)
    assert out.state == "REJECTED" and "3 of 3" in out.reasons[0]
    assert dec(risk=None).state == "PREPARING"


def test_significant_objections_need_evidence():
    r = [rep("REAPER", "neutral", "significant", "late entry")]
    assert dec(r).state == "ARMED"
    assert dec(r, resolutions={"REAPER:objection": "entry is 0.4 ATR from the trigger, see packet.entry_distance"}).state == "QUALIFIED"
    assert dec([rep("SPECTRE", "short")]).state == "ARMED"


@pytest.mark.parametrize("change,state", [({"data_ok": False}, "MONITOR"), ({"events": EventStatus("UNKNOWN", ["x"])}, "MONITOR"), ({"events": EventStatus("RED", ["x"])}, "MONITOR"),
                                          ({"plan_reject": "too wide"}, "REJECTED"), ({"missing": ["REAPER"]}, "PREPARING"), ({"total": 69}, "REJECTED"), ({"total": 79}, "MONITOR"),
                                          ({"regime": {"label": "high-volatility event"}, "total": 100}, "MONITOR"), ({"regime": {"label": "low-liquidity"}, "total": 100}, "MONITOR"),
                                          ({"total": 82, "regime": {"uncertain": True}}, "MONITOR"), ({"total": 85, "regime": {"uncertain": True}}, "QUALIFIED")])
def test_every_block(change, state):
    assert dec(**change).state == state


def test_state_machine():
    assert advance("ARMED", "EXPIRED") == "EXPIRED"
    for a, b in (("REJECTED", "QUALIFIED"), ("EXPIRED", "QUALIFIED"), ("QUALIFIED", "MONITOR")):
        with pytest.raises(ValueError):
            advance(a, b)
