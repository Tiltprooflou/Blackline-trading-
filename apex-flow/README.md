# BLACKLINE APEX FLOW 1.1

Order flow intelligence and opportunity detection for TradingView, in Pine Script v6.

> The scanner identifies the opportunity. The trader makes the decision.

It places no orders. Risk settings cannot create, remove, delay, grade or rank a signal.

![Indicator at phone size on synthetic test data, three markets](docs/preview.png)

*Rendered by the project's own test runtime on synthetic prices. It is not TradingView and not market data.*

## The three scripts

| Script | Use it for | File |
|---|---|---|
| **Indicator** | One market on a 5-minute chart: compact or full dashboard, marks, zones, alerts | [`dist/BLACKLINE_APEX_FLOW_1.1_Indicator.pine`](dist/BLACKLINE_APEX_FLOW_1.1_Indicator.pine) |
| **Scanner** | NQ, ES, YM and GC in one ranked table | [`dist/BLACKLINE_APEX_FLOW_1.1_Scanner.pine`](dist/BLACKLINE_APEX_FLOW_1.1_Scanner.pine) |
| **Research strategy** | Recording and measuring every qualified signal | [`dist/BLACKLINE_APEX_FLOW_1.1_Strategy.pine`](dist/BLACKLINE_APEX_FLOW_1.1_Strategy.pine) |

All three contain the same engine, byte for byte. Start with the Indicator.

## Documents

1. [Rulebook and entry models](docs/01-rulebook.md)
2. [Architecture, including the scanner](docs/02-architecture.md)
3. [Install, alerts and Discord](docs/03-install-and-alerts.md)
4. [Settings guide](docs/04-settings.md)
5. [Data and limits](docs/05-data-and-limits.md)
6. [Validation: what is tested and what is not](docs/06-validation.md)
7. [Roadmap](docs/07-roadmap.md)

## For whoever maintains it

Edit `src/`, never `dist/`. Needs Node 22 and no packages.

```bash
node tools/build.mjs          # build the three scripts
node tools/check.mjs          # strict type, scope and limit check
node tests/run.mjs            # full test suite, about two minutes
node tools/settings-doc.mjs   # refresh the settings guide
```
