"""Runs the real desk over SYNTHETIC bars. For testing and for looking at the dashboard. Nothing here is market data."""
from __future__ import annotations

import base64
import json
from datetime import date, datetime, timedelta

import numpy as np

from . import ROOT
from .backtest import simulate
from .clock import ny, trade_date
from .config import AccountRules, founder, scoring
from .contracts import spec
from .data import synthetic
from .desk import Desk, Feed
from .features import Ctx
from .journal import Trade, readiness
from .ledger import Ledger
from .regime import compute
from .risk import AccountState

LEVELS = {"NQ": (25400.0, .25, .012), "ES": (7480.0, .25, .009), "YM": (52000.0, 1.0, .008), "GC": (3650.0, .1, .014)}


# Chosen because one setup on its last day passes every gate, so the QUALIFIED path is shown and tested.
# On random data that is rare: see docs/FINDINGS.md.
SEED, TREND, DAYS, KEEP, UNTIL = 88, 0.6, 24, 22, "10:20"


def bars(seed=SEED, trend=TREND, days=DAYS, keep=KEEP, start="2027-01-04"):
    common = np.random.default_rng(seed).standard_normal((days * 276, 12))
    return {m: synthetic(days, seed=seed + k, start=start, price=p, tick=t, daily_vol=v, trend=trend, shared=common if m != "GC" else None, rho=.9 if m != "GC" else 0).iloc[:keep * 276]
            for k, (m, (p, t, v)) in enumerate(LEVELS.items())}


def rules(as_of: date) -> AccountRules:
    return AccountRules.model_validate({
        "id": "DEMO", "firm": "Synthetic account", "verified_on": as_of, "starting_balance": 50000, "drawdown": {"type": "trailing_intraday", "amount": 2000, "locks_at": 50000},
        "max_minis": 5, "allowed_products": ["MNQ", "MES", "MYM", "MGC"], "flat_by": "16:10", "commission_per_side": {"MNQ": .62, "MES": .62, "MYM": .62, "MGC": .82}})


def replay(last_days=2, live: Ledger | None = None, shadow: Ledger | None = None, until: str = UNTIL, **gen):
    """Steps the desk bar by bar through the entry windows of the final trade dates."""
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
    for i in range(x.n):
        t = x.t[i]
        if x.day[i] not in want or not (t.hour, t.minute) in WINDOW or (x.day[i] == want[-1] and t.hour < 18 and t.time() > stop_at):
            continue
        now = (t + timedelta(minutes=5, seconds=2)).to_pydatetime()
        feeds = {m: Feed(c.upto(i), "SYNTHETIC") for m, c in full.items()}
        st = AccountState("DEMO", now, 50000, 50000, 50000, 0.0)
        result = desk.cycle(feeds, now, rules=rules(ny(now).date()), state=st, replay=True)
    return desk, feeds, result


WINDOW = {(h, m) for h in range(24) for m in range(0, 60, 5) if (20 <= h < 23) or (h == 9 and m >= 50) or (h in (10, 11))}


def journal(full: dict, desk: Desk) -> list[Trade]:
    """Synthetic closed trades: the simulator's fills on the synthetic bars, with a few rule breaks added so TITAN has something to find."""
    rows = []
    for m in ("NQ", "GC"):
        sym = spec(m).micro
        t = simulate(full[m], sym, desk.cfg, desk.sc, commission=.62 if m == "NQ" else .82)
        rows += [(sym, r) for r in t.itertuples()]
    out = []
    for k, (sym, r) in enumerate(sorted(rows, key=lambda x: x[1].entry_time)):
        d = abs(r.entry - r.stop)
        broke = k % 9 == 4
        out.append(Trade(id=f"SYN-{k + 1:03d}", account_id="DEMO-HISTORY", symbol=sym, side=r.side, qty=r.qty, entry_time=r.entry_time, exit_time=r.exit_time, entry=r.entry, exit=r.exit, stop=r.stop,
                         stop_final=r.stop - r.side * d / 2 if broke else r.stop, target=r.target, commission=round(2 * r.qty * (.62 if sym == "MNQ" else .82), 2), source="broker", decision_id="SYNTHETIC",
                         model=r.model, grade=r.grade, regime=r.regime, best_price=r.entry + r.side * r.mfe_r * d, worst_price=r.entry - r.side * r.mae_r * d))
    return out


def snapshot() -> dict:
    """The command center's state after a synthetic replay."""
    from .state import snapshot as snap
    desk, feeds, r = replay(last_days=2)
    full = {m: f.ctx for m, f in feeds.items()}
    now = datetime.fromisoformat(r["now"])
    for t in journal(full, desk):
        if trade_date(t.exit_time) < trade_date(now):
            desk.led.append("trade", t.model_dump(mode="json"), "DEMO", ref=t.id)
    desk.led.append("readiness", readiness(7, 2, True, True, False) | {"trade_date": r["trade_date"]}, "DEMO")
    st = AccountState("DEMO", now, 50000, 50000, 50000, 0.0)
    links = {k: "NOT CONNECTED" for k in ("Licensed bar source", "Broker account feed", "News feed", "Discord alerts", "TradingView relay")} | {"Language models": "OFF", "Order execution": "NOT BUILT, by design"}
    return snap(desk, feeds, r, now, rules=rules(now.date()), state=st, mode="SYNTHETIC DEMO", integrations=links) | {"tradingview": []}


def dashboard() -> str:
    """One self-contained HTML file."""
    folder = ROOT / "dashboard"
    data = json.dumps(snapshot(), default=str).replace("<", "\\u003c")
    font = base64.b64encode((folder / "archivo.woff2").read_bytes()).decode()
    page = (folder / "index.html").read_text().replace("/font.woff2", f"data:font/woff2;base64,{font}")
    return page.replace("/*SNAPSHOT*/", f"window.__SNAPSHOT__={data};")
