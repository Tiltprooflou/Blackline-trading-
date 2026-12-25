"""SENTINEL's event clock. GREEN is only possible after the founder has confirmed the day's calendar."""
from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import date, datetime, timedelta

from .clock import NY, market_status, ny, trade_date
from .config import Founder, raw

ORDER = ["GREEN", "YELLOW", "ORANGE", "UNKNOWN", "RED"]
BLOCKING = {"ORANGE", "UNKNOWN", "RED"}


@dataclass(frozen=True)
class EventStatus:
    level: str
    reasons: list[str]
    next_event: dict | None = None

    @property
    def blocks_entries(self) -> bool:
        return self.level in BLOCKING

    def as_dict(self) -> dict:
        return asdict(self) | {"blocks_entries": self.blocks_entries}


def scheduled(extra: list[dict] | None = None) -> list[dict]:
    out = []
    for e in raw("events.yaml")["events"] + list(extra or []):
        at = e["at"] if isinstance(e["at"], datetime) else datetime.fromisoformat(str(e["at"]))
        out.append({**e, "at": at if at.tzinfo else at.replace(tzinfo=NY)})
    return sorted(out, key=lambda e: e["at"])


def classify(now: datetime, cfg: Founder, *, calendar_confirmed: set[date], extra: list[dict] | None = None,
             disruption: str | None = None) -> EventStatus:
    """`calendar_confirmed` holds trade dates the founder reviewed. `extra` holds events they added.
    `disruption` is a human or feed-reported severe event."""
    now = ny(now)
    level, reasons = "GREEN", []

    def raise_to(lv: str, why: str):
        nonlocal level
        reasons.append(f"{lv}: {why}")
        if ORDER.index(lv) > ORDER.index(level):
            level = lv

    status, why = market_status(now)
    if status == "closed":
        raise_to("RED", f"market closed, {why}")
    elif status == "restricted":
        raise_to("ORANGE", f"special hours, {why}")
    if disruption:
        raise_to("RED", disruption)
    if trade_date(now) not in calendar_confirmed:
        raise_to("UNKNOWN", f"calendar for {trade_date(now)} not reviewed: run `blackline calendar confirm`")

    upcoming = None
    for e in scheduled(extra):
        mins = (e["at"] - now).total_seconds() / 60
        if upcoming is None and mins >= 0:
            upcoming = {"name": e["name"], "at": e["at"].isoformat(), "impact": e["impact"], "minutes": round(mins, 1)}
        w = getattr(cfg.events, e["impact"], None)
        if w is None:
            continue
        if -w.after_min <= mins <= w.before_min:
            raise_to("ORANGE", f"{e['name']} at {e['at']:%H:%M} ET ({mins:+.0f} min)")
        elif e["impact"] == "high" and 0 < mins <= cfg.events.same_day_yellow_min:
            raise_to("YELLOW", f"{e['name']} in {mins:.0f} min")
    return EventStatus(level, reasons or ["no scheduled event nearby"], upcoming)


def next_clear(now: datetime, cfg: Founder, extra: list[dict] | None = None) -> datetime | None:
    """Earliest time after the current blackout. Resumption still needs conditions to be checked."""
    end = None
    for e in scheduled(extra):
        w = getattr(cfg.events, e["impact"], None)
        if w and e["at"] - timedelta(minutes=w.before_min) <= ny(now) <= e["at"] + timedelta(minutes=w.after_min):
            c = e["at"] + timedelta(minutes=w.after_min)
            end = c if end is None or c > end else end
    return end
