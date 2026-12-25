# Schedule and permissions

Generated from `config/os.yaml` by `blackline docs`. Times are New York time.

## Who does what, and when

| Agent | Job | When | Days | What it does |
|---|---|---|---|---|
| SENTINEL | `sentinel.calendar` | 18:30, 07:30 | market days | Say whether the trade date's calendar is reviewed and what is on it |
| SENTINEL | `sentinel.watch` | every 1 min | market days | Report every change of the event status |
| SENTINEL | `sentinel.release` | 08:25, 09:50 | market days | Name any release due within the hour |
| SENTINEL | `sentinel.week` | 16:00 | Fri | List next week's events |
| ORACLE | `oracle.outlook` | 19:00, 07:45 | market days | List the reviewed outlooks and what is missing |
| ORACLE | `oracle.release` | 08:35, 10:05 | market days | Ask whether a release breaks the outlook |
| SPECTRE | `spectre.roadmap` | 19:30, 09:20, 09:45 | market days | Structure and nearest levels for every market |
| COMPASS | `compass.peers` | 19:45, 09:20 | market days | Strongest and weakest index and changed relationships |
| GHOST | `ghost.volume` | 19:50, 09:45 | market days | Volume against normal and net pressure |
| FORTRESS | `fortress.limits` | 19:30, 09:30 | market days | What is left for the day and the week |
| FORTRESS | `fortress.log` | when you record: trade, trade.removed, founder.decision, account.size | market days | New limits after anything you record |
| FORTRESS | `fortress.month` | 16:40 | last weekday of the month | Recheck account size, commissions and contract specifications |
| TITAN | `titan.readiness` | 19:40, 09:40 | market days | Ask for the readiness check |
| TITAN | `titan.loss` | when you record: trade | market days | Announce the cooldown after a loss |
| ATLAS | `atlas.prep` | 19:30, 09:20 | market days | List what still needs you before entries open |
| ATLAS | `atlas.briefing` | 19:50, 09:50 | market days | The session briefing |
| ATLAS | `atlas.cycle` | on each new bar | market days | Judge every market on each closed bar |
| ATLAS | `atlas.watch` | every 1 min | market days | Notice when bars stop and expire plans whose time has passed |
| ATLAS | `atlas.expire` | 23:00, 12:00 | market days | Expire every open plan at the end of the session |
| SCOUT | `scout.session` | 23:10, 12:15 | market days | List the session's setups and what became of them |
| REAPER | `reaper.review` | 23:10, 12:15 | market days | Compare the objections with the outcomes |
| ECHO | `echo.session` | 23:10, 12:15 | market days | Tally the session's logged trades |
| TITAN | `titan.discipline` | 23:10, 12:15 | market days | Score how well the rules were followed |
| ATLAS | `atlas.close` | 23:15, 12:20 | market days | Close the session and collect every report |
| ECHO | `echo.day` | 16:30 | market days | Tally the trade date |
| ECHO | `echo.week` | 17:30 | Fri | Tally the week |
| ECHO | `echo.month` | 16:45 | last weekday of the month | Tally the month beside the payout goal |
| QUANT | `quant.week` | 17:40 | Fri | Report what untraded setups would have done |
| EVOLVE | `evolve.week` | 17:50 | Fri | Name at most one change worth testing |
| TITAN | `titan.week` | 17:00 | Sun | Review the week's habits |

## Who may do what

An agent that reaches for anything else is refused and the attempt is recorded. No permission exists for placing orders or changing limits.

| Agent | May | Sends its reports to |
|---|---|---|
| ATLAS | read bars, levels and data health; read setups and what became of them; read your limits and open positions; read events, their status and recorded outlooks; run the desk: judge setups, record and expire plans; send you a phone alert | FOUNDER |
| ORACLE | read events, their status and recorded outlooks | ATLAS, FOUNDER |
| SENTINEL | read events, their status and recorded outlooks; send you a phone alert | ATLAS, FOUNDER |
| COMPASS | read bars, levels and data health | ATLAS, SPECTRE |
| SPECTRE | read bars, levels and data health | ATLAS, SCOUT |
| GHOST | read bars, levels and data health | ATLAS |
| SCOUT | read bars, levels and data health; read setups and what became of them; fill in what untraded setups would have done | ATLAS, QUANT |
| FORTRESS | read your limits and open positions | ATLAS, TITAN, FOUNDER |
| TITAN | read the trades you logged; read your readiness answers; send you a phone alert | ATLAS, FORTRESS, FOUNDER |
| REAPER | read bars, levels and data health; read setups and what became of them | ATLAS, QUANT |
| QUANT | read setups and what became of them | ATLAS, EVOLVE |
| ECHO | read the trades you logged | ATLAS, TITAN, QUANT |
| EVOLVE | read setups and what became of them | ATLAS, FOUNDER |
