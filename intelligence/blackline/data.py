"""Bar loading, quality checks and a synthetic generator for testing.

Bars are indexed by their OPEN time in America/New_York and carry open, high, low, close, volume.
Genuine order flow is optional: bid_volume (sells at the bid) and ask_volume (buys at the ask).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import pandas as pd

from .clock import NY

OHLCV = ["open", "high", "low", "close", "volume"]
FLOW = ["bid_volume", "ask_volume"]


def load_csv(path: str | Path, tz: str = "UTC") -> pd.DataFrame:
    """Reads a CSV with a time column (time, ts_event, timestamp, date or datetime) and OHLCV columns.
    Integer times are epoch seconds or nanoseconds. Text times without an offset are read in `tz`."""
    df = pd.read_csv(path)
    df.columns = [c.strip().lower() for c in df.columns]
    tcol = next((c for c in ("time", "ts_event", "timestamp", "datetime", "date") if c in df.columns), None)
    if tcol is None:
        raise ValueError(f"no time column in {list(df.columns)}")
    if missing := [c for c in OHLCV if c not in df.columns]:
        raise ValueError(f"missing columns {missing}")
    t = df[tcol]
    if pd.api.types.is_numeric_dtype(t):
        idx = pd.to_datetime(t, unit="ns" if t.iloc[0] > 1e14 else "s", utc=True)
    else:
        offset = t.astype(str).str.strip().str.contains(r"(?:Z|[+-]\d\d:?\d\d)$", regex=True) & t.astype(str).str.contains(":")
        if offset.any() and not offset.all():
            raise ValueError("some times have a UTC offset and some do not")
        # utc=True because one file can hold two offsets when it spans a clock change.
        idx = pd.to_datetime(t, utc=True) if offset.all() else pd.to_datetime(t).dt.tz_localize(tz)
    df.index = pd.DatetimeIndex(idx).tz_convert(NY)
    df.index.name = "time"
    keep = OHLCV + [c for c in FLOW if c in df.columns]
    return df[keep].astype(float)


@dataclass
class Quality:
    bars: int
    errors: list[str] = field(default_factory=list)     # unusable until fixed
    warnings: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not self.errors


def check(df: pd.DataFrame, minutes: int = 5) -> Quality:
    q = Quality(len(df))
    if df.empty:
        q.errors.append("no bars")
        return q
    if df.index.tz is None:
        q.errors.append("index has no time zone")
        return q
    if not df.index.is_monotonic_increasing:
        q.errors.append("bars are out of order")
    if n := int(df.index.duplicated().sum()):
        q.errors.append(f"{n} duplicate timestamps")
    if n := int(df[OHLCV].isna().any(axis=1).sum()):
        q.errors.append(f"{n} bars with missing values")
    bad = (df.high < df[["open", "close", "low"]].max(axis=1)) | (df.low > df[["open", "close", "high"]].min(axis=1))
    if n := int(bad.sum()):
        q.errors.append(f"{n} bars where high/low do not contain open/close")
    if q.errors:
        return q
    gaps = df.index.to_series().diff().dt.total_seconds().div(60)
    m = df.index.hour * 60 + df.index.minute
    # The 17:00 to 18:00 ET break and weekends are expected. Anything else is a hole.
    hole = (gaps > minutes) & ~((m == 18 * 60) & (gaps >= 60))
    if n := int(hole.sum()):
        q.warnings.append(f"{n} gaps inside trading hours, largest {gaps[hole].max():.0f} min")
    if n := int((df.volume <= 0).sum()):
        q.warnings.append(f"{n} bars without volume")
    # A quarterly roll in unadjusted data shows up as a jump at the 18:00 reopen.
    jump = (df.open - df.close.shift()).abs()
    typical = (df.high - df.low).rolling(100, min_periods=20).median()
    if n := int(((jump > 12 * typical) & (gaps > minutes)).sum()):
        q.warnings.append(f"{n} large reopen jumps: check contract rolls and back-adjustment")
    return q


def synthetic(days: int = 40, seed: int = 7, start: str = "2026-10-05", price: float = 25000.0, tick: float = 0.25,
              daily_vol: float = 0.012, trend: float = 0.0, shared: np.ndarray | None = None, rho: float = 0.0) -> pd.DataFrame:
    """SYNTHETIC random-walk bars for testing the software. They contain no market edge and
    results on them say nothing about any strategy. `shared` + `rho` create correlated instruments."""
    rng = np.random.default_rng(seed)
    dates = pd.bdate_range(start, periods=days)
    idx = pd.DatetimeIndex(np.concatenate([
        pd.date_range((d - pd.Timedelta(days=1)).replace(hour=18), periods=276, freq="5min").values for d in dates
    ])).tz_localize(NY, nonexistent="shift_forward", ambiguous=False)
    n = len(idx)
    m = np.asarray((idx.hour * 60 + idx.minute - 1080) % 1440, float)
    # Activity profile: quiet overnight, busy at the Tokyo, London and New York opens.
    act = 0.45 + 0.35 * np.exp(-((m - 120) / 60) ** 2) + 0.5 * np.exp(-((m - 560) / 80) ** 2) + 1.9 * np.exp(-((m - 945) / 60) ** 2) + 0.7 * np.exp(-((m - 1290) / 60) ** 2)
    sig = daily_vol * act / np.sqrt((act[:276] ** 2).sum())
    z = rng.standard_normal((n, 12))
    if shared is not None:
        z = rho * shared[:n] + np.sqrt(1 - rho**2) * z
    steps = np.cumsum(z.reshape(-1) * np.repeat(sig / np.sqrt(12), 12) + trend * daily_vol / (276 * 12))
    p = price * np.exp(steps).reshape(n, 12)
    o = np.r_[price, p[:-1, -1]]
    r = lambda x: np.round(x / tick) * tick
    vol = np.maximum(1, rng.gamma(4, act * 700))
    return pd.DataFrame({"open": r(o), "high": r(np.maximum(p.max(1), o)), "low": r(np.minimum(p.min(1), o)),
                         "close": r(p[:, -1]), "volume": np.round(vol)}, index=pd.DatetimeIndex(idx, name="time"))
