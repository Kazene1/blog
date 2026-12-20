"""领域层：与框架无关的类型与错误定义。"""

from .errors import (
    AuthRequiredError,
    ConflictError,
    ForbiddenError,
    KVError,
    NotFoundError,
    PayloadTooLargeError,
    RateLimitedError,
    ValidationError,
)

__all__ = [
    "AuthRequiredError",
    "ConflictError",
    "ForbiddenError",
    "KVError",
    "NotFoundError",
    "PayloadTooLargeError",
    "RateLimitedError",
    "ValidationError",
]
