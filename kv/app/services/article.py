"""文章领域逻辑：slug、摘要、HTML 渲染等不属于存储层的规则。"""

from __future__ import annotations

import re
import unicodedata
from typing import Any

from . import markdown

_SLUG_STRIP = re.compile(r"[^\w\u4e00-\u9fff-]+", re.UNICODE)
_SLUG_DASHES = re.compile(r"-{2,}")


def slugify(title: str) -> str:
    """标题转 slug：保留中文与字母数字，其余折叠成连字符。"""
    text = unicodedata.normalize("NFKC", title or "").strip().lower()
    text = re.sub(r"\s+", "-", text)
    text = _SLUG_STRIP.sub("-", text)
    text = _SLUG_DASHES.sub("-", text).strip("-")
    return text[:80] or "post"


def present(post: dict[str, Any], *, include_content: bool = True) -> dict[str, Any]:
    """把数据库行变成 API 结构：补上渲染后的 HTML、阅读时长等派生字段。"""
    data = {
        "id": post["id"],
        "title": post["title"],
        "slug": post["slug"],
        "summary": post.get("summary") or markdown.plain_text(post.get("content_md", "")),
        "cover": post.get("cover") or "",
        "tags": post.get("tags", []),
        "status": post.get("status", "published"),
        "pinned": bool(post.get("pinned")),
        "views": int(post.get("views") or 0),
        "created_at": post.get("created_at"),
        "updated_at": post.get("updated_at"),
        "published_at": post.get("published_at"),
        "reading_minutes": markdown.reading_minutes(post.get("content_md", "")),
    }
    if include_content:
        data["content_md"] = post.get("content_md", "")
        data["content_html"] = markdown.render(post.get("content_md", ""))
    return data


def validate(payload: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    """校验后台提交的文章字段，返回 (清理后的数据, 标签列表)。"""
    title = str(payload.get("title") or "").strip()
    if not title:
        raise ValueError("标题不能为空")
    if len(title) > 200:
        raise ValueError("标题太长（最多 200 字）")
    content = str(payload.get("content_md") or "")
    if len(content) > 400_000:
        raise ValueError("正文太长（最多 40 万字）")
    status = payload.get("status") or "draft"
    if status not in {"draft", "published"}:
        raise ValueError("状态只能是 draft 或 published")
    raw_tags = payload.get("tags") or []
    if isinstance(raw_tags, str):
        raw_tags = re.split(r"[,，\s]+", raw_tags)
    tags = [str(tag).strip()[:32] for tag in raw_tags if str(tag).strip()][:20]
    return (
        {
            "title": title,
            "slug": str(payload.get("slug") or "").strip() or slugify(title),
            "summary": str(payload.get("summary") or "").strip()[:300],
            "content_md": content,
            "status": status,
            "pinned": bool(payload.get("pinned")),
            "cover": str(payload.get("cover") or "").strip()[:500],
        },
        tags,
    )
