from datetime import date, datetime

import pytest

from blackline.clock import NY
from blackline.config import AccountRules, founder
from blackline.events import classify
from blackline.risk import AccountState, Proposal

NOW = datetime(2027, 1, 12, 10, 20, tzinfo=NY)  # Tuesday, inside the New York entry window


@pytest.fixture
def cfg():
    return founder().model_copy(deep=True)


@pytest.fixture
def rules():
    return AccountRules.model_validate({
        "id": "t1", "firm": "Test", "verified_on": date(2027, 1, 5), "starting_balance": 50000,
        "drawdown": {"type": "trailing_intraday", "amount": 2000, "locks_at": 50000}, "max_minis": 5,
        "allowed_products": ["MNQ", "MES", "MYM", "MGC", "NQ", "ES", "YM", "GC"], "flat_by": "16:10",
        "commission_per_side": {"MNQ": 0.62, "MES": 0.62, "MYM": 0.62, "MGC": 0.82, "NQ": 2.25, "ES": 2.25, "YM": 2.25, "GC": 2.35}})


@pytest.fixture
def state():
    return AccountState("t1", NOW, 50000, 50000, 50000, 0.0)


@pytest.fixture
def green(cfg):
    return classify(NOW, cfg, calendar_confirmed={date(2027, 1, 12)})


@pytest.fixture
def plan():
    return Proposal("MNQ", 1, 25000.0, 24980.0, 25040.0, 2, "th1", NOW, "MNQH2027")
