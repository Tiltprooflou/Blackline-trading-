"""What each agent does when the operating system wakes it. One function per job in config/os.yaml.

A job reads through its Kit, which holds only what the agent was granted, and returns a Note or None.
Everything here is plain code: the same facts always give the same report."""
from __future__ import annotations

from datetime import timedelta

from .clock import trade_date
from .contracts import specs_age_days
from .desk import briefing
from .journal import discipline, performance
from .kernel import LABEL, Kit, Note

HANDLERS: dict = {}


def job(name: str):
    def keep(fn):
        HANDLERS[name] = fn
        return fn
    return keep


some = lambda n, one, many=None: f"{n} {one if n == 1 else many or one + 's'}"
money = lambda x: f"{'-' if x < 0 else '+'}${abs(x):,.2f}"
hhmm = lambda t: f"{t:%H:%M}"
NO_BARS = Note("No bars are stored, so there is nothing to read", ["Connect a licensed source first: docs/INTEGRATIONS.md."])


# ---- ATLAS -------------------------------------------------------------------------------------------
@job("atlas.prep")
def prep(k: Kit):
    name, start = k.coming()
    todo = k.needs()
    block = [x["text"] for x in todo if x["blocks"]]
    if block:
        k.alert(f"prep:{k.day}:{name}", f"BEFORE {LABEL[name].upper()} (entries from {hhmm(start)} ET): " + "; ".join(block) + ".")
    return Note(f"{LABEL[name]}: {some(len(block), 'thing')} must be done before {hhmm(start)}" if block else f"{LABEL[name]}: nothing blocks you from {hhmm(start)}",
                [f"{'Blocks entries' if x['blocks'] else 'Worth doing'}: {x['text']}. {x['how']}" for x in todo])


@job("atlas.briefing")
def brief(k: Kit):
    r = k.cycle()
    mail = [f"{m['agent']}: {m['headline']}" for m in k.inbox(4) if m["agent"] != "ATLAS"]
    return Note(f"{LABEL.get(r['session'], 'Desk')} briefing: floor state {r['floor_state']}, events {r['events']['level']}", briefing(r, k.cfg).splitlines() + (["From the team:"] + mail if mail else []) + k.trouble())


@job("atlas.cycle")
def cycle(k: Kit):
    """Speaks up only for a setup that is still alive. SCOUT lists the rejected ones after the session."""
    alive = [d for d in k.cycle()["new"] if d["state"] != "REJECTED"]
    if alive:
        return Note(", ".join(f"{d['symbol']} {d['plan']['direction']} {d['plan']['model']} is {d['state']}" for d in alive), [f"{d['id']}: {x}" for d in alive for x in d["reasons"]])


@job("atlas.watch")
def watch(k: Kit):
    """New bars wake the desk, so when bars stop nothing else would notice."""
    late, was = k.expire("The entry window for this plan has passed and no new bar arrived. Do not chase it.", only_late=True), k.last().get("bad", [])
    health = k.health() if k.in_session() else None
    bad = sorted(m for m, h in health.items() if not h["ok"]) if health else was
    if bad == was and not late:
        return None
    if new := [m for m in bad if m not in was]:
        k.alert(f"feed:{k.now:%Y%m%d%H%M}", f"DATA: bars stopped for {', '.join(new)}. Do not rely on any plan there until they are back.")
    return Note(f"Bars stopped for {', '.join(bad)}" if bad and bad != was else "All bars are arriving again" if was and not bad else f"{some(len(late), 'plan')} expired",
                [f"{m}: {'; '.join(health[m]['problems'])}" for m in bad if health] + [f"{x} expired" for x in late], {"bad": bad})


@job("atlas.expire")
def expire(k: Kit):
    gone = k.expire("The session has ended.")
    return Note(f"{some(len(gone), 'open plan')} expired with the session", gone) if gone else None


@job("atlas.close")
def close(k: Kit):
    name, mail = k.ended(), {m["job"]: m for m in k.inbox(3)}
    lines = [f"{m['agent']}: {m['headline']}" for m in mail.values()]
    return Note(f"{LABEL[name]} is closed. " + (mail["echo.session"]["headline"] if "echo.session" in mail else "ECHO sent no tally"), lines + k.trouble())


# ---- ORACLE and SENTINEL ------------------------------------------------------------------------------
event = lambda e: f"{e['at']:%a %H:%M} ET, {e['name']} ({e['impact']})"


@job("oracle.outlook")
def outlook(k: Kit):
    have = k.outlooks()
    gone = [m for m in k.cfg.instruments if m not in have]
    ahead = [event(e) for e in k.events(24)]
    return Note(f"No reviewed outlook today for {', '.join(gone)}" if gone else "A reviewed outlook is on file for every market",
                [f"{m}: {o['bias']}. {o['why']} Wrong if: {o['invalidation']}" for m, o in have.items()] + ([f"Next 24 hours: {'; '.join(ahead)}"] if ahead else ["No event on file in the next 24 hours."])
                + (["I read no news by myself. Ask ORACLE in Claude Code for a draft, then record yours with `blackline outlook`. Without one the setup score loses its fundamental points."] if gone else []))


@job("oracle.release")
def release(k: Kit):
    out = k.events(0, back=0.25)
    if out:
        return Note(f"{out[-1]['name']} came out at {hhmm(out[-1]['at'])}", ["Read the figure at its source. If it breaks your outlook, record a new one: the old one still counts until you do."] + [event(e) for e in out])


@job("sentinel.calendar")
def calendar(k: Kit):
    ahead = [event(e) for e in k.events(24)]
    return Note(f"The calendar for {k.day:%a %b} {k.day.day} is reviewed" if k.reviewed() else f"The calendar for {k.day:%a %b} {k.day.day} is not reviewed, so entries stay blocked", ahead or ["No event on file in the next 24 hours. The file is not complete: check bls.gov, bea.gov and federalreserve.gov."])


@job("sentinel.release")
def releases(k: Kit):
    near = k.events(1.1)
    if near:
        return Note(f"{near[0]['name']} at {hhmm(near[0]['at'])} ET", [event(e) for e in near] + k.status()["reasons"])


@job("sentinel.watch")
def status(k: Kit):
    s, was = k.status(), k.last().get("level")
    if s["level"] == was:
        return None
    if k.in_session() and was and (s["blocks_entries"] or was in ("ORANGE", "RED", "UNKNOWN")):
        k.alert(f"events:{k.now:%Y%m%d%H%M}:{s['level']}", f"EVENTS {s['level']}: {'; '.join(s['reasons'])}. " + ("No new entries." if s["blocks_entries"] else "The block is over. Let conditions settle first."))
    return Note(f"Event status is {s['level']}" + (f", it was {was}" if was else ""), s["reasons"], {"level": s["level"]})


@job("sentinel.week")
def week_ahead(k: Kit):
    ahead = k.events(24 * 9)
    return Note(f"{some(len(ahead), 'event')} on file for the next nine days", [event(e) for e in ahead] + ["Add what is missing with `blackline calendar add`."])


# ---- COMPASS, SPECTRE, GHOST ------------------------------------------------------------------------------
@job("compass.peers")
def peers(k: Kit):
    if not k.feeds:
        return NO_BARS
    for m in k.feeds:
        if p := k.peers(m):
            moved = [f"{m} and {o}: correlation {c['last_6h']} over 6 hours, {c['last_5d']} over 5 days" for o, c in p["correlation"].items() if c["changed"]]
            return Note(f"{p['strongest']} is strongest since 18:00, {p['weakest']} weakest", [f"{x} {v:+.2f}%" for x, v in p["change_pct_trade_date"].items()] + (moved or ["No relationship has changed."]) + ["Not connected: " + ", ".join(p["missing"])], p)
    return Note("No related markets are connected, so there is nothing to compare")


@job("spectre.roadmap")
def roadmap(k: Kit):
    if not k.feeds:
        return NO_BARS
    lines, data = [], {}
    for m in k.feeds:
        p = k.packet(m)
        st, up, dn = p["structure"], p["liquidity_above"][:1], p["liquidity_below"][:1]
        far = lambda x: f"{x[0]['level']} {x[0]['price']:.10g} ({x[0]['distance_atr']} ATR)" if x else "nothing on record"
        lines.append(f"{m} {p['price']:.10g}: 4H {st['4H']}, 1H {st['1H']}, 15M {st['15M']}. Above: {far(up)}. Below: {far(dn)}. {p['regime']['label'].capitalize()}.")
        data[m] = {"price": p["price"], "structure": st, "above": p["liquidity_above"][:3], "below": p["liquidity_below"][:3]}
    lean = {d: [m for m, x in data.items() if [x["structure"][t] for t in ("4H", "1H", "15M")].count(d) >= 2] for d in ("long", "short")}
    return Note("; ".join(f"{', '.join(v)} lean{'s' if len(v) == 1 else ''} {d}" for d, v in lean.items() if v) or "No market has a clear lean", lines, data)


@job("ghost.volume")
def volume(k: Kit):
    if not k.feeds:
        return NO_BARS
    f = {m: k.packet(m)["order_flow"] for m in k.feeds}
    thin = [m for m, x in f.items() if x["volume_vs_time_of_day"] < 0.5]
    return Note(f"Volume is thin in {', '.join(thin)}" if thin else "Volume is normal or better for the time of day", [f"{m}: {x['volume_vs_time_of_day']:.2f}x normal, net pressure {x['net_delta_share_30min']:+.2f} over 30 minutes. {x['label']}" for m, x in f.items()], f)


# ---- SCOUT and REAPER ------------------------------------------------------------------------------------
result = lambda o: "still open" if o is None else "never filled" if o["r"] is None else f"{o['r']:+.2f}R on paper"


@job("scout.session")
def session(k: Kit):
    k.settle()
    p = k.plans(k.ended())
    good = sum(d["qualified"] for d in p.values())
    return Note(f"{some(len(p), 'setup')} in the {LABEL[k.ended()]} session, {good} qualified", [f"{i}: {d['state']}, {result(d['outcome'])}. {d['reasons'][0]}" for i, d in p.items()] or ["A quiet session is a normal result."], {"setups": len(p), "qualified": good})


@job("reaper.review")
def review(k: Kit):
    """Were the day's objections right? Compared with what each setup would have done."""
    p = [(i, d) for i, d in k.plans(k.ended()).items() if d["outcome"] and d["outcome"]["r"] is not None]
    against = [(i, d) for i, d in p if any(c["id"].startswith("REAPER") for c in d["conflicts"])]
    right = sum(d["outcome"]["r"] <= 0 for _, d in against)
    return Note(f"I objected to {len(against)} of {some(len(p), 'settled setup')}. {right} of those lost" if against else f"I had no standing objection to {some(len(p), 'settled setup')}" if p else "No setup has settled yet, so there is nothing to compare",
                [f"{i}: {result(d['outcome'])}" for i, d in against] + (["One session proves nothing. QUANT keeps the long count."] if against else []))


# ---- FORTRESS -----------------------------------------------------------------------------------------
def limits(r: dict) -> list[str]:
    n = r["session_limit"] - r["session_trades"]
    return ([f"STOP: {x}" for x in r["stops"]] + [f"Watch: {x}" for x in r["alerts"]] + [f"Today {money(r['day_pnl'])}, ${r['day_left']:,.2f} left. This week {money(r['week_pnl'])}, ${r['week_left']:,.2f} left.",
            f"The next trade may risk ${r['next_trade_max']:,.2f} at most, set by the {r['next_trade_max_by']}."] + ([f"{some(max(0, n), 'trade')} left this session."] if r["session"] else []) + [f"Open: {e['symbol']} {'long' if e['side'] == 1 else 'short'} {e['qty']}, no result logged yet." for e in r["open"]])


@job("fortress.limits")
@job("fortress.log")
def standing(k: Kit):
    r = k.risk()
    if r is None:
        return Note("No account size is set, so every trade is rejected", ["Set it with `blackline account 25000`, using your own number."])
    return Note("Trading is stopped: " + r["stops"][0] if r["stops"] else f"At most ${r['next_trade_max']:,.2f} on the next trade", limits(r))


@job("fortress.month")
def month(k: Kit):
    age, r = specs_age_days(k.now.date()), k.risk()
    lines = [f"Contract specifications were checked {age} days ago.", "Commissions are confirmed." if k.cfg.costs.confirmed else "Commissions are still assumed. Copy yours from a statement into config/founder.yaml."]
    return Note("Month end: check the account size, commissions and contract specifications", lines + ([f"Account size in force: ${r['size']:,.0f}. Set it again if your balance has moved."] if r else ["No account size is set."]))


# ---- TITAN --------------------------------------------------------------------------------------------
@job("titan.readiness")
def ready(k: Kit):
    r = k.ready()
    if r is None:
        return Note("You have not answered the readiness check", ["It takes a minute: `blackline readiness --sleep 7 --stress 2 --plan-written --calendar-reviewed`."])
    return Note(f"Readiness: {r['status'].lower()}", r["flags"] + [r["suggestion"]])


@job("titan.loss")
def loss(k: Kit):
    done = sorted(k.trades(), key=lambda t: t.exit_time)
    if not done or done[-1].pnl >= 0:
        return None
    until = done[-1].exit_time.astimezone(k.now.tzinfo) + timedelta(minutes=k.cfg.risk.cooldown_after_loss_min)
    if until <= k.now:
        return None
    k.alert(f"cooldown:{done[-1].id}", f"COOLDOWN until {hhmm(until)} ET after a loss. The next trade may not be bigger than the last.")
    return Note(f"Cooldown until {hhmm(until)} ET", ["Step away from the screen. The next trade may not risk more than the last one."])


@job("titan.discipline")
def score(k: Kit):
    d = k.trades(k.ended())
    if not d:
        return Note(f"No trade logged in the {LABEL[k.ended()]} session", ["If you took one, log it now. The limits count only what is logged."])
    s = discipline(d, k.cfg)
    return Note(f"Process score {s['score']} {s['grade']} over {some(len(d), 'trade')}", [f"One improvement: {s['one_improvement']}"] + [f"{t['trade']}: {t['process_score']}, {'; '.join(t['deviations']) or 'no deviation'}" for t in s["trades"]] + [f"Repeated: {x}" for x in s["escalate_to_fortress"]])


@job("titan.week")
def habits(k: Kit):
    d = k.trades(since=k.period - timedelta(days=7))
    if not d:
        return Note("No trade logged last week")
    days = {}
    for t in d: days.setdefault(trade_date(t.exit_time), []).append(t)
    s = {day: discipline(ts, k.cfg) for day, ts in sorted(days.items())}
    worst = min(s.values(), key=lambda x: x["score"])
    return Note(f"Average process score {sum(x['score'] for x in s.values()) / len(s):.0f} over {some(len(s), 'trading day')}", [f"{day:%a %b} {day.day}: {x['score']} {x['grade']}" for day, x in s.items()] + [f"One change for this week: {worst['one_improvement']}"])


# ---- ECHO ----------------------------------------------------------------------------------------------
def tally(ts) -> str:
    return f"{some(len(ts), 'trade')} logged, {money(sum(t.pnl for t in ts))} after costs" if ts else "No trade logged"


row = lambda t: f"{t.id}: {t.symbol} {'long' if t.side == 1 else 'short'} {t.qty}, {money(t.pnl)}" + ("" if t.r is None else f", {t.r:+.2f}R")


@job("echo.session")
def session_tally(k: Kit):
    ts = k.trades(k.ended())
    return Note(tally(ts), [row(t) for t in ts])


@job("echo.day")
def day_tally(k: Kit):
    ts = k.trades()
    return Note(f"{k.period:%A}: {tally(ts).lower()}", [row(t) for t in ts] + [f"{sum(t.source == 'broker' for t in ts)} of {len(ts)} confirmed by a broker export."] * bool(ts))


@job("echo.week")
def week_tally(k: Kit):
    ts = k.trades(since=k.period - timedelta(days=k.period.weekday()))
    if not ts:
        return Note("This week: no trade logged")
    p = performance(ts, k.cfg)
    o = p["overall"]
    return Note(f"This week: {tally(ts)}", [f"{d}: {money(x)}" for d, x in p["daily"].items()] + ([f"Win rate {o['win_rate']:.0%}, expectancy {o['expectancy_r']:+.2f}R. {o['sample'].capitalize()}."] if o.get("trades") else []))


@job("echo.month")
def month_tally(k: Kit):
    ts = k.trades(since=k.period.replace(day=1))
    goal = k.cfg.milestone.monthly_payout_usd
    return Note(f"{k.period:%B}: {tally(ts)}", [f"Your payout goal is ${goal:,.0f} a month. It is a goal for the business, not a quota, and no limit depends on it.", "Record a payout with `blackline milestone --payout`."])


# ---- QUANT and EVOLVE ------------------------------------------------------------------------------------
@job("quant.week")
def evidence(k: Kit):
    s = k.shadow()
    if not s["resolved"]:
        return Note("No setup has settled on paper yet")
    say = lambda n, m: f"{n}: {m['trades']} setups, {m['expectancy_r']:+.2f}R on average" + ("" if m["trades"] >= 30 else ", too few to judge")
    return Note(f"{some(s['resolved'], 'setup')} settled on paper", ["Hypothetical results, after slippage and before commission."] + [say(n, m) for g in ("by_decision", "by_model") for n, m in s[g].items()], {"resolved": s["resolved"], "by_variant": s["by_variant"], "by_model": s["by_model"]})


@job("evolve.week")
def improve(k: Kit):
    """Names at most one thing worth testing. It cannot change anything."""
    q = next((m["data"] for m in k.inbox(24) if m["job"] == "quant.week"), None) or k.shadow()
    base = q.get("by_variant", {}).get("as planned")
    if not base or base["trades"] < 30:
        return Note("No proposal: not enough evidence", [f"{base['trades'] if base else 0} of the 30 settled setups needed before anything can be compared."])
    better = {n: m for n, m in q["by_variant"].items() if n != "as planned" and m["trades"] >= 30 and m["expectancy_r_90ci"] and m["expectancy_r_90ci"][0] > base["expectancy_r"]}
    if not better:
        return Note("No proposal: nothing beats the current rules by more than chance")
    n = max(better, key=lambda x: better[x]["expectancy_r"])
    return Note(f"Worth testing: {n}", [f"{better[n]['expectancy_r']:+.2f}R against {base['expectancy_r']:+.2f}R as planned, on paper.", "Next step: QUANT tests it on sealed data. Nothing changes until you change it."])
