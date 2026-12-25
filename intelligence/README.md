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

1. `blackline account 25000`, with your own size. It prints your limits. The size stays on your computer.
2. Read `config/founder.yaml`. Lines marked PROPOSED are mine, not yours, so decide on each one. Replace the assumed commissions with the ones on your statement.
3. `blackline serve`, then open http://127.0.0.1:8787.

## Your risk rules

Nothing here is connected to a broker or a prop firm. FORTRESS knows the account size you typed and the trades you logged.

| Rule | Set to | On $10,000 | On $25,000 | On $50,000 |
|---|---|---|---|---|
| Most you can lose on a trade | 0.5% | $50 | $125 | $250 |
| Stop for the day | 1.5% | $150 | $375 | $750 |
| Stop for the week | two daily limits | $300 | $750 | $1,500 |

Four rules block a trade whatever the size: three trades a session, five minutes off after a loss, done for the day after an A+ winner, and no bigger size after a loss.

You can use this with no data feed:

```bash
blackline check MNQ long 25000 24980 25040                          # may I, and how many?
blackline trade MNQ long 25000 25040 --stop 24980 --opened 10:05    # log it when it closes
blackline status                                                    # what is left today and this week
```

The Floor page has the same form. A trade you do not log cannot be counted, so the limits are only as good as your log. Fix a slip with `--fix ID`, or take a trade out with `blackline undo ID --why "..."`.

## A trading day

| When (ET) | Do | Command |
|---|---|---|
| Before the session | Review the day's events at the official sources | `blackline calendar show`, then `blackline calendar confirm` |
| Before the session | Check yourself | `blackline readiness --sleep 7 --stress 2 --plan-written --calendar-reviewed` |
| 19:50 and 09:50 | Get the brief | `blackline brief`, or ask Claude Code for the BLACKLINE brief |
| Before any entry | Ask FORTRESS | `blackline check ...` |
| At a decision | Record it, taken or not | `blackline decide PLAN taken --why "..."` |
| When a trade closes | Log it. No other trade is approved until you do | `blackline trade ...`, or the form on the Floor page |
| After the last trade | Read your process score | `blackline journal --day today` |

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
- Secrets live in environment variables. `.env` and `var/`, which holds your account size and trades, are ignored by git.
- **This repository is public.** Make it private, or move this folder to a private one, before you add anything of your own.
- Futures trading can lose more than you put in. This is decision support, not financial advice, and it promises no result.
