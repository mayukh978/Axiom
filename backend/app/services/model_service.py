"""Runs a model for a user: quota check, execution, audit trail."""
from time import perf_counter

import numpy as np
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.ml.engine import ModelInputError, RunConfig, execute, load_dataframe
from app.models import ModelExecution, PricingPlan, User, UserSubscription
from app.schemas.models import ModelRunIn
from app.services.logging_service import log_event
from app.utils.timeutil import utcnow

DEFAULT_LIMITS = {"model_runs_per_day": 20}


def plan_limits(db: Session, user: User) -> dict:
    sub = db.scalar(select(UserSubscription).where(UserSubscription.user_id == user.id,
                                                   UserSubscription.status == "active")
                    .order_by(UserSubscription.started_at.desc()))
    plan = db.get(PricingPlan, sub.plan_id) if sub else db.scalar(select(PricingPlan).where(PricingPlan.slug == "free"))
    return (plan.limits if plan and plan.limits else DEFAULT_LIMITS)


def runs_today(db: Session, user: User) -> int:
    start = utcnow().replace(hour=0, minute=0, second=0, microsecond=0)
    return db.scalar(select(func.count(ModelExecution.id)).where(
        ModelExecution.user_id == user.id, ModelExecution.created_at >= start)) or 0


def _check_quota(db: Session, user: User, slug: str) -> None:
    if user.role == "admin":
        return
    limits = plan_limits(db, user)
    allowed = limits.get("allowed_models")  # optional per-plan model gating
    if allowed is not None and slug not in allowed:
        raise HTTPException(403, "This model is not included in your plan")
    cap = limits.get("model_runs_per_day")
    if cap is not None and runs_today(db, user) >= cap:
        raise HTTPException(429, f"Daily model execution limit reached ({cap}). It resets at 00:00 UTC.")


def _record(db, user, slug, body, status, *, metrics=None, n_rows=None, error=None, ms=None, ip=None):
    row = ModelExecution(
        user_id=user.id, model_type=slug, status=status, metrics=metrics, n_rows=n_rows, error=error, duration_ms=ms,
        parameters={"params": body.params, "feature_columns": body.feature_columns,
                    "target_column": body.target_column, "test_size": body.test_size,
                    "random_state": body.random_state, "standardize": body.standardize})
    db.add(row)
    db.commit()
    log_event(db, "model_run", f"{slug} {status}", user_id=user.id, ip=ip,
              level="info" if status == "success" else "warning",
              details={"execution_id": row.id, "n_rows": n_rows})
    return row


def run_model(db: Session, user: User, slug: str, body: ModelRunIn, ip: str | None = None) -> dict:
    _check_quota(db, user, slug)
    cfg = RunConfig(features=body.feature_columns, target=body.target_column, params=body.params,
                    test_size=body.test_size, random_state=body.random_state, standardize=body.standardize,
                    missing=body.missing, predict_rows=body.predict_rows)
    t0 = perf_counter()
    try:
        result = execute(slug, load_dataframe(body.csv_text, body.data), cfg)
    except ModelInputError as e:
        _record(db, user, slug, body, "error", error=str(e), ms=(perf_counter() - t0) * 1000, ip=ip)
        raise HTTPException(422, str(e))
    except (ValueError, np.linalg.LinAlgError) as e:
        _record(db, user, slug, body, "error", error=f"Fit failed ({type(e).__name__})",
                ms=(perf_counter() - t0) * 1000, ip=ip)
        raise HTTPException(422, "The model could not be fitted on this data. Check for constant or degenerate columns.")
    ms = (perf_counter() - t0) * 1000
    row = _record(db, user, slug, body, "success", metrics=result["metrics"], n_rows=result["n_rows_used"], ms=ms, ip=ip)
    result.update(execution_id=row.id, duration_ms=round(ms, 1))
    return result
