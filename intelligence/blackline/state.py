"""Everything the CLI and the dashboard read: stored feeds, the founder's log and the command-center state."""
from __future__ import annotations

import os
from dataclasses import asdict
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Annotated, Literal

import pandas as pd
from pydantic import Field

from .clock import ny, recent, session_at, trade_date
from .config import Founder, Strict, founder, raw, var_dir
from .contracts import front_month, spec, specs_age_days
from .data import check, load_csv
from .desk import Desk, Feed, added_events, briefing, calendar_confirmed, disruption, event_status
from .events import scheduled
from .features import Ctx
from .journal import Trade, deviations, discipline, milestone, performance
from .ledger import Ledger, digest
from .risk import Account, ClosedTrade, Decision, Exposure, Proposal, evaluate, limits, monitor, standing

# name, implemented, tested, connected, what it needs before production
COMPONENTS = [
    ("FORTRESS risk engine", "yes", "unit tests", "no: it knows only the size you set and the trades you log", "your account size, your real commissions, 20 hand-checked trades"),
    ("Agent operating system", "yes", "unit tests, a simulated day on synthetic bars", "runs while `blackline serve` runs", "a week beside your real sessions; no session has run on live bars"),
    ("Bots and workspace", "yes", "unit tests with a fake language model, browser check", "on this computer", "a week of your own questions; no live call to Claude has been made"),
    ("Session, holiday and event clock", "yes", "unit tests", "file, updated by hand", "daily confirmation, a news feed for unscheduled events"),
    ("Structure, levels, gaps, VWAP, profile", "yes", "unit tests on synthetic bars", "no feed", "20 levels compared with your chart"),
    ("Order flow, Mode B estimate", "yes", "unit tests on synthetic bars", "no feed", "comparison with real bid/ask data"),
    ("Order flow, Mode A genuine", "partly: per-bar delta", "unit tests on synthetic bars", "no provider", "a licensed bid/ask feed; footprint is not built"),
    ("Eight entry models", "yes", "unit tests on synthetic bars", "no feed", "a real-market backtest for each model you keep"),
    ("Regime classifier", "yes", "unit tests on synthetic bars", "no feed", "evidence that models differ by regime"),
    ("Setup score", "yes", "unit tests", "n/a", "calibration against real outcomes"),
    ("Decision council, rules engine", "yes", "unit tests, synthetic replay", "n/a", "shadow period on live data"),
    ("Decision council, language models", "yes", "tests with a fake network; no live call made", "off, needs credentials", "a prompt evaluation on recorded cases"),
    ("13 agent prompts and subagents", "yes", "structure checked; behavior not evaluated", "Claude Code, when you open this folder", "the prompt checks in each agent's section 18"),
    ("Backtester, walk-forward, Monte Carlo", "yes", "unit tests, random-data null test", "no market history", "real 5M history with a documented roll method"),
    ("History loader (Databento)", "yes", "roll and bar logic; request checked against the client library", "no", "your account and one paid or credited download"),
    ("Shadow desk", "yes", "unit tests, synthetic replay", "no feed", "30 or more resolved plans"),
    ("Journal, performance, discipline", "yes", "unit tests", "no broker: you log each trade", "one real export reconciled to the cent"),
    ("Command center", "yes", "browser check on synthetic data", "local only", "a private host if you want it on your phone"),
    ("TradingView scanner (Pine v6)", "yes", "matches the engine on synthetic bars in a third-party Pine runtime; not compiled in TradingView", "no", "compile in TradingView, then compare 20 markers on live charts"),
    ("TradingView display relay", "yes", "HTTP tests", "no", "a public HTTPS address and your relay token"),
    ("Discord alerts", "yes", "tests with a fake server", "no", "your webhook address"),
    ("Economic data (FRED, BLS)", "no: ORACLE reads public pages", "no", "no", "a free FRED key and a small loader"),
    ("Broker connection, read-only", "no", "no", "no", "not planned: you chose to log trades yourself"),
    ("Order execution", "no, by design", "n/a", "n/a", "out of scope"),
]


# ---- stored bars -----------------------------------------------------------------------------------
def bars_path(market: str) -> Path:
    if market not in founder().instruments:
        raise ValueError(f"{market} is not one of {', '.join(founder().instruments)}")
    p = var_dir() / "bars"
    p.mkdir(exist_ok=True)
    return p / f"{market}.csv"


def store_bars(led: Ledger, market: str, df: pd.DataFrame, source: str) -> dict:
    """Merges bars into the stored series for one market. A second source is never mixed into the first."""
    path, old = bars_path(market), feed_source(led, market)
    if path.exists() and old:
        if old != source:
            raise ValueError(f"{market} already holds bars from '{old}'. Remove {path} first: two sources must not be mixed")
        prev = load_csv(path)
        df = pd.concat([prev[~prev.index.isin(df.index)], df]).sort_index()
    if q := check(df).errors:
        raise ValueError("; ".join(q))
    out = df.copy()
    out.index = out.index.tz_convert("UTC")
    tmp = path.with_suffix(".tmp")
    out.to_csv(tmp, index_label="time")
    tmp.replace(path)                      # never leaves a half-written file
    info = {"market": market, "source": source, "bars": len(out), "from": str(df.index[0]), "to": str(df.index[-1])}
    if old != source:
        led.append("bars.source", info, "DATA", ref=market)
    return info


def bars_stamp() -> str | None:
    """Changes whenever bars are stored, by this process or another."""
    files = sorted((var_dir() / "bars").glob("*.csv"))
    return digest(*(f"{f.name}:{f.stat().st_mtime_ns}" for f in files))[:16] if files else None


def feed_source(led: Ledger, market: str) -> str | None:
    last = next(iter(led.records("bars.source", ref=market, limit=1)), None)
    return last["payload"]["source"] if last else None


def stored_feeds(led: Ledger, until: datetime | None = None) -> dict[str, Feed]:
    out = {}
    for m in founder().instruments:
        p, src = bars_path(m), feed_source(led, m)
        if not p.exists() or not src:
            continue
        df = load_csv(p)
        # A bar still forming is never used.
        df = df[df.index + timedelta(minutes=5) <= (pd.Timestamp(until) if until else pd.Timestamp.now(tz="UTC"))]
        if len(df):
            out[m] = Feed(Ctx(df, spec(m)), src)
    return out


# ---- the founder's log -------------------------------------------------------------------------------
def trades(led: Ledger) -> list[Trade]:
    """Closed trades. A later record with the same id corrects an earlier one, and a removal takes it out. The ledger keeps all of them."""
    out = {}
    for r in led.records("trade%"):
        out.pop(r["ref"], None)
        if r["kind"] == "trade":
            out[r["ref"]] = Trade.model_validate(r["payload"])
    return list(out.values())


def idea(led: Ledger, ref: str) -> dict | None:
    """The desk plan or `blackline check` behind an id, with FORTRESS's latest answer."""
    if plan := next(iter(led.records("decision", ref=ref, limit=1)), None):
        d, moved = plan["payload"], [r["payload"]["risk"] for r in led.records("decision.state", ref=ref) if "risk" in r["payload"]]
        p, risk = d["plan"] | {"symbol": d["symbol"]}, (moved or [d["risk"]])[-1]
        more = {"model": p["model"], "grade": d["score"]["grade"], "regime": d["regime"]["label"]}
    elif asked := next(iter(led.records("risk.decision", ref=ref, limit=1)), None):
        p, risk, more = asked["payload"]["proposal"], asked["payload"]["decision"], {}
    else:
        return None
    n = risk["numbers"]
    return {k: p[k] for k in ("symbol", "side", "entry", "stop", "target")} | more | {"verdict": risk["verdict"], "approved_qty": n.get("approved_qty", 0), "qty": n.get("approved_qty") or n.get("requested_qty") or 1}


def check_trade(led: Ledger, cfg: Founder, now: datetime, symbol: str, side: str, entry: float, stop: float, target: float, qty: int = 1, plan: str | None = None, contract: str | None = None) -> tuple[Proposal, Decision]:
    """Asks FORTRESS about one trade and records the answer. Nothing is ordered."""
    base = name = f"manual-{now:%Y%m%d-%H%M%S}"
    n = 1
    while next(iter(led.records("risk.decision", ref=name, limit=1)), None):       # two checks in one second are still two ideas
        n += 1
        name = f"{base}-{n}"
    p = Proposal(symbol, {"long": 1, "short": -1}[side], entry, stop, target, qty, plan or name, now, contract or (front_month(symbol, trade_date(now)) if spec(symbol) else None))
    d = evaluate(p, account(led, cfg, now), cfg, events=event_status(led, cfg, now), now=now)
    led.append("risk.decision", {"proposal": asdict(p), "decision": d.as_dict()}, "FORTRESS", ref=p.thesis_id, ts=now)
    return p, d


def explain(p: Proposal, d: Decision) -> list[tuple[str, str]]:
    """FORTRESS's answer in words, as (kind, sentence). The kind is empty for plain facts."""
    n, out = d.numbers, []
    if n:
        c = n["risk_per_contract"]
        out += [("", f"Loss at stop ${c['total']:,.2f} per contract (stop ${c['stop']:,.2f}, commission ${c['commission']:,.2f}, slippage ${c['slippage']:,.2f}). Limited by {n['binding_limit']}, ${n['budget']:,.2f}."),
                ("", f"Reward-to-risk {n['gross_rr']} gross, {n['net_rr']} after costs. Contract {p.contract}: confirm it on your platform.")]
    return out + [("Failed", f"{c.name}: {c.detail}") for c in d.failures] + [("Note", f"{c.name}: {c.detail}") for c in d.warnings] + ([("Other", d.alternative)] if d.alternative else [])


def open_positions(led: Ledger, closed: list[Trade]) -> tuple[Exposure, ...]:
    """Everything marked taken that has no logged result yet."""
    done, last = {t.decision_id for t in closed}, {r["ref"]: r["payload"]["action"] for r in led.records("founder.decision")}
    held = {ref: idea(led, ref) for ref, action in last.items() if action == "TAKEN" and ref not in done}
    return tuple(Exposure(x["symbol"], x["side"], x["qty"], x["entry"], x["stop"], ref) for ref, x in held.items() if x)


def account(led: Ledger, cfg: Founder, now: datetime) -> Account | None:
    """The size in force and the log. None until the founder sets a size, which FORTRESS treats as 'no trading'."""
    size, ts = account_size(led, now), trades(led)
    if size is None:
        return None
    done = tuple(ClosedTrade(t.exit_time, t.pnl, t.risk_usd or 0.0, "A+" if "A+" in (t.grade, t.founder_tag) else t.grade, session_at(t.entry_time, cfg)[0] or "") for t in ts)
    return Account(size, done, open_positions(led, ts))


def account_size(led: Ledger, now: datetime) -> float | None:
    today = trade_date(now).isoformat()
    return next((r["payload"]["size"] for r in reversed(list(led.records("account.size"))) if r["payload"]["from"] <= today), None)


def set_size(led: Ledger, cfg: Founder, now: datetime, size: float) -> date:
    """Records the account size and returns the trade date it starts on. A smaller size starts at once.
    A bigger one waits out a red day or week, because raising the limits then is sizing up after a loss."""
    if not 100 <= size <= 100_000_000:
        raise ValueError("the account size must be a dollar amount such as 25000")
    td = start = trade_date(now)
    old = account(led, cfg, now)
    if old and size > old.size:
        s = standing(old, cfg, now)
        if s.week_pnl < 0:
            start = td + timedelta(days=7 - td.weekday())
        elif s.day_pnl < 0:
            start = td + timedelta(days=3 if td.weekday() == 4 else 1)
    led.append("account.size", {"size": size, "from": start.isoformat()}, "FOUNDER", ts=now)
    return start


Price = Annotated[float, Field(gt=0, allow_inf_nan=False)]


class Result(Strict):
    """One closed trade as the founder types it."""
    symbol: str
    side: Literal["long", "short"]
    qty: int = Field(default=1, ge=1, le=1000)
    entry: Price
    exit: Price
    stop: Price                      # the first stop, not where it was moved to
    opened: str                      # New York time, "10:05" or a full date and time
    closed: str | None = None        # empty = now
    a_plus: bool = False
    commission: float | None = Field(default=None, ge=0)   # whole trade, both sides
    plan: str | None = None
    notes: str = Field(default="", max_length=1000)
    fix: str | None = None           # id of a logged trade this one corrects


def log_trade(led: Ledger, cfg: Founder, now: datetime, x: Result) -> Trade:
    sym, side, now = x.symbol.upper(), 1 if x.side == "long" else -1, ny(now)
    if spec(sym) is None:
        raise ValueError(f"no contract specification for {sym}")
    if (x.entry - x.stop) * side <= 0:
        raise ValueError(f"the first stop of a {x.side} belongs {'below' if side == 1 else 'above'} the entry")
    if max(abs(x.exit - x.entry), abs(x.stop - x.entry)) > 0.1 * abs(x.entry):
        raise ValueError("a price is more than 10% from the entry: check for a typing mistake")
    closed = recent(x.closed, now) if x.closed else now.replace(microsecond=0)
    if closed > now + timedelta(minutes=1):
        raise ValueError("that closing time has not happened yet")
    opened = recent(x.opened, closed)
    have = {t.id: t for t in trades(led)}
    if x.fix and x.fix not in have:
        raise ValueError(f"no logged trade {x.fix}")
    waiting = [e.thesis_id for e in open_positions(led, list(have.values())) if (e.symbol, e.side) == (sym, side)]
    plan = x.plan or (have[x.fix].decision_id if x.fix else None) or (waiting[0] if len(waiting) == 1 else None)
    told = idea(led, plan) if plan else None
    if plan and told is None:
        raise ValueError(f"no plan or check with the id {plan}")
    if told and (told["symbol"], told["side"]) != (sym, side):
        raise ValueError(f"{plan} was a {'long' if told['side'] == 1 else 'short'} in {told['symbol']}")
    more = {} if told is None else {"decision_id": plan, "planned_entry": told["entry"], "target": told["target"]} | {k: told[k] for k in ("verdict", "approved_qty", "model", "grade", "regime") if k in told}
    # The same trade sent twice gets the same id, so a double click cannot count twice.
    tid = x.fix or f"T{opened:%m%d-%H%M}-" + digest(sym, x.side, str(x.qty), str(x.entry), str(x.exit), opened.isoformat(), closed.isoformat() if x.closed else "")[:4]
    cost = 2 * x.qty * cfg.costs.commission_per_side.get(sym, 0.0) if x.commission is None else x.commission
    t = Trade(id=tid, symbol=sym, side=side, qty=x.qty, entry_time=opened, exit_time=closed, entry=x.entry, exit=x.exit, stop=x.stop, commission=round(cost, 2), source="manual", founder_tag="A+" if x.a_plus else "", notes=x.notes, **more)
    led.append("trade", t.model_dump(mode="json"), "FOUNDER", ref=t.id, ts=now)
    return t


def form(t: Trade) -> dict:
    """A logged trade as the founder typed it, so it can be corrected."""
    wall = lambda d: ny(d).strftime("%Y-%m-%dT%H:%M")
    return {"fix": t.id, "symbol": t.symbol, "side": "long" if t.side == 1 else "short", "qty": t.qty, "entry": t.entry, "exit": t.exit, "stop": t.stop, "opened": wall(t.entry_time), "closed": wall(t.exit_time),
            "a_plus": t.founder_tag == "A+", "notes": t.notes}


def remove_trade(led: Ledger, tid: str, why: str) -> None:
    if tid not in {t.id for t in trades(led)}:
        raise ValueError(f"no logged trade {tid}")
    if len(why.split()) < 2:
        raise ValueError("say in a few words why it should not count")
    led.append("trade.removed", {"why": why}, "FOUNDER", ref=tid)


def books() -> tuple[Ledger, Ledger, Ledger]:
    """Live, shadow and research ledgers. Three files, so results cannot mix."""
    v = var_dir()
    return Ledger(v / "live.db"), Ledger(v / "shadow.db", "shadow"), Ledger(v / "research.db", "shadow")


def pending_size(led: Ledger, now: datetime) -> dict | None:
    """A bigger size that is waiting for a red day or week to end."""
    last = next(iter(led.records("account.size", limit=1)), None)
    return last["payload"] if last and last["payload"]["from"] > trade_date(now).isoformat() else None


# ---- the command center ----------------------------------------------------------------------------
def series(x: Ctx, n: int = 78) -> dict:
    a = max(0, x.n - n)
    f = lambda v: [None if y != y else round(float(y), 4) for y in v[a:]]
    return {"t": [t.isoformat(timespec="minutes") for t in x.t[a:]], "o": f(x.o), "h": f(x.h), "l": f(x.l), "c": f(x.c), "vwap": f(x.vwap)}


def snapshot(desk: Desk, feeds: dict[str, Feed], result: dict | None, now: datetime, *, research: Ledger | None = None, account: Account | None = None,
             mode: str = "LIVE", integrations: dict | None = None) -> dict:
    cfg, led = desk.cfg, desk.led
    now = ny(now)
    td = trade_date(now)
    plans = desk.states()
    allt = trades(led)
    dev = deviations(allt, cfg)
    ev = event_status(led, cfg, now)
    evs = [{"name": e["name"], "at": e["at"].isoformat(), "impact": e["impact"], "minutes": round((e["at"] - now).total_seconds() / 60)} for e in scheduled(added_events(led)) if -60 <= (e["at"] - now).total_seconds() / 60 <= 21 * 1440][:10]
    chosen = sorted(plans.values(), key=lambda d: d["ts"])[-60:]
    room = {}
    for d in chosen[-15:] + [p for p in chosen if p["state"] in ("QUALIFIED", "ARMED")]:
        recs = [r for r in led.records(ref=d["id"]) if r["kind"] != "decision"]
        rep = next((r["payload"]["reports"] for r in reversed(recs) if r["kind"] == "report.revealed"), {})
        room[d["id"]] = {"reports": rep, "first_look": [r["payload"] for r in recs if r["kind"] == "reaper.first_look"],
                         "log": [{"ts": r["ts"], "kind": r["kind"], "actor": r["actor"], "text": r["payload"].get("why") or r["payload"].get("text") or r["payload"].get("action") or ""} for r in recs]}
    payouts = [r["payload"] for r in led.records("payout")]
    month = [p for p in payouts if p["date"][:7] == now.date().isoformat()[:7]]
    r, stand = cfg.risk, monitor(account, cfg, now) if account else None
    ok, chain = led.verify()
    slim = lambda d: {k: d[k] for k in ("id", "ts", "market", "symbol", "contract", "bar_time", "state", "reasons", "conflicts", "plan", "score", "regime", "replay")} | {
        "risk": d["risk"] if d["id"] in room else {k: v for k, v in d["risk"].items() if k != "checks"}}
    last_day = max((trade_date(t.exit_time) for t in allt), default=None)
    act = {x["ref"]: x["payload"] for x in led.records("founder.decision")}
    return {
        "mode": mode, "now": now.isoformat(), "trade_date": td.isoformat(), "session": session_at(now, cfg)[0], "entries_allowed": bool(session_at(now, cfg)[1] and not ev.blocks_entries and stand and not stand["stops"]),
        "floor_state": desk.floor(bool(feeds), session_at(now, cfg)[0]) if result else "NO TRADE", "briefing": briefing(result, cfg) if result else "No desk cycle has run yet.",
        "markets": {m: {"price": float(f.ctx.c[-1]), "tick": f.ctx.sp.tick, "series": series(f.ctx), "health": f.health(now, cfg, mode != "LIVE"),
                        "packet": (result or {}).get("packets", {}).get(m)} for m, f in feeds.items()},
        "events": ev.as_dict() | {"calendar_confirmed": td in calendar_confirmed(led), "disruption": disruption(led), "upcoming": evs, "coverage": "Scheduled events only. No news feed is connected."},
        "plans": [slim(d) | {"founder": act.get(d["id"])} for d in reversed(chosen)], "room": room,
        # Worked out fresh, so a trade logged a second ago already counts.
        "risk": {"now": stand, "next_size": pending_size(led, now), "costs_confirmed": cfg.costs.confirmed, "symbols": [k for k, v in cfg.baseline_contracts.items() if v],
                 "percent": {"trade": r.risk_per_trade_pct, "day": r.daily_loss_pct, "week": r.daily_loss_pct * r.weekly_stop_after_daily_limits}},
        "journal": [{"id": t.id, "date": str(trade_date(t.exit_time)), "symbol": t.symbol, "side": "long" if t.side == 1 else "short", "qty": t.qty, "model": t.model, "grade": t.grade, "pnl": t.pnl, "r": t.r,
                     "source": t.source, "deviations": len(dev[t.id]), "form": form(t) if t.source == "manual" and t.stop is not None else None} for t in sorted(allt, key=lambda t: t.exit_time)[-40:]][::-1],
        "performance": performance(allt, cfg), "discipline": None if last_day is None else discipline([t for t in allt if trade_date(t.exit_time) == last_day], cfg) | {"trade_date": str(last_day)},
        "readiness": next((x["payload"] for x in reversed(list(led.records("readiness"))) if x["payload"]["trade_date"] == td.isoformat()), None),
        "research": {"trials": len(list(research.records("trial"))) if research else 0, "holdouts": [x["payload"] for x in research.records("holdout")] if research else [],
                     "reports": [x["payload"] for x in research.records("report", limit=5)] if research else [], "shadow": desk.shadow.report()},
        "milestone": milestone(cfg.milestone.monthly_payout_usd, cfg.milestone.profit_split, *((limits(account.size, cfg).per_trade, account.size) if account else (None,))) | {"goal": cfg.milestone.monthly_payout_usd,
                     "month": now.strftime("%B %Y"), "paid_this_month": round(sum(p["amount"] for p in month), 2), "history": payouts},
        "system": {"ledger_ok": ok, "ledger": chain, "specs_age_days": specs_age_days(now.date()), "licensed_sources": cfg.data.licensed_sources, "integrations": integrations or {},
                   "components": [dict(zip(("name", "implemented", "tested", "connected", "needs"), c)) for c in COMPONENTS]},
    }


def integrations() -> dict:
    """What is configured on this machine. Configured is not the same as proven to work."""
    has = lambda k: bool(os.environ.get(k))
    c = raw("agents.yaml")
    return {"Licensed bar source": "named in config" if founder().data.licensed_sources else "NOT CONNECTED", "Broker account feed": "NOT CONNECTED, by choice: you log each trade", "News feed": "NOT CONNECTED",
            "Language models": "ON" if c["enabled"] else "OFF", "Discord alerts": "address set" if has("BLACKLINE_DISCORD_WEBHOOK") else "NOT CONNECTED",
            "TradingView relay": "token set" if has("BLACKLINE_RELAY_TOKEN") else "NOT CONNECTED", "Order execution": "NOT BUILT, by design"}

