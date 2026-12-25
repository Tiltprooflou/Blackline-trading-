# What I would challenge in the plan

These are the points where the brief is incomplete, contradicts itself, or meets a fact that changes the design. Each says what I did and what you need to decide.

## Decide these first

**1. There is no cap per trade.** The brief limits the day to $450 but allows one trade to lose all of it. I set **$150 per trade**, which matches three trades a session. Your call: keep it, change it, or set it to `null` in `config/founder.yaml`.

**2. This repository is public.** Your limits, journal and account rules do not belong here. Git ignores the private files, but one mistake would publish them. Make the repository private, or move `intelligence/` to its own private one. It also should not run beside your members' website.

**3. Full-size contracts do not fit a $450 day.** From December 1 to 24, 2026, ES moved about 131 points a day on average and gold about $95 an ounce (18 sessions, daily bars from FMP). A stop at 5% of that range costs about $327 on one ES or $33 on one MES, and about $478 on one GC or $48 on one MGC. I set the baseline for minis to zero, so FORTRESS proposes micros.

**4. $3,000 a month needs 22.2R.** At a 90% profit split you must make $3,333 gross. At $150 a trade that is 22.2 times your risk, every month, after costs. With 45% winners averaging 1.8R it takes about 103 trades. With 35% winners at 1.8R it never happens. Nobody knows your real numbers yet, so treat the milestone as a result to measure and not a target to trade toward. The risk engine cannot see it. The 90% is my assumption, so replace it with your firm's figure.

**5. Your firm's rules decide what is allowed.** Firms differ on automation, news trading, drawdown type and closing time. FORTRESS rejects everything until you enter the rules yourself and date them.

## Timing

**6. In winter your Asia entry window opens an hour after Tokyo.** [Tokyo's cash market opens at 9:00 in Japan](https://www.tradinghours.com/markets/jpx/hours), which is 20:00 ET in summer and **19:00 ET in winter**. Your 20:00 start matches only the summer. I kept your times and the briefing shows the Tokyo open. Test 19:00 against 20:00 before you change it.

**7. 10:00 is when several US reports come out.** Your New York entries begin at that minute. The event clock blocks from 15 minutes before a high-impact event until 10 minutes after, so some days your window really starts at 10:10.

**8. Asia and the next New York session share one daily loss.** The futures trade date runs from 18:00 to 17:00 ET. A $300 loss in Asia leaves $150 for New York. The engine enforces this.

## Evidence

**9. Eight models, four markets and two sessions make 64 strategies.** Test that many with no real edge and a few will look excellent by luck. The research book counts every variant and raises the bar. One test needs a t-statistic of 1.64, and 64 tests need 3.16. **Start with one or two models in one market.**

**10. The score counts some evidence twice.** Structure, displacement and order flow all come from the same candles. I cap candle-based order flow at half marks, so your current data can earn 95 at most. The score is a checklist. It says nothing about the chance of winning until real results are compared with it.

**11. Few setups reach 80, and A+ is almost out of reach.** In 180 days of random data there were 456 valid setups. None reached 80, and the best was 78. Real markets may differ. If you get few alerts, do not lower the bar to get more. Compare score with outcome first. Because an engine A+ is so rare, "stop after an A+ winner" also applies to trades you tag A+ yourself.

**12. The default stops may be too tight.** The minimum is 0.40 of a normal 5M bar's range, so ordinary noise can reach it. REAPER objects under 0.75. This is the first experiment for EVOLVE: E-001, 0.40 against 0.75.

**13. More agents do not mean more evidence.** Thirteen agents reading the same chart will agree for the same reason. So there is no vote, reports are written blind, and REAPER commits to a view before it sees the plan.

**14. NQ, ES and YM are close to one bet.** The engine counts index positions together and refuses opposite sides.

## Cost and data

**15. TradingView cannot feed the engine.** Its data is licensed for display. The scanner works on your chart, and the engine needs its own licensed source.

**16. A live feed can cost more than its price.** CME may add a fee when a program reads the data. Ask before you subscribe. [INTEGRATIONS.md](INTEGRATIONS.md) has the question to send.

**17. Two of your rules disagree.** The brief allows three trades a session. A lesson on your member website teaches at most two a day. I used the brief. If you hold members to two, decide whether the same applies to you.

## Known limits of what I built

- **No real-market result exists.** On random data the simulator finds nothing, as it should: 5,558 trades, 31.3% winners, -0.03R each, t-statistic -1.2. That only shows the simulator does not invent an edge.
- One account at a time.
- A market entry is valid for one 5M bar. If the desk or you are slower, the plan expires.
- Account snapshots are typed by hand and last five minutes.
- Only scheduled events are known. There is no news feed.
- Volume profile and gold's drivers are partial: the profile is estimated from candles, and yields and the dollar are not connected.
- The agents' prompts have passed structure checks. How well they reason has not been measured.
