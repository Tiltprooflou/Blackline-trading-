# BLACKLINE Intelligence

A private research, risk and review desk for one discretionary futures trader. Thirteen agents and a rules engine look for setups in NQ, ES, YM and GC, argue against them, size them, and grade the process afterwards. You make every decision and place every order.

**It is not connected to a market or a broker, and nothing here is production-ready.** It runs today on synthetic data and on files you give it. [docs/STATUS.md](docs/STATUS.md) lists what is implemented, tested and connected, part by part. No real-market backtest has been run, so there is no evidence yet that any setup makes money.

## See it in five minutes

You need Python 3.11 or newer.

```bash
cd intelligence
python -m venv .venv && source .venv/bin/activate     # Windows: .venv\Scripts\activate
pip install -e ".[server,agents,dev]"
pytest                                                # every check should pass
blackline demo                                        # prints the path of a page to open in your browser
```

The demo page is the full command center on synthetic data.

## Set it up for yourself

1. `cp config/accounts.example.yaml config/accounts.yaml`, then fill in your firm's rules and your real commissions. Git ignores this file. FORTRESS rejects every trade until `verified_on` holds a recent date.
2. Read `config/founder.yaml`. It holds your limits. Lines marked PROPOSED are mine, not yours, so decide on each one. The main one is the $150 cap per trade.
3. `blackline serve`, then open http://127.0.0.1:8787.

You can already use the risk desk with no data feed:

```bash
blackline account snapshot --balance 50000 --high 50000 --realized 0
blackline check MNQ long 25000 24980 25040
```

It answers with a size or a rejection and the reason for each check. A snapshot is valid for five minutes.

## A trading day

| When (ET) | Do | Command |
|---|---|---|
| Before the session | Review the day's events at the official sources | `blackline calendar show`, then `blackline calendar confirm` |
| Before the session | Check yourself | `blackline readiness --sleep 7 --stress 2 --plan-written --calendar-reviewed` |
| 19:50 and 09:50 | Get the brief | `blackline brief`, or ask Claude Code for the BLACKLINE brief |
| Before any entry | Ask FORTRESS | `blackline check ...` |
| At a decision | Record it, taken or not | `blackline decide PLAN taken --why "..."` |
| After the last trade | Import, then read your process score | `blackline import ...`, `blackline journal --day 2027-02-01` |

## Work with the agents

Start Claude Code **from this folder**, so it finds the thirteen agents in `.claude/agents/`. Ask for "the BLACKLINE brief", or name an agent: "ask REAPER to attack a long in MNQ at 25,000". This needs no API key.

The desk can also call the council itself through the Claude API. That is off by default. To turn it on, sign in, then set `enabled: true` in `config/agents.yaml`.

```bash
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```

## Read next

| Document | What it answers |
|---|---|
| [docs/FINDINGS.md](docs/FINDINGS.md) | What I would challenge in the plan. Read this first. |
| [docs/ROADMAP.md](docs/ROADMAP.md) | The thirteen phases, each with steps, tests and a checklist |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the parts fit and why |
| [docs/PROTOCOLS.md](docs/PROTOCOLS.md) | How agents talk, disagree and escalate, and what happens on each failure |
| [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md) | What to connect, what it costs, and the limits |
| [docs/SETUPS.md](docs/SETUPS.md) | The eight entry models as exact rules |
| [agents/](agents/) | Full specification of each agent. Copy-ready prompts are in [agents/prompts/](agents/prompts/) |

## Safety

- There is no code that can place, change or close an order.
- Secrets live in environment variables. `.env`, `config/accounts.yaml` and `var/` are ignored by git.
- **This repository is public.** Make it private, or move this folder to a private one, before you add anything of your own.
- Futures trading can lose more than you put in. This is decision support, not financial advice, and it promises no result.
