"""FORTRESS. Deterministic risk engine with veto power.

No language model is involved. Every check fails closed: when something needed is missing,
the answer is REJECT. Prompts, scores and other agents cannot change the result.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import datetime, timedelta
from math import floor

from .clock import hm, market_status, ny, session_at, trade_date
from .config import AccountRules, Founder, raw
from .contracts import Spec, check_contract, spec, specs_age_days
from .events import EventStatus


@dataclass(frozen=True)
class Exposure:
    """An open position or a working entry order."""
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
    risk_usd: float      # distance to the first stop in dollars, before costs
    grade: str = ""      # engine grade, or "A+" when the founder tagged it
    session: str = ""


@dataclass(frozen=True)
class AccountState:
    """A verified snapshot of one account. Nothing here is inferred."""
    account_id: str
    as_of: datetime
    balance: float
    equity: float                    # includes open profit and loss
    high_water_mark: float           # per the firm's own method (intraday or end of day)
    realized_today: float            # current CME trade date, after costs
    open_positions: tuple[Exposure, ...] = ()
    pending_entries: tuple[Exposure, ...] = ()
    trades_today: tuple[ClosedTrade, ...] = ()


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


def drawdown_floor(rules: AccountRules, state: AccountState) -> float:
    d = rules.drawdown
    if d.type == "static":
        return rules.starting_balance - d.amount
    peak = max(state.high_water_mark, rules.starting_balance)
    if d.type == "trailing_intraday":
        peak = max(peak, state.equity)
    line = peak - d.amount
    return line if d.locks_at is None else min(line, d.locks_at)


def exposure_risk(e: Exposure, rules: AccountRules, now: datetime) -> float | None:
    sp = spec(e.symbol)
    comm = rules.commission_per_side.get(sp.symbol) if sp else None
    if sp is None or comm is None or e.stop is None:
        return None
    # A stop already in profit cannot offset new risk.
    dist = max(0.0, (e.entry - e.stop) * e.side)
    return loss_per_contract(sp, dist, comm, now)["total"] * e.qty


def evaluate(p: Proposal, rules: AccountRules | None, state: AccountState | None, cfg: Founder, *,
             events: EventStatus | None, now: datetime, max_verification_age_days: int = 30) -> Decision:
    checks: list[Check] = []
    add = lambda name, ok, detail, hard=True: checks.append(Check(name, bool(ok), detail, hard))
    reject = lambda **n: Decision("REJECT", 0, checks, n)
    now = ny(now)

    # 1. Required information. Without it nothing below can be trusted, so stop here.
    sp = spec(p.symbol)
    add("contract specification", sp is not None, p.symbol if sp else f"no verified specification for {p.symbol}")
    add("account rules", rules is not None, rules.id if rules else "no rules on file: create config/accounts.yaml")
    add("account state", state is not None, "snapshot supplied" if state else "no balance, equity or position snapshot")
    if rules and state:
        add("account match", rules.id == state.account_id, f"rules {rules.id}, state {state.account_id}")
    if any(not c.ok for c in checks):
        return reject()

    age = specs_age_days(now.date())
    add("specification age", age <= raw("contracts.yaml")["max_age_days"], f"checked {age} days ago")
    v = rules.verified_on
    add("firm rules verified", v is not None and 0 <= (now.date() - v).days <= max_verification_age_days,
        f"verified {v}" if v else "verified_on is empty: check the numbers on your firm's site first")
    comm = rules.commission_per_side.get(sp.symbol)
    add("commission known", comm is not None and comm >= 0, f"${comm}/side" if comm is not None else f"no commission on file for {sp.symbol}")
    st_age = (now - state.as_of).total_seconds()
    add("account data fresh", -5 <= st_age <= cfg.data.max_account_age_sec, f"{st_age:.0f}s old (limit {cfg.data.max_account_age_sec}s)")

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
    add("product allowed", sp.symbol in rules.allowed_products, sp.symbol)
    sess, may_enter = session_at(now, cfg)
    add("entry window", may_enter, f"{sess or 'outside every session'} at {now:%H:%M} ET", hard=cfg.risk.enforce_entry_windows)
    flat = datetime.combine(now.date(), hm(rules.flat_by), now.tzinfo)
    near_flat = flat - timedelta(minutes=15) <= now < datetime.combine(now.date(), hm("18:00"), now.tzinfo)
    add("time before flat-by", not near_flat, f"flat by {rules.flat_by} ET")
    if events is None:
        add("event status", False, "no event status supplied")
    else:
        add("event status", not events.blocks_entries, "; ".join(events.reasons))
        add("event caution", events.level != "YELLOW", "; ".join(events.reasons), hard=False)

    # 4. Behavioral limits set by the founder.
    r = cfg.risk
    today = [t for t in state.trades_today if trade_date(t.closed_at) == trade_date(now)]
    in_sess = [t for t in today if (t.session or session_at(t.closed_at, cfg)[0]) == sess]
    add("trades this session", len(in_sess) < r.max_trades_per_session, f"{len(in_sess)} of {r.max_trades_per_session} used")
    losses = [t for t in today if t.pnl < 0]
    if losses:
        since = (now - max(t.closed_at for t in losses)).total_seconds() / 60
        add("cooldown after a loss", since >= r.cooldown_after_loss_min, f"{since:.1f} of {r.cooldown_after_loss_min:.10g} min")
    done = [t for t in today if t.pnl > 0 and t.grade in r.stop_after_win_grades]
    add("stop after an A+ win", not done, "no qualifying win yet" if not done else "an A+ winner ends the trade date")
    held = [*state.open_positions, *state.pending_entries]
    others = {e.thesis_id for e in held} - {p.thesis_id}
    add("one thesis at a time", len(others) < r.max_open_theses, f"{len(others)} other thesis open" if others else "none open")
    opposed = [e for e in held if e.side != p.side and (s2 := spec(e.symbol)) and s2.group == sp.group]
    add("no opposing position", not opposed, "none" if not opposed else f"holding the opposite side in {opposed[0].symbol}")
    base = cfg.baseline_contracts.get(sp.symbol, 0)

    # 5. Money.
    per = loss_per_contract(sp, risk_pts, comm, now)
    held_risk = [exposure_risk(e, rules, now) for e in held]
    known = all(x is not None for x in held_risk)
    add("open risk measurable", known, "all positions have stops" if known else "a position or order has no stop or no specification")
    open_risk = sum(x or 0 for x in held_risk)
    daily = r.max_daily_loss_usd if rules.firm_daily_loss_limit is None else min(r.max_daily_loss_usd, rules.firm_daily_loss_limit)
    unrealized = state.equity - state.balance
    # Profits never enlarge the budget. Losses, including open ones, always shrink it.
    day_left = daily + min(0.0, state.realized_today) - open_risk
    dd_floor = drawdown_floor(rules, state)
    dd_left = min(state.equity, state.balance) - dd_floor - open_risk
    caps = {"daily loss remaining": day_left, "drawdown remaining": dd_left}
    if r.max_risk_per_trade_usd is not None:
        # Adding to the same thesis shares one per-trade budget.
        same = sum(x or 0 for e, x in zip(held, held_risk) if e.thesis_id == p.thesis_id)
        caps["per-trade cap"] = r.max_risk_per_trade_usd - same
    if r.no_size_up_after_loss and state.realized_today < 0 and today:
        # Compared before costs, so the same trade again is allowed and a bigger one is not.
        caps["last trade's risk (no size-up after a loss)"] = max(today, key=lambda t: t.closed_at).risk_usd * per["total"] / per["stop"]
    binding = min(caps, key=caps.get)
    budget = max(0.0, caps[binding])
    minis = sum(e.qty * spec(e.symbol).mini_equiv for e in held if spec(e.symbol))
    by_budget = floor(budget / per["total"] + 1e-9)
    by_firm = max(0, floor((rules.max_minis - minis) / sp.mini_equiv + 1e-9))
    max_qty = max(0, min(by_budget, by_firm, base))
    limited = min((by_budget, binding), (by_firm, "firm contract limit"), (base, f"baseline size for {sp.symbol}"))[1]
    add("size fits every limit", max_qty >= 1,
        f"${per['total']:.2f} at risk per contract, ${budget:.2f} available, limited by {limited}")

    # 6. Information the founder should see but that does not decide the result.
    net = (sp.ticks(reward_pts) * sp.tick_value - per["commission"] - per["slippage"]) / per["total"]
    add("reward-to-risk after costs", net >= r.min_reward_risk, f"{net:.2f}:1 after commission and slippage", hard=False)
    same_group = [e for e in held if (s2 := spec(e.symbol)) and s2.group == sp.group]
    add("correlated exposure", not same_group, f"already exposed to {sp.group}" if same_group else "none", hard=False)

    qty = min(p.qty, max_qty)
    failed = any(c.hard and not c.ok for c in checks)
    verdict = "REJECT" if failed else "APPROVE" if qty == p.qty else "REDUCE"
    numbers = {
        "risk_per_contract": {k: round(x, 2) for k, x in per.items()},
        "budget": round(budget, 2), "binding_limit": limited, "caps": {k: round(x, 2) for k, x in caps.items()},
        "open_risk": round(open_risk, 2), "unrealized": round(unrealized, 2),
        "drawdown_floor": round(dd_floor, 2), "requested_qty": p.qty,
        "approved_qty": 0 if failed else qty, "approved_risk": 0 if failed else round(qty * per["total"], 2),
        "gross_rr": round(gross, 2), "net_rr": round(net, 2),
        "full_losses_to_drawdown": floor(max(0, dd_left) / (qty * per["total"])) if qty and not failed else None,
    }
    alt = None
    if max_qty < 1 and sp.micro:
        m, mc = spec(sp.micro), rules.commission_per_side.get(sp.micro)
        if mc is not None:
            mp = loss_per_contract(m, risk_pts, mc, now)["total"]
            n = min(floor(budget / mp + 1e-9), cfg.baseline_contracts.get(m.symbol, 0))
            if n >= 1:
                alt = f"{n} {m.symbol} would risk ${n * mp:.2f} with the same stop. It needs its own approval."
    return Decision(verdict, 0 if failed else qty, checks, numbers, alt)


def monitor(rules: AccountRules, state: AccountState, cfg: Founder, now: datetime) -> dict:
    """Remaining risk while a position is open. Reports a breach; it cannot close anything."""
    now = ny(now)
    daily = min(cfg.risk.max_daily_loss_usd, rules.firm_daily_loss_limit or float("inf"))
    day_pnl = state.realized_today + state.equity - state.balance
    dd_floor = drawdown_floor(rules, state)
    unprotected = [e.symbol for e in state.open_positions if e.stop is None]
    alerts = []
    if day_pnl <= -daily:
        alerts.append(f"Daily loss limit reached: {day_pnl:.2f} of -{daily:.2f}. You need to flatten and stop.")
    elif day_pnl <= -0.75 * daily:
        alerts.append(f"75% of the daily loss limit is used: {day_pnl:.2f}.")
    if state.equity <= dd_floor:
        alerts.append(f"Equity {state.equity:.2f} is at or below the drawdown floor {dd_floor:.2f}.")
    if unprotected:
        alerts.append("No stop recorded for: " + ", ".join(unprotected))
    if (now - state.as_of).total_seconds() > cfg.data.max_account_age_sec:
        alerts.append("Account snapshot is stale. Check your platform directly.")
    return {"day_pnl": round(day_pnl, 2), "daily_limit": daily, "day_left": round(daily + min(0, day_pnl), 2),
            "drawdown_floor": round(dd_floor, 2), "drawdown_left": round(state.equity - dd_floor, 2), "alerts": alerts}
