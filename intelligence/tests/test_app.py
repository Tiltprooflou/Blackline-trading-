"""Command line, server and alerts, on synthetic bars in a temporary folder."""
import json
import shlex
from datetime import datetime, timedelta

import pytest
import yaml
from fastapi.testclient import TestClient

from blackline import ROOT, agents, cli, config, demo, notify, server, state
from blackline.clock import NY
from blackline.ledger import Ledger

H = {"X-Blackline": "1"}


@pytest.fixture(scope="module")
def nq():
    return demo.bars()["NQ"]


@pytest.fixture
def home(tmp_path, monkeypatch):
    """A private copy of the configuration with one licensed source."""
    c = tmp_path / "config"
    c.mkdir()
    for f in ("founder", "scoring", "contracts", "events", "agents"):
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


def payload(df, source="test-feed"):
    return {"source": source, "markets": {"NQ": [{"time": t.isoformat(), **{k: float(v) for k, v in r.items()}} for t, r in df.iterrows()]}}


def app(at):
    return TestClient(server.create(clock=lambda: at))


def test_every_command_named_in_the_documents_exists():
    known = set(cli.parser()._subparsers._group_actions[0].choices)
    import re
    texts = [p.read_text() for g in ("agents/*.md", "docs/*.md", "*.md", ".claude/skills/*/SKILL.md", "blackline/*.py", "config/*.yaml") for p in ROOT.glob(g)]
    used = {m for t in texts for m in re.findall(r"`blackline ([a-z]+)", t)}
    assert used and used <= known, used - known


def test_cli_day(home, nq, capsys):
    run = lambda s: (cli.main(shlex.split(s)), capsys.readouterr().out)
    f = home / "nq.csv"
    nq.rename_axis("time").to_csv(f)
    assert run(f"bars NQ {f} --source test-feed")[0] == 0
    code, out = run('brief --at "2027-02-02 10:25"')
    assert code == 0 and "REPLAY" in out and "NQ: 30402.25" in out
    assert run("log --kind decision")[1] == ""                       # a replay leaves no live record
    assert '"price": 30402.25' in run('packet NQ --at "2027-02-02 10:25"')[1]
    assert "NO ACCOUNT SIZE" in run("status")[1] and "FAILED  account size" in run("check MNQ long 25000 24980 25040")[1]
    code, out = run("account 25000")
    assert code == 0 and "$125.00" in out and "$375.00" in out and "$750.00" in out
    code, out = run("check MNQ long 25000 24980 25040 --qty 2")
    assert "No order was placed" in out and "FAILED  account size" not in out
    asked = out.split("id ")[1].split()[0]
    assert "Log the result" in run(f"decide {asked} taken --why 'practice'")[1] and asked in run("status")[1]
    assert run('disruption "Exchange halt"')[0] == 0 and "RED" in run("status")[1]
    assert run("disruption --clear")[0] == 0
    assert "NOT READY" in run("readiness --sleep 7 --stress 2")[1]
    at = (datetime.now(NY) - timedelta(minutes=3)).strftime("%Y-%m-%d %H:%M")
    code, out = run(f'trade mnq long 25000 25040 --stop 24980 --opened "{at}"')
    assert code == 0 and "+77.50 USD after costs, +1.94R" in out and f"for {asked}" in out and "log the result of" not in out
    tid = out.split("Logged ")[1].split(":")[0]
    assert "-42.50 USD" in run(f'trade MNQ long 25000 24980 --stop 24980 --opened "{at}" --fix {tid}')[1]
    assert json.loads(run("journal")[1])["net_usd"] == -42.5 and json.loads(run("journal --confirmed")[1])["excluded_unverified"] == 1
    assert "no longer counts" in run(f"undo {tid} --why 'practice entry'")[1] and json.loads(run("journal")[1])["trades"] == 0
    assert run(f'backtest NQ {f} --source SYNTHETIC --commission 0.62 --holdout-from 2027-01-25 --models M7')[0] == 0
    assert run(f'backtest NQ {f} --source SYNTHETIC --commission 0.62 --holdout-from 2027-01-25 --models M7 --open-holdout --hypothesis "random data shows no edge after costs"')[0] == 0
    assert cli.main(shlex.split(f'backtest NQ {f} --source SYNTHETIC --commission 0.62 --holdout-from 2027-01-25 --models M7 --open-holdout --hypothesis "random data shows no edge after costs"')) == 1
    assert "already used" in capsys.readouterr().err
    assert run("verify")[0] == 0


def test_two_sources_are_never_mixed(home, nq):
    led = Ledger()
    state.store_bars(led, "NQ", nq.iloc[:300], "one")
    with pytest.raises(ValueError, match="must not be mixed"):
        state.store_bars(led, "NQ", nq.iloc[300:400], "two")
    state.store_bars(led, "NQ", nq.iloc[290:400], "one")
    assert state.stored_feeds(led, until=nq.index[-1])["NQ"].ctx.n == 400


def test_server_ingests_judges_and_reports(home, nq):
    at = (nq.index[-1] + timedelta(minutes=5, seconds=3)).to_pydatetime()
    c = app(at)
    assert c.post("/ingest/bars", json=payload(nq.iloc[-600:]), headers=H).status_code == 200
    s = c.get("/api/state").json()
    assert s["markets"]["NQ"]["health"]["ok"] and s["mode"] == "LIVE" and s["system"]["ledger_ok"]
    assert "NO FEED" not in s["briefing"]
    late = app(at + timedelta(minutes=30)).get("/api/state").json()
    assert not late["markets"]["NQ"]["health"]["ok"]


def test_server_refuses_what_it_should(home, nq):
    at = (nq.index[-1] + timedelta(minutes=5, seconds=3)).to_pydatetime()
    c = app(at)
    assert c.post("/ingest/bars", json=payload(nq.iloc[-5:], "tradingview"), headers=H).status_code == 403
    assert c.post("/ingest/bars", json=payload(nq.iloc[-5:])).status_code == 403                       # another site cannot set the header
    assert app(at - timedelta(minutes=2)).post("/ingest/bars", json=payload(nq.iloc[-5:]), headers=H).status_code == 422   # open bar
    bad = payload(nq.iloc[-5:])
    bad["markets"]["NQ"][0]["high"] = 1
    assert c.post("/ingest/bars", json=bad, headers=H).status_code == 422
    assert c.get("/api/state", headers={"host": "evil.example"}).status_code == 403
    assert c.post("/api/decide", json={"plan": "x", "action": "TAKEN", "why": "test"}, headers=H).status_code == 404
    assert c.get("/openapi.json").status_code == 404


def test_token_is_required_when_set(home, monkeypatch):
    monkeypatch.setenv("BLACKLINE_TOKEN", "secret-token")
    c = app(datetime(2027, 1, 12, 10, 20, tzinfo=NY))
    assert c.get("/api/state").status_code == 401
    assert c.get("/api/state", headers={"Authorization": "Bearer secret-token", "host": "desk.example"}).status_code == 200


def test_server_will_not_listen_publicly_without_a_token(home):
    with pytest.raises(SystemExit, match="Refusing"):
        cli.main(["serve", "--host", "0.0.0.0"])


def test_relay_shows_text_and_never_touches_the_desk(home, monkeypatch):
    at = datetime(2027, 1, 12, 10, 20, tzinfo=NY)
    assert app(at).post("/relay/tradingview/", content="x").status_code in (404, 405)
    assert app(at).post("/relay/tradingview/guess", content="x").status_code == 404      # off until a token is set
    monkeypatch.setenv("BLACKLINE_RELAY_TOKEN", "relay")
    c = app(at)
    for _ in range(2):
        assert c.post("/relay/tradingview/relay", content='{"market":"NQ","price":1}').status_code == 200
    s = c.get("/api/state").json()
    assert len(s["tradingview"]) == 1 and s["markets"] == {} and s["plans"] == []
    assert list(c.app.state.live.records()) == []


def test_alerts_go_out_once_and_failures_retry():
    desk, _, r = demo.replay(last_days=1)
    now, sent = datetime.fromisoformat(r["now"]), []
    assert notify.alert(r, desk.led, now) == []                                          # no address, nothing sent
    first = notify.alert(r, desk.led, now, send=lambda t: "failed: status 500")
    again = notify.alert(r, desk.led, now, send=lambda t: sent.append(t) or "sent")
    assert first and len(again) == len(first) and notify.alert(r, desk.led, now, send=lambda t: "sent") == []
    assert "SYNTHETIC REPLAY" in sent[0] and "No order has been placed" in sent[0]


def test_generated_documents_are_in_sync():
    stale = [str(p) for p, t in cli.generated().items() if not p.exists() or p.read_text() != t]
    assert not stale, "run `blackline docs`"


def test_page_and_font_are_served_with_a_strict_policy(tmp_path, monkeypatch):
    monkeypatch.setenv("BLACKLINE_VAR", str(tmp_path))
    c = TestClient(server.create(), base_url="http://127.0.0.1")
    r = c.get("/")
    assert r.status_code == 200 and "BLACKLINE" in r.text and "default-src 'none'" in r.headers["content-security-policy"]
    assert c.get("/font.woff2").headers["content-type"] == "font/woff2"


def test_demo_page_is_one_labelled_file():
    import json, re
    from blackline import demo
    page = demo.dashboard()
    assert "/font.woff2" not in page and "/*SNAPSHOT*/" not in page
    assert not re.search(r'(src|href)="https?://', page), "the page must not load anything from elsewhere"
    snap = json.loads(re.search(r"window.__SNAPSHOT__=(.*?);</script>", page, re.S).group(1).replace("<\\/", "</"))
    assert snap["mode"].startswith("SYNTHETIC")
    assert any(p["state"] == "QUALIFIED" for p in snap["plans"]) and any(p["state"] == "REJECTED" for p in snap["plans"])


def test_dashboard_never_inserts_markup():
    from blackline import ROOT
    page = (ROOT / "dashboard/index.html").read_text()
    for bad in ("innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval("):
        assert bad not in page


def test_the_page_can_set_a_size_and_log_a_trade(home):
    at = datetime(2027, 1, 12, 10, 20, tzinfo=NY)
    c = app(at)
    post = lambda url, body, code=200: (r := c.post(url, json=body, headers=H)).status_code == code and r.json()
    s = c.get("/api/state").json()
    assert s["risk"]["now"] is None and not s["entries_allowed"] and s["milestone"]["r_needed_per_month"] is None
    assert post("/api/account", {"size": 25000}) == {"from": "2027-01-12"}
    t = dict(symbol="MNQ", side="long", qty=1, entry=25000, stop=24980, exit=24980, opened="10:05", closed="10:18")
    assert post("/api/trade", t)["pnl"] == -42.5
    s = c.get("/api/state").json()
    assert s["risk"]["now"]["day_pnl"] == -42.5 and "Cooldown" in s["risk"]["now"]["stops"][0] and not s["entries_allowed"]
    form = s["journal"][0]["form"]
    assert post("/api/trade", form | {"exit": 25040})["id"] == form["fix"] and c.get("/api/state").json()["risk"]["now"]["day_pnl"] == 77.5
    assert "below the entry" in post("/api/trade", t | {"stop": 25010}, 422)["detail"]
    assert post("/api/trade/remove", {"id": form["fix"], "why": "test entry"}) and c.get("/api/state").json()["journal"] == []
    assert c.post("/api/trade", json=t).status_code == 403 and c.post("/api/account", json={"size": 1e6}).status_code == 403


def test_phone_alerts_name_the_limit_and_never_the_money():
    r = {"new": [], "health": {}, "trade_date": "2027-01-12", "risk": {"stops": ["Daily loss limit: -380.00 today, stop at -375.00", "Trades this session: 3 of 3 used"], "alerts": ["75% of the weekly loss limit is used: -600.00 of -750.00"]}}
    out = notify.messages(r)
    assert [t for _, t in out] == ["RISK: Daily loss limit reached. Open the command center for the figures.", "RISK: 75% of the weekly loss limit is used. Open the command center for the figures."]
