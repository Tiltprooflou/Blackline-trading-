# Install, alerts and Discord

## Install the Indicator (3 minutes)

1. Open a **5-minute** chart of `CME_MINI:NQ1!`, `CME_MINI:ES1!`, `CBOT_MINI:YM1!` or `COMEX:GC1!`. Micros work too.
2. Open **Pine Editor** and choose **Create new → Indicator**. TradingView fills in a few lines of starter code.
3. **Empty the editor first**, then paste the whole Indicator file. On a phone, tap after `plot(close)` and hold backspace until nothing is left. On a computer, select all and delete. After pasting, the last line of code must start with `alertcondition`, with nothing below it. The error `"is" cannot be used as a variable or function name` means starter code was left behind.
4. Press **Save**, then **Add to chart**.
5. In chart settings, turn on **extended (electronic) trading hours**. Without the overnight session, the Asia, London and overnight levels stay empty.
6. Leave space to the right of price for names and targets: **chart settings → Canvas → Margins → Right**, about 25 bars.

The defaults suit a phone. If another indicator already has a panel in the bottom right, choose a free corner beside **Dashboard** in the settings. On a large screen, set **Dashboard** to Full, turn on **Intelligence brief**, and set **Panel text size** to Small.

**Updating an older copy?** Remove APEX FLOW from the chart and add it again. TradingView can match saved settings by position, so old choices may land on the wrong setting.

Do the same for the Scanner on any one 5-minute CME chart. The Research strategy is also pasted the same way, on its own chart layout.

**If TradingView shows an error**, copy the red text with its line number. That is all that is needed to fix it.

**Live data.** CME real-time data is a separate TradingView subscription. Without it your chart and alerts are delayed.

## Read the chart

| Mark | Meaning |
|---|---|
| Arrow with bold `04` over `A 92` | Entry confirmed, grade A. Model 04, score 92 |
| Arrow with `04` over `B 84` | Entry confirmed, grade B |
| Small arrow with a model number | Entry confirmed, grade C |
| Small arrow on its own | Another entry in the same group. A stronger one nearby carries the text |
| `+3` after a model number | Three other entries confirmed close by on the same side |
| Red dot under price | Sellers were absorbed. Bigger means more effort for less result |
| Green dot above price | Buyers were absorbed |
| A number on a dot, `2.9K` | Estimated contracts absorbed **at a named level**. A dot without a number formed away from one, or right after a numbered dot |
| Amber diamond | Estimated exhaustion. One mark per run |
| Short red or green dash | Liquidity sweep or failed break at that price. Red: price went above and could not stay. Green: price went below and came back. It starts on the candle whose close confirmed it |
| Green box, `Absorbed ~1.9K` | Nearest level below price where heavy selling failed. The size is estimated contracts |
| Red box, `Absorbed ~1.9K` | Nearest level above price where heavy buying failed |
| `x2` after the size | It was absorbed again at the same level, after a gap of more than three bars |
| `abs` beside a target or stop | An absorption level sits at that same price |
| `HVN 2`, `HVN 3`, `ON POC` | More places where heavy volume traded: the next two peaks from the prior day, and the busiest overnight price |
| `lost` or `reclaimed` after a node | Price closed beyond it four times and is now below it, or above it |
| Dotted line, `QQQ 645` | The nearest round option strike above and below, converted to the futures price. SPY on ES, DIA on YM, GLD on gold |
| Amber box, `06 ▲ armed 82` | A setup is armed or retracing |
| Dashed amber box | Inverted fair value gap |
| `ENTRY`, `STOP`, `TP1` to `TP3` | Advisory plan for the latest entry that carries text, shown for 36 bars or until that entry is invalidated. Reference only |

Every confirmed entry keeps a mark on the bar that confirmed it, and that mark never moves. When entries bunch up, the text moves to the strongest one in the group, or to a live one if the strongest has already failed, so **a tidy old chart shows more of the best entries than you would have seen live**. Set **Group nearby entries** to 0 to label every entry. Alerts are never grouped.

**The compact dashboard, line by line**

| Line | Example | Meaning |
|---|---|---|
| 1 | `4H▲ 1H▲ 15M▼ 5M▲` | Structure on each timeframe |
| 2 | `Bullish expansion` | Market regime, a price and volume proxy |
| 3 | `London · >VWAP` | Session, and price above or below daily VWAP |
| 4 | `est. CVD▲ B85 S15` | Estimated CVD, buyer and seller strength out of 100 |
| 5 | `3/3 stuck at PREV HVN` | The three-step check while price is at a level. Away from one, the latest absorption or sweep, such as `Sellers absorbed 8b` |
| 6 | `Held 48% · at levels 5/12` | How often absorption levels held on this chart, then the count for those that formed at a named level |
| 7 | `01 LONG B 81` | Best current setup |
| 8 | `Confirmed 03:35` | Its status, New York time |

**The three-step check.** `1/3 at PDL` means price is at a level. `2/3 heavy at PDL` means heavy orders are hitting it. `3/3 stuck at PDL` means they are not moving price. `Went through PDL` means they did, so the level gave no reaction. Green is sellers stuck, red is buyers stuck. It is a place to look, not an entry.

**My levels.** In settings, type one level per line: a name, then the futures price, such as `Dark pool 26755`. Up to six. Prices far from the market are ignored, so one list can hold NQ and gold together. Paste the same list into the Scanner so both agree. Your levels count as key levels on past bars too, so clear the box before reading the Research strategy.

**How the absorption record is counted.** Each visit to a level is judged once. It held if price moved one ATR away before moving one ATR through. It broke if the opposite happened first. When one candle does both, it counts as broken. Broken levels leave the chart but stay in the count. Both distances are equal, so **about half is what chance gives**: 51% on random prices in testing. The at-levels count is usually small, so read it as a tally, not a rate. Levels you typed are left out of it, because they were not known on past bars. The record is information only. It never changes a score, a signal or an alert.

If nothing is happening, turn on **Diagnostics panel**. It shows what each model found, where candidates stopped, and why the engine is quiet.

## Phone alerts

1. Click **Alert** (or press Alt + A).
2. **Condition:** `APEX FLOW`, then **Any alert() function call**.
3. **Expiration:** the longest your plan allows. Put a reminder in your calendar to renew it.
4. **Notifications:** turn on **Notify in app**.
5. Create.

By default you get confirmed entries scoring 80 or more, plus invalidations. Location, sweep, absorption, **three steps met at a level**, exhaustion, trapped, developing and armed alerts are in the indicator's **Alerts** settings, off by default to keep your phone quiet.

**TradingView alerts remember the settings from the moment they were created.** After changing a setting, delete the alert and create it again.

## Discord alerts

1. In Discord: **Server settings → Integrations → Webhooks → New webhook**. Pick the channel and copy the URL. Treat it like a password.
2. In the indicator settings, set **Message format** to **Discord webhook JSON**.
3. Create an alert as above. Under **Notifications**, turn on **Webhook URL** and paste the Discord URL.

TradingView needs two-factor authentication on your account before it will send webhooks.

**Want both phone and Discord?** Create the phone alert first on `Mobile text`. Then switch the setting to Discord and create the second alert. Each keeps its own format.

## What arrives

**Phone** (from a test run on synthetic data):

```
BLACKLINE APEX FLOW

Instrument: YM
Session: Asia
Direction: LONG
Model: Trapped Trader Reversal
Technical Grade: B
Technical Score: 89/100

Market Context: Mixed · Balanced market
Liquidity: ORL swept
Order Flow: Estimated trapped sellers
Location: ORL
Confirmation: Bullish structure break
Execution: First retracement held

Suggested Entry: 45632
Structural Invalidation: 45584
Potential Target 1: 45637 SWING H
Potential Target 2: 46056 PVAH

Reason:
Concentrated sellers could not move price and are now offside. Buyers
confirmed control on the other side of their zone.

Strongest opposing argument:
Recent buyer absorption sits against this long

Status: Awaiting trader decision.
All risk information is advisory only.
ID YM-M04-L-260806-0150
```

The first target in that example is only 5 points away. It is still sent, because target distance has no say in a signal.

**Discord entry card** (the script builds this, nothing to paste):

```json
{
  "username": "BLACKLINE APEX FLOW",
  "embeds": [{
    "title": "YM LONG · Trapped Trader Reversal",
    "description": "Concentrated sellers could not move price and are now offside. Buyers confirmed control on the other side of their zone.",
    "color": 1096065,
    "fields": [
      {"name": "Grade", "value": "B · 89/100", "inline": true},
      {"name": "Session", "value": "Asia", "inline": true},
      {"name": "Market context", "value": "Mixed · Balanced market", "inline": true},
      {"name": "Liquidity", "value": "ORL swept", "inline": true},
      {"name": "Order flow", "value": "Estimated trapped sellers", "inline": true},
      {"name": "Confirmation", "value": "Bullish structure break", "inline": true},
      {"name": "Strongest opposing argument", "value": "Recent buyer absorption sits against this long", "inline": false},
      {"name": "Setup ID", "value": "YM-M04-L-260806-0150", "inline": false}
    ],
    "footer": {"text": "Awaiting trader decision. Risk information is advisory only. Order flow is estimated."}
  }]
}
```

**Template for your own TradingView alerts**, such as a price level. Paste it into the alert's Message box:

```json
{"username":"BLACKLINE APEX FLOW","embeds":[{"title":"{{ticker}} level alert","description":"Price {{close}} at {{timenow}}","color":16098596,"footer":{"text":"Awaiting trader decision."}}]}
```

## Which alerts to create on Essential

| Alert | Script | Covers |
|---|---|---|
| 1 | Scanner, Discord format | NQ, ES, YM and GC entries for the coalition channel |
| 2 | Scanner, Mobile format | The same four on your phone |
| 3 | Indicator on your main market | Invalidations and early-stage events |

TradingView pauses any alert that fires more than 15 times in 3 minutes. The Indicator groups minor events into one message per bar to stay well below that.

## Run the research strategy

1. Add it to a 5-minute chart and let it load.
2. Read **its own table**, not the Strategy Tester tab. TradingView's tester holds one position at a time. The table counts every signal, including ones that arrive during an open trade.
3. Set **Out-of-sample begins** before you look at anything. Tune only on data before that date.
4. Change **Results table** to view by model, session, regime or score.
5. Set commission and slippage to your real costs. The defaults are $4.50 round turn and 2 ticks per side.
