"""The decision council: blind independent reports, then reconciliation by evidence.

There is no vote. A single hard objection outweighs any number of agreeing agents.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import datetime
from typing import Literal

from pydantic import Field

from .config import Founder, Strict
from .events import EventStatus
from .ledger import Ledger, canonical, digest
from .regime import HALT
from .risk import Decision

STATES = ["MONITOR", "PREPARING", "ARMED", "QUALIFIED", "REJECTED", "INVALIDATED", "EXPIRED", "NO TRADE"]
NEXT = {
    "MONITOR": {"PREPARING", "ARMED", "QUALIFIED", "REJECTED", "INVALIDATED", "EXPIRED", "NO TRADE"},
    "PREPARING": {"MONITOR", "ARMED", "QUALIFIED", "REJECTED", "INVALIDATED", "EXPIRED"},
    "ARMED": {"PREPARING", "QUALIFIED", "REJECTED", "INVALIDATED", "EXPIRED"},
    "QUALIFIED": {"ARMED", "INVALIDATED", "EXPIRED", "REJECTED"},      # ARMED again when someone adds a significant objection
    "REJECTED": set(), "INVALIDATED": set(), "EXPIRED": set(), "NO TRADE": {"MONITOR"},
}


class Statement(Strict):
    kind: Literal["fact", "observation", "assumption", "hypothesis", "unavailable"]
    text: str
    source: str = Field(description="Where this comes from: a key in the evidence packet, or a named publication")


class Report(Strict):
    """What every council member submits."""
    agent: str
    direction: Literal["long", "short", "neutral", "unavailable"]
    evidence_confidence: Literal["high", "medium", "low", "none"] = Field(description="Confidence in the evidence, not in the trade")
    supporting: list[Statement]
    contradicting: list[Statement]
    data_freshness: str
    invalidation: list[str]
    recommendation: Literal["support", "wait", "oppose", "no_trade", "abstain"]
    objection: Literal["none", "minor", "significant", "critical", "insufficient_evidence"]
    summary: str


class Round:
    """One blind round. Nobody can read another report until every report is sealed."""

    def __init__(self, plan_id: str, required: list[str], ledger: Ledger, now: datetime):
        self.id, self.required, self.led, self.now = plan_id, list(required), ledger, now
        self._sealed: dict[str, Report] = {}
        self._hash: dict[str, str] = {}
        self.revealed = False

    def submit(self, r: Report) -> str:
        if self.revealed:
            raise PermissionError("the round is revealed: late reports are not accepted")
        if r.agent in self._sealed:
            raise PermissionError(f"{r.agent} already submitted and cannot revise before the reveal")
        h = digest(self.id, canonical(r.model_dump()))
        self._sealed[r.agent], self._hash[r.agent] = r.model_copy(deep=True), h
        self.led.append("report.sealed", {"agent": r.agent, "hash": h}, r.agent, ref=self.id, ts=self.now)
        return h

    def read(self, reader: str) -> dict[str, Report]:
        return dict(self._sealed) if self.revealed else {k: v for k, v in self._sealed.items() if k == reader}

    @property
    def missing(self) -> list[str]:
        return [a for a in self.required if a not in self._sealed]

    def reveal(self, *, deadline_passed: bool = False) -> dict[str, Report]:
        if self.missing and not deadline_passed:
            raise PermissionError(f"waiting for {', '.join(self.missing)}")
        for a, r in self._sealed.items():
            if digest(self.id, canonical(r.model_dump())) != self._hash[a]:
                raise RuntimeError(f"{a}'s report changed after it was sealed")
        self.revealed = True
        self.led.append("report.revealed", {"reports": {k: v.model_dump() for k, v in self._sealed.items()}, "missing": self.missing}, "ATLAS", ref=self.id, ts=self.now)
        return dict(self._sealed)


@dataclass
class Outcome:
    state: str
    reasons: list[str]
    conflicts: list[dict] = field(default_factory=list)
    escalate: bool = False

    def as_dict(self):
        return asdict(self)


def decide(*, direction: str, reports: dict[str, Report], missing: list[str], score: dict, risk: Decision | None, events: EventStatus,
           data_ok: bool, plan_reject: str, regime: dict, cfg: Founder, resolutions: dict[str, str] | None = None) -> Outcome:
    """ATLAS's rulebook. Checks run from hardest to softest and the first block wins.
    `resolutions` maps a conflict id to the evidence that settles it. Critical objections and risk
    rejections cannot be settled this way: a new plan is needed."""
    resolved = resolutions or {}
    opposite = {"long": "short", "short": "long"}[direction]
    conflicts = []
    for a, r in reports.items():
        if r.objection in ("significant", "critical"):
            conflicts.append({"id": f"{a}:objection", "agent": a, "level": r.objection, "about": r.summary})
        elif r.direction == opposite and a != "FORTRESS":
            conflicts.append({"id": f"{a}:direction", "agent": a, "level": "significant", "about": f"{a} reads the market {opposite}: {r.summary}"})
    for c in conflicts:
        c["resolution"] = resolved.get(c["id"]) if c["level"] != "critical" else None
    open_ = [c for c in conflicts if not c["resolution"]]
    critical = [c for c in open_ if c["level"] == "critical"]

    def out(state, *why, escalate=False):
        return Outcome(state, list(why), conflicts, escalate)

    if not data_ok:
        return out("MONITOR", "Market data is stale or failed its checks. Recommendations are suspended.", escalate=True)
    if events.blocks_entries:
        return out("MONITOR", *events.reasons)
    if why := HALT.get(regime.get("label")):
        return out("MONITOR", f"Suspended, {regime['label']}: {why}", escalate=True)
    if plan_reject:
        return out("REJECTED", f"The plan fails its own rules: {plan_reject}")
    if risk is None:
        return out("PREPARING", "Waiting for a FORTRESS decision. Nothing can qualify without one.")
    if risk.verdict == "REJECT":
        return out("REJECTED", *(f"FORTRESS: {c.name}: {c.detail}" for c in risk.failures))
    if critical:
        return out("REJECTED", *(f"{c['agent']} critical objection: {c['about']}" for c in critical), escalate=True)
    if missing:
        return out("PREPARING", f"No report from {', '.join(missing)}")
    if score["total"] < 70:
        return out("REJECTED", f"Score {score['total']:.10g} is below 70")
    need = cfg.alerts.min_score + (cfg.alerts.uncertain_regime_extra if regime.get("uncertain") else 0)
    if score["total"] < need:
        return out("MONITOR", f"Score {score['total']:.10g} is on the watchlist, {need:.10g} is needed" + (" in an unclear regime" if regime.get("uncertain") else ""))
    if open_:
        return out("ARMED", *(f"Unresolved: {c['about']}" for c in open_), escalate=True)
    return out("QUALIFIED", f"Score {score['total']:.10g}, FORTRESS {risk.verdict} for {risk.max_qty}, no unresolved objection. The founder decides.")


SEVERITY = ["none", "insufficient_evidence", "minor", "significant", "critical"]


def advance(current: str, new: str) -> str:
    if new != current and new not in NEXT[current]:
        raise ValueError(f"{current} cannot become {new}")
    return new
