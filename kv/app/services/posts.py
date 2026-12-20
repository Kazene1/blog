"""文章业务：校验、slug、发布状态、前台/后台视图组装。

放在这里的理由：这些规则既不属于 HTTP（不依赖 Request），也不属于存储
（不只是 SQL）。新增「系列」「阅读权限」之类功能时，改本文件 + 迁移即可。
"""

from __future__ import annotations

import math
import re
import unicodedata
from typing import Any

from ..domain import NotFoundError, ValidationError
from ..repositories import comments as comments_repo
from ..repositories import posts as repo
from ..repositories import settings as settings_repo
from . import markdown

MAX_TITLE = 200
MAX_CONTENT = 400_000
MAX_SUMMARY = 300
MAX_TAGS = 20
MAX_TAG_LENGTH = 32

_SLUG_STRIP = re.compile(r"[^\w\u4e00-\u9fff-]+", re.UNICODE)
_SLUG_DASHES = re.compile(r"-{2,}")


def slugify(title: str) -> str:
    """标题转 slug：保留中文与字母数字，其余折叠成连字符。"""
    text = unicodedata.normalize("NFKC", title or "").strip().lower()
    text = re.sub(r"\s+", "-", text)
    text = _SLUG_STRIP.sub("-", text)
    text = _SLUG_DASHES.sub("-", text).strip("-")
    return text[:80] or "post"


def _clean_tags(raw: list[str] | str | None) -> list[str]:
    if isinstance(raw, str):
        raw = re.split(r"[,，\s]+", raw)
    tags: list[str] = []
    for tag in raw or []:
        value = str(tag).strip()[:MAX_TAG_LENGTH]
        if value and value not in tags:
            tags.append(value)
    return tags[:MAX_TAGS]


def validate(payload: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    """把后台提交的原始字段清洗成可入库的数据，不合法就抛 ValidationError。"""
    title = str(payload.get("title") or "").strip()
    if not title:
        raise ValidationError("标题不能为空")
    if len(title) > MAX_TITLE:
        raise ValidationError("标题太长（最多 200 字）")

    content = str(payload.get("content_md") or "")
    if len(content) > MAX_CONTENT:
        raise ValidationError("正文太长（最多 40 万字）")

    status = str(payload.get("status") or "draft")
    if status not in {"draft", "published"}:
        raise ValidationError("状态只能是 draft 或 published")

    data = {
        "title": title,
        "slug": str(payload.get("slug") or "").strip() or slugify(title),
        "summary": str(payload.get("summary") or "").strip()[:MAX_SUMMARY],
        "content_md": content,
        "status": status,
        "pinned": bool(payload.get("pinned")),
        "cover": str(payload.get("cover") or "").strip()[:500],
    }
    if not re.fullmatch(r"[\w\u4e00-\u9fff-]{1,120}", data["slug"]):
        raise ValidationError("slug 只能包含字母、数字、下划线、中文和连字符")
    return data, _clean_tags(payload.get("tags"))


def present(post: dict[str, Any], *, include_content: bool = True) -> dict[str, Any]:
    """数据库行 → API 结构（摘要兜底、阅读时长、渲染后的 HTML）。"""
    data: dict[str, Any] = {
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


# ---------------------------------------------------------------- 后台
def create(payload: dict[str, Any]) -> dict[str, Any]:
    data, tags = validate(payload)
    data["slug"] = repo.unique_slug(data["slug"])
    post_id = repo.create(data, tags)
    return {"id": post_id, "slug": data["slug"]}


def update(post_id: int, payload: dict[str, Any]) -> dict[str, Any]:
    if repo.get_by_id(post_id) is None:
        raise NotFoundError("文章不存在")
    data, tags = validate(payload)
    data["slug"] = repo.unique_slug(data["slug"], exclude_id=post_id)
    repo.update(post_id, data, tags)
    return {"id": post_id, "slug": data["slug"]}


def set_status(post_id: int, status: str) -> dict[str, Any]:
    if status not in {"draft", "published"}:
        raise ValidationError("状态不合法")
    if not repo.set_status(post_id, status):
        raise NotFoundError("文章不存在")
    return {"id": post_id, "status": status}


def set_pinned(post_id: int, pinned: bool) -> dict[str, Any]:
    if not repo.set_pinned(post_id, pinned):
        raise NotFoundError("文章不存在")
    return {"id": post_id, "pinned": pinned}


def delete(post_id: int) -> None:
    if not repo.delete(post_id):
        raise NotFoundError("文章不存在")


def admin_detail(post_id: int) -> dict[str, Any]:
    post = repo.get_by_id(post_id)
    if post is None:
        raise NotFoundError("文章不存在")
    data = present(post)
    data["status"] = post["status"]
    return data


def admin_list(*, status: str | None = None, query: str | None = None) -> list[dict[str, Any]]:
    return [present(post, include_content=False) for post in repo.admin_list(status=status, query=query)]


# ---------------------------------------------------------------- 前台
def public_list(*, page: int, per_page: int, tag: str | None, query: str | None) -> dict[str, Any]:
    items, total = repo.list_published(page=page, per_page=per_page, tag=tag, query=query)
    return {
        "items": [present(post, include_content=False) for post in items],
        "total": total,
        "page": page,
        "per_page": per_page,
        "pages": max(1, math.ceil(total / per_page)),
        "tag": tag or "",
        "query": (query or "").strip(),
    }


def public_detail(slug: str) -> dict[str, Any]:
    post = repo.get_by_slug(slug)
    if post is None or post.get("status") != "published":
        raise NotFoundError("文章不存在")

    repo.increment_views(post["id"])
    values = settings_repo.load()
    comments_enabled = values.get("comments_enabled") == "1"

    data = present(post)
    data["neighbours"] = repo.neighbours(post)
    data["comments"] = comments_repo.approved_for_post(post["id"]) if comments_enabled else []
    data["comments_open"] = comments_enabled
    return data


def tags() -> list[dict[str, Any]]:
    return repo.tag_cloud()


def stats() -> dict[str, Any]:
    """后台概览用的稳定字段名（与仓储实现的列名解耦）。"""
    raw = repo.counts()
    return {
        "total": raw.get("posts", 0),
        "published": raw.get("published", 0),
        "draft": raw.get("drafts", 0),
        "comments": raw.get("comments", 0),
        "pending_comments": raw.get("pending_comments", 0),
        "views": raw.get("views", 0),
    }
