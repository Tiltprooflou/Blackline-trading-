from datetime import date, datetime, timedelta

import pytest

from blackline import clock, contracts, events
from blackline.clock import NY
from blackline.ledger import Ledger

from conftest import NOW


def at(s):
    return datetime.fromisoformat(s).replace(tzinfo=NY)


def test_asia_and_next_new_york_share_one_trade_date():
    assert clock.trade_date(at("2027-01-11 20:30")) == clock.trade_date(at("2027-01-12 10:30")) == date(2027, 1, 12)
    assert clock.trade_date(at("2027-01-10 18:30")) == date(2027, 1, 11)  # Sunday evening
    with pytest.raises(ValueError):
        clock.ny(datetime(2027, 1, 12, 10))


def test_sessions_and_market_hours(cfg):
    assert clock.session_at(at("2027-01-12 09:55"), cfg) == ("new_york", False)  # monitor only
    assert clock.session_at(at("2027-01-12 10:00"), cfg) == ("new_york", True)
    assert clock.session_at(at("2027-01-12 03:30"), cfg) == ("london", False)    # research by default
    assert clock.session_at(at("2027-01-12 13:00"), cfg) == (None, False)
    assert clock.market_status(at("2027-01-12 17:30"))[0] == "closed"
    assert clock.market_status(at("2027-01-16 12:00"))[0] == "closed"
    assert clock.market_status(at("2027-01-18 10:00"))[0] == "restricted"
    assert clock.market_status(NOW)[0] == "open"


def test_tokyo_open_moves_with_us_daylight_saving():
    assert clock.cash_opens(date(2027, 1, 12))["tokyo"] == "19:00"
    assert clock.cash_opens(date(2027, 7, 13))["tokyo"] == "20:00"


@pytest.mark.parametrize("raw,root", [("CME_MINI:MNQ1!", "MNQ"), ("MNQH7", "MNQ"), ("NQH2027", "NQ"), ("MGCG27", "MGC"), ("ES", "ES"), ("MES", "MES")])
def test_symbol_roots(raw, root):
    assert contracts.root(raw) == root


def test_front_month_and_roll():
    assert contracts.front_month("NQ", date(2026, 12, 25)) == "NQH2027"
    assert contracts.front_month("NQ", date(2027, 3, 10)) == "NQH2027"
    assert contracts.front_month("NQ", date(2027, 3, 11)) == "NQM2027"   # 8 days before 19 March
    assert contracts.front_month("GC", date(2026, 12, 25)) == "GCG2027"
    assert contracts.front_month("GC", date(2027, 1, 26)) == "GCJ2027"   # 3 business days before first notice, 29 Jan
    assert contracts.check_contract("MNQZ6", date(2027, 1, 12))[0] is False
    assert contracts.check_contract("MNQH7", date(2027, 1, 12))[0] is True


def test_tick_values_agree_with_point_values():
    pts = {"NQ": 20, "MNQ": 2, "ES": 50, "MES": 5, "YM": 5, "MYM": 0.5, "GC": 100, "MGC": 10}
    assert {k: s.point_value for k, s in contracts.specs().items()} == pytest.approx(pts)
    assert contracts.spec("MNQ").ticks(20.1) == 81  # partial ticks round up


def test_event_levels(cfg):
    d = {date(2027, 1, 12), date(2027, 1, 27), date(2027, 2, 5)}
    lv = lambda t, **k: events.classify(at(t), cfg, calendar_confirmed=d, **k).level
    assert lv("2027-01-12 10:20") == "GREEN"
    assert lv("2027-01-13 10:20") == "UNKNOWN"            # calendar not reviewed for that day
    assert lv("2027-01-27 13:50") == "ORANGE"
    assert lv("2027-01-27 12:30") == "YELLOW"
    assert lv("2027-01-27 14:09") == "ORANGE"
    assert lv("2027-01-12 10:20", disruption="exchange halt") == "RED"
    ism = [{"name": "ISM", "at": "2027-01-12 10:00", "impact": "medium", "source": "founder"}]
    assert lv("2027-01-12 10:00", extra=ism) == "ORANGE"  # the preferred entry time is also a release time
    assert lv("2027-01-12 10:06", extra=ism) == "GREEN"


def test_ledger_detects_tampering(tmp_path):
    led = Ledger(tmp_path / "a.db")
    for i in range(3):
        led.append("note", {"i": i}, "test")
    assert led.verify() == (True, "3 records verified")
    with pytest.raises(Exception, match="append-only"):
        led.db.execute("UPDATE records SET payload='{}' WHERE seq=2")
    with pytest.raises(Exception, match="append-only"):
        led.db.execute("DELETE FROM records WHERE seq=2")
    led.db.execute("DROP TRIGGER no_update")
    led.db.execute("UPDATE records SET payload='{\"i\":9}' WHERE seq=2")
    assert led.verify() == (False, "chain broken at record 2")


def test_live_and_shadow_books_cannot_be_swapped(tmp_path):
    Ledger(tmp_path / "s.db", "shadow")
    with pytest.raises(ValueError, match="shadow book"):
        Ledger(tmp_path / "s.db", "live")
