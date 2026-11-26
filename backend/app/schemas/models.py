from typing import Any, Literal

from app.schemas.types import UtcDatetime
from pydantic import BaseModel, ConfigDict, Field


class ModelRunIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    csv_text: str | None = Field(None, max_length=1_000_000, description="CSV file contents")
    data: dict[str, list[float | int | str | None]] | None = Field(None, description="Column name -> values")
    feature_columns: list[str] = Field(min_length=1, max_length=50)
    target_column: str | None = Field(None, max_length=100)
    params: dict[str, Any] = Field(default_factory=dict)
    test_size: float = Field(0.2, ge=0.1, le=0.5)
    random_state: int = Field(42, ge=0, le=2**31 - 1)
    standardize: bool = True
    missing: Literal["drop", "error"] = "drop"
    predict_rows: list[list[float]] | None = Field(None, max_length=1000)


class CsvIn(BaseModel):
    csv_text: str = Field(min_length=1, max_length=1_000_000)


class ExecutionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    model_type: str
    parameters: dict | None
    metrics: dict | None
    n_rows: int | None
    status: str
    error: str | None
    duration_ms: float | None
    created_at: UtcDatetime
