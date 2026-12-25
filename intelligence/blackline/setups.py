"""The eight BLACKLINE entry models as objective rules.

Each detector looks at one closed bar and returns a Candidate or None. Entries happen on a later
bar, never on the bar that produced the signal. docs/SETUPS.md is generated from MODELS.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Callable

import numpy as np

from .features import Ctx


@dataclass
class Params:
    """Every tunable number. Change one at a time, through EVOLVE."""
    min_rr: float = 2.0
    max_rr: float = 3.0
    stop_buffer_atr: float = 0.10
    min_stop_atr: float = 0.40
    max_stop_atr: float = 2.50
    sweep_window: int = 12          # bars a sweep stays relevant
    retest_window: int = 24         # bars an inverted gap may wait for its retest
    limit_expiry: int = 12          # bars a resting limit entry stays valid
    market_expiry: int = 1          # bars after the signal a market entry stays valid
    or_end: int = 945               # 09:45 ET, in minutes after 18:00
    or_last: int = 1050             # 11:30 ET
    volume_confirm: float = 1.2


@dataclass
class Candidate:
    model: str
    side: int
    bar: int
    entry_type: str                 # market = next bar's open, limit = resting at `entry`
    entry: float
    stop: float
    target: float
    target_basis: str
    expiry: int                     # last bar on which entry is allowed
    invalidation: str
    evidence: dict = field(default_factory=dict)
    reject: str = ""                # why the plan failed its own rules. Kept for the shadow book.

    @property
    def rr(self) -> float:
        r = abs(self.entry - self.stop)
        return abs(self.target - self.entry) / r if r else 0.0

    def as_dict(self) -> dict:
        return asdict(self) | {"rr": round(self.rr, 2), "direction": "long" if self.side == 1 else "short"}


def build(ctx: Ctx, i: int, p: Params, model: str, side: int, raw_stop: float, why_stop: str, *,
          entry: float | None = None, limit: bool = False, evidence: dict | None = None) -> Candidate | None:
    sp, atr = ctx.sp, ctx.atr[i]
    if not atr > 0:
        return None
    e = sp.round(ctx.c[i] if entry is None else entry)
    # Structural stop plus a buffer, widened (never tightened) to the minimum distance.
    dist = max((e - raw_stop) * side + p.stop_buffer_atr * atr, p.min_stop_atr * atr, 2 * sp.tick)
    dist = sp.ticks(dist) * sp.tick
    stop = sp.round(e - side * dist)
    reject = f"structural stop is {dist / atr:.1f} ATR away (limit {p.max_stop_atr:.10g})" if dist > p.max_stop_atr * atr else ""
    # The first opposing level must leave at least the minimum reward. Targets are capped, never stretched.
    levels = ctx.opposing_levels(i, side, e + side * 2 * sp.tick)
    cap = e + side * p.max_rr * dist
    if not levels:
        target, basis = e + side * p.min_rr * dist, f"{p.min_rr:.10g}R, no opposing level on record"
    else:
        x, name = levels[0]
        room = abs(x - e) / dist
        if room < p.min_rr:
            reject = reject or f"{name} at {x:.10g} is only {room:.1f}R away"
            target, basis = e + side * p.min_rr * dist, f"hypothetical {p.min_rr:.10g}R beyond {name}"
        elif room > p.max_rr:
            target, basis = cap, f"{p.max_rr:.10g}R, before {name}"
        else:
            target, basis = x - side * sp.tick, name
            if abs(target - e) / dist < p.min_rr:
                target = e + side * p.min_rr * dist
    return Candidate(model, side, i, "limit" if limit else "market", e, stop, sp.round(target), basis,
                     i + (p.limit_expiry if limit else p.market_expiry), why_stop, evidence or {}, reject)


def _ext(ctx, a, b, side):
    """Extreme against the trade between bars a and b inclusive."""
    a = max(0, a)
    return float(ctx.l[a:b + 1].min() if side == 1 else ctx.h[a:b + 1].max())


def m1_sweep_ifvg(ctx, i, side, p):
    sw = ctx.recent_sweep(i, side, p.sweep_window)
    if not sw:
        return None
    for z, inv in ctx.zones_at(i, 36):
        if z.side == -side and inv == i and z.born >= sw["bar"] - p.sweep_window:
            return build(ctx, i, p, "M1", side, sw["extreme"], "a close beyond the sweep extreme",
                         evidence={"sweep": sw, "zone": z.born, "inversion": i})


def m2_ifvg_retest(ctx, i, side, p):
    for z, inv in ctx.zones_at(i, 96):
        if z.side != -side or inv is None or not 0 < i - inv <= p.retest_window:
            continue
        near = z.top if side == 1 else z.bot
        touch = ctx.l[i] <= near if side == 1 else ctx.h[i] >= near
        hold = (ctx.c[i] - near) * side > 0 and (ctx.c[i] - ctx.o[i]) * side > 0
        if not (touch and hold):
            continue
        earlier = ctx.l[inv + 1:i].min(initial=np.inf) <= near if side == 1 else ctx.h[inv + 1:i].max(initial=-np.inf) >= near
        if not earlier:             # first retest only
            far = z.bot if side == 1 else z.top
            worst = min(_ext(ctx, i, i, side), far) if side == 1 else max(_ext(ctx, i, i, side), far)
            return build(ctx, i, p, "M2", side, worst, "a close back through the inverted gap", evidence={"zone": z.born, "inversion": inv, "retest": i})


def m3_displacement(ctx, i, side, p):
    for z, inv in ctx.zones_at(i, 0):
        if z.born == i and z.side == side and z.displaced and inv is None and side in ctx.s5["bos"][i - 1:i + 1]:
            return build(ctx, i, p, "M3", side, _ext(ctx, i - 2, i - 1, side), "a close beyond the origin of the displacement",
                         entry=z.mid, limit=True, evidence={"zone": z.born, "displacement": i - 1, "bos": i - 1})


def m4_orb(ctx, i, side, p):
    if not p.or_end <= ctx.m[i] <= p.or_last:
        return None
    lv, other = (ctx.orh[i], ctx.orl[i]) if side == 1 else (ctx.orl[i], ctx.orh[i])
    if not lv == lv:
        return None
    a = i
    while a > 0 and ctx.day[a - 1] == ctx.day[i] and ctx.m[a - 1] >= p.or_end:
        a -= 1
    beyond = (ctx.c[a:i] - lv) * side > 0
    if not beyond.any():
        return None
    j = a + int(beyond.argmax())    # first breakout close
    near = lv + side * 0.1 * ctx.atr[i]
    seg = ctx.l[j + 1:i] if side == 1 else ctx.h[j + 1:i]
    if ((seg - near) * side <= 0).any() or i <= j:
        return None                 # only the first retest counts
    if (_ext(ctx, i, i, side) - near) * side <= 0 and (ctx.c[i] - lv) * side > 0:
        return build(ctx, i, p, "M4", side, min(_ext(ctx, i, i, 1), (lv + other) / 2) if side == 1 else max(_ext(ctx, i, i, -1), (lv + other) / 2),
                     "a close back inside the opening range past its midpoint", evidence={"level": "opening range", "breakout": j, "retest": i})


def m5_vwap(ctx, i, side, p):
    if i < 8 or ctx.day[i - 7] != ctx.day[i]:
        return None
    away = ((ctx.c[i - 6:i] - ctx.vwap[i - 6:i]) * side < 0).all()
    if away and (ctx.c[i] - ctx.vwap[i]) * side > 0 and ctx.rel_vol[i] >= p.volume_confirm and ctx.vwap_slope[i] * side > -0.05:
        return build(ctx, i, p, "M5", side, _ext(ctx, i - 3, i, side), "a close back on the wrong side of VWAP", evidence={"level": "VWAP", "reclaim": i, "volume": round(float(ctx.rel_vol[i]), 2)})


def m6_htf_rejection(ctx, i, side, p):
    s = ctx.htf[15]
    if not s["closes"][i] or s["idx"][i] < 0:
        return None
    k = s["idx"][i]
    o, h, l, c = (s[x][k] for x in "ohlc")
    wick = (min(o, c) - l) if side == 1 else (h - max(o, c))
    if h - l < 1.2 * ctx.atr[i] or wick < 0.5 * (h - l):
        return None
    h1 = ctx.htf[60]
    lv = {"1H swing": h1["sl_at" if side == 1 else "sh_at"][i], "previous day": (ctx.pdl if side == 1 else ctx.pdh)[i],
          "previous week": (ctx.pwl if side == 1 else ctx.pwh)[i]}
    for name, x in reversed(lv.items()):
        if x == x and ((l <= x < c) if side == 1 else (c < x <= h)):
            return build(ctx, i, p, "M6", side, l if side == 1 else h, "a 15M close beyond the rejection wick",
                         evidence={"level": name, "wick_share": round(float(wick / (h - l)), 2), "rejection": i})


def m7_failed_breakout(ctx, i, side, p):
    """side is the trade direction: a failed upside breakout is a short."""
    if i < 13:
        return None
    levels = ctx.levels_lo if side == 1 else ctx.levels_hi
    for name, a in levels.items():
        x = a[i]
        if not x == x or name.startswith("15M"):
            continue
        beyond = (ctx.c[i - 6:i] - x) * side < 0       # closes past the level, against the trade
        if beyond[-1] and (ctx.c[i] - x) * side > 0 and 1 <= beyond.sum() <= 5 and (ctx.c[i - 12:i - 6] - x).dot(np.full(6, side)) > 0:
            j = i - 6 + int(beyond.argmax())
            return build(ctx, i, p, "M7", side, _ext(ctx, j, i, side), "a new close beyond the failed breakout's extreme",
                         evidence={"level": name, "breakout": j, "failure": i})


def m8_trend_pullback(ctx, i, side, p):
    if i < 6 or ctx.htf[60]["trend_at"][i] != side or ctx.htf[15]["trend_at"][i] != side:
        return None
    ref = np.maximum(ctx.ema20, ctx.vwap) if side == 1 else np.minimum(ctx.ema20, ctx.vwap)
    if (ctx.c[i - 6] - ref[i - 6]) * side <= 0 or (ctx.c[i - 1] - ctx.c[i - 4]) * side >= 0:
        return None                 # needs extension, then a pullback
    low = _ext(ctx, i - 3, i, side)
    swing = ctx.htf[15]["sl_at" if side == 1 else "sh_at"][i]
    trig = ctx.h[i - 1] if side == 1 else ctx.l[i - 1]
    if (low - ref[i]) * side <= 0 and swing == swing and (low - swing) * side > 0 and (ctx.c[i] - trig) * side > 0:
        return build(ctx, i, p, "M8", side, low, "a close beyond the pullback extreme", evidence={"level": "EMA20 or VWAP", "trend": "1H and 15M", "trigger": i})


COMMON_DATA = "5M OHLCV with volume, resampled to 15M/1H/4H from completed bars only"
COMMON_TARGET = "The nearest known opposing level, capped at 3R. If that level is closer than 2R there is no trade."
COMMON_CANCEL = "Event status ORANGE, RED or UNKNOWN; stale data; a FORTRESS rejection; the target trades before the entry fills"
COMMON_TEST = "Signal on a closed bar, entry on a later bar, stop assumed first when stop and target share a bar, full costs, flat by the session limit"


@dataclass(frozen=True)
class Model:
    id: str
    name: str
    detect: Callable
    regimes: tuple[str, ...]        # hypothesis to test, not a finding
    requirements: str
    context: str
    trigger: str
    invalidation: str
    stop: str
    expiry: str
    target: str = COMMON_TARGET
    cancel: str = COMMON_CANCEL
    data: str = COMMON_DATA
    backtest: str = COMMON_TEST


REV, TREND = ("balanced range", "transitional"), ("bullish trend", "bearish trend", "breakout expansion")
MODELS: dict[str, Model] = {m.id: m for m in [
    Model("M1", "Liquidity Sweep and iFVG", m1_sweep_ifvg, REV + TREND,
          "Price trades at least one tick through a known low (high) and closes back above (below) it within 3 bars. A gap formed on the way there then inverts within 12 bars.",
          "At a previous day/week, Asia, London, opening range, equal or 15M swing level", "The 5M close that inverts the gap; enter at the next bar's open",
          "A close beyond the sweep extreme", "Beyond the sweep extreme plus 0.10 ATR, at least 0.40 ATR", "1 bar after the signal"),
    Model("M2", "Confirmed iFVG Retest", m2_ifvg_retest, REV + TREND,
          "A gap inverted within the last 24 bars and has not been retested.", "Any; scoring rewards higher-timeframe agreement",
          "First touch of the inverted gap that closes away from it in the trade direction; enter at the next open", "A close back through the gap",
          "Beyond the far edge of the gap or the retest wick, plus 0.10 ATR", "Setup: 24 bars after inversion. Entry: 1 bar after the signal"),
    Model("M3", "Displacement and FVG Retracement", m3_displacement, TREND,
          "A bar with body of at least 1.2 ATR and 60% of its range breaks the last confirmed 5M swing and leaves a gap of at least 0.15 ATR.",
          "Fresh break of structure", "Resting limit at the middle of the gap", "A close beyond the origin of the displacement",
          "Beyond the two bars that started the move, plus 0.10 ATR", "12 bars"),
    Model("M4", "Opening Range Breakout and Retest", m4_orb, ("breakout expansion",) + TREND[:2],
          "The 09:30 to 09:45 ET range is complete and a 5M bar has closed outside it.", "New York only, 09:45 to 11:30 ET",
          "First return to within 0.10 ATR of the broken edge that closes back outside; enter at the next open", "A close back inside past the range midpoint",
          "Beyond the range midpoint or retest wick, plus 0.10 ATR", "11:30 ET. Entry: 1 bar after the signal"),
    Model("M5", "VWAP Reclaim", m5_vwap, REV,
          "Six straight closes on one side of the trade-date VWAP, then a close on the other side with volume of at least 1.2x its time-of-day median.",
          "VWAP not sloping hard against the trade", "The reclaim close; enter at the next open", "A close back across VWAP", "Beyond the last 4 bars, plus 0.10 ATR", "1 bar after the signal"),
    Model("M6", "Higher-Timeframe Rejection", m6_htf_rejection, REV,
          "A completed 15M bar of at least 1.2 ATR(5M) pierces a 1H swing, previous day or previous week level and closes back with a wick of at least half its range.",
          "At a higher-timeframe level", "The 15M close; enter at the next 5M open", "A 15M close beyond the wick", "Beyond the wick, plus 0.10 ATR", "1 bar after the signal"),
    Model("M7", "Failed Breakout Reversal", m7_failed_breakout, ("balanced range",),
          "One to five closes beyond a known level after trading inside it, then a close back inside. A sweep only wicks through; this needs accepted closes that fail.",
          "At a previous day/week, session, opening range or equal level", "The close back inside; enter at the next open", "A new close beyond the failed extreme",
          "Beyond the failed breakout's extreme, plus 0.10 ATR", "1 bar after the signal"),
    Model("M8", "Trend Continuation Pullback", m8_trend_pullback, TREND[:2],
          "1H and 15M structure agree, price was extended, and a pullback reaches the 20 EMA or VWAP without breaking the last 15M swing.",
          "Established trend", "A close beyond the previous bar's extreme in the trend direction; enter at the next open", "A close beyond the pullback extreme",
          "Beyond the pullback extreme, plus 0.10 ATR", "1 bar after the signal"),
]}


def detect(ctx: Ctx, i: int, params: Params | None = None, models=None) -> list[Candidate]:
    """Every candidate produced by the close of bar i, valid or not."""
    p = params or Params()
    out = []
    if i < 60:
        return out
    for m in MODELS.values():
        if models and m.id not in models:
            continue
        for side in (1, -1):
            if c := m.detect(ctx, i, side, p):
                out.append(c)
    return out


def markdown() -> str:
    rows = [("Exact setup requirements", "requirements"), ("Market context", "context"), ("Entry trigger", "trigger"), ("Invalidation", "invalidation"),
            ("Stop placement", "stop"), ("Target selection", "target"), ("Cancellation conditions", "cancel"), ("Expiration", "expiry"),
            ("Required data", "data"), ("Backtesting rules", "backtest")]
    out = ["# Entry models", "", "Generated from `blackline/setups.py` by `blackline docs`. Edit the code, not this file.", "",
           "Shorts mirror longs. ATR is the 14-bar 5M average true range. The \"expected regimes\" are hypotheses that QUANT must test.", ""]
    for m in MODELS.values():
        out += [f"## {m.id}. {m.name}", "", "| Definition | Rule |", "|---|---|"]
        out += [f"| {label} | {getattr(m, attr)} |" for label, attr in rows]
        out += [f"| Expected regimes (untested) | {', '.join(m.regimes)} |", ""]
    return "\n".join(out)
