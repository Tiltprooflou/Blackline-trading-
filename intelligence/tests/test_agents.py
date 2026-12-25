import json
from datetime import datetime

import anthropic
import httpx2
import pytest

from blackline import ROOT, agents, demo
from blackline.clock import NY
from blackline.config import raw
from blackline.council import Report, Statement
from blackline.ledger import Ledger

PLAN = {"id": "NQ-20270202-1020-M7S", "model": "M7", "entry": 30402.25, "stop": 30441.25, "target": 30285.25, "side": -1, "marker": "THE-PLAN"}
PACKET = {"time_et": "2027-02-02T10:25-05:00", "market": "NQ", "price": 30402.25, "atr_5m": 97.18, "vwap": 30238.62, "position_in_day_range": 0.94, "order_flow": {"mode": "B"}}


def report(**k):
    return dict(agent="x", direction="short", evidence_confidence="medium", supporting=[], contradicting=[], data_freshness="now", invalidation=[],
                recommendation="support", objection="none", summary="ok") | k


def council(answer, **cfg):
    """The real SDK over a fake network. `answer(request_json)` returns a dict to send back, or an httpx response."""
    seen = []

    def handle(req):
        body = json.loads(req.content)
        seen.append((body, dict(req.headers)))
        a = answer(body)
        if isinstance(a, httpx2.Response):
            return a
        stop = a.pop("_stop", "end_turn")
        return httpx2.Response(200, json={"id": "msg_1", "type": "message", "role": "assistant", "model": body["model"], "stop_reason": stop, "stop_sequence": None,
                                          "content": [{"type": "text", "text": json.dumps(a)}], "usage": {"input_tokens": 5000, "output_tokens": 1000}})
    client = anthropic.Anthropic(api_key="test", max_retries=0, http_client=anthropic.DefaultHttpxClient(transport=httpx2.MockTransport(handle)))
    led = Ledger()
    return agents.Council(led, client, raw("agents.yaml") | cfg), led, seen


def text(body):
    return json.dumps(body["messages"])


def who(body):
    return next(a for a in agents.SECTIONS and agents.load() if f"You are {a}," in body["system"][0]["text"])


def normal(body):
    return {"direction": "neutral", "reason": "range", "would_change_it": "a break"} if "Blind first look." in text(body) else report()


def test_all_thirteen_agents_have_twenty_filled_sections():
    a = agents.load()
    assert list(a) == ["ATLAS", "ORACLE", "SENTINEL", "COMPASS", "SPECTRE", "GHOST", "SCOUT", "FORTRESS", "TITAN", "REAPER", "QUANT", "ECHO", "EVOLVE"]
    assert all(len(x.sections) == 20 and min(len(t) for n, t in x.sections.items() if n > 1) > 40 for x in a.values())
    assert sorted(n for n, x in a.items() if x.council) == sorted(raw("agents.yaml")["council"])


def test_generated_prompts_are_in_sync():
    stale = [str(p) for p, t in agents.exports().items() if not p.exists() or p.read_text() != t]
    assert not stale, "run `blackline docs`"


def test_every_prompt_carries_the_charter_and_least_tools():
    for a in agents.load().values():
        p = agents.prompt(a)
        assert "FORTRESS is code. Its REJECT is final" in p and "ANTHROPIC" not in p and "sk-" not in p
        assert "Write" not in a.tools and "Edit" not in a.tools
        assert ("Web" in a.tools) == (a.name in ("ORACLE", "SENTINEL"))


def test_a_full_round_and_the_blind_look():
    c, led, seen = council(normal)
    reports, gaps = c(PACKET, PLAN)
    assert not gaps and sorted(reports) == sorted(raw("agents.yaml")["council"]) and len(seen) == 7
    blind = [b for b, _ in seen if "Blind first look." in text(b)]
    assert len(blind) == 1 and "THE-PLAN" not in text(blind[0]) and who(blind[0]) == "REAPER"
    last = seen[-1][0]
    assert who(last) == "REAPER" and "THE-PLAN" in text(last) and "your_first_look" in text(last)
    assert [r["kind"] for r in led.records()] == ["reaper.first_look", "council.round"]
    b, h = seen[0]
    assert b["model"] == "claude-opus-5-6" and b["output_config"]["effort"] == "medium" and b["fallbacks"] == "default" and "server-side-fallback" in h["anthropic-beta"]
    log = next(led.records("council.round"))["payload"]
    assert log["usd_estimate"] == pytest.approx(7 * (5000 * 4 + 1000 * 20) / 1e6)


@pytest.mark.parametrize("bad, why", [
    (httpx2.Response(500, json={"type": "error", "error": {"type": "api_error", "message": "x"}}), "API status 500"),
    (httpx2.Response(429, json={"type": "error", "error": {"type": "rate_limit_error", "message": "x"}}), "API status 429"),
    (report(_stop="refusal"), "stopped: refusal"), (report(_stop="max_tokens"), "stopped: max_tokens"), ({"nonsense": 1}, "unusable output"),
    (report(direction="sideways"), "unusable output")])
def test_any_failure_is_a_missing_report(bad, why):
    c, led, _ = council(lambda b: (dict(bad) if isinstance(bad, dict) else bad) if who(b) == "ORACLE" else normal(b))
    reports, gaps = c(PACKET, PLAN)
    assert "ORACLE" not in reports and len(gaps) == 1 and gaps[0].startswith("ORACLE (") and why in gaps[0]


def test_reaper_never_sees_the_plan_if_the_blind_look_fails():
    c, _, seen = council(lambda b: httpx2.Response(500, json={}) if who(b) == "REAPER" else normal(b))
    reports, gaps = c(PACKET, PLAN)
    assert "REAPER" not in reports and gaps and sum(who(b) == "REAPER" for b, _ in seen) == 1


def test_daily_cap_holds_instead_of_spending():
    c, _, seen = council(normal, max_rounds_per_day=1)
    c(PACKET, PLAN)
    n = len(seen)
    reports, gaps = c(PACKET, PLAN | {"id": "other"})
    assert reports == {} and "cap" in gaps[0] and len(seen) == n


def test_ghost_cannot_object_strongly_from_candles():
    c, _, _ = council(lambda b: normal(b) if who(b) != "GHOST" else report(objection="critical"))
    assert c(PACKET, PLAN)[0]["GHOST"].objection == "insufficient_evidence"


def test_invented_numbers_are_marked_and_objections_kept():
    s = lambda t: Statement(kind="fact", text=t, source="packet")
    r = Report(**report(evidence_confidence="high", objection="critical", supporting=[s("Price 30,402.25 at 10:25, 94% of the range, M7 on 15M, 3:1"), s("Win rate is 71%")]))
    g, bad = agents.ground(r, {"packet": PACKET, "plan": PLAN})
    assert bad == ["71%"] and g.supporting[0].kind == "fact" and g.supporting[1].kind == "assumption" and "not in the evidence" in g.supporting[1].text
    assert g.evidence_confidence == "low" and g.objection == "critical"
    known = agents.numbers({"expectancy_r": -0.4, "price": 25000.0, "volume": 1.41})
    assert agents.unsupported("It made -0.40R at 1.41x volume on 15M and 4H bars", known) == [] and agents.unsupported("It made +0.31R over 85pts", known) == ["+0.31R", "85pts"]


def test_the_desk_uses_the_council_only_for_plans_that_could_qualify():
    calls = []

    def fake(packet, plan):
        calls.append(plan["id"])
        return {}, []
    desk, feeds, r = demo.replay(last_days=1)
    from blackline.desk import Desk
    from blackline.risk import Account
    led = Ledger()
    for x in desk.led.records():
        if x["kind"] in ("calendar.confirmed", "fundamental"):
            led.append(x["kind"], x["payload"], x["actor"])
    now = datetime.fromisoformat(r["now"]).astimezone(NY)
    Desk(desk.cfg, desk.sc, led, Ledger(book="shadow")).cycle(feeds, now, account=Account(demo.SIZE), replay=True, council=fake)
    assert len(calls) == 1
