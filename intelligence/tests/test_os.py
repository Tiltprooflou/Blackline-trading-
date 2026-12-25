"""The agents' operating system: the clock, the mail, the permissions and everything that can go wrong."""
import threading
import time
from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from blackline import agents, demo, jobs, kernel, server, state
from blackline.clock import NY
from blackline.config import founder, raw, scoring
from blackline.desk import Desk
from blackline.jobs import Note
from blackline.kernel import Denied, Kernel, Plan
from blackline.ledger import Ledger

H = {"X-Blackline": "1"}
T = lambda s: datetime.fromisoformat(s).replace(tzinfo=NY)
TUE = "2027-02-02 "


@pytest.fixture
def make(monkeypatch):
    """A kernel with jobs written for the test. `make(jobs, ledger=...)` on the same ledgers acts like a restart."""
    live = Ledger()

    def build(table: dict, led=None, sent=None, claude=None, stamp=lambda: None, feeds=lambda now: {}, **top):
        for name, (fn, _) in table.items():
            monkeypatch.setitem(jobs.HANDLERS, name, fn)
        plan = raw("os.yaml") | {"jobs": {n: {"does": "test"} | spec for n, (_, spec) in table.items()}} | top
        k = Kernel(Desk(founder(), scoring(), live, Ledger(book="shadow")), led or Ledger(book="os"), feeds=feeds, stamp=stamp, plan=plan, claude=claude,
                   send=(lambda t: sent.append(t) or "sent") if sent is not None else lambda t: "sent")
        return k
    return build


def kinds(k):
    return [(r["ref"], r["payload"]["status"]) for r in k.led.records("job")]


# ---- the schedule ------------------------------------------------------------------------------------
def test_every_agent_has_work_and_the_written_schedule_is_the_real_one():
    plan, specs = Plan.model_validate(raw("os.yaml")), agents.load()
    assert {kernel.owner(n) for n in plan.jobs} == set(specs) and set(plan.jobs) == set(jobs.HANDLERS)
    for name, j in plan.jobs.items():
        for t in j.at:
            assert t in specs[kernel.owner(name)].sections[12], f"{name} runs at {t}, which {specs[kernel.owner(name)].file} section 12 does not mention"


def test_jobs_run_once_at_their_time_and_not_on_a_holiday(make):
    ran = []
    k = make({"echo.day": (lambda kit: ran.append(kit.now) or Note("x"), {"at": ["16:30"]})})
    for t in ("16:29", "16:30", "16:31", "16:32"):
        k.tick(T(TUE + t))
    assert len(ran) == 1 and kinds(k) == [("echo.day", "DONE")]
    j = k.plan.jobs["echo.day"]
    assert list(kernel.due_times(j, T("2027-01-01 00:00"), T("2027-01-03 23:00"))) == []          # New Year's Day and a weekend
    assert [d.day for d in (datetime(2027, 1, 1) + timedelta(days=n) for n in range(59)) if kernel.runs_on("month_end", d.date())] == [29, 26]


def test_what_was_missed_is_listed_and_a_late_job_still_runs(make):
    table = {"echo.day": (lambda kit: Note("a"), {"at": ["09:00"]}), "echo.week": (lambda kit: Note("b"), {"at": ["11:45"]})}
    k = make(table)
    k.tick(T(TUE + "08:00"))
    k2 = make(table, led=k.led)                 # the computer slept from 08:00 to 12:00
    k2.tick(T(TUE + "12:00"))
    assert kinds(k2) == [("echo.day", "MISSED"), ("echo.week", "DONE")]
    assert any("echo.day, missed" in x for x in kernel.Kit(k2, "atlas.x", T(TUE + "12:00")).trouble())
    k2.tick(T(TUE + "12:01"))
    make(table, led=k.led).tick(T(TUE + "12:02"))      # another restart repeats nothing
    assert len(kinds(k2)) == 2


def test_a_first_start_does_not_report_old_jobs_as_missed(make):
    k = make({"echo.day": (lambda kit: Note("a"), {"at": ["09:00", "11:50"]})})
    k.tick(T(TUE + "12:00"))
    assert kinds(k) == [("echo.day", "DONE")]


# ---- failure ------------------------------------------------------------------------------------------
def test_an_error_is_retried_and_those_who_wait_for_it_wait(make):
    tries, order = [], []

    def flaky(kit):
        tries.append(kit.now)
        if len(tries) < 2: raise RuntimeError("feed hiccup")
        order.append("scout")
        return Note("done")
    k = make({"scout.session": (flaky, {"at": ["12:15"]}), "echo.session": (lambda kit: order.append("echo"), {"at": ["12:15"]}),
              "atlas.close": (lambda kit: order.append("atlas"), {"at": ["12:20"], "after": ["scout.session"]})}, retry_wait_sec=600)
    k.tick(T(TUE + "12:15"))
    k.tick(T(TUE + "12:20"))
    assert order == ["echo"]                    # ECHO is not held up, ATLAS waits for SCOUT
    k.tick(T(TUE + "12:26"))
    assert order == ["echo", "scout", "atlas"] and "RuntimeError: feed hiccup (test_os.py:" in next(k.led.records("job"))["payload"]["why"]


def test_a_crash_between_two_tries_loses_nothing(make):
    fail = [True]

    def fn(kit):
        if fail[0]: raise RuntimeError("x")
        return Note("ok")
    k = make({"echo.day": (fn, {"at": ["16:30"]})})
    k.tick(T(TUE + "16:30"))
    fail[0] = False
    k2 = make({"echo.day": (fn, {"at": ["16:30"]})}, led=k.led)
    k2.tick(T(TUE + "16:35"))
    assert kinds(k2) == [("echo.day", "RETRY"), ("echo.day", "DONE")]


def test_a_job_that_keeps_failing_is_parked_and_the_others_go_on(make):
    sent, beats = [], []

    def broken(kit): raise ZeroDivisionError("bad sum")
    k = make({"titan.loss": (broken, {"every_min": 1, "quiet": True}), "sentinel.watch": (lambda kit: beats.append(1), {"every_min": 1, "quiet": True})}, sent=sent)
    for m in range(6):
        k.tick(T(TUE + f"10:0{m}"))
    assert kinds(k) == [("titan.loss", "FAILED")] * 3 and len(beats) == 6           # no hammering after the third
    assert "titan.loss is parked" in sent[0] and len(sent) == 1
    s = k.state(T(TUE + "10:06"))
    assert any(x["key"] == "parked" for x in s["needs"]) and next(t for t in s["team"] if t["name"] == "TITAN")["parked"] == ["titan.loss"]
    assert k.restart("TITAN", T(TUE + "10:07")) == ["titan.loss"]
    k.tick(T(TUE + "10:08"))
    assert len(kinds(k)) == 4


# ---- permissions ----------------------------------------------------------------------------------------
def test_permissions_are_enforced_when_the_job_runs(make):
    def nosy(kit): return Note(str(kit.trades()))
    k = make({"ghost.volume": (nosy, {"at": ["10:00"]}), "echo.session": (nosy, {"at": ["10:00"]})})
    k.tick(T(TUE + "10:00"))
    first, second = k.led.records("job")
    assert first["payload"]["status"] == "FAILED" and "GHOST may not read the trades you logged" in first["payload"]["why"]      # not retried
    assert second["payload"]["status"] == "DONE"
    kit = kernel.Kit(k, "scout.session", T(TUE + "10:00"))
    for reach in (kit.risk, kit.ready, kit.cycle, kit.status, kit.needs, lambda: kit.alert("k", "t"), lambda: kit.expire("x")):
        with pytest.raises(Denied):
            reach()


@pytest.mark.parametrize("change, says", [
    (lambda p: p["team"]["ATLAS"]["may"].append("orders"), "Placing orders and changing limits do not exist"),
    (lambda p: p["team"]["SPECTRE"]["tells"].append("REAPER"), "nobody may write to REAPER"),
    (lambda p: p["team"]["ATLAS"]["may"].append("readiness"), "only TITAN"),
    (lambda p: p["jobs"]["atlas.close"]["after"].append("echo.typo"), "does not exist"),
    (lambda p: p["jobs"]["echo.day"].update(at=["25:00"]), "hour must be"),
    (lambda p: p["jobs"]["echo.day"].update(att=["16:30"]), "Extra inputs")])
def test_a_bad_plan_is_refused(change, says):
    import copy
    p = copy.deepcopy(raw("os.yaml"))
    change(p)
    with pytest.raises(ValidationError, match=says):
        Plan.model_validate(p)


def test_the_kit_offers_no_way_to_trade_or_to_change_a_limit():
    names = {n.lower() for c in (Kernel, kernel.Kit) for n in dir(c)}
    assert not any(w in n for n in names for w in ("order", "submit", "execute", "buy", "sell", "set_size", "set_limit"))


# ---- mail and events -----------------------------------------------------------------------------------------
def test_mail_reaches_only_those_it_was_sent_to(make):
    got = {}
    k = make({"compass.peers": (lambda kit: Note("ES leads"), {"at": ["10:00"]}), **{n: (lambda kit: got.update({kit.agent: [m["headline"] for m in kit.inbox()]}), {"at": ["10:01"]}) for n in ("atlas.prep", "reaper.review", "spectre.roadmap")}})
    k.tick(T(TUE + "10:01"))
    assert got == {"ATLAS": ["ES leads"], "SPECTRE": ["ES leads"], "REAPER": []}


def test_a_logged_loss_wakes_fortress_and_titan(make):
    sent, real = [], raw("os.yaml")["jobs"]
    k = make({n: (jobs.HANDLERS[n], real[n]) for n in ("fortress.log", "titan.loss")}, sent=sent)
    now, led = T(TUE + "10:00"), k.desk.led
    k.tick(now)
    state.set_size(led, k.desk.cfg, now, 25_000)
    k.tick(now + timedelta(seconds=5))
    for m in (30, 31):                                       # two results between two beats wake each job once
        state.log_trade(led, k.desk.cfg, T(TUE + f"10:{m}"), state.Result(symbol="MNQ", side="long", entry=25000, exit=24990, stop=24980, opened=f"10:{m - 5}"))
    k.tick(T(TUE + "10:31") + timedelta(seconds=5))
    assert kinds(k) == [("fortress.log", "DONE"), ("fortress.log", "DONE"), ("titan.loss", "DONE")]
    assert "STOP: Cooldown after a loss" in k.reports[1]["lines"][0] and k.reports[2]["headline"] == "Cooldown until 10:36 ET"
    assert sent == ["COOLDOWN until 10:36 ET after a loss. The next trade may not be bigger than the last."]


def test_a_dead_feed_is_noticed_and_its_plan_expires():
    """Bars wake the desk, so the watch has to work when none arrive."""
    desk, feeds, r = demo.replay(last_days=1)
    sent, now = [], datetime.fromisoformat(r["now"])
    k = Kernel(desk, Ledger(book="os"), feeds=lambda _: feeds, stamp=lambda: "same", send=lambda t: sent.append(t) or "sent",
               plan=raw("os.yaml") | {"jobs": {"atlas.watch": raw("os.yaml")["jobs"]["atlas.watch"]}})
    pid = next(iter(desk.open()))
    k.desk.cfg.data.licensed_sources.append("SYNTHETIC")
    k.tick(now)
    assert desk.states()[pid]["state"] == "QUALIFIED" and not sent
    for m in range(3, 25, 3):
        k.tick(now + timedelta(minutes=m))
    assert desk.states()[pid]["state"] == "EXPIRED" and desk.floor(True, "new_york") == "MONITOR"
    assert len(sent) == 1 and "bars stopped for ES, GC, NQ, YM" in sent[0]
    assert k.reports[0]["headline"].startswith("Bars stopped")


def test_the_whole_day_runs_in_order(monkeypatch):
    desk, _, r = demo.replay(last_days=1, agents=True)
    k = desk.team
    assert {s for _, s in kinds(k)} == {"DONE"} and k.led.verify()[0] and desk.led.verify()[0]
    done = [r["ref"] for r in k.led.records("job")]
    assert done.index("scout.session") < done.index("reaper.review") < done.index("atlas.close") < done.index("atlas.prep", 12) < len(done) - 1 - done[::-1].index("atlas.briefing")
    brief = [x for x in k.reports if x["job"] == "atlas.briefing"][-1]["lines"]
    assert brief[0].startswith("BLACKLINE BRIEFING") and any(x.startswith("GHOST: ") for x in brief) and any(x.startswith("SPECTRE: ") for x in brief)
    assert k.reports[-1]["headline"] == "MNQ short M7 is QUALIFIED" and k.result["floor_state"] == "QUALIFIED"
    assert not list(desk.led.records("alert"))                                         # a replay never reaches a phone


# ---- the founder's controls ------------------------------------------------------------------------------------
def test_pause_from_another_window_stops_everything_until_resumed(make, tmp_path):
    ran, table = [], {"echo.day": (lambda kit: ran.append(1) or Note("x"), {"at": ["10:00", "10:20", "11:30"]})}
    k = make(table, led=Ledger(tmp_path / "os.db", "os"))
    k.tick(T(TUE + "09:59"))
    other = make(table, led=Ledger(tmp_path / "os.db", "os"))
    other.pause(T(TUE + "09:59"), "lunch")
    for t in ("10:00", "10:20", "10:45"): k.tick(T(TUE + t))
    assert not ran and k.state(T(TUE + "10:45"))["paused"]["why"] == "lunch"
    other.resume(T(TUE + "10:46"))
    k.tick(T(TUE + "10:46"))
    assert kinds(k) == [("echo.day", "MISSED"), ("echo.day", "DONE")]


def test_only_one_process_runs_the_agents(make, tmp_path):
    a, b = make({}), make({})
    assert a.claim(tmp_path / "os.lock") and not b.claim(tmp_path / "os.lock")
    a._hold.close()
    assert b.claim(tmp_path / "os.lock")


def test_a_weekly_report_asked_for_on_saturday_covers_the_week_that_ended(make):
    k = make({"echo.week": (jobs.HANDLERS["echo.week"], raw("os.yaml")["jobs"]["echo.week"])})
    fri = T("2027-02-05 10:30")
    state.log_trade(k.desk.led, k.desk.cfg, fri, state.Result(symbol="MES", side="long", entry=7000, exit=7005, stop=6997, opened="10:05"))
    assert k.run("echo.week", T("2027-02-06 11:00"))["report"]["headline"].startswith("This week: 1 trade logged, +$22.50")
    with pytest.raises(ValueError, match="no job is called"):
        k.run("echo.wek", fri)


# ---- comments by a language model ----------------------------------------------------------------------------------
class Fake:
    def __init__(self, summary="At most $125 on the next trade."):
        self.asked, self.summary = [], summary

    def ask(self, name, text, shape):
        self.asked.append((name, text))
        return (shape(summary=self.summary, points=[], question=""), {"usd_estimate": 0.4}) if self.summary else (None, {"error": "API status 529"})


def comment(make, fake, jobs_=5, **caps):
    table = {f"echo.t{n}": (lambda kit: Note("At most $125 on the next trade"), {"at": ["10:00"], "write_up": n < 4}) for n in range(jobs_)}
    k = make(table, claude=fake, write_ups={"enabled": True, "max_per_day": 10, "max_usd_per_day": 1.0} | caps)
    k.tick(T(TUE + "10:00"))
    k.write_ups(threading.Lock(), lambda: T(TUE + "10:00"))
    return k


def test_comments_stay_inside_the_daily_budget_and_beside_the_report(make):
    k = comment(make, f := Fake())
    assert len(f.asked) == 3                                  # 0.40 + 0.40 + 0.40 passes $1.00, so the fourth is not asked
    assert k.reports[0]["headline"] == "At most $125 on the next trade" and k.reports[0]["write_up"]["text"]["summary"] and k.reports[4]["write_up"] is None
    assert len(comment(make, f2 := Fake(), max_per_day=1).reports) and len(f2.asked) == 1
    assert comment(make, Fake("Gold will reach 4,321."), max_per_day=1).reports[0]["write_up"]["not_in_evidence"] == ["4,321"]
    down = comment(make, f3 := Fake(None), jobs_=1)
    assert len(f3.asked) == 1 and down.reports[0]["write_up"] == {"log": {"error": "API status 529"}, "text": None}         # not asked again
    assert not comment(make, f4 := Fake(), enabled=False).reports[0]["write_up"] and not f4.asked


# ---- the server, the page and the terminal -------------------------------------------------------------------------
def test_the_page_can_steer_the_agents(home):
    now = T(TUE + "09:45")
    c = TestClient(server.create(clock=lambda: now))
    s = c.get("/api/state").json()["agents"]
    assert not s["running"] and [x["key"] for x in s["needs"]] == ["size", "calendar", "readiness", "costs"]
    assert c.post("/api/calendar", json={"trade_date": "2027-02-01"}, headers=H).status_code == 409
    assert c.post("/api/calendar", json={"trade_date": "2027-02-02"}, headers=H).json() == {"confirmed": "2027-02-02"}
    assert c.post("/api/readiness", json={"sleep": 7, "stress": 2, "plan_written": True, "distractions": False}, headers=H).json()["status"] == "READY"
    c.post("/api/account", json={"size": 25000}, headers=H)
    assert [x["key"] for x in c.get("/api/state").json()["agents"]["needs"]] == ["costs"]
    act = lambda **b: c.post("/api/agents", json=b, headers=H)
    assert act(action="run", target="fortress.limits").json()["report"]["headline"] == "At most $125.00 on the next trade"
    assert act(action="run", target="nope").status_code == 422 and c.post("/api/agents", json={"action": "pause"}).status_code == 403
    assert act(action="pause", why="break").json()["paused"] and c.get("/api/state").json()["agents"]["paused"]["why"] == "break"
    assert not act(action="resume").json()["paused"]


def test_bars_wake_the_desk_unless_the_agents_are_paused(home, nq):
    t = nq.index[-1]
    now = (t + timedelta(minutes=5, seconds=2)).to_pydatetime()
    c = TestClient(server.create(clock=lambda: now))
    body = {"source": "test-feed", "markets": {"NQ": [{"time": str(i), **{k: float(v) for k, v in r.items()}} for i, r in nq.iloc[-3000:-1].iterrows()]}}
    c.post("/api/agents", json={"action": "pause"}, headers=H)
    assert c.post("/ingest/bars", json=body, headers=H).json()["agents"] == "paused" and c.get("/api/state").json()["briefing"] == "No desk cycle has run yet."
    c.post("/api/agents", json={"action": "resume"}, headers=H)
    body["markets"]["NQ"] = [{"time": str(t), **{k: float(v) for k, v in nq.iloc[-1].items()}}]
    assert c.post("/ingest/bars", json=body, headers=H).json()["agents"] == "awake" and c.get("/api/state").json()["briefing"].startswith("BLACKLINE BRIEFING")


def test_the_agents_start_and_stop_with_the_server(run):
    beat = lambda c: c.get("/api/state").json()["agents"]
    with TestClient(server.create()) as a:
        for _ in range(100):
            if beat(a)["running"]: break
            time.sleep(0.05)
        assert beat(a)["running"] and beat(a)["fault"] is None
        with TestClient(server.create()) as b:                 # a second window shows them and leaves them alone
            assert beat(b)["running"] and sum(t.name == "agents" for t in threading.enumerate()) == 1
        assert "working, last heartbeat" in run("os")[1]
    assert "NOT RUNNING" in run("os")[1]


def test_a_bad_beat_does_not_stop_the_loop(make, tmp_path):
    k, beats, stop = make({}, tick_sec=0.01), [], threading.Event()

    def clock():
        beats.append(1)
        if len(beats) == 1: raise RuntimeError("clock trouble")
        if len(beats) == 4: stop.set()
        return T(TUE + "10:00")
    assert k.claim(tmp_path / "os.lock")
    k.loop(threading.Lock(), clock, stop)
    assert len(beats) == 4 and k.led.noted("fault") is None and k.led.noted("heartbeat") is None


def test_the_terminal_shows_and_steers_the_agents(run):
    code, out = run("os")
    assert code == 0 and "NEEDS YOU  Set your account size" in out and "REAPER" in out and "has not run yet" in out
    assert "No account size is set" in run("os run fortress.limits")[1] and "FORTRESS: No account size" in run("os reports")[1]
    assert "Paused" in run("os pause --why break")[1] and "PAUSED since" in run("os")[1] and "Resumed" in run("os resume")[1]
    assert "Nothing of TITAN is parked" in run("os restart TITAN")[1]
    assert run("os run echo.wek")[0] == 1 and "agents: " in run("verify")[1]
