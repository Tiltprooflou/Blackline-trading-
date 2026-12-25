"""TITAN and ECHO. Trade records, rule adherence, discipline score and performance analysis."""
from __future__ import annotations

from datetime import datetime
from math import ceil
from pathlib import Path
from typing import Literal

import pandas as pd
from pydantic import AwareDatetime, Field, model_validator

from .backtest import metrics
from .clock import session_at, trade_date
from .config import Founder, Strict
from .contracts import spec


class Trade(Strict):
    """One closed live trade. `source` decides whether it counts as verified."""
    id: str
    symbol: str
    side: Literal[1, -1]
    qty: int = Field(ge=1)
    entry_time: AwareDatetime
    exit_time: AwareDatetime
    entry: float
    exit: float
    stop: float | None = None                # initial stop
    stop_final: float | None = None
    target: float | None = None
    commission: float = Field(ge=0)          # total for the round trip
    source: Literal["broker", "manual"]
    decision_id: str | None = None           # the desk decision this trade came from
    verdict: str | None = None               # FORTRESS verdict at the time
    approved_qty: int | None = None
    planned_entry: float | None = None
    model: str = "unplanned"
    grade: str = ""
    regime: str = ""
    founder_tag: str = ""                    # e.g. "A+"
    best_price: float | None = None          # best and worst price while open
    worst_price: float | None = None
    stress: int | None = Field(default=None, ge=1, le=5)
    notes: str = ""

    @model_validator(mode="after")
    def _sane(self):
        if self.exit_time < self.entry_time:
            raise ValueError("exit_time is before entry_time")
        if spec(self.symbol) is None:
            raise ValueError(f"no contract specification for {self.symbol}")
        return self

    @property
    def pnl(self) -> float:
        return round((self.exit - self.entry) * self.side * self.qty * spec(self.symbol).point_value - self.commission, 2)

    @property
    def risk_usd(self) -> float | None:
        if self.stop is None or (self.entry - self.stop) * self.side <= 0:
            return None
        return (self.entry - self.stop) * self.side * self.qty * spec(self.symbol).point_value

    @property
    def r(self) -> float | None:
        return round(self.pnl / self.risk_usd, 3) if self.risk_usd else None


# code: (deduction, what happened, the one thing to do next)
RULES = {
    "after_rejection": (40, "traded after FORTRESS rejected it", "When FORTRESS says REJECT, close the order ticket before doing anything else."),
    "no_stop": (40, "no protective stop on record", "Only enter with a bracket order so the stop exists the moment you are filled."),
    "widened_stop": (35, "stop moved further away", "Treat the first stop as final. You may only move it toward profit."),
    "oversize": (30, "larger than the approved size", "Type the approved size from the decision, not from memory."),
    "size_up_after_loss": (30, "risk increased after a loss", "After a loss the next trade risks the same or less."),
    "unplanned": (25, "no desk decision behind the trade", "Run `blackline check` before every entry."),
    "cooldown": (25, "re-entered before the cooldown ended", "Start a timer when a loss closes and leave the chart until it rings."),
    "over_trade_limit": (25, "over the session's trade limit", "Close the platform when the last allowed trade closes."),
    "after_aplus_win": (20, "kept trading after an A+ win", "Log the winner and end the trade date."),
    "outside_window": (15, "outside your entry windows", "Set the platform to close at the end of the window."),
    "chased": (15, "entered more than 0.25R worse than planned", "If price leaves without you, cancel the order and let the shadow desk track it."),
}


def deviations(trades: list[Trade], cfg: Founder) -> dict[str, list[str]]:
    """Rule deviations per trade, from the record alone. It describes actions, never feelings."""
    out: dict[str, list[str]] = {}
    closed: list[Trade] = []
    for t in sorted(trades, key=lambda x: x.entry_time):
        v = []
        before = [x for x in closed if x.exit_time <= t.entry_time and trade_date(x.exit_time) == trade_date(t.entry_time)]
        sess, ok = session_at(t.entry_time, cfg)
        if t.decision_id is None: v.append("unplanned")
        if t.verdict == "REJECT": v.append("after_rejection")
        if t.approved_qty is not None and t.verdict != "REJECT" and t.qty > t.approved_qty: v.append("oversize")
        if t.stop is None: v.append("no_stop")
        elif t.stop_final is not None and (t.stop - t.stop_final) * t.side > 0: v.append("widened_stop")
        if not ok: v.append("outside_window")
        if losses := [x for x in before if x.pnl < 0]:
            gap = (t.entry_time - max(x.exit_time for x in losses)).total_seconds() / 60
            if gap < cfg.risk.cooldown_after_loss_min: v.append("cooldown")
            last = max(before, key=lambda x: x.exit_time)
            if last.pnl < 0 and t.risk_usd and last.risk_usd and t.risk_usd > last.risk_usd * 1.05: v.append("size_up_after_loss")
        if len([x for x in before if session_at(x.entry_time, cfg)[0] == sess]) >= cfg.risk.max_trades_per_session: v.append("over_trade_limit")
        if any(x.pnl > 0 and {x.grade, x.founder_tag} & set(cfg.risk.stop_after_win_grades) for x in before): v.append("after_aplus_win")
        if t.planned_entry is not None and t.stop is not None and (t.entry - t.planned_entry) * t.side > 0.25 * abs(t.planned_entry - t.stop): v.append("chased")
        out[t.id] = v
        closed.append(t)
    return out


def letter(score: float) -> str:
    return next(g for g, lo in (("A", 90), ("B", 80), ("C", 70), ("D", 60), ("F", -1)) if score >= lo)


def discipline(trades: list[Trade], cfg: Founder) -> dict:
    """Process score for one trade date. Profit and loss do not enter it."""
    dev = deviations(trades, cfg)
    per = [{"trade": t.id, "process_score": (s := max(0, 100 - sum(RULES[c][0] for c in dev[t.id]))), "process_grade": letter(s),
            "result_usd": t.pnl, "deviations": [RULES[c][1] for c in dev[t.id]]} for t in trades]
    codes = [c for v in dev.values() for c in v]
    cost = {c: round(sum(t.pnl for t in trades if c in dev[t.id]), 2) for c in set(codes)}
    worst = min(cost, key=lambda c: (cost[c], -RULES[c][0])) if cost else None
    score = max(0, 100 - sum(RULES[c][0] for c in codes))
    repeated = sorted({c for c in codes if codes.count(c) >= 2})
    return {"score": score, "grade": letter(score), "trades": per,
            "costliest_deviation": None if worst is None else {"what": RULES[worst][1], "result_of_those_trades_usd": cost[worst], "note": "Associated with, not proven to be caused by"},
            "one_improvement": RULES[worst][2] if worst else "Nothing to fix. Repeat the same process next session.",
            "escalate_to_fortress": [RULES[c][1] for c in repeated]}


def readiness(sleep_hours: float, stress: int, plan_written: bool, calendar_reviewed: bool, distractions: bool) -> dict:
    """Pre-session check from what the founder reports. It asks; it does not diagnose."""
    flags = [m for bad, m in ((sleep_hours < 6, f"You reported {sleep_hours:.10g} hours of sleep."), (stress >= 4, f"You reported stress {stress} of 5."),
             (distractions, "You reported distractions."), (not plan_written, "No written plan for this session."), (not calendar_reviewed, "Today's calendar is not reviewed.")) if bad]
    must = [f for f in flags if f.startswith(("No written", "Today's"))]
    return {"status": "NOT READY" if must else "CAUTION" if flags else "READY", "flags": flags,
            "suggestion": "Finish the missing step before the window opens." if must else "Consider half size or watching this session only." if flags else "Trade the plan."}


# ---- ECHO ----------------------------------------------------------------------------------
def frame(trades: list[Trade], cfg: Founder) -> pd.DataFrame:
    dev = deviations(trades, cfg)
    rows = []
    for t in sorted(trades, key=lambda x: x.exit_time):
        sess, ok = session_at(t.entry_time, cfg)
        mfe = None if t.best_price is None else max(0.0, (t.best_price - t.entry) * t.side) * t.qty * spec(t.symbol).point_value
        prev = rows[-1] if rows and rows[-1]["trade_date"] == trade_date(t.entry_time) else None
        rows.append({"id": t.id, "pnl": t.pnl, "r": t.r, "trade_date": trade_date(t.entry_time), "instrument": spec(t.symbol).market, "session": sess or "outside",
                     "window": "inside entry windows" if ok else "outside entry windows", "model": t.model, "grade": t.grade or "ungraded", "regime": t.regime or "not recorded",
                     "weekday": trade_date(t.entry_time).strftime("%A"), "previous": "first trade of the day" if prev is None else "after a win" if prev["pnl"] > 0 else "after a loss",
                     "rules": "all rules followed" if not dev[t.id] else "rule deviation", "given_back": None if mfe is None else round(mfe - max(0.0, t.pnl), 2),
                     "verified": t.source == "broker"})
    return pd.DataFrame(rows)


CUTS = {"instrument": "Best instrument", "session": "Best session", "model": "Best entry model", "weekday": "Best day of the week", "window": "Inside and outside trading windows",
        "previous": "After a win or a loss", "grade": "By setup grade", "rules": "Strategy or execution", "regime": "By market regime"}


def performance(trades: list[Trade], cfg: Founder, only_verified: bool = False) -> dict:
    """Realized results only. Cuts with fewer than 30 trades never name a 'best'."""
    kept = [t for t in trades if t.source == "broker" or not only_verified]
    if not kept:
        return {"trades": 0, "excluded_unverified": len(trades), "note": "No broker-confirmed trades yet. Import an export from your platform." if trades else "No trades logged yet."}
    f = frame(kept, cfg)
    has_r = f.dropna(subset=["r"]).assign(r=lambda x: x.r.astype(float))
    cuts = {}
    for col, title in CUTS.items():
        g = {str(k): metrics(x) for k, x in has_r.groupby(col)}
        solid = {k: m for k, m in g.items() if m["trades"] >= 30}
        best = max(solid, key=lambda k: solid[k]["expectancy_r"]) if len(solid) >= 2 else None
        cuts[title] = {"groups": g, "best": best, "note": None if best else "Not enough trades to compare (30 per group needed)."}
    gb = f.given_back.dropna()
    return {"trades": len(f), "confirmed_by_broker": int(f.verified.sum()), "excluded_unverified": len(trades) - len(kept), "without_stop": len(f) - len(has_r), "net_usd": round(float(f.pnl.sum()), 2),
            "overall": metrics(has_r), "cuts": cuts, "profit_given_back_usd": round(float(gb.sum()), 2) if len(gb) else None,
            "daily": {str(k): round(float(v), 2) for k, v in f.groupby("trade_date").pnl.sum().items()}}


def import_csv(path: str | Path, columns: dict[str, str], *, tz: str, source: str = "broker") -> tuple[list[Trade], list[str]]:
    """Imports closed trades from a broker export. `columns` maps Trade fields to the file's headers.
    Rows that cannot be read are reported, never guessed."""
    df = pd.read_csv(path, dtype=str).fillna("")
    good, bad = [], []
    for k, row in df.iterrows():
        try:
            d = {f: row[h].strip() for f, h in columns.items() if row[h].strip() != ""}
            d["side"] = {"buy": 1, "long": 1, "b": 1, "1": 1, "sell": -1, "short": -1, "s": -1, "-1": -1}[d["side"].lower()]
            for f in ("entry_time", "exit_time"):
                ts = pd.Timestamp(d[f])
                d[f] = (ts.tz_localize(tz) if ts.tzinfo is None else ts).to_pydatetime()
            for f in ("entry", "exit", "stop", "target", "commission", "planned_entry"):
                if f in d: d[f] = float(d[f].replace("$", "").replace(",", ""))
            d["qty"] = int(float(d["qty"]))
            d.setdefault("id", f"I{d['entry_time']:%Y%m%d%H%M%S}-{k}")
            good.append(Trade(source=source, **d))
        except Exception as e:  # a bad row must not hide the good ones
            bad.append(f"row {k + 2}: {type(e).__name__}: {str(e).splitlines()[0]}")
    return good, bad


def match_logged(imported: list[Trade], logged: list[Trade]) -> tuple[list[Trade], int]:
    """Broker trades that are not on file yet, and how many of them confirm a trade the founder already logged.
    A confirmed trade keeps its id and the founder's notes and takes the broker's prices, times and costs, so nothing counts twice."""
    key = lambda t: (t.symbol, t.side, t.qty, t.entry_time, t.exit_time, t.entry, t.exit)
    have_ids, have = {t.id for t in logged}, {key(t) for t in logged if t.source == "broker"}
    open_, out, matched = [t for t in logged if t.source == "manual"], [], 0
    gap = lambda a, b: abs((a.exit_time - b.exit_time).total_seconds())
    for t in imported:
        if t.id in have_ids or key(t) in have:
            continue
        same = [m for m in open_ if (m.symbol, m.side, m.qty) == (t.symbol, t.side, t.qty) and gap(m, t) <= 600 and abs(m.entry - t.entry) <= 0.001 * t.entry]
        if same:
            m = min(same, key=lambda m: gap(m, t))
            open_.remove(m)
            told = {k: v for k, v in t.model_dump().items() if k in t.model_fields_set and k != "id"}
            t, matched = m.model_copy(update=told), matched + 1
        out.append(t)
    return out, matched


# ---- milestone -----------------------------------------------------------------------------------
def milestone(monthly_payout: float, split: float, risk_per_trade: float | None, account_size: float | None = None, expectancy_r: float | None = None, trades_per_month: int | None = None) -> dict:
    """What the payout goal implies. Planning arithmetic only: it is never sent to the risk engine."""
    gross = monthly_payout / split
    warning = "A goal for the business, not a quota. Falling behind never justifies more size or more trades."
    if not risk_per_trade:
        return {"gross_profit_needed": round(gross, 2), "r_needed_per_month": None, "share_of_account": None, "scenarios": [], "warning": warning}
    r_needed = gross / risk_per_trade
    table = [{"win_rate": w, "average_winner_r": rr, "expectancy_r": round(e, 3), "trades_needed": ceil(r_needed / e) if e > 0 else None}
             for w in (0.35, 0.40, 0.45, 0.50) for rr in (1.8, 2.7) if (e := w * rr - (1 - w) * 1.08) or True]
    out = {"gross_profit_needed": round(gross, 2), "r_needed_per_month": round(r_needed, 1), "share_of_account": round(gross / account_size, 3) if account_size else None, "scenarios": table, "warning": warning}
    if expectancy_r and trades_per_month:
        out["at_your_measured_edge"] = round(expectancy_r * trades_per_month * risk_per_trade * split, 2)
    return out
