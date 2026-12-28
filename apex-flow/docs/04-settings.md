# Settings guide

Generated from the scripts by `node tools/settings-doc.mjs`, so it always matches the code.

**Groups 1 to 4 shape signals and are identical in all three scripts.** Everything after group 4 is display, notification or advisory. The tests confirm that none of it can change a signal.

**TradingView alerts keep the settings they were created with.** After you change a setting, delete the alert and create it again.

## Engine settings (all three scripts)

### 1 · ENGINE

| Setting | Default | Choices | What it does |
|---|---|---|---|
| Signal sensitivity | Balanced | Selective, Balanced, Aggressive | Scales every participation and displacement threshold together. Selective = fewer, stronger events. Aggressive = more events. Try this first if you see too many or too few setups. |
| Confirmation style | Balanced | Early, Balanced, Strict | Early: entry when the setup arms. Balanced: entry at the zone, or on the first retracement that holds. Strict: always waits for a retracement, and arming needs displacement or a structure break. Changes when an entry confirms, not whether the setup is found. |
| Delta estimator | Statistical (BVC) | Statistical (BVC), Candle direction, Close location | How intrabar volume is split into buyers and sellers. All three are ESTIMATES. TradingView Essential does not provide bid/ask executions. |
| Intrabar timeframe | 1 | any | 1 minute is the finest timeframe on Essential. |
| Swing strength (bars) | 3 | min 2, max 10 | Higher finds fewer, larger swings and confirms them later. |
| Closes beyond a level = acceptance | 4 | min 2, max 12 | How many closes turn a break into acceptance instead of a failed break. |
| Setup expiry before entry (bars) | 24 | min 6, max 120 | How long the underlying thesis stays valid while it waits for confirmation. |

### 2 · ENTRY MODELS

| Setting | Default | Choices | What it does |
|---|---|---|---|
| 01 Absorption Reversal | On | On, Off |  |
| 02 Exhaustion Reversal | On | On, Off |  |
| 03 VWAP Continuation | On | On, Off |  |
| 04 Trapped Trader Reversal | On | On, Off |  |
| 06A iFVG Classic Inversion | On | On, Off |  |
| 06B iFVG Confirmed Retest | On | On, Off |  |
| 07 Failed Auction Reversal | On | On, Off |  |
| 08 Liquidity Sweep Continuation | On | On, Off | Model 05 (Liquidity Wall Reaction) needs genuine market depth. Pine Script has no depth feed, so it is disabled rather than imitated. |

### 3 · SCORING WEIGHTS

| Setting | Default | Choices | What it does |
|---|---|---|---|
| Market regime alignment | 15 | min 0 |  |
| Higher timeframe context | 10 | min 0 |  |
| Significant price location | 15 | min 0 |  |
| Liquidity interaction | 10 | min 0 |  |
| Order flow evidence | 20 | min 0 |  |
| Aggression confirmation | 15 | min 0 |  |
| Market structure confirmation | 10 | min 0 |  |
| Execution precision | 5 | min 0 | If the weights do not add to 100 the total is rescaled to 100. No risk, stop, target or R:R term exists in the score. |

### 4 · VALUE & OPTIONS CONTEXT

| Setting | Default | Choices | What it does |
|---|---|---|---|
| Value area % | 70 | min 50, max 95 |  |
| Use my options levels | Off | On, Off | Pine has no options-positioning feed. Paste levels from your own provider, converted to futures prices. Left off, options context reads N/A. |
| More volume nodes | On | On, Off | Adds the second and third strongest volume nodes from the prior day, and the most traded overnight price, as levels. More places count as a key level, so a few setups are added or score higher. None is removed or marked down. |
| My levels, one per line | empty | any | A name, then the futures price. Example: Dark pool 26755 Weekly pivot 26410 Up to six. Levels far from the current price are ignored, so one list can hold several markets. |
| ES: flip, call wall, put wall | empty | any |  |
| NQ: flip, call wall, put wall | empty | any |  |
| YM: flip, call wall, put wall | empty | any |  |
| GC: flip, call wall, put wall | empty | any |  |

## Indicator only

### 9 · TRADE PLANNING (advisory only)

| Setting | Default | Choices | What it does |
|---|---|---|---|
| Show advisory trade plan | On | On, Off | Reference levels only. Nothing in this group can create, remove, delay, grade or rank a signal. |
| Suggested stop | Structural | Structural, ATR multiple |  |
| ATR multiple | 1.5 | min 0.1 |  |
| Stop buffer (ticks) | 2 | min 0 |  |
| Suggested targets | Structural | Structural, R multiples |  |
| TP1 (R) | 1 | min 0.1 |  |
| TP2 (R) | 2 | min 0.1 |  |
| TP3 (R) | 3 | min 0.1 |  |
| My reference risk ($) | 0 | min 0 | Optional. When above zero the plan also shows how many contracts that amount covers. Display only. |

### 5 · SESSIONS (informational)

| Setting | Default | Choices | What it does |
|---|---|---|---|
| Shade my observation windows | On | On, Off |  |
| Asia window (ET) | 1950-2300 | any |  |
| London window (ET) | 0200-0500 | any |  |
| New York window (ET) | 0950-1200 | any |  |
| Mark 10:00 AM ET | On | On, Off |  |
| Alert only inside my windows | Off | On, Off | Off by default. Affects notifications only. Detection, scoring and the dashboard keep running all session. |

### 6 · DISPLAY

| Setting | Default | Choices | What it does |
|---|---|---|---|
| Minimum display score | 70 | min 0, max 100 | Chart marks only. Everything is still detected. |
| Show grade from score | 80 | min 0, max 100 | Entries at or above this score show model, grade and score. A grades are bold. Entries below it show a small arrow with the model number. |
| Group nearby entries (bars) | 12 | min 0, max 60 | When several entries confirm close together on the same side, the strongest keeps its text and the others become arrows on their own bars. Set 0 to label every entry. Alerts are not affected. |
| Also mark lower-scoring entries | Off | On, Off |  |
| Dashboard | Compact | Compact, Full, Off |  |
| Dashboard position | Bottom right | Bottom right, Top right, Middle right, Top left, Bottom left | Compact suits a phone. Full lists every field. If another indicator already uses a corner, pick a free one here. |
| Intelligence brief | Off | On, Off |  |
| Intelligence brief position | Bottom left | Bottom left, Bottom right, Top left, Bottom center | Eight standing questions answered in plain words. Best on a large screen. |
| Diagnostics panel | Off | On, Off | Shows how many candidates each model found, where they stopped, and what the engine is waiting for. |
| Panel text size | Tiny | Tiny, Small, Normal |  |
| Zones and levels shown | Nearest only | Nearest only, All in range | Nearest only draws the closest zone, gap and three levels on each side of price. The engine always uses all of them. |
| Absorption levels | On | On, Off | Boxes where heavy selling or buying failed to move price. Green sits below price, red above. The size is an estimate. x2 means it happened again at the same level. The dashboard line shows how often these levels held on this chart, with broken ones counted. About half is what chance gives. |
| Reaction zones | On | On, Off |  |
| FVG and iFVG zones | On | On, Off |  |
| Levels | On | On, Off |  |
| Level range (ATR) | 8 | min 1 | Draws only the levels within this many ATR of price. |
| Round ETF strikes | On | On, Off | The nearest round QQQ, SPY, DIA or GLD option strike above and below, converted to the futures price with the last 4:00 PM ET ratio. A price conversion only. It does not know where dealers are positioned. |
| Absorption bubbles | On | On, Off |  |
| Size on bubbles at a level | On | On, Off | Writes the estimated contracts on a bubble when it formed at a named level. A bubble without a number formed away from one, or right after a numbered bubble. |
| Aggression bubbles | Off | On, Off | Heavy one-sided participation that has not been absorbed. |
| Bubble detail text | Off | On, Off |  |
| Exhaustion marks | On | On, Off |  |
| Trapped trader marks | Off | On, Off |  |
| Liquidity sweep marks | On | On, Off |  |
| Session volume profile | Off | On, Off |  |
| Daily VWAP | On | On, Off |  |
| VWAP bands | 2 SD | 2 SD, 1 to 3 SD, Off |  |
| Weekly VWAP | Off | On, Off |  |
| Session VWAP | Off | On, Off |  |
| Anchored VWAP (from structure) | Off | On, Off |  |

### 8 · ALERTS

| Setting | Default | Choices | What it does |
|---|---|---|---|
| Message format | Mobile text | Mobile text, Discord webhook JSON | Create one alert with each format if you want both your phone and Discord. |
| Minimum alert score | 80 | min 0, max 100 | Use 70 to 75 if you want regular VWAP Continuation alerts. See the rulebook. |
| Entry confirmed | On | On, Off |  |
| Setup armed | Off | On, Off |  |
| Setup developing | Off | On, Off |  |
| Technical invalidation | On | On, Off |  |
| Significant location reached | Off | On, Off |  |
| Liquidity sweep | Off | On, Off |  |
| Absorption detected | Off | On, Off |  |
| Three steps met at a level | Off | On, Off | Sent when heavy orders hit a named level and price does not move. A location notice, not a trade signal. |
| Exhaustion detected | Off | On, Off |  |
| Trapped traders detected | Off | On, Off |  |

## Scanner only

### 5 · INSTRUMENTS

| Setting | Default | Choices | What it does |
|---|---|---|---|
| Instrument 1 | CME_MINI:NQ1! | any |  |
| Instrument 2 | CME_MINI:ES1! | any |  |
| Instrument 3 | CBOT_MINI:YM1! | any |  |
| Instrument 4 | COMEX:GC1! | any |  |

### 6 · SCANNER ALERTS & DISPLAY

| Setting | Default | Choices | What it does |
|---|---|---|---|
| Minimum display score | 70 | min 0, max 100 | Chart marks only. Everything is still detected. |
| Minimum alert score | 80 | min 0, max 100 | Use 70 to 75 if you want regular VWAP Continuation alerts. See the rulebook. |
| Alert on confirmed entries | On | On, Off |  |
| Message format | Mobile text | Mobile text, Discord webhook JSON |  |
| Panel position | Top right | Top right, Middle center, Bottom right |  |
| Panel layout | Compact | Compact, Full | Compact fits a phone. Full adds regime, buyers and sellers, model names and the strongest opposing argument. |

## Research strategy only

### 9 · SIMULATION (does not affect signals)

| Setting | Default | Choices | What it does |
|---|---|---|---|
| Minimum technical score to record | 80 | min 0, max 100 |  |
| Stop buffer beyond invalidation (ticks) | 2 | min 0 |  |
| Exit used for Strategy Tester orders | 2R | 1R, 2R, 3R, Structural, Time |  |
| Time exit (bars) | 24 | min 2, max 300 |  |
| Maximum holding period, all exits (bars) | 96 | min 6, max 500 |  |
| Ledger commission, round turn ($ per contract) | 4.5 | min 0 |  |
| Ledger slippage per side (ticks) | 2 | min 0 |  |
| Out-of-sample begins | 2026-10-01 | any | Tune settings only on data before this date. Judge them only on data after it. Set this before you look at results, then leave it alone. |
| Results table | Exit comparison | Exit comparison, By model, By session, By regime, By score, In vs out of sample |  |
| Exit used in breakdown tables | 2R | 1R, 2R, 2R breakeven, 3R, Structural, Time |  |
| Place Strategy Tester orders | On | On, Off |  |
| Table layout | Compact | Compact, Full | Compact fits a phone. Full adds excursion and net columns. |
