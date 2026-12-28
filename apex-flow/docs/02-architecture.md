# Architecture

## One engine, three shells

```
                 ┌──────────────────────────────────────────┐
 market data ──▶ │ ENGINE  (identical in all three scripts) │
                 │ 1 flow and delta estimate                │
                 │ 2 structure, VWAP, sessions, profile     │
                 │ 3 level book and outcome of each level   │
                 │ 4 regime                                 │
                 │ 5 setup detection, 7 active models       │
                 │ 6 scoring, lifecycle, contradiction      │
                 └───────────────┬──────────────────────────┘
                                 │ read only
        ┌────────────────────────┼─────────────────────────┐
        ▼                        ▼                         ▼
   INDICATOR                 SCANNER                RESEARCH STRATEGY
   trade planning            ranking                signal ledger
   dashboard, brief          table                  six exits compared 
   alerts                    alerts                 results tables
```

## Why risk cannot touch a signal

This is enforced by structure, not by promise.

1. **Pine reads top to bottom.** The engine sits above the trade-planning code, so it cannot refer to a risk setting. Such a script would not compile.
2. **The engine compiles alone.** A test builds it with the risk module missing.
3. **Nothing below the engine writes to it.** A test reads every statement below the engine and fails if one changes engine state.
4. **Behaviour is tested too.** Stops, targets, dollar risk and the on/off switch are changed, and every signal is compared.

## Why it does not repaint

- 4H, 1H and 15M values come from the last **closed** candle. Every higher-timeframe field is shifted one bar inside the request.
- Setups, scores and alerts change only when a chart bar closes.
- Swing points appear only after their right-hand bars exist, so they show up late rather than moving.
- Dashboard gauges do move inside a live bar. That is current state, not a signal.

## Source layout

| File | Job |
|---|---|
| `src/engine/10_inputs` | Technical settings |
| `src/engine/20_types` | Data structures |
| `src/engine/30_flow` | Delta estimate, structure, higher timeframes, VWAP, sessions |
| `src/engine/40_levels` | Volume profile, level book, location quality |
| `src/engine/50_regime` | Nine competing descriptions of the auction, plus "uncertain" |
| `src/engine/60_setups` | Setup creation, scoring, contradictions, lifecycle |
| `src/engine/70_engine` | Runs it all once per bar for one market |
| `src/shell/*` | What each script adds around the engine |
| `tools/pinelab` | Checker and test runtime for Pine v6 |

To add a model, add one detection block to `70_engine` and one name to `f_modTxt`. The lifecycle, scoring, alerts and ledger pick it up.

## Multi-instrument scanner

The scanner runs **four complete engines** side by side: NQ, ES, YM and GC by default. Each has its own tick size, point value, session hours and memory.

- **Data.** Five requests per market, 20 of the 40 that Essential allows.
- **Timing.** Every market is read on its last closed bar, so a scanner row matches what the Indicator showed on that market's own chart.
- **Late prints.** If one market trades later than another after a bar closes, the scanner checks again on the next tick and still alerts once.
- **Ranking.** Technical score 35, order flow 20, location 15, confirmation 15, structure 5, freshness 10, scaled down until the entry confirms. No money term exists.
- **More markets.** Add a second copy of the scanner with different symbols. Micros share the price of their parent contract, so NQ covers MNQ.

## Performance choices

The scanner reads 3,000 bars and the Indicator 8,000. The level book is capped at 51 levels, live setups at 60. In testing the heaviest single bar took about 1,700 loop steps.
