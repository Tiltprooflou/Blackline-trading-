# Architecture

## The one design rule

**Code decides limits. Models argue.** Anything that must be right every time, such as position size, loss limits, sessions, event blackouts, contract months, scores and states, is plain tested code. Language models read evidence, look for contradictions and explain. A model can add caution. It cannot remove any, change a number or approve a trade.

This is why a rejection from FORTRESS is final: it is not an opinion that a persuasive agent could talk around.

```mermaid
flowchart TD
  D[Licensed 5M bars] --> Q{Data checks}
  Q -- fail --> S[Suspend that market and alert]
  Q -- pass --> F[Features: structure, levels, gaps, VWAP, volume]
  F --> R[Regime]
  F --> M[SCOUT: eight entry models]
  M --> P[Plan: entry, stop, target, expiry]
  C[Calendar, holidays, disruptions] --> G
  A[Your account size and logged trades] --> G[FORTRESS]
  P --> G
  P --> K[Setup score]
  F --> B[REAPER first look, before it sees the plan]
  P --> N[Blind council round]
  B --> N
  G --> X[ATLAS: decide by evidence, no vote]
  K --> X
  N --> X
  X --> L[(Hash-chained audit record)]
  X --> U[Founder decides and places the order]
  X -- not traded --> H[(Shadow book)]
  U --> J[Journal, performance, discipline]
  J --> E[EVOLVE: one experiment at a time]
  E --> T[QUANT: backtest, walk-forward, sealed holdout]
```

## The organization

| Layer | Agents | What is code | What a model adds |
|---|---|---|---|
| Command | ATLAS | state machine, briefing | plain-language summary, open questions |
| Intelligence | ORACLE, SENTINEL, COMPASS | event clock, peer correlation, divergence | reading releases and headlines at the source |
| Analysis | SPECTRE, GHOST, SCOUT | structure, levels, flow estimate, setups, score | context, contradictions |
| Control | FORTRESS, TITAN, REAPER | every limit, process score, five fixed objections | the strongest case against |
| Learning | QUANT, ECHO, EVOLVE | simulator, statistics, trial counter | experiment design, interpretation |

FORTRESS has no model in its decision path. Its agent explains decisions that the code has already made.

## The operating system

`kernel.py` runs the agents. `config/os.yaml` says who may do what, who hears from whom, and when each job runs. [SCHEDULE.md](SCHEDULE.md) is generated from it.

```mermaid
flowchart LR
  T[Clock, New York time] --> K
  B[New bars] --> K
  R[What you log] --> K
  K[Kernel: queue, retries, pause] --> J[One job of one agent]
  G[Permissions] --> J
  J --> P[Report] --> M[Mail to named agents]
  M --> A[ATLAS: briefing and close]
  J -. repeated errors .-> X[Parked, you are told]
  P --> U[Agents page]
  A --> U
```

- **Jobs are code.** The same facts give the same report, and it costs nothing. Claude may comment beside a report, never in its place.
- **Permissions are checked when a job runs.** An agent that reaches further is refused and the attempt is recorded. This guards against mistakes. It is not a wall against hostile code on your computer.
- **Mail follows fixed routes.** Nobody can write to REAPER, so it forms its view alone. Only TITAN reads your readiness answers.
- **State is rebuilt from its record.** A crash or restart repeats no finished job and loses no waiting one. A second window shows the agents but cannot run them twice.
- **The limits do not depend on it.** FORTRESS judges every check whether the agents run, are paused or have failed.

## The workspace

`workspace.py` gives each agent a desk for your requests. It keeps them in `os.db` with the reports.

1. A tapped question, or a short message that plainly means one, is answered at once by the same code and permissions as the agent's scheduled jobs.
2. A trade idea goes to FORTRESS's real check. A missing price is asked for, never filled in.
3. Anything else waits, visibly, for Claude Code (`/blackline-work`) or for Claude in the page if you switch that on. The bot is shown only what its permissions allow.

A wrong guess is never hidden: the answer says which question it was read as, and "Not what I asked" hands it on.

## Modules

| File | Job |
|---|---|
| `clock.py`, `contracts.py`, `events.py` | Trade date (18:00 ET), sessions, holidays, front month, event blackouts |
| `data.py` | Load and check bars. Bad files are refused |
| `features.py`, `regime.py`, `setups.py`, `scoring.py` | Market analysis on closed bars only |
| `risk.py` | FORTRESS: 25 checks on a normal plan, limits from the account size, exact dollar risk, the largest allowed size |
| `council.py`, `desk.py` | Blind reports, decision rules, plan life cycle |
| `kernel.py`, `jobs.py` | The operating system, and what each agent does when it wakes |
| `workspace.py` | The desks: requests, answers, notes |
| `agents.py` | Optional Claude calls for the council, comments and requests |
| `backtest.py`, `shadow.py` | Research and hypothetical results |
| `journal.py` | Trades, performance, discipline, milestone |
| `ledger.py` | Append-only records, each carrying the hash of the one before |
| `state.py`, `server.py`, `notify.py`, `cli.py` | Command center, alerts, commands |

## Data and memory

Four SQLite files in `var/`, all append-only and hash-chained. `blackline verify` detects a changed, removed or reordered record. It cannot detect someone replacing the whole file, so keep a backup.

| Book | Holds | Kept apart because |
|---|---|---|
| `live.db` | bars, decisions, reports, objections, your account size, trades, alerts, your notes | this is the audit record |
| `shadow.db` | what untraded setups would have done | hypothetical results must never reach real performance. The code refuses to open one book as the other |
| `research.db` | every variant tried, every holdout opened | the evidence bar rises with each try |
| `os.db` | every job run, report, error and pause, your requests, their answers and your notes | it is about the agents, not about your trading |

Agents have no private memory. What an agent "remembers" is a query on these books, so you can inspect it.

SQLite is enough for one user on one computer. Move to PostgreSQL when a second computer must write, not before.

## How a plan is judged

1. A 5M bar closes. Data checks run first. If they fail, that market is suspended.
2. SCOUT tests eight models. A hit gives exact entry, stop, target and expiry.
3. REAPER records its view of the market before it sees the plan.
4. FORTRESS and the score run. Both are code.
5. Each agent files a report without seeing any other. Reports are hashed, then revealed together.
6. ATLAS applies the rules in [PROTOCOLS.md](PROTOCOLS.md). One critical objection outweighs any amount of agreement.
7. The result is recorded and shown. You decide.

## Security

- The server listens on this computer only. It refuses to listen more widely unless `BLACKLINE_TOKEN` is set.
- The page loads nothing from other sites and inserts data as text, never as markup.
- Text from news, files, notes and alerts is data. The charter tells every agent to ignore instructions inside it, and the limits hold even if one is fooled, because limits are code.
- Claude Code agents get only the tools they need. None can edit files. Those with Bash can still run commands, so keep Claude Code's permission prompts on.

## Choices I made and why

| Question in the brief | Choice | Reason |
|---|---|---|
| Agent framework? | None. A small kernel in Python plus Claude Code agents | Fixed jobs and rounds need no framework, and fewer parts fail |
| Thirteen model calls per setup? | Seven at most, and only for a plan that passed every hard rule | Most setups fail on arithmetic. Paying a model to discuss them adds cost and delay |
| Let agents vote? | No | Agents reading the same bars agree for the same reason. Counting that as thirteen opinions is false confidence |
| TradingView as the data feed? | No, display only | Its data licence. See [INTEGRATIONS.md](INTEGRATIONS.md) |
| Automatic orders? | Not built | Your rule |
