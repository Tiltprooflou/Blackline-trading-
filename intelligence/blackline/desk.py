"""The trading floor: one cycle from bars to a decision. SCOUT, SPECTRE, GHOST, COMPASS, SENTINEL,
REAPER and FORTRESS run here as code. Language models can add reports but cannot remove a block."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta

import numpy as np

from . import regime as rg
from .clock import cash_opens, ny, session_at, trade_date
from .config import Founder, Scoring, raw
from .contracts import front_month, spec
from .council import NEXT, SEVERITY, Report, Round, Statement, advance, decide
from .data import check
from .events import EventStatus, classify, next_clear
from .features import Ctx, smt
from .ledger import Ledger
from .risk import Account, Decision, Proposal, evaluate, monitor
from .scoring import score
from .setups import MODELS, Candidate, detect
from .shadow import Shadow

SIDE = {1: "long", -1: "short", 0: "neutral"}


@dataclass
class Feed:
    """Bars for one market plus where they came from."""
    ctx: Ctx
    source: str

    def health(self, now: datetime, cfg: Founder, replay: bool) -> dict:
        q = check(self.ctx.df)
        last = self.ctx.t[-1].to_pydatetime() + timedelta(minutes=5)
        age = (ny(now) - last).total_seconds()
        problems = list(q.errors)
        if not -5 <= age <= cfg.data.max_bar_age_sec:
            problems.append(f"last bar closed {age:.0f}s ago (limit {cfg.data.max_bar_age_sec}s)")
        if not replay and self.source not in cfg.data.licensed_sources:
            problems.append(f"'{self.source}' is not in data.licensed_sources")
        return {"source": self.source, "last_bar_close": last.isoformat(), "age_sec": round(age), "bars": q.bars, "ok": not problems, "problems": problems, "warnings": q.warnings}


# ---- facts the founder records, read back from the ledger --------------------------------------
def calendar_confirmed(led: Ledger) -> set[date]:
    return {date.fromisoformat(r["payload"]["trade_date"]) for r in led.records("calendar.confirmed")}


def added_events(led: Ledger) -> list[dict]:
    return [r["payload"] for r in led.records("event.added")]


def disruption(led: Ledger) -> str | None:
    last = next(iter(led.records("disruption", limit=1)), None)
    return last["payload"]["text"] or None if last else None


def fundamental(led: Ledger, d: date) -> dict:
    out = {}
    for r in led.records("fundamental"):
        if r["payload"]["trade_date"] == d.isoformat():
            out[r["payload"]["market"]] = r["payload"]
    return out


def event_status(led: Ledger, cfg: Founder, now: datetime) -> EventStatus:
    return classify(now, cfg, calendar_confirmed=calendar_confirmed(led), extra=added_events(led), disruption=disruption(led))


# ---- evidence ---------------------------------------------------------------------------------
def intermarket(feeds: dict[str, Feed], market: str, i: int, side: int | None = None) -> dict | None:
    """Index peers only. Gold needs yields and the dollar, which are reported as missing."""
    me = feeds[market].ctx
    peers = {k: f.ctx for k, f in feeds.items() if k != market and spec(k).group == spec(market).group and f.ctx.t[-1] == me.t[i]}
    if not peers:
        return None
    rets = lambda x, n: np.diff(np.log(x.c[-n:]))
    corr = {}
    for k, p in peers.items():
        a, b = min(73, me.n, p.n), min(1381, me.n, p.n)
        now_, base = (float(np.corrcoef(rets(me, n), rets(p, n))[0, 1]) if n > 20 else None for n in (a, b))
        corr[k] = {"last_6h": None if now_ is None else round(now_, 2), "last_5d": None if base is None else round(base, 2),
                   "changed": bool(now_ is not None and base is not None and abs(now_ - base) > 0.3)}
    trends = {k: int(p.htf[15]["trend_at"][-1]) for k, p in peers.items()}
    div = {k: smt(me, p, i, p.n - 1) for k, p in peers.items()}
    chg = {k: round(float(100 * (x.c[-1] / x.o[np.argmax(x.day == x.day[-1])] - 1)), 2) for k, x in {market: me, **peers}.items()}
    out = {"correlation": corr, "peer_trend_15M": {k: SIDE[v] for k, v in trends.items()}, "change_pct_trade_date": chg,
           "strongest": max(chg, key=chg.get), "weakest": min(chg, key=chg.get), "total": len(peers),
           "missing": ["Treasury yields", "US Dollar Index", "VIX", "Russell 2000", "market breadth"]}
    if side:
        out |= {"agree": sum(v == side for v in trends.values()), "smt": side if side in div.values() else (-side if -side in div.values() else 0)}
    return out


def packet(feeds: dict[str, Feed], market: str, reg: dict, ev: EventStatus, fund: dict, now: datetime) -> dict:
    """Everything an agent may use about the market, with no opinion and no proposed trade in it."""
    x = feeds[market].ctx
    i = x.n - 1
    near = lambda side: [{"level": n, "price": p, "distance_atr": round(abs(p - x.c[i]) / x.atr[i], 1)} for p, n in x.opposing_levels(i, side, x.c[i])[:5]]
    zones = [{"type": ("iFVG " if inv is not None else "FVG ") + ("support" if (z.side if inv is None else -z.side) == 1 else "resistance"), "from": z.bot, "to": z.top,
              "age_bars": i - z.born} for z, inv in x.zones_at(i, 48)][:6]
    sw = {SIDE[s]: x.recent_sweep(i, s) for s in (1, -1)}
    return {
        "market": market, "time_et": ny(now).isoformat(timespec="minutes"), "price": float(x.c[i]), "atr_5m": round(float(x.atr[i]), 2),
        "structure": {k: SIDE[int(x.htf[tf]["trend_at"][i])] for k, tf in (("4H", 240), ("1H", 60), ("15M", 15))} | {"5M": SIDE[int(x.s5["trend"][i])]},
        "liquidity_above": near(1), "liquidity_below": near(-1), "gaps_5M": zones,
        "recent_sweeps": {k: v and {"level": v["level"], "bars_ago": i - v["bar"], "extreme": v["extreme"]} for k, v in sw.items()},
        "day_range_quartiles": x.quartiles(i), "position_in_day_range": round(float(x.day_pos[i]), 2),
        "vwap": round(float(x.vwap[i]), 2), "volume_profile": x.profile(i),
        "order_flow": {"mode": x.flow_mode, "label": "genuine bid/ask volume" if x.flow_mode == "A" else "APPROXIMATION from candles, not bid/ask data",
                       "net_delta_share_30min": round(float(x.delta6[i]), 2), "volume_vs_time_of_day": round(float(x.rel_vol[i]), 2),
                       "absorption_last_30min": [SIDE[int(s)] for s in x.absorb[max(0, i - 5):i + 1] if s]},
        "regime": rg.describe(reg, i), "intermarket": intermarket(feeds, market, i), "events": ev.as_dict(),
        "fundamental": fund.get(market) or "unavailable: no reviewed outlook recorded today", "feed": feeds[market].source}


# ---- engine reports ----------------------------------------------------------------------------
S = lambda kind, text, src: Statement(kind=kind, text=text, source=src)


def spectre(p: dict, c: Candidate) -> Report:
    st = p["structure"]
    votes = [st["4H"], st["1H"], st["15M"]]
    lean = "long" if votes.count("long") >= 2 else "short" if votes.count("short") >= 2 else "neutral"
    d = SIDE[c.side]
    sup = [S("fact", f"{k} structure is {v}", f"structure.{k}") for k, v in st.items() if v == d]
    con = [S("fact", f"{k} structure is {v}", f"structure.{k}") for k, v in st.items() if v not in (d, "neutral")]
    return Report(agent="SPECTRE", direction=lean, evidence_confidence="high" if votes.count(lean) == 3 else "medium", supporting=sup, contradicting=con, data_freshness=p["time_et"],
                  invalidation=[f"4H, 1H and 15M structure no longer lean {lean}"], recommendation="support" if lean == d else "wait" if lean == "neutral" else "oppose",
                  objection="none" if lean != ("short" if c.side == 1 else "long") else "significant", summary=f"4H {st['4H']}, 1H {st['1H']}, 15M {st['15M']}, 5M {st['5M']}")


def ghost(p: dict, c: Candidate) -> Report:
    f, d = p["order_flow"], SIDE[c.side]
    x = f["net_delta_share_30min"]
    lean = "long" if x > 0.1 else "short" if x < -0.1 else "neutral"
    kind = "fact" if f["mode"] == "A" else "assumption"
    s = [S(kind, f"Net delta share over 30 minutes is {x}", "order_flow.net_delta_share_30min")]
    ab = [S(kind, f"Absorption favoring {a}s", "order_flow.absorption_last_30min") for a in f["absorption_last_30min"]]
    good = (s if lean == d else []) + [a for a, z in zip(ab, f["absorption_last_30min"]) if z == d]
    bad = (s if lean not in (d, "neutral") else []) + [a for a, z in zip(ab, f["absorption_last_30min"]) if z != d]
    thin = f["volume_vs_time_of_day"] < 0.5
    # A candle approximation is never strong enough to oppose a trade on its own.
    return Report(agent="GHOST", direction=lean if f["mode"] == "A" else "neutral", evidence_confidence="low" if f["mode"] == "B" else "medium", supporting=good, contradicting=bad,
                  data_freshness=p["time_et"], invalidation=["Net delta turns against the trade"], recommendation="support" if good and not bad else "wait",
                  objection="insufficient_evidence" if f["mode"] == "B" else "significant" if bad and not good else "none",
                  summary=f"Mode {f['mode']}: {f['label']}. Lean {lean}" + (", volume is thin" if thin else ""))


def compass(p: dict, c: Candidate, inter: dict | None) -> Report:
    if not inter:
        return Report(agent="COMPASS", direction="unavailable", evidence_confidence="none", supporting=[], contradicting=[S("unavailable", "No related market is connected", "intermarket")],
                      data_freshness="none", invalidation=[], recommendation="abstain", objection="insufficient_evidence", summary="No peer data")
    d, n, a = SIDE[c.side], inter["total"], inter["agree"]
    against = sum(v not in (d, "neutral") for v in inter["peer_trend_15M"].values())
    con = [S("fact", f"{k} 15M structure is {v}", f"intermarket.peer_trend_15M.{k}") for k, v in inter["peer_trend_15M"].items() if v not in (d, "neutral")]
    con += [S("observation", f"Correlation with {k} moved from {v['last_5d']} to {v['last_6h']}", f"intermarket.correlation.{k}") for k, v in inter["correlation"].items() if v["changed"]]
    con += [S("unavailable", x, "intermarket.missing") for x in inter["missing"]]
    sup = [S("fact", f"{k} 15M structure is {v}", f"intermarket.peer_trend_15M.{k}") for k, v in inter["peer_trend_15M"].items() if v == d]
    if inter["smt"] == c.side: sup.append(S("observation", "SMT divergence supports the trade", "intermarket.smt"))
    return Report(agent="COMPASS", direction=d if a == n else "neutral" if against < n else SIDE[-c.side], evidence_confidence="medium", supporting=sup, contradicting=con, data_freshness=p["time_et"],
                  invalidation=["The index peers break structure the other way"], recommendation="support" if a == n or inter["smt"] == c.side else "oppose" if against == n else "wait",
                  objection="significant" if against == n and inter["smt"] != c.side else "none", summary=f"{a} of {n} peers agree. Strongest {inter['strongest']}, weakest {inter['weakest']}")


def sentinel(p: dict, now: datetime) -> Report:
    e = p["events"]
    return Report(agent="SENTINEL", direction="neutral", evidence_confidence="medium", supporting=[], contradicting=[S("fact", r, "events") for r in e["reasons"] if e["level"] != "GREEN"],
                  data_freshness=ny(now).isoformat(timespec="minutes"), invalidation=["Any unscheduled event"], recommendation="wait" if e["blocks_entries"] else "support",
                  objection="none", summary=f"Event status {e['level']}. Scheduled events only: no live news feed is connected")


def oracle(p: dict, c: Candidate) -> Report:
    f = p["fundamental"]
    if not isinstance(f, dict):
        return Report(agent="ORACLE", direction="unavailable", evidence_confidence="none", supporting=[], contradicting=[S("unavailable", str(f), "fundamental")], data_freshness="none",
                      invalidation=[], recommendation="abstain", objection="insufficient_evidence", summary="No reviewed fundamental outlook today")
    b = f["bias"]
    return Report(agent="ORACLE", direction=b, evidence_confidence="low", supporting=[S("hypothesis", f["why"], "fundamental")] if b == SIDE[c.side] else [],
                  contradicting=[S("hypothesis", f["why"], "fundamental")] if b not in (SIDE[c.side], "neutral") else [], data_freshness=f["trade_date"], invalidation=[f.get("invalidation", "")],
                  recommendation="support" if b == SIDE[c.side] else "wait", objection="none", summary=f"Reviewed outlook: {b}")


def reaper_first_look(p: dict) -> dict:
    """Recorded before the plan is shown to REAPER."""
    r, st = p["regime"]["label"], p["structure"]
    lean = "long" if r == "bullish trend" else "short" if r == "bearish trend" else "neutral"
    return {"agent": "REAPER", "initial_direction": lean, "basis": f"regime {r}, 4H {st['4H']}, 1H {st['1H']}"}


def reaper(p: dict, c: Candidate, x: Ctx, first: dict) -> Report:
    i, s, atr = c.bar, c.side, x.atr[c.bar]
    con: list[tuple[str, str]] = []           # (level, text)
    add = lambda lv, t, src: con.append((lv, S("observation", t, src)))
    ext = (c.entry - x.ema20[i]) * s / atr
    if ext > 1.5: add("significant", f"Entry is late: {ext:.1f} ATR past the 20 EMA", "price")
    pos = x.day_pos[i] if s == 1 else 1 - x.day_pos[i]
    if pos > 0.75: add("significant", f"{'Buying the top' if s == 1 else 'Selling the bottom'} quarter of the day's range", "position_in_day_range")
    room = abs(c.entry - c.stop) / atr
    if room < 0.75: add("minor", f"The stop is {room:.1f} ATR away, less than one normal 5M bar, so ordinary noise can reach it", "plan.stop")
    st = p["structure"]
    if all(st[k] == SIDE[-s] for k in ("4H", "1H")): add("significant", f"4H and 1H structure are both {SIDE[-s]}", "structure")
    if first["initial_direction"] == SIDE[-s]: add("significant", f"REAPER's blind first look was {SIDE[-s]}", "first_look")
    for name, a in (x.levels_lo if s == 1 else x.levels_hi).items():
        gap = (c.stop - a[i]) * s
        if a[i] == a[i] and 0 <= gap <= 0.5 * atr:
            add("significant", f"The stop sits just in front of {name} at {a[i]:.10g}, where a sweep would take it first", "liquidity"); break
    if p["regime"]["label"] == "low-liquidity": add("significant", "Volume is far below normal for this time of day", "regime")
    if p["regime"]["label"] not in MODELS[c.model].regimes: add("minor", f"{c.model} is not expected to suit a {p['regime']['label']} market", "regime")
    n = p["events"]["next_event"]
    if n and n["minutes"] < 30 and n["impact"] in ("high", "medium"): add("significant", f"{n['name']} in {n['minutes']:.0f} minutes, inside the trade's likely life", "events")
    if c.target_basis.endswith("on record"): add("minor", "The target is a multiple of risk, not a level", "plan.target")
    sig = [t for lv, t in con if lv == "significant"]
    lv = "critical" if len(sig) >= 3 else "significant" if sig else "minor" if con else "none"
    return Report(agent="REAPER", direction=first["initial_direction"], evidence_confidence="medium", supporting=[], contradicting=[t for _, t in con], data_freshness=p["time_et"],
                  invalidation=[], recommendation="oppose" if sig else "wait" if con else "support", objection=lv, summary="; ".join(t.text for t in (sig or [t for _, t in con])) or "No material objection found")


# ---- the desk ------------------------------------------------------------------------------------
class Desk:
    def __init__(self, cfg: Founder, sc: Scoring, live: Ledger, shadow: Ledger):
        self.cfg, self.sc, self.led, self.shadow = cfg, sc, live, Shadow(shadow)

    def states(self) -> dict[str, dict]:
        """Latest state of every plan, newest last."""
        out: dict[str, dict] = {}
        for r in self.led.records("decision%"):
            if r["kind"] == "decision":
                out[r["ref"]] = r["payload"] | {"ts": r["ts"]}
            elif r["kind"] == "decision.state" and r["ref"] in out:
                out[r["ref"]] = out[r["ref"]] | {"state": r["payload"]["state"], "reasons": [r["payload"]["why"]]} | {k: r["payload"][k] for k in ("conflicts", "risk") if k in r["payload"]}
        return out

    def move(self, plan_id: str, new: str, why: str, now: datetime, actor: str = "ATLAS"):
        cur = self.states()[plan_id]["state"]
        self.led.append("decision.state", {"from": cur, "state": advance(cur, new), "why": why}, actor, ref=plan_id, ts=now)

    def open(self) -> dict[str, dict]:
        return {k: d for k, d in self.states().items() if NEXT[d["state"]] and d["state"] != "NO TRADE"}

    def floor(self, connected: bool, session: str | None) -> str:
        live = {d["state"] for d in self.open().values()} if connected else set()
        return next((s for s in ("QUALIFIED", "ARMED", "PREPARING") if s in live), "MONITOR" if connected and session else "NO TRADE")

    def lifecycle(self, feeds: dict[str, Feed], now: datetime):
        """Expires and invalidates open plans."""
        for pid, d in self.states().items():
            if not NEXT[d["state"]] or d["state"] == "NO TRADE" or d["market"] not in feeds:
                continue
            x, p = feeds[d["market"]].ctx, d["plan"]
            after = x.t > datetime.fromisoformat(d["bar_time"])
            closes = x.c[after]
            if len(closes) and ((closes - p["stop"]) * p["side"] <= 0).any():
                new, why = "INVALIDATED", p["invalidation"]
            elif len(closes) >= p["expiry"] - p["bar"]:
                new, why = "EXPIRED", "The entry window for this plan has passed. Do not chase it."
            else:
                continue
            self.move(pid, new if new in NEXT[d["state"]] else "REJECTED", why, now)

    def cycle(self, feeds: dict[str, Feed], now: datetime, *, account: Account | None,
              replay: bool = False, council=None) -> dict:
        """`council(packet, plan)` returns (language-model reports by agent, names of agents that failed to report)."""
        cfg, now = self.cfg, ny(now)
        td = trade_date(now)
        health = {k: f.health(now, cfg, replay) for k, f in feeds.items()}
        ev = event_status(self.led, cfg, now)
        fund = fundamental(self.led, td)
        self.lifecycle(feeds, now)
        for k, f in feeds.items():
            self.shadow.resolve(f.ctx, spec(k).micro or k)
        known, packets, new = self.states(), {}, []
        sess, may = session_at(now, cfg)
        for m, f in feeds.items():
            x = f.ctx
            i = x.n - 1
            pk = packets[m] = packet(feeds, m, rg.compute(x), ev, fund, now)
            for c in detect(x, i):
                pid = f"{m}-{x.t[i]:%Y%m%d-%H%M}-{c.model}{'L' if c.side == 1 else 'S'}"
                if pid in known:                       # duplicate alert or repeated cycle
                    continue
                new.append(self._judge(pid, m, feeds, c, pk, health[m], ev, fund, account, now, replay, council))
        floor = self.floor(bool(feeds), sess)
        risk = monitor(account, cfg, now) if account else None
        return {"now": now.isoformat(), "trade_date": td.isoformat(), "session": sess, "entries_allowed": bool(may and not ev.blocks_entries and risk and not risk["stops"]), "floor_state": floor, "events": ev.as_dict(),
                "resume_after": (t := next_clear(now, cfg, added_events(self.led))) and t.isoformat(), "cash_opens_et": cash_opens(td), "health": health, "packets": packets, "new": new,
                "risk": risk}

    def _judge(self, pid, m, feeds, c, pk, health, ev, fund, account, now, replay, council) -> dict:
        cfg, x, i = self.cfg, feeds[m].ctx, c.bar
        micro = spec(m).micro or m
        inter = intermarket(feeds, m, i, c.side)
        bias = fund.get(m, {}).get("bias")
        stance = None if bias is None else "neutral" if bias == "neutral" else "aligned" if bias == SIDE[c.side] else "opposed"
        sc = score(x, i, c, cfg, self.sc, intermarket=inter, fundamental=stance)
        # REAPER commits to a view of the market before it sees the plan.
        first = reaper_first_look(pk)
        self.led.append("reaper.first_look", first, "REAPER", ref=pid, ts=now)
        prop = Proposal(micro, c.side, c.entry, c.stop, c.target, max(1, cfg.baseline_contracts.get(micro, 1)), pid, now, front_month(micro, trade_date(now)))
        risk = evaluate(prop, account, cfg, events=ev, now=now)
        rnd = Round(pid, ["SPECTRE", "GHOST", "COMPASS", "SENTINEL", "ORACLE", "REAPER"], self.led, now)
        # Language models run only when the plan could still qualify, to control spend.
        worth = health["ok"] and not c.reject and risk.verdict != "REJECT" and not ev.blocks_entries and sc["total"] >= cfg.alerts.min_score
        extra, gaps = council(pk, c.as_dict() | {"id": pid}) if council and worth else ({}, [])
        for r in (spectre(pk, c), ghost(pk, c), compass(pk, c, inter), sentinel(pk, now), oracle(pk, c), reaper(pk, c, x, first)):
            rnd.submit(merge(r, extra[r.agent]) if r.agent in extra else r)
        reports = rnd.reveal()
        o = decide(direction=SIDE[c.side], reports=reports, missing=rnd.missing + gaps, score=sc, risk=risk, events=ev, data_ok=health["ok"], plan_reject=c.reject, regime=pk["regime"], cfg=cfg)
        rec = {"id": pid, "market": m, "symbol": micro, "contract": prop.contract, "bar_time": x.t[i].isoformat(), "state": o.state, "reasons": o.reasons, "conflicts": o.conflicts,
               "escalate": o.escalate, "missing": rnd.missing + gaps, "plan": c.as_dict(), "score": sc, "risk": risk.as_dict(), "regime": pk["regime"], "packet": pk, "replay": replay}
        self.led.append("decision", rec, "ATLAS", ref=pid, ts=now)
        self.shadow.record(pid, micro, c, "qualified" if o.state == "QUALIFIED" else "rejected", o.reasons, now=now, with_variants=o.state in ("QUALIFIED", "ARMED"), replay=replay)
        return rec | {"reports": {k: v.model_dump() for k, v in reports.items()}}


    def object(self, pid: str, agent: str, level: str, text: str, now: datetime) -> dict:
        """Files an objection after the round. Caution can always be added, never removed."""
        d = self.states()[pid]
        if level not in ("significant", "critical") or len(text.split()) < 4:
            raise ValueError("an objection needs a level (significant or critical) and its evidence in a full sentence")
        if agent not in ("SPECTRE", "GHOST", "COMPASS", "SENTINEL", "ORACLE", "REAPER"):
            raise ValueError(f"{agent} does not sit on the council")
        if not NEXT[d["state"]]:
            raise ValueError(f"{pid} is already {d['state']}")
        self.led.append("objection", {"agent": agent, "level": level, "text": text}, agent, ref=pid, ts=now)
        if level == "critical":
            self.move(pid, "REJECTED", f"{agent} critical objection: {text}", now)
        elif d["state"] == "QUALIFIED":
            self.move(pid, "ARMED", f"Unresolved: {agent}: {text}", now)
        return self.states()[pid]

    def reconsider(self, pid: str, feeds: dict[str, Feed], now: datetime, *, account: Account | None,
                   resolutions: dict[str, str] | None = None, replay: bool = False) -> dict:
        """Judges an open plan again with fresh risk, events and data. `resolutions` maps a conflict id to the
        evidence that settles it. The plan's prices never change: a different price is a different plan."""
        now, cfg = ny(now), self.cfg
        self.lifecycle(feeds, now)
        d = self.states()[pid]
        if not NEXT[d["state"]]:
            raise ValueError(f"{pid} is {d['state']} and cannot be reopened")
        if any(len(v.split()) < 4 for v in (resolutions or {}).values()):
            raise ValueError("a resolution must state the evidence in a full sentence")
        p, feed = d["plan"], feeds.get(d["market"])
        ev = event_status(self.led, cfg, now)
        rep = list(self.led.records("report.revealed", ref=pid))[-1]["payload"]
        reports = {k: Report.model_validate(v) for k, v in rep["reports"].items()}
        for o in self.led.records("objection", ref=pid):       # objections filed after the round
            x, r = o["payload"], reports[o["payload"]["agent"]]
            if SEVERITY.index(x["level"]) > SEVERITY.index(r.objection):
                reports[x["agent"]] = r.model_copy(update={"objection": x["level"], "summary": x["text"]})
        risk = evaluate(Proposal(d["symbol"], p["side"], p["entry"], p["stop"], p["target"], max(1, cfg.baseline_contracts.get(d["symbol"], 1)), pid, now, d["contract"]),
                        account, cfg, events=ev, now=now)
        ok = bool(feed) and feed.health(now, cfg, replay)["ok"]
        o = decide(direction=p["direction"], reports=reports, missing=d.get("missing", []), score=d["score"], risk=risk, events=ev, data_ok=ok, plan_reject=p["reject"],
                   regime=rg.describe(rg.compute(feed.ctx), feed.ctx.n - 1) if feed else d["regime"], cfg=cfg, resolutions=resolutions)
        new = o.state if o.state == d["state"] or o.state in NEXT[d["state"]] else "REJECTED"
        self.led.append("decision.state", {"from": d["state"], "state": advance(d["state"], new), "why": " ".join(o.reasons), "conflicts": o.conflicts, "risk": risk.as_dict()}, "ATLAS", ref=pid, ts=now)
        return self.states()[pid]


def merge(code: Report, model: Report) -> Report:
    """Combine the rule-based and language-model report from one agent, keeping the more cautious of the two."""
    worse = max((code, model), key=lambda r: SEVERITY.index(r.objection))
    return model.model_copy(update={"agent": code.agent, "objection": worse.objection, "summary": worse.summary if worse is code and code.objection != model.objection else model.summary,
                                    "supporting": code.supporting + model.supporting, "contradicting": code.contradicting + model.contradicting,
                                    "direction": model.direction if model.direction == code.direction else "neutral",
                                    "recommendation": max((code.recommendation, model.recommendation), key=["support", "abstain", "wait", "no_trade", "oppose"].index)})


def briefing(r: dict, cfg: Founder) -> str:
    """ATLAS's written briefing. Every line is read from the cycle result."""
    L = [f"BLACKLINE BRIEFING  {r['now'][:16].replace('T', ' ')} ET   trade date {r['trade_date']}", f"Floor state: {r['floor_state']}   Session: {r['session'] or 'none'}   Entries allowed: {'yes' if r['entries_allowed'] else 'no'}",
         f"Events: {'GREEN. ' if r['events']['level'] == 'GREEN' else ''}{'; '.join(r['events']['reasons'])}"]
    bad = {k: h["problems"] for k, h in r["health"].items() if not h["ok"]}
    L.append("Data: " + ("; ".join(f"{k} SUSPENDED ({', '.join(v)})" for k, v in bad.items()) if bad else "all feeds fresh" if r["health"] else "NO FEED CONNECTED"))
    for m, p in r["packets"].items():
        st = p["structure"]
        L.append(f"{m}: {p['price']:.10g}  {p['regime']['label']}  4H {st['4H']} / 1H {st['1H']} / 15M {st['15M']}  VWAP {p['vwap']:.10g}  day range {p['position_in_day_range']:.0%}")
    if r["risk"]:
        k = r["risk"]
        L.append(f"Risk: day {k['day_pnl']:+.2f}, {k['day_left']:.2f} of {k['limits']['daily']:.2f} left. Week {k['week_pnl']:+.2f}, {k['week_left']:.2f} of {k['limits']['weekly']:.2f} left. "
                 f"At most {k['limits']['per_trade']:.2f} a trade" + (f", trade {k['session_trades'] + 1} of {k['session_limit']} next." if k["session"] and k["session_trades"] < k["session_limit"] else ".") + " Counts only what you logged.")
        L += [f"  STOP: {x}" for x in k["stops"]] + [f"  ALERT: {x}" for x in k["alerts"]]
    else:
        L.append("Risk: UNAVAILABLE. No account size is set, so FORTRESS rejects every trade.")
    for d in r["new"]:
        p = d["plan"]
        L.append(f"[{d['state']}] {d['id']} {d['symbol']} {p['direction']} {p['entry']:.10g} stop {p['stop']:.10g} target {p['target']:.10g} ({p['rr']}R)  score {d['score']['total']:.10g} {d['score']['grade']}")
        L += [f"    {x}" for x in d["reasons"]]
    if not r["new"]:
        L.append("No new setup on the last closed bar.")
    tk = r["cash_opens_et"]["tokyo"]
    if r["session"] == "asia" and tk != cfg.sessions["asia"].entry_from:
        L.append(f"Note: Tokyo opened at {tk} ET today, not {cfg.sessions['asia'].entry_from}.")
    return "\n".join(L)
