"""Time. Everything is decided in America/New_York and keyed to the CME trade date."""
from __future__ import annotations

from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from .config import Founder, raw

NY = ZoneInfo("America/New_York")
TOKYO = ZoneInfo("Asia/Tokyo")
LONDON = ZoneInfo("Europe/London")


def hm(s: str) -> time:
    h, m = s.split(":")
    return time(int(h), int(m))


def ny(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        raise ValueError("naive datetime: every timestamp must carry a time zone")
    return dt.astimezone(NY)


def recent(s: str, before: datetime) -> datetime:
    """A New York time the founder typed: "10:05" is the last 10:05 up to `before`; a full date and time is used as given."""
    try:
        t = time.fromisoformat(s.zfill(5))
    except ValueError:
        t = datetime.fromisoformat(s)
        return t.replace(tzinfo=NY) if t.tzinfo is None else ny(t)
    out = datetime.combine(ny(before).date(), t, NY)
    if out > before:
        out = datetime.combine(ny(before).date() - timedelta(days=1), t, NY)
        if before - out > timedelta(hours=20):      # far more likely a slip than a trade from yesterday
            raise ValueError(f"{s} is later than {ny(before):%H:%M}. For an older trade, type the full date and time")
    return out


def trade_date(dt: datetime) -> date:
    """CME trade date: the day rolls at 18:00 ET, so Sunday to Thursday evenings belong to the
    next day. The Asia session and the following New York session share one daily loss limit."""
    t = ny(dt)
    d = t.date() + timedelta(days=1) if t.hour >= 18 else t.date()
    while d.weekday() >= 5:
        d += timedelta(days=1)
    return d


def holiday(d: date) -> dict | None:
    return next((h for h in raw("events.yaml")["holidays"] if str(h["date"]) == d.isoformat()), None)


def market_status(dt: datetime) -> tuple[str, str]:
    """('open' | 'closed' | 'restricted', reason) for CME index and metals futures."""
    t = ny(dt)
    wd, tm = t.weekday(), t.time()
    if wd == 5 or (wd == 4 and tm >= time(17)) or (wd == 6 and tm < time(18)):
        return "closed", "weekend"
    if time(17) <= tm < time(18):
        return "closed", "daily maintenance break 17:00 to 18:00 ET"
    if h := holiday(trade_date(dt)):
        note = "" if h["confirmed"] else " (secondary source: confirm hours at cmegroup.com)"
        return ("closed" if h["kind"] == "closed" else "restricted"), h["name"] + note
    return "open", "regular hours"


def session_at(dt: datetime, cfg: Founder) -> tuple[str | None, bool]:
    """(session name, entries allowed now). Research sessions never allow entries."""
    tm = ny(dt).time()
    for name, s in cfg.sessions.items():
        start, end = hm(s.monitor[0]), hm(s.monitor[1])
        if s.mode != "off" and start <= tm < end:
            return name, s.mode == "trade" and tm >= hm(s.entry_from)
    return None, False


def cash_opens(d: date) -> dict[str, str]:
    """Overseas cash opens in New York time. Japan has no daylight saving, so Tokyo's 09:00 open
    is 20:00 ET in summer and 19:00 ET in winter: a fixed 20:00 ET plan is an hour late in winter."""
    eve = d - timedelta(days=1)
    tk = datetime.combine(d, time(9), TOKYO).astimezone(NY)
    ld = datetime.combine(d, time(8), LONDON).astimezone(NY)
    assert tk.date() == eve
    return {"tokyo": tk.strftime("%H:%M"), "london": ld.strftime("%H:%M")}
