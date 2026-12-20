"""站点设置读写：键值表 + 默认值合并 + 类型收敛。"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from ..core import db
from ..core.schema import DEFAULT_SETTINGS, PUBLIC_SETTING_KEYS

BOOL_KEYS = {"comments_enabled", "comments_need_review", "allow_guest_comments"}
INT_KEYS = {"posts_per_page"}
MAX_VALUE_LENGTH = 500

MAX_POSTS_PER_PAGE = 50
DEFAULT_POSTS_PER_PAGE = 10


def load() -> dict[str, str]:
    with db.connection() as conn:
        rows = db.query_all(conn, "SELECT key, value FROM settings")
    values = dict(DEFAULT_SETTINGS)
    for row in rows:
        if row["key"] in DEFAULT_SETTINGS:
            values[row["key"]] = row["value"]
    return values


def public(values: Mapping[str, str] | None = None) -> dict[str, Any]:
    values = dict(values or load())
    data = {key: values[key] for key in PUBLIC_SETTING_KEYS if key in values}
    data["comments_enabled"] = values.get("comments_enabled", "1") == "1"
    data["posts_per_page"] = per_page(values)
    return data


def admin(values: Mapping[str, str] | None = None) -> dict[str, Any]:
    values = dict(values or load())
    data = dict(values)
    for key in BOOL_KEYS:
        data[key] = values.get(key, DEFAULT_SETTINGS[key]) == "1"
    data["posts_per_page"] = per_page(values)
    return data


def per_page(values: Mapping[str, str] | None = None) -> int:
    values = values or load()
    try:
        value = int(values.get("posts_per_page", DEFAULT_POSTS_PER_PAGE))
    except (TypeError, ValueError):
        return DEFAULT_POSTS_PER_PAGE
    return value if 1 <= value <= MAX_POSTS_PER_PAGE else DEFAULT_POSTS_PER_PAGE


def _clean(key: str, value: Any) -> str:
    if isinstance(value, bool):
        return "1" if value else "0"
    text = "" if value is None else str(value).strip()
    text = text[:MAX_VALUE_LENGTH]
    if key in BOOL_KEYS:
        return "1" if text in {"1", "true", "True", "on", "yes"} else "0"
    if key in INT_KEYS:
        try:
            number = int(text)
        except (TypeError, ValueError):
            return DEFAULT_SETTINGS[key]
        return str(min(MAX_POSTS_PER_PAGE, max(1, number)))
    return text


def save(updates: Mapping[str, Any]) -> dict[str, Any]:
    """只接受已知键；未知键直接忽略，避免设置表被写进任意内容。"""
    clean = {
        key: _clean(key, value)
        for key, value in updates.items()
        if key in DEFAULT_SETTINGS
    }
    if clean:
        with db.connection() as conn:
            for key, value in clean.items():
                conn.execute(
                    "INSERT INTO settings(key, value) VALUES(?, ?) "
                    "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    (key, value),
                )
    return admin()
