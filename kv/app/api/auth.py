"""认证接口：首次初始化、登录、登出、修改密码。只做参数解析与响应组装。"""

from __future__ import annotations

from fastapi import APIRouter, Request, Response, status
from pydantic import BaseModel, Field

from ..core.config import settings
from ..services import auth as auth_service
from . import deps

router = APIRouter(prefix="/api/auth", tags=["auth"])


class SetupPayload(BaseModel):
    token: str = Field(min_length=1, max_length=200)
    username: str = Field(min_length=3, max_length=32)
    password: str = Field(min_length=10, max_length=200)


class LoginPayload(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=200)


class PasswordPayload(BaseModel):
    current_password: str = Field(min_length=1, max_length=200)
    new_password: str = Field(min_length=10, max_length=200)


def _set_session_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        key=settings.session_cookie,
        value=token,
        max_age=settings.session_ttl_hours * 3600,
        httponly=True,
        secure=settings.secure_cookie,
        samesite="lax",
        path="/",
    )


@router.get("/state")
def auth_state(request: Request) -> dict[str, object]:
    return auth_service.state(deps.session_token(request))


@router.post("/setup", status_code=status.HTTP_201_CREATED)
def setup(payload: SetupPayload, request: Request, response: Response) -> dict[str, object]:
    deps.ensure_same_origin(request)
    result = auth_service.setup(
        token=payload.token,
        username=payload.username,
        password=payload.password,
        user_agent=request.headers.get("user-agent", ""),
        ip=deps.client_ip(request),
    )
    _set_session_cookie(response, result["session"])
    return {"ok": True, "user": {"username": result["user"]["username"]}}


@router.post("/login")
def login(payload: LoginPayload, request: Request, response: Response) -> dict[str, object]:
    deps.ensure_same_origin(request)
    result = auth_service.login(
        username=payload.username,
        password=payload.password,
        user_agent=request.headers.get("user-agent", ""),
        ip=deps.client_ip(request),
    )
    _set_session_cookie(response, result["session"])
    return {"ok": True, "user": result["user"], "expires_at": result["expires_at"]}


@router.post("/logout")
def logout(request: Request, response: Response) -> dict[str, bool]:
    deps.ensure_same_origin(request)
    auth_service.logout(deps.session_token(request))
    response.delete_cookie(settings.session_cookie, path="/")
    return {"ok": True}


@router.get("/me")
def me(request: Request) -> dict[str, object]:
    user = deps.require_user(request)
    return {"user": {"id": user["id"], "username": user["username"]}}


@router.post("/password")
def change_password(payload: PasswordPayload, request: Request) -> dict[str, bool]:
    user = deps.require_user(request)
    auth_service.change_password(
        user_id=user["id"],
        username=user["username"],
        current_password=payload.current_password,
        new_password=payload.new_password,
    )
    return {"ok": True}
