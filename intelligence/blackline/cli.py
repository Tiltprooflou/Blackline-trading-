"""The `blackline` command. Everything the founder and the agents do by hand goes through here."""
from __future__ import annotations

import argparse
import json
import os
import sys
from dataclasses import asdict
from datetime import datetime, timedelta
from pathlib import Path

import pandas as pd
import yaml

from . import ROOT, state as st
from .clock import NY, session_at, trade_date
from .config import accounts, founder, raw, scoring, var_dir
from .contracts import front_month, spec
from .desk import Desk, added_events, briefing, event_status
from .events import scheduled
from .ledger import Ledger
from .risk import Proposal, evaluate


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
        self.cfg, self.acc = founder(), accounts()
        self.desk = Desk(self.cfg, scoring(), self.live, self.shadow)

    def account(self, a, now):
        rules = st.account(self.acc, getattr(a, "account", None))
        return rules, None if rules is None else st.account_state(self.live, rules.id, now, self.cfg)

    @property
    def days(self):
        return self.acc.max_verification_age_days if self.acc else 30

    # ---- desk ----
    def status(self, a):
        now = datetime.now(NY)
        sess, may = session_at(now, self.cfg)
        ev = event_status(self.live, self.cfg, now)
        rules, state = self.account(a, now)
        print(f"{now:%Y-%m-%d %H:%M} ET   trade date {trade_date(now)}   session {sess or 'none'}   entries {'allowed' if may and not ev.blocks_entries else 'not allowed'}")
        print("Events   " + ("GREEN: " if ev.level == "GREEN" else "") + "; ".join(ev.reasons))
        feeds = st.stored_feeds(self.live)
        for m in self.cfg.instruments:
            h = feeds[m].health(now, self.cfg, False) if m in feeds else None
            print(f"Feed {m}  " + ("NOT CONNECTED: no bars stored" if h is None else "ready" if h["ok"] else "SUSPENDED: " + "; ".join(h["problems"])))
        if rules is None:
            print("Account  NOT SET: copy config/accounts.example.yaml to config/accounts.yaml")
        else:
            age = None if state is None else (now - state.as_of).total_seconds()
            print(f"Account  {rules.id}: rules {'verified ' + str(rules.verified_on) if rules.verified_on else 'NOT VERIFIED'}, "
                  + ("no snapshot" if age is None else f"snapshot {age / 60:.0f} min old" + (" (too old)" if age > self.cfg.data.max_account_age_sec else "")))
        ok, why = self.live.verify()
        print(f"Ledger   {'intact' if ok else 'DAMAGED'}: {why}")
        for k, v in st.integrations().items():
            print(f"{k}: {v}")

    def cycle(self, a):
        """One desk cycle. With --at it is a replay in a temporary ledger, so practice never enters the live record."""
        now, desk = when(a.at), self.desk
        feeds = st.stored_feeds(self.live, now if a.at else None)
        rules, state = self.account(a, now)
        if a.at:
            led = Ledger()
            led.append("calendar.confirmed", {"trade_date": trade_date(now).isoformat(), "by": "replay"}, "FOUNDER", ts=now)
            for r in self.live.records("fundamental"):
                led.append("fundamental", r["payload"], r["actor"], ts=now)
            desk = Desk(self.cfg, scoring(), led, Ledger(book="shadow"))
            if rules:
                b = rules.starting_balance
                from .risk import AccountState
                rules, state = rules.model_copy(update={"verified_on": now.date()}), AccountState(rules.id, now, b, b, b, 0.0)
        council = None
        if a.llm:
            if not raw("agents.yaml")["enabled"]:
                sys.exit("Language models are off. Set enabled: true in config/agents.yaml first. Each round costs money.")
            from .agents import Council
            council = Council(desk.led)
        return desk, feeds, rules, state, now, desk.cycle(feeds, now, rules=rules, state=state, verification_days=self.days, replay=bool(a.at), council=council)

    def brief(self, a):
        _, _, _, _, _, r = self.cycle(a)
        if a.json:
            return show({k: v for k, v in r.items() if k != "packets"})
        if a.at:
            print("REPLAY. Hypothetical flat account at its starting balance. Nothing was recorded.")
        print(briefing(r, self.cfg))

    def packet(self, a):
        _, _, _, _, _, r = self.cycle(argparse.Namespace(at=a.at, llm=False, account=None))
        if a.market not in r["packets"]:
            sys.exit(f"No bars stored for {a.market}.")
        show(r["packets"][a.market])

    def check(self, a):
        now = datetime.now(NY)
        rules, state = self.account(a, now)
        sp = spec(a.symbol)
        p = Proposal(a.symbol, {"long": 1, "short": -1}[a.side], a.entry, a.stop, a.target, a.qty, a.plan or f"manual-{now:%Y%m%d-%H%M%S}", now,
                     a.contract or (front_month(a.symbol, trade_date(now)) if sp else None))
        d = evaluate(p, rules, state, self.cfg, events=event_status(self.live, self.cfg, now), now=now, max_verification_age_days=self.days)
        self.live.append("risk.decision", {"proposal": asdict(p), "decision": d.as_dict()}, "FORTRESS", ref=p.thesis_id, ts=now)
        print(f"{d.verdict}" + (f" up to {d.max_qty}" if d.max_qty else "") + f"   {a.symbol} {a.side} {a.entry:.10g} stop {a.stop:.10g} target {a.target:.10g}   id {p.thesis_id}")
        n = d.numbers
        if n:
            c = n["risk_per_contract"]
            print(f"Loss at stop ${c['total']} per contract (stop ${c['stop']}, commission ${c['commission']}, slippage ${c['slippage']}). Limited by {n['binding_limit']}, ${n['budget']}.")
            print(f"Reward-to-risk {n['gross_rr']} gross, {n['net_rr']} after costs. Contract {p.contract}: confirm it on your platform.")
        for c in d.failures: print(f"  FAILED  {c.name}: {c.detail}")
        for c in d.warnings: print(f"  note    {c.name}: {c.detail}")
        if d.alternative: print(f"  other   {d.alternative}")
        print("No order was placed. This system cannot place orders.")
        return 0 if d.max_qty else 2

    def object(self, a):
        d = self.desk.object(a.plan, a.agent, a.level, a.evidence, datetime.now(NY))
        print(f"{a.plan}: {d['state']}. {d['reasons'][0]}")

    def resolve(self, a):
        now = datetime.now(NY)
        rules, state = self.account(a, now)
        d = self.desk.reconsider(a.plan, st.stored_feeds(self.live), now, rules=rules, state=state, resolutions={a.conflict: a.evidence}, verification_days=self.days)
        print(f"{a.plan}: {d['state']}. {d['reasons'][0]}")

    def decide(self, a):
        if a.plan not in self.desk.states():
            sys.exit(f"No plan {a.plan}.")
        self.live.append("founder.decision", {"action": a.action.upper(), "why": a.why}, "FOUNDER", ref=a.plan)
        print(f"Recorded: {a.action.upper()} {a.plan}. This is a note. No order was placed.")

    # ---- inputs ----
    def bars(self, a):
        print(st.store_bars(self.live, a.market, st.load_csv(a.file, a.tz), a.source))
        if a.source not in self.cfg.data.licensed_sources:
            print(f"'{a.source}' is not in data.licensed_sources. Replay and backtests work. Live briefings stay suspended until you confirm the licence and add it.")

    def snap(self, a):
        now = datetime.now(NY)
        rules = st.account(self.acc, a.account)
        if rules is None:
            sys.exit("No such account in config/accounts.yaml.")
        pos = [st.exposure(x) for x in json.loads(a.positions)]
        self.live.append("account.snapshot", {"account_id": rules.id, "as_of": now.isoformat(), "balance": a.balance, "equity": a.balance if a.equity is None else a.equity, "high_water_mark": a.high,
                                              "realized_today": a.realized, "open_positions": [asdict(x) for x in pos], "pending_entries": json.loads(a.pending)}, "FOUNDER", ref=rules.id, ts=now)
        print(f"Snapshot for {rules.id} recorded at {now:%H:%M:%S} ET. It is valid for {self.cfg.data.max_account_age_sec / 60:.0f} minutes.")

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
        from .journal import Trade
        d = yaml.safe_load(Path(a.file).read_text())
        for x in d if isinstance(d, list) else [d]:
            t = Trade.model_validate(x | {"source": "manual"})
            self.live.append("trade", t.model_dump(mode="json"), "FOUNDER", ref=t.id)
            print(f"{t.id}: {t.pnl:+.2f} USD" + (f", {t.r:+.2f}R" if t.r is not None else ", no stop recorded") + " (manual, unverified)")

    def imports(self, a):
        from .journal import import_csv
        good, bad = import_csv(a.file, yaml.safe_load(Path(a.map).read_text()), account_id=a.account, tz=a.tz)
        have = {t.id for t in st.trades(self.live)}
        new = [t for t in good if t.id not in have]
        for t in new:
            self.live.append("trade", t.model_dump(mode="json"), "ECHO", ref=t.id)
        print(f"{len(new)} imported, {len(good) - len(new)} already on file, {len(bad)} unreadable. Net of new trades {sum(t.pnl for t in new):+.2f} USD. Compare it with your statement.")
        print(*bad, sep="\n")

    def journal(self, a):
        from .journal import discipline, performance
        ts = st.trades(self.live)
        if a.day:
            d = trade_date(datetime.now(NY)) if a.day == "today" else datetime.fromisoformat(a.day).date()
            day = [t for t in ts if trade_date(t.exit_time) == d]
            return show(discipline(day, self.cfg) if day else {"trade_date": str(d), "trades": 0})
        show(performance(ts, self.cfg, only_verified=not a.include_manual))

    def milestone(self, a):
        from .journal import milestone
        if a.payout:
            self.live.append("payout", {"date": a.date or datetime.now(NY).date().isoformat(), "amount": a.payout}, "FOUNDER")
        m = self.cfg.milestone
        show(milestone(m.monthly_payout_usd, m.profit_split, self.cfg.risk.max_risk_per_trade_usd or self.cfg.risk.max_daily_loss_usd))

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
        n = lab.trial(family, what)
        run = dict(commission=a.commission, models=models, params=params)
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
            r = self.cfg.risk
            rep["monte_carlo_50k_example"] = bt.monte_carlo(t.r.to_numpy(), risk_usd=r.max_risk_per_trade_usd or r.max_daily_loss_usd, drawdown=2000, target=3000)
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
        for name, led in (("live", self.live), ("shadow", self.shadow), ("research", self.research)):
            ok, why = led.verify()
            bad |= not ok
            print(f"{name}: {why}")
        return int(bad)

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
    from .setups import markdown
    rows = "\n".join("| " + " | ".join(c) + " |" for c in st.COMPONENTS)
    status = ("# Component status\n\nGenerated from `blackline/state.py` by `blackline docs`.\n\n"
              "Every component below is designed. **None is connected to a live market or broker, and none is production-ready.**\n\n"
              f"| Component | Implemented | Tested | Connected | Needed before production |\n|---|---|---|---|---|\n{rows}\n")
    return exports() | {ROOT / "docs/SETUPS.md": markdown() + "\n", ROOT / "docs/STATUS.md": status}


def parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="blackline", description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)

    def cmd(name, fn, help, *args):
        p = sub.add_parser(name, help=help)
        for names, kw in args:
            p.add_argument(*names, **kw)
        p.set_defaults(fn=fn)
    arg = lambda *n, **k: (n, k)
    acct = arg("--account", help="account id from config/accounts.yaml (default: the first)")
    at = arg("--at", help='replay at "YYYY-MM-DD HH:MM" New York time')
    market = arg("market", choices=raw("founder.yaml")["instruments"])
    flag = lambda n, h: arg(n, action="store_true", help=h)

    cmd("status", App.status, "is everything ready?", acct)
    cmd("brief", App.brief, "run one desk cycle and print the briefing", acct, at, flag("--llm", "add the language-model council (costs money)"), flag("--json", "full result"))
    cmd("packet", App.packet, "evidence for one market, with no plan in it", market, at)
    cmd("check", App.check, "ask FORTRESS about one trade", arg("symbol"), arg("side", choices=["long", "short"]), arg("entry", type=float), arg("stop", type=float), arg("target", type=float),
        arg("--qty", type=int, default=1), arg("--plan"), arg("--contract", help="e.g. MNQH2027"), acct)
    cmd("object", App.object, "file an objection against an open plan", arg("plan"), arg("agent"), arg("level", choices=["significant", "critical"]), arg("evidence"))
    cmd("resolve", App.resolve, "settle a conflict with evidence and judge the plan again", arg("plan"), arg("conflict", help="e.g. REAPER:objection"), arg("evidence"), acct)
    cmd("decide", App.decide, "record what you did with a plan", arg("plan"), arg("action", choices=["taken", "skipped"]), arg("--why", required=True))
    cmd("bars", App.bars, "store 5M bars from a CSV", market, arg("file"), arg("--source", required=True), arg("--tz", default="UTC", help="time zone of times without an offset"))
    cmd("account", App.snap, "record an account snapshot", arg("action", choices=["snapshot"]), arg("--balance", type=float, required=True), arg("--equity", type=float), arg("--high", type=float, required=True, help="high-water mark, by your firm's method"),
        arg("--realized", type=float, required=True, help="realized today, after costs"), arg("--positions", default="[]", help='JSON: [{"symbol":"MNQ","side":1,"qty":1,"entry":25000,"stop":24980}]'), arg("--pending", default="[]"), acct)
    cmd("calendar", App.calendar, "event calendar", arg("action", choices=["show", "confirm", "add"]), arg("--name"), arg("--at"), arg("--impact", choices=["high", "medium", "low"]), arg("--source"), arg("--days", type=int, default=7))
    cmd("outlook", App.outlook, "record a reviewed fundamental outlook", market, arg("bias", choices=["long", "short", "neutral"]), arg("--why", required=True), arg("--invalidation", required=True))
    cmd("disruption", App.disruption, "raise or clear a RED status", arg("text", nargs="?", default="Unspecified disruption"), flag("--clear", "conditions are normal again"))
    cmd("readiness", App.readiness, "pre-session check", arg("--sleep", type=float, required=True), arg("--stress", type=int, choices=range(1, 6), required=True), flag("--plan-written", "today's plan is written"),
        flag("--calendar-reviewed", "today's calendar is reviewed"), flag("--distractions", "something will compete for attention"))
    cmd("trade", App.trade, "log a closed trade from a YAML file (unverified)", arg("file"))
    cmd("import", App.imports, "import closed trades from a broker CSV", arg("file"), arg("--map", required=True, help="YAML: our field name to the file's column name"), arg("--account", required=True), arg("--tz", required=True))
    cmd("journal", App.journal, "performance, or one day's discipline score", arg("--day", help="YYYY-MM-DD or today"), flag("--include-manual", "include unverified trades"))
    cmd("milestone", App.milestone, "what the payout goal implies", arg("--payout", type=float, help="record a payout you received"), arg("--date"))
    cmd("shadow", App.shadows, "hypothetical results of untraded setups")
    cmd("backtest", App.backtest, "test the entry models on historical bars", market, arg("file"), arg("--source", required=True), arg("--commission", type=float, required=True, help="all-in, per side, per micro"),
        arg("--holdout-from", required=True, help="YYYY-MM-DD: everything from here on stays sealed"), arg("--models", help="e.g. M4 or M1,M7"), arg("--params", help='JSON, e.g. {"min_stop_atr": 0.75}'), arg("--tz", default="UTC"),
        flag("--open-holdout", "use the sealed data once"), arg("--hypothesis"))
    cmd("log", App.log, "read the audit record", arg("--kind"), arg("--ref"), arg("--limit", type=int, default=20), flag("--shadow", "the shadow book"))
    cmd("verify", App.verify, "check the audit chains")
    cmd("docs", App.docs, "regenerate prompts, subagents, SETUPS.md and STATUS.md")
    cmd("demo", App.demo, "build the synthetic dashboard", arg("--out"))
    cmd("serve", App.serve, "run the command center on this computer", arg("--host", default="127.0.0.1"), arg("--port", type=int, default=8787))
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
