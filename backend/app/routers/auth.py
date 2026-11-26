from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.deps import get_current_user, get_optional_user
from app.core.security import COOKIE_NAME, create_access_token
from app.database import get_db
from app.models import User
from app.schemas.auth import LoginIn, RegisterIn, UserOut
from app.services import auth_service
from app.services.logging_service import log_event

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _ip(request: Request) -> str | None:
    return request.client.host if request.client else None


def _set_cookie(response: Response, user_id: int) -> None:
    s = get_settings()
    response.set_cookie(COOKIE_NAME, create_access_token(user_id), httponly=True,
                        secure=s.cookie_secure, samesite="lax",
                        max_age=s.access_token_minutes * 60, path="/")


def _raise(e: auth_service.AuthError):
    from fastapi import HTTPException
    raise HTTPException(status_code=e.status_code, detail=e.detail)


@router.post("/register", response_model=UserOut, status_code=201)
def register(body: RegisterIn, request: Request, response: Response, db: Session = Depends(get_db)):
    try:
        user = auth_service.register_user(db, body.email, body.password, body.display_name, _ip(request))
    except auth_service.AuthError as e:
        _raise(e)
    _set_cookie(response, user.id)
    return user 

@router.post("/login", response_model=UserOut)
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    try:
        user = auth_service.authenticate(db, body.email, body.password, _ip(request))
    except auth_service.AuthError as e:
        _raise(e)
    _set_cookie(response, user.id)
    return user


@router.post("/logout", status_code=204)
def logout(request: Request, response: Response, user: User | None = Depends(get_optional_user),
           db: Session = Depends(get_db)):
    if user:
        log_event(db, "logout", "User logged out", user_id=user.id, ip=_ip(request))
    response.delete_cookie(COOKIE_NAME, path="/")


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(get_current_user)):
    return user
