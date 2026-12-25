from datetime import date, datetime

import pytest

from blackline.clock import NY
from blackline.config import founder
from blackline.events import classify
from blackline.risk import Account, Proposal

NOW = datetime(2027, 1, 12, 10, 20, tzinfo=NY)  # Tuesday, inside the New York entry window


@pytest.fixture
def cfg():
    c = founder().model_copy(deep=True)
    c.costs.commission_per_side.update(MNQ=0.62, MES=0.62, MYM=0.62, MGC=0.82, NQ=2.25)
    return c


@pytest.fixture
def acct():
    return Account(30_000)          # 0.5%, 1.5% and two days: $150 a trade, $450 a day, $900 a week


@pytest.fixture
def green(cfg):
    return classify(NOW, cfg, calendar_confirmed={date(2027, 1, 12)})


@pytest.fixture
def plan():
    return Proposal("MNQ", 1, 25000.0, 24980.0, 25040.0, 2, "th1", NOW, "MNQH2027")
