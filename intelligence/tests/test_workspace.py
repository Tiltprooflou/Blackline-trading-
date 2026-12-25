"""The workspace: what the bots answer, what they refuse, and what happens to work they cannot do."""
import json
import threading
from datetime import datetime, timedelta
from io import StringIO

import pytest
from fastapi.testclient import TestClient

from blackline import demo, server, state, workspace
from blackline.clock import NY
from blackline.config import founder, raw, scoring
from blackline.council import Statement
from blackline.desk import Desk
from blackline.kernel import Kernel
from blackline.ledger import Ledger
from blackline.workspace import ASKS, TEAM, Reply, Workspace, trade_idea, understood

H = {"X-Blackline": "1"}
NOW = datetime(2027, 2, 2, 10, 20, tzinfo=NY)
CLOCK = lambda: NOW


def room(claude=None, led=None, live=None, feeds=lambda _: {}, **plan):
    k = Kernel(Desk(founder(), scoring(), live or Ledger(), Ledger(book="shadow")), led or Ledger(book="os"), feeds=feeds, stamp=lambda: None, plan=raw("os.yaml") | plan, claude=claude, send=lambda t: "sent")
    return Workspace(k)


class Fake:
    """Stands in for the language model and keeps what it was shown."""

    def __init__(self, text="Nothing in the bars supports it.", error=None, during=lambda: None):
        self.text, self.error, self.during, self.seen = text, error, during, []

    def ask(self, name, text, shape):
        self.seen.append((name, text))
        self.during()
        log = {"model": "fake", "usd_estimate": 0.03}
        return (None, log | {"error": self.error}) if self.error else (Reply(answer=self.text, points=[Statement(kind="fact", text="No setup is open", source="plans")], missing=""), log)


ON = {"enabled": True, "max_per_day": 3, "max_usd_per_day": 1.0}


# ---- what the bots answer by themselves ---------------------------------------------------------------------
def test_every_question_on_every_desk_gets_an_answer_within_that_bots_permissions():
    desk, feeds, r = demo.replay(last_days=1)
    now = datetime.fromisoformat(r["now"])
    for w in (room(), Workspace(Kernel(desk, Ledger(book="os"), feeds=lambda _: feeds, stamp=lambda: "s", replay=True))):       # an empty desk, then a busy one
        for bot, asks in ASKS.items():
            for a in asks:
                q = w.ask(bot, a.question, now)
                assert q["status"] == "DONE" and len(q["answers"]) == 1, a
                assert not q["answers"][0]["text"].startswith("I could not answer"), (a.question, q["answers"][0]["text"])
            assert json.dumps(w.evidence(bot, now))


@pytest.mark.parametrize("bot, text, meant", [
    ("GHOST", "how is volume", "How is volume?"), ("GHOST", "Is the flow thin right now?", "How is volume?"),
    ("ECHO", "how was my week", "How is my week?"), ("FORTRESS", "whats left", "What can I still lose?"),
    ("SENTINEL", "any events today?", "What is coming up?"),
    ("GHOST", "Tell me a story", None), ("FORTRESS", "How much did I lose on trade 14?", None),               # nothing fits, or a number it would ignore
    ("ECHO", "was today better than the whole week", None),                                                   # a tie is not guessed at
    ("GHOST", "Compare the volume of the last five New York opens with the Asia sessions before them", None)])
def test_a_short_message_is_understood_and_a_hard_one_is_not_guessed_at(bot, text, meant):
    assert getattr(understood(bot, text), "question", None) == meant


@pytest.mark.parametrize("text, want", [
    ("MNQ long 25000 stop 24980 target 25040", ("MNQ", "long", 25000, 24980, 25040, 1)),
    ("mnq long 25,000 24,980 25,040 x2", ("MNQ", "long", 25000, 24980, 25040, 2)),
    ("Can I short 3 MGC at 4226.1, stop loss 4229.5, tp 4215.9?", ("MGC", "short", 4226.1, 4229.5, 4215.9, 3)),
    ("at 10:05 buy MES, target 8840.25 and stop 8815 from 8820.25", ("MES", "long", 8820.25, 8815, 8840.25, 1))])
def test_a_trade_is_read_from_plain_words(text, want):
    assert trade_idea(text) == dict(zip(("symbol", "side", "entry", "stop", "target", "qty"), want))


@pytest.mark.parametrize("text, says", [("Should I go long MNQ?", "exactly three prices"), ("MNQ long 25000 stop 24980", "exactly three prices"), ("MNQ long 25000 24980 25040 25100", "exactly three prices"),
                                        ("MNQ long or short 25000 24980 25040", "one trade at a time"), ("MNQ and MES long 25000 24980 25040", "one trade at a time")])
def test_a_missing_or_double_price_is_asked_for_and_never_filled_in(text, says):
    assert says in trade_idea(text)
    w = room()
    assert says in w.ask("FORTRESS", text, NOW)["answers"][0]["text"] and not list(w.k.desk.led.records("risk.decision"))


def test_fortress_answers_a_trade_with_the_real_check_and_records_it():
    w = room()
    led, trade = w.k.desk.led, "MNQ long 25000 stop 24980 target 25060"
    assert w.ask(TEAM, trade, NOW)["answers"][0]["lines"][0].startswith("Failed: account size")          # no size, no trade
    state.set_size(led, founder(), NOW, 25_000)
    led.append("calendar.confirmed", {"trade_date": "2027-02-02", "by": "founder"}, "FOUNDER", ts=NOW)
    a = w.ask("FORTRESS", trade + " x9", NOW + timedelta(seconds=1))["answers"][0]
    assert a["text"].startswith("Inside your limits at 2 contracts, not 9") and "No order was placed" in a["lines"][-1]
    assert list(led.records("risk.decision"))[-1]["payload"]["decision"]["max_qty"] == a["check"]["qty"] == 2
    led.append("founder.decision", {"action": "TAKEN", "why": "test"}, "FOUNDER", ref=a["check"]["id"], ts=NOW)
    assert w.state(NOW)["requests"][0]["answers"][0]["check"]["did"] == "TAKEN"
    for sec in (1, 2):                                             # one open idea at a time, also within the same second
        b = w.ask("FORTRESS", trade, NOW + timedelta(seconds=sec))["answers"][0]
        assert b["text"].startswith("Rejected") and b["check"]["id"] != a["check"]["id"] and any("esis" in x for x in b["lines"] if x.startswith("Failed"))


def test_a_check_in_hears_everybody_even_when_one_of_them_breaks(monkeypatch):
    def broken(k): raise RuntimeError("no volume")
    monkeypatch.setitem(ASKS, "GHOST", [workspace.Ask("How is volume?", broken, "volume")])
    q = room().ask(TEAM, "Check in", NOW)
    assert [a["bot"] for a in q["answers"]] == list(ASKS) and q["status"] == "DONE"
    assert "RuntimeError: no volume" in q["answers"][5]["text"]


def test_messages_find_the_right_desk():
    w = room()
    to = lambda t: w.ask(TEAM, t, NOW)["to"]
    assert [to("GHOST, how is volume?"), to("@reaper what did I miss in that idea"), to("What needs me?"), to("short MES 8820 8825 8805")] == ["GHOST", "REAPER", "ATLAS", "FORTRESS"]
    with pytest.raises(ValueError, match="no bot called GOHST"):
        w.ask("GOHST", "how is volume?", NOW)


# ---- permissions ------------------------------------------------------------------------------------------------
def test_a_bot_sees_only_what_it_was_granted():
    w = room()
    w.pin("Only MNQ this week", NOW)
    e = {b: w.evidence(b, NOW) for b in ASKS}
    has = lambda key: {b for b in e if key in e[b]}
    assert has("readiness") == {"TITAN"} and has("trades_30_days") == {"TITAN", "ECHO"} and has("limits") == {"ATLAS", "FORTRESS"}
    assert has("market") == {"ATLAS", "COMPASS", "SPECTRE", "GHOST", "SCOUT", "REAPER"} and all(x["founder_notes"] == ["Only MNQ this week"] for x in e.values())
    w.k.run("fortress.limits", NOW)
    assert w.evidence("TITAN", NOW)["mail_24_hours"] and not w.evidence("REAPER", NOW)["mail_24_hours"]


def test_the_workspace_offers_no_way_to_trade_or_to_change_a_limit():
    assert not any(x in n.lower() for n in dir(Workspace) for x in ("order", "submit", "execute", "buy", "sell", "set_size", "set_limit"))


# ---- work for a language model ------------------------------------------------------------------------------------
def test_hard_work_waits_openly_until_claude_code_answers_it():
    w = room()
    q = w.ask("QUANT", "Compare a minimum stop of 0.40 and 0.75 ATR", NOW)
    assert q["status"] == "WAITING" and not q["answers"] and [x["id"] for x in w.waiting()] == [q["id"]]
    w.answer(q["id"], "The wider stop deserves the test. It lost 0.31R less.", ["Compared with 0.75"], NOW)
    again = room(led=w.led)                                       # a restart, or another window, sees the same
    s = again.state(NOW)
    assert s["requests"][0]["answers"][0]["not_in_evidence"] == ["0.31R"] and s["requests"][0]["answers"][0]["by"] == "Claude Code"
    assert next(b for b in s["bots"] if b["name"] == "QUANT")["to_read"] == 1
    with pytest.raises(ValueError, match="is answered"):
        again.answer(q["id"], "Twice", [], NOW)
    again.close(q["id"], NOW)
    assert not w.waiting() and w.state(NOW)["requests"][0]["status"] == "DONE"


def test_a_wrong_guess_can_be_handed_on_or_taken_back():
    w = room()
    q = w.ask("FORTRESS", "why did we lose", NOW)
    assert q["answers"][0]["read_as"] == "What can I still lose?"
    w.reopen(q["id"], NOW)
    assert len(w.waiting()) == 1
    w.drop(q["id"], NOW)
    assert not w.waiting()
    with pytest.raises(ValueError, match="is dropped"):
        w.drop(q["id"], NOW)


def test_claude_answers_only_when_switched_on_and_within_its_allowance():
    hard = "Which of my last trades broke the plan, and what did they have in common?"
    off = room(claude=(quiet := Fake()))
    off.ask("TITAN", hard, NOW)
    off.work(threading.Lock(), CLOCK)
    assert not quiet.seen and len(off.waiting()) == 1
    w = room(claude=(f := Fake("You lost 77.5 points.")), chat=ON)
    for _ in range(5):
        w.ask("TITAN", hard, NOW)
    w.k.pause(NOW)
    w.work(threading.Lock(), CLOCK)
    assert not f.seen
    w.k.resume(NOW)
    w.work(threading.Lock(), CLOCK)
    assert len(f.seen) == 3 and len(w.waiting()) == 2 and w.spent(NOW) == (3, 0.09)                 # the cap holds, the rest still waits
    a = w.requests[min(w.requests)]["answers"][0]
    assert a["by"] == "Claude" and a["not_in_evidence"] == ["77.5"] and '"readiness"' in f.seen[0][1] and "cannot loosen a limit" in f.seen[0][1]


def test_a_failed_call_is_shown_and_not_paid_for_again():
    w = room(claude=(f := Fake(error="API status 529")), chat=ON)
    q = w.ask("QUANT", "What would settle the question of the wider stop?", NOW)
    for _ in range(3):
        w.work(threading.Lock(), CLOCK)
    assert len(f.seen) == 1 and w.state(NOW)["requests"][0]["failed"] == "API status 529" and w.spent(NOW) == (1, 0.03)
    w.reopen(q["id"], NOW)
    w.work(threading.Lock(), CLOCK)
    assert len(f.seen) == 2


def test_an_answer_to_a_request_taken_back_meanwhile_is_kept_but_stays_closed():
    w = room(chat=ON)
    q = w.ask("QUANT", "What would settle the question of the wider stop?", NOW)
    w.k.claude = Fake(during=lambda: w.drop(q["id"], NOW))
    w.work(threading.Lock(), CLOCK)
    assert w.requests[q["id"]]["status"] == "DROPPED" and len(w.requests[q["id"]]["answers"]) == 1 and w.spent(NOW)[0] == 1


# ---- the doors -----------------------------------------------------------------------------------------------------
def test_the_page_can_ask_note_and_hand_on(home):
    with TestClient(server.create(clock=CLOCK)) as c:
        do = lambda **b: c.post("/api/workspace", json=b, headers=H)
        assert c.post("/api/workspace", json={"action": "ask", "to": "GHOST", "text": "hi there"}).status_code == 403          # another site cannot do this
        assert do(action="ask", to="GHOST", text="How is volume?").json()["status"] == "DONE"
        n = do(action="ask", to="REAPER", text="What is the best reason not to buy gold after 9:30?").json()
        assert n["status"] == "WAITING" and do(action="pin", text="Only MNQ").json() == {"recorded": True}
        s = c.get("/api/state").json()["workspace"]
        assert s["notes"][0]["text"] == "Only MNQ" and len(s["bots"]) == 13 and s["requests"][0]["id"] == n["id"] and not s["chat"]["enabled"]
        assert do(action="drop", id=n["id"]).status_code == 200 and do(action="unpin", id=s["notes"][0]["id"]).status_code == 200
        assert do(action="done", id=999).status_code == 422 and "no request 999" in do(action="done", id=999).json()["detail"] and do(action="ask", to="GHOST", text="x").status_code == 422


def test_claude_code_can_read_and_answer_from_the_terminal(run, monkeypatch):
    assert "No bars are stored" in run('bots ask GHOST "how is volume?"')[1]
    assert "/blackline-work" in run('bots ask QUANT "Compare a stop of 0.40 and 0.75 ATR"')[1]
    line = run("bots waiting")[1]
    n = line.split()[0]
    assert "QUANT" in line and json.loads(run("bots evidence quant")[1])["you_are"] == "QUANT"
    monkeypatch.setattr("sys.stdin", StringIO("Not enough evidence yet.\nIt needs 30 setups.\n\n- Only 12 have settled\n- Missing: 0.88 of the data\n"))
    out = run(f"bots answer {n}")[1]
    assert "Filed on QUANT's desk" in out and "0.88" in out and run("bots waiting")[1].strip() == "Nothing is waiting."
    assert "1 to read" in run("bots")[1] and "Recorded" in run(f"bots done {n}")[1]
    assert run("bots ask NOBODY hello")[0] == 1 and "Note " in run('bots note "Only MNQ"')[1] and "agents: " in run("verify")[1]
