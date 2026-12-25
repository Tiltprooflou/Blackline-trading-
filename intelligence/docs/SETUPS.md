# Entry models

Generated from `blackline/setups.py` by `blackline docs`. Edit the code, not this file.

Shorts mirror longs. ATR is the 14-bar 5M average true range. The "expected regimes" are hypotheses that QUANT must test.

## M1. Liquidity Sweep and iFVG

| Definition | Rule |
|---|---|
| Exact setup requirements | Price trades at least one tick through a known low (high) and closes back above (below) it within 3 bars. A gap formed on the way there then inverts within 12 bars. |
| Market context | At a previous day/week, Asia, London, opening range, equal or 15M swing level |
| Entry trigger | The 5M close that inverts the gap; enter at the next bar's open |
| Invalidation | A close beyond the sweep extreme |
| Stop placement | Beyond the sweep extreme plus 0.10 ATR, at least 0.40 ATR |
| Target selection | The nearest known opposing level, capped at 3R. If that level is closer than 2R there is no trade. |
| Cancellation conditions | Event status ORANGE, RED or UNKNOWN; stale data; a FORTRESS rejection; the target trades before the entry fills |
| Expiration | 1 bar after the signal |
| Required data | 5M OHLCV with volume, resampled to 15M/1H/4H from completed bars only |
| Backtesting rules | Signal on a closed bar, entry on a later bar, stop assumed first when stop and target share a bar, full costs, flat by the session limit |
| Expected regimes (untested) | balanced range, transitional, bullish trend, bearish trend, breakout expansion |

## M2. Confirmed iFVG Retest

| Definition | Rule |
|---|---|
| Exact setup requirements | A gap inverted within the last 24 bars and has not been retested. |
| Market context | Any; scoring rewards higher-timeframe agreement |
| Entry trigger | First touch of the inverted gap that closes away from it in the trade direction; enter at the next open |
| Invalidation | A close back through the gap |
| Stop placement | Beyond the far edge of the gap or the retest wick, plus 0.10 ATR |
| Target selection | The nearest known opposing level, capped at 3R. If that level is closer than 2R there is no trade. |
| Cancellation conditions | Event status ORANGE, RED or UNKNOWN; stale data; a FORTRESS rejection; the target trades before the entry fills |
| Expiration | Setup: 24 bars after inversion. Entry: 1 bar after the signal |
| Required data | 5M OHLCV with volume, resampled to 15M/1H/4H from completed bars only |
| Backtesting rules | Signal on a closed bar, entry on a later bar, stop assumed first when stop and target share a bar, full costs, flat by the session limit |
| Expected regimes (untested) | balanced range, transitional, bullish trend, bearish trend, breakout expansion |

## M3. Displacement and FVG Retracement

| Definition | Rule |
|---|---|
| Exact setup requirements | A bar with body of at least 1.2 ATR and 60% of its range breaks the last confirmed 5M swing and leaves a gap of at least 0.15 ATR. |
| Market context | Fresh break of structure |
| Entry trigger | Resting limit at the middle of the gap |
| Invalidation | A close beyond the origin of the displacement |
| Stop placement | Beyond the two bars that started the move, plus 0.10 ATR |
| Target selection | The nearest known opposing level, capped at 3R. If that level is closer than 2R there is no trade. |
| Cancellation conditions | Event status ORANGE, RED or UNKNOWN; stale data; a FORTRESS rejection; the target trades before the entry fills |
| Expiration | 12 bars |
| Required data | 5M OHLCV with volume, resampled to 15M/1H/4H from completed bars only |
| Backtesting rules | Signal on a closed bar, entry on a later bar, stop assumed first when stop and target share a bar, full costs, flat by the session limit |
| Expected regimes (untested) | bullish trend, bearish trend, breakout expansion |

## M4. Opening Range Breakout and Retest

| Definition | Rule |
|---|---|
| Exact setup requirements | The 09:30 to 09:45 ET range is complete and a 5M bar has closed outside it. |
| Market context | New York only, 09:45 to 11:30 ET |
| Entry trigger | First return to within 0.10 ATR of the broken edge that closes back outside; enter at the next open |
| Invalidation | A close back inside past the range midpoint |
| Stop placement | Beyond the range midpoint or retest wick, plus 0.10 ATR |
| Target selection | The nearest known opposing level, capped at 3R. If that level is closer than 2R there is no trade. |
| Cancellation conditions | Event status ORANGE, RED or UNKNOWN; stale data; a FORTRESS rejection; the target trades before the entry fills |
| Expiration | 11:30 ET. Entry: 1 bar after the signal |
| Required data | 5M OHLCV with volume, resampled to 15M/1H/4H from completed bars only |
| Backtesting rules | Signal on a closed bar, entry on a later bar, stop assumed first when stop and target share a bar, full costs, flat by the session limit |
| Expected regimes (untested) | breakout expansion, bullish trend, bearish trend |

## M5. VWAP Reclaim

| Definition | Rule |
|---|---|
| Exact setup requirements | Six straight closes on one side of the trade-date VWAP, then a close on the other side with volume of at least 1.2x its time-of-day median. |
| Market context | VWAP not sloping hard against the trade |
| Entry trigger | The reclaim close; enter at the next open |
| Invalidation | A close back across VWAP |
| Stop placement | Beyond the last 4 bars, plus 0.10 ATR |
| Target selection | The nearest known opposing level, capped at 3R. If that level is closer than 2R there is no trade. |
| Cancellation conditions | Event status ORANGE, RED or UNKNOWN; stale data; a FORTRESS rejection; the target trades before the entry fills |
| Expiration | 1 bar after the signal |
| Required data | 5M OHLCV with volume, resampled to 15M/1H/4H from completed bars only |
| Backtesting rules | Signal on a closed bar, entry on a later bar, stop assumed first when stop and target share a bar, full costs, flat by the session limit |
| Expected regimes (untested) | balanced range, transitional |

## M6. Higher-Timeframe Rejection

| Definition | Rule |
|---|---|
| Exact setup requirements | A completed 15M bar of at least 1.2 ATR(5M) pierces a 1H swing, previous day or previous week level and closes back with a wick of at least half its range. |
| Market context | At a higher-timeframe level |
| Entry trigger | The 15M close; enter at the next 5M open |
| Invalidation | A 15M close beyond the wick |
| Stop placement | Beyond the wick, plus 0.10 ATR |
| Target selection | The nearest known opposing level, capped at 3R. If that level is closer than 2R there is no trade. |
| Cancellation conditions | Event status ORANGE, RED or UNKNOWN; stale data; a FORTRESS rejection; the target trades before the entry fills |
| Expiration | 1 bar after the signal |
| Required data | 5M OHLCV with volume, resampled to 15M/1H/4H from completed bars only |
| Backtesting rules | Signal on a closed bar, entry on a later bar, stop assumed first when stop and target share a bar, full costs, flat by the session limit |
| Expected regimes (untested) | balanced range, transitional |

## M7. Failed Breakout Reversal

| Definition | Rule |
|---|---|
| Exact setup requirements | One to five closes beyond a known level after trading inside it, then a close back inside. A sweep only wicks through; this needs accepted closes that fail. |
| Market context | At a previous day/week, session, opening range or equal level |
| Entry trigger | The close back inside; enter at the next open |
| Invalidation | A new close beyond the failed extreme |
| Stop placement | Beyond the failed breakout's extreme, plus 0.10 ATR |
| Target selection | The nearest known opposing level, capped at 3R. If that level is closer than 2R there is no trade. |
| Cancellation conditions | Event status ORANGE, RED or UNKNOWN; stale data; a FORTRESS rejection; the target trades before the entry fills |
| Expiration | 1 bar after the signal |
| Required data | 5M OHLCV with volume, resampled to 15M/1H/4H from completed bars only |
| Backtesting rules | Signal on a closed bar, entry on a later bar, stop assumed first when stop and target share a bar, full costs, flat by the session limit |
| Expected regimes (untested) | balanced range |

## M8. Trend Continuation Pullback

| Definition | Rule |
|---|---|
| Exact setup requirements | 1H and 15M structure agree, price was extended, and a pullback reaches the 20 EMA or VWAP without breaking the last 15M swing. |
| Market context | Established trend |
| Entry trigger | A close beyond the previous bar's extreme in the trend direction; enter at the next open |
| Invalidation | A close beyond the pullback extreme |
| Stop placement | Beyond the pullback extreme, plus 0.10 ATR |
| Target selection | The nearest known opposing level, capped at 3R. If that level is closer than 2R there is no trade. |
| Cancellation conditions | Event status ORANGE, RED or UNKNOWN; stale data; a FORTRESS rejection; the target trades before the entry fills |
| Expiration | 1 bar after the signal |
| Required data | 5M OHLCV with volume, resampled to 15M/1H/4H from completed bars only |
| Backtesting rules | Signal on a closed bar, entry on a later bar, stop assumed first when stop and target share a bar, full costs, flat by the session limit |
| Expected regimes (untested) | bullish trend, bearish trend |

