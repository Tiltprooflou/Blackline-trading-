# Component status

Generated from `blackline/state.py` by `blackline docs`.

Every component below is designed. **None is connected to a live market or broker, and none is production-ready.**

| Component | Implemented | Tested | Connected | Needed before production |
|---|---|---|---|---|
| FORTRESS risk engine | yes | unit tests | no: it knows only the size you set and the trades you log | your account size, your real commissions, 20 hand-checked trades |
| Agent operating system | yes | unit tests, a simulated day on synthetic bars | runs while `blackline serve` runs | a week beside your real sessions; no session has run on live bars |
| Bots and workspace | yes | unit tests with a fake language model, browser check | on this computer | a week of your own questions; no live call to Claude has been made |
| Session, holiday and event clock | yes | unit tests | file, updated by hand | daily confirmation, a news feed for unscheduled events |
| Structure, levels, gaps, VWAP, profile | yes | unit tests on synthetic bars | no feed | 20 levels compared with your chart |
| Order flow, Mode B estimate | yes | unit tests on synthetic bars | no feed | comparison with real bid/ask data |
| Order flow, Mode A genuine | partly: per-bar delta | unit tests on synthetic bars | no provider | a licensed bid/ask feed; footprint is not built |
| Eight entry models | yes | unit tests on synthetic bars | no feed | a real-market backtest for each model you keep |
| Regime classifier | yes | unit tests on synthetic bars | no feed | evidence that models differ by regime |
| Setup score | yes | unit tests | n/a | calibration against real outcomes |
| Decision council, rules engine | yes | unit tests, synthetic replay | n/a | shadow period on live data |
| Decision council, language models | yes | tests with a fake network; no live call made | off, needs credentials | a prompt evaluation on recorded cases |
| 13 agent prompts and subagents | yes | structure checked; behavior not evaluated | Claude Code, when you open this folder | the prompt checks in each agent's section 18 |
| Backtester, walk-forward, Monte Carlo | yes | unit tests, random-data null test | no market history | real 5M history with a documented roll method |
| History loader (Databento) | yes | roll and bar logic; request checked against the client library | no | your account and one paid or credited download |
| Shadow desk | yes | unit tests, synthetic replay | no feed | 30 or more resolved plans |
| Journal, performance, discipline | yes | unit tests | no broker: you log each trade | one real export reconciled to the cent |
| Command center | yes | browser check on synthetic data | local only | a private host if you want it on your phone |
| TradingView scanner (Pine v6) | yes | matches the engine on synthetic bars in a third-party Pine runtime; not compiled in TradingView | no | compile in TradingView, then compare 20 markers on live charts |
| TradingView display relay | yes | HTTP tests | no | a public HTTPS address and your relay token |
| Discord alerts | yes | tests with a fake server | no | your webhook address |
| Economic data (FRED, BLS) | no: ORACLE reads public pages | no | no | a free FRED key and a small loader |
| Broker connection, read-only | no | no | no | not planned: you chose to log trades yourself |
| Order execution | no, by design | n/a | n/a | out of scope |
