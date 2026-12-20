"""路由层公共依赖：客户端 IP、会话鉴权、同源校验、限流。"""

from __future__ import annotations

from typing import Any
from urllib.parse import urlparse

from fastapi import HTTPException, Request, status

from ..core import security
from ..core.config import settings
from ..repositories import users

MUTATING_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


def client_ip(request: Request) -> str:
    if settings.behind_proxy:
        forwarded = request.headers.get("x-forwarded-for") or ""
        if forwarded:
            return forwarded.split(",")[0].strip()[:64]
        real = request.headers.get("x-real-ip")
        if real:
            return real.strip()[:64]
    return (request.client.host if request.client else "unknown")[:64]


def origin_host(value: str) -> str:
    parsed = urlparse(value or "")
    return (parsed.netloc or "").lower()


def ensure_same_origin(request: Request) -> None:
    """拒绝跨站写请求（配合 SameSite Cookie，挡住 CSRF）。

    浏览器对跨站 POST 一定会带 Origin；这里只要带了且与当前 Host 不一致就拒绝。
    没有 Origin/Referer 的请求（curl、服务端脚本）不由这条规则保护，仍需有效会话。
    """
    if request.method not in MUTATING_METHODS:
        return
    expected = (request.headers.get("host") or "").lower()
    if not expected:
        return
    origin = request.headers.get("origin")
    if origin and origin != "null" and origin_host(origin) != expected:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "跨站请求被拒绝")
    if not origin:
        referer = request.headers.get("referer")
        if referer and origin_host(referer) != expected:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "跨站请求被拒绝")


def session_token(request: Request) -> str | None:
    return request.cookies.get(settings.session_cookie)


def current_user(request: Request) -> dict[str, Any] | None:
    return users.session_user(session_token(request))


def require_user(request: Request) -> dict[str, Any]:
    ensure_same_origin(request)
    user = current_user(request)
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "请先登录")
    return user


def enforce_rate(key: str, limit: int, window: int, message: str = "操作太频繁，请稍后再试") -> None:
    result = security.rate_limit(key, limit, window)
    if not result.allowed:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            message,
            headers={"Retry-After": str(result.retry_after)},
        )
