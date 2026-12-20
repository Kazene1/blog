"""站点设置的读写规则：只接受已知键，保存前做类型收敛。"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from ..repositories import settings as repository
from . import markdown


def public() -> dict[str, Any]:
    return repository.public()


def admin() -> dict[str, Any]:
    return repository.admin()


def update(payload: Mapping[str, Any]) -> dict[str, Any]:
    """后台保存设置。未知键忽略，已知键按类型清洗（见仓库层 `_clean`）。"""
    known = {key: value for key, value in payload.items() if value is not None}
    return repository.save(known)


def site_meta() -> dict[str, Any]:
    """生成页面标题/描述需要的字段，避免各处重复取值。"""
    values = repository.load()
    title = values.get("site_title") or "KV"
    subtitle = values.get("site_subtitle") or ""
    return {
        "title": title,
        "full_title": f"{title} · {subtitle}" if subtitle else title,
        "subtitle": subtitle,
        "description": values.get("site_description") or "",
        "language": values.get("site_language") or "zh-CN",
        "values": values,
    }


def post_summary(text: str) -> str:
    """站点级别的摘要兜底（文章没填摘要时使用）。"""
    return markdown.plain_text(text)
