"""Shadow trading. Plans are recorded before the outcome exists, in a separate book from live results."""
from __future__ import annotations

from dataclasses import replace
from datetime import datetime

import numpy as np

from .backtest import metrics, play
from .features import Ctx
from .ledger import Ledger
from .setups import Candidate

import pandas as pd

WHY = {"rejected", "skipped", "qualified", "variant"}


def variants(c: Candidate) -> dict[str, Candidate]:
    """Alternatives to the plan, fixed at the same moment as the plan itself."""
    d = abs(c.entry - c.stop)
    tgt = lambda r: c.entry + c.side * r * d
    return {"stop 1.5x wider": replace(c, stop=c.entry - c.side * 1.5 * d), "target 1R": replace(c, target=tgt(1)),
            "target 2R": replace(c, target=tgt(2)), "target 3R": replace(c, target=tgt(3))}


class Shadow:
    def __init__(self, ledger: Ledger):
        if ledger.book != "shadow":
            raise ValueError("shadow results may only be written to the shadow book")
        self.led = ledger

    def record(self, plan_id: str, symbol: str, c: Candidate, why: str, reasons: list[str], *, now: datetime,
               with_variants: bool = True, replay: bool = False) -> list[str]:
        """`now` is when the plan was recorded. Resolution ignores every bar that opened before it."""
        if why not in WHY:
            raise ValueError(f"why must be one of {sorted(WHY)}")
        if next(self.led.records("plan", ref=plan_id), None):
            raise ValueError(f"plan {plan_id} is already recorded")
        plans = {plan_id: (c, why)} | ({f"{plan_id}/{k}": (v, "variant") for k, v in variants(c).items()} if with_variants else {})
        for pid, (x, w) in plans.items():
            self.led.append("plan", {"symbol": symbol, "why": w, "reasons": reasons, "recorded_at": now.isoformat(), "replay": replay,
                                     "bars_to_expiry": x.expiry - x.bar, **x.as_dict()}, "SHADOW", ref=pid)
        return list(plans)

    def resolve(self, ctx: Ctx, symbol: str) -> int:
        """Fills in outcomes for open plans on `symbol`. Returns how many were settled."""
        done = {r["ref"] for r in self.led.records("outcome")}
        n = 0
        for r in list(self.led.records("plan")):
            p = r["payload"]
            if r["ref"] in done or p["symbol"] != symbol:
                continue
            first = int(np.searchsorted(ctx.t, pd.Timestamp(p["recorded_at"]), side="left"))
            if first >= ctx.n:
                continue
            c = Candidate(p["model"], p["side"], first - 1, p["entry_type"], p["entry"], p["stop"], p["target"], p["target_basis"], first - 1 + p["bars_to_expiry"], p["invalidation"])
            f = play(ctx, c, first)
            if f.status == "open":
                continue
            d = abs(c.entry - c.stop)
            res = {"status": f.status, "reason": f.reason, "r": round(f.points / d, 3) if f.status == "filled" else None,
                   "mae_r": round(f.mae / d, 3), "mfe_r": round(f.mfe / d, 3), "hypothetical": True}
            self.led.append("outcome", res, "SHADOW", ref=r["ref"])
            n += 1
        return n

    def report(self) -> dict:
        """Average hypothetical R by why the plan was not a live trade. Before commission, after slippage."""
        plans = {r["ref"]: r["payload"] for r in self.led.records("plan")}
        rows = [{**plans[o["ref"]], **o["payload"], "variant": o["ref"].split("/", 1)[1] if "/" in o["ref"] else "as planned"}
                for o in self.led.records("outcome") if o["payload"]["status"] == "filled"]
        if not rows:
            return {"label": "HYPOTHETICAL", "resolved": 0}
        t = pd.DataFrame(rows).assign(pnl=lambda x: x.r)
        t = t.drop(columns=["mae_r", "mfe_r"])
        base = t[t.variant == "as planned"]
        cut = lambda d, k: {str(a): {m: metrics(g).get(m) for m in ("trades", "sample", "win_rate", "expectancy_r", "expectancy_r_90ci")} for a, g in d.groupby(k)}
        return {"label": "HYPOTHETICAL", "resolved": len(base), "by_decision": cut(base, "why"), "by_model": cut(base, "model"), "by_variant": cut(t, "variant")}
