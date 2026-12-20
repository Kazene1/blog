"""认证相关接口：首次初始化、登录、登出、修改密码。"""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request, Response, status
from pydantic import BaseModel, Field

from ..core import security
from ..core.config import settings
from ..repositories import users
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
    """前台/后台启动时调用：是否需要初始化、当前是否已登录。"""
    user = deps.current_user(request)
    return {
        "initialized": users.count_users() > 0,
        "user": {"username": user["username"]} if user else None,
    }


@router.post("/setup", status_code=status.HTTP_201_CREATED)
def setup(payload: SetupPayload, request: Request, response: Response) -> dict[str, object]:
    deps.ensure_same_origin(request)
    if users.count_users() > 0:
        raise HTTPException(status.HTTP_409_CONFLICT, "管理员已存在，请直接登录")
    deps.enforce_rate(f"setup:{deps.client_ip(request)}", 5, 300, "尝试次数过多，请稍后再试")
    if not security.safe_compare(payload.token.strip(), settings.setup_token()):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "授权码不正确")
    try:
        user = users.create_user(payload.username, payload.password)
    except ValueError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc
    token, _ = users.create_session(
        user["id"],
        user_agent=request.headers.get("user-agent", ""),
        ip=deps.client_ip(request),
    )
    _set_session_cookie(response, token)
    return {"ok": True, "user": {"username": user["username"]}}


@router.post("/login")
def login(payload: LoginPayload, request: Request, response: Response) -> dict[str, object]:
    deps.ensure_same_origin(request)
    ip = deps.client_ip(request)
    account = payload.username.strip()
    deps.enforce_rate(f"login-ip:{ip}", settings.login_limit, settings.login_window, "登录尝试过于频繁")
    deps.enforce_rate(f"login-user:{account.lower()}", settings.login_limit, settings.login_window, "登录尝试过于频繁")

    row = users.get_by_username(account)
    if row is None or not security.verify_password(payload.password, row["password_hash"]):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "用户名或密码不正确")
    security.rate_limit_reset(f"login-ip:{ip}")
    security.rate_limit_reset(f"login-user:{account.lower()}")

    users.touch_login(row["id"])
    token, expires = users.create_session(
        row["id"], user_agent=request.headers.get("user-agent", ""), ip=ip
    )
    _set_session_cookie(response, token)
    return {"ok": True, "user": {"username": row["username"]}, "expires_at": expires}


@router.post("/logout")
def logout(request: Request, response: Response) -> dict[str, bool]:
    deps.ensure_same_origin(request)
    token = deps.session_token(request)
    if token:
        users.delete_session(token)
    response.delete_cookie(settings.session_cookie, path="/")
    return {"ok": True}


@router.get("/me")
def me(request: Request) -> dict[str, object]:
    user = deps.require_user(request)
    return {"user": {"id": user["id"], "username": user["username"]}}


@router.post("/password")
def change_password(payload: PasswordPayload, request: Request) -> dict[str, bool]:
    user = deps.require_user(request)
    row = users.get_by_username(user["username"])
    if row is None or not security.verify_password(payload.current_password, row["password_hash"]):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "当前密码不正确")
    try:
        users.update_password(user["id"], payload.new_password)
    except ValueError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc
    return {"ok": True}
