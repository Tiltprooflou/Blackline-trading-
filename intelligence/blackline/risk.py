"""FORTRESS. Deterministic risk engine with veto power.

No language model is involved. Every check fails closed: when something needed is missing,
the answer is REJECT. Prompts, scores and other agents cannot change the result.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import datetime
from math import floor

from .clock import hm, market_status, ny, session_at, trade_date
from .config import Founder, raw
from .contracts import Spec, check_contract, spec, specs_age_days
from .events import EventStatus


@dataclass(frozen=True)
class Exposure:
    """A plan the founder marked as taken and has not logged a result for."""
    symbol: str
    side: int            # +1 long, -1 short
    qty: int
    entry: float
    stop: float | None   # None = unprotected, which blocks new risk
    thesis_id: str


@dataclass(frozen=True)
class ClosedTrade:
    closed_at: datetime
    pnl: float           # after costs
    risk_usd: float      # distance to the first stop in dollars, before costs. 0 = no stop on record
    grade: str = ""      # engine grade, or "A+" when the founder tagged it
    session: str = ""


@dataclass(frozen=True)
class Account:
    """What FORTRESS knows about the founder's money: a size they typed and the trades they logged."""
    size: float
    trades: tuple[ClosedTrade, ...] = ()
    open_positions: tuple[Exposure, ...] = ()


@dataclass(frozen=True)
class Limits:
    per_trade: float
    daily: float
    weekly: float


@dataclass(frozen=True)
class Proposal:
    symbol: str
    side: int
    entry: float
    stop: float
    target: float
    qty: int                         # requested size
    thesis_id: str
    created_at: datetime
    contract: str | None = None      # e.g. MNQH2027


@dataclass(frozen=True)
class Check:
    name: str
    ok: bool
    detail: str
    hard: bool = True


@dataclass
class Decision:
    verdict: str                     # APPROVE | REDUCE | REJECT
    max_qty: int
    checks: list[Check]
    numbers: dict = field(default_factory=dict)
    alternative: str | None = None

    @property
    def failures(self) -> list[Check]:
        return [c for c in self.checks if c.hard and not c.ok]

    @property
    def warnings(self) -> list[Check]:
        return [c for c in self.checks if not c.hard and not c.ok]

    def as_dict(self) -> dict:
        return {"verdict": self.verdict, "max_qty": self.max_qty, "numbers": self.numbers,
                "alternative": self.alternative, "checks": [asdict(c) for c in self.checks],
                "failures": [f"{c.name}: {c.detail}" for c in self.failures],
                "warnings": [f"{c.name}: {c.detail}" for c in self.warnings]}


def is_rth(now: datetime) -> bool:
    t = ny(now).time()
    return hm("09:30") <= t < hm("16:00")


def loss_per_contract(sp: Spec, distance: float, commission: float, now: datetime) -> dict:
    """All-in loss for one contract if the stop is hit: distance, both commissions, slippage both ways."""
    slip = 2 * sp.slippage_ticks["rth" if is_rth(now) else "overnight"] * sp.tick_value
    stop = sp.ticks(distance) * sp.tick_value
    return {"stop": stop, "commission": 2 * commission, "slippage": slip, "total": stop + 2 * commission + slip}


NO_SIZE_UP = "last trade's risk (no size-up after a loss)"


def limits(size: float, cfg: Founder) -> Limits:
    """Dollar limits for an account size. The percentages live in config/founder.yaml."""
    r, daily = cfg.risk, size * cfg.risk.daily_loss_pct / 100
    return Limits(round(size * r.risk_per_trade_pct / 100, 2), round(daily, 2), round(daily * r.weekly_stop_after_daily_limits, 2))


def week_of(dt: datetime) -> tuple[int, int]:
    """The trading week, Sunday 18:00 to Friday 17:00 ET."""
    return trade_date(dt).isocalendar()[:2]


def exposure_risk(e: Exposure, cfg: Founder, now: datetime) -> float | None:
    sp = spec(e.symbol)
    comm = cfg.costs.commission_per_side.get(sp.symbol) if sp else None
    if sp is None or comm is None or e.stop is None:
        return None
    # A stop already in profit cannot offset new risk.
    dist = max(0.0, (e.entry - e.stop) * e.side)
    return loss_per_contract(sp, dist, comm, now)["total"] * e.qty


@dataclass(frozen=True)
class Standing:
    """Where the founder stands right now, from the log alone."""
    limits: Limits
    today: list[ClosedTrade]
    session: str | None
    in_session: int
    day_pnl: float
    week_pnl: float
    open_risk: float
    unmeasured: list[str]            # open positions whose risk cannot be worked out
    cooldown_left: float             # minutes
    a_plus: bool

    # Profits never enlarge a budget. Losses and open risk always shrink it.
    @property
    def day_left(self) -> float:
        return self.limits.daily + min(0.0, self.day_pnl) - self.open_risk

    @property
    def week_left(self) -> float:
        return self.limits.weekly + min(0.0, self.week_pnl) - self.open_risk

    @property
    def last(self) -> ClosedTrade | None:
        return max(self.today, key=lambda t: t.closed_at, default=None)


def standing(acc: Account, cfg: Founder, now: datetime) -> Standing:
    now, r = ny(now), cfg.risk
    week = [t for t in acc.trades if t.closed_at <= now and week_of(t.closed_at) == week_of(now)]
    today = [t for t in week if trade_date(t.closed_at) == trade_date(now)]
    sess = session_at(now, cfg)[0]
    risks = [(e, exposure_risk(e, cfg, now)) for e in acc.open_positions]
    lost = [t.closed_at for t in today if t.pnl < 0]
    wait = r.cooldown_after_loss_min - (now - max(lost)).total_seconds() / 60 if lost else 0.0
    return Standing(limits(acc.size, cfg), today, sess, sum((t.session or session_at(t.closed_at, cfg)[0]) == sess for t in today),
                    round(sum(t.pnl for t in today), 2), round(sum(t.pnl for t in week), 2), sum(x or 0 for _, x in risks), [e.symbol for e, x in risks if x is None],
                    max(0.0, wait), any(t.pnl > 0 and t.grade in r.stop_after_win_grades for t in today))


def caps_before_costs(s: Standing, cfg: Founder) -> dict[str, float]:
    """The most the next trade may risk, by each rule."""
    caps = {"per-trade limit": s.limits.per_trade, "daily loss left": s.day_left, "weekly loss left": s.week_left}
    if cfg.risk.no_size_up_after_loss and s.last and (s.last.pnl < 0 or s.day_pnl < 0):
        # With no stop on record, what the last trade lost is the most it is known to have risked.
        caps[NO_SIZE_UP] = s.last.risk_usd or max(0.0, -s.last.pnl)
    return caps


def discipline_checks(s: Standing, cfg: Founder) -> list[Check]:
    """The founder's hard stops. Any one of them ends the conversation about a new trade."""
    r, n = cfg.risk, cfg.risk.max_trades_per_session
    return [Check("daily loss limit", s.day_pnl > -s.limits.daily, f"{s.day_pnl:+.2f} today, stop at -{s.limits.daily:.2f}"),
            Check("weekly loss limit", s.week_pnl > -s.limits.weekly, f"{s.week_pnl:+.2f} this week, stop at -{s.limits.weekly:.2f}"),
            Check("trades this session", s.in_session < n, f"{s.in_session} of {n} used"),
            Check("cooldown after a loss", s.cooldown_left <= 0, f"{s.cooldown_left:.1f} of {r.cooldown_after_loss_min:.10g} minutes left" if s.cooldown_left > 0 else "no cooldown running"),
            Check("stop after an A+ win", not s.a_plus, "an A+ winner ends the trade date" if s.a_plus else "no A+ winner yet")]


def evaluate(p: Proposal, acc: Account | None, cfg: Founder, *, events: EventStatus | None, now: datetime) -> Decision:
    checks: list[Check] = []
    add = lambda name, ok, detail, hard=True: checks.append(Check(name, bool(ok), detail, hard))
    reject = lambda **n: Decision("REJECT", 0, checks, n)
    now = ny(now)

    # 1. Required information. Without it nothing below can be trusted, so stop here.
    sp = spec(p.symbol)
    add("contract specification", sp is not None, p.symbol if sp else f"no verified specification for {p.symbol}")
    add("account size", acc is not None and acc.size > 0, f"${acc.size:,.0f}" if acc else "not set: run `blackline account 25000` with your own size")
    if any(not c.ok for c in checks):
        return reject()
    age = specs_age_days(now.date())
    add("specification age", age <= raw("contracts.yaml")["max_age_days"], f"checked {age} days ago")
    comm = cfg.costs.commission_per_side.get(sp.symbol)
    add("commission known", comm is not None and comm >= 0, f"${comm}/side" if comm is not None else f"no commission on file for {sp.symbol}")
    add("commission confirmed", cfg.costs.confirmed, "from your statement" if cfg.costs.confirmed else "an assumption: replace it in config/founder.yaml", hard=False)

    # 2. Is the plan itself valid?
    nums = [p.entry, p.stop, p.target]
    finite = all(isinstance(x, (int, float)) and x == x and abs(x) != float("inf") for x in nums)
    add("plan is numeric", finite and p.side in (1, -1) and isinstance(p.qty, int) and p.qty >= 1, f"side {p.side}, qty {p.qty}")
    if not checks[-1].ok or comm is None:
        return reject()
    add("prices on tick", all(sp.on_tick(x) for x in nums), f"tick {sp.tick}")
    risk_pts, reward_pts = (p.entry - p.stop) * p.side, (p.target - p.entry) * p.side
    add("stop and target on the correct side", risk_pts > 0 and reward_pts > 0, f"risk {risk_pts:.10g} pts, reward {reward_pts:.10g} pts")
    if p.contract:
        ok, why = check_contract(p.contract, trade_date(now))
        add("contract month", ok, why)
    else:
        add("contract month", False, "contract month not stated: confirm it is the front month", hard=False)
    if risk_pts <= 0 or reward_pts <= 0:
        return reject()
    gross = reward_pts / risk_pts
    add("reward-to-risk", gross >= cfg.risk.min_reward_risk - 1e-9, f"{gross:.2f}:1 planned (minimum {cfg.risk.min_reward_risk:.10g}:1)")

    # 3. May a trade be opened at all right now?
    status, why = market_status(now)
    add("market open", status == "open", why)
    sess, may_enter = session_at(now, cfg)
    add("entry window", may_enter, f"{sess or 'outside every session'} at {now:%H:%M} ET", hard=cfg.risk.enforce_entry_windows)
    if events is None:
        add("event status", False, "no event status supplied")
    else:
        add("event status", not events.blocks_entries, "; ".join(events.reasons))
        add("event caution", events.level != "YELLOW", "; ".join(events.reasons), hard=False)

    # 4. The founder's own stops, from the trades they logged.
    r, s = cfg.risk, standing(acc, cfg, now)
    checks += discipline_checks(s, cfg)
    held = acc.open_positions
    others = sorted({e.thesis_id for e in held} - {p.thesis_id})
    add("one thesis at a time", len(others) < r.max_open_theses, f"{', '.join(others)} is marked taken with no result logged" if others else "none open")
    opposed = [e for e in held if e.side != p.side and (s2 := spec(e.symbol)) and s2.group == sp.group]
    add("no opposing position", not opposed, "none" if not opposed else f"holding the opposite side in {opposed[0].symbol}")
    add("open risk measurable", not s.unmeasured, "no stop or no specification for " + ", ".join(s.unmeasured) if s.unmeasured else "every open position has a stop")

    # 5. Money.
    per = loss_per_contract(sp, risk_pts, comm, now)
    # Adding to the same thesis shares one per-trade budget.
    same = sum(exposure_risk(e, cfg, now) or 0 for e in held if e.thesis_id == p.thesis_id)
    caps = caps_before_costs(s, cfg)
    caps["per-trade limit"] -= same
    if NO_SIZE_UP in caps:           # put on the same footing as the others, so the same trade again is allowed and a bigger one is not
        caps[NO_SIZE_UP] *= per["total"] / per["stop"]
    binding = min(caps, key=caps.get)
    budget, base = max(0.0, caps[binding]), cfg.baseline_contracts.get(sp.symbol, 0)
    by_budget = floor(budget / per["total"] + 1e-9)
    max_qty = max(0, min(by_budget, base))
    limited = binding if by_budget <= base else f"baseline size for {sp.symbol}"
    add("size fits every limit", max_qty >= 1, f"${per['total']:.2f} at risk per contract, ${budget:.2f} available, limited by {limited}")

    # 6. Information the founder should see but that does not decide the result.
    net = (sp.ticks(reward_pts) * sp.tick_value - per["commission"] - per["slippage"]) / per["total"]
    add("reward-to-risk after costs", net >= r.min_reward_risk, f"{net:.2f}:1 after commission and slippage", hard=False)
    same_group = [e for e in held if (s2 := spec(e.symbol)) and s2.group == sp.group]
    add("correlated exposure", not same_group, f"already exposed to {sp.group}" if same_group else "none", hard=False)

    qty = min(p.qty, max_qty)
    failed = any(c.hard and not c.ok for c in checks)
    verdict = "REJECT" if failed else "APPROVE" if qty == p.qty else "REDUCE"
    at_risk = 0 if failed else round(qty * per["total"], 2)
    numbers = {
        "account_size": acc.size, "limits": asdict(s.limits), "risk_per_contract": {k: round(x, 2) for k, x in per.items()},
        "budget": round(budget, 2), "binding_limit": limited, "caps": {k: round(x, 2) for k, x in caps.items()},
        "open_risk": round(s.open_risk, 2), "requested_qty": p.qty, "approved_qty": 0 if failed else qty, "approved_risk": at_risk,
        "gross_rr": round(gross, 2), "net_rr": round(net, 2),
        "full_losses_left": {"today": floor(s.day_left / at_risk + 1e-9), "this week": floor(s.week_left / at_risk + 1e-9)} if at_risk else None,
    }
    alt = None
    if max_qty < 1 and sp.micro and (mc := cfg.costs.commission_per_side.get(sp.micro)) is not None:
        m = spec(sp.micro)
        mp = loss_per_contract(m, risk_pts, mc, now)["total"]
        n = min(floor(budget / mp + 1e-9), cfg.baseline_contracts.get(m.symbol, 0))
        if n >= 1:
            alt = f"{n} {m.symbol} would risk ${n * mp:.2f} with the same stop. It needs its own approval."
    return Decision(verdict, 0 if failed else qty, checks, numbers, alt)


def monitor(acc: Account, cfg: Founder, now: datetime) -> dict:
    """What is used and what is left. Counts only what the founder logged, and cannot close anything."""
    s = standing(acc, cfg, now)
    alerts, caps, ideas = [], caps_before_costs(s, cfg), sorted({e.thesis_id for e in acc.open_positions})
    stops = [f"{c.name[0].upper()}{c.name[1:]}: {c.detail}" for c in discipline_checks(s, cfg) if not c.ok]
    if len(ideas) >= cfg.risk.max_open_theses:
        stops.append(f"One thesis at a time: log the result of {', '.join(ideas)} first")
    for name, pnl, lim in (("daily", s.day_pnl, s.limits.daily), ("weekly", s.week_pnl, s.limits.weekly)):
        if -lim < pnl <= -0.75 * lim:
            alerts.append(f"75% of the {name} loss limit is used: {pnl:+.2f} of -{lim:.2f}")
    if s.unmeasured:
        alerts.append("No stop recorded for: " + ", ".join(s.unmeasured))
    return {"size": acc.size, "limits": asdict(s.limits), "day_pnl": s.day_pnl, "day_left": round(max(0.0, s.day_left), 2), "week_pnl": s.week_pnl, "week_left": round(max(0.0, s.week_left), 2),
            "open_risk": round(s.open_risk, 2), "open": [asdict(e) for e in acc.open_positions], "trades_today": len(s.today), "session": s.session, "session_trades": s.in_session,
            "session_limit": cfg.risk.max_trades_per_session, "cooldown_left_min": round(s.cooldown_left, 1), "next_trade_max": round(max(0.0, min(caps.values())), 2), "next_trade_max_by": min(caps, key=caps.get),
            "stops": stops, "alerts": alerts}


def widest_stops(size: float, cfg: Founder) -> dict[str, float]:
    """For planning: the widest stop, in points, that one micro can carry inside the per-trade limit. Uses overnight slippage, the larger one."""
    out = {}
    for sym, n in cfg.baseline_contracts.items():
        sp, comm = spec(sym), cfg.costs.commission_per_side.get(sym)
        if n and sp and comm is not None:
            left = limits(size, cfg).per_trade - 2 * comm - 2 * sp.slippage_ticks["overnight"] * sp.tick_value
            out[sym] = round(max(0, floor(left / sp.tick_value + 1e-9)) * sp.tick, 10)
    return out
