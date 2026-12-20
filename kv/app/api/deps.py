"""路由层公共依赖：客户端 IP、同源校验、会话鉴权。

这里只做「从请求里取信息」和「挡住明显不该进来的请求」；
真正的业务判断（密码、限流、状态机）在 `services/` 里。
"""

from __future__ import annotations

from typing import Any
from urllib.parse import urlparse

from fastapi import Request

from ..core.config import settings
from ..domain import ForbiddenError
from ..services import auth as auth_service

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
    return (urlparse(value or "").netloc or "").lower()


def ensure_same_origin(request: Request) -> None:
    """拒绝跨站写请求（配合 SameSite Cookie，挡住 CSRF）。

    浏览器对跨站 POST 一定会带 Origin；只要带了且与当前 Host 不一致就拒绝。
    没有 Origin/Referer 的请求（curl、服务端脚本）不受这条规则约束，仍需有效会话。
    """
    if request.method not in MUTATING_METHODS:
        return
    expected = (request.headers.get("host") or "").lower()
    if not expected:
        return
    origin = request.headers.get("origin")
    if origin and origin != "null" and origin_host(origin) != expected:
        raise ForbiddenError("跨站请求被拒绝")
    if not origin:
        referer = request.headers.get("referer")
        if referer and origin_host(referer) != expected:
            raise ForbiddenError("跨站请求被拒绝")


def session_token(request: Request) -> str | None:
    return request.cookies.get(settings.session_cookie)


def current_user(request: Request) -> dict[str, Any] | None:
    return auth_service.require_user(session_token(request)) if session_token(request) else None


def require_user(request: Request) -> dict[str, Any]:
    ensure_same_origin(request)
    return auth_service.require_user(session_token(request))
