from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.deps import get_current_user
from app.database import get_db
from app.ml.catalog import CATALOG
from app.ml.engine import ModelInputError, describe_csv
from app.models import ModelExecution, User
from app.schemas.models import CsvIn, ExecutionOut, ModelRunIn
from app.services import model_service

router = APIRouter(prefix="/api/models", tags=["models"])


@router.get("")
def list_models():
    """Public catalogue: descriptions, assumptions, LaTeX maths and parameter specs."""
    return {"models": list(CATALOG.values())}


@router.get("/history")
def history(limit: int = Query(50, ge=1, le=100), offset: int = Query(0, ge=0),
            user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    where = ModelExecution.user_id == user.id
    total = db.scalar(select(func.count(ModelExecution.id)).where(where))
    rows = db.scalars(select(ModelExecution).where(where)
                      .order_by(ModelExecution.created_at.desc(), ModelExecution.id.desc())
                      .limit(limit).offset(offset)).all()
    return {"total": total, "items": [ExecutionOut.model_validate(r) for r in rows],
            "runs_today": model_service.runs_today(db, user),
            "daily_limit": None if user.role == "admin" else model_service.plan_limits(db, user).get("model_runs_per_day")}


@router.post("/parse-csv")
def parse_csv(body: CsvIn, user: User = Depends(get_current_user)):
    """Validate a CSV and describe its columns (used by the upload UI)."""
    try:
        return describe_csv(body.csv_text)
    except ModelInputError as e:
        raise HTTPException(422, str(e))


def _register(slug: str, spec: dict) -> None:
    def endpoint(body: ModelRunIn, request: Request, user: User = Depends(get_current_user),
                 db: Session = Depends(get_db)):
        return model_service.run_model(db, user, slug, body, request.client.host if request.client else None)
    endpoint.__name__ = f"run_{slug.replace('-', '_')}"
    router.add_api_route(f"/{slug}", endpoint, methods=["POST"], summary=f"Run {spec['name']}",
                         description=spec["summary"], response_model=None)


for _slug, _spec in CATALOG.items():
    _register(_slug, _spec)
