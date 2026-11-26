from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from app.ml.catalog import CATALOG


class UserAdminUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    role: Literal["user", "admin"] | None = None
    is_active: bool | None = None


class RevealIn(BaseModel):
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=10, max_length=300)]


class ReviewModerate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    is_visible: bool


class PlanUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)] | None = None
    monthly_price_cents: int | None = Field(None, ge=0, le=10_000_000)
    yearly_price_cents: int | None = Field(None, ge=0, le=100_000_000)
    features: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]] | None = Field(None, max_length=20)
    limits: dict | None = None
    is_recommended: bool | None = None
    is_active: bool | None = None
    is_placeholder: bool | None = None

    @field_validator("limits")
    @classmethod
    def _limits(cls, v):
        if v is None:
            return v
        extra = set(v) - {"model_runs_per_day", "allowed_models"}
        if extra:
            raise ValueError(f"Unknown limit(s): {', '.join(sorted(extra))}")
        runs = v.get("model_runs_per_day")
        if runs is not None and (isinstance(runs, bool) or not isinstance(runs, int) or not 0 <= runs <= 1_000_000):
            raise ValueError("model_runs_per_day must be an integer between 0 and 1,000,000")
        allowed = v.get("allowed_models")
        if allowed is not None and (not isinstance(allowed, list) or any(a not in CATALOG for a in allowed)):
            raise ValueError("allowed_models must be a list of known model slugs")
        return v
