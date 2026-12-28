# Rulebook and entry models

Every threshold below is the value at **Balanced** sensitivity. ATR means the 14-bar average true range of the chart. Relative volume is measured against the same time of day, so 3 AM is not compared with 10 AM.

## How an opportunity is built

1. **Location.** Price reaches something that matters.
2. **Liquidity.** Stops above or below a level are taken, or not.
3. **Order flow.** One side spends effort and gets little for it, fades, or is caught offside.
4. **Confirmation.** Price closes beyond a trigger with estimated delta in the trade direction. The setup is **armed**.
5. **Entry.** Price is still at the zone, or makes its first retracement and holds.

The models do not vote on each other. Any one of them can produce an opportunity alone.

## The lifecycle

| Stage | Meaning |
|---|---|
| 1 Monitoring | Nothing notable |
| 2 Significant location detected | A strong level or a cluster of levels is in play |
| 3 Liquidity interaction detected | A level was swept and price closed back |
| 4 Order flow developing | A model has its evidence |
| 5 Confirmation pending | Early follow-through, trigger not yet broken |
| 6 Setup armed | Trigger broken with matching estimated delta |
| 7 Retracement detected | Price pulled back 30% of the move, or to the zone |
| 8 Entry confirmed | Your decision |
| 9 Technically invalidated | A close beyond the structural invalidation |
| 10 Expired | 24 bars passed without confirmation |

Only those last two rules end a setup before entry. An earlier setup never blocks a new one. Each setup has an ID such as `NQ-M04-L-260813-0955`, so the same setup cannot alert twice.

## Entry models

**Longs are described. Shorts are the exact mirror.** Marked ★ are your four priority models.

### ★ 01 Absorption Reversal
- **Idea.** Sellers hit hard at a level and price does not go down.
- **Evidence.** Relative volume of 1.25 or more, sell volume of 1.15 times normal or more, and price lost less than 0.20 ATR. A slower three-bar version also counts. Location quality must be 0.40 or more.
- **Trigger.** A close above the absorption bar's high.
- **Invalidation.** A close beyond the absorption low with a 0.15 ATR allowance.

### 02 Exhaustion Reversal
- **Idea.** A stretched move makes a new low that selling no longer supports.
- **Evidence.** New 20-bar low, at least 2.5 ATR from the 20-bar high or beyond 2 standard deviations of VWAP, with estimated CVD above its level at the previous swing low.
- **Trigger.** A close above the high of the last three bars.
- **Invalidation.** A close beyond the extreme with a 0.15 ATR allowance.

### ★ 03 VWAP Continuation
- **Idea.** An established trend pulls back to VWAP and countertrend sellers fail there.
- **Evidence.** Two of the 5M, 15M and 1H trends agree, VWAP is rising, 13 of the last 20 closes were above it, price had moved at least 0.9 ATR away, and the pullback reached VWAP without closing more than 0.6 ATR through it.
- **Trigger.** A close above the pullback bar's high with buying delta. Touching VWAP is never enough.
- **Know this.** With no liquidity sweep it earns 0 of 10 liquidity points by design. Textbook examples in testing scored about 76, so **the default alert minimum of 80 will miss most of them.** Lower it to 70 or 75 if you trade this model often.

### ★ 04 Trapped Trader Reversal
- **Idea.** Aggressive sellers commit, cannot push price, and end up underwater.
- **Evidence.** A bar with estimated delta of 1.4 times normal or more marks a concentration zone. Within 14 bars price closes out the other side of it, before those sellers ever gained 1.3 ATR.
- **Trigger.** The close through their zone.
- **Entry.** At the zone, or on the first retest that holds it.
- **Invalidation.** A close beyond the sellers' best price.

### 05 Liquidity Wall Reaction (off)
Needs real order book depth. Pine Script has no depth feed, so this model is disabled, not imitated. See the [roadmap](07-roadmap.md).

### ★ 06 BLACKLINE iFVG Precision Entry
- **Idea.** Liquidity is swept, and the gap that drove the move is then broken the other way.
- **Evidence.** A fair value gap of 0.20 ATR or more, left by a real impulse candle close in time to a sweep. Then a displacement candle **closes** through the whole gap. One inversion is taken per sweep. Absorption, exhaustion or trapped traders near the sweep raise the score.
- **06A Classic Inversion.** Entry on the close if price is still near the gap, otherwise on the first retracement. Invalidation is beyond the swept extreme.
- **06B Confirmed Retest.** Always waits for price to come back to the gap and hold its midpoint. Invalidation is the far side of the gap.
- **Know this.** Both styles run together, as you asked. When both fire on the same gap, treat it as one idea with two entries, not as two confirmations.

### 07 Failed Auction Reversal
- **Idea.** Price leaves yesterday's value area, finds no acceptance, and returns.
- **Evidence.** A break of prior VAL that never gets 4 closes outside, then a close back inside.
- **Trigger.** The close back inside value.
- **Invalidation.** A close beyond the failed extreme.

### 08 Liquidity Sweep Continuation
- **Idea.** In an uptrend, a dip takes out a low and fails. The trend resumes.
- **Evidence.** The trend agrees on two measures, including 15M or 1H. A sell-side level is swept and price closes back above it. VWAP is not sloping against the trade.
- **Trigger.** A close back above the swept level and the middle of the sweep bar.
- **Invalidation.** A close beyond the sweep low.

## Technical score

| Component | Points | Full marks when |
|---|---|---|
| Market regime alignment | 15 | The regime suits this model and direction |
| Higher timeframe context | 10 | 4H, 1H and 15M agree. A reversal from a major level or 4H zone keeps about half |
| Significant price location | 15 | A top-tier level, with extra for different kinds of evidence at one price |
| Liquidity interaction | 10 | A major level was swept |
| Order flow evidence | 20 | The model's defining evidence is strong |
| Aggression confirmation | 15 | Delta since the evidence has turned decisively |
| Market structure confirmation | 10 | Structure break with displacement |
| Execution precision | 5 | Strong close, close to the zone |

**Grades.** A+ is 95 to 100, A is 90 to 94, B is 80 to 89, C is 70 to 79, D is below 70.

- Risk contributes zero points.
- Unavailable data contributes zero points. It is never filled with a neutral guess.
- Ten levels at one price count as one location. Extra credit needs a different *kind* of evidence.
- The score measures technical alignment. **It is not a probability of winning.** The weights are professional judgement and have not been fitted to results.

## The Contradiction Engine

Every confirmed entry carries the strongest argument against it. It checks opposing higher timeframes, opposing absorption, CVD moving the wrong way, a hostile regime, thin participation, no displacement, an opposing VWAP slope, weak follow-through, supply or demand directly ahead, acceptance on the wrong side of value, degraded data, and no liquidity taken.

It never changes the score and never hides a setup. It tells you what to look at before you decide.

## Four outcomes at a level

| Outcome | Rule |
|---|---|
| Sweep and reversal | Traded through, closed back at once |
| Consumption and continuation | Displacement through the level with matching delta |
| Breakout and acceptance | 4 closes beyond it |
| Failed breakout and reclaim | 2 or 3 closes beyond it, then back |

## The level book

| Group | Levels |
|---|---|
| Highs and lows | Prior day, prior week, overnight, Asia, London, prior New York, opening range, 4H, 1H, equal highs and lows |
| Prior day value | PVAH, PVAL, PPOC (the most traded price) |
| Volume nodes | `PREV HVN`, `HVN 2` and `HVN 3` (the three strongest peaks away from the PPOC), `PREV LVN`, and `ON POC` (the most traded overnight price, fixed at the New York open) |
| Yours | Gamma flip, call wall and put wall if you type them, and up to six named levels in **My levels** |

`HVN 2`, `HVN 3`, `ON POC` and your own levels can only add location points. They never remove a setup or lower a score. Switch off **More volume nodes** to get the earlier engine back exactly.

## The three-step check

A reading aid on the dashboard. It never changes a setup, a score or an entry alert.

1. **A level.** The bar pushed within 0.35 ATR of a named level and did not close beyond it.
2. **Heavy orders into it.** At least 1.25 times normal volume, with estimated aggression against the level at 1.15 times normal.
3. **Price does not move.** The engine reads absorption on that bar.

If price then closes 0.25 ATR beyond the level, the line says `Went through`. The read lasts three bars.

## Your windows

Asia 7:50 to 11:00 PM, London 2:00 to 5:00 AM, New York 9:50 AM to 12:00 PM, with 10:00 AM marked. All New York time, with daylight saving handled. They are shading only. Scanning never stops. You can choose to limit *notifications* to your windows.
