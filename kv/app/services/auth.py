"""认证与会话的业务规则。

路由只负责解析请求，这里决定：能不能初始化、密码是否合格、失败几次就限流、
会话什么时候失效。所有失败都以领域异常抛出，由全局处理器映射成 HTTP 响应。
"""

from __future__ import annotations

from typing import Any

from ..core import security
from ..core.config import settings
from ..domain import AuthRequiredError, ConflictError, ForbiddenError, NotFoundError, RateLimitedError
from ..repositories import users

SETUP_LIMIT = 5
SETUP_WINDOW = 300


def _limited(key: str, limit: int, window: int, message: str) -> None:
    result = security.rate_limit(key, limit, window)
    if not result.allowed:
        raise RateLimitedError(message, retry_after=result.retry_after)


def state(token: str | None) -> dict[str, Any]:
    """初始化状态 + 当前登录用户，供前端决定显示登录页还是后台。"""
    user = users.session_user(token)
    return {
        "initialized": users.count_users() > 0,
        "user": {"username": user["username"]} if user else None,
    }


def setup(*, token: str, username: str, password: str, user_agent: str, ip: str) -> dict[str, Any]:
    """首次初始化管理员，成功即登录。"""
    if users.count_users() > 0:
        raise ConflictError("管理员已存在，请直接登录")
    _limited(f"setup:{ip}", SETUP_LIMIT, SETUP_WINDOW, "尝试次数过多，请稍后再试")
    if not security.safe_compare(token.strip(), settings.setup_token()):
        raise ForbiddenError("授权码不正确")

    user = users.create_user(username, password)  # ValueError → 由路由层前的校验保证不会发生
    session, _ = users.create_session(user["id"], user_agent=user_agent, ip=ip)
    return {"user": user, "session": session}


def login(*, username: str, password: str, user_agent: str, ip: str) -> dict[str, Any]:
    """校验用户名密码，返回新会话；按 IP 与账号双维度限流。"""
    account = username.strip().lower()
    _limited(
        f"login-ip:{ip}",
        settings.login_limit,
        settings.login_window,
        "登录尝试过于频繁",
    )
    _limited(
        f"login-user:{account}",
        settings.login_limit,
        settings.login_window,
        "登录尝试过于频繁",
    )

    row = users.get_by_username(username.strip())
    if row is None or not security.verify_password(password, row["password_hash"]):
        raise AuthRequiredError("用户名或密码不正确")

    security.rate_limit_reset(f"login-ip:{ip}")
    security.rate_limit_reset(f"login-user:{account}")
    users.touch_login(row["id"])
    session, expires = users.create_session(row["id"], user_agent=user_agent, ip=ip)
    return {"user": {"username": row["username"]}, "session": session, "expires_at": expires}


def logout(token: str | None) -> None:
    if token:
        users.delete_session(token)


def require_user(token: str | None) -> dict[str, Any]:
    user = users.session_user(token)
    if user is None:
        raise AuthRequiredError("请先登录")
    return user


def change_password(*, user_id: int, username: str, current_password: str, new_password: str) -> None:
    row = users.get_by_username(username)
    if row is None:
        raise NotFoundError("用户不存在")
    if not security.verify_password(current_password, row["password_hash"]):
        raise ForbiddenError("当前密码不正确")
    from ..domain import ValidationError

    try:
        users.update_password(user_id, new_password)
    except ValueError as exc:  # 密码强度不足
        raise ValidationError(str(exc)) from exc
