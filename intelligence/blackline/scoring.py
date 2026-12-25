"""Setup quality engine: a transparent, experimental checklist total. Not a win probability.

Two protections:
- Missing evidence scores zero and is named. It is never rescaled away.
- Each piece of evidence has a key, and a key earns points once. A sweep cannot score as
  liquidity, structure and entry confirmation at the same time.
"""
from __future__ import annotations

from .clock import session_at
from .config import Founder, Scoring
from .features import Ctx
from .setups import Candidate

MAJOR = {"previous week high", "previous week low", "previous day high", "previous day low", "Asia high", "Asia low", "London high", "London low"}


def score(ctx: Ctx, i: int, c: Candidate, cfg: Founder, sc: Scoring, *, intermarket: dict | None = None, fundamental: str | None = None) -> dict:
    """intermarket: {"agree": n, "total": n, "smt": -1|0|1}. fundamental: aligned | neutral | opposed, from the reviewed ORACLE brief."""
    s, ev = c.side, c.evidence
    items: dict[str, list[tuple[str, float, str]]] = {k: [] for k in sc.weights}   # category -> (key, share, label)
    missing: list[str] = []
    add = lambda cat, key, share, label: items[cat].append((key, share, label))

    if ctx.htf[240]["trend_at"][i] == s: add("htf_alignment", "trend:4H", 0.55, "4H structure agrees")
    if ctx.htf[60]["trend_at"][i] == s: add("htf_alignment", "trend:1H", 0.45, "1H structure agrees")

    if ctx.htf[15]["trend_at"][i] == s: add("market_structure", "trend:15M", 0.5, "15M structure agrees")
    a = max(0, i - 12)
    bos = [a + k for k, x in enumerate(ctx.s5["bos"][a:i + 1]) if x == s]
    if bos: add("market_structure", f"bar:{bos[-1]}", 0.5, "5M break of structure in the last hour")

    if sw := ctx.recent_sweep(i, s):
        add("liquidity_event", f"bar:{sw['bar']}:sweep", 1.0 if sw["level"] in MAJOR else 0.6, f"swept {sw['level']}")

    add("entry_confirmation", f"model:{c.model}", 0.5, f"{c.model} trigger complete")
    d = ev.get("displacement") or ev.get("inversion") or ev.get("breakout")
    if d is not None and ctx.body[d] >= 1.2 * ctx.atr[d]: add("entry_confirmation", f"bar:{d}", 0.25, "displacement on the key bar")
    if ctx.rel_vol[i] >= 1.2: add("entry_confirmation", f"volume:{i}", 0.25, "volume above its time-of-day norm")

    cap = 1.0 if ctx.flow_mode == "A" else sc.mode_b_order_flow_cap
    tag = "" if ctx.flow_mode == "A" else " (approximation from candles)"
    if ctx.delta6[i] * s > 0.10: add("order_flow", f"delta:{i}", 0.5 * cap, "net delta agrees" + tag)
    if s in ctx.absorb[max(0, i - 6):i + 1]: add("order_flow", f"absorb:{i}", 0.5 * cap, "absorption against the opposing side" + tag)
    if ctx.flow_mode == "B": missing.append("genuine bid/ask volume: order flow is capped")

    pos = ctx.day_pos[i] if s == 1 else 1 - ctx.day_pos[i]
    add("location", "day quartile", 1.0 if pos <= 0.25 else 0.6 if pos <= 0.5 else 0.2 if pos <= 0.75 else 0.0,
        f"{'long' if s == 1 else 'short'} from the {['best', 'better', 'worse', 'worst'][min(3, int(pos * 4))]} quarter of the day's range")

    if intermarket and intermarket.get("total"):
        share = intermarket["agree"] / intermarket["total"]
        if intermarket.get("smt") == s: share = 1.0
        add("intermarket", "peers", share, f"{intermarket['agree']} of {intermarket['total']} index peers agree" + (", SMT divergence supports" if intermarket.get("smt") == s else ""))
    else:
        missing.append("intermarket data")

    sess, ok = session_at(ctx.t[i].to_pydatetime(), cfg)
    add("session_timing", "clock", 1.0 if ok else 0.4 if sess else 0.0, f"{sess or 'outside the founder sessions'}")

    if fundamental in ("aligned", "neutral", "opposed"):
        add("fundamental", "oracle", {"aligned": 1.0, "neutral": 0.5, "opposed": 0.0}[fundamental], f"ORACLE: {fundamental}")
    else:
        missing.append("reviewed fundamental outlook")

    add("reward_risk", "plan", 1.0 if c.rr >= cfg.risk.preferred_reward_risk - 0.05 else 0.6 if c.rr >= cfg.risk.min_reward_risk else 0.0, f"{c.rr:.2f}:1 planned")

    used, parts, dropped = set(), {}, []
    for cat, w in sc.weights.items():
        share, why = 0.0, []
        for key, x, label in items[cat]:
            # A sweep bar and a structure bar on the same candle are one event.
            base = ":".join(key.split(":")[:2]) if key.startswith("bar:") else key
            if base in used:
                dropped.append(f"{cat}: {label} (already counted)")
                continue
            used.add(base)
            share += x
            why.append(label)
        parts[cat] = {"points": round(min(1.0, share) * w, 2), "of": w, "evidence": why}
    total = round(sum(x["points"] for x in parts.values()), 1)
    ceiling = 100.0
    if ctx.flow_mode == "B": ceiling -= sc.weights["order_flow"] * (1 - cap)
    if "intermarket data" in missing: ceiling -= sc.weights["intermarket"]
    if "reviewed fundamental outlook" in missing: ceiling -= sc.weights["fundamental"]
    return {"total": total, "grade": grade(total, sc), "attainable": ceiling, "parts": parts, "missing": missing,
            "not_double_counted": dropped, "note": "Experimental checklist total, not a probability of winning."}


def grade(total: float, sc: Scoring) -> str:
    return next(g for g, lo in sorted(sc.grades.items(), key=lambda x: -x[1]) if total >= lo)
