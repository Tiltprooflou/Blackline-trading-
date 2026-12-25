"""Causal market features. The value at bar i uses bars 0..i only and is known when bar i CLOSES.
tests/test_market.py proves it by recomputing on truncated data."""
from __future__ import annotations

from copy import copy
from dataclasses import dataclass, field

import numpy as np
import pandas as pd

from .contracts import Spec

DAY0 = 18 * 60  # the CME trade date starts at 18:00 ET


@dataclass
class Zone:
    """A fair value gap. side +1 = support, -1 = resistance. Inversion flips the side."""
    side: int
    bot: float
    top: float
    born: int                    # bar that confirmed it
    displaced: bool
    inverted: int | None = None  # bar whose close went through it
    dead: int | None = None      # bar that closed back through the inverted zone

    @property
    def mid(self) -> float:
        return (self.bot + self.top) / 2


def rolling(x, n, fn, minp=1):
    return getattr(pd.Series(x).rolling(n, min_periods=minp), fn)().to_numpy()


def shift(x, k):
    """x delayed by k bars, NaN where there is no history. Safe for any length."""
    return pd.Series(x, dtype=float).shift(k).to_numpy()


def ffill(x):
    return pd.Series(x).ffill().to_numpy()


def usual(x, m):
    """Median of x at the same minute of day over the previous 20 trade dates."""
    s = pd.Series(x, dtype=float)
    prev = s.groupby(m).shift()
    return prev.groupby(m).rolling(20, min_periods=3).median().droplevel(0).sort_index().to_numpy()


def structure(h, l, c, k=2):
    """Swings need k bars on each side, so one at i is known only at i+k.
    Trend flips when a close breaks the last confirmed swing."""
    n = len(c)
    sh, sl = np.full(n, np.nan), np.full(n, np.nan)
    if n > 2 * k:
        hi, lo = rolling(h, 2 * k + 1, "max", 2 * k + 1), rolling(l, 2 * k + 1, "min", 2 * k + 1)
        hk, lk = shift(h, k), shift(l, k)
        sh[hk == hi], sl[lk == lo] = hk[hk == hi], lk[lk == lo]
    fresh_h, fresh_l = sh.copy(), sl.copy()
    sh, sl = ffill(sh), ffill(sl)
    trend, bos = np.zeros(n, int), np.zeros(n, int)
    t = 0
    for i in range(1, n):
        up = c[i] > sh[i - 1] and c[i - 1] <= sh[i - 1]
        dn = c[i] < sl[i - 1] and c[i - 1] >= sl[i - 1]
        if up or dn:
            t = bos[i] = 1 if up else -1
        trend[i] = t
    return {"sh": sh, "sl": sl, "trend": trend, "bos": bos, "fresh_h": fresh_h, "fresh_l": fresh_l}


def session_levels(h, l, day, m, start, end):
    """High and low of [start, end) minutes after 18:00, visible only once the window has ended."""
    inside = (m >= start) & (m < end)
    hi = pd.Series(np.where(inside, h, np.nan)).groupby(day).cummax().groupby(day).ffill().to_numpy()
    lo = pd.Series(np.where(inside, l, np.nan)).groupby(day).cummin().groupby(day).ffill().to_numpy()
    # Bar i closes at m + bar length, so the window is complete on its last bar.
    done = m >= end - BAR_MIN
    return np.where(done, hi, np.nan), np.where(done, lo, np.nan)


BAR_MIN = 5


@dataclass
class Ctx:
    """Everything the engines need for one instrument, precomputed once."""
    df: pd.DataFrame
    sp: Spec
    genuine_flow: bool = False
    levels_hi: dict = field(default_factory=dict)
    levels_lo: dict = field(default_factory=dict)
    regime: dict = field(default_factory=dict)      # filled by regime.compute

    def __post_init__(self):
        d = self.df
        self.n = n = len(d)
        self.o, self.h, self.l, self.c, self.v = (d[x].to_numpy(float) for x in ("open", "high", "low", "close", "volume"))
        o, h, l, c, v = self.o, self.h, self.l, self.c, self.v
        self.t = d.index
        self.m = m = ((d.index.hour * 60 + d.index.minute - DAY0) % 1440).to_numpy()
        roll = d.index + pd.Timedelta(hours=6)
        self.day = day = (roll.normalize().tz_localize(None) - pd.Timestamp("1970-01-01")).days.to_numpy()
        week = (day + 3) // 7
        pc = np.r_[o[0], c[:-1]]
        tr = np.maximum(h, pc) - np.minimum(l, pc)
        self.atr = rolling(tr, 14, "mean")
        self.body = np.abs(c - o)
        self.rng = np.maximum(h - l, self.sp.tick)
        self.ema20 = pd.Series(c).ewm(span=20, adjust=False).mean().to_numpy()

        # VWAP anchored to the trade date, from typical price.
        g = pd.DataFrame({"pv": (h + l + c) / 3 * v, "v": v}).groupby(day).cumsum()
        self.vwap = (g.pv / g.v.clip(lower=1)).to_numpy()
        same = shift(day, 6) == day
        self.vwap_slope = np.where(same, (self.vwap - np.nan_to_num(shift(self.vwap, 6))) / self.atr, 0.0)

        # Volume against the same time of day over the previous 20 trade dates.
        self.rel_vol = pd.Series(v / usual(v, m)).fillna(1.0).to_numpy()

        # Structure on 5M, then on completed 15M, 1H and 4H bars.
        self.s5 = structure(h, l, c)
        self.htf = {tf: self._htf(tf) for tf in (15, 60, 240)}

        # Developing trade-date range and quartiles.
        self.day_hi = pd.Series(h).groupby(day).cummax().to_numpy()
        self.day_lo = pd.Series(l).groupby(day).cummin().to_numpy()
        self.day_pos = (c - self.day_lo) / np.maximum(self.day_hi - self.day_lo, self.sp.tick)

        def previous(key, col, fn):
            per = pd.Series(col).groupby(key).agg(fn).shift()
            return pd.Series(key).map(per).to_numpy(float)

        self.pdh, self.pdl = previous(day, h, "max"), previous(day, l, "min")
        self.pwh, self.pwl = previous(week, h, "max"), previous(week, l, "min")
        asia, london = session_levels(h, l, day, m, 0, 480), session_levels(h, l, day, m, 480, 840)
        self.orh, self.orl = session_levels(h, l, day, m, 930, 945)
        s15 = self.htf[15]
        eqh, eql = self._equal(s15["fresh_h"], s15["idx"]), self._equal(s15["fresh_l"], s15["idx"])
        self.levels_hi = {"previous week high": self.pwh, "previous day high": self.pdh, "Asia high": asia[0], "London high": london[0],
                          "opening range high": self.orh, "equal highs": eqh, "15M swing high": s15["sh_at"]}
        self.levels_lo = {"previous week low": self.pwl, "previous day low": self.pdl, "Asia low": asia[1], "London low": london[1],
                          "opening range low": self.orl, "equal lows": eql, "15M swing low": s15["sl_at"]}
        self.zones = self._zones()
        self.sweep_lo, self.sweep_hi = self._sweeps(1), self._sweeps(-1)
        self._flow()

    # ---- helpers ---------------------------------------------------------------
    def _htf(self, tf):
        """Higher-timeframe structure mapped onto 5M bars, using completed bars only."""
        b = self.day * 10000 + self.m // tf
        g = pd.DataFrame({"b": b, "h": self.h, "l": self.l, "c": self.c, "o": self.o}).groupby("b", sort=True)
        x = g.agg(o=("o", "first"), h=("h", "max"), l=("l", "min"), c=("c", "last"))
        s = structure(x.h.to_numpy(), x.l.to_numpy(), x.c.to_numpy())
        pos = np.searchsorted(x.index.to_numpy(), b)
        closes = (self.m % tf) == tf - BAR_MIN      # this 5M bar completes the higher bar
        idx = np.where(closes, pos, pos - 1)
        pick = lambda a, fill: np.where(idx >= 0, a[np.maximum(idx, 0)], fill)
        out = {k: x[k].to_numpy() for k in "ohlc"} | s
        out |= {"idx": idx, "closes": closes, "trend_at": pick(s["trend"], 0).astype(int),
                "sh_at": pick(s["sh"], np.nan), "sl_at": pick(s["sl"], np.nan)}
        return out

    def _equal(self, fresh, idx):
        """Level of two consecutive swings within 0.15 ATR(5M) of each other."""
        out = np.full(len(fresh), np.nan)
        last, cur = np.nan, np.nan
        first = np.r_[True, idx[1:] != idx[:-1]]
        atr = pd.Series(self.atr[first & (idx >= 0)], index=idx[first & (idx >= 0)])
        for i, x in enumerate(fresh):
            if x == x:
                tol = 0.15 * float(atr.get(i, np.nan))
                cur = x if abs(x - last) <= tol else np.nan
                last = x
            out[i] = cur
        return np.where(idx >= 0, out[np.maximum(idx, 0)], np.nan)

    def _zones(self):
        h, l, c, atr, tick = self.h, self.l, self.c, self.atr, self.sp.tick
        zones, live = [], []
        for i in range(2, self.n):
            for z in live:
                if z.inverted is None:
                    if (z.side == 1 and c[i] < z.bot) or (z.side == -1 and c[i] > z.top):
                        z.inverted = i
                elif (z.side == 1 and c[i] > z.top) or (z.side == -1 and c[i] < z.bot):
                    z.dead = i
            live = [z for z in live if z.dead is None and i - z.born < 96]
            size = max(2 * tick, 0.15 * atr[i - 1])
            disp = self.body[i - 1] >= 1.2 * atr[i - 1] and self.body[i - 1] >= 0.6 * self.rng[i - 1]
            z = None
            if l[i] - h[i - 2] >= size:
                z = Zone(1, h[i - 2], l[i], i, bool(disp and c[i - 1] > self.o[i - 1]))
            elif l[i - 2] - h[i] >= size:
                z = Zone(-1, h[i], l[i - 2], i, bool(disp and c[i - 1] < self.o[i - 1]))
            if z:
                zones.append(z), live.append(z)
        self._born = np.array([z.born for z in zones], int)
        return zones

    def zones_at(self, i, lookback=96):
        """Zones known at bar i, newest first. States that change after i are hidden."""
        a, b = np.searchsorted(self._born, i - lookback), np.searchsorted(self._born, i, side="right")
        for z in reversed(self.zones[a:b]):
            if z.dead is None or z.dead > i:
                yield z, (z.inverted if z.inverted is not None and z.inverted <= i else None)

    def _sweeps(self, side):
        """Liquidity sweeps. side +1: price traded below a low and closed back above it within 3 bars."""
        n, tick = self.n, self.sp.tick
        levels = self.levels_lo if side == 1 else self.levels_hi
        ext = rolling(self.l, 3, "min") if side == 1 else rolling(self.h, 3, "max")
        hit = np.full(n, -1)
        c1 = shift(self.c, 1)
        for k, L in enumerate(levels.values()):
            with np.errstate(invalid="ignore"):
                if side == 1:
                    ev = (ext <= L - tick) & (self.c > L) & ((c1 <= L) | (self.l <= L - tick))
                    before = shift(rolling(self.c, 9, "max"), 3) > L
                else:
                    ev = (ext >= L + tick) & (self.c < L) & ((c1 >= L) | (self.h >= L + tick))
                    before = shift(rolling(self.c, 9, "min"), 3) < L
            ev &= before
            hit = np.where((hit < 0) & ev, k, hit)
        names = list(levels)
        idx = np.where(hit >= 0, np.arange(n), -1)
        last = np.maximum.accumulate(idx)
        return {"last": last, "hit": hit, "names": names}

    def recent_sweep(self, i, side, within=12):
        s = self.sweep_lo if side == 1 else self.sweep_hi
        j = s["last"][i]
        if j < 0 or i - j > within:
            return None
        a = max(0, j - 2)
        ext = self.l[a:i + 1].min() if side == 1 else self.h[a:i + 1].max()
        return {"bar": int(j), "level": s["names"][s["hit"][j]], "extreme": float(ext)}

    def _flow(self):
        """Order flow. Genuine only when the feed supplies bid and ask volume.
        Otherwise an APPROXIMATION from where each bar closed in its range."""
        if self.genuine_flow:
            delta = (self.df.ask_volume - self.df.bid_volume).to_numpy(float)
            self.flow_mode = "A"
        else:
            delta = self.v * ((self.c - self.l) - (self.h - self.c)) / self.rng
            self.flow_mode = "B"
        self.delta = delta
        self.delta6 = rolling(delta, 6, "sum") / np.maximum(rolling(self.v, 6, "sum"), 1)
        # High effort with little result: unusual volume, small body.
        effort = (self.rel_vol >= 1.5) & (self.body <= 0.35 * self.rng)
        lower = np.minimum(self.o, self.c) - self.l >= 0.4 * self.rng
        upper = self.h - np.maximum(self.o, self.c) >= 0.4 * self.rng
        self.absorb = np.where(effort & lower, 1, np.where(effort & upper, -1, 0))

    def upto(self, i):
        """The same context as if bar i were the newest. Valid because every feature is causal;
        tests compare it with a full recomputation."""
        v, n = copy(self), self.n
        cut = lambda a: a[:i + 1] if isinstance(a, np.ndarray) and len(a) == n else a
        for k, a in vars(self).items():
            if isinstance(a, dict):
                setattr(v, k, {q: ({r: cut(b) for r, b in w.items()} if isinstance(w, dict) else cut(w)) for q, w in a.items()})
            elif k != "_born":
                setattr(v, k, cut(a))
        v.df, v.t, v.n = self.df.iloc[:i + 1], self.t[:i + 1], i + 1
        return v

    # ---- queries ---------------------------------------------------------------
    def opposing_levels(self, i, side, beyond):
        """Known liquidity past `beyond` in the trade's direction, nearest first."""
        out = []
        for name, a in (self.levels_hi if side == 1 else self.levels_lo).items():
            x = a[i]
            if x == x and (x - beyond) * side > 0:
                out.append((float(x), name))
        x = self.day_hi[i] if side == 1 else self.day_lo[i]
        if (x - beyond) * side > 0:
            out.append((float(x), "day high" if side == 1 else "day low"))
        return sorted(out, key=lambda t: abs(t[0] - beyond))

    def quartiles(self, i):
        lo, hi = self.day_lo[i], self.day_hi[i]
        return {f"{q}%": round(float(lo + (hi - lo) * q / 100), 4) for q in (0, 25, 50, 75, 100)}

    def profile(self, i, bins=40):
        """Volume by price for the current trade date, spread evenly across each bar's range.
        An APPROXIMATION: real volume at price needs tick data."""
        a = i
        while a > 0 and self.day[a - 1] == self.day[i]:
            a -= 1
        lo, hi = self.l[a:i + 1].min(), self.h[a:i + 1].max()
        if hi - lo < self.sp.tick * 4:
            return None
        edges = np.linspace(lo, hi, bins + 1)
        w = np.zeros(bins)
        for j in range(a, i + 1):
            ov = np.clip(np.minimum(edges[1:], self.h[j]) - np.maximum(edges[:-1], self.l[j]), 0, None)
            w += self.v[j] * (ov / ov.sum() if ov.sum() > 0 else 0)
        mid = (edges[1:] + edges[:-1]) / 2
        p = int(w.argmax())
        lo_i = hi_i = p
        total, got = w.sum(), w[p]
        while got < 0.7 * total and (lo_i > 0 or hi_i < bins - 1):
            below, above = (w[lo_i - 1] if lo_i else -1), (w[hi_i + 1] if hi_i < bins - 1 else -1)
            if above >= below:
                hi_i += 1; got += w[hi_i]
            else:
                lo_i -= 1; got += w[lo_i]
        r = self.sp.round
        return {"poc": r(mid[p]), "val": r(edges[lo_i]), "vah": r(edges[hi_i + 1]), "approximation": True}


def smt(a: Ctx, b: Ctx, i: int, j: int) -> int:
    """SMT divergence on confirmed 15M swings. +1: one instrument swept its last swing low within
    12 bars while the other held its own. -1: the same at the highs. 0: none."""
    for side in (1, -1):
        def broke(x, k):
            lv = x.htf[15]["sl_at" if side == 1 else "sh_at"][max(0, k - 12)]
            w = x.l[max(0, k - 11):k + 1].min() if side == 1 else x.h[max(0, k - 11):k + 1].max()
            return lv == lv and (lv - w) * side > 0
        if broke(a, i) != broke(b, j):
            return side
    return 0
