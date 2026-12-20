"""领域错误：业务代码只抛这些异常，HTTP 状态码由 `main.py` 统一映射。

这样做的好处：
- repository / service 层不依赖 FastAPI，可以单独测试；
- 新增接口时不必再逐处 `raise HTTPException(...)`，也不会漏掉状态码；
- 响应体结构与错误码集中在一处，前端可以稳定地按 `code` 判断。
"""

from __future__ import annotations

from typing import Any


class KVError(Exception):
    """所有业务异常的基类。"""

    status_code: int = 400
    code: str = "bad_request"

    def __init__(
        self,
        message: str,
        *,
        status_code: int | None = None,
        code: str | None = None,
        headers: dict[str, str] | None = None,
        extra: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        if status_code is not None:
            self.status_code = status_code
        if code is not None:
            self.code = code
        self.headers = headers or {}
        self.extra = extra or {}

    def to_payload(self) -> dict[str, Any]:
        payload: dict[str, Any] = {"detail": self.message, "code": self.code}
        payload.update(self.extra)
        return payload


class ValidationError(KVError):
    """字段/业务校验不通过。默认 400（Pydantic 的结构校验仍是 FastAPI 的 422）。"""

    status_code = 400
    code = "validation_error"


class NotFoundError(KVError):
    status_code = 404
    code = "not_found"


class ConflictError(KVError):
    status_code = 409
    code = "conflict"


class AuthRequiredError(KVError):
    status_code = 401
    code = "unauthorized"


class ForbiddenError(KVError):
    status_code = 403
    code = "forbidden"


class PayloadTooLargeError(KVError):
    status_code = 413
    code = "payload_too_large"


class RateLimitedError(KVError):
    status_code = 429
    code = "rate_limited"

    def __init__(self, message: str = "操作太频繁，请稍后再试", *, retry_after: int = 60) -> None:
        super().__init__(message, headers={"Retry-After": str(retry_after)}, extra={"retry_after": retry_after})
