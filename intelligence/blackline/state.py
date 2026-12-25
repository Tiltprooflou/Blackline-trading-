"""Everything the CLI and the dashboard read: stored feeds, account snapshots and the command-center state."""
from __future__ import annotations

import os
from datetime import datetime, timedelta
from pathlib import Path

import pandas as pd

from .clock import ny, session_at, trade_date
from .config import Accounts, Founder, founder, raw, var_dir
from .contracts import spec, specs_age_days
from .data import check, load_csv
from .desk import Desk, Feed, added_events, briefing, calendar_confirmed, disruption, event_status
from .events import scheduled
from .features import Ctx
from .journal import Trade, deviations, discipline, milestone, performance
from .ledger import Ledger
from .risk import AccountState, ClosedTrade, Exposure

# name, implemented, tested, connected, what it needs before production
COMPONENTS = [
    ("FORTRESS risk engine", "yes", "unit tests", "typed snapshots only", "your firm's verified rules, real commissions, 20 hand-checked trades"),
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
    ("Journal, performance, discipline", "yes", "unit tests", "no broker", "one real export reconciled to the cent"),
    ("Command center", "yes", "browser check on synthetic data", "local only", "a private host if you want it on your phone"),
    ("TradingView scanner (Pine v6)", "yes", "matches the engine on synthetic bars in a third-party Pine runtime; not compiled in TradingView", "no", "compile in TradingView, then compare 20 markers on live charts"),
    ("TradingView display relay", "yes", "HTTP tests", "no", "a public HTTPS address and your relay token"),
    ("Discord alerts", "yes", "tests with a fake server", "no", "your webhook address"),
    ("Economic data (FRED, BLS)", "no: ORACLE reads public pages", "no", "no", "a free FRED key and a small loader"),
    ("Broker connection, read-only", "no", "no", "no", "your broker's API terms and a read-only login"),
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


# ---- account ---------------------------------------------------------------------------------------
def exposure(d: dict) -> Exposure:
    return Exposure(d["symbol"], int(d["side"]), int(d["qty"]), float(d["entry"]), None if d.get("stop") is None else float(d["stop"]), d.get("thesis_id", "unlinked"))


def trades(led: Ledger) -> list[Trade]:
    """Closed trades. A later record with the same id corrects an earlier one."""
    return list({r["ref"]: Trade.model_validate(r["payload"]) for r in led.records("trade")}.values())


def account_state(led: Ledger, account_id: str, now: datetime, cfg: Founder) -> AccountState | None:
    last = next((r["payload"] for r in reversed(list(led.records("account.snapshot", ref=account_id)))), None)
    if last is None:
        return None
    today = [t for t in trades(led) if t.account_id == account_id and trade_date(t.exit_time) == trade_date(now)]
    done = tuple(ClosedTrade(t.exit_time, t.pnl, t.risk_usd or 0.0, "A+" if "A+" in (t.grade, t.founder_tag) else t.grade, session_at(t.entry_time, cfg)[0] or "") for t in today)
    return AccountState(account_id, datetime.fromisoformat(last["as_of"]), last["balance"], last["equity"], last["high_water_mark"], last["realized_today"],
                        tuple(map(exposure, last.get("open_positions", []))), tuple(map(exposure, last.get("pending_entries", []))), done)


def account(acc: Accounts | None, account_id: str | None = None):
    """The chosen account's rules, or the first one on file."""
    if acc is None or not acc.accounts:
        return None
    return acc.get(account_id) if account_id else acc.accounts[0]


def books() -> tuple[Ledger, Ledger, Ledger]:
    """Live, shadow and research ledgers. Three files, so results cannot mix."""
    v = var_dir()
    return Ledger(v / "live.db"), Ledger(v / "shadow.db", "shadow"), Ledger(v / "research.db", "shadow")


# ---- the command center ----------------------------------------------------------------------------
def series(x: Ctx, n: int = 78) -> dict:
    a = max(0, x.n - n)
    f = lambda v: [None if y != y else round(float(y), 4) for y in v[a:]]
    return {"t": [t.isoformat(timespec="minutes") for t in x.t[a:]], "o": f(x.o), "h": f(x.h), "l": f(x.l), "c": f(x.c), "vwap": f(x.vwap)}


def snapshot(desk: Desk, feeds: dict[str, Feed], result: dict | None, now: datetime, *, research: Ledger | None = None, rules=None, state=None,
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
    r = cfg.risk
    ok, chain = led.verify()
    slim = lambda d: {k: d[k] for k in ("id", "ts", "market", "symbol", "contract", "bar_time", "state", "reasons", "conflicts", "plan", "score", "regime", "replay")} | {
        "risk": d["risk"] if d["id"] in room else {k: v for k, v in d["risk"].items() if k != "checks"}}
    last_day = max((trade_date(t.exit_time) for t in allt), default=None)
    act = {x["ref"]: x["payload"] for x in led.records("founder.decision")}
    return {
        "mode": mode, "now": now.isoformat(), "trade_date": td.isoformat(), "session": session_at(now, cfg)[0], "entries_allowed": session_at(now, cfg)[1] and not ev.blocks_entries,
        "floor_state": result["floor_state"] if result else "NO TRADE", "briefing": briefing(result, cfg) if result else "No desk cycle has run yet.",
        "markets": {m: {"price": float(f.ctx.c[-1]), "tick": f.ctx.sp.tick, "series": series(f.ctx), "health": f.health(now, cfg, mode != "LIVE"),
                        "packet": (result or {}).get("packets", {}).get(m)} for m, f in feeds.items()},
        "events": ev.as_dict() | {"calendar_confirmed": td in calendar_confirmed(led), "disruption": disruption(led), "upcoming": evs, "coverage": "Scheduled events only. No news feed is connected."},
        "plans": [slim(d) | {"founder": act.get(d["id"])} for d in reversed(chosen)], "room": room,
        "risk": {"monitor": result["risk"] if result else None, "limits": r.model_dump(), "account": None if state is None else {"as_of": state.as_of.isoformat(), "balance": state.balance, "equity": state.equity,
                 "positions": len(state.open_positions), "pending": len(state.pending_entries)}, "rules_verified": None if rules is None else str(rules.verified_on), "firm": None if rules is None else rules.firm},
        "journal": [{"id": t.id, "date": str(trade_date(t.exit_time)), "symbol": t.symbol, "side": "long" if t.side == 1 else "short", "qty": t.qty, "model": t.model, "grade": t.grade, "pnl": t.pnl, "r": t.r,
                     "source": t.source, "deviations": len(dev[t.id])} for t in sorted(allt, key=lambda t: t.exit_time)[-40:]][::-1],
        "performance": performance(allt, cfg), "discipline": None if last_day is None else discipline([t for t in allt if trade_date(t.exit_time) == last_day], cfg) | {"trade_date": str(last_day)},
        "readiness": next((x["payload"] for x in reversed(list(led.records("readiness"))) if x["payload"]["trade_date"] == td.isoformat()), None),
        "research": {"trials": len(list(research.records("trial"))) if research else 0, "holdouts": [x["payload"] for x in research.records("holdout")] if research else [],
                     "reports": [x["payload"] for x in research.records("report", limit=5)] if research else [], "shadow": desk.shadow.report()},
        "milestone": milestone(cfg.milestone.monthly_payout_usd, cfg.milestone.profit_split, r.max_risk_per_trade_usd or r.max_daily_loss_usd) | {"goal": cfg.milestone.monthly_payout_usd,
                     "month": now.strftime("%B %Y"), "paid_this_month": round(sum(p["amount"] for p in month), 2), "history": payouts},
        "system": {"ledger_ok": ok, "ledger": chain, "specs_age_days": specs_age_days(now.date()), "licensed_sources": cfg.data.licensed_sources, "integrations": integrations or {},
                   "components": [dict(zip(("name", "implemented", "tested", "connected", "needs"), c)) for c in COMPONENTS]},
    }


def integrations() -> dict:
    """What is configured on this machine. Configured is not the same as proven to work."""
    has = lambda k: bool(os.environ.get(k))
    c = raw("agents.yaml")
    return {"Licensed bar source": "named in config" if founder().data.licensed_sources else "NOT CONNECTED", "Broker account feed": "NOT CONNECTED: snapshots are typed in", "News feed": "NOT CONNECTED",
            "Language models": "ON" if c["enabled"] else "OFF", "Discord alerts": "address set" if has("BLACKLINE_DISCORD_WEBHOOK") else "NOT CONNECTED",
            "TradingView relay": "token set" if has("BLACKLINE_RELAY_TOKEN") else "NOT CONNECTED", "Order execution": "NOT BUILT, by design"}

