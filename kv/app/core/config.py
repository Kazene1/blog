"""应用配置：全部来自环境变量，带安全默认值。

设计约束：
- 只在这里读环境变量，其它模块一律 `from app.core.config import settings`。
- 目录在导入时创建一次，失败就让进程起不来（比运行时 500 好排查）。
"""

from __future__ import annotations

import os
import secrets
from dataclasses import dataclass, field
from pathlib import Path

APP_NAME = "KV"
APP_VERSION = "2.0.0"

BASE_DIR = Path(__file__).resolve().parents[2]


def _env_bool(name: str, default: bool) -> bool:
    raw = os.environ.get(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _env_int(name: str, default: int, *, minimum: int, maximum: int) -> int:
    raw = os.environ.get(name)
    try:
        value = int(raw) if raw is not None else default
    except (TypeError, ValueError):
        return default
    return value if minimum <= value <= maximum else default


@dataclass(frozen=True)
class Settings:
    data_dir: Path = field(default_factory=lambda: Path(
        os.environ.get("KV_DATA_DIR") or BASE_DIR / "data"
    ).resolve())

    # 部署
    host: str = os.environ.get("KV_HOST", "0.0.0.0")
    port: int = _env_int("KV_PORT", 8080, minimum=1, maximum=65535)
    behind_proxy: bool = _env_bool("KV_BEHIND_PROXY", True)
    dev_mode: bool = _env_bool("KV_DEV", False)

    # 会话
    session_cookie: str = os.environ.get("KV_SESSION_COOKIE", "kv_session")
    session_ttl_hours: int = _env_int("KV_SESSION_TTL_HOURS", 24 * 7, minimum=1, maximum=24 * 90)
    secure_cookie: bool = _env_bool("KV_SECURE_COOKIE", not _env_bool("KV_DEV", False))

    # 上传
    max_upload_mb: int = _env_int("KV_MAX_UPLOAD_MB", 8, minimum=1, maximum=64)
    max_request_mb: int = _env_int("KV_MAX_REQUEST_MB", 1, minimum=1, maximum=16)

    # 限流（次数 / 窗口秒）
    login_limit: int = _env_int("KV_LOGIN_LIMIT", 8, minimum=1, maximum=1000)
    login_window: int = _env_int("KV_LOGIN_WINDOW", 300, minimum=10, maximum=86400)
    comment_limit: int = _env_int("KV_COMMENT_LIMIT", 5, minimum=1, maximum=1000)
    comment_window: int = _env_int("KV_COMMENT_WINDOW", 600, minimum=10, maximum=86400)

    # 首次初始化授权码；为空时读/生成 data/setup_token
    setup_token_env: str = os.environ.get("KV_SETUP_TOKEN", "")

    @property
    def db_path(self) -> Path:
        return self.data_dir / "kv.db"

    @property
    def media_dir(self) -> Path:
        return self.data_dir / "media"

    @property
    def setup_token_file(self) -> Path:
        return self.data_dir / "setup_token"

    @property
    def static_dir(self) -> Path:
        return BASE_DIR / "static"

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 1024 * 1024

    def setup_token(self) -> str:
        """返回首次初始化授权码。

        环境变量优先；否则从 data/setup_token 读取，不存在时生成 12 位随机码
        并以 0600 权限写入（只有能读数据目录的人才能初始化管理员）。
        """
        if self.setup_token_env:
            return self.setup_token_env
        path = self.setup_token_file
        try:
            token = path.read_text(encoding="utf-8").strip()
            if token:
                return token
        except OSError:
            pass
        token = secrets.token_urlsafe(9)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(token + "\n", encoding="utf-8")
        try:
            path.chmod(0o600)
        except OSError:
            pass
        return token


settings = Settings()

for _directory in (settings.data_dir, settings.media_dir):
    _directory.mkdir(parents=True, exist_ok=True)
