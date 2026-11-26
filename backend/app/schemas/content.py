from typing import Annotated, Literal

from app.schemas.types import UtcDatetime
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

ALLOWED_SOCIAL = {"linkedin", "github", "twitter", "website"}


def _safe_url(v: str | None, allow_relative: bool = False) -> str | None:
    if v in (None, ""):
        return None
    v = v.strip()
    ok = v.startswith(("https://", "http://")) or (allow_relative and v.startswith("/assets/"))
    if not ok or len(v) > 500:
        raise ValueError("Must be an http(s) URL")  # blocks javascript:, data: etc.
    return v


class ReviewIn(BaseModel):
    rating: int = Field(ge=1, le=5)
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=10, max_length=1000)]


class ReviewOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    display_name: str
    rating: int
    text: str
    avatar_url: str | None
    is_demo: bool
    created_at: UtcDatetime


class PlanOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    slug: str
    name: str
    monthly_price_cents: int
    yearly_price_cents: int
    is_placeholder: bool
    is_recommended: bool
    features: list[str] | None
    limits: dict | None


class TeamIn(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    role_title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    bio: Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)] | None = None
    image_url: str | None = None
    social_links: dict[str, str] | None = None

    @field_validator("image_url")
    @classmethod
    def _img(cls, v):
        return _safe_url(v, allow_relative=True)

    @field_validator("social_links")
    @classmethod
    def _social(cls, v):
        if not v:
            return None
        bad = set(v) - ALLOWED_SOCIAL
        if bad:
            raise ValueError(f"Unsupported link type(s): {', '.join(sorted(bad))}")
        return {k: _safe_url(u) for k, u in v.items() if u}


class TeamOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    role_title: str
    bio: str | None
    image_url: str | None
    social_links: dict | None


class CheckoutIn(BaseModel):
    plan_slug: Annotated[str, StringConstraints(min_length=1, max_length=30, pattern=r"^[a-z0-9-]+$")]
    billing_period: Literal["monthly", "yearly"] = "monthly"
