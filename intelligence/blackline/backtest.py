"""QUANT. Bar-by-bar simulation with conservative fills, plus the tests that try to kill a result.

Fill rules (each one chosen to make results worse, not better):
- A signal on bar i can only be entered from bar i+1.
- Market entries pay slippage. If the open is more than 0.25R worse than planned the trade is skipped: no chasing.
- A limit fills only when price trades THROUGH it by a tick. A target likewise.
- If one bar touches both stop and target, the stop is assumed to come first.
- Stops pay slippage, and a gap through the stop fills at the open.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime
from math import floor
from statistics import NormalDist

import numpy as np
import pandas as pd

from .clock import session_at
from .config import Founder, Scoring
from .contracts import Spec, spec
from .features import Ctx, DAY0
from .ledger import Ledger, digest
from .regime import HALT, compute as compute_regime
from .risk import limits as money
from .scoring import score
from .setups import Candidate, Params, detect

FLAT_MIN = (16 * 60 + 10 - DAY0) % 1440   # 16:10 ET
MAX_HOLD = 48                             # bars


@dataclass
class Fill:
    status: str                  # filled | missed | expired | cancelled | open
    entry_bar: int | None = None
    exit_bar: int | None = None
    entry: float | None = None
    exit: float | None = None
    reason: str = ""
    points: float = 0.0          # after slippage, before commission
    mae: float = 0.0             # points
    mfe: float = 0.0


def play(ctx: Ctx, c: Candidate, first: int, *, last: int | None = None, max_hold: int = MAX_HOLD) -> Fill:
    """What the plan would have done from bar `first` on. Never reads a bar before `first`."""
    s, tick, end = c.side, ctx.sp.tick, ctx.n - 1 if last is None else last
    planned = abs(c.entry - c.stop)
    slip = lambda j: ctx.sp.slippage_ticks["rth" if 930 <= ctx.m[j] < 1320 else "overnight"] * tick
    j = first
    if c.entry_type == "market":
        if j > end:
            return Fill("open")
        fill = ctx.o[j] + s * slip(j)
        if (fill - c.stop) * s <= 0 or (c.target - fill) * s <= 0 or (fill - c.entry) * s > 0.25 * planned:
            return Fill("missed", reason="price moved before entry")
    else:
        while True:
            if j > min(end, c.expiry):
                return Fill("open") if j <= c.expiry else Fill("expired", reason="limit not reached")
            touched = ctx.l[j] <= c.entry - tick if s == 1 else ctx.h[j] >= c.entry + tick
            if touched:
                fill = c.entry
                break
            if (ctx.h[j] >= c.target) if s == 1 else (ctx.l[j] <= c.target):
                return Fill("cancelled", reason="target traded before entry")
            j += 1
    e, mae, mfe = j, 0.0, 0.0
    while j <= end:
        against = (fill - (ctx.l[j] if s == 1 else ctx.h[j])) * s
        favor = ((ctx.h[j] if s == 1 else ctx.l[j]) - fill) * s
        mae = max(mae, against)
        out = reason = None
        if (ctx.l[j] <= c.stop) if s == 1 else (ctx.h[j] >= c.stop):
            gap = j > e and (ctx.o[j] - c.stop) * s < 0
            out, reason = (ctx.o[j] if gap else c.stop) - s * slip(j), "stop"
        else:
            # On a limit entry's first bar the favorable extreme may have come before the fill, so ignore it.
            if j > e or c.entry_type == "market":
                mfe = max(mfe, favor)
                if (ctx.h[j] >= c.target + tick) if s == 1 else (ctx.l[j] <= c.target - tick):
                    out, reason = c.target, "target"
            if out is None and (j - e >= max_hold or FLAT_MIN <= ctx.m[j] + 5 < 1440 or (j < ctx.n - 1 and ctx.day[j + 1] != ctx.day[j])):
                out, reason = ctx.c[j] - s * slip(j), "time"
        if out is not None:
            return Fill("filled", e, j, fill, float(out), reason, float((out - fill) * s), float(mae), float(mfe))
        j += 1
    return Fill("open", e, None, fill, mae=mae, mfe=mfe)


def simulate(ctx: Ctx, symbol: str, cfg: Founder, sc: Scoring, *, commission: float, size: float | None = None, models=None, params: Params | None = None,
             start: date | None = None, end: date | None = None, limits: bool = True, min_score: float | None = None) -> pd.DataFrame:
    """Trades taken by the rules on `symbol` (use the micro). `limits` applies the founder's session,
    cooldown, trade-count, daily and weekly loss, no-size-up, A+ and volatility rules, and needs an account `size`.
    Signals come from ctx's market prices."""
    if limits and not size:
        raise ValueError("an account size is needed to apply the founder's limits")
    lim = money(size, cfg) if limits else None
    sp, reg = spec(symbol), compute_regime(ctx)
    day0 = pd.Timestamp("1970-01-01")
    lo = (pd.Timestamp(start) - day0).days if start else -1
    hi = (pd.Timestamp(end) - day0).days if end else 10**9
    rows, busy, r = [], -1, cfg.risk
    day, dpnl, last_loss, stopped, counts, last_risk, lost = None, 0.0, -10**9, False, {}, None, False
    wk, wpnl = None, 0.0
    for i in range(60, ctx.n - 1):
        if i <= busy or not lo <= ctx.day[i] <= hi:
            continue
        if ctx.day[i] != day:
            day, dpnl, last_loss, stopped, counts, last_risk, lost = ctx.day[i], 0.0, -10**9, False, {}, None, False
            if (w := (int(day) + 3) // 7) != wk:             # day 0 was a Thursday, so weeks start on Monday
                wk, wpnl = w, 0.0
        when = ctx.t[i + 1].to_pydatetime()
        sess, may = session_at(when, cfg)
        if limits and (not may or stopped or counts.get(sess, 0) >= r.max_trades_per_session or (i + 1 - last_loss) * 5 < r.cooldown_after_loss_min):
            continue
        if limits and reg["label"][i] in HALT:
            continue
        cands = [c for c in detect(ctx, i, params, models) if not c.reject]
        if not cands:
            continue
        scored = sorted(((score(ctx, i, c, cfg, sc), c) for c in cands), key=lambda x: -x[0]["total"])
        s, c = scored[0]
        if min_score is not None and s["total"] < min_score:
            continue
        dist = abs(c.entry - c.stop)
        slip = sp.slippage_ticks["overnight"] * sp.tick_value
        unit = sp.ticks(dist) * sp.tick_value + 2 * commission + 2 * slip
        qty = 1
        if limits:
            budget = min(lim.per_trade, lim.daily + min(0.0, dpnl), lim.weekly + min(0.0, wpnl))
            if r.no_size_up_after_loss and last_risk and (lost or dpnl < 0):
                budget = min(budget, last_risk * unit / (dist * sp.point_value))
            qty = min(floor(budget / unit + 1e-9), cfg.baseline_contracts.get(symbol, 1) or 1)
        if qty < 1:
            continue
        f = play(ctx, c, i + 1)
        if f.status != "filled":
            if c.entry_type == "limit":
                busy = min(c.expiry, ctx.n - 1)     # the working order occupies the one-thesis slot
            continue
        busy = f.exit_bar
        pnl = f.points * sp.point_value * qty - 2 * commission * qty
        dpnl, wpnl, lost = dpnl + pnl, wpnl + pnl, pnl < 0
        counts[sess] = counts.get(sess, 0) + 1
        if pnl < 0:
            last_loss = f.exit_bar + 1
        elif s["grade"] in r.stop_after_win_grades:
            stopped = True
        risk = last_risk = dist * sp.point_value * qty
        rows.append({"symbol": symbol, "model": c.model, "side": c.side, "signal_time": ctx.t[i], "entry_time": ctx.t[f.entry_bar], "exit_time": ctx.t[f.exit_bar],
                     "trade_date": (day0 + pd.Timedelta(days=int(ctx.day[i]))).date(), "session": sess or "none", "hour": int(ctx.t[f.entry_bar].hour),
                     "entry": f.entry, "stop": c.stop, "target": c.target, "exit": f.exit, "reason": f.reason, "qty": qty, "pnl": pnl, "risk": risk,
                     "r": pnl / risk, "mae_r": f.mae / dist, "mfe_r": f.mfe / dist, "score": s["total"], "grade": s["grade"], "regime": str(reg["label"][i])})
    cols = ["symbol", "model", "side", "signal_time", "entry_time", "exit_time", "trade_date", "session", "hour", "entry", "stop", "target", "exit", "reason", "qty", "pnl", "risk", "r", "mae_r", "mfe_r", "score", "grade", "regime"]
    return pd.DataFrame(rows, columns=cols)


# ---- statistics ------------------------------------------------------------------------
def sample_label(n: int) -> str:
    return "INSUFFICIENT (under 30)" if n < 30 else "PRELIMINARY (under 100)" if n < 100 else "USABLE" if n < 300 else "SOLID"


def longest_streak(losses: np.ndarray) -> int:
    best = run = 0
    for x in losses:
        run = run + 1 if x else 0
        best = max(best, run)
    return best


def metrics(t: pd.DataFrame, seed: int = 0) -> dict:
    n = len(t)
    if n == 0:
        return {"trades": 0, "sample": sample_label(0)}
    r, pnl = t.r.to_numpy(float), t.pnl.to_numpy(float)
    win, loss = r > 0, r < 0
    eq = np.r_[0, pnl.cumsum()]
    out = {"trades": n, "sample": sample_label(n), "win_rate": win.mean(), "avg_win_r": r[win].mean() if win.any() else 0.0,
           "avg_loss_r": r[loss].mean() if loss.any() else 0.0, "expectancy_r": r.mean(), "expectancy_usd": pnl.mean(), "total_usd": pnl.sum(),
           "profit_factor": pnl[pnl > 0].sum() / -pnl[pnl < 0].sum() if (pnl < 0).any() else None,
           "max_drawdown_usd": (np.maximum.accumulate(eq) - eq).max(), "longest_losing_streak": longest_streak(loss)}
    if "mae_r" in t:
        out |= {"avg_mae_r": t.mae_r.mean(), "avg_mfe_r": t.mfe_r.mean()}
    sd = r.std(ddof=1) if n > 1 else 0.0
    out["t_stat"] = r.mean() / (sd / np.sqrt(n)) if sd > 0 else 0.0
    if n >= 10:
        rng = np.random.default_rng(seed)
        b = r[rng.integers(0, n, (4000, n))].mean(1)
        out["expectancy_r_90ci"] = [float(np.quantile(b, .05)), float(np.quantile(b, .95))]
    return {k: round(float(v), 4) if isinstance(v, (float, np.floating)) else v for k, v in out.items()}


def breakdown(t: pd.DataFrame, by: str) -> dict:
    return {str(k): metrics(g) for k, g in t.groupby(by)} if len(t) else {}


def hurdle(trials: int, alpha: float = 0.05) -> float:
    """t-statistic a result must beat after `trials` variants were tried (Sidak correction).
    Twenty variants of a strategy with no edge will usually produce one that looks good."""
    return NormalDist().inv_cdf((1 - alpha) ** (1 / max(1, trials)))


def verdict(m: dict, trials: int) -> str:
    if m["trades"] < 100:
        return "NOT ENOUGH DATA"
    if m["t_stat"] <= hurdle(trials) or m["expectancy_r"] <= 0:
        return "NO DEMONSTRATED EDGE"
    return "EDGE SUPPORTED ON THIS SAMPLE: confirm on the sealed holdout, then in shadow mode"


def walk_forward(ctx: Ctx, symbol: str, cfg: Founder, sc: Scoring, grid: list[Params], *, commission: float, size: float, models=None,
                 train_days: int = 60, test_days: int = 20) -> dict:
    """Pick the best parameters on each training window, then trade the next unseen window with them."""
    runs = [simulate(ctx, symbol, cfg, sc, commission=commission, size=size, models=models, params=p) for p in grid]
    days = sorted({(pd.Timestamp("1970-01-01") + pd.Timedelta(days=int(d))).date() for d in ctx.day})
    folds, oos = [], []
    for a in range(0, len(days) - train_days - test_days + 1, test_days):
        tr, te = set(days[a:a + train_days]), set(days[a + train_days:a + train_days + test_days])
        scores = [(m["expectancy_r"] if (m := metrics(x[x.trade_date.isin(tr)]))["trades"] >= 10 else -np.inf) for x in runs]
        k = int(np.argmax(scores))
        if scores[k] == -np.inf:
            folds.append({"test_from": str(min(te)), "chosen": None, "note": "fewer than 10 training trades"})
            continue
        part = runs[k][runs[k].trade_date.isin(te)]
        oos.append(part)
        folds.append({"test_from": str(min(te)), "chosen": k, "train_r": round(float(scores[k]), 3), "test": metrics(part)})
    joined = pd.concat(oos) if oos else runs[0].iloc[:0]
    ins = [f["train_r"] for f in folds if f.get("chosen") is not None]
    m = metrics(joined)
    eff = m["expectancy_r"] / np.mean(ins) if ins and np.mean(ins) > 0 and m["trades"] else None
    return {"folds": folds, "out_of_sample": m, "efficiency": None if eff is None else round(float(eff), 2), "trials": len(grid)}


def sensitivity(ctx: Ctx, symbol: str, cfg: Founder, sc: Scoring, *, name: str, values: list, commission: float, size: float, models=None) -> dict:
    """A real edge survives small changes. One good value surrounded by bad ones is a fluke."""
    rows = {}
    for v in values:
        m = metrics(simulate(ctx, symbol, cfg, sc, commission=commission, size=size, models=models, params=Params(**{name: v})))
        rows[str(v)] = {"trades": m["trades"], "expectancy_r": m.get("expectancy_r")}
    e = [x["expectancy_r"] for x in rows.values() if x["expectancy_r"] is not None]
    return {"parameter": name, "values": rows, "share_positive": round(float(np.mean([x > 0 for x in e])), 2) if e else None}


def monte_carlo(r: np.ndarray, *, risk_usd: float, drawdown: float, target: float, max_trades: int = 300, sims: int = 5000,
                block: int = 5, trailing: bool = True, locks: bool = True, seed: int = 0) -> dict:
    """Resamples blocks of trades (keeping streaks) and asks how often the account fails before the target."""
    r = np.asarray(r, float)
    if len(r) < 30:
        return {"error": f"only {len(r)} trades: at least 30 are needed"}
    rng = np.random.default_rng(seed)
    starts = rng.integers(0, len(r), (sims, max_trades // block + 1))
    path = r[(starts[:, :, None] + np.arange(block)) % len(r)].reshape(sims, -1)[:, :max_trades] * risk_usd
    eq = path.cumsum(1)
    peak = np.maximum(0, np.maximum.accumulate(eq, 1))
    line = (peak - drawdown) if trailing else np.full_like(eq, -drawdown)
    if trailing and locks:
        line = np.minimum(line, 0)
    fail, win = eq <= line, eq >= target
    first = lambda x: np.where(x.any(1), x.argmax(1), max_trades + 1)
    ff, fw = first(fail), first(win)
    dd = (peak - eq).max(1)
    streaks = np.array([longest_streak(p < 0) for p in path[:1000]])
    return {"p_drawdown_before_target": round(float((ff < fw).mean()), 3), "p_target_first": round(float((fw < ff).mean()), 3),
            "p_neither": round(float(((ff > max_trades) & (fw > max_trades)).mean()), 3),
            "median_trades_to_target": int(np.median(fw[fw < ff])) + 1 if (fw < ff).any() else None,
            "max_drawdown_usd": {q: round(float(np.quantile(dd, x)), 0) for q, x in (("median", .5), ("95th percentile", .95))},
            "losing_streak": {"median": int(np.median(streaks)), "95th percentile": int(np.quantile(streaks, .95))}, "trades_sampled": len(r)}


def score_calibration(t: pd.DataFrame, seed: int = 0) -> dict:
    """Does a higher score go with better outcomes? Rank correlation with a permutation p-value."""
    if len(t) < 30:
        return {"error": f"only {len(t)} trades: at least 30 are needed", "by_grade": breakdown(t, "grade")}
    a, b = t.score.rank().to_numpy(), t.r.rank().to_numpy()
    rho = np.corrcoef(a, b)[0, 1] if a.std() and b.std() else 0.0
    rng = np.random.default_rng(seed)
    null = np.array([np.corrcoef(a, rng.permutation(b))[0, 1] for _ in range(2000)]) if a.std() else np.zeros(1)
    return {"rank_correlation": round(float(rho), 3), "p_value": round(float((null >= rho).mean()), 3), "by_grade": breakdown(t, "grade")}


# ---- research discipline ------------------------------------------------------------------
class Research:
    """Counts every variant tried and seals the holdout. Uses its own ledger file."""

    def __init__(self, ledger: Ledger):
        self.led = ledger

    def trial(self, family: str, what: dict) -> int:
        """Logs a distinct variant and returns how many this strategy family has now used."""
        key = digest(family, str(sorted(what.items())))
        seen = {r["ref"] for r in self.led.records("trial") if r["payload"]["family"] == family}
        if key not in seen:
            self.led.append("trial", {"family": family, **what}, "QUANT", ref=key)
        return len(seen | {key})

    def open_holdout(self, family: str, dataset: str, start: date, end: date, hypothesis: str) -> dict:
        """A holdout answers one question once. Reusing it turns it into training data."""
        for r in self.led.records("holdout"):
            p = r["payload"]
            if p["family"] == family and p["dataset"] == dataset and str(start) <= p["end"] and p["start"] <= str(end):
                raise PermissionError(f"holdout {p['start']} to {p['end']} was already used on {r['ts'][:10]} for: {p['hypothesis']}. Collect new data.")
        if len(hypothesis.split()) < 5:
            raise ValueError("state the hypothesis in a full sentence before opening the holdout")
        return self.led.append("holdout", {"family": family, "dataset": dataset, "start": str(start), "end": str(end), "hypothesis": hypothesis}, "QUANT")
