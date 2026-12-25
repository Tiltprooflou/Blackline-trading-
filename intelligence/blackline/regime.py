"""Market regime from measurable variables. When the evidence is mixed it says so."""
from __future__ import annotations

import numpy as np
import pandas as pd

from .features import Ctx, rolling, shift, usual

REGIMES = ["bullish trend", "bearish trend", "balanced range", "breakout expansion", "volatility compression",
           "high-volatility event", "low-liquidity", "transitional"]
# Regimes in which nothing may qualify, whatever the score.
HALT = {"high-volatility event": "Bars are at least 2.5 times their usual range for this time of day. Find the cause before trading.",
        "low-liquidity": "Volume is under 40% of its usual level for this time of day."}


def compute(ctx: Ctx) -> dict:
    """Arrays for every bar, all causal. Computed once per context."""
    if ctx.regime:
        return ctx.regime
    c = ctx.c
    s = pd.Series(ctx.atr)
    # ATR percentile against about 20 trade dates.
    atr_pct = s.rolling(5520, min_periods=276).rank(pct=True).fillna(0.5).to_numpy()
    step = np.abs(np.diff(c, prepend=c[0]))
    net = np.abs(c - np.where(np.isnan(old := shift(c, 24)), c[0], old))
    eff = net / np.maximum(rolling(step, 24, "sum"), ctx.sp.tick)
    # Range so far against the usual range by this time of day.
    dr = ctx.day_hi - ctx.day_lo
    expansion = pd.Series(dr / usual(dr, ctx.m)).fillna(1.0).to_numpy()
    # Volatility now against the same time of day.
    r6 = rolling(ctx.h - ctx.l, 6, "mean")
    shock = pd.Series(r6 / usual(r6, ctx.m)).fillna(1.0).to_numpy()
    liq = rolling(ctx.rel_vol, 12, "mean")
    slope, t1h = ctx.vwap_slope, ctx.htf[60]["trend_at"]
    with np.errstate(invalid="ignore"):
        outside = (c > ctx.pdh) | (c < ctx.pdl) | (c > ctx.orh) | (c < ctx.orl)
    conds = [shock >= 2.5, liq < 0.4, (atr_pct < 0.2) & (eff < 0.3), (expansion >= 1.3) & outside & (eff >= 0.4),
             (eff >= 0.35) & (slope > 0.03) & (t1h == 1) & (c > ctx.vwap),
             (eff >= 0.35) & (slope < -0.03) & (t1h == -1) & (c < ctx.vwap), (eff < 0.25) & (np.abs(slope) < 0.08)]
    names = ["high-volatility event", "low-liquidity", "volatility compression", "breakout expansion", "bullish trend", "bearish trend", "balanced range"]
    label = np.select(conds, names, "transitional")
    ctx.regime = {"label": label, "atr_percentile": atr_pct, "efficiency": eff, "range_expansion": expansion,
            "volatility_vs_usual": shock, "volume_vs_usual": liq, "vwap_slope": slope, "structure_1h": t1h}
    return ctx.regime


def describe(reg: dict, i: int, breadth: float | None = None) -> dict:
    v = {k: round(float(a[i]), 3) for k, a in reg.items() if k != "label"}
    label = str(reg["label"][i])
    return {"label": label, "uncertain": label == "transitional", "variables": v,
            "missing": [] if breadth is not None else ["market breadth"]}
