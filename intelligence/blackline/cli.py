"""The `blackline` command. Everything the founder and the agents do by hand goes through here."""
from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime, timedelta
from pathlib import Path

import pandas as pd
import yaml

from . import ROOT, state as st
from .clock import NY, session_at, trade_date
from .config import founder, raw, scoring, var_dir
from .contracts import spec
from .desk import Desk, added_events, briefing, event_status
from .events import scheduled
from .ledger import Ledger
from .risk import Account, limits, monitor, widest_stops


def load_env(p: Path = ROOT / ".env"):
    """Reads KEY=value lines. Real environment variables win."""
    if p.exists():
        for line in p.read_text().splitlines():
            k, sep, v = line.partition("=")
            if sep and v.strip() and not k.strip().startswith("#"):
                os.environ.setdefault(k.strip(), v.strip())


def when(s: str | None) -> datetime:
    return datetime.fromisoformat(s).replace(tzinfo=NY) if s else datetime.now(NY)


def show(x):
    print(json.dumps(x, indent=2, default=str))


class App:
    def __init__(self):
        self.live, self.shadow, self.research = st.books()
        self.cfg = founder()
        self.desk = Desk(self.cfg, scoring(), self.live, self.shadow)

    # ---- desk ----
    def status(self, a):
        now = datetime.now(NY)
        sess, may = session_at(now, self.cfg)
        ev = event_status(self.live, self.cfg, now)
        print(f"{now:%Y-%m-%d %H:%M} ET   trade date {trade_date(now)}   session {sess or 'none'}   entries {'allowed' if may and not ev.blocks_entries else 'not allowed'}")
        print("Events   " + ("GREEN: " if ev.level == "GREEN" else "") + "; ".join(ev.reasons))
        feeds = st.stored_feeds(self.live)
        for m in self.cfg.instruments:
            h = feeds[m].health(now, self.cfg, False) if m in feeds else None
            print(f"Feed {m}  " + ("NOT CONNECTED: no bars stored" if h is None else "ready" if h["ok"] else "SUSPENDED: " + "; ".join(h["problems"])))
        self.standing(now)
        ok, why = self.live.verify()
        print(f"Ledger   {'intact' if ok else 'DAMAGED'}: {why}")
        for k, v in st.integrations().items():
            print(f"{k}: {v}")

    def cycle(self, a):
        """One desk cycle. With --at it is a replay in a temporary ledger, so practice never enters the live record."""
        now, desk = when(a.at), self.desk
        feeds = st.stored_feeds(self.live, now if a.at else None)
        account = st.account(self.live, self.cfg, now)
        if a.at:
            led = Ledger()
            led.append("calendar.confirmed", {"trade_date": trade_date(now).isoformat(), "by": "replay"}, "FOUNDER", ts=now)
            for r in self.live.records("fundamental"):
                led.append("fundamental", r["payload"], r["actor"], ts=now)
            desk = Desk(self.cfg, scoring(), led, Ledger(book="shadow"))
            size = st.account_size(self.live, datetime.now(NY))
            account = Account(size) if size else None
        council = None
        if a.llm:
            if not raw("agents.yaml")["enabled"]:
                sys.exit("Language models are off. Set enabled: true in config/agents.yaml first. Each round costs money.")
            from .agents import Council
            council = Council(desk.led)
        return desk.cycle(feeds, now, account=account, replay=bool(a.at), council=council)

    def brief(self, a):
        r = self.cycle(a)
        if a.json:
            return show({k: v for k, v in r.items() if k != "packets"})
        if a.at:
            print("REPLAY with your account size and no trades taken. Nothing was recorded.")
        print(briefing(r, self.cfg))

    def packet(self, a):
        r = self.cycle(argparse.Namespace(at=a.at, llm=False, account=None))
        if a.market not in r["packets"]:
            sys.exit(f"No bars stored for {a.market}.")
        show(r["packets"][a.market])

    def check(self, a):
        now = datetime.now(NY)
        p, d = st.check_trade(self.live, self.cfg, now, a.symbol, a.side, a.entry, a.stop, a.target, a.qty, a.plan, a.contract)
        print(f"{d.verdict}" + (f" up to {d.max_qty}" if d.max_qty else "") + f"   {a.symbol} {a.side} {a.entry:.10g} stop {a.stop:.10g} target {a.target:.10g}   id {p.thesis_id}")
        for kind, text in st.explain(p, d): print(f"  {({'Failed': 'FAILED'}.get(kind) or kind.lower()):<8}{text}" if kind else text)
        print("No order was placed. This system cannot place orders.")
        return 0 if d.max_qty else 2

    def object(self, a):
        d = self.desk.object(a.plan, a.agent, a.level, a.evidence, datetime.now(NY))
        print(f"{a.plan}: {d['state']}. {d['reasons'][0]}")

    def resolve(self, a):
        now = datetime.now(NY)
        d = self.desk.reconsider(a.plan, st.stored_feeds(self.live), now, account=st.account(self.live, self.cfg, now), resolutions={a.conflict: a.evidence})
        print(f"{a.plan}: {d['state']}. {d['reasons'][0]}")

    def decide(self, a):
        if st.idea(self.live, a.plan) is None:
            sys.exit(f"No plan or check with the id {a.plan}.")
        self.live.append("founder.decision", {"action": a.action.upper(), "why": a.why}, "FOUNDER", ref=a.plan)
        print(f"Recorded: {a.action.upper()} {a.plan}. This is a note. No order was placed." + (" Log the result with `blackline trade` when it closes: no other trade is approved until you do." if a.action == "taken" else ""))

    # ---- inputs ----
    def bars(self, a):
        print(st.store_bars(self.live, a.market, st.load_csv(a.file, a.tz), a.source))
        if a.source not in self.cfg.data.licensed_sources:
            print(f"'{a.source}' is not in data.licensed_sources. Replay and backtests work. Live briefings stay suspended until you confirm the licence and add it.")

    def account(self, a):
        """Your account size and the limits that follow from it."""
        now = datetime.now(NY)
        if a.size is not None:
            start = st.set_size(self.live, self.cfg, now, a.size)
            if start != trade_date(now):
                print(f"Recorded. You are down, so the bigger size starts on {start:%A %B %d}. Until then the old limits stand. From that day:")
        size = a.size if a.size is not None else st.account_size(self.live, now)
        if size is None:
            sys.exit("No account size is set. Example for a $25,000 account: blackline account 25000")
        lim, r = limits(size, self.cfg), self.cfg.risk
        print(f"Account size ${size:,.0f}. It stays on this computer.")
        print(f"  Per trade   ${lim.per_trade:,.2f}   ({r.risk_per_trade_pct:.10g}%)")
        print(f"  Per day     ${lim.daily:,.2f}   ({r.daily_loss_pct:.10g}%)")
        print(f"  Per week    ${lim.weekly:,.2f}   ({r.weekly_stop_after_daily_limits:.10g} daily limits)")
        print("Widest stop one contract can carry: " + ", ".join(f"{k} {v:.10g} points" if v else f"{k} none" for k, v in widest_stops(size, self.cfg).items()) + ".")
        print("The percentages are in config/founder.yaml. Change the size here when your balance changes.")

    def standing(self, now):
        account = st.account(self.live, self.cfg, now)
        if account is None:
            return print("Risk     NO ACCOUNT SIZE: run `blackline account 25000` with your own size")
        k = monitor(account, self.cfg, now)
        print(f"Day      {k['day_pnl']:+.2f}, {k['day_left']:.2f} of {k['limits']['daily']:.2f} left. At most {k['limits']['per_trade']:.2f} a trade.")
        print(f"Week     {k['week_pnl']:+.2f}, {k['week_left']:.2f} of {k['limits']['weekly']:.2f} left.")
        if k["session"]:
            print(f"Trades   {k['session_trades']} of {k['session_limit']} used this session")
        for x in k["stops"]: print(f"STOP     {x}")
        for x in k["alerts"]: print(f"ALERT    {x}")

    def calendar(self, a):
        now = datetime.now(NY)
        td = trade_date(now)
        if a.action == "add":
            if not (a.name and a.at and a.impact):
                sys.exit("calendar add needs --name, --at and --impact")
            self.live.append("event.added", {"name": a.name, "at": when(a.at).isoformat(), "impact": a.impact, "source": a.source}, "FOUNDER")
        if a.action == "confirm":
            self.live.append("calendar.confirmed", {"trade_date": td.isoformat(), "by": "founder"}, "FOUNDER")
            print(f"Calendar for {td} confirmed.")
        for e in scheduled(added_events(self.live)):
            if timedelta(0) <= e["at"] - now <= timedelta(days=a.days):
                print(f"{e['at']:%a %b %d %H:%M} ET  {e['impact']:<7} {e['name']}")
        if a.action == "show":
            print(f"Check bls.gov, bea.gov and federalreserve.gov for anything missing, then run `blackline calendar confirm` for {td}.")

    def outlook(self, a):
        self.live.append("fundamental", {"trade_date": trade_date(datetime.now(NY)).isoformat(), "market": a.market, "bias": a.bias, "why": a.why, "invalidation": a.invalidation}, "ORACLE", ref=a.market)
        print(f"{a.market} outlook recorded: {a.bias}.")

    def disruption(self, a):
        self.live.append("disruption", {"text": "" if a.clear else a.text}, "SENTINEL")
        print("Disruption cleared." if a.clear else "Status is RED until you run `blackline disruption --clear`.")

    # ---- review ----
    def readiness(self, a):
        from .journal import readiness
        r = readiness(a.sleep, a.stress, a.plan_written, a.calendar_reviewed, a.distractions)
        self.live.append("readiness", r | {"trade_date": trade_date(datetime.now(NY)).isoformat()}, "TITAN")
        print(r["status"], *r["flags"], r["suggestion"], sep="\n")

    def trade(self, a):
        now = datetime.now(NY)
        t = st.log_trade(self.live, self.cfg, now, st.Result(symbol=a.symbol, side=a.side, entry=a.entry, exit=a.exit, qty=a.qty, stop=a.stop, opened=a.opened, closed=a.closed, a_plus=a.a_plus,
                                                             commission=a.commission, plan=a.plan, notes=a.notes, fix=a.fix))
        print(f"{'Corrected' if a.fix else 'Logged'} {t.id}: {t.symbol} {a.side} {t.qty}, {t.pnl:+.2f} USD after costs, {t.r:+.2f}R" + (f", for {t.decision_id}" if t.decision_id else ""))
        self.standing(now)

    def undo(self, a):
        st.remove_trade(self.live, a.id, a.why)
        print(f"{a.id} no longer counts. The audit record keeps it and your reason.")
        self.standing(datetime.now(NY))

    def imports(self, a):
        from .journal import import_csv, match_logged
        good, bad = import_csv(a.file, yaml.safe_load(Path(a.map).read_text()), tz=a.tz)
        new, matched = match_logged(good, st.trades(self.live))
        for t in new:
            self.live.append("trade", t.model_dump(mode="json"), "ECHO", ref=t.id)
        print(f"Confirmed {matched} you logged, added {len(new) - matched} new, skipped {len(good) - len(new)} already on file, could not read {len(bad)}. Compare the total with your statement: {sum(t.pnl for t in good):+.2f} USD in this file.")
        print(*bad, sep="\n")

    def journal(self, a):
        from .journal import discipline, performance
        ts = st.trades(self.live)
        if a.day:
            d = trade_date(datetime.now(NY)) if a.day == "today" else datetime.fromisoformat(a.day).date()
            day = [t for t in ts if trade_date(t.exit_time) == d]
            return show(discipline(day, self.cfg) if day else {"trade_date": str(d), "trades": 0})
        show(performance(ts, self.cfg, only_verified=a.confirmed))

    def milestone(self, a):
        from .journal import milestone
        if a.payout:
            self.live.append("payout", {"date": a.date or datetime.now(NY).date().isoformat(), "amount": a.payout}, "FOUNDER")
        m = self.cfg.milestone
        size = st.account_size(self.live, datetime.now(NY))
        show(milestone(m.monthly_payout_usd, m.profit_split, limits(size, self.cfg).per_trade if size else None, size))

    def shadows(self, a):
        for m, f in st.stored_feeds(self.live).items():
            self.desk.shadow.resolve(f.ctx, spec(m).micro or m)
        show(self.desk.shadow.report())

    # ---- research ----
    def backtest(self, a):
        from . import backtest as bt
        from .data import check, load_csv
        from .features import Ctx
        from .setups import Params
        df, micro = load_csv(a.file, a.tz), spec(a.market).micro or a.market
        q, cut = check(df), pd.Timestamp(a.holdout_from).date()
        if not q.ok:
            sys.exit("Data rejected: " + "; ".join(q.errors))
        ctx, lab = Ctx(df, spec(a.market)), bt.Research(self.research)
        models, family = a.models.split(",") if a.models else None, f"{a.market}:{a.models or 'all'}"
        what = {"market": a.market, "models": a.models or "all", "params": a.params or "", "data": a.source}
        params = Params(**json.loads(a.params)) if a.params else Params()
        size = a.size or st.account_size(self.live, datetime.now(NY))
        if not size:
            sys.exit("Your limits depend on an account size. Set it with `blackline account`, or pass --size for this test.")
        n = lab.trial(family, what)
        run = dict(commission=a.commission, size=size, models=models, params=params)
        if a.open_holdout:
            lab.open_holdout(family, a.source, cut, ctx.t[-1].date(), a.hypothesis or "")
            t = bt.simulate(ctx, micro, self.cfg, scoring(), start=cut, **run)
        else:
            t = bt.simulate(ctx, micro, self.cfg, scoring(), end=cut - timedelta(days=1), **run)
        m = bt.metrics(t)
        rep = {"part": "HOLDOUT" if a.open_holdout else "development, holdout sealed from " + str(cut), "source": a.source, "data_warnings": q.warnings, "variants_tried": n,
               "hurdle_t": round(bt.hurdle(n), 2), "verdict": bt.verdict(m, n), "metrics": m,
               **{f"by_{k}": {g: {j: v[j] for j in ("trades", "sample", "win_rate", "expectancy_r") if j in v} for g, v in bt.breakdown(t, k).items()} for k in ("model", "session", "hour", "regime", "grade")}}
        if len(t) >= 30:
            rep["lose_10_percent_before_making_10"] = bt.monte_carlo(t.r.to_numpy(), risk_usd=limits(size, self.cfg).per_trade, drawdown=size / 10, target=size / 10, trailing=False)
            rep["score_vs_outcome"] = {k: v for k, v in bt.score_calibration(t).items() if k != "by_grade"}
        self.research.append("report", {"title": family} | what | {k: rep[k] for k in ("part", "verdict", "variants_tried", "hurdle_t", "metrics")}, "QUANT")
        show(rep)
        if "synthetic" in a.source.lower():
            print("SYNTHETIC DATA: this shows that the software runs. It says nothing about any market.")

    # ---- system ----
    def log(self, a):
        led = self.shadow if a.shadow else self.live
        for r in led.records(a.kind, a.ref, a.limit):
            print(json.dumps(r, default=str))

    def verify(self, a):
        bad = 0
        for name, led in (("live", self.live), ("shadow", self.shadow), ("research", self.research), ("agents", Ledger(var_dir() / "os.db", "os"))):
            ok, why = led.verify()
            bad |= not ok
            print(f"{name}: {why}")
        return int(bad)

    def kernel(self):
        from .kernel import Kernel
        return Kernel(self.desk, Ledger(var_dir() / "os.db", "os"), feeds=lambda t: st.stored_feeds(self.live, t), stamp=st.bars_stamp)

    def bots(self, a):
        """The workspace from a terminal. Claude Code uses it to read and answer what waits."""
        from .workspace import Workspace
        now, w, act, words = datetime.now(NY), Workspace(self.kernel()), a.action, a.words
        clock = lambda t: f"{datetime.fromisoformat(t).astimezone(NY):%a %H:%M}"
        number = lambda: int(words[0]) if words and words[0].isdigit() else sys.exit(f"Give its number: `blackline bots {act} 12`")

        def told(q):
            for x in q["answers"]:
                print(f"{x['bot']}: {x['text']}", *(f"  {l}" for l in x["lines"]), sep="\n")
        if act == "list":
            s = w.state(now)
            for b in s["bots"]:
                print(f"{b['name']:<9}{b['title']}" + (f"   {b['waiting']} waiting" if b["waiting"] else "") + (f"   {b['to_read']} to read" if b["to_read"] else ""), f"         Ask: {' / '.join(b['asks'])}", sep="\n")
            for n in s["notes"]: print(f"Note {n['id']}: {n['text']}")
        elif act == "ask":
            if len(words) < 2:
                sys.exit('Name a bot and your question: `blackline bots ask GHOST "how is volume?"`')
            q = w.ask(words[0], " ".join(words[1:]), now)
            told(q) if q["answers"] else print(f"Request {q['id']} waits on {q['to']}'s desk. " + ("Claude answers it while `blackline serve` runs." if w.k.plan.chat.enabled else "Open Claude Code in this folder and type /blackline-work to have it answered."))
        elif act == "waiting":
            print(*([f"{q['id']}  {q['to']}  {clock(q['at'])}  {q['text']}" for q in w.waiting()] or ["Nothing is waiting."]), sep="\n")
        elif act == "evidence":
            show(w.evidence(words[0] if words else "", now))
        elif act == "answer":
            rid = number()
            body = [x.strip() for x in (" ".join(words[1:]) or sys.stdin.read()).strip().splitlines()]
            cut = body.index("") if "" in body else len(body)          # the first paragraph is the answer, each later line a point
            q = w.answer(rid, " ".join(body[:cut]), [x.removeprefix("- ") for x in body[cut:] if x], now)
            print(f"Filed on {q['to']}'s desk." + (f" Marked as not from the desk's own data: {', '.join(bad)}" if (bad := q["answers"][-1]["not_in_evidence"]) else ""))
        elif act == "note":
            print(f"Note {w.pin(' '.join(words), now)} is up. Every bot that uses Claude reads it.")
        else:
            {"done": w.close, "reopen": w.reopen, "drop": w.drop, "unnote": w.unpin}[act](number(), now)
            print("Recorded.")

    def os(self, a):
        """The agents' operating system, from a terminal. It shares its record with a running `blackline serve`."""
        now, k = datetime.now(NY), self.kernel()
        clock = lambda t: f"{datetime.fromisoformat(t).astimezone(NY):%a %H:%M}"
        if a.action in ("run", "restart") and not a.target:
            sys.exit(f"Name one: `blackline os {a.action} " + ("atlas.prep`" if a.action == "run" else "TITAN`"))
        if a.action == "pause":
            k.pause(now, a.why)
            return print("Paused. No agent runs and no alert is sent until `blackline os resume`. Your limits still apply to every `blackline check`.")
        if a.action == "resume":
            k.resume(now)
            return print("Resumed. " + ("The agents pick up what is still useful." if k.state(now)["running"] else "Start `blackline serve` to run them."))
        if a.action == "restart":
            hit = k.restart(a.target, now)
            return print(f"Back at work: {', '.join(hit)}." if hit else f"Nothing of {a.target.upper()} is parked.")
        if a.action == "run":
            r = k.run(a.target, now)
            rep = r["report"]
            print(*([f"{rep['agent']}: {rep['headline']}"] + [f"  {x}" for x in rep["lines"]] if rep else ["Nothing new to report." if r["status"] == "DONE" else f"It failed: {r['why']}"]), sep="\n")
            return int(r["status"] != "DONE")
        s = k.state(now)
        if a.action == "reports":
            for r in s["reports"][:a.limit][::-1]:
                print(f"{clock(r['at'])}  {r['agent']}: {r['headline']}", *(f"             {x}" for x in r["lines"]), sep="\n")
            return
        print("Agents   " + (f"PAUSED since {clock(s['paused']['at'])}. Run `blackline os resume`" if s["paused"] else f"working, last heartbeat {s['age_sec']}s ago" if s["running"] else "NOT RUNNING. Start them with `blackline serve`"))
        if s["fault"]: print(f"FAULT    {s['fault']}")
        for x in s["needs"]: print(f"{'NEEDS YOU' if x['blocks'] else 'you could'}  {x['text']}: {x['how']}")
        for t in s["team"]:
            print(f"{t['name']:<9}" + ("PARKED " + ", ".join(t["parked"]) if t["parked"] else f"last {clock(t['last']['at'])} {t['last']['why']}" if t["last"] else "has not run yet") + (f". Next {clock(t['next']['due'])} {t['next']['job']}" if t["next"] else ""))

    def docs(self, a):
        n = 0
        for p, text in generated().items():
            if not p.exists() or p.read_text() != text:
                n += 1
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text(text)
        print(f"{n} generated files updated.")

    def demo(self, a):
        from .demo import dashboard
        out = Path(a.out or var_dir() / "demo.html")
        out.write_text(dashboard())
        print(f"SYNTHETIC demo written to {out}")

    def serve(self, a):
        import uvicorn
        from .server import create
        if a.host not in ("127.0.0.1", "localhost", "::1") and not os.environ.get("BLACKLINE_TOKEN"):
            sys.exit("Refusing to listen beyond this computer without BLACKLINE_TOKEN. See .env.example.")
        uvicorn.run(create(), host=a.host, port=a.port, log_level="warning", proxy_headers=False)


def generated() -> dict[Path, str]:
    from .agents import exports
    from .kernel import Plan, markdown as schedule
    from .setups import markdown
    rows = "\n".join("| " + " | ".join(c) + " |" for c in st.COMPONENTS)
    status = ("# Component status\n\nGenerated from `blackline/state.py` by `blackline docs`.\n\n"
              "Every component below is designed. **None is connected to a live market or broker, and none is production-ready.**\n\n"
              f"| Component | Implemented | Tested | Connected | Needed before production |\n|---|---|---|---|---|\n{rows}\n")
    return exports() | {ROOT / "docs/SETUPS.md": markdown() + "\n", ROOT / "docs/STATUS.md": status, ROOT / "docs/SCHEDULE.md": schedule(Plan.model_validate(raw("os.yaml")))}


def parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="blackline", description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)

    def cmd(name, fn, help, *args):
        p = sub.add_parser(name, help=help)
        for names, kw in args:
            p.add_argument(*names, **kw)
        p.set_defaults(fn=fn)
    arg = lambda *n, **k: (n, k)
    at = arg("--at", help='replay at "YYYY-MM-DD HH:MM" New York time')
    market = arg("market", choices=raw("founder.yaml")["instruments"])
    flag = lambda n, h: arg(n, action="store_true", help=h)

    cmd("status", App.status, "is everything ready, and where do you stand?")
    cmd("brief", App.brief, "run one desk cycle and print the briefing", at, flag("--llm", "add the language-model council (costs money)"), flag("--json", "full result"))
    cmd("packet", App.packet, "evidence for one market, with no plan in it", market, at)
    cmd("check", App.check, "ask FORTRESS about one trade", arg("symbol"), arg("side", choices=["long", "short"]), arg("entry", type=float), arg("stop", type=float), arg("target", type=float),
        arg("--qty", type=int, default=1), arg("--plan"), arg("--contract", help="e.g. MNQH2027"))
    cmd("object", App.object, "file an objection against an open plan", arg("plan"), arg("agent"), arg("level", choices=["significant", "critical"]), arg("evidence"))
    cmd("resolve", App.resolve, "settle a conflict with evidence and judge the plan again", arg("plan"), arg("conflict", help="e.g. REAPER:objection"), arg("evidence"))
    cmd("decide", App.decide, "record what you did with a plan or a check", arg("plan"), arg("action", choices=["taken", "skipped"]), arg("--why", required=True))
    cmd("bars", App.bars, "store 5M bars from a CSV", market, arg("file"), arg("--source", required=True), arg("--tz", default="UTC", help="time zone of times without an offset"))
    cmd("account", App.account, "set your account size and see your limits", arg("size", type=float, nargs="?", help="in dollars, e.g. 25000. Leave out to see the current limits"))
    cmd("calendar", App.calendar, "event calendar", arg("action", choices=["show", "confirm", "add"]), arg("--name"), arg("--at"), arg("--impact", choices=["high", "medium", "low"]), arg("--source"), arg("--days", type=int, default=7))
    cmd("outlook", App.outlook, "record a reviewed fundamental outlook", market, arg("bias", choices=["long", "short", "neutral"]), arg("--why", required=True), arg("--invalidation", required=True))
    cmd("disruption", App.disruption, "raise or clear a RED status", arg("text", nargs="?", default="Unspecified disruption"), flag("--clear", "conditions are normal again"))
    cmd("readiness", App.readiness, "pre-session check", arg("--sleep", type=float, required=True), arg("--stress", type=int, choices=range(1, 6), required=True), flag("--plan-written", "today's plan is written"),
        flag("--calendar-reviewed", "today's calendar is reviewed"), flag("--distractions", "something will compete for attention"))
    cmd("trade", App.trade, "log a closed trade", arg("symbol", type=str.upper), arg("side", choices=["long", "short"]), arg("entry", type=float), arg("exit", type=float), arg("--stop", type=float, required=True, help="your first stop"),
        arg("--opened", required=True, help='New York time, e.g. 10:05, or "2027-01-12 10:05"'), arg("--closed", help="empty = now"), arg("--qty", type=int, default=1), flag("--a-plus", "an A+ setup by your own standard: a win ends your trade date"),
        arg("--plan", help="the plan or check it came from. Found by itself when only one is open"), arg("--commission", type=float, help="whole trade, both sides. Empty = the rate in config/founder.yaml"), arg("--notes", default=""),
        arg("--fix", metavar="ID", help="replace a trade you logged wrong"))
    cmd("undo", App.undo, "take a logged trade out of the count", arg("id"), arg("--why", required=True))
    cmd("import", App.imports, "import closed trades from a broker CSV and match them to the ones you logged", arg("file"), arg("--map", required=True, help="YAML: our field name to the file's column name"), arg("--tz", required=True))
    cmd("journal", App.journal, "performance, or one day's discipline score", arg("--day", help="YYYY-MM-DD or today"), flag("--confirmed", "only trades a broker export has confirmed"))
    cmd("milestone", App.milestone, "what the payout goal implies", arg("--payout", type=float, help="record a payout you received"), arg("--date"))
    cmd("shadow", App.shadows, "hypothetical results of untraded setups")
    cmd("backtest", App.backtest, "test the entry models on historical bars", market, arg("file"), arg("--source", required=True), arg("--commission", type=float, required=True, help="all-in, per side, per micro"), arg("--size", type=float, help="account size for this test. Empty = yours"),
        arg("--holdout-from", required=True, help="YYYY-MM-DD: everything from here on stays sealed"), arg("--models", help="e.g. M4 or M1,M7"), arg("--params", help='JSON, e.g. {"min_stop_atr": 0.75}'), arg("--tz", default="UTC"),
        flag("--open-holdout", "use the sealed data once"), arg("--hypothesis"))
    cmd("log", App.log, "read the audit record", arg("--kind"), arg("--ref"), arg("--limit", type=int, default=20), flag("--shadow", "the shadow book"))
    cmd("verify", App.verify, "check the audit chains")
    cmd("os", App.os, "the agents: what they do, what they need, pause them", arg("action", nargs="?", default="status", choices=["status", "reports", "run", "pause", "resume", "restart"]), arg("target", nargs="?", default="", help="a job for run, an agent or job for restart"),
        arg("--why", default=""), arg("--limit", type=int, default=8))
    cmd("bots", App.bots, "talk to the bots and hand them work", arg("action", nargs="?", default="list", choices=["list", "ask", "waiting", "evidence", "answer", "done", "reopen", "drop", "note", "unnote"]), arg("words", nargs="*", help="a bot and a question, a request's number, or a note"))
    cmd("docs", App.docs, "regenerate prompts, subagents, SCHEDULE.md, SETUPS.md and STATUS.md")
    cmd("demo", App.demo, "build the synthetic dashboard", arg("--out"))
    cmd("serve", App.serve, "run the agents and the command center on this computer", arg("--host", default="127.0.0.1"), arg("--port", type=int, default=8787))
    return ap


def main(argv=None) -> int:
    load_env()
    a = parser().parse_args(argv)
    try:
        return a.fn(App(), a) or 0
    except (ValueError, PermissionError, FileNotFoundError, KeyError) as e:
        print(f"Error: {e}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
