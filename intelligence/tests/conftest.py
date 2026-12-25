import shlex
from datetime import date, datetime

import pytest
import yaml

from blackline import ROOT, cli, config, demo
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


@pytest.fixture(scope="module")
def nq():
    return demo.bars()["NQ"]


@pytest.fixture
def home(tmp_path, monkeypatch):
    """A private copy of the configuration with one licensed source."""
    c = tmp_path / "config"
    c.mkdir()
    for f in ("founder", "scoring", "contracts", "events", "agents", "os"):
        (c / f"{f}.yaml").write_text((ROOT / f"config/{f}.yaml").read_text())
    f = yaml.safe_load((c / "founder.yaml").read_text())
    f["data"]["licensed_sources"] = ["test-feed"]
    (c / "founder.yaml").write_text(yaml.safe_dump(f))
    monkeypatch.setenv("BLACKLINE_CONFIG", str(c))
    monkeypatch.setenv("BLACKLINE_VAR", str(tmp_path / "var"))
    for k in ("BLACKLINE_TOKEN", "BLACKLINE_RELAY_TOKEN", "BLACKLINE_DISCORD_WEBHOOK"):
        monkeypatch.delenv(k, raising=False)
    clear = lambda: [x.cache_clear() for x in (config.founder, config.scoring, config.raw)]
    clear()
    yield tmp_path
    clear()


@pytest.fixture
def run(home, capsys):
    """The command line in that private folder: returns (exit code, what it printed)."""
    return lambda s: (cli.main(shlex.split(s)), capsys.readouterr().out)
