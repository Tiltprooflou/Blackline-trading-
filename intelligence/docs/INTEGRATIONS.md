# Integrations

Checked on **2026-12-25**. Prices move, and several below come from third parties because the vendor's own page was not reachable from where this was written. Confirm each at the vendor before you pay.

**Nothing in this list is connected yet.**

## Three levels

| | Level 1: manual | Level 2: connected | Level 3: institutional style |
|---|---|---|---|
| Bars | You read your TradingView chart | A licensed 5M feed posts to the desk | Trades and depth from the exchange feed |
| Order flow | None or Mode B estimate | Mode B estimate | Mode A, genuine bid and ask volume |
| Account | You log each trade | Same, confirmed by a CSV export | Same |
| Agents | Scheduled reports by code, Claude Code when you ask | The same, plus the council on qualified setups | Same, with evaluated prompts |
| New monthly cost | about $0 | about $200, more if CME non-display fees apply | $1,750 and up for data |
| Works today | yes | server side is ready, no feed adapter | no |

**Stay on Level 1 until a backtest and 30 or more shadow plans say Level 2 is worth paying for.** A backtest needs history, not a live feed, and history costs far less.

## TradingView: charts, scanner, alerts

- **Purpose.** Your chart, plus `tradingview/blackline_scanner.pine`, which draws the engine's levels and marks four of its models.
- **Permissions.** None on your brokerage.
- **Setup.** Open a 5-minute chart. Pine Editor, paste the file, Add to chart. For alerts: Create alert, condition "BLACKLINE", "Any alert() function call". One alert covers all four models.
- **Cost.** Essential is listed at about $14.95 a month, or $12.95 paid yearly ([source](https://dev.to/xqliu/tradingview-essential-vs-plus-vs-premium-which-plan-should-you-buy-in-2026-2mam), third party). CME data is delayed 10 minutes until you add real-time data, listed at [$7 a month](https://tradingview.com/cme) for non-professionals. [Another source](https://www.quantvps.com/blog/tradingview-pricing) says $9.95.
- **Limits of Essential.** [2 charts per tab, 5 indicators, 10,000 bars, 20 price and 20 technical alerts](https://chartwisehub.com/tradingview-alert-limits/). `request.footprint()` [needs Premium or Ultimate](https://blog.traderspost.io/article/pine-script-footprint-requests), so genuine order flow is not available on your plan.
- **The licence matters.** [TradingView's terms](https://in.tradingview.com/policies) license its data for display. Feeding it to software that makes trading decisions is a different use. That is why the engine refuses TradingView as a source, and why alerts are shown as text and never judged.
- **Checked how.** The scanner ran in PineTS, an independent Pine runtime, on synthetic NQ and GC bars. All 588 markers and every level compared matched the engine. **It has not been compiled in TradingView.** Repeat the check with `tradingview/check/`.
- **Failure recovery.** If it does not compile, give Claude Code the error line. If alerts stop, the desk is unaffected, because it never depended on them.

## TradingView alerts in the command center (optional)

- **Purpose.** Show your chart alerts beside the desk.
- **Setup.** Put the server behind a private HTTPS address, set `BLACKLINE_RELAY_TOKEN`, and use `https://YOUR-ADDRESS/relay/tradingview/YOUR-RELAY-TOKEN` as the webhook URL. [Webhooks need two-factor sign-in](https://www.tradingview.com/support/solutions/43000529348-how-to-configure-webhook-alerts/). They use [ports 80 or 443 and give up after 3 seconds](https://webhookrelay.com/blog/trading-view/).
- **Cost.** None beyond hosting. Sources disagree on which plans include webhooks, so check yours.
- **Limitations.** The token is in the address, because TradingView cannot send headers. Anyone with the address can post text, but only text.
- **Alternatives.** TradingView's own phone notifications, which are simpler.
- **Failure recovery.** Change the token and update the alert.

## Historical bars: Databento

- **Purpose.** The first real backtest.
- **Permissions.** An API key that can read data. No brokerage access.
- **Setup.** `pip install databento`, set `DATABENTO_API_KEY`, then `python tools/fetch_history.py NQ 2024-01-01 2026-12-01`. That prints the price and stops. Add `--buy` to download.
- **Cost.** [New accounts are offered $125 in historical credit](https://databento.com/pricing-preview), and CME history goes back to June 2010. The script shows the exact price before you spend anything.
- **Limitations.** Continuous contracts are back-adjusted at each roll. Distances are right, and old absolute prices are not.
- **Alternatives.** Any 5M CSV with time, open, high, low, close and volume that you may process by machine, including an export from your broker.
- **Failure recovery.** Bad files are refused with a reason. Run it again.

## Live bars

- **Purpose.** Moves the desk to Level 2.
- **Permissions.** Data only.
- **Setup.** Add the source's name to `data.licensed_sources` in `config/founder.yaml`, then post each closed bar for all markets together:

```bash
curl -X POST http://127.0.0.1:8787/ingest/bars -H 'X-Blackline: 1' -H 'Content-Type: application/json' -d '{
  "source": "my-feed",
  "markets": {"NQ": [{"time": "2027-01-05T10:00:00-05:00", "open": 25000, "high": 25010, "low": 24990, "close": 25005, "volume": 4200}]}}'
```

- **Cost.** Databento lists live CME plans at [$199, $1,750 and $4,500 a month](https://databento.com/blog/updates-to-subscription-pricing) from June 22, 2026. Broker feeds can cost less: Rithmic is listed at [$25 a month](https://www.ironbeam.com/knowledge-base/rithmic-market-data-fees/). CME may also charge for **non-display use**, meaning a program reads the data instead of you. Traders report [$290 to $427 a month](https://blog.pickmytrade.io/cme-ila-fee-explained-why-it-costs-290-427-mo.md) for this. CME has published a [new fee list for January 2027](https://www.cmegroup.com/market-data/files/january-2027-market-data-fee-list.pdf).
- **Ask the vendor in writing.** "Does a private program that analyses bars for my own manual trading count as non-display use, and what will I pay in total?"
- **Limitations.** The adapter from a vendor to this endpoint is **not built**, because it depends on which vendor you choose.
- **Alternatives.** Save a CSV and run `blackline bars NQ file.csv --source my-feed`.
- **Failure recovery.** Bars older than two minutes suspend that market. It resumes when fresh bars arrive.

## Your account

- **Purpose.** Know what you have won and lost today and this week.
- **Setup.** Nothing is connected, because you chose to log trades yourself. Set your size with `blackline account 25000`. Log each trade on the Floor page or with `blackline trade`.
- **Permissions.** None needed. The system asks for no broker or firm login.
- **Optional check.** Export your closed trades from your platform and run `blackline import trades.csv --map map.yaml --tz America/Chicago`. Trades you already logged are confirmed with the broker's prices and costs, and nothing counts twice. The map pairs our field names with your file's headers:

```yaml
symbol: Contract
side: B/S
qty: Qty
entry_time: Entry Time
exit_time: Exit Time
entry: Entry Price
exit: Exit Price
commission: Commission
```

- **Cost.** None.
- **Limitations.** A trade you do not log is not counted. Open profit and loss is not seen.
- **Failure recovery.** Correct a slip with `--fix ID`, or remove a trade with `blackline undo`. The audit record keeps both versions.

## Phone alerts: Discord

- **Purpose.** QUALIFIED plans, open conflicts, feed failures and risk limits on your phone.
- **Permissions.** One webhook to one private channel. It cannot read anything.
- **Setup.** In a private channel: Edit channel, Integrations, Webhooks, New webhook. Put the address in `BLACKLINE_DISCORD_WEBHOOK`. Use a server your members cannot see.
- **Cost.** Free.
- **Limitations.** Alerts contain your plans. Delivery is not guaranteed, so never treat silence as safety.
- **Alternatives.** Any service that accepts the same JSON message.
- **Failure recovery.** Failed alerts are sent again on the next cycle. If the address leaks, delete the webhook and make a new one.

## Economic calendar and releases

- **Purpose.** Event blackouts and ORACLE's outlook.
- **Permissions.** None. The sources are public.
- **Setup.** `config/events.yaml` holds the [FOMC](https://www.federalreserve.gov/newsevents/pressreleases/monetary20261112a.htm) and [BLS](https://www.bls.gov/schedule/2027/) dates I could confirm. It is not complete. Add the rest with `blackline calendar add`, and confirm each day. Holiday hours are at [cmegroup.com](https://www.cmegroup.com/trading-hours.html).
- **Cost.** Free.
- **Limitations.** Scheduled events only. No live news feed. A FRED loader is not built.
- **Failure recovery.** An unreviewed day has status UNKNOWN, which blocks entries.

## Claude

- **Purpose.** The thirteen agents.
- **Permissions.** Read files and run `blackline`. ORACLE and SENTINEL can also read the web.
- **Setup.** Claude Code from this folder needs nothing more. For the automatic council, see the README, then set `enabled: true` in `config/agents.yaml`.
- **Cost.** Claude Code uses your existing plan. For the API, I estimate **$0.28 to $0.50 a round** at $4 per million input tokens and $20 per million output, for seven calls. That is arithmetic, not a measurement. The cap is six rounds a day, and each round's real cost goes in the log.
- **Limitations.** The model in the config needs 30-day data retention on your Claude organization. No live call has been made, and nobody has measured how well these prompts behave.
- **Alternatives.** Leave it off. Every rule works without it.
- **Failure recovery.** A failed or slow call counts as a missing report, which holds the trade.

## Storage and hosting

- **Purpose.** Keep the record, and reach the desk from your phone.
- **Setup.** SQLite files in `var/`. Back that folder up daily. For your phone, use a private network or a private host with HTTPS, and set `BLACKLINE_TOKEN`. Do not put this on the public Blackline website.
- **Cost.** Free on your computer.
- **Alternatives.** PostgreSQL once more than one process must write.
- **Failure recovery.** Restore the folder, then run `blackline verify`.
