# Data and limits

## What is real and what is estimated

| Shown as | Source | Status |
|---|---|---|
| Price, volume, sessions, VWAP, levels, gaps, structure | TradingView | **Real** |
| Volume profile, POC, value area, nodes | Built from 1-minute bars | **Approximate.** Volume is spread across each bar's range |
| Delta, CVD, buyer and seller strength | Inferred from 1-minute price and volume | **Estimated** |
| Absorption, exhaustion, trapped traders | Effort compared with result | **Estimated** |
| Contracts absorbed at a level | Estimated aggressive volume on the absorbing candles | **Estimated.** Footprint tools that show an exact count, such as "381 sold", need TradingView Premium or Ultimate |
| Round ETF strikes (`QQQ 645`) | ETF and futures prices at the last 4:00 PM ET close | **Arithmetic.** A round strike converted to futures points. It does not know where open interest or dealers are |
| Dark pool prints, live options flow | Not available in Pine | **Not shown.** Type a level from your own provider into My levels |
| Stacked imbalances | Need bid and ask volume at each price | **Not shown.** Needs TradingView Premium or Ultimate |
| Regime | Price and volume | **Proxy.** Not dealer positioning |
| Gamma flip, call wall, put wall | Numbers you type in | **Yours.** Otherwise N/A |
| GEX, DEX, charm | Not available in Pine | **Not shown** |
| Order book depth, refills, withdrawals, icebergs | Not available in Pine | **Off.** Model 05 is disabled |
| Institutional positioning | Not observable from price and volume | **Never claimed** |

## The most important limit

True absorption means resting buyers filled aggressive sellers. Seeing that needs bid and ask executions, and Essential does not have them.

This system infers aggression *from price movement*. So it can only see absorption indirectly: heavy volume, selling in part of the bar, and no progress. That is a reasonable proxy and a weaker claim than a footprint chart. The dashboard says "est." for that reason.

The default estimator picked the correct side on 87% of bars against a synthetic tape with known aggressors. That compares the three estimators with each other. **It does not tell you the accuracy on real futures.**

## When data gets worse

| Situation | What happens |
|---|---|
| 1-minute history runs out (older bars) | Falls back to whole-bar delta. Order flow and aggression are capped at 60% of their points |
| No volume in the feed | Order flow turns off. No entry can confirm, and the dashboard says why |
| Delayed data (no CME subscription) | Everything works, late. **Alerts are late too** |
| Chart opened mid-session | Partial session highs and lows are left out until a full session is seen |

## TradingView limits that apply

| Limit | Essential | Used |
|---|---|---|
| Data requests per script | 40 | Indicator 4, Scanner 20 |
| Plot slots | 64 | Indicator 16 |
| Chart history | About 10,000 bars, roughly 7 weeks of 5-minute futures | Indicator 8,000 |
| Finest intrabar data | 1 minute | 1 minute |
| Footprint requests | Premium and Ultimate only | Not used |

The 7-week history is a real constraint on research. Record results over months instead of trusting one pass.

## Weak assumptions I challenged

- **"More confirmations are better."** Most of them measure the same move. The score credits different *kinds* of evidence and refuses to count one twice.
- **"80 is the right alert line for every model."** It favours reversals. VWAP Continuation rarely gets there.
- **"iFVG A and B are two signals."** They are two entries on one idea.
- **"An A+ should appear often."** It should be rare. On random synthetic data about 1 in 3,000 entries reached 95.
- **"The scanner can see institutions."** It can see effort, progress and location. Who was behind it is a guess, so it does not guess.
