"""Runs the real desk over SYNTHETIC bars. For testing and for looking at the dashboard. Nothing here is market data."""
from __future__ import annotations

import base64
import json
from datetime import date, datetime, timedelta

import numpy as np

from . import ROOT
from .backtest import simulate
from .clock import ny, trade_date
from .config import founder, scoring
from .contracts import spec
from .data import synthetic
from .desk import Desk, Feed
from .features import Ctx
from .journal import Trade, readiness
from .ledger import Ledger
from .regime import compute
from .risk import Account
from .state import set_size

LEVELS = {"NQ": (25400.0, .25, .012), "ES": (7480.0, .25, .009), "YM": (52000.0, 1.0, .008), "GC": (3650.0, .1, .014)}


# Chosen because one setup on its last day passes every gate, so the QUALIFIED path is shown and tested.
# On random data that is rare: see docs/FINDINGS.md.
SEED, TREND, DAYS, KEEP, UNTIL = 88, 0.6, 24, 22, "10:20"


def bars(seed=SEED, trend=TREND, days=DAYS, keep=KEEP, start="2027-01-04"):
    common = np.random.default_rng(seed).standard_normal((days * 276, 12))
    return {m: synthetic(days, seed=seed + k, start=start, price=p, tick=t, daily_vol=v, trend=trend, shared=common if m != "GC" else None, rho=.9 if m != "GC" else 0).iloc[:keep * 276]
            for k, (m, (p, t, v)) in enumerate(LEVELS.items())}


SIZE = 25_000.0


def replay(last_days=2, live: Ledger | None = None, shadow: Ledger | None = None, until: str = UNTIL, agents: bool = False, **gen):
    """Steps the desk bar by bar through the entry windows of the final trade dates. With `agents`, the operating system runs the last one."""
    data, cfg = bars(**gen), founder().model_copy(deep=True)
    desk = Desk(cfg, scoring(), live or Ledger(), shadow or Ledger(book="shadow"))
    full = {m: Ctx(d, spec(m)) for m, d in data.items()}
    for c in full.values():
        compute(c)
    x = full["NQ"]
    want = sorted(set(x.day))[-last_days:]
    result = None
    for d in want:
        td = date(1970, 1, 1) + timedelta(days=int(d))
        desk.led.append("calendar.confirmed", {"trade_date": td.isoformat(), "by": "demo"}, "DEMO")
        for m, b in (("NQ", "short"), ("ES", "short"), ("YM", "neutral"), ("GC", "neutral")):
            desk.led.append("fundamental", {"trade_date": td.isoformat(), "market": m, "bias": b, "why": "Synthetic placeholder outlook for the demo", "invalidation": "n/a"}, "DEMO")
    stop_at = datetime.strptime(until, "%H:%M").time()
    team, at = None, {"i": 0, "bar": None}
    if agents:                                  # the same schedule the server runs, on a clock that jumps from bar to bar
        from .kernel import Kernel
        for t in journal(full, desk):
            if t.exit_time < x.t[int(np.argmax(x.day == want[-1]))]:
                desk.led.append("trade", t.model_dump(mode="json"), "DEMO", ref=t.id)
        desk.led.append("readiness", readiness(7, 2, True, True, False) | {"trade_date": td.isoformat()}, "DEMO")
        set_size(desk.led, desk.cfg, x.t[int(np.argmax(x.day == want[0]))].to_pydatetime(), SIZE)
        team = Kernel(desk, Ledger(book="os"), feeds=lambda _: {m: Feed(c.upto(at["i"]), "SYNTHETIC") for m, c in full.items()}, stamp=lambda: at["bar"], replay=True)
    for i in range(x.n):
        t = x.t[i]
        if x.day[i] not in want or (x.day[i] == want[-1] and t.hour < 18 and t.time() > stop_at):
            continue
        now = (t + timedelta(minutes=5, seconds=2)).to_pydatetime()
        if team and x.day[i] == want[-1]:
            at["i"] = i
            if (t.hour, t.minute) in WINDOW: at["bar"] = str(t)
            team.tick(now)
            result = team.result
            continue
        if (t.hour, t.minute) not in WINDOW:
            continue
        feeds = {m: Feed(c.upto(i), "SYNTHETIC") for m, c in full.items()}
        result = desk.cycle(feeds, now, account=Account(SIZE), replay=True)
    if team:
        feeds = team.market(now)
        desk.team = team
    return desk, feeds, result


WINDOW = {(h, m) for h in range(24) for m in range(0, 60, 5) if (20 <= h < 23) or (h == 9 and m >= 50) or (h in (10, 11))}


def journal(full: dict, desk: Desk) -> list[Trade]:
    """Synthetic closed trades: the simulator's fills on the synthetic bars, with a few rule breaks added so TITAN has something to find."""
    rows = []
    for m in ("NQ", "GC"):
        sym = spec(m).micro
        t = simulate(full[m], sym, desk.cfg, desk.sc, size=SIZE, commission=desk.cfg.costs.commission_per_side[sym])
        rows += [(sym, r) for r in t.itertuples()]
    out = []
    for k, (sym, r) in enumerate(sorted(rows, key=lambda x: x[1].entry_time)):
        d = abs(r.entry - r.stop)
        broke = k % 9 == 4
        out.append(Trade(id=f"SYN-{k + 1:03d}", symbol=sym, side=r.side, qty=r.qty, entry_time=r.entry_time, exit_time=r.exit_time, entry=r.entry, exit=r.exit, stop=r.stop,
                         stop_final=r.stop - r.side * d / 2 if broke else r.stop, target=r.target, commission=round(2 * r.qty * desk.cfg.costs.commission_per_side[sym], 2), source="manual", decision_id="SYNTHETIC",
                         model=r.model, grade=r.grade, regime=r.regime, best_price=r.entry + r.side * r.mfe_r * d, worst_price=r.entry - r.side * r.mae_r * d))
    return out


def snapshot() -> dict:
    """The command center's state after a synthetic replay."""
    from .state import account, snapshot as snap
    desk, feeds, r = replay(last_days=2, agents=True)
    now = datetime.fromisoformat(r["now"])
    links = {k: "NOT CONNECTED" for k in ("Licensed bar source", "News feed", "Discord alerts", "TradingView relay")} | {"Broker account feed": "NOT CONNECTED, by choice: you log each trade", "Language models": "OFF", "Order execution": "NOT BUILT, by design"}
    out = snap(desk, feeds, r, now, account=account(desk.led, desk.cfg, now), mode="SYNTHETIC DEMO", integrations=links) | {"tradingview": [], "agents": desk.team.state(now)}
    return out | {"workspace": talk(desk.team, now)}


def talk(team, now: datetime) -> dict:
    """The workspace after a few requests. Every answer comes from the bots' own code. What waits for Claude stays unanswered."""
    from .workspace import ASKS, TEAM, Workspace
    w = Workspace(team)
    w.pin("This week I trade only MNQ and MGC.", now)
    for bot, asks in ASKS.items():
        for x in asks:
            w.ask(bot, x.question, now)
    w.ask("QUANT", "Compare a minimum stop of 0.40 and 0.75 ATR and tell me which one deserves a test.", now)
    w.ask("REAPER", "I like a long in MGC after the Asia low held. What is the best reason not to take it?", now)
    w.ask(TEAM, "Check in", now)
    w.ask("FORTRESS", "MNQ long 30400 stop 30300 target 30700 x3", now)
    w.ask("FORTRESS", "MNQ long 30400 stop 30370 target 30490", now)
    return w.state(now)


def dashboard() -> str:
    """One self-contained HTML file."""
    folder = ROOT / "dashboard"
    data = json.dumps(snapshot(), default=str).replace("<", "\\u003c")
    font = base64.b64encode((folder / "archivo.woff2").read_bytes()).decode()
    page = (folder / "index.html").read_text().replace("/font.woff2", f"data:font/woff2;base64,{font}")
    return page.replace("/*SNAPSHOT*/", f"window.__SNAPSHOT__={data};")
