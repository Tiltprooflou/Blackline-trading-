"""Contract specifications, front month and rollover."""
from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date, timedelta

from .clock import holiday
from .config import raw

MONTHS = "FGHJKMNQUVXZ"


@dataclass(frozen=True)
class Spec:
    symbol: str
    name: str
    market: str
    tick: float
    tick_value: float
    mini_equiv: float
    group: str
    months: str
    slippage_ticks: dict
    source: str
    micro: str | None = None

    @property
    def point_value(self) -> float:
        return self.tick_value / self.tick

    def ticks(self, distance: float) -> int:
        """Whole ticks in a price distance, rounded up so risk is never understated."""
        n = abs(distance) / self.tick
        return int(n + 1 - 1e-6) if n % 1 > 1e-6 else round(n)

    def on_tick(self, price: float) -> bool:
        return abs(price / self.tick - round(price / self.tick)) < 1e-6

    def round(self, price: float) -> float:
        return round(round(price / self.tick) * self.tick, 10)


def specs() -> dict[str, Spec]:
    return {k: Spec(symbol=k, **v) for k, v in raw("contracts.yaml")["products"].items()}


def spec(symbol: str) -> Spec | None:
    return specs().get(root(symbol))


def specs_age_days(today: date) -> int:
    return (today - date.fromisoformat(str(raw("contracts.yaml")["checked"]))).days


def root(symbol: str) -> str:
    """'MNQH2027', 'MNQH7', 'CME_MINI:MNQ1!' and 'MNQ' all give 'MNQ'."""
    s = symbol.split(":")[-1].upper()
    s = re.sub(r"\d!$", "", s)
    m = re.fullmatch(rf"([A-Z]{{2,3}}?)([{MONTHS}])(\d{{1,4}})", s)
    return m.group(1) if m and m.group(1) in raw("contracts.yaml")["products"] else s


def _third_friday(y: int, m: int) -> date:
    d = date(y, m, 1)
    return d + timedelta(days=(4 - d.weekday()) % 7 + 14)


def _business_day(d: date) -> bool:
    h = holiday(d)
    return d.weekday() < 5 and not (h and h["kind"] == "closed")


def _roll_date(sp: Spec, y: int, m: int) -> date:
    """First day on which month (y, m) should no longer be traded."""
    cfg = raw("contracts.yaml")["roll"]
    if sp.group == "gold":
        d = date(y, m, 1)
        left = cfg["gold"]["business_days_before_first_notice"] + 1  # +1: first notice is itself a business day
        while left:
            d -= timedelta(days=1)
            left -= _business_day(d)
        return d
    return _third_friday(y, m) - timedelta(days=cfg["us_equity"]["days_before_expiry"])


def front_month(symbol: str, today: date) -> str:
    """The month the calendar rule says to trade, e.g. 'MNQH2027'. Volume can roll earlier or later:
    this is a guard against stale contracts, so confirm against the volume on your platform."""
    sp = spec(symbol)
    if sp is None:
        raise KeyError(symbol)
    y, m = today.year, today.month
    while True:
        code = MONTHS[m - 1]
        if code in sp.months and today < _roll_date(sp, y, m):
            return f"{sp.symbol}{code}{y}"
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)


def check_contract(symbol: str, today: date) -> tuple[bool, str]:
    s = symbol.split(":")[-1].upper()
    want = front_month(symbol, today)
    if s == root(symbol) or s.endswith("!"):
        return True, f"continuous symbol; expected front month {want}"
    m = re.fullmatch(rf"([A-Z]{{2,3}}?)([{MONTHS}])(\d{{1,4}})", s)
    ok = bool(m) and want.endswith(m.group(3)) and want.startswith(m.group(1) + m.group(2))
    return ok, f"{s} vs expected {want}"
