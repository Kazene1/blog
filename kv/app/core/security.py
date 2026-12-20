"""密码、会话、限流等安全原语。

尽量只依赖标准库：
- 密码：scrypt（hashlib.scrypt），每个用户独立 salt，参数写在哈希串里便于将来升级。
- 会话：32 字节随机 token 放 HttpOnly Cookie，数据库只存 SHA-256 摘要。
- 限流：SQLite 固定窗口计数，多 worker 共用一份计数。
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import math
import secrets
import time
from dataclasses import dataclass

from . import db

# ---------------------------------------------------------------- 密码
_SCRYPT_N = 2 ** 14
_SCRYPT_R = 8
_SCRYPT_P = 1
_SCRYPT_DKLEN = 32


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=_SCRYPT_N,
        r=_SCRYPT_R,
        p=_SCRYPT_P,
        dklen=_SCRYPT_DKLEN,
    )
    return "$".join(
        (
            "scrypt",
            str(_SCRYPT_N),
            str(_SCRYPT_R),
            str(_SCRYPT_P),
            base64.b64encode(salt).decode(),
            base64.b64encode(digest).decode(),
        )
    )


def verify_password(password: str, stored: str) -> bool:
    try:
        scheme, n, r, p, salt_b64, digest_b64 = stored.split("$")
        if scheme != "scrypt":
            return False
        digest = hashlib.scrypt(
            password.encode("utf-8"),
            salt=base64.b64decode(salt_b64),
            n=int(n),
            r=int(r),
            p=int(p),
            dklen=len(base64.b64decode(digest_b64)),
        )
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(digest, base64.b64decode(digest_b64))


def password_problem(password: str) -> str | None:
    """返回人类可读的问题描述；None 表示通过。"""
    if len(password) < 10:
        return "密码至少 10 位"
    if len(password) > 200:
        return "密码太长"
    if password.isdigit() or password.isalpha():
        return "密码需要同时包含字母和数字"
    return None


# ---------------------------------------------------------------- 会话
SESSION_TOKEN_BYTES = 32


def new_session_token() -> str:
    return secrets.token_urlsafe(SESSION_TOKEN_BYTES)


def token_digest(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


# ---------------------------------------------------------------- 限流
@dataclass(frozen=True)
class RateResult:
    allowed: bool
    remaining: int
    retry_after: int


def rate_limit(key: str, limit: int, window_seconds: int) -> RateResult:
    """固定窗口计数；达到上限后返回 retry_after（秒）。"""
    now = time.time()
    slot = int(now // window_seconds)
    expires_at = (slot + 1) * window_seconds
    with db.connection() as conn:
        conn.execute("DELETE FROM rate_events WHERE expires_at < ?", (now,))
        conn.execute(
            "INSERT INTO rate_events(bucket_key, window_seconds, slot, count, expires_at) "
            "VALUES(?, ?, ?, 1, ?) "
            "ON CONFLICT(bucket_key, window_seconds, slot) DO UPDATE SET count = count + 1",
            (key, window_seconds, slot, expires_at),
        )
        count = db.query_scalar(
            conn,
            "SELECT count FROM rate_events WHERE bucket_key = ? AND window_seconds = ? AND slot = ?",
            (key, window_seconds, slot),
            default=0,
        )
    retry_after = max(1, math.ceil(expires_at - now))
    return RateResult(allowed=count <= limit, remaining=max(0, limit - count), retry_after=retry_after)


def rate_limit_reset(key: str) -> None:
    with db.connection() as conn:
        conn.execute("DELETE FROM rate_events WHERE bucket_key = ?", (key,))


# ---------------------------------------------------------------- 杂项
def safe_compare(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode("utf-8"), b.encode("utf-8"))
