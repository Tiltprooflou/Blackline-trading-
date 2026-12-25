"""Typed configuration. Unknown keys are errors, so a typo cannot silently disable a limit."""
from __future__ import annotations

import os
from datetime import date
from functools import lru_cache
from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, PositiveFloat, model_validator

from . import ROOT


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Risk(Strict):
    max_daily_loss_usd: PositiveFloat
    max_risk_per_trade_usd: PositiveFloat | None = None
    max_trades_per_session: int = Field(ge=1)
    cooldown_after_loss_min: float = Field(ge=0)
    stop_after_win_grades: list[str]
    min_reward_risk: PositiveFloat
    preferred_reward_risk: PositiveFloat
    max_open_theses: int = Field(ge=1)
    no_size_up_after_loss: bool
    enforce_entry_windows: bool


class Session(Strict):
    monitor: tuple[str, str]
    entry_from: str
    mode: Literal["trade", "research", "off"]


class Alerts(Strict):
    min_score: float
    uncertain_regime_extra: float = 0


class Data(Strict):
    max_bar_age_sec: int
    max_account_age_sec: int
    licensed_sources: list[str] = []


class Window(Strict):
    before_min: float
    after_min: float


class EventRules(Strict):
    high: Window
    medium: Window
    same_day_yellow_min: float


class Milestone(Strict):
    monthly_payout_usd: PositiveFloat
    profit_split: float = Field(gt=0, le=1)


class Founder(Strict):
    version: int
    risk: Risk
    baseline_contracts: dict[str, int]
    sessions: dict[str, Session]
    instruments: list[str]
    alerts: Alerts
    data: Data
    events: EventRules
    milestone: Milestone


class Drawdown(Strict):
    type: Literal["trailing_intraday", "trailing_eod", "static"]
    amount: PositiveFloat
    locks_at: float | None = None


class AccountRules(Strict):
    id: str
    firm: str
    verified_on: date | None = None
    source_url: str | None = None
    starting_balance: PositiveFloat
    drawdown: Drawdown
    firm_daily_loss_limit: PositiveFloat | None = None
    max_minis: PositiveFloat
    allowed_products: list[str]
    flat_by: str
    news_trading_allowed: bool | None = None
    automation_allowed: bool | None = None
    commission_per_side: dict[str, float | None]


class Accounts(Strict):
    max_verification_age_days: int
    accounts: list[AccountRules]

    def get(self, account_id: str) -> AccountRules | None:
        return next((a for a in self.accounts if a.id == account_id), None)


class Scoring(Strict):
    version: int
    weights: dict[str, float]
    grades: dict[str, float]
    mode_b_order_flow_cap: float = Field(ge=0, le=1)

    @model_validator(mode="after")
    def _total(self):
        if abs(sum(self.weights.values()) - 100) > 1e-9:
            raise ValueError("scoring weights must add up to 100")
        return self


def config_dir() -> Path:
    return Path(os.environ.get("BLACKLINE_CONFIG", ROOT / "config"))


def var_dir() -> Path:
    p = Path(os.environ.get("BLACKLINE_VAR", ROOT / "var"))
    p.mkdir(parents=True, exist_ok=True)
    return p


def _yaml(name: str) -> dict:
    return yaml.safe_load((config_dir() / name).read_text())


@lru_cache
def founder() -> Founder:
    return Founder.model_validate(_yaml("founder.yaml"))


@lru_cache
def scoring() -> Scoring:
    return Scoring.model_validate(_yaml("scoring.yaml"))


@lru_cache
def raw(name: str) -> dict:
    return _yaml(name)


def accounts() -> Accounts | None:
    """None until the founder creates accounts.yaml. Callers must treat None as 'no trading'."""
    f = config_dir() / "accounts.yaml"
    return Accounts.model_validate(yaml.safe_load(f.read_text())) if f.exists() else None
