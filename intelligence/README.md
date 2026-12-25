# BLACKLINE Intelligence

A private research, risk and review desk for one discretionary futures trader. Thirteen agents and a rules engine look for setups in NQ, ES, YM and GC, argue against them, size them, and grade the process afterwards. An operating system wakes each agent, passes its reports on and restarts what fails. You make every decision and place every order.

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
3. `blackline serve`, then open http://127.0.0.1:8787. This also starts the agents. Leave it running.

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

## The agents work by themselves

While `blackline serve` runs, each agent wakes on its own clock, on new bars and on what you log. The Agents page shows what every one of them did, what comes next, and a short list of what needs **you**. From a terminal:

```bash
blackline os                          # is everything working, and what needs me?
blackline os reports                  # the newest reports
blackline os run fortress.limits      # one job, now
blackline os pause --why "holiday"    # stop them all. Resume with: blackline os resume
blackline os restart TITAN            # put a parked agent back to work
```

- **Permissions.** Each agent reaches only what `config/os.yaml` grants. No permission exists for placing orders or changing limits.
- **Errors.** A failed job is tried three times. After three failures in a row it is parked and you are told, and the other agents carry on.
- **Sleep.** When your computer sleeps, the agents sleep. When it wakes they run what is still useful and list what they missed.
- **Cost.** Every report is written by code, so running them costs nothing. Comments by Claude on three jobs (SPECTRE's levels, the briefing and the session close) are optional and off, with a daily cap in dollars.

[docs/SCHEDULE.md](docs/SCHEDULE.md) lists every job and permission. **Without a licensed bar source, the agents that read the market have nothing to read** and say so. The calendar, readiness, limits, journal and review jobs work today.

## Talk to the bots

The **Workspace** page gives each of the thirteen its own desk. Tap a question, or write one. In the room called Everyone, start with a name ("GHOST, how is volume?") or ask everybody to check in.

- **Before a trade,** FORTRESS's desk has a form: market, side, entry, stop, target. It says whether the trade is inside your limits and how many contracts. "I took this trade" marks it, and you log the result on the Floor.
- **Questions about the desk's own data** are answered at once by code, for free.
- **Harder work** waits on that bot's desk, for example "compare a stop of 0.40 and 0.75 ATR". Open Claude Code in this folder and type `/blackline-work`. It answers each request with that bot's subagent and files the answer in the workspace.
- **Notes for every bot** hold your standing wishes, such as "only MNQ this week". Only answers by Claude use them. FORTRESS does not enforce them.

Every answer says whether code or Claude wrote it, and marks numbers that are not in the desk's own data. The same from a terminal: `blackline bots`, `blackline bots ask GHOST "how is volume?"`.

To have Claude answer inside the page without Claude Code, set `enabled: true` in `config/agents.yaml` and under `chat` in `config/os.yaml`. That costs money, with a daily cap of 20 answers or about $1.

## A trading day

| When (ET) | Do | Command |
|---|---|---|
| 19:30 and 09:20 | See what ATLAS says needs you | the Agents page, or `blackline os` |
| Before the session | Review the day's events at the official sources | the button on the Floor page, or `blackline calendar confirm` |
| Before the session | Check yourself | the form on the Agents page, or `blackline readiness ...` |
| 19:50 and 09:50 | Read the briefing, with a line from every agent | the Agents page, or ask Claude Code for the BLACKLINE brief |
| Before any entry | Ask FORTRESS | its desk on the Workspace page, or `blackline check ...` |
| At a decision | Record it, taken or not | `blackline decide PLAN taken --why "..."` |
| When a trade closes | Log it. No other trade is approved until you do | `blackline trade ...`, or the form on the Floor page |
| 12:20 and 23:15 | Read the session close: setups, trades, process score | the Agents page, or `blackline os reports` |

## Work with the agents

Start Claude Code **from this folder**, so it finds the thirteen agents in `.claude/agents/`. Ask for "the BLACKLINE brief", or name an agent: "ask REAPER to attack a long in MNQ at 25,000". This needs no API key.

The desk can also call the council itself through the Claude API. That is off by default. To turn it on, sign in, then set `enabled: true` in `config/agents.yaml`. For comments on the agents' reports, also set it under `write_ups` in `config/os.yaml`. Both cost money, and the reports sent for comment can contain your trades and limits.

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
| [docs/SCHEDULE.md](docs/SCHEDULE.md) | Every agent's jobs, times and permissions |
| [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md) | What to connect, what it costs, and the limits |
| [docs/SETUPS.md](docs/SETUPS.md) | The eight entry models as exact rules |
| [agents/](agents/) | Full specification of each agent. Copy-ready prompts are in [agents/prompts/](agents/prompts/) |

## Safety

- There is no code that can place, change or close an order.
- Secrets live in environment variables. `.env` and `var/`, which holds your account size and trades, are ignored by git.
- **This repository is public.** Make it private, or move this folder to a private one, before you add anything of your own.
- Futures trading can lose more than you put in. This is decision support, not financial advice, and it promises no result.
